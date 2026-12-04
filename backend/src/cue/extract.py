"""Phase 2: find this year's projects, deliverables and deadlines, each with its source.

Pipeline per course: sources -> screen each source (stage 1) -> assemble projects (stage 2)
-> verify every quote against the source text -> extraction.json.
Both stages are cached on disk, so a re-run only pays for new or changed sources.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, Protocol, TypeVar

from anthropic.types.beta import BetaOutputConfigParam
from pydantic import BaseModel, ValidationError

from cue.fetch import read_json, skipped_courses, unique_stamp, utc_stamp, write_json
from cue.sources import ATHENS, CourseSources, Source, academic_year, collect

SCREEN_MODEL = "claude-haiku-5-5"
# Stage 2 on Haiku (decided 2026-12-04): about 28x cheaper than Opus and, with the rules below,
# the same projects, titles and deadlines on the five DMST courses; it misses more small rules.
ASSEMBLE_MODEL = "claude-haiku-5-5"
FALLBACK_MODELS = frozenset({"claude-opus-5-5", "claude-sonnet-5-5"})  # server-side fallback
# Stage 1 (screen) and stage 2 (assemble) are versioned apart: a new stage 2 prompt must not
# throw away every cached stage 1 note. Bump SCREEN_PROMPT_VERSION only when SCREEN_SYSTEM changes.
SCREEN_PROMPT_VERSION = 3
# Stage 2, also written to extraction.json (changes.py skips diffs across versions).
# 2: hand-in rule, rejected list, obligation. 3: Haiku, keep specific rules.
# 4: classifier and index only (title, mode, obligation, verbatim deadlines, proof, sources);
#    the student's own chatbot reads the full sources through "Copy for AI" (cue.pack).
PROMPT_VERSION = 4
# USD per million tokens (input, output). Haiku 5.5 costs more above 100K input tokens.
PRICES: dict[str, tuple[float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-haiku-5-5>100k": (0.50, 2.50),
    "claude-opus-5-5": (4.00, 20.00),
}
# Version 4 (classifier only), Haiku at high effort: ~12K output per course with its thinking
# (measured 2026-12-04 on the five DMST courses); the JSON itself is under 2K.
STAGE2_OUTPUT_TOKENS = 15_000
CHARS_PER_TOKEN = 3.0  # rough, for --dry-run estimates only (Greek tokenises densely)
FULL_TEXT_LIMIT = 30_000  # stage 2 gets the whole text of sources up to this many characters

T = TypeVar("T", bound=BaseModel)
Effort = Literal["low", "medium", "high", "xhigh", "max"]


class ExtractError(Exception):
    """A failed Claude call for one source or course (refused, cut off, network)."""

    def __init__(self, message: str, usage: Usage | None = None) -> None:
        super().__init__(message)
        self.usage = usage  # tokens already billed for the failed call, if known


class FatalExtractError(ExtractError):
    """A failure no retry can fix in this run (missing or invalid key): stop everything."""


# ---------- output schemas (what Claude must return) ----------

FactKind = Literal[
    "project",  # a piece of work exists: its name, type, topic, team size
    "task",  # what the work asks students to do (a step, a question, a part)
    "handin",  # proof that students hand in, submit, send, upload or present it
    "deadline",
    "obligation",  # whether it is compulsory (υποχρεωτική) or optional (προαιρετική)
    "team",
    "grading",
    "assessment",  # an exam, midterm (πρόοδος), quiz or lab test: never a deliverable
    "other",
]
DocType = Literal[
    "project_brief",
    "course_info",
    "announcement",
    "assignment",
    "lecture",
    "exercises",
    "exam_info",
    "other",
]


class Fact(BaseModel):
    kind: FactKind
    text: str
    when: str | None
    page: int
    quote: str


class SourceNotes(BaseModel):
    relevant: bool
    doc_type: DocType
    academic_year: str | None
    year_evidence: str | None
    facts: list[Fact]


class SourceRef(BaseModel):
    source_id: str
    page: int
    quote: str


class Item(BaseModel):
    text: str
    sources: list[SourceRef]


class Deadline(BaseModel):
    what: str
    due: str | None
    due_text: str
    status: Literal["confirmed", "tentative", "changed", "unknown"]
    sources: list[SourceRef]


ProjectKind = Literal[
    "group_project", "individual_assignment", "exercise_set", "presentation", "other"
]
Obligation = Literal["required", "optional", "unclear"]


WorkMode = Literal["group", "individual", "either", "unclear"]
SourceRole = Literal["brief", "supporting"]


class ProjectSourceRef(BaseModel):
    source_id: str
    role: SourceRole  # brief: the work's own instructions; supporting: a syllabus or lecture


class Project(BaseModel):
    """Prompt version 4: classify and index, never retell. `kind` keeps its old values so
    match_projects() pairs the same work across versions; `work_mode` says group or alone."""

    title: str
    kind: ProjectKind
    work_mode: WorkMode
    work_mode_basis: list[Item]  # the words saying group or individual (empty when unclear)
    obligation: Obligation
    obligation_basis: list[Item]  # the words that make it required or optional
    handin: list[Item]  # why this counts: where a source says students hand it in
    task_proof: list[Item]  # one quote showing there is concrete work to do now (rule 2)
    deadlines: list[Deadline]
    project_sources: list[ProjectSourceRef]


RejectReason = Literal["no_handin", "not_yet", "assessment", "old", "practice", "other"]


class Rejected(BaseModel):
    title: str
    reason: RejectReason
    detail: str
    sources: list[SourceRef]


class CourseProjects(BaseModel):
    projects: list[Project]
    rejected: list[Rejected]


# ---------- the model client ----------


@dataclass
class Usage:
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cost: float = 0.0

    def add(self, other: Usage) -> None:
        self.calls += other.calls
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.cost += other.cost


def price(model: str, input_tokens: int, output_tokens: int) -> float:
    key = f"{model}>100k" if input_tokens > 100_000 and f"{model}>100k" in PRICES else model
    dearest = max(PRICES.values(), key=lambda io: io[1])
    inp, out = PRICES.get(key, dearest)  # unknown model: assume the dearest
    return (input_tokens * inp + output_tokens * out) / 1_000_000


class LLM(Protocol):
    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]: ...


class AnthropicLLM:
    """Claude through the official SDK. Streams, so long answers never hit HTTP timeouts."""

    def __init__(self, api_key: str | None = None) -> None:
        import anthropic

        self._anthropic = anthropic
        # No key: the SDK falls back to ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
        self.client = anthropic.Anthropic(api_key=api_key or None, max_retries=4)

    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        a = self._anthropic
        # The schema goes in as plain JSON schema and is validated here, after the stream ends:
        # the SDK's own parsing runs before stop_reason and the final usage arrive, which would
        # hide why an answer failed (cut off, refused) and under-count its cost.
        config: BetaOutputConfigParam = {
            "effort": effort,
            "format": {"type": "json_schema", "schema": a.transform_schema(schema)},
        }
        extra: dict[str, Any] = {}
        if model in FALLBACK_MODELS:
            # On a safety decline the API re-runs the request on a fallback model.
            extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        try:
            with self.client.beta.messages.stream(
                model=model,
                max_tokens=64_000,  # Haiku's thinking can pass 32K on a large course
                system=system,
                messages=[{"role": "user", "content": user}],
                output_config=config,
                **extra,
            ) as stream:
                msg = stream.get_final_message()
        except a.AuthenticationError as exc:
            raise FatalExtractError("Invalid Anthropic API key (check ANTHROPIC_API_KEY)") from exc
        except a.PermissionDeniedError as exc:
            raise FatalExtractError(f"Anthropic API refused access to {model}") from exc
        except a.APIConnectionError as exc:
            raise ExtractError("Cannot reach the Anthropic API (network)") from exc
        except a.APIStatusError as exc:
            raise ExtractError(f"Anthropic API error {exc.status_code}: {exc.message}") from exc
        except a.CredentialsError as exc:
            raise FatalExtractError(f"Anthropic credentials problem: {exc}") from exc
        except a.AnthropicError as exc:
            raise ExtractError(f"Anthropic SDK error ({type(exc).__name__})") from exc
        except TypeError as exc:
            if "authentication method" not in str(exc):
                raise
            raise FatalExtractError(
                "No Anthropic API key: add ANTHROPIC_API_KEY to .env or run `ant auth login`"
            ) from exc
        usage = _usage(msg)
        problem = _stop_problem(msg.stop_reason)
        if problem:
            raise ExtractError(f"Claude's answer {problem}", usage)
        text = "".join(b.text for b in msg.content if b.type == "text")
        try:
            return schema.model_validate_json(text), usage
        except ValidationError as exc:
            raise ExtractError("Claude's answer did not match the schema", usage) from exc

    def close(self) -> None:
        """Close the HTTP client: aborts calls still streaming (used on Ctrl-C)."""
        self.client.close()


def _stop_problem(stop_reason: str | None) -> str:
    return {
        "refusal": "was declined (refusal)",
        "max_tokens": "was cut off (max_tokens)",
    }.get(stop_reason or "", "")


def _usage(msg: Any) -> Usage:
    """Tokens of a (possibly partial) message: a failed call is still billed."""
    u = getattr(msg, "usage", None)
    if u is None:
        return Usage(1)
    usage = Usage(1, int(u.input_tokens or 0), int(u.output_tokens or 0))
    usage.cost = price(str(getattr(msg, "model", "")), usage.input_tokens, usage.output_tokens)
    return usage


# ---------- prompts ----------

SCREEN_SYSTEM = """\
You read one source from a university course on Moodle (Athens University of Economics and
Business, Department of Management Science and Technology). Sources are usually in Greek.
The current academic year is {year} (1 September to 31 August).

