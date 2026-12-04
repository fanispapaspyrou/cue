"""Copy for AI: one project's official sources as a Markdown pack for any chatbot.

cue collects and Haiku only classifies; the chatbot the student already uses does the reading.
The pack holds the project's own sources in full (long supporting files as excerpts), this
year's announcements in full, and the title and Moodle link of everything else in the course.

Read-only and cheap: metadata comes from manifest.json, links.json and the newest snapshot;
text is read only for the sources that go in, from the text cache when there, and nothing is
written. The student's own local copy: course text stays as the teacher wrote it (no PII
redaction, which would remove the teacher's submission e-mail), but tokens and local paths go.
Never imported by cue.publish: nothing here may reach Supabase.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from cue.extract import handin_pages, normalise
from cue.fetch import clean_text, read_json
from cue.moodle import strip_token
from cue.sources import (
    ANNOUNCEMENT_WINDOW,
    ATHENS,
    Page,
    Source,
    Unread,
    _assignment_sources,
    _course_page_source,
    _page_sources,
    _post_sources,
    academic_year,
    file_catalog,
    latest_snapshot,
    link_catalog,
    load,
    post_activity,
)

PACK_SOFT_BUDGET = 55_000  # characters of source text; ~18K tokens of Greek
SUPPORTING_FULL_LIMIT = 15_000  # a supporting file longer than this goes in as an excerpt
ATTACHMENT_FULL_LIMIT = 8_000  # an announcement's attached file goes in when this short
CHARS_PER_TOKEN = 3.0  # rough, as in cue.extract (Greek tokenises densely)

STARTER_PROMPT = (
    "Read these official course sources for the project below. List exactly what I must hand "
    "in, every deadline/milestone (with the exact source name/page or announcement date), and "
    "team/submission rules. Flag anything that conflicts between sources, anything that looks "
    "like it is from a previous academic year, and any scanned/unreadable or linked files whose "
    "text was not included."
)

Mode = Literal["full", "excerpt", "unreadable", "announcement"]

WORK_MODE = {
    "group": "group",
    "individual": "individual",
    "either": "group or individual (students choose)",
}
OBLIGATION = {"required": "required", "optional": "optional"}

_TOKEN_PARAM = re.compile(r"([?&](?:ws)?token=)[^&\s)>\]\"']*", re.IGNORECASE)
_LOCAL_PATH = re.compile(r"(?<![\w/])(?:/Users|/home|/private/var|/var/folders)/[^\s)>\]\"']+")


def clean(text: str) -> str:
    """No Moodle tokens and no paths of this computer, whatever the source text holds."""
    text = _TOKEN_PARAM.sub(r"\1REDACTED", text)
    return _LOCAL_PATH.sub("[local path]", text)


def nfc(text: Any) -> str:
    return unicodedata.normalize("NFC", str(text or ""))


@dataclass
class PackStats:
    chars: int = 0
    approx_tokens: int = 0
    files_full: int = 0
    files_excerpted: int = 0
    files_unreadable: int = 0
    announcements: int = 0
    other_links: int = 0
    truncated: bool = False


@dataclass
class Pack:
    project_id: str
    course_id: int
    markdown: str
    stats: PackStats
    sources: list[dict[str, str]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "project_id": self.project_id,
            "course_id": self.course_id,
            "markdown": self.markdown,
            "stats": self.stats.__dict__,
            "sources": self.sources,
        }


def _when(ts: int, with_time: bool = False) -> str:
    if not ts:
        return "date unknown"
    fmt = "%Y-%m-%d %H:%M" if with_time else "%Y-%m-%d"
    return datetime.fromtimestamp(ts, ATHENS).strftime(fmt)


def _link(title: str, url: str) -> str:
    label = re.sub(r"([\[\]\\])", r"\\\1", clean(title).strip() or url)
    url = clean(strip_token(url)) if url else ""
    return f"[{label}](<{url}>)" if url.startswith(("http://", "https://")) else label


def _pages_text(pages: Iterable[Page], multi: bool) -> str:
    if not multi:
        return "\n\n".join(p.text for p in pages)
    return "\n\n".join(f"[page {p.n}]\n{p.text}" for p in pages)


def _excerpt_pages(src: Source, wanted: set[int]) -> list[Page]:
    """Stage 1's fact pages and the pages with hand-in wording, each with its neighbours."""
    around = {n + d for n in wanted | set(handin_pages(src)) for d in (-1, 0, 1)}
    return [p for p in src.pages if p.n in around]


