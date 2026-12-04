from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from helpers import ATHENS, MOODLE, build_course, make_pdf, ts, write
from test_extract import FakeLLM

from cue.changes import (
    append_changes,
    diff_extractions,
    diff_snapshots,
    format_event,
    load_changes,
    parse_since,
    record_project_changes,
    record_raw_changes,
)
from cue.cli import main
from cue.extract import extract_course

NOW = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)
DETECTED = NOW.isoformat(timespec="seconds")


def _make_snap(cdir: Path, name: str, **overrides: Any) -> Path:
    snap = cdir / "snapshots" / name
    defaults: dict[str, Any] = {
        "contents": [],
        "assignments": [],
        "discussions": [],
        "discussion_replies": {},
        "pages": [],
        "urls": [],
        "folders": [],
        "calendar": [],
    }
    defaults.update(overrides)
    for k, v in defaults.items():
        write(snap / f"{k}.json", v)
    return snap


def _file_item(name: str, ctx: int, rev: int, tm: int, size: int) -> dict[str, Any]:
    return {
        "type": "file",
        "filename": name,
        "filepath": "/",
        "fileurl": f"{MOODLE}/webservice/pluginfile.php/{ctx}/mod_resource/content/{rev}/{name}",
        "timemodified": tm,
        "filesize": size,
    }


def _course_dir(tmp_path: Path) -> Path:
    cdir = tmp_path / "courses" / "7-InfIntro"
    write(cdir / "course.json", {"id": 7, "shortname": "InfIntro", "fullname": "Intro CS"})
    write(
        cdir / "manifest.json",
        {
            "files": {
                f"{MOODLE}/webservice/pluginfile.php/10/mod_resource/content/-/brief.pdf": {
                    "path": "00 Projects/brief.pdf",
                    "filename": "brief.pdf",
                },
                f"{MOODLE}/webservice/pluginfile.php/11/mod_resource/content/-/extra.pdf": {
                    "path": "00 Projects/extra.pdf",
                    "filename": "extra.pdf",
                },
                f"{MOODLE}/webservice/pluginfile.php/12/mod_resource/content/-/old.pdf": {
                    "path": "00 Projects/old.pdf",
                    "filename": "old.pdf",
                },
            }
        },
    )
    return cdir


# ---------- raw snapshot diffs ----------


