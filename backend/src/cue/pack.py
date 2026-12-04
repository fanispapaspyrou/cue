"""Copy for AI: one project's official sources as a Markdown pack for any chatbot.

cue collects and Haiku only classifies; the chatbot the student already uses does the reading.
Because Moodle links require a student login (no external chatbot can open them), the pack puts
as much real course text as fits directly into the copy:
1. The project's own sources in full (long supporting files as excerpts only when huge).
2. This year's announcements in full, with replies and attached files.
3. The course page, Moodle pages/assignments, and fetched university linked pages in full.
4. Other current-year course files in full (relevant/non-lecture files first, then lecture
   slides while within budget).
5. Everything not pasted (external URLs, unreadable/binary files, past-year or omitted files)
   clearly marked as links the student can open or upload if needed.

Read-only and cheap: metadata comes from manifest.json, links.json and the newest snapshot;
text is read from the text cache when there, and nothing is written. The student's own local
copy: course text stays as the teacher wrote it (no PII redaction, which would remove the
teacher's submission e-mail), but tokens and local paths go.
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

from cue.extract import handin_pages
from cue.fetch import clean_text, file_key, read_json
from cue.moodle import strip_token
from cue.sources import (
    ANNOUNCEMENT_WINDOW,
    ATHENS,
    READERS,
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

PACK_SOFT_BUDGET = 150_000  # characters of source text; ~50K tokens of Greek
SUPPORTING_FULL_LIMIT = 50_000  # a supporting project source longer than this goes in as an excerpt
ATTACHMENT_FULL_LIMIT = 25_000  # an announcement's attached file goes in when this short
EXTRA_FILE_FULL_LIMIT = 30_000  # other course files up to this size go in full while budget allows
CHARS_PER_TOKEN = 3.0  # rough, as in cue.extract (Greek tokenises densely)

STARTER_PROMPT = (
    "Read the official course text pasted below for this project. All readable course content "
    "has already been copied here — Moodle links (edu.dmst.aueb.gr) require a student login, "
    "so do not try to open them; use links only as source citations for me. List exactly what "
    "I must hand in, every deadline/milestone (with the exact source name/page or announcement "
    "date), and all team, format, and submission rules. Flag anything that conflicts between "
    "sources, anything that looks like it is from a previous academic year, and any unreadable "
    "or omitted file listed at the bottom that I should upload to you."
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
class _SourceMeta:
    facts: set[int] = field(default_factory=set)
    year: str = ""
    doc_type: str = ""
    relevant: bool = False
    status: str = ""
    note: str = ""


@dataclass
class _Catalog:
    """Every source of the course by id, without the text of files or linked pages."""

    unread: dict[str, Unread]
    texts: dict[str, Source]  # announcements, pages, assignments, course page: text is cheap
    urls: list[dict[str, Any]]  # URL modules (Google Forms, Teams, GitHub...)
    discussions: list[dict[str, Any]]
    replies: dict[str, Any]
    sections: dict[int, str]  # section number -> name, for URL modules


def _catalog(cdir: Path, moodle_url: str, current: str) -> _Catalog:
    unread = {nfc(u.source.id): u for u in file_catalog(cdir, current)}
    unread |= {nfc(u.source.id): u for u in link_catalog(cdir, current)}
    texts: dict[str, Source] = {}
    urls: list[dict[str, Any]] = []
    discussions: list[dict[str, Any]] = []
    replies: dict[str, Any] = {}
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
        raw_replies = read_json(snap / "discussion_replies.json", {})
        replies = raw_replies if isinstance(raw_replies, dict) else {}
        for i, sec in enumerate(read_json(snap / "contents.json", [])):
            if isinstance(sec, dict):
                sections[int(sec.get("section", i) or i)] = clean_text(str(sec.get("name") or ""))
    return _Catalog(unread, texts, urls, discussions, replies, sections)


def _source_meta(cdir: Path) -> dict[str, _SourceMeta]:
    """Per-source stage 1 metadata (verified fact pages, year, doc_type, relevance)."""
    data: Any = read_json(cdir / "extraction.json", {})
    out: dict[str, _SourceMeta] = {}
    for s in data.get("sources") or [] if isinstance(data, dict) else []:
        if not isinstance(s, dict):
            continue
        pages = {int(f.get("page") or 0) for f in s.get("facts") or [] if f.get("verified")}
        out[nfc(s.get("id"))] = _SourceMeta(
            facts={p for p in pages if p > 0},
            year=str(s.get("year") or ""),
            doc_type=str(s.get("doc_type") or ""),
            relevant=bool(s.get("relevant")),
            status=str(s.get("status") or ""),
            note=str(s.get("note") or ""),
        )
    return out


class _Builder:
    def __init__(self, cdir: Path, project: Mapping[str, Any], catalog: _Catalog) -> None:
        self.cdir = cdir
        self.project = project
        self.cat = catalog
        self.cache = cdir / "cache" / "text"
        self.meta = _source_meta(cdir)
        self.own_posts = {
            nfc(r.get("source_id"))
            for r in project.get("project_sources") or []
            if nfc(r.get("source_id")).startswith("post:")
        }
        self.stats = PackStats()
        self.used = 0  # characters of source text so far
        self.included: set[str] = set()  # ids whose text is in the pack
        self.unreadable_ids: set[str] = set()  # ids already called out as unreadable
        self.listed: list[dict[str, str]] = []

    def note(self, src: Source, mode: Mode) -> None:
        self.listed.append(
            {
                "source_id": src.id,
                "title": src.title,
                "url": clean(strip_token(src.url)),
                "mode": mode,
            }
        )

    def _year(self, sid: str, src: Source) -> str:
        # Stage 1 marks undated old files "unknown" so reused briefs still reach stage 2;
        # only let stage 1 override the Moodle/server date when it actually proved current or past.
        m = self.meta.get(sid)
        if m and m.year in ("current", "past"):
            return m.year
        return src.year or "unknown"

    def _facts(self, sid: str) -> set[int]:
        m = self.meta.get(sid)
        return m.facts if m else set()

    def text_of(self, source_id: str) -> Source | None:
        sid = nfc(source_id)
        if sid in self.cat.texts:
            return self.cat.texts[sid]
        item = self.cat.unread.get(sid)
        return load(item, self.cache, store=False) if item else None

    def block(self, src: Source, body: str, label: str = "") -> str:
        meta = [m for m in (label, _when(src.date) if src.date else "") if m]
        if src.url:
            meta.append(_link("Moodle link", src.url))
        lines = [f"### {clean(src.title)}"]
        if meta:
            lines.append(" · ".join(meta))
        return "\n".join([*lines, "", clean(body).strip()])

    def unreadable(self, src: Source, why: str) -> str:
        sid = nfc(src.id)
        if sid in self.unreadable_ids:
            return ""
        self.unreadable_ids.add(sid)
        self.stats.files_unreadable += 1
        self.note(src, "unreadable")
        return f"- {_link(src.title, src.url)}: text not included ({why})"

    def _include_full(self, sid: str, src: Source, label: str) -> str:
        body = _pages_text(src.pages, len(src.pages) > 1)
        self.used += src.chars
        self.included.add(sid)
        if src.kind in ("file", "link"):
            self.stats.files_full += 1
        self.note(src, "full")
        return self.block(src, body, label)

    def _include_excerpt(
        self,
        sid: str,
        src: Source,
        pages: list[Page],
        label: str,
        *,
        allow_floor: bool,
        max_chars: int | None = None,
    ) -> str:
        left = PACK_SOFT_BUDGET - self.used
        limit = min(left, max_chars) if max_chars is not None else left
        shown = sum(len(p.text) for p in pages)
        url = clean(strip_token(src.url))
        # Single-page sources (.docx, .html, .txt, links): trim by character limit instead of
        # pasting 100% of a huge file and mislabelling it "showing 1 of 1 pages".
        if len(src.pages) == 1:
            room = max(limit, 4_000) if allow_floor else max(limit, 0)
            if room <= 0:
                self.stats.truncated = True
                return ""
            if src.chars <= room:
                return self._include_full(sid, src, label)
            self.stats.truncated = True
            cut = src.pages[0].text[:room].rstrip()
            self.used += len(cut)
            self.included.add(sid)
            if src.kind in ("file", "link"):
                self.stats.files_excerpted += 1
            self.note(src, "excerpt")
            head = (
                f"[Excerpt: showing first {len(cut):,} of {src.chars:,} characters — "
                f"full file is on Moodle (login required): {url}]"
            )
            return self.block(src, f"{head}\n\n{cut}…", label)

        if shown > max(limit, 0):
            self.stats.truncated = True
            keep: list[Page] = []
            room = max(limit, 4_000) if allow_floor else max(limit, 0)
            for p in pages:
                if room - len(p.text) < 0 and (keep or not allow_floor):
                    break
                keep.append(p)
                room -= len(p.text)
            pages = keep
            shown = sum(len(p.text) for p in pages)
        if not pages:
            return ""
        # If every page survived, include as full instead of falsely labelling it an excerpt.
        if len(pages) == len(src.pages):
            return self._include_full(sid, src, label)
        self.used += shown
        self.included.add(sid)
        if src.kind in ("file", "link"):
            self.stats.files_excerpted += 1
        self.note(src, "excerpt")
        total = len(src.pages)
        head = (
            f"[Excerpt: showing {len(pages)} of {total} pages — "
            f"full file is on Moodle (login required): {url}]"
        )
        return self.block(src, f"{head}\n\n{_pages_text(pages, True)}", label)

    def project_source(self, ref: Mapping[str, Any]) -> tuple[str, str]:
        """(markdown block, or "" when nothing to add; an unreadable-file line, or "")."""
        sid = nfc(ref.get("source_id"))
        if sid in self.included:
            return "", ""
        role = "brief" if ref.get("role") == "brief" else "supporting"
        src = self.text_of(sid)
        if src is None:
            return "", ""
        if src.kind == "post" and src.year == "current":
            return "", ""  # in "This year's announcements", in full
        if src.skipped:
            return "", self.unreadable(src, src.skipped)
        label = "project brief" if role == "brief" else "mentions the project"
        left = PACK_SOFT_BUDGET - self.used
        if src.kind == "course":
            if src.chars <= max(left, 4_000):
                return self._include_full(sid, src, "course page"), ""
            self.stats.truncated = True
            return "", ""
        whole = src.chars <= left and (role == "brief" or src.chars <= SUPPORTING_FULL_LIMIT)
        if whole:
            return self._include_full(sid, src, label), ""
        pages = _excerpt_pages(src, self._facts(sid)) or src.pages[:2]
        cap = None if role == "brief" else SUPPORTING_FULL_LIMIT
        return self._include_excerpt(sid, src, pages, label, allow_floor=True, max_chars=cap), ""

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
            if src.kind != "file" or src.section not in sections:
                continue
            if sid in self.included or sid in self.unreadable_ids:
                continue
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                line = self.unreadable(loaded, loaded.skipped)
                if line:
                    lines.append(line)
        return lines

    def announcements(self) -> list[str]:
        posts = [s for s in self.cat.texts.values() if s.kind == "post" and s.year == "current"]
        by_id = {str(d.get("discussion") or d.get("id")): d for d in self.cat.discussions}
        # Newest activity first, keeping any announcement directly cited by the project safe.
        posts.sort(key=lambda s: self._activity(s, by_id), reverse=True)
        out: list[str] = []
        for src in posts:
            sid = nfc(src.id)
            did = sid.split(":", 1)[1]
            body = src.text
            is_own = sid in self.own_posts
            if self.used + len(body) > PACK_SOFT_BUDGET and out and not is_own:
                self.stats.truncated = True
                out.append(
                    f"- {_link(src.title, src.url)} ({_when(src.date)}): not included (pack full)"
                )
                continue
            self.used += len(body)
            self.included.add(sid)
            self.stats.announcements += 1
            self.note(src, "announcement")
            parts = [self.block(src, body, "announcement")]
            for line in self._attachments(by_id.get(did) or {}):
                parts.append(line)
            out.append("\n\n".join(parts))
        return out

    def _activity(self, src: Source, by_id: dict[str, dict[str, Any]]) -> int:
        d = by_id.get(src.id.split(":", 1)[1])
        return post_activity(d, self.cat.replies) if d else src.date

    def _attachments(self, discussion: Mapping[str, Any]) -> list[str]:
        out: list[str] = []
        atts = [a for a in discussion.get("attachments") or [] if isinstance(a, Mapping)]
        if not atts:
            return out
        att_keys = {
            file_key(str(a["fileurl"]))
            for a in atts
            if isinstance(a.get("fileurl"), str) and a["fileurl"]
        }
        names = {nfc(a.get("filename")) for a in atts if a.get("filename")}
        for sid, item in sorted(self.cat.unread.items()):
            src = item.source
            if (
                src.kind != "file"
                or not sid.startswith("file:Announcements/")
                or sid in self.included
                or sid in self.unreadable_ids
            ):
                continue
            if att_keys:
                if file_key(item.key) not in att_keys:
                    continue
            elif nfc(src.title) not in names:
                continue
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                line = self.unreadable(loaded, loaded.skipped)
                if line:
                    out.append(line)
                continue
            room = PACK_SOFT_BUDGET - self.used
            if loaded.chars <= min(ATTACHMENT_FULL_LIMIT, room):
                out.append(self._include_full(sid, loaded, "attached to the announcement above"))
            else:
                self.stats.truncated = True
                out.append(
                    f"Attached file (too long to include): {_link(loaded.title, loaded.url)}"
                )
        return out

    def course_pages_and_links(self) -> list[str]:
        """Course page, Moodle pages/assignments, and non-past fetched university links in full."""
        out: list[str] = []
        order = {"course": 0, "assign": 1, "page": 2}
        pages = [
            (sid, s)
            for sid, s in self.cat.texts.items()
            if s.kind in order and sid not in self.included and self._year(sid, s) != "past"
        ]
        pages.sort(key=lambda pair: (order[pair[1].kind], pair[1].title.casefold()))
        for sid, src in pages:
            if self.used + src.chars > PACK_SOFT_BUDGET:
                self.stats.truncated = True
                continue
            label = {"course": "course page", "assign": "Moodle assignment", "page": "Moodle page"}[
                src.kind
            ]
            out.append(self._include_full(sid, src, label))

        links = [
            (sid, item)
            for sid, item in sorted(self.cat.unread.items())
            if item.source.kind == "link"
            and sid not in self.included
            and sid not in self.unreadable_ids
            and self._year(sid, item.source) != "past"
        ]
        for sid, item in links:
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                continue
            if (
                loaded.chars <= EXTRA_FILE_FULL_LIMIT
                and self.used + loaded.chars <= PACK_SOFT_BUDGET
            ):
                out.append(self._include_full(sid, loaded, "linked university page"))
            else:
                self.stats.truncated = True
        return out

    def extra_course_files(self) -> list[str]:
        """Other current/undated course files in full while within budget: non-lecture and
        relevant files first, then lectures with project/hand-in mentions, then remaining lectures
        that fit cleanly so the chatbot sees as much real course text as possible."""
        candidates: list[tuple[int, str, Unread]] = []
        for sid, item in sorted(self.cat.unread.items()):
            src = item.source
            if src.kind != "file" or sid in self.included or sid in self.unreadable_ids:
                continue
            # Announcement attachments belong with their own post (never re-add past attachments).
            if sid.startswith("file:Announcements/"):
                continue
            if self._year(sid, src) == "past":
                continue
            if item.path.suffix.lower() not in READERS:
                continue
            m = self.meta.get(sid)
            is_lecture = bool(m and m.doc_type == "lecture")
            priority = 0 if (not is_lecture or (m and m.relevant)) else 1
            candidates.append((priority, sid, item))

        # Priority 0 (non-lecture / relevant) first, then Priority 1 (pure lectures).
        candidates.sort(key=lambda t: (t[0], t[1]))
        out: list[str] = []
        for priority, sid, item in candidates:
            loaded = load(item, self.cache, store=False)
            if loaded.skipped:
                continue
            left = PACK_SOFT_BUDGET - self.used
            if left <= 0:
                self.stats.truncated = True
                break
            m = self.meta.get(sid)
            label = (
                f"course file ({loaded.section})"
                if loaded.section
                else f"course file ({m.doc_type})"
                if m and m.doc_type
                else "course file"
            )
            if loaded.chars <= min(EXTRA_FILE_FULL_LIMIT, left):
                out.append(self._include_full(sid, loaded, label))
                continue
            # Larger file: include relevant/hand-in pages if any exist and fit.
            hits = self._facts(sid) | set(handin_pages(loaded))
            if hits and (priority == 0 or left >= 4_000):
                pages = _excerpt_pages(loaded, hits)
                if pages:
                    excerpt = self._include_excerpt(
                        sid,
                        loaded,
                        pages,
                        label,
                        allow_floor=False,
                        max_chars=EXTRA_FILE_FULL_LIMIT,
                    )
                    if excerpt:
                        out.append(excerpt)
                        continue
            self.stats.truncated = True
        return out

    def _skipped_reason(self, sid: str, src: Source) -> str:
        if src.skipped:
            return src.skipped
        m = self.meta.get(sid)
        if m and m.status == "skipped" and m.note:
            return m.note
        return ""

    def everything_else(self) -> list[str]:
        lines: list[str] = []
        known_link_urls = {
            u.source.url
            for u in self.cat.unread.values()
            if u.source.kind == "link" and u.source.url
        }
        ext_urls = [
            u for u in self.cat.urls if str(u.get("externalurl") or "") not in known_link_urls
        ]
        if ext_urls:
            lines.append("\n**External links on the course page** (forms, Teams, GitHub, etc.)")
            for u in sorted(ext_urls, key=lambda u: int(u.get("section") or 0)):
                url = str(u.get("externalurl") or "")
                sec_num = u.get("section")
                where = self.cat.sections.get(int(sec_num), "") if sec_num is not None else ""
                suffix = f" ({where})" if where else ""
                lines.append(f"- {_link(clean_text(str(u.get('name') or url)), url)}{suffix}")
                self.stats.other_links += 1
        files = [
            (sid, u.source)
            for sid, u in self.cat.unread.items()
            if u.source.kind == "file"
            and sid not in self.included
            and sid not in self.unreadable_ids
        ]
        by_section: dict[str, list[tuple[str, Source]]] = {}
        for sid, src in files:
            by_section.setdefault(src.section or "Other files", []).append((sid, src))
        for section in sorted(by_section):
            lines.append(f"\n**{clean(section)}**")
            for sid, src in sorted(by_section[section], key=lambda pair: pair[1].title.casefold()):
                flag = ""
                why = self._skipped_reason(sid, src)
                if Path(src.title).suffix.lower() not in READERS:
                    flag = f" (type {Path(src.title).suffix.lower() or 'unknown'}: no text)"
                elif why:
                    flag = f" ({why})"
                lines.append(f"- {_link(src.title, src.url)}{flag}")
                self.stats.other_links += 1
        links = [
            (sid, u.source)
            for sid, u in self.cat.unread.items()
            if u.source.kind == "link"
            and sid not in self.included
            and sid not in self.unreadable_ids
        ]
        if links:
            lines.append("\n**Other linked university pages**")
            for sid, src in sorted(links, key=lambda pair: pair[1].title.casefold()):
                why = self._skipped_reason(sid, src)
                flag = f" ({why})" if why else ""
                lines.append(f"- {_link(src.title, src.url)}{flag}")
                self.stats.other_links += 1
        rest = [
            s
            for sid, s in self.cat.texts.items()
            if s.kind in ("page", "assign", "course") and sid not in self.included
        ]
        if rest:
            lines.append("\n**Other Moodle pages and assignments**")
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
    pages_and_links = b.course_pages_and_links()
    extra_files = b.extra_course_files()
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
        md += ["", "## Files without readable text (open or upload from Moodle)", *unreadable]
    md += ["", f"## This year's announcements ({current}), newest first", ""]
    md.append("\n\n".join(announcements) if announcements else "No announcements this year.")
    if len(catalog.discussions) >= ANNOUNCEMENT_WINDOW:
        md.append(
            f"\n(Moodle returned only the {ANNOUNCEMENT_WINDOW} most recent announcements: "
            "older ones are not here.)"
        )
    if pages_and_links:
        md += [
            "",
            "## Course pages and linked university pages (full text)",
            "",
            "\n\n".join(pages_and_links),
        ]
    if extra_files:
        md += [
            "",
            "## Other course files (full text)",
            "",
            "\n\n".join(extra_files),
        ]
    if rest:
        md += [
            "",
            "## Everything else in this course (not pasted — Moodle links require login)",
            "Moodle links below require student login, so you cannot open them. Tell me if any "
            "file below looks relevant and I will upload it to you.",
            *rest,
        ]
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
