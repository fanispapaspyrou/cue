from __future__ import annotations

import json
import shutil
import unicodedata
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest
from helpers import ATHENS, BRIEF_P2, MOODLE, build_course, make_pdf, offer_file, ts, write

from cue import sources
from cue.sources import academic_year, collect, html_to_text, read_file_pages, year_of

NOW = datetime(2026, 12, 2, 12, tzinfo=ATHENS)


def test_academic_year_turns_over_on_1_september() -> None:
    assert academic_year(datetime(2026, 8, 31, tzinfo=ATHENS)) == "2025-2026"
    assert academic_year(datetime(2026, 9, 1, tzinfo=ATHENS)) == "2026-2027"
    assert academic_year(NOW) == "2026-2027"
    assert year_of(ts(2026, 9, 2), "2026-2027") == "current"
    assert year_of(ts(2026, 8, 30), "2026-2027") == "past"
    assert year_of(0, "2026-2027") == "unknown"


def test_html_to_text_keeps_structure_links_and_greek() -> None:
    text = html_to_text(
        "<p>Παράδοση &amp; έλεγχος</p><ul><li>PDF</li></ul>"
        '<a href="https://x.test/a">link</a><script>bad()</script>'
    )
    assert "Παράδοση & έλεγχος" in text
    assert "- PDF" in text
    assert "<https://x.test/a>" in text
    assert "bad()" not in text


