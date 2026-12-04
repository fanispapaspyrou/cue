"""Turn the fetched data of one course into text sources for extraction.

A source is one thing a fact can be cited from: a file (pages or slides), an announcement,
an assignment, a Moodle page module, or the course page itself (section and module text).
"""

from __future__ import annotations

import hashlib
import html
import logging
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from cue.fetch import (
    clean_text,
    file_key,
    read_json,
    refs_from_assignments,
    refs_from_contents,
    refs_from_discussions,
    write_json,
)

ATHENS = ZoneInfo("Europe/Athens")
TEXT_CACHE_VERSION = 1
MIN_TEXT_CHARS = 40  # below this a file is treated as a scan with no text


@dataclass
class Page:
    n: int  # 1-based page or slide number; 1 for single-unit sources
    text: str


@dataclass
class Source:
    id: str  # file:<path> | post:<id> | assign:<id> | page:<cmid> | course:page | link:<url>
    kind: str  # file | post | assign | page | course | link
    title: str
    pages: list[Page]
    date: int = 0  # unix time: post created, file/assignment timemodified
    url: str = ""  # where a student opens the original on Moodle
    section: str = ""
    year: str = "unknown"  # current | past | unknown (by date only; files are judged later)
    skipped: str = ""  # reason the source has no usable text

    @property
    def text(self) -> str:
        return "\n".join(p.text for p in self.pages)

    @property
    def chars(self) -> int:
        return sum(len(p.text) for p in self.pages)

    @property
    def sha(self) -> str:
        return hashlib.sha256(self.render().encode("utf-8")).hexdigest()

    def render(self) -> str:
        """The text Claude sees, with page markers it can cite."""
        if len(self.pages) == 1:
            return self.pages[0].text
        return "\n\n".join(f"[page {p.n}]\n{p.text}" for p in self.pages)


@dataclass
class CourseSources:
    course_id: int
    shortname: str
    fullname: str
    sources: list[Source] = field(default_factory=list)

    @property
    def usable(self) -> list[Source]:
        return [s for s in self.sources if not s.skipped]


# ---------- academic year ----------


def academic_year(when: datetime) -> str:
    """AUEB's academic year runs 1 Sept to 31 Aug: 2026-12-02 is in 2026-2027."""
    if when.tzinfo is not None:
        when = when.astimezone(ATHENS)  # 1 Sept starts at midnight in Athens, not UTC
    start = when.year if when.month >= 9 else when.year - 1
    return f"{start}-{start + 1}"


def year_start(year: str) -> int:
    return int(datetime(int(year[:4]), 9, 1, tzinfo=ATHENS).timestamp())


def year_of(ts: int, current: str) -> str:
    if not ts:
        return "unknown"
    return "current" if ts >= year_start(current) else "past"


# ---------- text from HTML and files ----------