@dataclass
class _Catalog:
    """Every source of the course by id, without the text of files or linked pages."""

    unread: dict[str, Unread]
    texts: dict[str, Source]  # announcements, pages, assignments, course page: text is cheap
    urls: list[dict[str, Any]]  # URL modules (Google Forms, Teams, GitHub...)
    discussions: list[dict[str, Any]]
    sections: dict[int, str]  # section number -> name, for URL modules


def _catalog(cdir: Path, moodle_url: str, current: str) -> _Catalog:
    unread = {nfc(u.source.id): u for u in file_catalog(cdir, current)}
    unread |= {nfc(u.source.id): u for u in link_catalog(cdir, current)}
    texts: dict[str, Source] = {}
    urls: list[dict[str, Any]] = []
    discussions: list[dict[str, Any]] = []
    sections: dict[int, str] = {}
    snap = latest_snapshot(cdir)
    if snap is not None:
        course: dict[str, Any] = read_json(cdir / "course.json", {})
        page = _course_page_source(snap, course, moodle_url)
        found = [page] if page else []
        found += _assignment_sources(snap, moodle_url, current)
        found += _page_sources(snap, moodle_url)
        found += _post_sources(snap, moodle_url, current)
        texts = {nfc(s.id): s for s in found}
        urls = [u for u in read_json(snap / "urls.json", []) if isinstance(u, dict)]
        discussions = [d for d in read_json(snap / "discussions.json", []) if isinstance(d, dict)]
        for i, sec in enumerate(read_json(snap / "contents.json", [])):
            if isinstance(sec, dict):
                sections[int(sec.get("section", i) or i)] = clean_text(str(sec.get("name") or ""))
    return _Catalog(unread, texts, urls, discussions, sections)


def _fact_pages(cdir: Path) -> dict[str, set[int]]:
    """Pages stage 1 found facts on, per source (from extraction.json)."""
    data: Any = read_json(cdir / "extraction.json", {})
    out: dict[str, set[int]] = {}
    for s in data.get("sources") or [] if isinstance(data, dict) else []:
        pages = {int(f.get("page") or 0) for f in s.get("facts") or [] if f.get("verified")}
        out[nfc(s.get("id"))] = {p for p in pages if p > 0}
    return out


def _quotes_for(project: Mapping[str, Any], source_id: str) -> list[str]:
    """Every quote the project cites from one source (to cut the course page down)."""
    out: list[str] = []

    def walk(obj: Any) -> None:
        if isinstance(obj, dict):
            if nfc(obj.get("source_id")) == source_id and obj.get("quote"):
                out.append(str(obj["quote"]))
            for v in obj.values():
                walk(v)
        elif isinstance(obj, list):
            for v in obj:
                walk(v)

    walk({k: v for k, v in project.items() if k != "project_sources"})
    return out


def _course_page_sections(src: Source, quotes: list[str]) -> str:
    """Only the sections of the course page a quote comes from: the rest is the course index,
    which the pack lists at the end anyway."""
    blocks = re.split(r"\n(?=## )", src.text)
    wanted = [normalise(q) for q in quotes if len(normalise(q)) >= 12]
    keep = [b for b in blocks if any(w in normalise(b) for w in wanted)]
    return "\n\n".join(keep)