def test_collect_builds_cited_sources(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    cs = collect(cdir, MOODLE, NOW)
    by_id = {s.id: s for s in cs.sources}

    assert cs.fullname == "Εισαγωγή στην Πληροφορική & Java"  # unescaped
    brief = by_id["file:Projects/brief.pdf"]
    assert [p.n for p in brief.pages] == [1, 2]
    assert BRIEF_P2 in brief.pages[1].text
    assert brief.year == "current"
    assert brief.url.startswith(f"{MOODLE}/pluginfile.php/1/mod_resource/content/1/")
    assert "[page 2]" in brief.render()

    slides = by_id["file:Lectures/lecture1.pptx"]
    assert [p.text for p in slides.pages] == ["Binary numbers", "Logic gates"]
    assert slides.year == "past"  # by Moodle date only; Claude may still say otherwise
    assert "Exercise 2" in by_id["file:Exercises/sheet.docx"].text

    assert by_id["file:Projects/scan.pdf"].skipped == "no text (scanned?)"
    assert by_id["file:Exercises/data.xls"].skipped == "unsupported type .xls"

    post = by_id["post:501"]
    assert post.year == "current"
    assert "20/12/2026" in post.text and "Posted: 2026-11-20" in post.text
    assert post.url == f"{MOODLE}/mod/forum/discuss.php?d=501"
    assert by_id["post:400"].year == "past"
    assert "semester project" in by_id["course:page"].text


def test_text_cache_means_a_file_is_parsed_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(make_pdf(["Deadline is the 15th of December for everyone"]))
    cache = tmp_path / "cache"
    first, reason = read_file_pages(pdf, cache)
    assert reason == "" and "15th of December" in first[0].text
    assert len(list(cache.glob("*.json"))) == 1

    def boom(path: Path) -> list[sources.Page]:
        raise AssertionError("parsed again")

    monkeypatch.setitem(sources.READERS, ".pdf", boom)
    again, _ = read_file_pages(pdf, cache)
    assert again[0].text == first[0].text


def test_broken_file_is_skipped_not_fatal(tmp_path: Path) -> None:
    bad = tmp_path / "broken.pdf"
    bad.write_bytes(b"not a pdf")
    pages, reason = read_file_pages(bad, tmp_path / "cache")
    assert pages == [] and reason.startswith("could not read")


# ---------- live link and source bugs ----------


def _snap(cdir: Path) -> Path:
    return sorted((cdir / "snapshots").iterdir())[-1]


def _manifest(cdir: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((cdir / "manifest.json").read_text(encoding="utf-8"))
    return data


def test_folder_files_open_on_moodle_not_on_a_dash_revision() -> None:
    key = f"{MOODLE}/webservice/pluginfile.php/9/mod_folder/content/-/brief.pdf?forcedownload=1"
    assert sources.browser_url(key) == (
        f"{MOODLE}/pluginfile.php/9/mod_folder/content/0/brief.pdf?forcedownload=1"
    )
    # A saved URL keeps the real revision number.
    real = f"{MOODLE}/webservice/pluginfile.php/9/mod_resource/content/7/a.pdf"
    assert sources.file_url("ignored", {"url": real}).endswith("/mod_resource/content/7/a.pdf")
    assert sources.file_url(key, {"url": ""}).endswith(
        "/mod_folder/content/0/brief.pdf?forcedownload=1"
    )


def test_deleted_moodle_files_are_dropped_but_paged_out_attachments_stay(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    manifest = _manifest(cdir)
    gone = f"{MOODLE}/webservice/pluginfile.php/1/mod_resource/content/-/gone.pdf"
    paged = f"{MOODLE}/webservice/pluginfile.php/1/mod_forum/attachment/77/old.pdf"
    (cdir / "files/Projects/gone.pdf").write_bytes(
        make_pdf(["Removed brief with enough text in it"])
    )
    (cdir / "files/Announcements").mkdir(parents=True)
    (cdir / "files/Announcements/old.pdf").write_bytes(make_pdf(["Old attachment, enough text"]))
    manifest["files"][gone] = {"path": "Projects/gone.pdf", "filename": "gone.pdf"}
    manifest["files"][paged] = {
        "path": "Announcements/old.pdf",
        "filename": "old.pdf",
        "source": "discussion:77",
    }
    write(cdir / "manifest.json", manifest)
    ids = {s.id for s in collect(cdir, MOODLE, NOW).sources}
    assert "file:Projects/brief.pdf" in ids
    assert "file:Projects/gone.pdf" not in ids  # not in the newest snapshot: deleted
    assert "file:Announcements/old.pdf" not in ids  # only 2 posts: the window shows them all

    # With a full 50-post window, a missing discussion may simply have paged out.
    posts = [
        {"discussion": 1000 + i, "subject": f"P{i}", "created": ts(2026, 11, 1)} for i in range(50)
    ]
    write(_snap(cdir) / "discussions.json", posts)
    ids = {s.id for s in collect(cdir, MOODLE, NOW).sources}
    assert "file:Announcements/old.pdf" in ids
    assert "file:Projects/gone.pdf" not in ids


def test_without_a_snapshot_every_manifest_file_counts(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    shutil.rmtree(cdir / "snapshots")
    assert "file:Projects/brief.pdf" in {s.id for s in collect(cdir, MOODLE, NOW).sources}


def test_links_manifest_without_run_keeps_the_newest_pages(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    (cdir / "links").mkdir()
    (cdir / "links/a.html").write_text("<p>Project rules for this year, in full</p>", "utf-8")
    (cdir / "links/b.html").write_text("<p>An older page nobody links to any more</p>", "utf-8")
    write(
        cdir / "links.json",
        {
            "links": {
                "https://www.aueb.gr/a": {"path": "a.html", "last_seen": "20261203T100000Z"},
                "https://www.aueb.gr/b": {"path": "b.html", "last_seen": "20261001T100000Z"},
            }
        },
    )
    ids = {s.id for s in collect(cdir, MOODLE, NOW).sources}
    assert "link:https://www.aueb.gr/a" in ids
    assert "link:https://www.aueb.gr/b" not in ids


def test_pinned_old_announcement_edited_or_answered_this_year_is_current(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    snap = _snap(cdir)
    old = ts(2025, 2, 1)
    write(
        snap / "discussions.json",
        [
            {"discussion": 1, "subject": "Edited", "created": old, "timemodified": ts(2026, 10, 2)},
            {"discussion": 2, "subject": "Answered", "created": old, "timemodified": old},
            {"discussion": 3, "subject": "Untouched", "created": old, "timemodified": old},
        ],
    )
    write(
        snap / "discussion_replies.json",
        {"2": {"posts": [{"parentid": 0}, {"parentid": 1, "timecreated": ts(2026, 11, 5)}]}},
    )
    by_id = {s.id: s for s in collect(cdir, MOODLE, NOW).sources}
    assert by_id["post:1"].year == "current"
    assert by_id["post:2"].year == "current"
    assert by_id["post:3"].year == "past"
    assert by_id["post:1"].date == old  # still shown as posted when it was


def test_short_moodle_page_is_kept(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    write(
        _snap(cdir) / "pages.json", [{"coursemodule": 5, "name": "Notice", "content": "Due 3/12"}]
    )
    by_id = {s.id: s for s in collect(cdir, MOODLE, NOW).sources}
    assert by_id["page:5"].text == "Due 3/12"


def test_nfd_file_names_get_nfc_source_ids(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    nfd = unicodedata.normalize("NFD", "Εισαγωγή.pdf")
    (cdir / "files/Projects" / nfd).write_bytes(make_pdf(["Η εργασία παραδίδεται στο eduportal"]))
    manifest = _manifest(cdir)
    key = f"{MOODLE}/webservice/pluginfile.php/1/mod_resource/content/-/nfd.pdf"
    manifest["files"][key] = {"path": f"Projects/{nfd}", "filename": nfd}
    write(cdir / "manifest.json", manifest)
    offer_file(cdir, key, nfd)
    by_id = {s.id: s for s in collect(cdir, MOODLE, NOW).sources}
    src = by_id[unicodedata.normalize("NFC", "file:Projects/Εισαγωγή.pdf")]
    assert "eduportal" in src.text
