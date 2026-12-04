"""The hand-in rule: what may be listed as a project, enforced in code after the model."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from helpers import ATHENS

from cue.evaluate import score_course
from cue.extract import (
    CourseExtraction,
    SourceNotes,
    SourceResult,
    assemble_prompt,
    fold,
    gate,
    handin_pages,
)
from cue.sources import CourseSources, Page, Source

YEAR = "2026-2027"
NOW = int(datetime(2026, 11, 1, tzinfo=ATHENS).timestamp())
OLD = int(datetime(2020, 6, 18, tzinfo=ATHENS).timestamp())


def _result(
    sid: str,
    *,
    kind: str = "file",
    date: int = NOW,
    year: str = "current",
    label: str | None = None,
) -> SourceResult:
    src = Source(id=sid, kind=kind, title=sid, pages=[Page(1, "text")], date=date, year=year)
    notes = SourceNotes(
        relevant=True, doc_type="other", academic_year=label, year_evidence=None, facts=[]
    )
    return SourceResult(src, "screened", notes, current=YEAR)


def _ref(sid: str, verified: bool = True) -> dict[str, Any]:
    return {"source_id": sid, "page": 1, "quote": "q", "verified": verified}


def _project(title: str, sid: str = "file:brief.pdf", **over: Any) -> dict[str, Any]:
    p: dict[str, Any] = {
        "title": title,
        "kind": "group_project",
        "summary": "",
        "handin": [{"text": "send by e-mail", "sources": [_ref(sid)]}],
        "obligation": "required",
        "obligation_basis": [{"text": "υποχρεωτική", "sources": [_ref(sid)]}],
        "instructions": [{"text": "do it", "sources": [_ref(sid)]}],
        "deliverables": [],
        "deadlines": [],
        "rules": [],
        "grading": [],
        "conflicts": [],
    }
    p.update(over)
    return p


def test_gate_keeps_a_project_proven_by_a_pdf_alone() -> None:
    kept, rejected = gate([_project("Semester project")], [_result("file:brief.pdf")])
    assert [p["title"] for p in kept] == ["Semester project"] and rejected == []
    assert kept[0]["obligation"] == "required"


def test_gate_rejects_exercises_without_verified_handin_proof() -> None:
    no_proof = _project("Excel Άσκηση 2", handin=[])
    fake_proof = _project(
        "MATLAB", handin=[{"text": "x", "sources": [_ref("file:brief.pdf", verified=False)]}]
    )
    kept, rejected = gate([no_proof, fake_proof], [_result("file:brief.pdf")])
    assert kept == []
    assert [(r["title"], r["reason"], r["by"]) for r in rejected] == [
        ("Excel Άσκηση 2", "no_handin", "gate"),
        ("MATLAB", "no_handin", "gate"),
    ]


def test_gate_rejects_work_with_nothing_to_do_yet() -> None:
    _, rejected = gate(
        [_project("Εργασίες στο σπίτι", instructions=[], deliverables=[])],
        [_result("file:brief.pdf")],
    )
    assert rejected[0]["reason"] == "not_yet"


def test_gate_rejects_old_files_unless_a_current_source_says_hand_it_in() -> None:
    old = _result("file:old.pdf", date=OLD, year="past")  # Moodle date 2020, no year label
    assert old.year == "unknown"
    post = _result("post:9", kind="post")
    _, rejected = gate([_project("MATLAB III", "file:old.pdf")], [old])
    assert rejected[0]["reason"] == "old"

    # A current announcement cited for something else does not make an old order current.
    p = _project("MATLAB III", "file:old.pdf")
    p["deadlines"] = [{"what": "x", "sources": [_ref("post:9")]}]
    _, rejected = gate([p], [old, post])
    assert rejected[0]["reason"] == "old"

    # The same old brief, with a current announcement saying to hand it in, is this year's work.
    p = _project("MATLAB III", "file:old.pdf")
    p["handin"].append({"text": "submit it", "sources": [_ref("post:9")]})
    kept, _ = gate([p], [old, post])
    assert len(kept) == 1


def test_gate_judges_linked_pages_by_their_own_date() -> None:
    """An old video index re-linked from a 2026 lesson: "send me the results" is not this year's."""
    url = "link:http://prometheus.dmst.aueb.gr/IntroCS-001.txt"
    old_link = _result(url, kind="link", date=OLD, year="past")
    page = _result("course:page", kind="course", date=0, year="unknown")
    p = _project("Άσκηση 01", url)
    p["instructions"].append({"text": "x", "sources": [_ref("course:page")]})
    _, rejected = gate([p], [old_link, page])
    assert rejected[0]["reason"] == "old"

    new_link = _result(url, kind="link", date=NOW, year="current")
    kept, _ = gate([_project("Άσκηση 01", url)], [new_link])
    assert len(kept) == 1


