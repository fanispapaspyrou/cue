from __future__ import annotations

import json
import unicodedata
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from helpers import ATHENS, MOODLE, build_course, offer_file

from cue.cli import main, print_extraction
from cue.extract import (
    PROMPT_VERSION,
    CourseProjects,
    Effort,
    ExtractError,
    FatalExtractError,
    SourceNotes,
    T,
    Usage,
    assign_project_ids,
    check_due_text,
    classify_year,
    extract_course,
    find_quote,
    index_sources,
    match_projects,
    normalise,
    verify_ref,
)
from cue.sources import Page, Source, academic_year

NOW = datetime(2026, 12, 2, 12, tzinfo=ATHENS)

BRIEF_NOTES = {
    "relevant": True,
    "doc_type": "project_brief",
    "academic_year": "2026-2027",
    "year_evidence": "title says 2026-2027",
    "facts": [
        {
            "kind": "deadline",
            "text": "Report due",
            "when": "2026-12-15T23:59",
            "page": 1,  # wrong page on purpose: the quote is on page 2
            "quote": "Deadline 15/12/2026 at 23:59",
        }
    ],
}
POST_NOTES = {
    "relevant": True,
    "doc_type": "announcement",
    "academic_year": "2026-2027",
    "year_evidence": "posted 2026-11-20",
    "facts": [
        {
            "kind": "deadline",
            "text": "Deadline moved",
            "when": "2026-12-20",
            "page": 1,
            "quote": "The project deadline moves to 20/12/2026.",
        }
    ],
}
PROJECTS = {
    "projects": [
        {
            "title": "Semester project",
            "kind": "group_project",
            "work_mode": "group",
            "work_mode_basis": [],  # no proof: the gate must turn this into "unclear"
            "handin": [
                {
                    "text": "A PDF report is the deliverable",
                    "sources": [
                        {
                            "source_id": "file:Projects/brief.pdf",
                            "page": 2,
                            "quote": "Deliverable: one PDF report.",
                        }
                    ],
                }
            ],
            "obligation": "required",
            "obligation_basis": [],  # no proof: the gate must turn this into "unclear"
            "task_proof": [
                {
                    "text": "One PDF report",
                    "sources": [
                        {
                            "source_id": "file:Projects/brief.pdf",
                            "page": 2,
                            "quote": "Deliverable: one PDF report.",
                        }
                    ],
                }
            ],
            "deadlines": [
                {
                    "what": "Report",
                    "due": "2026-12-20",
                    "due_text": "20/12/2026",
                    "status": "changed",
                    "sources": [
                        {
                            "source_id": "post:501",
                            "page": 1,
                            "quote": "deadline moves to 20/12/2026",
                        },
                        {
                            "source_id": "file:Projects/brief.pdf",
                            "page": 2,
                            "quote": "Deadline 1 March 2027",  # invented: must be flagged
                        },
                    ],
                }
            ],
            "project_sources": [
                {"source_id": "file:Projects/brief.pdf", "role": "brief"},
                {"source_id": "file:Projects/invented.pdf", "role": "brief"},  # must be dropped
            ],
        }
    ],
    "rejected": [],
}


class FakeLLM:
    """Answers by source title; records every call. Never touches the network."""

    def __init__(
        self, fail_titles: tuple[str, ...] = (), projects: dict[str, Any] | None = None
    ) -> None:
        self.calls: list[tuple[str, str]] = []
        self.fail_titles = fail_titles
        self.projects = projects or PROJECTS
        self.notes = {"brief.pdf": BRIEF_NOTES, "Deadline moved": POST_NOTES}

    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        # Both stages run on Haiku: record the stage (by answer type), not the model name.
        self.calls.append(("assemble" if schema is CourseProjects else "screen", user))
        if schema is SourceNotes:
            title = user.split("Source: ", 1)[1].split("\n", 1)[0]
            if title in self.fail_titles:
                raise ExtractError("boom")
            data: dict[str, Any] = self.notes.get(
                title,
                {
                    "relevant": False,
                    "doc_type": "lecture",
                    "academic_year": None,
                    "year_evidence": None,
                    "facts": [],
                },
            )
            return schema.model_validate(data), Usage(1, 1000, 100, 0.001)
        assert schema is CourseProjects
        return schema.model_validate(self.projects), Usage(1, 5000, 800, 0.1)