Your notes feed a list of the work students must HAND IN: projects, assignments and
presentations with a deliverable. Note what proves or disproves that. Be literal: write down
what the source says, never what it might imply.

Fact kinds:
- `project`: a piece of work exists (its name, type, topic, team size).
- `task`: something the source asks students to do ("λύστε", "δημιουργήστε", "γράψτε",
  "υπολογίστε", "Στόχος 1", a numbered part). A task alone does NOT mean it is handed in:
  practice sheets and lab exercises are full of tasks.
- `handin`: the source says the work is handed in, submitted, sent, uploaded or presented for
  credit: a submission place or method (eduportal, Moodle, e-mail to the teacher), the words
  παραδοτέο, παράδοση/παραδίδεται/να παραδώσετε (of the work, not "παράδοση" meaning a lecture),
  υποβολή/υποβάλετε, αποστολή, ανέβασμα, a file name to use, a graded presentation. Quote those
  exact words. Never mark a task as `handin` because it says "create" or "solve".
- `deadline`: when something is due or happens.
- `obligation`: words saying the work is compulsory (υποχρεωτική) or optional (προαιρετική,
  bonus, "δεν είναι υποχρεωτική").
- `team`, `grading` (weights, points, how it counts).
- `assessment`: an exam, midterm (πρόοδος), quiz or lab test that students sit. These are not
  deliverables, but note them as `assessment`, never as `handin` or `project`.
- `other`: anything else about graded work.
Ordinary lecture content (theory, examples, solved exercises) is not a fact.

Rules:
- Each fact needs `page` (the number in the nearest "[page N]" marker before it, or 1 if the
  source has no markers) and `quote`: 5 to 25 words copied exactly, character for character,
  from that page, that prove the fact. Never translate, fix or paraphrase a quote.
- Write `text` in the language of the source (Greek for Greek sources), short and plain.
- `when`: the fact's date as ISO 8601 (YYYY-MM-DD or YYYY-MM-DDTHH:MM, Athens time) only when
  the source makes the full date clear; otherwise null. Never guess a year.
- `academic_year`: the year this source is for, exactly in the form "YYYY-YYYY" (for example
  "2026-2027"; a winter semester 2026 or spring semester 2027 is "2026-2027"), only from evidence
  in the title or text (an explicit year, dated sessions, a dated announcement). Put the evidence in
  `year_evidence`. If there is none, both are null.
- `relevant` is true when the source has any fact above, even a single task or one line saying a
  project exists. It is false, with no facts, only for pure lecture or reference material.
"""

ASSEMBLE_SYSTEM = """\
You build the list of work students must HAND IN for one university course in the academic
year {year} (1 September to 31 August), from notes and text of the course's Moodle sources.
Students plan their semester on this list. A wrong entry costs them time, and a missed one
costs them a grade, so judge each candidate carefully and never invent anything.

Each source block starts with its id. Its year is "current" (proven this year, or a live page of
the course) or "unknown" (no proof either way; a source uploaded in an earlier year may still be
in use). Kind "link" is a page on a university site that the course links to: treat it like a
file, judged by its own text and server date, never by the lesson that links to it.

THE RULE. A piece of work goes in `projects` only when ALL of these hold:
1. Hand-in proof: at least one source (any kind: brief PDF, slides, course page, linked page or
   announcement; an announcement is NOT required) says students hand it in, submit, send, upload
   or present it for credit. Quote those words in `handin`. Exercise wording alone ("λύστε",
   "δημιουργήστε", "γράψτε τη συνάρτηση") is not proof: teachers post practice sheets and lab
   exercises that nobody hands in.
2. Something to do now: the sources describe the work itself (topic, tasks or what to deliver).
   Quote one such line in `task_proof`. "There will be homework / a project later" with nothing
   to do yet is not a project.
