from __future__ import annotations

from datetime import datetime
from pathlib import Path

import pytest
from helpers import ATHENS, BRIEF_P2, MOODLE, build_course, make_pdf, ts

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