class _Builder:
    def __init__(self, cdir: Path, project: Mapping[str, Any], catalog: _Catalog) -> None:
        self.cdir = cdir
        self.project = project
        self.cat = catalog
        self.cache = cdir / "cache" / "text"
        self.facts = _fact_pages(cdir)
        self.stats = PackStats()
        self.used = 0  # characters of source text so far
        self.included: set[str] = set()  # ids whose text is in the pack
        self.listed: list[dict[str, str]] = []

    def note(self, src: Source, mode: Mode) -> None:
        self.listed.append(
            {"source_id": src.id, "title": src.title, "url": clean(src.url), "mode": mode}
        )

    def text_of(self, source_id: str) -> Source | None:
        sid = nfc(source_id)
        if sid in self.cat.texts:
            return self.cat.texts[sid]
        item = self.cat.unread.get(sid)
        return load(item, self.cache, store=False) if item else None

    def block(self, src: Source, body: str, label: str = "") -> str:
        meta = [m for m in (label, _when(src.date) if src.date else "") if m]
        if src.url:
            meta.append(_link("open on Moodle", src.url))
        lines = [f"### {clean(src.title)}"]
        if meta:
            lines.append(" · ".join(meta))
        return "\n".join([*lines, "", clean(body).strip()])

    def unreadable(self, src: Source, why: str) -> str:
        self.stats.files_unreadable += 1
        self.note(src, "unreadable")
        return f"- {_link(src.title, src.url)}: text not included ({why})"

    def project_source(self, ref: Mapping[str, Any]) -> tuple[str, str]:
        """(markdown block, or "" when nothing to add; an unreadable-file line, or "")."""
        sid = nfc(ref.get("source_id"))
        role = "brief" if ref.get("role") == "brief" else "supporting"
        src = self.text_of(sid)
        if src is None:
            return "", ""
        if src.kind == "post" and src.year == "current":
            return "", ""  # in "This year's announcements", in full
        if src.skipped:
            return "", self.unreadable(src, src.skipped)
        label = "project brief" if role == "brief" else "mentions the project"
        if src.kind == "course":
            part = _course_page_sections(src, _quotes_for(self.project, sid))
            if not part:
                return "", ""  # only the course index: listed under everything else
            self.used += len(part)
            self.included.add(sid)
            self.note(src, "excerpt")
            return self.block(src, part, "course page, the sections about this project"), ""
        multi = len(src.pages) > 1
        left = PACK_SOFT_BUDGET - self.used
        whole = src.chars <= left and (role == "brief" or src.chars <= SUPPORTING_FULL_LIMIT)
        if whole:
            body = _pages_text(src.pages, multi)
            self.used += src.chars
            self.included.add(sid)
            if src.kind in ("file", "link"):
                self.stats.files_full += 1
            self.note(src, "full")
            return self.block(src, body, label), ""
        pages = _excerpt_pages(src, self.facts.get(sid, set()))
        if not pages:
            pages = src.pages[:2]
        shown = sum(len(p.text) for p in pages)
        if shown > max(left, 0):
            self.stats.truncated = True
            keep: list[Page] = []
            room = max(left, 4_000)  # always show the start of a project's own source
            for p in pages:
                if room - len(p.text) < 0 and keep:
                    break
                keep.append(p)
                room -= len(p.text)
            pages = keep
            shown = sum(len(p.text) for p in pages)
        self.used += shown
        self.included.add(sid)
        self.stats.files_excerpted += 1
        self.note(src, "excerpt")
        total = len(src.pages)
        url = clean(strip_token(src.url))
        head = f"[Excerpt: showing {len(pages)} of {total} pages — open full file on Moodle: {url}]"
        return self.block(src, f"{head}\n\n{_pages_text(pages, True)}", label), ""

    def same_section_unreadable(self) -> list[str]:
        """Files beside the project's own files that have no text: the chatbot must say so."""
        sections = {
            self.cat.unread[nfc(r.get("source_id"))].source.section
            for r in self.project.get("project_sources") or []
            if nfc(r.get("source_id")) in self.cat.unread
        }
        lines = []
        for sid, item in sorted(self.cat.unread.items()):
            src = item.source
            if src.kind != "file" or src.section not in sections or sid in self.included:
                continue
            if any(line_sid == sid for line_sid in (x["source_id"] for x in self.listed)):
                continue
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                lines.append(self.unreadable(loaded, loaded.skipped))
        return lines

    def announcements(self) -> list[str]:
        posts = [s for s in self.cat.texts.values() if s.kind == "post" and s.year == "current"]
        by_id = {str(d.get("discussion") or d.get("id")): d for d in self.cat.discussions}
        posts.sort(key=lambda s: self._activity(s, by_id), reverse=True)
        out: list[str] = []
        for src in posts:
            did = src.id.split(":", 1)[1]
            body = src.text
            if self.used + len(body) > PACK_SOFT_BUDGET and out:
                self.stats.truncated = True
                out.append(
                    f"- {_link(src.title, src.url)} ({_when(src.date)}): not included (pack full)"
                )
                continue
            self.used += len(body)
            self.included.add(src.id)
            self.stats.announcements += 1
            self.note(src, "announcement")
            parts = [self.block(src, body, "announcement")]
            for line in self._attachments(by_id.get(did) or {}):
                parts.append(line)
            out.append("\n\n".join(parts))
        return out

    def _activity(self, src: Source, by_id: dict[str, dict[str, Any]]) -> int:
        d = by_id.get(src.id.split(":", 1)[1])
        return post_activity(d, {}) if d else src.date

    def _attachments(self, discussion: Mapping[str, Any]) -> list[str]:
        out: list[str] = []
        names = {nfc(a.get("filename")) for a in discussion.get("attachments") or []}
        if not names:
            return out
        for sid, item in sorted(self.cat.unread.items()):
            src = item.source
            if src.kind != "file" or not sid.startswith("file:Announcements/"):
                continue
            if nfc(src.title) not in names or sid in self.included:
                continue
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                out.append(self.unreadable(loaded, loaded.skipped))
                continue
            room = PACK_SOFT_BUDGET - self.used
            if loaded.chars <= min(ATTACHMENT_FULL_LIMIT, room):
                self.used += loaded.chars
                self.included.add(sid)
                self.stats.files_full += 1
                self.note(loaded, "full")
                body = _pages_text(loaded.pages, len(loaded.pages) > 1)
                out.append(self.block(loaded, body, "attached to the announcement above"))
            else:
                out.append(
                    f"Attached file (too long to include): {_link(loaded.title, loaded.url)}"
                )
        return out

    def everything_else(self) -> list[str]:
        lines: list[str] = []
        files = [
            u.source
            for sid, u in self.cat.unread.items()
            if u.source.kind == "file" and sid not in self.included
        ]
        by_section: dict[str, list[Source]] = {}
        for src in files:
            by_section.setdefault(src.section or "Other files", []).append(src)
        for section in sorted(by_section):
            lines.append(f"\n**{clean(section)}**")
            for src in sorted(by_section[section], key=lambda s: s.title.casefold()):
                flag = ""
                if Path(src.title).suffix.lower() not in (
                    ".pdf",
                    ".pptx",
                    ".docx",
                    ".html",
                    ".htm",
                    ".txt",
                    ".md",
                ):
                    flag = f" (type {Path(src.title).suffix.lower() or 'unknown'}: no text)"
                lines.append(f"- {_link(src.title, src.url)}{flag}")
                self.stats.other_links += 1
        links = [
            u.source
            for sid, u in self.cat.unread.items()
            if u.source.kind == "link" and sid not in self.included
        ]
        if links:
            lines.append("\n**Linked university pages**")
            for src in sorted(links, key=lambda s: s.title.casefold()):
                lines.append(f"- {_link(src.title, src.url)}")
                self.stats.other_links += 1
        if self.cat.urls:
            lines.append("\n**Links on the course page** (forms, Teams, GitHub and the like)")
            for u in sorted(self.cat.urls, key=lambda u: int(u.get("section") or 0)):
                url = str(u.get("externalurl") or "")
                where = self.cat.sections.get(int(u.get("section") or -1), "")
                suffix = f" ({where})" if where else ""
                lines.append(f"- {_link(clean_text(str(u.get('name') or url)), url)}{suffix}")
                self.stats.other_links += 1
        rest = [
            s
            for sid, s in self.cat.texts.items()
            if s.kind in ("page", "assign", "course") and sid not in self.included
        ]
        if rest:
            lines.append("\n**Moodle pages and assignments**")
            for src in sorted(rest, key=lambda s: (s.kind != "course", s.title.casefold())):
                lines.append(f"- {_link(src.title, src.url)}")
                self.stats.other_links += 1
        return lines