3. This year: the hand-in proof itself comes from a current source. An exercise or video page
   from an earlier year that a current lesson links to again is `old` unless a current source
   repeats that it must be handed in. A reused brief counts when a current source (announcement,
   slides, course page) says to hand it in.
4. Not an assessment: exams, midterms (πρόοδος), quizzes and lab tests that students sit are
   never projects, even when they count toward the grade or are a bonus.

Everything you considered and left out goes in `rejected` with one reason: `no_handin` (no
source says it is handed in), `not_yet` (mentioned but nothing to do yet), `assessment`,
`old` (an earlier year's material), `practice` (exercises for practice), `other`. Write
`detail` in one plain sentence and cite the sources. Check every exercise sheet, assignment-like
file and grading line you see: each one ends in `projects` or in `rejected`.

You CLASSIFY and INDEX; you do not retell. Students paste the full sources into their own
chatbot, so never summarise instructions, deliverables, rules or grading. For each project:
- `title`: the name the course uses (Greek when the sources are Greek).
- `work_mode`: `group` or `individual` only when a source says so (team size, "ομαδική",
  "ατομική"), `either` when students may choose, else `unclear`. Quote the words in
  `work_mode_basis` (empty when unclear).
- `obligation`: `required` when a source says it is compulsory or needed to pass, `optional` when a
  source says optional, bonus or extra credit, else `unclear`. Quote the words in
  `obligation_basis` (empty when unclear). Never infer it from the grade weight alone. The hand-in
  words and the obligation words often come from different sources: keep each in its own field.
- `handin`: one or two items quoting where a source says students hand it in.
- `task_proof`: exactly one item quoting a line that shows concrete work to do now.
- `deadlines`: one per milestone (team sign-up, proposal, final hand-in, presentation, a resit
  hand-in). `what` names the milestone. `due_text` is the teacher's EXACT wording, copied
  character for character ("21.10.2026 @ 23:59", "Παράδοση την ημέρα της εξέτασης"). `due` is
  ISO 8601 (YYYY-MM-DD or YYYY-MM-DDTHH:MM, Athens time) only when the source gives a full
  calendar date, else null: never invent or complete a date. `status`: confirmed (stated
  plainly), tentative (approximate or "to be announced"), changed (a later announcement moved
  it; give the newest date and cite both sources), unknown.
- `project_sources`: every source id above that belongs to this project. `role` is `brief` for
  the work's own instructions (its brief, guide, assignment page, or an announcement about it)
  and `supporting` for a syllabus, course page or lecture that only mentions it.
- Every item, deadline and rejection cites at least one source: `source_id` exactly as given,
  `page`, and `quote` copied exactly from that source's facts or text. A quote is the 5 to 25
  word phrase around the point, never a lone word or table cell ("Υποχρεωτική" alone is too
  short to check). No citation, no item.
- One project per piece of work handed in. Parts handed in together are one project; separate
  hand-ins with their own deadlines (Εργασία 1, Εργασία 2) are separate projects.
- When sources disagree on a date, the newest source wins.
Return an empty `projects` list if nothing passes the rule.
"""


def screen_prompt(cs: CourseSources, src: Source) -> str:
    when = datetime.fromtimestamp(src.date, ATHENS).strftime("%Y-%m-%d") if src.date else "?"
    if src.kind == "link":
        # A teacher re-links old pages from this year's lessons: where the link sits says
        # nothing about the page's own year (an IntroCS video index from 2020, for one).
        where = (
            f"Linked from: {src.section or '-'} (context only: NOT evidence of this page's year)\n"
            f"Server date: {when}"
        )
    else:
        where = f"Section: {src.section or '-'}\nMoodle date: {when}"
    return (
        f"Course: {cs.fullname} ({cs.shortname})\n"
        f"Source: {src.title}\nType: {src.kind}\n{where}\n\n<source>\n{src.render()}\n</source>"
    )


# ---------- caching ----------


def _key(*parts: Any) -> str:
    raw = json.dumps(parts, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def screen_key(year: str, cs: CourseSources, src: Source) -> str:
    return _key("screen", SCREEN_PROMPT_VERSION, SCREEN_MODEL, year, screen_prompt(cs, src))


# ---------- quote verification ----------


def normalise(text: str) -> str:
    """Letters and digits only, no accents, case-folded: survives PDF spacing and line breaks."""
    decomposed = unicodedata.normalize("NFKD", text)
    no_marks = "".join(c for c in decomposed if not unicodedata.combining(c))
    return "".join(c for c in no_marks.casefold() if c.isalnum())


MIN_QUOTE = 12  # normalised characters: shorter quotes ("2026", "Εργασία") prove nothing
MIN_PIECE = 6  # each part of a quote with "..." in it


def _contains_in_order(text: str, pieces: list[str]) -> bool:
    pos = 0
    for piece in pieces:
        found = text.find(piece, pos)
        if found < 0:
            return False
        pos = found + len(piece)
    return True


def find_quote(src: Source, page: int, quote: str) -> int | None:
    """The page the quote is really on (the cited page first), or None if it is nowhere
    or too short to prove anything. Parts around "..." must appear in order."""
    whole = normalise(quote)
    if len(whole) < MIN_QUOTE:
        return None
    # Dots vanish in normalise(), so a quote with literal dots ("ΑΜ.ΑΜ.....pdf") matches whole.
    # Only if that fails, read "..." / "…" as an ellipsis between parts.
    parts = [normalise(p) for p in re.split(r"\.\.\.|…", quote)]
    parts = [p for p in parts if p]
    split_ok = len(parts) > 1 and all(len(p) >= MIN_PIECE for p in parts)
    ordered = sorted(src.pages, key=lambda p: p.n != page)
    for p in ordered:
        if whole in normalise(p.text):
            return p.n
    if split_ok:
        for p in ordered:
            if _contains_in_order(normalise(p.text), parts):
                return p.n
    return None


def nfc_id(source_id: Any) -> str:
    """Source ids compared in one Unicode form: file names mix NFD and NFC Greek accents."""
    return unicodedata.normalize("NFC", str(source_id or ""))


def lookup(by_id: Mapping[str, Source], source_id: Any) -> Source | None:
    return by_id.get(str(source_id or "")) or by_id.get(nfc_id(source_id))


def verify_ref(ref: dict[str, Any], by_id: dict[str, Source]) -> dict[str, Any]:
    src = lookup(by_id, ref.get("source_id"))
    found = find_quote(src, int(ref.get("page") or 1), ref.get("quote", "")) if src else None
    out = dict(ref)
    if src:
        out["source_id"] = src.id
    out["verified"] = found is not None
    if found is not None and found != out.get("page"):
        out["cited_page"] = out.get("page")  # keep what Claude said; `page` is where it is
        out["page"] = found
    if src:
        out["title"] = src.title
        out["url"] = src.url
        out["date"] = src.date
    return out


def verify_tree(obj: Any, by_id: dict[str, Source]) -> tuple[Any, int, int]:
    """Verify every `sources` list in a dumped project tree. Returns (tree, checked, failed)."""
    checked = failed = 0
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for k, v in obj.items():
            if k == "sources" and isinstance(v, list):
                refs = [verify_ref(r, by_id) for r in v]
                checked += len(refs)
                failed += sum(1 for r in refs if not r["verified"])
                out[k] = refs
            else:
                out[k], c, f = verify_tree(v, by_id)
                checked, failed = checked + c, failed + f
        return out, checked, failed
    if isinstance(obj, list):
        items = []
        for v in obj:
            item, c, f = verify_tree(v, by_id)
            items.append(item)
            checked, failed = checked + c, failed + f
        return items, checked, failed
    return obj, 0, 0


# ---------- per course ----------

_RANGE = re.compile(r"(?<!\d)(20\d\d)\s*[-–—/]\s*(?:20)?(\d\d)(?!\d)")
_YEAR = re.compile(r"(?<!\d)(20\d\d)(?!\d)")


def classify_year(label: str | None, current: str) -> str | None:
    """Judge Claude's `academic_year` label: current | past | unknown (None: no label).
    Tolerates "2026-27", "2026/2027" or an en dash. A single year is a semester: spring of
    start+1 is this year, but 2026 alone could be spring 2026 (last year) or autumn 2026."""
    if not label:
        return None
    start = int(current[:4])
    m = _RANGE.search(label)
    if m and int(m.group(2)) % 100 == (int(m.group(1)) + 1) % 100:
        first = int(m.group(1))  # "2026-2027", "2026-27"; not a date like "2026-03"
    elif m := _YEAR.search(label):
        year = int(m.group(1))
        if year == start + 1:
            return "current"
        return "past" if year < start else "unknown"
    else:
        return "unknown"
    if first == start:
        return "current"
    return "past" if first < start else "unknown"


@dataclass
class SourceResult:
    source: Source
    status: str  # screened | cached | past_year | skipped | error
    notes: SourceNotes | None = None
    error: str = ""
    current: str = ""  # the current academic year, e.g. 2026-2027

    @property
    def year(self) -> str:
        """Final year verdict: the model's evidence wins over Moodle dates."""
        if self.status == "past_year":
            return "past"
        verdict = classify_year(self.notes.academic_year, self.current) if self.notes else None
        if verdict:
            return verdict
        return "current" if self.source.year == "current" else "unknown"


@dataclass
class CourseExtraction:
    course: CourseSources
    year: str
    results: list[SourceResult] = field(default_factory=list)
    projects: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)  # left out, with the reason
    open_questions: list[str] = field(default_factory=list)
    possible_handins: list[dict[str, Any]] = field(default_factory=list)  # see missed_handins
    usage: Usage = field(default_factory=Usage)
    assemble_cached: bool = False
    quotes_checked: int = 0
    quotes_failed: int = 0
    errors: list[str] = field(default_factory=list)
    estimate_tokens: int = 0
    estimates: list[tuple[Source, int]] = field(default_factory=list)  # dry run, per source
    needs_assemble: bool = False  # dry run: will the project list be (re)built?
    assemble_tokens: int = 0  # dry run: estimated stage 2 input tokens
    screen_count: int = 0  # sources sent (or to be sent) to stage 1