def test_raw_file_added_replaced_removed(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    prev = _make_snap(
        cdir,
        "20261201T100000Z",
        contents=[
            {
                "id": 1,
                "name": "Projects",
                "summary": "",
                "modules": [
                    {
                        "id": 100,
                        "modname": "resource",
                        "name": "Brief",
                        "contents": [_file_item("brief.pdf", 10, 1, 1000, 500)],
                    },
                    {
                        "id": 101,
                        "modname": "resource",
                        "name": "Old",
                        "contents": [_file_item("old.pdf", 12, 1, 900, 200)],
                    },
                ],
            }
        ],
    )
    curr = _make_snap(
        cdir,
        "20261202T100000Z",
        contents=[
            {
                "id": 1,
                "name": "Projects",
                "summary": "",
                "modules": [
                    {
                        "id": 100,
                        "modname": "resource",
                        "name": "Brief",
                        "contents": [_file_item("brief.pdf", 10, 2, 2000, 600)],
                    },
                    {
                        "id": 102,
                        "modname": "resource",
                        "name": "Extra",
                        "contents": [_file_item("extra.pdf", 11, 1, 2000, 300)],
                    },
                ],
            }
        ],
    )
    hist = cdir / "files/.history/20261202T100000Z/00 Projects/brief.pdf"
    hist.parent.mkdir(parents=True)
    hist.write_bytes(b"old")

    events = diff_snapshots(prev, curr, cdir, moodle_url=MOODLE, detected=DETECTED)
    by_kind = {e.kind: e for e in events if e.kind.startswith("file_")}
    assert set(by_kind) == {"file_added", "file_replaced", "file_removed"}
    assert by_kind["file_added"].source["source_id"] == "file:00 Projects/extra.pdf"
    assert "/pluginfile.php/" in by_kind["file_added"].source["url"]
    assert by_kind["file_replaced"].source["source_id"] == "file:00 Projects/brief.pdf"
    assert "history" in by_kind["file_replaced"].before
    assert by_kind["file_removed"].source["source_id"] == "file:00 Projects/old.pdf"


def test_raw_announcements_new_edited_reply_removed(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    prev = _make_snap(
        cdir,
        "20261201T100000Z",
        discussions=[
            {
                "discussion": 10,
                "subject": "Welcome",
                "message": "<p>Original body</p>",
                "created": ts(2026, 10, 1),
                "timemodified": ts(2026, 10, 1),
                "numreplies": 0,
            },
            {
                "discussion": 11,
                "subject": "Temp notice",
                "message": "<p>Delete me</p>",
                "created": ts(2026, 10, 2),
                "timemodified": ts(2026, 10, 2),
                "numreplies": 0,
            },
            {
                "discussion": 12,
                "subject": "Q&amp;A",
                "message": "<p>Ask below</p>",
                "created": ts(2026, 10, 3),
                "timemodified": ts(2026, 10, 3),
                "numreplies": 0,
            },
        ],
        discussion_replies={},
    )
    curr = _make_snap(
        cdir,
        "20261202T100000Z",
        discussions=[
            {
                "discussion": 10,
                "subject": "Welcome",
                "message": "<p>Updated body with new date</p>",
                "created": ts(2026, 10, 1),
                "timemodified": ts(2026, 12, 1),
                "numreplies": 0,
            },
            {
                "discussion": 12,
                "subject": "Q&amp;A",
                "message": "<p>Ask below</p>",
                "created": ts(2026, 10, 3),
                "timemodified": ts(2026, 12, 1),  # bumped only by reply: not an edit!
                "numreplies": 1,
            },
            {
                "discussion": 13,
                "subject": "Deadline moved",
                "message": "<p>Now due Dec 20</p>",
                "created": ts(2026, 12, 2),
                "timemodified": ts(2026, 12, 2),
                "numreplies": 0,
            },
        ],
        discussion_replies={
            "12": {
                "posts": [
                    {"id": 100, "parentid": 0, "message": "Ask below"},
                    {
                        "id": 101,
                        "parentid": 100,
                        "author": {"fullname": "Prof"},
                        "message": "<p>Yes, PDF only.</p>",
                    },
                ]
            }
        },
    )
    events = diff_snapshots(prev, curr, cdir, moodle_url=MOODLE, detected=DETECTED)
    by_kind = {e.kind: e for e in events}
    assert set(by_kind) == {
        "announcement_new",
        "announcement_edited",
        "announcement_reply",
        "announcement_removed",
    }
    assert by_kind["announcement_new"].source["source_id"] == "post:13"
    assert by_kind["announcement_new"].source["url"] == f"{MOODLE}/mod/forum/discuss.php?d=13"
    assert by_kind["announcement_edited"].source["source_id"] == "post:10"
    assert by_kind["announcement_reply"].source["source_id"] == "post:12"
    assert by_kind["announcement_removed"].source["source_id"] == "post:11"


def test_50_post_pagination_window_does_not_emit_false_removals(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    base: list[dict[str, Any]] = [
        {
            "discussion": i,
            "subject": f"Post {i}",
            "message": f"<p>Body {i}</p>",
            "created": 1000 + i * 10,
            "timemodified": 1000 + i * 10,
            "numreplies": 0,
        }
        for i in range(1, 51)
    ]
    # Oldest post also has an attachment; pushing it off page 0 must not emit file_removed either.
    base[0]["attachments"] = [_file_item("old.pdf", 12, 1, 1010, 200)]
    # One brand-new post (51) arrives and pushes the oldest post (1) off the 50-post page.
    after = [
        *base[1:],
        {
            "discussion": 51,
            "subject": "Newest",
            "message": "<p>Fresh</p>",
            "created": 2000,
            "timemodified": 2000,
            "numreplies": 0,
        },
    ]
    prev = _make_snap(cdir, "20261201T100000Z", discussions=base)
    curr = _make_snap(cdir, "20261202T100000Z", discussions=after)
    events = diff_snapshots(prev, curr, cdir, moodle_url=MOODLE, detected=DETECTED)
    assert [(e.kind, e.source["source_id"]) for e in events] == [("announcement_new", "post:51")]


def test_raw_activities_descriptions_assignments_calendar(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    prev = _make_snap(
        cdir,
        "20261201T100000Z",
        contents=[
            {
                "id": 1,
                "name": "Projects",
                "summary": "<p>Old section summary</p>",
                "modules": [
                    {
                        "id": 201,
                        "modname": "url",
                        "name": "Old Link",
                        "visible": 1,
                        "description": "<p>Old desc</p>",
                    },
                    {
                        "id": 202,
                        "modname": "page",
                        "name": "Rules",
                        "visible": 1,
                        "description": "",
                    },
                    {
                        "id": 203,
                        "modname": "url",
                        "name": "Removed Link",
                        "visible": 1,
                        "description": "",
                    },
                ],
            }
        ],
        pages=[{"coursemodule": 202, "name": "Rules", "intro": "", "content": "<p>Teams of 2</p>"}],
        assignments=[
            {"id": 70, "cmid": 300, "name": "HW1", "duedate": ts(2026, 12, 10)},
        ],
        calendar=[{"id": 900, "name": "Existing", "timesort": ts(2026, 12, 5)}],
    )
    curr = _make_snap(
        cdir,
        "20261202T100000Z",
        contents=[
            {
                "id": 1,
                "name": "Projects",
                "summary": "<p>New section summary</p>",
                "modules": [
                    {
                        "id": 201,
                        "modname": "url",
                        "name": "Renamed Link",
                        "visible": 0,
                        "description": "<p>New desc</p>",
                    },
                    {
                        "id": 202,
                        "modname": "page",
                        "name": "Rules",
                        "visible": 1,
                        "description": "",
                    },
                    {
                        "id": 204,
                        "modname": "forum",
                        "name": "Project Forum",
                        "visible": 1,
                        "description": "",
                    },
                ],
            }
        ],
        pages=[{"coursemodule": 202, "name": "Rules", "intro": "", "content": "<p>Teams of 3</p>"}],
        assignments=[
            {"id": 70, "cmid": 300, "name": "HW1", "duedate": ts(2026, 12, 18)},
            {"id": 71, "cmid": 301, "name": "HW2", "duedate": ts(2026, 12, 22)},
        ],
        calendar=[
            {"id": 900, "name": "Existing", "timesort": ts(2026, 12, 5)},
            {"id": 901, "name": "Midterm", "timesort": ts(2026, 12, 12)},
        ],
    )
    events = diff_snapshots(prev, curr, cdir, moodle_url=MOODLE, detected=DETECTED)
    kinds = {e.kind for e in events}
    assert {
        "section_description_changed",
        "activity_added",
        "activity_removed",
        "activity_renamed",
        "activity_hidden",
        "activity_description_changed",
        "assignment_new",
        "assignment_due_changed",
        "calendar_event_new",
    } <= kinds
    page_change = [e for e in events if e.source["source_id"] == "page:202"]
    assert len(page_change) == 1 and page_change[0].kind == "activity_description_changed"
    assign_due = next(e for e in events if e.kind == "assignment_due_changed")
    assert assign_due.source["source_id"] == "assign:70"
    assert assign_due.before.startswith("2026-12-10") and assign_due.after.startswith("2026-12-18")


# ---------- project extraction diffs ----------


def _base_extraction() -> dict[str, Any]:
    return {
        "course": {"id": 7, "shortname": "InfIntro", "fullname": "Intro CS"},
        "generated": "2026-12-01T10:00:00+00:00",
        "errors": [],
        "projects": [
            {
                "title": "Εργασία Εξαμήνου",
                "kind": "group_project",
                "summary": "Build a Java program.",
                "instructions": [],
                "deliverables": [
                    {
                        "text": "One PDF report",
                        "sources": [
                            {
                                "source_id": "file:Projects/brief.pdf",
                                "page": 2,
                                "quote": "Deliverable: one PDF report.",
                                "title": "brief.pdf",
                                "url": f"{MOODLE}/pluginfile.php/1/brief.pdf",
                                "date": 1000,
                                "verified": True,
                            }
                        ],
                    }
                ],
                "deadlines": [
                    {
                        "what": "Report",
                        "due": "2026-12-15T23:59",
                        "due_text": "15/12/2026 23:59",
                        "status": "tentative",
                        "sources": [
                            {
                                "source_id": "file:Projects/brief.pdf",
                                "page": 2,
                                "quote": "Deadline 15/12/2026 at 23:59",
                                "title": "brief.pdf",
                                "url": f"{MOODLE}/pluginfile.php/1/brief.pdf",
                                "date": 1000,
                                "verified": True,
                            }
                        ],
                    }
                ],
                "rules": [
                    {
                        "text": "Teams of 2-3 students",
                        "sources": [
                            {
                                "source_id": "file:Projects/brief.pdf",
                                "page": 1,
                                "quote": "Teams of 2-3 students are required",
                                "title": "brief.pdf",
                                "url": f"{MOODLE}/pluginfile.php/1/brief.pdf",
                                "date": 1000,
                                "verified": True,
                            }
                        ],
                    }
                ],
                "grading": [],
                "conflicts": [],
            }
        ],
    }


def test_project_diff_detects_deadline_moved_and_project_added() -> None:
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    curr["projects"][0]["deadlines"][0]["status"] = "changed"
    curr["projects"][0]["deadlines"][0]["sources"] = [
        {
            "source_id": "post:501",
            "page": 1,
            "quote": "The project deadline moves to 20/12/2026.",
            "title": "Deadline moved",
            "url": f"{MOODLE}/mod/forum/discuss.php?d=501",
            "date": 2000,
            "verified": True,
        }
    ]
    curr["projects"].append(
        {
            "title": "Bonus Presentation",
            "kind": "presentation",
            "summary": "Optional 5-minute talk.",
            "instructions": [],
            "deliverables": [],
            "deadlines": [],
            "rules": [],
            "grading": [],
            "conflicts": [],
        }
    )

    events = diff_extractions(prev, curr, detected=DETECTED)
    by_kind = {e.kind: e for e in events}
    assert set(by_kind) == {"deadline_moved", "project_added"}
    moved = by_kind["deadline_moved"]
    assert moved.before == "2026-12-15T23:59"
    assert moved.after == "2026-12-20T23:59"
    assert moved.source["source_id"] == "post:501"
    assert by_kind["project_added"].title == "Bonus Presentation"


def test_project_diff_detects_status_deliverable_and_rule_changes() -> None:
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["status"] = "confirmed"
    curr["projects"][0]["deliverables"].append(
        {
            "text": "ZIP archive of Java source code",
            "sources": [{"source_id": "post:502", "page": 1, "quote": "Upload a ZIP archive"}],
        }
    )
    curr["projects"][0]["rules"] = []

    events = diff_extractions(prev, curr, detected=DETECTED)
    kinds = {e.kind for e in events}
    assert kinds == {"deadline_status_changed", "deliverable_added", "rule_removed"}
    status_ev = next(e for e in events if e.kind == "deadline_status_changed")
    assert status_ev.before == "tentative" and status_ev.after == "confirmed"


def test_project_diff_ignores_pure_rewording() -> None:
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    # Reword summary, deadline label/due_text, deliverable text, rule text — same facts/quotes.
    curr["projects"][0]["summary"] = "Students implement a small Java application."
    curr["projects"][0]["deadlines"][0]["what"] = "Final report submission"
    curr["projects"][0]["deadlines"][0]["due_text"] = "15 Dec 2026 before midnight"
    curr["projects"][0]["deliverables"][0]["text"] = "A single PDF report document"
    curr["projects"][0]["rules"][0]["text"] = "Students collaborate in groups of 2 or 3"
    curr["projects"][0]["instructions"] = [{"text": "Follow style guide", "sources": []}]

    assert diff_extractions(prev, curr, detected=DETECTED) == []


def test_project_diff_skips_a_stage2_model_switch() -> None:
    prev = _base_extraction()
    prev["models"] = {"screen": "claude-haiku-5-5", "assemble": "claude-opus-5-5"}
    curr = json.loads(json.dumps(prev))
    curr["models"]["assemble"] = "claude-haiku-5-5"
    curr["projects"][0]["rules"] = []  # a new model words and splits rules its own way
    assert diff_extractions(prev, curr, detected=DETECTED) == []
    # The same edit on the same model is still a real change.
    again = json.loads(json.dumps(curr))
    again["projects"][0]["deliverables"] = []
    assert {e.kind for e in diff_extractions(curr, again, detected=DETECTED)} == {
        "deliverable_removed"
    }


def test_project_diff_ignores_errored_extractions() -> None:
    prev = _base_extraction()
    broken = {"projects": [], "errors": ["projects not built: API down"]}
    assert diff_extractions(prev, broken, detected=DETECTED) == []
    assert diff_extractions(broken, prev, detected=DETECTED) == []


def test_edited_announcement_rule_replacement_is_detected() -> None:
    prev = _base_extraction()
    prev["projects"][0]["rules"] = [
        {
            "text": "Individual work only",
            "sources": [
                {
                    "source_id": "post:501",
                    "page": 1,
                    "quote": "All students must work individually.",
                    "date": 1700000000,
                }
            ],
        }
    ]
    curr = json.loads(json.dumps(prev))
    # Announcement edited: post `date` (created) stays identical, rule completely replaced.
    curr["projects"][0]["rules"] = [
        {
            "text": "Teams of 3 students",
            "sources": [
                {
                    "source_id": "post:501",
                    "page": 1,
                    "quote": "Students must work in teams of 3.",
                    "date": 1700000000,
                }
            ],
        }
    ]
    kinds = {e.kind for e in diff_extractions(prev, curr, detected=DETECTED)}
    assert kinds == {"rule_removed", "rule_added"}


# ---------- idempotency, history, previous titles, CLI ----------


def test_append_changes_is_idempotent_and_newest_first(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"

    first_events = diff_extractions(prev, curr, detected="2026-12-02T10:00:00+00:00")
    added1 = append_changes(cdir, prev["course"], first_events)
    assert len(added1) == 1

    # Running the exact same diff again later must add zero duplicate events.
    repeat_events = diff_extractions(prev, curr, detected="2026-12-03T10:00:00+00:00")
    added2 = append_changes(cdir, prev["course"], repeat_events)
    assert added2 == []

    # A genuinely newer change is prepended (newest first).
    newer = json.loads(json.dumps(curr))
    newer["projects"][0]["deadlines"][0]["due"] = "2026-12-22T23:59"
    newer_events = diff_extractions(curr, newer, detected="2026-12-04T10:00:00+00:00")
    added3 = append_changes(cdir, prev["course"], newer_events)
    assert len(added3) == 1

    saved = json.loads((cdir / "changes.json").read_text(encoding="utf-8"))
    assert [e["after"] for e in saved["events"]] == ["2026-12-22T23:59", "2026-12-20T23:59"]


def test_extraction_keeps_history_and_passes_previous_titles(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    t1 = datetime(2026, 12, 2, 12, 0, tzinfo=ATHENS)
    t2 = datetime(2026, 12, 3, 12, 0, tzinfo=ATHENS)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=t1)
    assert len(list((cdir / "extractions").glob("*.json"))) == 1

    # Change brief.pdf so stage 2 runs again; it must receive the previous project title.
    (cdir / "files/Projects/brief.pdf").write_bytes(
        make_pdf(["Semester project 2026-2027", "Deliverable: one PDF report. Deadline 22/12/2026"])
    )
    llm2 = FakeLLM()
    extract_course(cdir, llm2, moodle_url=MOODLE, now=t2)
    assemble_calls = [u for m, u in llm2.calls if m == "assemble"]
    assert len(assemble_calls) == 1
    assert "Semester project" in assemble_calls[0]
    assert "Previous project titles" in assemble_calls[0]
    assert len(list((cdir / "extractions").glob("*.json"))) == 2


def test_parse_since_and_cli_changes(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert parse_since("7d", NOW) == NOW - timedelta(days=7)
    assert parse_since("24h", NOW) == NOW - timedelta(hours=24)
    assert parse_since("2w", NOW) == NOW - timedelta(weeks=2)
    with pytest.raises(ValueError, match="Invalid --since"):
        parse_since("yesterday", NOW)

    cdir = _course_dir(tmp_path)
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    recent_iso = datetime.now(UTC).isoformat(timespec="seconds")
    old_iso = (datetime.now(UTC) - timedelta(days=45)).isoformat(timespec="seconds")

    append_changes(cdir, prev["course"], diff_extractions(prev, curr, detected=recent_iso))
    curr2 = json.loads(json.dumps(curr))
    curr2["projects"][0]["deadlines"][0]["due"] = "2026-12-25T23:59"
    append_changes(cdir, prev["course"], diff_extractions(curr, curr2, detected=old_iso))

    recent = load_changes(tmp_path, since=datetime.now(UTC) - timedelta(days=30))
    assert len(recent) == 1
    assert "deadline moved" in format_event(recent[0][0], recent[0][1])

    code = main(["changes", "--since", "30d", "--data-dir", str(tmp_path)])
    out = capsys.readouterr().out
    assert code == 0
    assert "[InfIntro]" in out and "deadline moved" in out
    assert "2026-12-20T23:59" in out and "2026-12-25T23:59" not in out


# ---------- second review: baselines, numbers, repeated changes ----------


def _module_snap(cdir: Path, name: str, *, visible: int) -> Path:
    module = {"id": 301, "modname": "url", "name": "Brief link", "visible": visible}
    return _make_snap(cdir, name, contents=[{"id": 1, "name": "S", "modules": [module]}])


def test_repeated_change_is_logged_again(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    a = _module_snap(cdir, "20261201T100000Z", visible=1)
    b = _module_snap(cdir, "20261202T100000Z", visible=0)
    c = _module_snap(cdir, "20261203T100000Z", visible=1)
    d = _module_snap(cdir, "20261204T100000Z", visible=0)
    course = {"id": 7, "shortname": "InfIntro"}
    hidden1 = diff_snapshots(a, b, cdir, moodle_url=MOODLE, detected=DETECTED)
    hidden2 = diff_snapshots(c, d, cdir, moodle_url=MOODLE, detected=DETECTED)
    assert [e.kind for e in hidden1] == ["activity_hidden"]
    assert append_changes(cdir, course, hidden1)
    assert append_changes(cdir, course, hidden2)  # hidden again: a new event
    # The same comparison re-run still adds nothing.
    assert append_changes(cdir, course, diff_snapshots(c, d, cdir, moodle_url=MOODLE)) == []


def test_raw_changes_resume_from_baseline_after_an_interrupted_run(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    _module_snap(cdir, "20261201T100000Z", visible=1)
    assert record_raw_changes(cdir, moodle_url=MOODLE, token="t") == []  # first: baseline only
    # Two snapshots arrive before any diff runs (a run stopped after writing its snapshot).
    _module_snap(cdir, "20261202T100000Z", visible=0)
    _make_snap(
        cdir,
        "20261203T100000Z",
        contents=[
            {
                "id": 1,
                "name": "S",
                "modules": [
                    {"id": 301, "modname": "url", "name": "Brief link", "visible": 0},
                    {"id": 302, "modname": "url", "name": "Slides", "visible": 1},
                ],
            }
        ],
    )
    kinds = sorted(e.kind for e in record_raw_changes(cdir, moodle_url=MOODLE, token="t"))
    assert kinds == ["activity_added", "activity_hidden"]
    assert record_raw_changes(cdir, moodle_url=MOODLE, token="t") == []


def test_project_changes_survive_a_manual_extract(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    old = _base_extraction()
    write(cdir / "extractions" / "20261201T100000Z.json", old)
    write(cdir / "extraction.json", old)
    assert record_project_changes(cdir, token="") == []  # first: baseline only

    # `cue extract` (or check) writes a newer extraction with a moved deadline...
    new = json.loads(json.dumps(old))
    new["generated"] = "2026-12-02T10:00:00+00:00"
    new["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    write(cdir / "extractions" / "20261202T100000Z.json", new)
    write(cdir / "extraction.json", new)
    # ...and a failed one after it is not a baseline.
    write(cdir / "extraction.json", {**new, "generated": "2026-12-03", "errors": ["API down"]})
    assert record_project_changes(cdir, token="") == []
    write(cdir / "extraction.json", new)
    moved = record_project_changes(cdir, token="")
    assert [e.kind for e in moved] == ["deadline_moved"]
    assert record_project_changes(cdir, token="") == []


def test_changed_numbers_and_swapped_words_are_not_rewording() -> None:
    prev = _base_extraction()
    prev["projects"][0]["rules"][0]["text"] = "Ομάδες έως 3 ατόμων"
    prev["projects"][0]["rules"][0]["sources"] = []
    prev["projects"][0]["deliverables"][0]["text"] = "Submit report in PDF"
    prev["projects"][0]["deliverables"][0]["sources"] = []
    curr = json.loads(json.dumps(prev))
    curr["generated"] = "2026-12-02T10:00:00+00:00"
    curr["projects"][0]["rules"][0]["text"] = "Ομάδες έως 4 ατόμων"
    curr["projects"][0]["deliverables"][0]["text"] = "Submit report in Word"
    kinds = sorted(e.kind for e in diff_extractions(prev, curr, detected=DETECTED))
    assert kinds == ["deliverable_added", "deliverable_removed", "rule_added", "rule_removed"]


def test_different_deadline_on_the_same_date_is_a_change() -> None:
    prev = _base_extraction()
    prev["projects"][0]["deadlines"][0]["what"] = "Proposal"
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["what"] = "Presentation"
    curr["projects"][0]["deadlines"][0]["sources"] = [
        {"source_id": "post:9", "page": 1, "quote": "Presentations happen on 15/12 in class"}
    ]
    kinds = sorted(e.kind for e in diff_extractions(prev, curr, detected=DETECTED))
    assert kinds == ["deadline_added", "deadline_removed"]


def test_quote_overlap_with_new_numbers_is_a_change() -> None:
    prev = _base_extraction()
    rule = prev["projects"][0]["rules"][0]
    rule["text"] = "The project is individual"
    rule["sources"][0]["quote"] = "Η εργασία είναι ατομική για όλους"
    curr = json.loads(json.dumps(prev))
    c_rule = curr["projects"][0]["rules"][0]
    c_rule["text"] = "The project is individual or in teams of up to 3"
    c_rule["sources"][0]["quote"] = "Η εργασία είναι ατομική για όλους ή ομαδική έως 3 άτομα"
    c_rule["sources"][0]["date"] = 2000  # the brief was re-uploaded with the new rule
    kinds = sorted(e.kind for e in diff_extractions(prev, curr, detected=DETECTED))
    assert kinds == ["rule_added", "rule_removed"]


def test_near_copy_from_a_new_announcement_is_a_change() -> None:
    prev = _base_extraction()
    rule = prev["projects"][0]["rules"][0]
    rule["text"] = "Attendance at the weekly lab is mandatory for every registered student here"
    curr = json.loads(json.dumps(prev))
    c_rule = curr["projects"][0]["rules"][0]
    c_rule["text"] = "Attendance at the weekly lab is optional for every registered student here"
    c_rule["sources"] = [
        {"source_id": "post:77", "page": 1, "quote": "Η παρουσία είναι προαιρετική"}
    ]
    kinds = sorted(e.kind for e in diff_extractions(prev, curr, detected=DETECTED))
    assert kinds == ["rule_added", "rule_removed"]


# ---------- prompt version 4 (classifier and index) ----------


def _v4(due_text: str) -> dict[str, Any]:
    ref = {
        "source_id": "file:Projects/brief.pdf",
        "page": 1,
        "quote": "Η εργασία παραδίδεται στο eduportal",
        "title": "brief.pdf",
        "url": f"{MOODLE}/pluginfile.php/1/brief.pdf",
        "verified": True,
    }
    return {
        "course": {"id": 7, "shortname": "InfIntro", "fullname": "Intro CS"},
        "generated": "2026-12-01T10:00:00+00:00",
        "errors": [],
        "prompt_version": 4,
        "projects": [
            {
                "id": "p1",
                "title": "Εργασία Εξαμήνου",
                "kind": "group_project",
                "work_mode": "group",
                "handin": [{"text": "eduportal", "sources": [ref]}],
                "deadlines": [
                    {
                        "what": "Παράδοση",
                        "due": None,
                        "due_text": due_text,
                        "status": "tentative",
                        "sources": [ref],
                    }
                ],
                "project_sources": [{**ref, "role": "brief"}],
            }
        ],
    }


def test_v3_to_v4_switch_is_not_reported_as_changes() -> None:
    prev = {**_base_extraction(), "prompt_version": 3}
    assert diff_extractions(prev, _v4("Την ημέρα της εξέτασης"), detected=DETECTED) == []


def test_undated_deadline_wording_change_is_detected_but_rewording_is_not() -> None:
    prev = _v4("Παράδοση την ημέρα της εξέτασης")
    same = _v4("παράδοση την ημέρα της εξέτασης.")
    assert diff_extractions(prev, same, detected=DETECTED) == []
    moved = _v4("Παράδοση έως 15 Ιανουαρίου")
    (event,) = diff_extractions(prev, moved, detected=DETECTED)
    assert event.kind == "deadline_moved"
    assert event.before == "Παράδοση την ημέρα της εξέτασης"
    assert event.after == "Παράδοση έως 15 Ιανουαρίου"


def test_v4_project_events_link_to_the_handin_source() -> None:
    prev = _v4("x")
    prev["projects"] = []
    (event,) = diff_extractions(prev, _v4("x"), detected=DETECTED)
    assert event.kind == "project_added"
    assert event.source["source_id"] == "file:Projects/brief.pdf"