def screened_titles(llm: FakeLLM) -> list[str]:
    return sorted(
        u.split("Source: ", 1)[1].split("\n", 1)[0] for m, u in llm.calls if m == "screen"
    )


def test_extract_course_end_to_end(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    llm = FakeLLM()
    ext = extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)

    # Past-year announcement, scan and xls are never sent to Claude.
    assert screened_titles(llm) == sorted(
        [
            "Course page (sections and descriptions)",
            "Deadline moved",
            "brief.pdf",
            "lecture1.pptx",
            "sheet.docx",
        ]
    )
    assert [m for m, _ in llm.calls].count("assemble") == 1
    assemble_input = next(u for m, u in llm.calls if m == "assemble")
    assert 'source id="file:Projects/brief.pdf"' in assemble_input
    assert "lecture1.pptx" not in assemble_input  # not relevant
    assert "Old exam" not in assemble_input  # past year

    assert ext.errors == []
    assert ext.quotes_checked == 4 and ext.quotes_failed == 1  # handin quote included
    refs = ext.projects[0]["deadlines"][0]["sources"]
    assert refs[0]["verified"] is True and refs[0]["url"].endswith("discuss.php?d=501")
    assert refs[1]["verified"] is False

    # Version 4: a classifier and index, with no retold instructions.
    p = ext.projects[0]
    assert "instructions" not in p and "summary" not in p and "open_questions" not in p
    assert p["work_mode"] == "unclear" and p["obligation"] == "unclear"  # no verified words
    assert p["deadlines"][0]["due_text_verified"] is True  # "20/12/2026" is in the post
    listed = {s["source_id"]: s for s in p["project_sources"]}
    assert set(listed) == {"file:Projects/brief.pdf", "post:501"}  # invented id dropped
    assert listed["file:Projects/brief.pdf"]["role"] == "brief"
    assert listed["file:Projects/brief.pdf"]["title"] == "brief.pdf"
    assert "/pluginfile.php/" in listed["file:Projects/brief.pdf"]["url"]
    assert listed["post:501"]["role"] == "supporting"  # added: a verified quote cites it
    assert listed["post:501"]["kind"] == "post"

    out = json.loads((cdir / "extraction.json").read_text(encoding="utf-8"))
    assert out["prompt_version"] == PROMPT_VERSION == 4
    assert out["academic_year"] == "2026-2027"
    assert out["quotes"] == {"checked": 4, "unverified": 1}
    srcs = {s["id"]: s for s in out["sources"]}
    assert srcs["post:400"]["status"] == "past_year"
    assert srcs["file:Projects/scan.pdf"]["status"] == "skipped"
    brief_fact = srcs["file:Projects/brief.pdf"]["facts"][0]
    assert brief_fact["verified"] is True and brief_fact["page"] == 2  # page corrected
    assert srcs["file:Lectures/lecture1.pptx"]["relevant"] is False