def to_screen(cs: CourseSources) -> list[Source]:
    """Usable sources, minus announcements whose date proves they are from a past year."""
    return [s for s in cs.usable if not (s.kind == "post" and s.year == "past")]


LIVE_KINDS = {"course", "page"}  # Moodle text as it is now, not a dated upload
# Hand-in wording, accents removed and case-folded. A source that says any of these reaches
# stage 2 even when stage 1 called it irrelevant: a missed project costs more than a few tokens.
HANDIN_WORDS = (
    "παραδοτε",
    "παραδιδ",
    "να παραδωσ",
    "παραδοση της εργασ",
    "παραδοση εργασ",
    "υποβολ",
    "υποβαλ",
    "προθεσμια",
    "εργασια εξαμηνου",
    "ομαδικη εργασια",
    "ατομικη εργασια",
    "deliverable",
    "deadline",
    "submission",
    "submit",
)
EXCERPT_PAGES = 8  # pages of a long source sent to stage 2 (those with facts or hand-in words)


def fold(text: str) -> str:
    """Accents removed, case-folded, spaces collapsed: for keyword matching only."""
    decomposed = unicodedata.normalize("NFD", text.casefold())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(plain.split())


def handin_pages(src: Source) -> list[int]:
    """Pages of a source that contain hand-in wording."""
    words = [fold(w) for w in HANDIN_WORDS]
    return [p.n for p in src.pages if any(w in fold(p.text) for w in words)]


def source_year(r: SourceResult) -> str:
    """current | unknown | past for stage 2 and the gate. Live Moodle text (the course page,
    page modules) is what students see today: current unless proven past. Linked pages are
    judged like files: by their own text, else by the server's Last-Modified date."""
    year = r.year
    if year != "past" and r.source.kind in LIVE_KINDS:
        return "current"
    return year


def _excerpt(src: Source, pages: set[int], first: Sequence[int] = ()) -> str:
    """Full text when short, else only the given pages (with their markers). Pages in `first`
    (hand-in wording) are kept before the others when there are too many."""
    if src.chars <= FULL_TEXT_LIMIT:
        return src.render()
    wanted = [p for p in src.pages if p.n in pages]
    keep = {p.n for p in sorted(wanted, key=lambda p: (p.n not in first, p.n))[:EXCERPT_PAGES]}
    return "\n\n".join(f"[page {p.n}]\n{p.text}" for p in wanted if p.n in keep)


def assemble_prompt(ext: CourseExtraction) -> str:
    blocks: list[str] = []
    for r in ext.results:
        s = r.source
        if r.status in ("skipped", "error", "past_year") or not r.notes or r.year == "past":
            continue
        hits = handin_pages(s)
        if not r.notes.relevant and not hits:
            continue
        when = datetime.fromtimestamp(s.date, ATHENS).strftime("%Y-%m-%d") if s.date else "?"
        lines = [
            f'<source id="{s.id}">',
            f"Title: {s.title}",
            f"Type: {r.notes.doc_type} ({s.kind}), Moodle date: {when}, year: {source_year(r)}",
        ]
        if s.section:
            lines.append(f"Found in: {s.section}")
        if r.notes.year_evidence:
            lines.append(f"Year evidence: {r.notes.year_evidence}")
        if r.notes.relevant:
            lines.append("Facts:")
            for f in r.notes.facts:
                date = f" [{f.when}]" if f.when else ""
                lines.append(f'- p.{f.page} {f.kind}{date}: {f.text} | quote: "{f.quote}"')
        else:
            lines.append("Facts: none noted, but the text has hand-in wording. Judge it yourself.")
        pages = {f.page for f in r.notes.facts} | set(hits)
        text = _excerpt(s, pages, hits)
        if text:
            lines += ["Text:" if s.chars <= FULL_TEXT_LIMIT else "Text (excerpt):", text]
        lines.append("</source>")
        blocks.append("\n".join(lines))
    if not blocks:
        return ""
    head = f"Course: {ext.course.fullname} ({ext.course.shortname})\n\n"
    return head + "\n\n".join(blocks)