def test_gate_counts_live_course_page_as_current() -> None:
    page = _result("course:page", kind="course", date=0, year="unknown")
    kept, _ = gate([_project("Task on the course page", "course:page")], [page])
    assert len(kept) == 1


def test_screen_prompt_marks_link_context_as_not_year_evidence() -> None:
    from cue.extract import screen_prompt

    src = Source(
        id="link:x",
        kind="link",
        title="Περιεχόμενα (prometheus.dmst.aueb.gr)",
        pages=[Page(1, "Sunday 25 October 2020")],
        date=OLD,
        section="(23 Οκτ 2026) Εισαγωγή στη Γραμμή Εντολών",
    )
    prompt = screen_prompt(CourseSources(1, "C", "Course"), src)
    assert "Linked from: (23 Οκτ 2026)" in prompt and "NOT evidence" in prompt
    assert "Server date: 2020-06-18" in prompt and "Section:" not in prompt


def test_gate_downgrades_unproven_obligation_to_unclear() -> None:
    p = _project("Project", obligation="optional", obligation_basis=[])
    kept, _ = gate([p], [_result("file:brief.pdf")])
    assert kept[0]["obligation"] == "unclear"


def test_fold_and_handin_pages_ignore_accents_and_case() -> None:
    assert fold("Παραδοτέο  ΕΡΓΑΣΙΑΣ") == "παραδοτεο εργασιασ"  # ς and σ fold alike
    src = Source(
        id="file:x",
        kind="file",
        title="x",
        pages=[Page(1, "Θεωρία"), Page(2, "Η εργασία ΠΑΡΑΔΊΔΕΤΑΙ στο eduportal")],
    )
    assert handin_pages(src) == [2]


def test_assemble_prompt_includes_hand_in_wording_stage_1_missed() -> None:
    cs = CourseSources(1, "C", "Course")
    missed = Source(
        id="file:slides.pdf",
        kind="file",
        title="slides.pdf",
        pages=[Page(1, "Η ομαδική εργασία παραδίδεται στις 10/1.")],
    )
    lecture = Source(id="file:l2.pdf", kind="file", title="l2.pdf", pages=[Page(1, "Θεωρία")])
    irrelevant = SourceNotes(
        relevant=False, doc_type="lecture", academic_year=None, year_evidence=None, facts=[]
    )
    ext = CourseExtraction(
        course=cs,
        year=YEAR,
        results=[
            SourceResult(missed, "screened", irrelevant, current=YEAR),
            SourceResult(lecture, "screened", irrelevant, current=YEAR),
        ],
    )
    prompt = assemble_prompt(ext)
    assert 'source id="file:slides.pdf"' in prompt
    assert "Judge it yourself" in prompt and "παραδίδεται" in prompt
    assert "file:l2.pdf" not in prompt


def _extraction(projects: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "course": {"id": 2, "shortname": "MathI"},
        "errors": [],
        "projects": projects,
        "sources": [{"id": "file:brief.pdf", "title": "Εργασία Εξαμήνου 2026.pdf"}],
    }


def test_eval_scores_keep_drop_obligation_and_extras() -> None:
    labels = {
        "keep": [{"name": "Semester", "match": ["εξαμηνου"], "obligation": "required"}],
        "drop": [{"name": "Excel", "match": ["excel"]}],
    }
    good = score_course(_extraction([_project("Ομαδική εργασία")]), labels)
    assert good.failures == 0  # matched through the cited file's title

    bad = score_course(
        _extraction(
            [
                _project("Ομαδική εργασία", obligation="optional"),
                _project("Excel Άσκηση 2", "file:other"),
                _project("Something else", "file:other"),
            ]
        ),
        labels,
    )
    text = "\n".join(bad.lines)
    assert bad.failures == 3
    assert "obligation 'optional', expected 'required'" in text
    assert "should be left out: Excel" in text
    assert "unexpected project (not in labels): Something else" in text

    missing = score_course(_extraction([]), labels)
    assert "missing: Semester" in "\n".join(missing.lines)


def test_gate_needs_a_verified_instruction() -> None:
    p = _project("Project")
    p["instructions"] = [{"text": "x", "sources": [_ref("file:brief.pdf", verified=False)]}]
    _, rejected = gate([p], [_result("file:brief.pdf")])
    assert rejected[0]["reason"] == "not_yet"


