"""Builders for small, real course files and a fake data/ folder (no network)."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

ATHENS = ZoneInfo("Europe/Athens")
MOODLE = "https://moodle.test"


def ts(year: int, month: int, day: int) -> int:
    return int(datetime(year, month, day, 12, tzinfo=ATHENS).timestamp())


def make_pdf(pages: list[str]) -> bytes:
    """A minimal valid PDF with one line of ASCII text per page (empty string = blank page)."""
    objects: list[bytes] = []
    n = len(pages)
    page_ids = [3 + 2 * i for i in range(n)]
    font_id = 3 + 2 * n
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    kids = " ".join(f"{p} 0 R" for p in page_ids)
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode())
    for i, text in enumerate(pages):
        content_id = page_ids[i] + 1
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>".encode()
        )
        esc = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 12 Tf 72 720 Td ({esc}) Tj ET".encode() if text else b""
        objects.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = b"%PDF-1.4\n"
    offsets = []
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return out


def make_docx(path: Path, paragraphs: list[str]) -> None:
    from docx import Document

    doc = Document()
    for p in paragraphs:
        doc.add_paragraph(p)
    doc.save(str(path))


def make_pptx(path: Path, slides: list[str]) -> None:
    from pptx import Presentation

    prs = Presentation()
    for text in slides:
        slide = prs.slides.add_slide(prs.slide_layouts[5])
        title = slide.shapes.title
        assert title is not None
        title.text = text
    prs.save(str(path))


def write(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")


BRIEF_P2 = "Deliverable: one PDF report. Deadline 15/12/2026 at 23:59 on Moodle."


def build_course(data: Path, cid: int = 7, short: str = "InfIntro") -> Path:
    """A fetched course: a brief PDF, slides, a docx, an unsupported file, a scan, posts."""
    cdir = data / "courses" / f"{cid}-{short}"
    files = cdir / "files"
    entries: dict[str, Any] = {}

    def add(rel: str, tm: int) -> Path:
        path = files / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        key = f"{MOODLE}/webservice/pluginfile.php/1/mod_resource/content/-/{rel.split('/')[-1]}"
        entries[key] = {"path": rel, "filename": rel.split("/")[-1], "timemodified": tm}
        return path

    add("Projects/brief.pdf", ts(2026, 10, 1)).write_bytes(
        make_pdf(["Semester project 2026-2027", BRIEF_P2])
    )
    add("Projects/scan.pdf", ts(2026, 10, 1)).write_bytes(make_pdf(["", ""]))
    make_pptx(add("Lectures/lecture1.pptx", ts(2024, 10, 1)), ["Binary numbers", "Logic gates"])
    make_docx(add("Exercises/sheet.docx", ts(2026, 11, 1)), ["Exercise 1", "Exercise 2"])
    add("Exercises/data.xls", ts(2026, 11, 1)).write_bytes(b"\xd0\xcf")
    write(cdir / "manifest.json", {"files": entries})
    write(
        cdir / "course.json",
        {"id": cid, "shortname": short, "fullname": "Εισαγωγή στην Πληροφορική &amp; Java"},
    )
    snap = cdir / "snapshots" / "20261201T100000Z"
    write(
        snap / "contents.json",
        [
            {
                "name": "Projects",
                "summary": "<p>Everything about the <b>semester project</b>.</p>",
                "modules": [
                    {"name": "Brief", "modname": "resource", "description": ""},
                    {
                        "id": 90,
                        "name": "Files",
                        "modname": "resource",
                        "description": "",
                        # Every manifest file is still on Moodle (see sources.active_file_keys).
                        "contents": [
                            {
                                "type": "file",
                                "fileurl": key.replace("/content/-/", "/content/3/"),
                                "filename": e["filename"],
                            }
                            for key, e in entries.items()
                        ],
                    },
                ],
            }
        ],
    )
    write(
        snap / "discussions.json",
        [
            {
                "discussion": 501,
                "subject": "Deadline moved",
                "message": "<p>The project deadline moves to 20/12/2026.</p>",
                "created": ts(2026, 11, 20),
                "userfullname": "Teacher",
            },
            {
                "discussion": 400,
                "subject": "Old exam",
                "message": "<p>Exam on 23/2/2024.</p>",
                "created": ts(2024, 1, 10),
                "userfullname": "Teacher",
            },
        ],
    )
    write(snap / "discussion_replies.json", {})
    write(snap / "assignments.json", [])
    write(snap / "pages.json", [])
    return cdir


def offer_file(cdir: Path, url: str, filename: str) -> None:
    """List a file in the newest snapshot, as Moodle does for every file still in the course."""
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    contents = json.loads((snap / "contents.json").read_text(encoding="utf-8"))
    contents[0]["modules"].append(
        {
            "id": 91 + len(contents[0]["modules"]),
            "modname": "resource",
            "contents": [{"type": "file", "fileurl": url, "filename": filename}],
        }
    )
    write(snap / "contents.json", contents)