# ---------- the gate: the rule, enforced in code ----------


def _verified(items: Any) -> bool:
    """Any verified citation in a list of Items (dumped and verified)."""
    return any(ref.get("verified") for item in items or [] for ref in item.get("sources") or [])


def _cited_ids(obj: Any) -> set[str]:
    """Source ids of every verified citation in a dumped tree."""
    out: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "sources" and isinstance(v, list):
                out |= {str(r.get("source_id")) for r in v if r.get("verified")}
            else:
                out |= _cited_ids(v)
    elif isinstance(obj, list):
        for v in obj:
            out |= _cited_ids(v)
    return out


def gate(
    projects: list[dict[str, Any]], results: list[SourceResult]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Keep only projects that meet the rule with verified proof; the rest become rejections.
    The model is told the same rule; this makes it hold even when the model slips."""
    years = {r.source.id: source_year(r) for r in results}
    kept: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    def reject(p: dict[str, Any], reason: str, detail: str) -> None:
        refs = [ref for item in p.get("handin") or [] for ref in item.get("sources") or []]
        if not refs:
            refs = [r for item in p.get("task_proof") or [] for r in item.get("sources") or []]
        rejected.append(
            {
                "title": p.get("title", ""),
                "reason": reason,
                "detail": detail,
                "sources": refs[:3],
                "by": "gate",
            }
        )

    for p in projects:
        if not _verified(p.get("handin")):
            reject(p, "no_handin", "No verified quote says this is handed in.")
            continue
        if not _verified(p.get("task_proof")):
            reject(p, "not_yet", "Nothing to do yet: no verified quote shows concrete work.")
            continue
        if not any(years.get(sid) == "current" for sid in _cited_ids(p.get("handin"))):
            # The order to hand something in must itself be this year's: an old exercise
            # re-linked from a current lesson is not proof that anyone collects it now.
            reject(p, "old", "The hand-in words come only from earlier or undated material.")
            continue
        if p.get("obligation") in ("required", "optional") and not _verified(
            p.get("obligation_basis")
        ):
            p = {**p, "obligation": "unclear"}  # no verified words for it: do not claim it
        if p.get("work_mode") in ("group", "individual", "either") and not _verified(
            p.get("work_mode_basis")
        ):
            p = {**p, "work_mode": "unclear"}  # same for group or individual
        kept.append(p)
    return kept, rejected


BRIEF_DOC_TYPES = frozenset({"project_brief", "assignment"})
# Stage 1 said what these are: never the work's own brief, whatever stage 2 calls them. A pack
# includes a brief in full, and a 59-page lecture deck would crowd out the real instructions.
NEVER_BRIEF = frozenset({"lecture", "course_info", "exam_info"})
PROOF_FIELDS = ("handin", "obligation_basis", "work_mode_basis", "task_proof", "deadlines")


def index_sources(
    project: dict[str, Any], by_id: Mapping[str, Source], doc_types: Mapping[str, str | None]
) -> dict[str, Any]:
    """The project's own source list, made safe to link to: ids normalised and checked against
    the real sources (an invented id is dropped), one entry per source (brief wins), plus every
    source a verified quote cites, and the title, link and date of each from the source itself."""
    roles: dict[str, str] = {}
    demoted: list[str] = []  # syllabi stage 2 called a brief
    for ref in project.get("project_sources") or []:
        src = lookup(by_id, ref.get("source_id"))
        if src is None:
            continue
        role = "brief" if ref.get("role") == "brief" else "supporting"
        if role == "brief" and doc_types.get(src.id) in NEVER_BRIEF:
            role = "supporting"  # a lecture deck or syllabus that mentions the work
            if doc_types.get(src.id) == "course_info":
                demoted.append(src.id)
        roles[src.id] = "brief" if roles.get(src.id) == "brief" else role
    for sid in _cited_ids([project.get(f) for f in PROOF_FIELDS]):
        src = lookup(by_id, sid)
        if src is None or src.id in roles:
            continue
        roles[src.id] = "brief" if doc_types.get(src.id) in BRIEF_DOC_TYPES else "supporting"
    # Only after the cited sources are in: a cited brief means the syllabus is not the only one.
    if demoted and "brief" not in roles.values():
        for sid in demoted:  # the syllabus is the only description of the work: it is the brief
            roles[sid] = "brief"
    order = {"brief": 0, "supporting": 1}
    listed = []
    for sid, role in sorted(roles.items(), key=lambda kv: (order[kv[1]], kv[0])):
        src = by_id[sid]
        listed.append(
            {
                "source_id": sid,
                "role": role,
                "title": src.title,
                "url": src.url,
                "kind": src.kind,
                "date": src.date,
            }
        )
    return {**project, "project_sources": listed}


def check_due_text(project: dict[str, Any], by_id: Mapping[str, Source]) -> dict[str, Any]:
    """`due_text_verified`: the teacher's wording really is in a source the deadline cites, so
    the UI may show it in quotes. Otherwise it is only the model's wording of the date."""
    deadlines = []
    for d in project.get("deadlines") or []:
        want = normalise(str(d.get("due_text") or ""))
        ok = False
        if len(want) >= 4:
            for ref in d.get("sources") or []:
                src = lookup(by_id, ref.get("source_id"))
                if src and any(want in normalise(p.text) for p in src.pages):
                    ok = True
                    break
        deadlines.append({**d, "due_text_verified": ok})
    return {**project, "deadlines": deadlines}


# A rejection for these reasons is a judgement the model made about the hand-in words themselves.
_SETTLED = frozenset({"old", "assessment", "not_yet", "practice"})


def _all_cited_ids(obj: Any) -> set[str]:
    """Source ids of every citation in a dumped tree, verified or not."""
    if isinstance(obj, dict):
        out: set[str] = set()
        for k, v in obj.items():
            if k == "sources" and isinstance(v, list):
                out |= {str(r.get("source_id")) for r in v if isinstance(r, dict)}
            else:
                out |= _all_cited_ids(v)
        return out
    if isinstance(obj, list):
        return set().union(*(_all_cited_ids(v) for v in obj)) if obj else set()
    return set()


def possible_handin_id(source_id: str) -> str:
    """Stable per source (one question per source), so `cue hide` survives a new stage 1 run."""
    return hashlib.sha256(f"possible|{source_id}".encode()).hexdigest()[:12]


def missed_handins(
    projects: list[dict[str, Any]], rejected: list[dict[str, Any]], results: list[SourceResult]
) -> list[dict[str, Any]]:
    """Hand-in words stage 1 found in a current source that no project cites and no rejection
    explains (old, an exam, practice, nothing to do yet). Stage 2 sometimes reads past them:
    show them as a question,
    never as a project. Free: no API call."""
    cited = _all_cited_ids(projects)  # an unverified quote still shows the project uses it
    cited |= {
        str(ref.get("source_id"))
        for p in projects
        for ref in p.get("project_sources") or []
        if isinstance(ref, dict)
    }
    titles = [t for t in (normalise(str(p.get("title") or "")) for p in projects) if len(t) >= 8]
    settled = _cited_ids([r for r in rejected if r.get("reason") in _SETTLED])
    out: list[dict[str, Any]] = []
    for r in results:
        sid = r.source.id
        if not r.notes or not r.notes.relevant or source_year(r) != "current":
            continue
        if sid in cited or sid in settled:
            continue
        by_id = {sid: r.source}
        for f in r.notes.facts:
            if f.kind != "handin":
                continue
            ref = verify_ref({"source_id": sid, "page": f.page, "quote": f.quote}, by_id)
            if not ref["verified"]:
                continue
            words = normalise(f"{f.text} {f.quote}")
            if any(t in words for t in titles):
                continue  # about a project already listed
            out.append({"id": possible_handin_id(sid), "text": f.text, "sources": [ref]})
            break  # one question per source is enough
    return out


def load_cached[M: BaseModel](path: Path, model: type[M]) -> M | None:
    """A cached answer, or None when missing or unreadable (then it is simply redone)."""
    try:
        data = read_json(path, None)
        return None if data is None else model.model_validate(data)
    except (OSError, ValueError):  # JSONDecodeError and pydantic's ValidationError
        return None


def _screen_one(
    llm: LLM, cs: CourseSources, src: Source, year: str, path: Path
) -> tuple[SourceNotes | None, Usage, str]:
    """Screen one source. Returns (notes, billed usage, error). Fatal errors propagate."""
    try:
        notes, usage = llm.parse(
            model=SCREEN_MODEL,
            system=SCREEN_SYSTEM.format(year=year),
            user=screen_prompt(cs, src),
            schema=SourceNotes,
            effort="medium",
        )
    except FatalExtractError:
        raise
    except ExtractError as exc:
        return None, exc.usage or Usage(), str(exc)
    write_json(path, notes.model_dump(), "")
    return notes, usage, ""


def _screen_all(
    ext: CourseExtraction,
    llm: LLM,
    screen: list[Source],
    notes_dir: Path,
    force: bool,
    workers: int,
    progress: Callable[[str], None],
) -> None:
    cs, year = ext.course, ext.year
    # Identical sources (the same file filed twice) share one key: screen it once.
    groups: dict[str, list[Source]] = {}
    for src in screen:
        groups.setdefault(screen_key(year, cs, src), []).append(src)
    todo: list[tuple[str, Source]] = []
    for key, srcs in groups.items():
        cached = None if force else load_cached(notes_dir / f"{key}.json", SourceNotes)
        if cached is not None:
            ext.results += [SourceResult(s, "cached", cached, current=year) for s in srcs]
        else:
            todo.append((key, srcs[0]))

    pool = ThreadPoolExecutor(max_workers=max(1, workers))
    try:
        futures = {
            pool.submit(_screen_one, llm, cs, src, year, notes_dir / f"{key}.json"): key
            for key, src in todo
        }
        for i, fut in enumerate(as_completed(futures), start=1):
            notes, usage, error = fut.result()  # a fatal error stops the run here
            ext.usage.add(usage)
            for src in groups[futures[fut]]:
                status = "error" if error else "screened"
                ext.results.append(SourceResult(src, status, notes, error, current=year))
                if error:
                    ext.errors.append(f"{src.id}: {error}")
            title = groups[futures[fut]][0].title
            progress(f"  [{i}/{len(todo)}] {'error' if error else 'screened':8} {title}")
    finally:
        # On Ctrl-C or a fatal error, do not start the calls still queued (they would bill).
        pool.shutdown(wait=False, cancel_futures=True)


def with_previous_titles(prompt: str, titles: Sequence[str]) -> str:
    """Ask stage 2 to reuse existing project titles for the same work so diffs stay stable."""
    clean = [t.strip() for t in titles if t and t.strip()]
    if not clean:
        return prompt
    lines = [
        "Previous project titles for this course (reuse the exact same title when referring to "
        "the same work so changes can be tracked; only invent a new title for genuinely new work):",
        *(f"- {t}" for t in clean),
    ]
    return prompt + "\n\n" + "\n".join(lines)


def previous_extraction(cdir: Path) -> dict[str, Any] | None:
    """Most recent finished (error-free) extraction for a course, if any."""
    current: Any = read_json(cdir / "extraction.json", None)
    if isinstance(current, dict) and not current.get("errors") and "projects" in current:
        return current
    hist_dir = cdir / "extractions"
    if hist_dir.is_dir():
        for path in sorted(hist_dir.glob("*.json"), reverse=True):
            data: Any = read_json(path, None)
            if isinstance(data, dict) and not data.get("errors") and "projects" in data:
                return data
    return None


def previous_project_titles(cdir: Path) -> list[str]:
    prev = previous_extraction(cdir)
    if not prev:
        return []
    return [str(p["title"]) for p in prev.get("projects", []) if p.get("title")]


# ---------- stable project ids ----------

RENAME_SCORE = 0.5  # title-word overlap + half the cited-source overlap: above this, same work
# Every field whose citations say which sources a project is about. Version 4 fields first; the
# legacy ones (version 3 and before) let an old extraction still pair with a new one.
PROJECT_FIELDS = (
    "handin",
    "obligation_basis",
    "work_mode_basis",
    "task_proof",
    "deadlines",
    "deliverables",
    "instructions",
    "rules",
    "grading",
)


def project_id(course_id: int, title: str) -> str:
    """The id a project gets when it first appears: its course and its first title."""
    return hashlib.sha256(f"{course_id}|{normalise(title)}".encode()).hexdigest()[:12]


def _title_words(text: str) -> set[str]:
    toks = (normalise(t) for t in re.split(r"\W+", text))
    return {t for t in toks if len(t) >= 2 or t.isdigit()}


_ROMAN = {"i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"}


def _markers(text: str) -> set[str]:
    """What tells numbered parts apart: "Part A" vs "Part B", "Εργασία 1" vs "Εργασία 2"."""
    toks = (normalise(t) for t in re.split(r"\W+", text))
    return {t for t in toks if t and (t.isdigit() or len(t) == 1 or t in _ROMAN)}


def _overlap(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def _cited(project: Mapping[str, Any]) -> set[str]:
    cited = {
        nfc_id(ref.get("source_id"))
        for field in PROJECT_FIELDS
        for item in project.get(field) or []
        for ref in item.get("sources") or []
        if ref.get("source_id")
    }
    return cited | {
        nfc_id(ref.get("source_id"))
        for ref in project.get("project_sources") or []
        if isinstance(ref, Mapping) and ref.get("source_id")
    }


def match_projects(
    prev: Sequence[Mapping[str, Any]], curr: Sequence[Mapping[str, Any]]
) -> dict[int, int]:
    """Which current project is which previous one (current index -> previous index).

    Same title (normalised) first. Then a renamed project: same kind, and its title words and
    cited sources overlap enough. Each previous project is used at most once."""
    pairs: dict[int, int] = {}
    free_prev = set(range(len(prev)))
    for ci, c in enumerate(curr):
        key = normalise(str(c.get("title") or ""))
        for pi in sorted(free_prev):
            if key and normalise(str(prev[pi].get("title") or "")) == key:
                pairs[ci] = pi
                free_prev.discard(pi)
                break
    scored: list[tuple[float, int, int]] = []
    for ci, c in enumerate(curr):
        if ci in pairs:
            continue
        for pi in free_prev:
            p = prev[pi]
            if p.get("kind") != c.get("kind"):
                continue
            # Another numbered part is other work, however much else the two share.
            if _markers(str(p.get("title") or "")) != _markers(str(c.get("title") or "")):
                continue
            score = _overlap(
                _title_words(str(p.get("title") or "")), _title_words(str(c.get("title") or ""))
            ) + 0.5 * _overlap(_cited(p), _cited(c))
            if score >= RENAME_SCORE:
                scored.append((score, ci, pi))
    for _score, ci, pi in sorted(scored, key=lambda x: (-x[0], x[1], x[2])):
        if ci not in pairs and pi in free_prev:
            pairs[ci] = pi
            free_prev.discard(pi)
    return pairs


def assign_project_ids(
    projects: Sequence[Mapping[str, Any]],
    course_id: int,
    previous: Mapping[str, Any] | None,
) -> list[dict[str, Any]]:
    """Give every project an `id` that survives rewording and renaming: a project that matches
    one in the previous extraction keeps that one's id; new work gets a fresh one."""
    prev: list[Mapping[str, Any]] = list((previous or {}).get("projects") or [])
    pairs = match_projects(prev, projects)
    ids: dict[int, str] = {}
    used: set[str] = set()

    def unique(pid: str) -> str:
        while pid in used:
            pid = hashlib.sha256(f"{pid}+".encode()).hexdigest()[:12]
        used.add(pid)
        return pid

    for ci, pi in sorted(pairs.items()):  # kept ids first, so new work never takes one
        old = prev[pi]
        ids[ci] = unique(str(old.get("id") or project_id(course_id, str(old.get("title") or ""))))
    for ci, c in enumerate(projects):
        if ci not in ids:
            ids[ci] = unique(project_id(course_id, str(c.get("title") or "")))
    return [
        {"id": ids[ci], **{k: v for k, v in c.items() if k != "id"}}
        for ci, c in enumerate(projects)
    ]


def estimate_cost(exts: Sequence[CourseExtraction]) -> float:
    """Estimated USD cost for a set of dry-run CourseExtractions."""
    cost = 0.0
    for e in exts:
        for _src, tokens in e.estimates:
            cost += price(SCREEN_MODEL, tokens, tokens // 20)
        if e.needs_assemble:
            cost += price(ASSEMBLE_MODEL, e.assemble_tokens, STAGE2_OUTPUT_TOKENS)
    return cost


def _stage2_from_cache(
    cs: CourseSources, year: str, screen: list[Source], cache: Path
) -> tuple[bool, int]:
    """(stage 2 due?, estimated input tokens). Stage 2 reads whole sources now, so the size
    comes from the real prompt: exact when every stage 1 note is cached, else the cached part
    plus each unscreened source that has hand-in words (those certainly reach stage 2)."""
    tmp = CourseExtraction(course=cs, year=year)
    missing = 0
    for s in screen:
        notes = load_cached(cache / "notes" / f"{screen_key(year, cs, s)}.json", SourceNotes)
        if notes is None:
            missing += min(s.chars, FULL_TEXT_LIMIT) if handin_pages(s) else 500
            continue
        tmp.results.append(SourceResult(s, "cached", notes, current=year))
    tmp.results.sort(key=lambda r: r.source.id)
    prompt = assemble_prompt(tmp)
    system = ASSEMBLE_SYSTEM.format(year=year)
    tokens = int((len(system) + len(prompt) + missing) / CHARS_PER_TOKEN)
    if missing:
        return True, tokens
    if not prompt:
        return False, 0
    key = _key("assemble", PROMPT_VERSION, ASSEMBLE_MODEL, system, prompt)
    return not (cache / "projects" / f"{key}.json").is_file(), tokens


def extract_course(
    cdir: Path,
    llm: LLM | None,
    *,
    moodle_url: str = "",
    now: datetime | None = None,
    force: bool = False,
    workers: int = 4,
    progress: Callable[[str], None] = lambda _msg: None,
    track: list[CourseExtraction] | None = None,
) -> CourseExtraction:
    """Run both stages for one course. With llm=None this is a dry run: no API calls.
    `track` receives the result before any call, so usage is known even after Ctrl-C."""
    now = now or datetime.now(UTC)
    year = academic_year(now)
    cs = collect(cdir, moodle_url, now)
    ext = CourseExtraction(course=cs, year=year)
    if track is not None:
        track.append(ext)
    screen = to_screen(cs)
    screen_ids = {s.id for s in screen}
    ext.screen_count = len(screen)
    for s in cs.sources:
        if s.skipped:
            ext.results.append(SourceResult(s, "skipped", error=s.skipped, current=year))
        elif s.id not in screen_ids:
            ext.results.append(SourceResult(s, "past_year", current=year))

    cache = cdir / "cache"
    if llm is None:  # dry run: estimate what is not cached yet, per source
        for s in screen:
            if force or not (cache / "notes" / f"{screen_key(year, cs, s)}.json").is_file():
                tokens = int(len(screen_prompt(cs, s)) / CHARS_PER_TOKEN) + 700
                ext.estimates.append((s, tokens))
                ext.estimate_tokens += tokens
        # Stage 2 can be due even with stage 1 cached (it failed before, a source vanished, etc.).
        previous = read_json(cdir / "extraction.json", {})
        due, ext.assemble_tokens = _stage2_from_cache(cs, year, screen, cache)
        ext.needs_assemble = bool(
            ext.estimates
            or force
            or previous.get("errors")
            or previous.get("prompt_version") != PROMPT_VERSION
            or due
        )
        return ext

    _screen_all(ext, llm, screen, cache / "notes", force, workers, progress)
    ext.results.sort(key=lambda r: r.source.id)  # stable stage-2 input, whatever the finish order
    if any(r.status == "error" for r in ext.results):
        ext.errors.append("projects not built: some sources failed in stage 1 (re-run to retry)")
        write_extraction(cdir, ext, now)  # replace any older file: it must not look current
        return ext

    prompt = assemble_prompt(ext)
    if prompt:
        system = ASSEMBLE_SYSTEM.format(year=year)
        key = _key("assemble", PROMPT_VERSION, ASSEMBLE_MODEL, system, prompt)
        path = cache / "projects" / f"{key}.json"
        result = None if force else load_cached(path, CourseProjects)
        if result is not None:
            ext.assemble_cached = True
        else:
            progress("  assembling projects...")
            user_prompt = with_previous_titles(prompt, previous_project_titles(cdir))
            try:
                result, usage = llm.parse(
                    model=ASSEMBLE_MODEL,
                    system=system,
                    user=user_prompt,
                    schema=CourseProjects,
                    effort="high",
                )
            except FatalExtractError:
                raise
            except ExtractError as exc:
                ext.usage.add(exc.usage or Usage())
                ext.errors.append(f"projects not built: {exc}")
                write_extraction(cdir, ext, now)
                return ext
            ext.usage.add(usage)
            write_json(path, result.model_dump(), "")
        by_id = {s.id: s for s in cs.sources}
        tree, ext.quotes_checked, ext.quotes_failed = verify_tree(
            [p.model_dump() for p in result.projects], by_id
        )
        kept, gated = gate(tree, ext.results)
        doc_types = {r.source.id: r.notes.doc_type if r.notes else None for r in ext.results}
        ext.projects = [check_due_text(index_sources(p, by_id, doc_types), by_id) for p in kept]
        model_rejected, _, _ = verify_tree([r.model_dump() for r in result.rejected], by_id)
        ext.rejected = [{**r, "by": "model"} for r in model_rejected] + gated
        ext.possible_handins = missed_handins(ext.projects, ext.rejected, ext.results)
    write_extraction(cdir, ext, now)
    return ext


def _facts_out(r: SourceResult) -> list[dict[str, Any]]:
    if not r.notes:
        return []
    by_id = {r.source.id: r.source}
    out = []
    for f in r.notes.facts:
        ref = verify_ref({"source_id": r.source.id, "page": f.page, "quote": f.quote}, by_id)
        out.append({**f.model_dump(), "page": ref["page"], "verified": ref["verified"]})
    return out


def _stamp_from_iso(iso: str, fallback: datetime) -> str:
    try:
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return utc_stamp(dt.astimezone(UTC))
    except ValueError:
        return utc_stamp(fallback)


def write_extraction(cdir: Path, ext: CourseExtraction, now: datetime) -> None:
    cs = ext.course
    if ext.projects:
        ext.projects = assign_project_ids(ext.projects, cs.course_id, previous_extraction(cdir))
    sources = []
    for r in sorted(ext.results, key=lambda r: r.source.id):
        s = r.source
        sources.append(
            {
                "id": s.id,
                "kind": s.kind,
                "title": s.title,
                "url": s.url,
                "date": s.date,
                "status": r.status if r.status != "cached" else "screened",
                "year": r.year if r.notes or r.status == "past_year" else s.year,
                "relevant": bool(r.notes and r.notes.relevant),
                "doc_type": r.notes.doc_type if r.notes else None,
                "academic_year": r.notes.academic_year if r.notes else None,
                "year_evidence": r.notes.year_evidence if r.notes else None,
                "facts": _facts_out(r),
                "note": r.error,
            }
        )
    payload = {
        "course": {"id": cs.course_id, "shortname": cs.shortname, "fullname": cs.fullname},
        "generated": now.isoformat(timespec="seconds"),
        "academic_year": ext.year,
        "models": {"screen": SCREEN_MODEL, "assemble": ASSEMBLE_MODEL},
        "prompt_version": PROMPT_VERSION,
        "projects": ext.projects,
        "rejected": ext.rejected,
        "open_questions": ext.open_questions,
        "possible_handins": ext.possible_handins,
        "quotes": {"checked": ext.quotes_checked, "unverified": ext.quotes_failed},
        "errors": ext.errors,  # non-empty: projects are missing or incomplete
        "sources": sources,
    }
    hist_dir = cdir / "extractions"
    # Preserve a pre-Phase-3 extraction.json in extractions/ before overwriting it.
    existing: Any = read_json(cdir / "extraction.json", None)
    if (
        isinstance(existing, dict)
        and not existing.get("errors")
        and "projects" in existing
        and (not hist_dir.is_dir() or not any(hist_dir.glob("*.json")))
    ):
        old_stamp = unique_stamp(
            hist_dir, _stamp_from_iso(str(existing.get("generated", "")), now), ".json"
        )
        write_json(hist_dir / f"{old_stamp}.json", existing, "")
    write_json(cdir / "extraction.json", payload, "")
    if not ext.errors:
        stamp = unique_stamp(hist_dir, utc_stamp(now), ".json")
        write_json(hist_dir / f"{stamp}.json", payload, "")


def course_dirs(data_dir: Path, course_ids: tuple[int, ...] = ()) -> list[Path]:
    root = data_dir / "courses"
    if not root.is_dir():
        return []
    dirs = sorted(p for p in root.iterdir() if p.is_dir() and (p / "course.json").is_file())
    if course_ids:
        wanted = {str(i) for i in course_ids}
        return [p for p in dirs if p.name.split("-", 1)[0] in wanted]
    skipped = {str(i) for i in skipped_courses(data_dir)}
    return [p for p in dirs if p.name.split("-", 1)[0] not in skipped]


def log_run(data_dir: Path, started: str, exts: list[CourseExtraction]) -> None:
    path = data_dir / "extract_log.json"
    runs: list[Any] = read_json(path, [])
    total = Usage()
    for e in exts:
        total.add(e.usage)
    runs.append(
        {
            "started": started,
            "finished": datetime.now(UTC).isoformat(timespec="seconds"),
            "calls": total.calls,
            "input_tokens": total.input_tokens,
            "output_tokens": total.output_tokens,
            "cost_usd": round(total.cost, 4),
            "courses": [
                {
                    "shortname": e.course.shortname,
                    "projects": len(e.projects),
                    "rejected": len(e.rejected),
                    "unverified_quotes": e.quotes_failed,
                    "errors": e.errors,
                }
                for e in exts
            ],
        }
    )
    write_json(path, runs, "")