def _snapshot(project: Mapping[str, Any], course: Mapping[str, Any]) -> list[str]:
    meta = course.get("course") or {}
    name = clean_text(str(meta.get("fullname") or meta.get("shortname") or ""))
    lines = [
        f"- Course: {name}",
        f"- Project: {project.get('title', '')}",
        f"- Group or individual: {WORK_MODE.get(str(project.get('work_mode')), 'not stated')}",
        f"- Required or optional: {OBLIGATION.get(str(project.get('obligation')), 'not stated')}",
    ]
    deadlines = project.get("deadlines") or []
    if not deadlines:
        lines.append("- Deadlines: none found in the sources")
    for d in deadlines:
        said = str(d.get("due_text") or "").strip()
        exact = f'"{said}"' if said and d.get("due_text_verified") else said
        due = exact or str(d.get("due") or "no date given")
        lines.append(f"- {d.get('what') or 'Deadline'}: {due}")
    return lines


def build_pack(
    cdir: Path,
    course: Mapping[str, Any],
    project: Mapping[str, Any],
    *,
    moodle_url: str = "",
    now: datetime | None = None,
) -> Pack:
    """The pack for one project of one course (`course` and `project` as `cue serve` reads them)."""
    current = academic_year(now or datetime.now(UTC))
    catalog = _catalog(cdir, moodle_url.rstrip("/"), current)
    b = _Builder(cdir, project, catalog)
    refs = sorted(project.get("project_sources") or [], key=lambda r: r.get("role") != "brief")
    blocks: list[str] = []
    unreadable: list[str] = []
    for ref in refs:
        block, line = b.project_source(ref)
        if block:
            blocks.append(block)
        if line:
            unreadable.append(line)
    unreadable += b.same_section_unreadable()
    announcements = b.announcements()
    rest = b.everything_else()

    md = [
        "# Copy for AI: course sources for one project",
        "",
        STARTER_PROMPT,
        "",
        "## Project",
        *_snapshot(project, course),
        "",
        "## Project sources (full text)",
        "",
        "\n\n".join(blocks) if blocks else "No readable source text for this project.",
    ]
    if unreadable:
        md += ["", "## Files without readable text (open them on Moodle)", *unreadable]
    md += ["", f"## This year's announcements ({current}), newest first", ""]
    md.append("\n\n".join(announcements) if announcements else "No announcements this year.")
    if len(catalog.discussions) >= ANNOUNCEMENT_WINDOW:
        md.append(
            f"\n(Moodle returned only the {ANNOUNCEMENT_WINDOW} most recent announcements: "
            "older ones are not here.)"
        )
    if rest:
        md += ["", "## Everything else in this course (titles and links only)", *rest]
    text = clean("\n".join(md)).strip() + "\n"
    b.stats.chars = len(text)
    b.stats.approx_tokens = int(len(text) / CHARS_PER_TOKEN)
    meta = course.get("course") or {}
    return Pack(
        project_id=str(project.get("id") or ""),
        course_id=int(meta.get("id") or 0),
        markdown=text,
        stats=b.stats,
        sources=b.listed,
    )


def site_url(data_dir: Path) -> str:
    """Moodle's address, from what `cue fetch` saved (no .env needed to serve a pack)."""
    info: Any = read_json(data_dir / "site_info.json", {})
    return str(info.get("siteurl") or "").rstrip("/") if isinstance(info, dict) else ""


__all__ = ["Pack", "PackStats", "build_pack", "clean", "site_url"]