def test_second_run_uses_cache_and_force_does_not(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    again = FakeLLM()
    ext = extract_course(cdir, again, moodle_url=MOODLE, now=NOW)
    assert again.calls == []
    assert ext.assemble_cached and ext.usage.calls == 0
    assert ext.projects[0]["title"] == "Semester project"

    forced = FakeLLM()
    extract_course(cdir, forced, moodle_url=MOODLE, now=NOW, force=True)
    assert len(forced.calls) == 6


def test_changed_file_is_screened_again(tmp_path: Path) -> None:
    from helpers import make_pdf

    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    (cdir / "files/Projects/brief.pdf").write_bytes(
        make_pdf(["New brief for the semester project: deadline 10/1/2027"])
    )
    llm = FakeLLM()
    extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    assert screened_titles(llm) == ["brief.pdf"]


def test_stage1_failure_skips_stage2_and_is_retried(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    llm = FakeLLM(fail_titles=("sheet.docx",))
    ext = extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    assert any("sheet.docx" in e and "boom" in e for e in ext.errors)
    assert "assemble" not in [m for m, _ in llm.calls]
    retry = FakeLLM()
    ext = extract_course(cdir, retry, moodle_url=MOODLE, now=NOW)
    assert screened_titles(retry) == ["sheet.docx"] and ext.errors == []


def test_dry_run_makes_no_calls(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    ext = extract_course(cdir, None, moodle_url=MOODLE, now=NOW)
    assert ext.screen_count == 5 and ext.estimate_tokens > 0
    assert not (cdir / "extraction.json").exists()


def test_quote_matching_survives_pdf_spacing_accents_and_ellipsis() -> None:
    src = Source(
        id="file:x.pdf",
        kind="file",
        title="x.pdf",
        pages=[Page(1, "Εισαγωγή"), Page(2, "Η παράδοση της εργα-\nσίας γίνεται  έως 15/12.")],
    )
    assert normalise("Ά b-c\n") == "αbc"
    assert find_quote(src, 1, "παράδοση της εργασίας") == 2  # hyphen + line break, other page
    assert find_quote(src, 1, "ΠΑΡΑΔΟΣΗ ΤΗΣ ΕΡΓΑ- ΣΙΑΣ") == 2  # wrong page, still found
    assert find_quote(src, 2, "Η παράδοση ... έως 15/12") == 2
    assert find_quote(src, 2, "έως 16/12") is None
    assert find_quote(src, 2, "...") is None


def test_cli_extract_dry_run(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    build_course(tmp_path / "data")
    env = tmp_path / "test.env"
    env.write_text(f"MOODLE_URL={MOODLE}\n", encoding="utf-8")  # no Moodle token needed
    code = main(
        ["extract", "--dry-run", "--data-dir", str(tmp_path / "data"), "--env-file", str(env)]
    )
    out = capsys.readouterr().out
    assert code == 0
    assert "InfIntro: 5 sources to screen" in out
    assert "Estimated cost" in out


def test_cli_extract_without_data(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    env = tmp_path / "test.env"
    env.write_text(f"MOODLE_URL={MOODLE}\n", encoding="utf-8")
    code = main(["extract", "--data-dir", str(tmp_path / "none"), "--env-file", str(env)])
    assert code == 2 and "Run `cue fetch` first" in capsys.readouterr().err


# ---------- reviewer findings ----------


@pytest.mark.parametrize(
    ("label", "verdict"),
    [
        ("2026-2027", "current"),
        ("2026-27", "current"),
        ("2026/2027", "current"),
        ("2026–2027", "current"),  # en dash
        ("Ακαδημαϊκό έτος 2026 - 2027", "current"),
        ("2027", "current"),  # spring semester 2027
        ("2026", "unknown"),  # spring 2026 (past) or autumn 2026 (current)
        ("2025-2026", "past"),
        ("2023", "past"),
        ("2027-2028", "unknown"),
        ("next year", "unknown"),
        (None, None),
        ("", None),
    ],
)
def test_classify_year_tolerates_formats(label: str | None, verdict: str | None) -> None:
    assert classify_year(label, "2026-2027") == verdict


def test_brief_with_loose_year_label_still_reaches_stage2(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    llm = FakeLLM()
    llm.notes["brief.pdf"] = {**BRIEF_NOTES, "academic_year": "2026-27"}
    extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    assemble_input = next(u for m, u in llm.calls if m == "assemble")
    assert 'source id="file:Projects/brief.pdf"' in assemble_input


def test_academic_year_uses_athens_midnight() -> None:
    # 31 Aug 22:30 UTC is already 1 Sept 01:30 in Athens.
    assert academic_year(datetime(2026, 8, 31, 22, 30, tzinfo=UTC)) == "2026-2027"


def test_short_or_out_of_order_quotes_do_not_verify() -> None:
    src = Source(
        id="file:x.pdf",
        kind="file",
        title="x.pdf",
        pages=[Page(1, "Εργασία 2026. Η παράδοση γίνεται στο Moodle. Εξετάσεις 15/01.")],
    )
    assert find_quote(src, 1, "2026") is None
    assert find_quote(src, 1, "Εργασία") is None
    assert find_quote(src, 1, "Η παράδοση γίνεται στο Moodle") == 1
    assert find_quote(src, 1, "Η παράδοση γίνεται ... Εξετάσεις 15/01") == 1
    assert find_quote(src, 1, "Εξετάσεις 15/01 ... Η παράδοση γίνεται") is None


def test_corrected_page_keeps_the_cited_page() -> None:
    src = Source(
        id="file:x.pdf",
        kind="file",
        title="x.pdf",
        pages=[Page(1, "a"), Page(2, "Παράδοση έως 15/12 στο eclass")],
    )
    ref = verify_ref(
        {"source_id": "file:x.pdf", "page": 1, "quote": "Παράδοση έως 15/12"}, {"file:x.pdf": src}
    )
    assert ref["verified"] and ref["page"] == 2 and ref["cited_page"] == 1


def test_same_file_filed_twice_is_screened_once(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    manifest = json.loads((cdir / "manifest.json").read_text(encoding="utf-8"))
    entry = next(v for v in manifest["files"].values() if v["path"] == "Projects/brief.pdf")
    copy = cdir / "files/Projects/Folder/brief.pdf"
    copy.parent.mkdir(parents=True)
    copy.write_bytes((cdir / "files/Projects/brief.pdf").read_bytes())
    manifest["files"]["https://moodle.test/copy"] = {**entry, "path": "Projects/Folder/brief.pdf"}
    (cdir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    offer_file(cdir, "https://moodle.test/copy", "brief.pdf")
    llm = FakeLLM()
    ext = extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    # Same title, section, date and text: one call, both sources get the notes.
    assert screened_titles(llm).count("brief.pdf") == 1
    statuses = {r.source.id: r.status for r in ext.results}
    assert statuses["file:Projects/brief.pdf"] == statuses["file:Projects/Folder/brief.pdf"]


def test_corrupt_cache_file_is_redone(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    for f in (cdir / "cache/notes").glob("*.json"):
        f.write_text("{broken", encoding="utf-8")
    llm = FakeLLM()
    ext = extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    assert len(screened_titles(llm)) == 5 and ext.errors == []


class FatalLLM(FakeLLM):
    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        # Both stages run on Haiku: record the stage (by answer type), not the model name.
        self.calls.append(("assemble" if schema is CourseProjects else "screen", user))
        raise FatalExtractError("Invalid Anthropic API key")


def test_fatal_error_stops_without_running_queued_calls(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    llm = FatalLLM()
    with pytest.raises(FatalExtractError):
        extract_course(cdir, llm, moodle_url=MOODLE, now=NOW, workers=1)
    assert len(llm.calls) == 1  # the other 4 sources were cancelled, not billed


class CutOffLLM(FakeLLM):
    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        if "Source: sheet.docx" in user:
            self.calls.append(("assemble" if schema is CourseProjects else "screen", user))
            raise ExtractError("Claude's answer was cut off", Usage(1, 2000, 32000, 0.02))
        return super().parse(model=model, system=system, user=user, schema=schema, effort=effort)


def test_failed_call_is_still_counted_and_reported(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cdir = build_course(tmp_path)
    ext = extract_course(cdir, CutOffLLM(), moodle_url=MOODLE, now=NOW)
    assert ext.usage.output_tokens >= 32000
    print_extraction(ext)
    out = capsys.readouterr().out
    assert "projects not built" in out and "no graded work" not in out


def test_cli_fatal_error_exits_2_and_logs_usage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    build_course(tmp_path / "data")
    env = tmp_path / "test.env"
    env.write_text(f"MOODLE_URL={MOODLE}\n", encoding="utf-8")
    monkeypatch.setattr("cue.cli.AnthropicLLM", lambda key: FatalLLM())
    code = main(["extract", "--data-dir", str(tmp_path / "data"), "--env-file", str(env)])
    assert code == 2
    assert "Invalid Anthropic API key" in capsys.readouterr().err
    log = json.loads((tmp_path / "data/extract_log.json").read_text(encoding="utf-8"))
    assert len(log) == 1


def test_literal_dots_in_a_quote_are_not_an_ellipsis() -> None:
    text = "Η παράδοση θα πρέπει να γίνει σε ένα έγγραφο pdf με ονομασία ΑΜ.ΑΜ.ΑΜ.....pdf (Δηλαδή)"
    src = Source(id="file:b.pdf", kind="file", title="b.pdf", pages=[Page(1, text)])
    quote = "Η παράδοση θα πρέπει να γίνει σε ένα έγγραφο pdf με ονομασία ΑΜ.ΑΜ.ΑΜ.....pdf"
    assert find_quote(src, 1, quote) == 1
    assert find_quote(src, 1, "ΑΜ.ΑΜ.ΑΜ.....pdf (Δηλαδή) ... Η παράδοση θα") is None


@pytest.mark.parametrize(
    ("label", "verdict"),
    [
        ("2026-03", "unknown"),
        ("2026-01-15", "unknown"),
        ("2025-03", "past"),
        ("2026-2028", "unknown"),
    ],
)
def test_dates_are_not_year_ranges(label: str, verdict: str) -> None:
    assert classify_year(label, "2026-2027") == verdict


def test_failed_run_replaces_old_extraction(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    (cdir / "files/Exercises/sheet.docx").unlink()
    from helpers import make_docx

    make_docx(cdir / "files/Exercises/sheet.docx", ["Exercise 3 changed"])
    extract_course(cdir, CutOffLLM(), moodle_url=MOODLE, now=NOW)
    out = json.loads((cdir / "extraction.json").read_text(encoding="utf-8"))
    assert out["projects"] == [] and out["errors"]


def test_dry_run_counts_stage2_when_only_it_is_missing(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    assert not extract_course(cdir, None, moodle_url=MOODLE, now=NOW).needs_assemble
    data = json.loads((cdir / "extraction.json").read_text(encoding="utf-8"))
    data["errors"] = ["projects not built: boom"]
    (cdir / "extraction.json").write_text(json.dumps(data), encoding="utf-8")
    dry = extract_course(cdir, None, moodle_url=MOODLE, now=NOW)
    assert dry.estimates == [] and dry.needs_assemble


def test_new_stage2_version_keeps_every_cached_stage1_note(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Stage 1 keys depend on SCREEN_PROMPT_VERSION only: a stage 2 change costs no re-screening."""
    import cue.extract as ex

    cdir = build_course(tmp_path)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=NOW)
    monkeypatch.setattr(ex, "PROMPT_VERSION", 99)
    llm = FakeLLM()
    extract_course(cdir, llm, moodle_url=MOODLE, now=NOW)
    assert [m for m, _ in llm.calls] == ["assemble"]  # no stage 1 call


def _src(sid: str, title: str, text: str = "text") -> Source:
    return Source(id=sid, kind=sid.split(":", 1)[0], title=title, pages=[Page(1, text)], url="u")


def test_index_sources_checks_ids_normalises_and_adds_cited_sources() -> None:
    nfc = unicodedata.normalize("NFC", "file:Εργασία.pdf")
    nfd = unicodedata.normalize("NFD", nfc)
    by_id = {
        nfc: _src(nfc, "Εργασία.pdf"),
        "file:syllabus.pdf": _src("file:syllabus.pdf", "Syllabus"),
        "file:guide.pdf": _src("file:guide.pdf", "Guide"),
        "post:1": _src("post:1", "News"),
    }
    project = {
        "title": "Project",
        "project_sources": [
            {"source_id": nfd, "role": "supporting"},
            {"source_id": nfc, "role": "brief"},  # listed twice: brief wins
            {"source_id": "file:made-up.pdf", "role": "brief"},
        ],
        "handin": [{"text": "x", "sources": [{"source_id": "file:guide.pdf", "verified": True}]}],
        "deadlines": [
            {"what": "x", "sources": [{"source_id": "post:1", "verified": True}]},
            {"what": "y", "sources": [{"source_id": "file:syllabus.pdf", "verified": False}]},
        ],
    }
    doc_types = {"file:guide.pdf": "project_brief", "post:1": "announcement"}
    out = index_sources(project, by_id, doc_types)["project_sources"]
    assert [(s["source_id"], s["role"]) for s in out] == [
        ("file:guide.pdf", "brief"),  # cited, and stage 1 called it a brief
        (nfc, "brief"),
        ("post:1", "supporting"),
    ]  # the unverified syllabus quote adds nothing, the made-up id is gone
    assert out[1]["title"] == "Εργασία.pdf" and out[1]["url"] == "u" and out[1]["kind"] == "file"

    # A lecture deck is never a brief, whatever stage 2 says.
    deck = {"project_sources": [{"source_id": "file:syllabus.pdf", "role": "brief"}]}
    listed = index_sources(deck, by_id, {"file:syllabus.pdf": "lecture"})["project_sources"]
    assert [s["role"] for s in listed] == ["supporting"]
    # A syllabus stays the brief when it is the only description of the work...
    only = index_sources(deck, by_id, {"file:syllabus.pdf": "course_info"})["project_sources"]
    assert [s["role"] for s in only] == ["brief"]
    # ...and not when the work has a brief of its own.
    both = {"project_sources": [*deck["project_sources"], {"source_id": nfc, "role": "brief"}]}
    types = {"file:syllabus.pdf": "course_info", nfc: "project_brief"}
    roles = {
        s["source_id"]: s["role"] for s in index_sources(both, by_id, types)["project_sources"]
    }
    assert roles == {nfc: "brief", "file:syllabus.pdf": "supporting"}
    # ...including a brief that only a verified quote cites (else the whole syllabus goes into
    # the Copy for AI pack as a brief).
    cited = {**deck, "handin": project["handin"]}
    types = {"file:syllabus.pdf": "course_info", "file:guide.pdf": "project_brief"}
    roles = {
        s["source_id"]: s["role"] for s in index_sources(cited, by_id, types)["project_sources"]
    }
    assert roles == {"file:guide.pdf": "brief", "file:syllabus.pdf": "supporting"}


def test_project_keeps_its_id_from_v3_to_v4_even_when_renamed() -> None:
    v3 = {
        "id": "abc123",
        "title": "Ομαδική εργασία εξαμήνου",
        "kind": "group_project",
        "instructions": [{"text": "x", "sources": [{"source_id": "file:brief.pdf"}]}],
        "deliverables": [{"text": "y", "sources": [{"source_id": "file:brief.pdf"}]}],
    }
    v4 = {
        "title": "Εργασία εξαμήνου",
        "kind": "group_project",
        "handin": [{"text": "x", "sources": [{"source_id": "file:brief.pdf"}]}],
        "project_sources": [{"source_id": "file:brief.pdf", "role": "brief"}],
    }
    assert match_projects([v3], [v4]) == {0: 0}
    assert assign_project_ids([v4], 47, {"projects": [v3]})[0]["id"] == "abc123"


def test_due_text_is_verified_only_when_the_source_says_it() -> None:
    by_id = {"post:1": _src("post:1", "News", "Παράδοση έως 21.10.2026 @ 23:59 στο eduportal")}
    project = {
        "deadlines": [
            {"due_text": "21.10.2026 @ 23:59", "sources": [{"source_id": "post:1"}]},
            {"due_text": "end of October", "sources": [{"source_id": "post:1"}]},
        ]
    }
    out = check_due_text(project, by_id)["deadlines"]
    assert [d["due_text_verified"] for d in out] == [True, False]


def test_cli_summary_shows_announcement_date(capsys: pytest.CaptureFixture[str]) -> None:
    from cue.cli import _ref

    ref = {"source_id": "post:501", "title": "Deadline moved", "date": 1795000000, "verified": True}
    assert _ref(ref).startswith("announcement ") and "Deadline moved [ok]" in _ref(ref)