def test_rule_change_is_not_reported_as_course_changes() -> None:
    from cue.changes import diff_extractions

    prev = {"prompt_version": 1, "errors": [], "projects": [_project("Exam")], "course": {"id": 2}}
    curr = {"prompt_version": 2, "errors": [], "projects": [], "course": {"id": 2}}
    assert diff_extractions(prev, curr) == []


def test_long_source_keeps_hand_in_pages_before_other_fact_pages() -> None:
    from cue.extract import EXCERPT_PAGES, FULL_TEXT_LIMIT, _excerpt

    filler = "x" * (FULL_TEXT_LIMIT // 10)
    pages = [Page(n, f"slide {n} {filler}") for n in range(1, 81)]
    src = Source(id="file:slides.pdf", kind="file", title="slides.pdf", pages=pages)
    facts = set(range(1, 11))  # more fact pages than fit
    text = _excerpt(src, facts | {60}, [60])
    assert "[page 60]" in text
    assert text.count("[page ") == EXCERPT_PAGES
    assert text.index("[page 1]") < text.index("[page 60]")  # still in page order


def _handin_source(
    sid: str,
    text: str,
    *,
    relevant: bool = True,
    quote: str = "Στείλτε μου τα αποτελέσματα στο seed@dmst.aueb.gr",
) -> SourceResult:
    from cue.extract import Fact

    src = Source(id=sid, kind="link", title="IntroCS-001.txt", pages=[Page(1, f"{text} {quote}")])
    src.date, src.year = NOW, "current"
    fact = Fact(
        kind="handin", text="Αποστολή αποτελεσμάτων με email", when=None, page=1, quote=quote
    )
    notes = SourceNotes(
        relevant=relevant, doc_type="other", academic_year=YEAR, year_evidence=None, facts=[fact]
    )
    return SourceResult(src, "screened", notes, current=YEAR)


def test_missed_handins_flags_hand_in_words_no_project_uses() -> None:
    from cue.extract import missed_handins, possible_handin_id

    sid = "link:https://prometheus.dmst.aueb.gr/IntroCS-001.txt"
    results = [_result("file:brief.pdf"), _handin_source(sid, "Άσκηση 01: εντολή date.")]
    kept, rejected = gate([_project("Semester project")], results)
    flagged = missed_handins(kept, rejected, results)
    assert [f["sources"][0]["source_id"] for f in flagged] == [sid]
    assert flagged[0]["sources"][0]["verified"] is True
    # The id depends on the source alone, so a hide survives a new stage 1 run.
    assert flagged[0]["id"] == possible_handin_id(sid)
    reworded = [_result("file:brief.pdf"), _handin_source(sid, "Άλλη διατύπωση.")]
    assert missed_handins(kept, rejected, reworded)[0]["id"] == flagged[0]["id"]

    # Cited by a kept project, even through an unverified quote: no question.
    loose = _project("Semester project")
    loose["rules"] = [{"text": "r", "sources": [{**_ref(sid), "verified": False}]}]
    assert missed_handins([loose], [], results) == []
    # Words that name a kept project are about that project: no question.
    named = [_handin_source(sid, "Ανακοίνωση.", quote="Το Semester project υποβάλλεται στο eclass")]
    assert missed_handins([_project("Semester project")], [], named) == []

    # A project citing it, or a settled rejection (old / exam / not yet), means no question.
    assert missed_handins([_project("Άσκηση 01", sid=sid)], [], results) == []
    for reason in ("old", "practice"):
        settled = [{"title": "x", "reason": reason, "sources": [_ref(sid)]}]
        assert missed_handins(kept, settled, results) == []
    # "no_handin" contradicts stage 1, so it is still flagged.
    contra = [{"title": "x", "reason": "no_handin", "sources": [_ref(sid)]}]
    assert len(missed_handins(kept, contra, results)) == 1
    # Irrelevant sources are not flagged.
    assert missed_handins(kept, [], [_handin_source(sid, "t", relevant=False)]) == []


def test_stage_2_runs_on_haiku_without_the_opus_fallback_beta() -> None:
    from cue.extract import ASSEMBLE_MODEL, FALLBACK_MODELS, STAGE2_OUTPUT_TOKENS, price

    assert ASSEMBLE_MODEL == "claude-haiku-5-5"
    assert ASSEMBLE_MODEL not in FALLBACK_MODELS  # Haiku has no server-side refusal fallback
    assert price(ASSEMBLE_MODEL, 50_000, STAGE2_OUTPUT_TOKENS) < 0.05
    assert price("claude-unknown", 1_000_000, 0) >= 4.0  # unknown model: the dearest price