_BLOCK_TAGS = frozenset(
    {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol"}
)


class _TextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in ("script", "style"):
            self.skip += 1
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("- ")
        if tag == "a":
            href = dict(attrs).get("href")
            if href and href.startswith("http"):
                self.parts.append(f" <{href}> ")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self.skip:
            self.parts.append(data)


def tidy(text: str) -> str:
    # PDF text can hold lone surrogates from broken font maps; they cannot be saved as UTF-8.
    text = text.encode("utf-8", "replace").decode("utf-8")
    text = unicodedata.normalize("NFC", text).replace("\xa0", " ")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def html_to_text(markup: str) -> str:
    parser = _TextParser()
    parser.feed(markup or "")
    parser.close()
    return tidy(html.unescape("".join(parser.parts)))


def pdf_pages(path: Path) -> list[Page]:
    from pypdf import PdfReader

    # pypdf warns once per LaTeX math font ("fontTools is required..."); the text is still fine.
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    reader = PdfReader(path)
    return [Page(i, tidy(p.extract_text() or "")) for i, p in enumerate(reader.pages, start=1)]


def pptx_pages(path: Path) -> list[Page]:
    from pptx import Presentation

    pages: list[Page] = []
    for i, slide in enumerate(Presentation(str(path)).slides, start=1):
        parts: list[str] = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False):
                parts.append(shape.text_frame.text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    parts.append(" | ".join(c.text for c in row.cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            notes = slide.notes_slide.notes_text_frame.text
            if notes.strip():
                parts.append(f"(notes) {notes}")
        pages.append(Page(i, tidy("\n".join(parts))))
    return pages


def docx_pages(path: Path) -> list[Page]:
    from docx import Document

    doc = Document(str(path))
    parts = [p.text for p in doc.paragraphs]
    for table in doc.tables:
        for row in table.rows:
            parts.append(" | ".join(c.text for c in row.cells))
    return [Page(1, tidy("\n".join(parts)))]


def plain_pages(path: Path) -> list[Page]:
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("cp1253", errors="replace")  # Windows Greek
    return [Page(1, tidy(text))]


def html_file_pages(path: Path) -> list[Page]:
    return [Page(1, html_to_text(plain_pages(path)[0].text))]


READERS: dict[str, Callable[[Path], list[Page]]] = {
    ".pdf": pdf_pages,
    ".pptx": pptx_pages,
    ".docx": docx_pages,
    ".html": html_file_pages,
    ".htm": html_file_pages,
    ".txt": plain_pages,
    ".md": plain_pages,
}


def file_sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_file_pages(path: Path, cache_dir: Path, *, store: bool = True) -> tuple[list[Page], str]:
    """Pages of a file, cached by the file's hash. Returns (pages, skip reason).
    With store=False a file missing from the cache is read but the cache is not written."""
    reader = READERS.get(path.suffix.lower())
    if reader is None:
        return [], f"unsupported type {path.suffix.lower() or '(none)'}"
    cache = cache_dir / f"{file_sha(path)}.json"
    cached = read_json(cache, None)
    if cached and cached.get("version") == TEXT_CACHE_VERSION:
        pages = [Page(p["n"], p["text"]) for p in cached["pages"]]
    else:
        try:
            pages = reader(path)
        except Exception as exc:  # broken files must not stop the other sources
            return [], f"could not read ({type(exc).__name__})"
        if store:
            write_json(
                cache,
                {
                    "version": TEXT_CACHE_VERSION,
                    "pages": [{"n": p.n, "text": p.text} for p in pages],
                },
                "",
            )
    chars = sum(len(p.text) for p in pages)
    if path.suffix.lower() == ".pdf" and chars < MIN_TEXT_CHARS:
        return [], "no text (scanned?)"  # a PDF of page images
    if chars == 0:
        return [], "empty"
    return pages, ""


# ---------- collecting a course ----------


def latest_snapshot(cdir: Path) -> Path | None:
    snaps = sorted(p for p in (cdir / "snapshots").glob("*") if p.is_dir())
    return snaps[-1] if snaps else None


def browser_url(fileurl: str) -> str:
    """Manifest URLs point at the web-service endpoint; students open /pluginfile.php.
    Manifest keys replace the revision number with "-" (fetch.file_key); Moodle serves any
    revision number for a resource, and folders always under 0."""
    url = fileurl.replace("/webservice/pluginfile.php/", "/pluginfile.php/")
    url = url.replace("/mod_resource/content/-/", "/mod_resource/content/1/")
    return url.replace("/mod_folder/content/-/", "/mod_folder/content/0/")


def file_url(key: str, entry: dict[str, Any]) -> str:
    """Where a student opens a manifest file: its saved URL (real revision), else the key."""
    return browser_url(str(entry.get("url") or "") or key)


def nfc(text: str) -> str:
    """Source ids from file names: macOS and Moodle mix NFD and NFC Greek accents."""
    return unicodedata.normalize("NFC", text)


ANNOUNCEMENT_WINDOW = 50  # Moodle returns only this many newest discussions per forum


def active_file_keys(cdir: Path) -> set[str] | None:
    """Manifest keys of files the course still offers, by the newest snapshot; None when there is
    no snapshot (then every manifest file counts). Announcement attachments of a discussion that
    only paged out of Moodle's 50-post window, or of a run that got no announcements at all, are
    kept: absence there proves nothing."""
    snap = latest_snapshot(cdir)
    if snap is None or not (snap / "contents.json").is_file():
        return None
    discussions: list[dict[str, Any]] = read_json(snap / "discussions.json", [])
    refs = (
        refs_from_contents(read_json(snap / "contents.json", []))
        + refs_from_assignments(read_json(snap / "assignments.json", []))
        + refs_from_discussions(discussions)
    )
    active = {file_key(r.url) for r in refs}
    # None at all may mean the forum call failed this run (it is optional): keep them all.
    if len(discussions) >= ANNOUNCEMENT_WINDOW or not discussions:
        shown = {str(d.get("discussion") or d.get("id")) for d in discussions}
        manifest: dict[str, Any] = read_json(cdir / "manifest.json", {"files": {}})
        for key, entry in manifest.get("files", {}).items():
            src = str(entry.get("source") or "")
            if src.startswith("discussion:") and src.split(":", 1)[1] not in shown:
                active.add(file_key(key))
    return active


def _section_of(path: str) -> str:
    return path.split("/", 1)[0] if "/" in path else ""


@dataclass
class Unread:
    """A file or linked page known by its metadata only: its text is read when needed."""

    source: Source  # pages empty, skipped set only when the file is missing
    path: Path
    key: str = ""  # manifest key (files) or URL (links)


def file_catalog(cdir: Path, current: str) -> list[Unread]:
    """The course's active files, without reading any of them."""
    manifest: dict[str, Any] = read_json(cdir / "manifest.json", {"files": {}})
    active = active_file_keys(cdir)
    out: list[Unread] = []
    for key, entry in sorted(manifest.get("files", {}).items(), key=lambda kv: kv[1]["path"]):
        if active is not None and file_key(key) not in active:
            continue  # removed from Moodle: its link is dead and it no longer applies
        rel = nfc(entry["path"])
        path = cdir / "files" / rel
        src = Source(
            id=f"file:{rel}",
            kind="file",
            title=entry.get("filename") or Path(rel).name,
            pages=[],
            date=int(entry.get("timemodified") or 0),
            url=file_url(key, entry),
            section=_section_of(rel),
        )
        src.year = year_of(src.date, current)
        if not path.is_file():
            path = cdir / "files" / entry["path"]  # the name exactly as saved (maybe NFD)
        if not path.is_file():
            src.skipped = "file missing (run cue fetch)"
        out.append(Unread(src, path, key))
    return out


def load(item: Unread, cache_dir: Path, *, store: bool = True) -> Source:
    """The source with its text (from the text cache when there). `store=False` reads without
    writing anything: for read-only requests such as a Copy for AI pack."""
    src = item.source
    if not src.skipped and not src.pages:
        src.pages, src.skipped = read_file_pages(item.path, cache_dir, store=store)
    return src


def _file_sources(cdir: Path, current: str) -> list[Source]:
    cache_dir = cdir / "cache" / "text"
    return [load(item, cache_dir) for item in file_catalog(cdir, current)]


def post_activity(d: dict[str, Any], replies: dict[str, Any]) -> int:
    """Newest sign of life of an announcement: posted, edited, or replied to. A pinned post from
    an earlier year that the teacher edits or answers this year is this year's."""
    did = d.get("discussion") or d.get("id")
    times = [int(d.get("created") or 0), int(d.get("timemodified") or 0)]
    for post in (replies.get(str(did)) or {}).get("posts", []):
        if post.get("parentid"):
            times.append(int(post.get("timecreated") or 0))
    return max(times)


def _post_sources(snap: Path, moodle_url: str, current: str) -> list[Source]:
    discussions: list[dict[str, Any]] = read_json(snap / "discussions.json", [])
    replies: dict[str, Any] = read_json(snap / "discussion_replies.json", {})
    out: list[Source] = []
    for d in discussions:
        did = d.get("discussion") or d.get("id")
        created = int(d.get("created") or d.get("timemodified") or 0)
        when = (
            datetime.fromtimestamp(created, ATHENS).strftime("%Y-%m-%d %H:%M") if created else "?"
        )
        parts = [
            f"Announcement: {clean_text(d.get('subject') or '')}",
            f"Posted: {when} by {d.get('userfullname') or '?'}",
            "",
            html_to_text(d.get("message") or ""),
        ]
        for att in d.get("attachments") or []:
            parts.append(f"(attached file: {att.get('filename')})")
        for post in (replies.get(str(did)) or {}).get("posts", []):
            if post.get("parentid"):  # skip the first post, it is the announcement itself
                created_r = int(post.get("timecreated") or 0)
                when_r = datetime.fromtimestamp(created_r, ATHENS).strftime("%Y-%m-%d %H:%M")
                author = (post.get("author") or {}).get("fullname", "?")
                parts += ["", f"Reply ({when_r}, {author}):", html_to_text(post.get("message", ""))]
        src = Source(
            id=f"post:{did}",
            kind="post",
            title=clean_text(d.get("subject") or "Announcement"),
            pages=[Page(1, tidy("\n".join(parts)))],
            date=created,
            url=f"{moodle_url}/mod/forum/discuss.php?d={did}" if moodle_url else "",
            section="Announcements",
        )
        src.year = year_of(post_activity(d, replies), current)
        out.append(src)
    return out


def _assignment_sources(snap: Path, moodle_url: str, current: str) -> list[Source]:
    out: list[Source] = []
    for a in read_json(snap / "assignments.json", []):
        due = int(a.get("duedate") or 0)
        due_s = datetime.fromtimestamp(due, ATHENS).strftime("%Y-%m-%d %H:%M") if due else "none"
        text = tidy(
            f"Moodle assignment: {clean_text(a.get('name') or '')}\n"
            f"Due date (Moodle field): {due_s}\n\n{html_to_text(a.get('intro') or '')}"
        )
        src = Source(
            id=f"assign:{a.get('id')}",
            kind="assign",
            title=clean_text(a.get("name") or "Assignment"),
            pages=[Page(1, text)],
            date=int(a.get("timemodified") or due or 0),
            url=f"{moodle_url}/mod/assign/view.php?id={a.get('cmid')}" if moodle_url else "",
        )
        src.year = year_of(due or src.date, current)
        out.append(src)
    return out


def _page_sources(snap: Path, moodle_url: str) -> list[Source]:
    out: list[Source] = []
    for p in read_json(snap / "pages.json", []):
        text = tidy(
            f"{html_to_text(p.get('intro') or '')}\n\n{html_to_text(p.get('content') or '')}"
        )
        if not text:  # a short page can still be a deadline notice
            continue
        cmid = p.get("coursemodule")
        out.append(
            Source(
                id=f"page:{cmid}",
                kind="page",
                title=clean_text(p.get("name") or "Page"),
                pages=[Page(1, text)],
                date=int(p.get("timemodified") or 0),
                url=f"{moodle_url}/mod/page/view.php?id={cmid}" if moodle_url else "",
            )
        )
    return out


def _course_page_source(snap: Path, course: dict[str, Any], moodle_url: str) -> Source | None:
    parts = [html_to_text(course.get("summary") or "")]
    for sec in read_json(snap / "contents.json", []):
        lines = [f"## {clean_text(sec.get('name') or '')}", html_to_text(sec.get("summary") or "")]
        for m in sec.get("modules") or []:
            desc = html_to_text(m.get("description") or "")
            lines.append(f"- {clean_text(m.get('name') or '')} ({m.get('modname')})")
            if desc:
                lines.append(f"  {desc}")
        parts.append("\n".join(lines))
    text = tidy("\n\n".join(parts))
    if len(text) < MIN_TEXT_CHARS:
        return None
    cid = course.get("id")
    return Source(
        id="course:page",
        kind="course",
        title="Course page (sections and descriptions)",
        pages=[Page(1, text)],
        url=f"{moodle_url}/course/view.php?id={cid}" if moodle_url else "",
    )


def collect(cdir: Path, moodle_url: str = "", now: datetime | None = None) -> CourseSources:
    course: dict[str, Any] = read_json(cdir / "course.json", {})
    cid = int(course.get("id") or cdir.name.split("-", 1)[0])
    result = CourseSources(
        course_id=cid,
        shortname=clean_text(course.get("shortname") or cdir.name),
        fullname=clean_text(course.get("fullname") or ""),
    )
    current = academic_year(now or datetime.now(UTC))
    snap = latest_snapshot(cdir)
    if snap is not None:
        page = _course_page_source(snap, course, moodle_url)
        if page:
            result.sources.append(page)
        result.sources += _assignment_sources(snap, moodle_url, current)
        result.sources += _page_sources(snap, moodle_url)
        result.sources += _post_sources(snap, moodle_url, current)
    result.sources += _file_sources(cdir, current)
    result.sources += _link_sources(cdir, current)
    return result


def _link_sources(cdir: Path, current: str) -> list[Source]:
    """University pages that course text links to (fetched by cue.links)."""
    cache_dir = cdir / "cache" / "text"
    return [load(item, cache_dir) for item in link_catalog(cdir, current)]


def link_catalog(cdir: Path, current: str) -> list[Unread]:
    """Linked pages the course links to now, without reading them."""
    from cue.links import link_date  # cue.links imports cue.fetch, like this module

    manifest: dict[str, Any] = read_json(cdir / "links.json", {"links": {}})
    out: list[Unread] = []
    entries: dict[str, Any] = manifest.get("links", {})
    # Only pages the course still links to: the newest fetch saw them (last_seen is its stamp).
    # Manifests written before "run" was saved: the newest last_seen stands in for it.
    run = str(manifest.get("run") or "") or max(
        (str(e.get("last_seen") or "") for e in entries.values()), default=""
    )
    for url, entry in sorted(entries.items()):
        if str(entry.get("last_seen") or "") != run:
            continue
        host = urlsplit(url).hostname or ""
        src = Source(
            id=f"link:{url}",
            kind="link",
            title=f"{entry.get('label') or url} ({host})",
            pages=[],
            date=link_date(entry),
            url=url,
            section=str(entry.get("found_in") or ""),
        )
        src.year = year_of(src.date, current)
        path = cdir / "links" / str(entry.get("path") or "")
        if not path.is_file():
            src.skipped = "linked page missing (run cue fetch)"
        out.append(Unread(src, path, url))
    return out
