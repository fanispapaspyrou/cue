"""Copy for AI packs (cue.pack): made-up course, no network, nothing written."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from helpers import MOODLE, build_course, make_pdf, offer_file, ts, write

from cue import pack as pack_module
from cue.fetch import file_key
from cue.pack import PACK_SOFT_BUDGET, SUPPORTING_FULL_LIMIT, build_pack, clean
from cue.sources import ATHENS, active_file_keys

NOW = datetime(2026, 12, 2, 12, tzinfo=ATHENS)
FILES = f"{MOODLE}/webservice/pluginfile.php/1/mod_resource/content/-"
GUIDE = (
    "Send the report to teacher@aueb.gr before the exam. Template: "
    f"{MOODLE}/pluginfile.php/1/a.pdf?token=SECRET123 or /Users/someone/Desktop/x.pdf"
)


def _add_file(cdir: Path, rel: str, data: bytes, **entry: Any) -> str:
    path = cdir / "files" / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    key = f"{FILES}/{rel.rsplit('/', 1)[-1]}"
    manifest = json.loads((cdir / "manifest.json").read_text(encoding="utf-8"))
    manifest["files"][key] = {
        "path": rel,
        "filename": rel.rsplit("/", 1)[-1],
        "timemodified": ts(2026, 10, 1),
        **entry,
    }
    write(cdir / "manifest.json", manifest)
    if not entry.get("source", "").startswith("discussion:"):
        offer_file(cdir, key, rel.rsplit("/", 1)[-1])
    return key


def _course(tmp_path: Path) -> Path:
    data = tmp_path / "data"
    cdir = build_course(data)
    write(data / "site_info.json", {"siteurl": MOODLE})
    _add_file(cdir, "Projects/guide.pdf", make_pdf([GUIDE]))
    # Exceed SUPPORTING_FULL_LIMIT (50K) so the supporting deck exercises excerpting.
    deck = [f"Lecture page {n}. " + "theory " * 200 for n in range(1, 51)]
    deck[19] = "The deliverable is one PDF report, handed in by e-mail. " + "x " * 300
    _add_file(cdir, "Lectures/deck.pdf", make_pdf(deck))
    _add_file(cdir, "Projects/Main.java", b"class Main {}")
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    posts = json.loads((snap / "discussions.json").read_text(encoding="utf-8"))
    att = f"{MOODLE}/webservice/pluginfile.php/1/mod_forum/attachment/502/notes.pdf"
    posts.append(
        {
            "discussion": 502,
            "subject": "Team sign-up",
            "message": "<p>Form your teams by 21.10.2026 @ 23:59.</p>",
            "created": ts(2026, 10, 5),
            "userfullname": "Teacher",
            "attachments": [{"filename": "notes.pdf", "fileurl": att}],
        }
    )
    write(snap / "discussions.json", posts)
    notes = cdir / "files/Announcements/Team sign-up/notes.pdf"
    notes.parent.mkdir(parents=True)
    notes.write_bytes(make_pdf(["Teams of three students, one leader each."]))
    manifest = json.loads((cdir / "manifest.json").read_text(encoding="utf-8"))
    manifest["files"][att] = {
        "path": "Announcements/Team sign-up/notes.pdf",
        "filename": "notes.pdf",
        "source": "discussion:502",
    }
    write(cdir / "manifest.json", manifest)
    write(
        snap / "urls.json",
        [{"name": "Team sign-up form", "externalurl": "https://forms.gle/abc", "section": 0}],
    )
    # Stage 1 found a fact on page 30 of the long deck.
    write(
        cdir / "extraction.json",
        {"sources": [{"id": "file:Lectures/deck.pdf", "facts": [{"page": 30, "verified": True}]}]},
    )
    return cdir


PROJECT: dict[str, Any] = {
    "id": "p1",
    "title": "Semester project",
    "work_mode": "group",
    "obligation": "required",
    "deadlines": [
        {
            "what": "Final report",
            "due": None,
            "due_text": "Την ημέρα της εξέτασης",
            "due_text_verified": True,
        }
    ],
    "project_sources": [
        {"source_id": "file:Lectures/deck.pdf", "role": "supporting"},
        {"source_id": "file:Projects/guide.pdf", "role": "brief"},
        {"source_id": "file:Projects/brief.pdf", "role": "brief"},
        {"source_id": "post:501", "role": "supporting"},
    ],
}
COURSE = {"course": {"id": 7, "shortname": "InfIntro", "fullname": "Intro CS"}}


def _pack(cdir: Path) -> Any:
    return build_pack(cdir, COURSE, PROJECT, moodle_url=MOODLE, now=NOW)


def test_pack_holds_briefs_announcements_pages_extra_files_and_links(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    p = _pack(cdir)
    md = p.markdown
    assert md.startswith("# Copy for AI")
    assert "Moodle links (edu.dmst.aueb.gr) require a student login" in md
    assert "List exactly what I must hand in" in md
    assert "- Group or individual: group" in md
    assert '- Final report: "Την ημέρα της εξέτασης"' in md  # verbatim, in quotes when verified

    # Briefs in full, first; the huge (>50K) supporting deck as an excerpt around its useful pages.
    assert md.index("### guide.pdf") < md.index("### deck.pdf")
    assert "Semester project 2026-2027" in md  # brief.pdf
    assert "[Excerpt: showing" in md and "of 50 pages" in md
    deck = md.split("### deck.pdf", 1)[1].split("\n## ", 1)[0]
    assert "[page 20]" in deck and "[page 30]" in deck and "[page 31]" in deck
    assert "[page 2]\n" not in deck and "[page 25]" not in deck
    assert "/mod_resource/content/1/deck.pdf" in md

    # This year's announcements in full, newest first, with the attached file's text.
    news = md.split("## This year's announcements", 1)[1].split(
        "## Course pages and linked university pages", 1
    )[0]
    assert news.index("Team sign-up") > news.index("Deadline moved")  # 20 Nov before 5 Oct
    assert "Form your teams by 21.10.2026 @ 23:59." in news
    assert "Teams of three students" in news
    assert "Old exam" not in md.split("## Everything else", 1)[0]  # a past year's post

    # Course page and other current-year readable files (sheet.docx) are included in full text!
    assert "## Course pages and linked university pages (full text)" in md
    assert "Everything about the semester project." in md
    assert "## Other course files (full text)" in md
    assert "Exercise 1" in md and "Exercise 2" in md  # sheet.docx in full text

    # Unreadable files beside the project's own files are named once, with their link.
    assert "Main.java" in md and "unsupported type .java" in md
    assert "scan.pdf" in md and "no text (scanned?)" in md

    rest = md.split("## Everything else in this course", 1)[1]
    assert "Moodle links below require student login" in rest
    assert "[Team sign-up form](<https://forms.gle/abc>)" in rest
    assert "data.xls" in rest and "lecture1.pptx" in rest  # binary + past-year stay as links
    assert "sheet.docx" not in rest  # already included in full text
    assert "guide.pdf" not in rest  # already in full
    assert "Main.java" not in rest  # already listed in unreadable section, not duplicated

    s = p.stats
    assert s.files_full >= 4 and s.files_excerpted == 1 and s.files_unreadable == 2
    assert s.announcements == 2 and s.other_links >= 3 and not s.truncated
    assert s.chars == len(md) and s.approx_tokens > 0
    modes = {x["source_id"]: x["mode"] for x in p.sources}
    assert modes["file:Projects/guide.pdf"] == "full"
    assert modes["file:Lectures/deck.pdf"] == "excerpt"
    assert modes["file:Exercises/sheet.docx"] == "full"
    assert modes["course:page"] == "full"
    assert modes["post:501"] == "announcement"


def test_pack_sorts_announcements_by_latest_reply_and_includes_course_page(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    # Older post 502 gets a newer reply than post 501 (Nov 20), so 502 should appear first.
    write(
        snap / "discussion_replies.json",
        {
            "502": {
                "posts": [
                    {"id": 1, "parentid": 0, "timecreated": ts(2026, 10, 5)},
                    {
                        "id": 2,
                        "parentid": 1,
                        "timecreated": ts(2026, 11, 28),
                        "author": {"fullname": "Teacher"},
                        "message": "<p>Extension granted.</p>",
                    },
                ]
            }
        },
    )
    proj = {
        **PROJECT,
        "project_sources": [
            *PROJECT["project_sources"],
            {"source_id": "course:page", "role": "supporting"},
        ],
    }
    p = build_pack(cdir, COURSE, proj, moodle_url=MOODLE, now=NOW)
    md = p.markdown
    # course:page listed in project_sources must not be silently dropped even without quotes.
    proj_sec = md.split("## Project sources (full text)", 1)[1].split(
        "\n## Files without readable text", 1
    )[0]
    assert "Everything about the semester project." in proj_sec
    news = md.split("## This year's announcements", 1)[1].split("\n## ", 1)[0]
    assert news.index("Team sign-up") < news.index("Deadline moved")
    assert "Extension granted." in news


def test_pack_keeps_the_teachers_email_but_never_a_token_or_local_path(tmp_path: Path) -> None:
    md = _pack(_course(tmp_path)).markdown
    assert "teacher@aueb.gr" in md  # no PII redaction on the student's own copy
    assert "SECRET123" not in md and "token=REDACTED" in md
    assert "/Users/someone" not in md and "[local path]" in md
    assert clean("see https://x.test/f.pdf?wstoken=abc&x=1") == (
        "see https://x.test/f.pdf?wstoken=REDACTED&x=1"
    )


def test_pack_writes_nothing(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    before = sorted(p for p in cdir.rglob("*"))
    _pack(cdir)
    assert sorted(p for p in cdir.rglob("*")) == before  # no text cache written by a GET


def test_pack_stays_near_its_budget(tmp_path: Path, monkeypatch: Any) -> None:
    cdir = _course(tmp_path)
    monkeypatch.setattr(pack_module, "PACK_SOFT_BUDGET", 3_000)
    p = _pack(cdir)
    assert p.stats.truncated
    assert "not included (pack full)" in p.markdown
    assert len(p.markdown) < PACK_SOFT_BUDGET
    assert SUPPORTING_FULL_LIMIT < PACK_SOFT_BUDGET


def test_pack_notes_the_50_post_window(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    posts = [
        {"discussion": 900 + i, "subject": f"P{i}", "created": ts(2026, 11, 1)} for i in range(50)
    ]
    write(snap / "discussions.json", posts)
    assert "only the 50 most recent announcements" in _pack(cdir).markdown


def test_pack_never_cuts_the_projects_own_announcement(tmp_path: Path, monkeypatch: Any) -> None:
    cdir = _course(tmp_path)
    monkeypatch.setattr(pack_module, "PACK_SOFT_BUDGET", 3_000)
    own = {**PROJECT, "project_sources": [{"source_id": "post:502", "role": "brief"}]}
    md = build_pack(cdir, COURSE, own, moodle_url=MOODLE, now=NOW).markdown
    # Older than "Deadline moved" and over budget, but it is this project's own post.
    assert "Form your teams by 21.10.2026 @ 23:59." in md


def test_pack_attaches_only_the_posts_own_file(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    posts = json.loads((snap / "discussions.json").read_text(encoding="utf-8"))
    old = f"{MOODLE}/webservice/pluginfile.php/1/mod_forum/attachment/400/notes.pdf"
    posts.append(
        {
            "discussion": 400,
            "subject": "A old team rules",
            "message": "<p>Last year.</p>",
            "created": ts(2025, 10, 5),
            "attachments": [{"filename": "notes.pdf", "fileurl": old}],
        }
    )
    write(snap / "discussions.json", posts)
    path = cdir / "files/Announcements/A old team rules/notes.pdf"
    path.parent.mkdir(parents=True)
    path.write_bytes(make_pdf(["Last year's teams of five students."]))
    manifest = json.loads((cdir / "manifest.json").read_text(encoding="utf-8"))
    manifest["files"][old] = {
        "path": "Announcements/A old team rules/notes.pdf",
        "filename": "notes.pdf",
        "source": "discussion:400",
    }
    write(cdir / "manifest.json", manifest)
    news = _pack(cdir).markdown.split("## This year's announcements", 1)[1]
    news = news.split("## Everything else", 1)[0]
    assert "Teams of three students" in news
    assert "Last year's teams of five" not in news  # same file name, another (old) post


def test_announcement_files_survive_a_run_without_announcements(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    write(snap / "discussions.json", [])  # the forum call failed this run
    att = f"{MOODLE}/webservice/pluginfile.php/1/mod_forum/attachment/502/notes.pdf"
    assert file_key(att) in (active_file_keys(cdir) or set())


def test_pack_keeps_past_year_files_out_even_when_stage1_year_is_unknown(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    # Stage 1 records "unknown" for undated old files; Moodle's past date must still exclude them.
    write(
        cdir / "extraction.json",
        {
            "sources": [
                {"id": "file:Lectures/deck.pdf", "facts": [{"page": 30, "verified": True}]},
                {"id": "file:Lectures/lecture1.pptx", "year": "unknown", "doc_type": "lecture"},
            ]
        },
    )
    p = _pack(cdir)
    assert "Binary numbers" not in p.markdown
    assert "lecture1.pptx" in p.markdown.split("## Everything else", 1)[1]


def test_pack_includes_current_linked_page_and_flags_oversized_extra_file(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    # Add a fetched current-year university linked page and an oversized (>30K) extra PDF.
    link_file = cdir / "links" / "page1.txt"
    link_file.parent.mkdir(parents=True, exist_ok=True)
    link_file.write_text("Lab setup guide on prometheus.", encoding="utf-8")
    write(
        cdir / "links.json",
        {
            "run": "20261201T100000Z",
            "links": {
                "https://prometheus.dmst.aueb.gr/lab.txt": {
                    "label": "Lab setup",
                    "path": "page1.txt",
                    "last_seen": "20261201T100000Z",
                    "last_modified": "Tue, 10 Nov 2026 10:00:00 GMT",
                }
            },
        },
    )
    big = ["Pure theory without hand-in keywords. " * 25 for _ in range(40)]  # >35K chars
    _add_file(cdir, "Readings/book.pdf", make_pdf(big))
    p = _pack(cdir)
    assert "Lab setup guide on prometheus." in p.markdown
    assert p.stats.truncated is True
    assert "book.pdf" in p.markdown.split("## Everything else", 1)[1]


def test_pack_truncates_oversized_single_page_source_by_chars(tmp_path: Path) -> None:
    cdir = _course(tmp_path)
    huge_txt = ("Deliverable instructions. " + "details " * 4000).encode("utf-8")
    _add_file(cdir, "Exercises/huge.txt", huge_txt)
    p = _pack(cdir)
    assert "showing 1 of 1 pages" not in p.markdown
    assert "showing first" in p.markdown and "of " in p.markdown
    assert p.stats.truncated is True
