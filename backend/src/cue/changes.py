"""Phase 3: raw Moodle snapshot diffs, project extraction diffs, and change log."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from cue.extract import MIN_QUOTE, course_dirs, match_projects, normalise, project_id
from cue.fetch import (
    FileRef,
    clean_text,
    file_key,
    read_json,
    refs_from_assignments,
    refs_from_contents,
    refs_from_discussions,
    sanitize,
    write_json,
)
from cue.moodle import strip_token
from cue.sources import ATHENS, browser_url, html_to_text, latest_snapshot

Category = Literal["raw", "project"]

KIND_LABELS: dict[str, str] = {
    "file_added": "new file",
    "file_replaced": "file replaced",
    "file_removed": "file removed",
    "announcement_new": "new announcement",
    "announcement_edited": "announcement edited",
    "announcement_reply": "new reply",
    "announcement_removed": "announcement removed",
    "activity_added": "new activity",
    "activity_removed": "activity removed",
    "activity_renamed": "activity renamed",
    "activity_hidden": "activity hidden",
    "activity_shown": "activity shown",
    "section_description_changed": "section description changed",
    "activity_description_changed": "activity description changed",
    "assignment_new": "new assignment",
    "assignment_due_changed": "assignment due date changed",
    "calendar_event_new": "new calendar event",
    "project_added": "project added",
    "project_removed": "project removed",
    "deadline_added": "deadline added",
    "deadline_moved": "deadline moved",
    "deadline_removed": "deadline removed",
    "deadline_status_changed": "deadline status changed",
    "deliverable_added": "deliverable added",
    "deliverable_removed": "deliverable removed",
    "rule_added": "rule added",
    "rule_removed": "rule removed",
}

FORUM_PAGE_SIZE = 50
EXCERPT_CHARS = 180


@dataclass(frozen=True)
class ChangeEvent:
    id: str
    detected: str
    category: Category
    kind: str
    title: str
    summary: str
    source: dict[str, str]
    before: Any = None
    after: Any = None
    project_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        extra = {"project_id": self.project_id} if self.project_id else {}
        return {
            "id": self.id,
            "detected": self.detected,
            "category": self.category,
            "kind": self.kind,
            "title": self.title,
            "summary": self.summary,
            "source": self.source,
            "before": self.before,
            "after": self.after,
            **extra,
        }


def make_event(
    *,
    detected: str,
    category: Category,
    kind: str,
    title: str,
    summary: str,
    source_id: str,
    source_title: str = "",
    source_url: str = "",
    before: Any = None,
    after: Any = None,
    id_key: Any = None,
    project_id: str | None = None,
) -> ChangeEvent:
    """Create a ChangeEvent with a deterministic id (independent of detected time and URL)."""
    payload = (
        [category, kind, source_id, id_key]
        if id_key is not None
        else [category, kind, source_id, before, after]
    )
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    eid = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]
    return ChangeEvent(
        id=eid,
        detected=detected,
        category=category,
        kind=kind,
        title=title,
        summary=summary,
        source={
            "source_id": source_id,
            "title": source_title or title,
            "url": strip_token(source_url) if source_url else "",
        },
        before=before,
        after=after,
        project_id=project_id,
    )


def with_basis(events: Sequence[ChangeEvent], basis: str) -> list[ChangeEvent]:
    """Tie event ids to the state they were compared against.

    Re-running the same comparison gives the same ids (no duplicates), but the same change
    happening again later (hidden, shown, hidden again) compares against a newer basis and is
    logged again."""
    if not basis:
        return list(events)
    return [
        replace(e, id=hashlib.sha256(f"{e.id}|{basis}".encode()).hexdigest()[:16]) for e in events
    ]


def _now_iso(detected: str | None) -> str:
    return detected or datetime.now(UTC).isoformat(timespec="seconds")


def _excerpt(text: str, limit: int = EXCERPT_CHARS) -> str:
    one_line = re.sub(r"\s+", " ", text).strip()
    if len(one_line) <= limit:
        return one_line
    return one_line[: limit - 1].rstrip() + "…"


def _fmt_ts_iso(ts: int) -> str | None:
    if not ts:
        return None
    return datetime.fromtimestamp(ts, ATHENS).strftime("%Y-%m-%dT%H:%M")


def _sha_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


# ---------- raw snapshot diff ----------


def _discussion_id(d: Mapping[str, Any]) -> str:
    return str(d.get("discussion") or d.get("id") or "")


def _discussion_ts(d: Mapping[str, Any]) -> int:
    return int(d.get("timemodified") or d.get("modified") or d.get("created") or 0)


def _paged_discussion_ids(
    prev_list: Sequence[Mapping[str, Any]], curr_list: Sequence[Mapping[str, Any]]
) -> tuple[set[str], set[str]]:
    """Return (paged_in_ids, paged_out_ids) caused by Moodle's 50-post page 0 window."""
    prev_map = {_discussion_id(d): d for d in prev_list if _discussion_id(d)}
    curr_map = {_discussion_id(d): d for d in curr_list if _discussion_id(d)}
    prev_unpinned = [_discussion_ts(d) for d in prev_list if not d.get("pinned")]
    curr_unpinned = [_discussion_ts(d) for d in curr_list if not d.get("pinned")]
    prev_min = min(prev_unpinned) if len(prev_list) >= FORUM_PAGE_SIZE and prev_unpinned else None
    curr_min = min(curr_unpinned) if len(curr_list) >= FORUM_PAGE_SIZE and curr_unpinned else None

    paged_in = {
        did
        for did in curr_map.keys() - prev_map.keys()
        if prev_min is not None
        and not curr_map[did].get("pinned")
        and _discussion_ts(curr_map[did]) <= prev_min
    }
    paged_out = {
        did
        for did in prev_map.keys() - curr_map.keys()
        if curr_min is not None
        and not prev_map[did].get("pinned")
        and _discussion_ts(prev_map[did]) <= curr_min
    }
    return paged_in, paged_out


def _snapshot_files(
    snap: Path, *, ignore_discussions: frozenset[str] | set[str] = frozenset()
) -> dict[str, FileRef]:
    discussions = [
        d
        for d in read_json(snap / "discussions.json", [])
        if _discussion_id(d) not in ignore_discussions
    ]
    refs = [
        *refs_from_contents(read_json(snap / "contents.json", [])),
        *refs_from_assignments(read_json(snap / "assignments.json", [])),
        *refs_from_discussions(discussions),
    ]
    by_key: dict[str, FileRef] = {}
    for ref in refs:
        key = file_key(ref.url)
        by_key.setdefault(key, ref)
    return by_key


def _manifest_paths(cdir: Path) -> dict[str, str]:
    manifest: dict[str, Any] = read_json(cdir / "manifest.json", {"files": {}})
    return {
        file_key(k): str(v["path"])
        for k, v in manifest.get("files", {}).items()
        if isinstance(v, dict) and v.get("path")
    }


def _file_rel_path(key: str, ref: FileRef, manifest_paths: Mapping[str, str]) -> str:
    if key in manifest_paths:
        return manifest_paths[key]
    return str(ref.rel_dir / sanitize(ref.filename, fallback="file"))


def _diff_files(prev_snap: Path, curr_snap: Path, cdir: Path, detected: str) -> list[ChangeEvent]:
    prev_disc: list[dict[str, Any]] = read_json(prev_snap / "discussions.json", [])
    curr_disc: list[dict[str, Any]] = read_json(curr_snap / "discussions.json", [])
    paged_in, paged_out = _paged_discussion_ids(prev_disc, curr_disc)
    prev = _snapshot_files(prev_snap, ignore_discussions=paged_out)
    curr = _snapshot_files(curr_snap, ignore_discussions=paged_in)
    paths = _manifest_paths(cdir)
    events: list[ChangeEvent] = []

    for key in sorted(curr.keys() - prev.keys()):
        ref = curr[key]
        rel = _file_rel_path(key, ref, paths)
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="file_added",
                title=ref.filename,
                summary=rel,
                source_id=f"file:{rel}",
                source_title=ref.filename,
                source_url=browser_url(ref.url),
                before=None,
                after={
                    "filename": ref.filename,
                    "timemodified": ref.timemodified,
                    "filesize": ref.filesize,
                },
                id_key=(key, ref.timemodified, ref.filesize),
            )
        )

    for key in sorted(prev.keys() - curr.keys()):
        ref = prev[key]
        rel = _file_rel_path(key, ref, paths)
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="file_removed",
                title=ref.filename,
                summary=rel,
                source_id=f"file:{rel}",
                source_title=ref.filename,
                source_url=browser_url(ref.url),
                before={
                    "filename": ref.filename,
                    "timemodified": ref.timemodified,
                    "filesize": ref.filesize,
                },
                after=None,
                id_key=(key, ref.timemodified, ref.filesize),
            )
        )

    for key in sorted(prev.keys() & curr.keys()):
        p, c = prev[key], curr[key]
        if (p.url, p.timemodified, p.filesize) == (c.url, c.timemodified, c.filesize):
            continue
        rel = _file_rel_path(key, c, paths)
        before_data: dict[str, Any] = {
            "filename": p.filename,
            "timemodified": p.timemodified,
            "filesize": p.filesize,
        }
        hist = cdir / "files" / ".history" / curr_snap.name / rel
        if hist.is_file():
            before_data["history"] = f"files/.history/{curr_snap.name}/{rel}"
        after_data: dict[str, Any] = {
            "filename": c.filename,
            "timemodified": c.timemodified,
            "filesize": c.filesize,
        }
        # Exclude the volatile history path from the event id so re-running never duplicates.
        id_key = (key, p.url, c.url, p.timemodified, c.timemodified, p.filesize, c.filesize)
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="file_replaced",
                title=c.filename,
                summary=rel,
                source_id=f"file:{rel}",
                source_title=c.filename,
                source_url=browser_url(c.url),
                before=before_data,
                after=after_data,
                id_key=id_key,
            )
        )

    return events


def _reply_posts(replies: Mapping[str, Any], did: str) -> dict[str, dict[str, Any]]:
    posts: dict[str, dict[str, Any]] = {}
    for post in (replies.get(did) or {}).get("posts", []):
        if post.get("parentid"):
            pid = str(post.get("id") or "")
            if pid:
                posts[pid] = post
    return posts


def _diff_announcements(
    prev_snap: Path, curr_snap: Path, moodle_url: str, detected: str
) -> list[ChangeEvent]:
    prev_list: list[dict[str, Any]] = read_json(prev_snap / "discussions.json", [])
    curr_list: list[dict[str, Any]] = read_json(curr_snap / "discussions.json", [])
    prev_replies: dict[str, Any] = read_json(prev_snap / "discussion_replies.json", {})
    curr_replies: dict[str, Any] = read_json(curr_snap / "discussion_replies.json", {})

    prev_map = {_discussion_id(d): d for d in prev_list if _discussion_id(d)}
    curr_map = {_discussion_id(d): d for d in curr_list if _discussion_id(d)}
    paged_in, paged_out = _paged_discussion_ids(prev_list, curr_list)

    def post_url(did: str) -> str:
        return f"{moodle_url}/mod/forum/discuss.php?d={did}" if moodle_url else ""

    events: list[ChangeEvent] = []

    for did in sorted(curr_map.keys() - prev_map.keys()):
        if did in paged_in:
            continue
        d = curr_map[did]
        subj = clean_text(str(d.get("subject") or "Announcement"))
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="announcement_new",
                title=subj,
                summary=_excerpt(html_to_text(str(d.get("message") or ""))) or subj,
                source_id=f"post:{did}",
                source_title=subj,
                source_url=post_url(did),
                before=None,
                after={"subject": subj, "created": int(d.get("created") or 0)},
                id_key=did,
            )
        )

    for did in sorted(prev_map.keys() - curr_map.keys()):
        if did in paged_out:
            continue
        d = prev_map[did]
        subj = clean_text(str(d.get("subject") or "Announcement"))
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="announcement_removed",
                title=subj,
                summary=subj,
                source_id=f"post:{did}",
                source_title=subj,
                source_url=post_url(did),
                before={"subject": subj, "created": int(d.get("created") or 0)},
                after=None,
                id_key=did,
            )
        )

    for did in sorted(prev_map.keys() & curr_map.keys()):
        p, c = prev_map[did], curr_map[did]
        p_subj = clean_text(str(p.get("subject") or ""))
        c_subj = clean_text(str(c.get("subject") or ""))
        p_msg = html_to_text(str(p.get("message") or ""))
        c_msg = html_to_text(str(c.get("message") or ""))
        if p_subj != c_subj or p_msg != c_msg:
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="announcement_edited",
                    title=c_subj or p_subj or "Announcement",
                    summary=_excerpt(c_msg) if p_msg != c_msg else f"{p_subj} -> {c_subj}",
                    source_id=f"post:{did}",
                    source_title=c_subj or p_subj or "Announcement",
                    source_url=post_url(did),
                    before={"subject": p_subj, "message": _excerpt(p_msg)},
                    after={"subject": c_subj, "message": _excerpt(c_msg)},
                    id_key=(did, _sha_text(f"{p_subj}\n{p_msg}"), _sha_text(f"{c_subj}\n{c_msg}")),
                )
            )

        p_rep = _reply_posts(prev_replies, did)
        c_rep = _reply_posts(curr_replies, did)
        new_rids = sorted(c_rep.keys() - p_rep.keys())
        if new_rids:
            for rid in new_rids:
                post = c_rep[rid]
                author = str((post.get("author") or {}).get("fullname") or "?")
                msg = _excerpt(html_to_text(str(post.get("message") or "")))
                events.append(
                    make_event(
                        detected=detected,
                        category="raw",
                        kind="announcement_reply",
                        title=c_subj or "Announcement",
                        summary=f"{author}: {msg}" if msg else f"Reply by {author}",
                        source_id=f"post:{did}",
                        source_title=c_subj or "Announcement",
                        source_url=post_url(did),
                        before=None,
                        after={"reply_id": rid, "author": author, "message": msg},
                        id_key=(did, rid),
                    )
                )
        else:
            p_num = int(p.get("numreplies") or 0)
            c_num = int(c.get("numreplies") or 0)
            if c_num > p_num:
                events.append(
                    make_event(
                        detected=detected,
                        category="raw",
                        kind="announcement_reply",
                        title=c_subj or "Announcement",
                        summary=f"{c_num - p_num} new repl{'y' if c_num - p_num == 1 else 'ies'}",
                        source_id=f"post:{did}",
                        source_title=c_subj or "Announcement",
                        source_url=post_url(did),
                        before=p_num,
                        after=c_num,
                        id_key=(did, p_num, c_num),
                    )
                )

    return events


def _is_visible(mod: Mapping[str, Any]) -> bool:
    if mod.get("visible") == 0:
        return False
    return mod.get("uservisible") is not False


def _module_source(mod: Mapping[str, Any], moodle_url: str, course_url: str) -> tuple[str, str]:
    modname = str(mod.get("modname") or "")
    cmid = mod.get("id")
    inst = mod.get("instance")
    if modname == "page" and cmid:
        sid = f"page:{cmid}"
    elif modname == "assign" and inst:
        sid = f"assign:{inst}"
    else:
        sid = "course:page"
    raw_url = strip_token(str(mod.get("url") or ""))
    if raw_url:
        return sid, raw_url
    if moodle_url and modname and cmid:
        return sid, f"{moodle_url}/mod/{modname}/view.php?id={cmid}"
    return sid, course_url


def _index_contents(
    sections: list[dict[str, Any]],
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    sec_map: dict[str, dict[str, Any]] = {}
    mod_map: dict[str, dict[str, Any]] = {}
    for idx, sec in enumerate(sections):
        skey = str(sec.get("id") if sec.get("id") is not None else sec.get("section", idx))
        sec_map[skey] = sec
        for m_idx, mod in enumerate(sec.get("modules") or []):
            if mod.get("id") is not None:
                mkey = f"id:{mod['id']}"
            else:
                mname = clean_text(str(mod.get("name") or ""))
                mkey = f"{skey}:{mod.get('modname', '')}:{m_idx}:{mname}"
            mod_map[mkey] = mod
    return sec_map, mod_map


def _diff_contents_and_pages(
    prev_snap: Path, curr_snap: Path, cid: int, moodle_url: str, detected: str
) -> list[ChangeEvent]:
    course_url = f"{moodle_url}/course/view.php?id={cid}" if moodle_url and cid else ""
    prev_secs, prev_mods = _index_contents(read_json(prev_snap / "contents.json", []))
    curr_secs, curr_mods = _index_contents(read_json(curr_snap / "contents.json", []))
    events: list[ChangeEvent] = []

    for skey, csec in sorted(curr_secs.items()):
        c_sum = html_to_text(str(csec.get("summary") or ""))
        name = clean_text(str(csec.get("name") or f"Section {skey}"))
        if skey in prev_secs:
            p_sum = html_to_text(str(prev_secs[skey].get("summary") or ""))
            if p_sum != c_sum:
                events.append(
                    make_event(
                        detected=detected,
                        category="raw",
                        kind="section_description_changed",
                        title=name,
                        summary=_excerpt(c_sum) if c_sum else "section summary cleared",
                        source_id="course:page",
                        source_title=name,
                        source_url=course_url,
                        before=_excerpt(p_sum),
                        after=_excerpt(c_sum),
                        id_key=("sec", skey, _sha_text(p_sum), _sha_text(c_sum)),
                    )
                )
        elif c_sum:
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="section_description_changed",
                    title=name,
                    summary=_excerpt(c_sum),
                    source_id="course:page",
                    source_title=name,
                    source_url=course_url,
                    before="",
                    after=_excerpt(c_sum),
                    id_key=("sec", skey, "", _sha_text(c_sum)),
                )
            )

    page_desc_emitted: set[str] = set()

    for mkey in sorted(curr_mods.keys() - prev_mods.keys()):
        mod = curr_mods[mkey]
        name = clean_text(str(mod.get("name") or mod.get("modname") or "Activity"))
        sid, url = _module_source(mod, moodle_url, course_url)
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="activity_added",
                title=name,
                summary=f"{name} ({mod.get('modname') or 'activity'})",
                source_id=sid,
                source_title=name,
                source_url=url,
                before=None,
                after={"name": name, "modname": mod.get("modname")},
                id_key=mkey,
            )
        )

    for mkey in sorted(prev_mods.keys() - curr_mods.keys()):
        mod = prev_mods[mkey]
        name = clean_text(str(mod.get("name") or mod.get("modname") or "Activity"))
        sid, url = _module_source(mod, moodle_url, course_url)
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="activity_removed",
                title=name,
                summary=f"{name} ({mod.get('modname') or 'activity'})",
                source_id=sid,
                source_title=name,
                source_url=url,
                before={"name": name, "modname": mod.get("modname")},
                after=None,
                id_key=mkey,
            )
        )

    for mkey in sorted(prev_mods.keys() & curr_mods.keys()):
        p, c = prev_mods[mkey], curr_mods[mkey]
        p_name = clean_text(str(p.get("name") or ""))
        c_name = clean_text(str(c.get("name") or ""))
        sid, url = _module_source(c, moodle_url, course_url)
        if p_name != c_name:
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="activity_renamed",
                    title=c_name or p_name,
                    summary=f"{p_name} -> {c_name}",
                    source_id=sid,
                    source_title=c_name or p_name,
                    source_url=url,
                    before=p_name,
                    after=c_name,
                    id_key=(mkey, p_name, c_name),
                )
            )
        p_vis, c_vis = _is_visible(p), _is_visible(c)
        if p_vis and not c_vis:
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="activity_hidden",
                    title=c_name or p_name,
                    summary=f"{c_name or p_name} hidden",
                    source_id=sid,
                    source_title=c_name or p_name,
                    source_url=url,
                    before="visible",
                    after="hidden",
                    id_key=(mkey, "hidden"),
                )
            )
        elif not p_vis and c_vis:
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="activity_shown",
                    title=c_name or p_name,
                    summary=f"{c_name or p_name} made visible",
                    source_id=sid,
                    source_title=c_name or p_name,
                    source_url=url,
                    before="hidden",
                    after="visible",
                    id_key=(mkey, "shown"),
                )
            )
        p_desc = html_to_text(str(p.get("description") or ""))
        c_desc = html_to_text(str(c.get("description") or ""))
        if p_desc != c_desc:
            if sid.startswith("page:"):
                page_desc_emitted.add(sid)
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="activity_description_changed",
                    title=c_name or p_name,
                    summary=_excerpt(c_desc) if c_desc else "description cleared",
                    source_id=sid,
                    source_title=c_name or p_name,
                    source_url=url,
                    before=_excerpt(p_desc),
                    after=_excerpt(c_desc),
                    id_key=(mkey, _sha_text(p_desc), _sha_text(c_desc)),
                )
            )

    prev_pages = {
        str(p.get("coursemodule") or p.get("id")): p
        for p in read_json(prev_snap / "pages.json", [])
        if p.get("coursemodule") or p.get("id")
    }
    curr_pages = {
        str(p.get("coursemodule") or p.get("id")): p
        for p in read_json(curr_snap / "pages.json", [])
        if p.get("coursemodule") or p.get("id")
    }
    for pid in sorted(prev_pages.keys() & curr_pages.keys()):
        pp, cp = prev_pages[pid], curr_pages[pid]
        sid = f"page:{pid}"
        p_body = html_to_text(str(pp.get("content") or ""))
        c_body = html_to_text(str(cp.get("content") or ""))
        p_intro = html_to_text(str(pp.get("intro") or ""))
        c_intro = html_to_text(str(cp.get("intro") or ""))
        if p_body != c_body or (p_intro != c_intro and sid not in page_desc_emitted):
            name = clean_text(str(cp.get("name") or "Page"))
            url = f"{moodle_url}/mod/page/view.php?id={pid}" if moodle_url else ""
            p_full = f"{p_intro}\n{p_body}".strip()
            c_full = f"{c_intro}\n{c_body}".strip()
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="activity_description_changed",
                    title=name,
                    summary=_excerpt(c_body or c_intro),
                    source_id=sid,
                    source_title=name,
                    source_url=url,
                    before=_excerpt(p_full),
                    after=_excerpt(c_full),
                    id_key=(sid, _sha_text(p_full), _sha_text(c_full)),
                )
            )

    return events


def _diff_assignments(
    prev_snap: Path, curr_snap: Path, cid: int, moodle_url: str, detected: str
) -> list[ChangeEvent]:
    course_url = f"{moodle_url}/course/view.php?id={cid}" if moodle_url and cid else ""
    prev_map = {
        str(a["id"]): a for a in read_json(prev_snap / "assignments.json", []) if a.get("id")
    }
    curr_map = {
        str(a["id"]): a for a in read_json(curr_snap / "assignments.json", []) if a.get("id")
    }
    events: list[ChangeEvent] = []

    def assign_url(a: Mapping[str, Any]) -> str:
        cmid = a.get("cmid")
        if moodle_url and cmid:
            return f"{moodle_url}/mod/assign/view.php?id={cmid}"
        return course_url

    for aid in sorted(curr_map.keys() - prev_map.keys()):
        a = curr_map[aid]
        name = clean_text(str(a.get("name") or "Assignment"))
        due = _fmt_ts_iso(int(a.get("duedate") or 0))
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="assignment_new",
                title=name,
                summary=f"due {due}" if due else name,
                source_id=f"assign:{aid}",
                source_title=name,
                source_url=assign_url(a),
                before=None,
                after={"name": name, "due": due},
                id_key=aid,
            )
        )

    for aid in sorted(prev_map.keys() & curr_map.keys()):
        p, c = prev_map[aid], curr_map[aid]
        p_due = int(p.get("duedate") or 0)
        c_due = int(c.get("duedate") or 0)
        if p_due != c_due:
            name = clean_text(str(c.get("name") or p.get("name") or "Assignment"))
            before = _fmt_ts_iso(p_due)
            after = _fmt_ts_iso(c_due)
            events.append(
                make_event(
                    detected=detected,
                    category="raw",
                    kind="assignment_due_changed",
                    title=name,
                    summary=f"{before or 'none'} -> {after or 'none'}",
                    source_id=f"assign:{aid}",
                    source_title=name,
                    source_url=assign_url(c),
                    before=before,
                    after=after,
                    id_key=(aid, before, after),
                )
            )

    return events


def _diff_calendar(
    prev_snap: Path, curr_snap: Path, cid: int, moodle_url: str, detected: str
) -> list[ChangeEvent]:
    course_url = f"{moodle_url}/course/view.php?id={cid}" if moodle_url and cid else ""
    prev_ids = {
        str(e["id"]) for e in read_json(prev_snap / "calendar.json", []) if e.get("id") is not None
    }
    curr_map = {
        str(e["id"]): e
        for e in read_json(curr_snap / "calendar.json", [])
        if e.get("id") is not None
    }
    events: list[ChangeEvent] = []
    for eid in sorted(curr_map.keys() - prev_ids):
        e = curr_map[eid]
        name = clean_text(str(e.get("name") or "Calendar event"))
        when = _fmt_ts_iso(int(e.get("timesort") or e.get("timestart") or 0))
        url = strip_token(str(e.get("url") or "")) or course_url
        events.append(
            make_event(
                detected=detected,
                category="raw",
                kind="calendar_event_new",
                title=name,
                summary=f"{when} — {name}" if when else name,
                source_id=f"calendar:{eid}",
                source_title=name,
                source_url=url,
                before=None,
                after={"name": name, "time": when},
                id_key=eid,
            )
        )
    return events


def diff_snapshots(
    prev_snap: Path,
    curr_snap: Path,
    cdir: Path,
    *,
    moodle_url: str = "",
    detected: str | None = None,
) -> list[ChangeEvent]:
    """Compare two fetched snapshots of one course (no Claude calls).

    Event ids depend on `prev_snap`'s name, so a repeated change gets a new id."""
    when = _now_iso(detected)
    course: dict[str, Any] = read_json(cdir / "course.json", {})
    cid = int(course.get("id") or (cdir.name.split("-", 1)[0] if cdir.name[0:1].isdigit() else 0))
    events = [
        *_diff_files(prev_snap, curr_snap, cdir, when),
        *_diff_announcements(prev_snap, curr_snap, moodle_url, when),
        *_diff_contents_and_pages(prev_snap, curr_snap, cid, moodle_url, when),
        *_diff_assignments(prev_snap, curr_snap, cid, moodle_url, when),
        *_diff_calendar(prev_snap, curr_snap, cid, moodle_url, when),
    ]
    return with_basis(events, prev_snap.name)


# ---------- project extraction diff ----------


REWORD_SIMILARITY = 0.8  # fuzzy item match: higher than this is rewording, lower is a change


def _words(text: str) -> set[str]:
    """Normalised words; numbers count at any length ("3" vs "4" people per team)."""
    toks = (normalise(tok) for tok in re.split(r"\W+", text))
    return {w for w in toks if len(w) >= 2 or w.isdigit()}


def _numbers(text: str) -> set[str]:
    return {w for w in _words(text) if w.isdigit()}


def _same_numbers(a: str, b: str) -> bool:
    """Rewording never changes a number: "3 people" and "4 people" are different rules."""
    return _numbers(a) == _numbers(b)


def _jaccard(a: str, b: str) -> float:
    wa, wb = _words(a), _words(b)
    if not wa or not wb:
        return 0.0
    return len(wa & wb) / len(wa | wb)


def _first_source(refs: Sequence[Mapping[str, Any]]) -> tuple[str, str, str]:
    if not refs:
        return "", "", ""
    r = refs[0]
    return str(r.get("source_id") or ""), str(r.get("title") or ""), str(r.get("url") or "")


def _project_source(proj: Mapping[str, Any]) -> tuple[str, str, str]:
    """The source to link a project event to: its hand-in proof first (version 4), then its
    deadlines, its task, any listed brief, and the legacy fields of older extractions."""
    for field in ("handin", "deadlines", "task_proof", "deliverables", "instructions", "rules"):
        for item in proj.get(field) or []:
            src = _first_source(item.get("sources") or [])
            if src[0]:
                return src
    briefs = sorted(
        (s for s in proj.get("project_sources") or [] if s.get("source_id")),
        key=lambda s: s.get("role") != "brief",
    )
    if briefs:
        return _first_source(briefs)
    return "", str(proj.get("title") or ""), ""


def _due_text_changed(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    """An undated deadline whose wording changed in substance ("by the exam" -> "15 January"),
    not a rewording: a new number, or words that no longer overlap."""
    ta, tb = str(a.get("due_text") or ""), str(b.get("due_text") or "")
    if normalise(ta) == normalise(tb) or not ta or not tb:
        return False
    return not _same_numbers(ta, tb) or _jaccard(ta, tb) < REWORD_SIMILARITY


def _source_ids(item: Mapping[str, Any]) -> set[str]:
    return {str(r.get("source_id")) for r in item.get("sources") or [] if r.get("source_id")}


def _quotes_overlap(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    for ra in a.get("sources") or []:
        sid = ra.get("source_id")
        qa = normalise(str(ra.get("quote") or ""))
        if not sid or len(qa) < MIN_QUOTE:
            continue
        for rb in b.get("sources") or []:
            if rb.get("source_id") != sid:
                continue
            qb = normalise(str(rb.get("quote") or ""))
            if len(qb) < MIN_QUOTE:
                continue
            if qa == qb or qa in qb or qb in qa:
                return True
    return False


def _related_deadlines(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    """Same date is not enough ("Proposal" and "Presentation" can share a day): the wording must
    overlap or the same quote must back both."""
    wa, wb = str(a.get("what") or ""), str(b.get("what") or "")
    return (_jaccard(wa, wb) >= 0.3 and _same_numbers(wa, wb)) or _quotes_overlap(a, b)


def _match_deadlines(
    prev_d: Sequence[Mapping[str, Any]], curr_d: Sequence[Mapping[str, Any]]
) -> tuple[list[tuple[int, int]], list[int], list[int]]:
    """Match deadlines between two versions of a project, ignoring pure rewording."""
    matched: list[tuple[int, int]] = []
    used_p: set[int] = set()
    used_c: set[int] = set()

    # 1. Exact normalised `what`
    for ci, cd in enumerate(curr_d):
        key = normalise(str(cd.get("what") or ""))
        if not key:
            continue
        for pi, pd in enumerate(prev_d):
            if pi not in used_p and normalise(str(pd.get("what") or "")) == key:
                matched.append((pi, ci))
                used_p.add(pi)
                used_c.add(ci)
                break

    # 2. Unique identical non-null `due` (same date, Claude reworded `what`)
    rem_p_by_due: dict[str, list[int]] = {}
    for pi, pd in enumerate(prev_d):
        if pi not in used_p and pd.get("due"):
            rem_p_by_due.setdefault(str(pd["due"]), []).append(pi)
    rem_c_by_due: dict[str, list[int]] = {}
    for ci, cd in enumerate(curr_d):
        if ci not in used_c and cd.get("due"):
            rem_c_by_due.setdefault(str(cd["due"]), []).append(ci)
    for due, pis in rem_p_by_due.items():
        cis = rem_c_by_due.get(due, [])
        if len(pis) == 1 and len(cis) == 1 and _related_deadlines(prev_d[pis[0]], curr_d[cis[0]]):
            matched.append((pis[0], cis[0]))
            used_p.add(pis[0])
            used_c.add(cis[0])

    # 3. Remaining: match by high word overlap in `what` or shared source (1-to-1)
    rem_p = [i for i in range(len(prev_d)) if i not in used_p]
    rem_c = [i for i in range(len(curr_d)) if i not in used_c]
    for ci in list(rem_c):
        best: tuple[float, int] | None = None
        for pi in rem_p:
            if pi in used_p:
                continue
            p_what, c_what = str(prev_d[pi].get("what") or ""), str(curr_d[ci].get("what") or "")
            score = _jaccard(p_what, c_what)
            if score >= 0.5 and _same_numbers(p_what, c_what) and (best is None or score > best[0]):
                best = (score, pi)
        if best is not None:
            matched.append((best[1], ci))
            used_p.add(best[1])
            used_c.add(ci)

    rem_p = [i for i in range(len(prev_d)) if i not in used_p]
    rem_c = [i for i in range(len(curr_d)) if i not in used_c]
    if len(rem_p) == 1 and len(rem_c) == 1:
        pi, ci = rem_p[0], rem_c[0]
        if _source_ids(prev_d[pi]) & _source_ids(curr_d[ci]):
            matched.append((pi, ci))
            used_p.add(pi)
            used_c.add(ci)

    unmatched_p = [i for i in range(len(prev_d)) if i not in used_p]
    unmatched_c = [i for i in range(len(curr_d)) if i not in used_c]
    return matched, unmatched_p, unmatched_c


def _source_date_keys(item: Mapping[str, Any]) -> set[tuple[str, int]]:
    """Only sources whose `date` tracks content edits (files, pages) can prove unchanged text."""
    return {
        (str(r.get("source_id")), int(r.get("date") or 0))
        for r in item.get("sources") or []
        if str(r.get("source_id") or "").startswith(("file:", "page:"))
        and int(r.get("date") or 0) > 0
    }


def _match_items(
    prev_items: Sequence[Mapping[str, Any]], curr_items: Sequence[Mapping[str, Any]]
) -> tuple[list[int], list[int]]:
    """Return (unmatched_prev_indices, unmatched_curr_indices), ignoring reworded items."""
    used_p: set[int] = set()
    used_c: set[int] = set()

    # 1. Exact normalised text
    for ci, c in enumerate(curr_items):
        key = normalise(str(c.get("text") or ""))
        if not key:
            continue
        for pi, p in enumerate(prev_items):
            if pi not in used_p and normalise(str(p.get("text") or "")) == key:
                used_p.add(pi)
                used_c.add(ci)
                break

    # 2. Same cited source + overlapping quote (pure rewording of the same cited fact)
    for ci, c in enumerate(curr_items):
        if ci in used_c:
            continue
        for pi, p in enumerate(prev_items):
            if (
                pi not in used_p
                and _quotes_overlap(p, c)
                and _same_numbers(str(p.get("text") or ""), str(c.get("text") or ""))
            ):
                used_p.add(pi)
                used_c.add(ci)
                break

    # 3. High word similarity on text (pure rewording)
    for ci, c in enumerate(curr_items):
        if ci in used_c:
            continue
        best: tuple[float, int] | None = None
        for pi, p in enumerate(prev_items):
            if pi in used_p:
                continue
            p_text, c_text = str(p.get("text") or ""), str(c.get("text") or "")
            score = _jaccard(p_text, c_text)
            if (
                score >= REWORD_SIMILARITY
                and _same_numbers(p_text, c_text)
                # A near-copy from a different source (a new announcement) is a real change.
                and _source_ids(p) & _source_ids(c)
                and (best is None or score > best[0])
            ):
                best = (score, pi)
        if best is not None:
            used_p.add(best[1])
            used_c.add(ci)

    # 4. 1-to-1 unmatched items citing the exact same unchanged source (same source_id + date)
    p_by_src: dict[tuple[str, int], list[int]] = {}
    for pi, p in enumerate(prev_items):
        if pi not in used_p:
            for k in _source_date_keys(p):
                p_by_src.setdefault(k, []).append(pi)
    c_by_src: dict[tuple[str, int], list[int]] = {}
    for ci, c in enumerate(curr_items):
        if ci not in used_c:
            for k in _source_date_keys(c):
                c_by_src.setdefault(k, []).append(ci)
    for k, pis in p_by_src.items():
        cis = c_by_src.get(k, [])
        avail_p = [i for i in pis if i not in used_p]
        avail_c = [i for i in cis if i not in used_c]
        if len(avail_p) == 1 and len(avail_c) == 1:
            used_p.add(avail_p[0])
            used_c.add(avail_c[0])

    return (
        [i for i in range(len(prev_items)) if i not in used_p],
        [i for i in range(len(curr_items)) if i not in used_c],
    )


def _assemble_model(extraction: Mapping[str, Any]) -> str:
    models = extraction.get("models")
    return str(models.get("assemble") or "") if isinstance(models, Mapping) else ""


def diff_extractions(
    prev: Mapping[str, Any] | None,
    curr: Mapping[str, Any] | None,
    *,
    detected: str | None = None,
) -> list[ChangeEvent]:
    """Compare two finished extraction.json dicts. Ignores errored runs and pure rewording."""
    if not prev or not curr or prev.get("errors") or curr.get("errors"):
        return []
    if prev.get("prompt_version") != curr.get("prompt_version"):
        # New extraction rules, not new course content: a v1 -> v2 switch would otherwise
        # report every dropped exam or practice sheet as "project removed".
        return []
    if _assemble_model(prev) != _assemble_model(curr):
        # Same reason for a new stage 2 model: it rewords every deliverable and rule, which
        # would show up as dozens of "added"/"removed" lines though nothing changed on Moodle.
        return []
    when = _now_iso(detected)
    prev_projs: list[dict[str, Any]] = list(prev.get("projects") or [])
    curr_projs: list[dict[str, Any]] = list(curr.get("projects") or [])

    course_id = int((curr.get("course") or {}).get("id") or 0)

    def pid(p: Mapping[str, Any]) -> str:
        return str(p.get("id") or project_id(course_id, str(p.get("title") or "")))

    # The same project across runs: by id when both runs have ids, else by title or rename.
    if all(p.get("id") for p in prev_projs + curr_projs):
        by_id = {str(p["id"]): i for i, p in enumerate(prev_projs)}
        pairs = {ci: by_id[str(c["id"])] for ci, c in enumerate(curr_projs) if c["id"] in by_id}
    else:
        pairs = match_projects(prev_projs, curr_projs)
    events: list[ChangeEvent] = []

    for ci in sorted(set(range(len(curr_projs))) - pairs.keys()):
        p = curr_projs[ci]
        sid, stitle, surl = _project_source(p)
        title = str(p.get("title") or "")
        events.append(
            make_event(
                detected=when,
                category="project",
                kind="project_added",
                title=title,
                summary=f"{title} ({p.get('kind') or 'project'})",
                source_id=sid,
                source_title=stitle,
                source_url=surl,
                before=None,
                after={"title": title, "kind": p.get("kind")},
                id_key=pid(p),
                project_id=pid(p),
            )
        )

    for pi in sorted(set(range(len(prev_projs))) - set(pairs.values())):
        p = prev_projs[pi]
        sid, stitle, surl = _project_source(p)
        title = str(p.get("title") or "")
        events.append(
            make_event(
                detected=when,
                category="project",
                kind="project_removed",
                title=title,
                summary=f"{title} ({p.get('kind') or 'project'})",
                source_id=sid,
                source_title=stitle,
                source_url=surl,
                before={"title": title, "kind": p.get("kind")},
                after=None,
                id_key=pid(p),
                project_id=pid(p),
            )
        )

    for ci, pi in sorted(pairs.items()):
        pp, cp = prev_projs[pi], curr_projs[ci]
        key = str(cp.get("id") or pid(pp))  # a renamed project keeps its first id
        ptitle = str(cp.get("title") or pp.get("title") or "")
        p_deadlines = list(pp.get("deadlines") or [])
        c_deadlines = list(cp.get("deadlines") or [])
        matched_d, rem_pd, rem_cd = _match_deadlines(p_deadlines, c_deadlines)

        for ci in rem_cd:
            d = c_deadlines[ci]
            sid, stitle, surl = _first_source(d.get("sources") or [])
            what = str(d.get("what") or "Deadline")
            due = d.get("due")
            events.append(
                make_event(
                    detected=when,
                    category="project",
                    kind="deadline_added",
                    title=f"{ptitle}: {what}",
                    summary=f"{due or d.get('due_text') or 'no date'} [{d.get('status')}]",
                    source_id=sid,
                    source_title=stitle,
                    source_url=surl,
                    before=None,
                    after={"what": what, "due": due, "status": d.get("status")},
                    id_key=(key, normalise(what), due),
                    project_id=key,
                )
            )

        for pi in rem_pd:
            d = p_deadlines[pi]
            sid, stitle, surl = _first_source(d.get("sources") or [])
            what = str(d.get("what") or "Deadline")
            due = d.get("due")
            events.append(
                make_event(
                    detected=when,
                    category="project",
                    kind="deadline_removed",
                    title=f"{ptitle}: {what}",
                    summary=f"was {due or d.get('due_text') or 'no date'}",
                    source_id=sid,
                    source_title=stitle,
                    source_url=surl,
                    before={"what": what, "due": due, "status": d.get("status")},
                    after=None,
                    id_key=(key, normalise(what), due),
                    project_id=key,
                )
            )

        for pi, ci in matched_d:
            pd, cd = p_deadlines[pi], c_deadlines[ci]
            what = str(cd.get("what") or pd.get("what") or "Deadline")
            sid, stitle, surl = _first_source(cd.get("sources") or pd.get("sources") or [])
            p_due, c_due = pd.get("due"), cd.get("due")
            p_stat, c_stat = pd.get("status"), cd.get("status")
            if p_due != c_due:
                events.append(
                    make_event(
                        detected=when,
                        category="project",
                        kind="deadline_moved",
                        title=f"{ptitle}: {what}",
                        summary=f"{p_due or 'no date'} -> {c_due or 'no date'}",
                        source_id=sid,
                        source_title=stitle,
                        source_url=surl,
                        before=p_due,
                        after=c_due,
                        id_key=(key, normalise(what), p_due, c_due),
                        project_id=key,
                    )
                )
            elif p_due is None and _due_text_changed(pd, cd):
                p_text, c_text = str(pd.get("due_text")), str(cd.get("due_text"))
                events.append(
                    make_event(
                        detected=when,
                        category="project",
                        kind="deadline_moved",
                        title=f"{ptitle}: {what}",
                        summary=f"{p_text} -> {c_text}",
                        source_id=sid,
                        source_title=stitle,
                        source_url=surl,
                        before=p_text,
                        after=c_text,
                        id_key=(key, normalise(what), normalise(p_text), normalise(c_text)),
                        project_id=key,
                    )
                )
            elif p_stat != c_stat:
                events.append(
                    make_event(
                        detected=when,
                        category="project",
                        kind="deadline_status_changed",
                        title=f"{ptitle}: {what}",
                        summary=f"{p_stat} -> {c_stat}",
                        source_id=sid,
                        source_title=stitle,
                        source_url=surl,
                        before=p_stat,
                        after=c_stat,
                        id_key=(key, normalise(what), p_stat, c_stat),
                        project_id=key,
                    )
                )

        for field, added_kind, removed_kind in (
            ("deliverables", "deliverable_added", "deliverable_removed"),
            ("rules", "rule_added", "rule_removed"),
        ):
            p_items = list(pp.get(field) or [])
            c_items = list(cp.get(field) or [])
            rem_pi, rem_ci = _match_items(p_items, c_items)
            for ci in rem_ci:
                item = c_items[ci]
                text = str(item.get("text") or "")
                sid, stitle, surl = _first_source(item.get("sources") or [])
                events.append(
                    make_event(
                        detected=when,
                        category="project",
                        kind=added_kind,
                        title=ptitle,
                        summary=text,
                        source_id=sid,
                        source_title=stitle,
                        source_url=surl,
                        before=None,
                        after=text,
                        id_key=(key, field, normalise(text)),
                        project_id=key,
                    )
                )
            for pi in rem_pi:
                item = p_items[pi]
                text = str(item.get("text") or "")
                sid, stitle, surl = _first_source(item.get("sources") or [])
                events.append(
                    make_event(
                        detected=when,
                        category="project",
                        kind=removed_kind,
                        title=ptitle,
                        summary=text,
                        source_id=sid,
                        source_title=stitle,
                        source_url=surl,
                        before=text,
                        after=None,
                        id_key=(key, field, normalise(text)),
                        project_id=key,
                    )
                )

    return with_basis(events, str(prev.get("generated") or ""))


# ---------- baselines: what each course was last compared against ----------

STATE_FILE = "changes_state.json"


def _course_meta(cdir: Path) -> dict[str, Any]:
    course: dict[str, Any] = read_json(cdir / "course.json", {})
    return course


def _load_state(cdir: Path) -> dict[str, Any]:
    state: dict[str, Any] = read_json(cdir / STATE_FILE, {})
    return state


def _save_state(cdir: Path, **updates: str) -> None:
    write_json(cdir / STATE_FILE, {**_load_state(cdir), **updates}, "")


def record_raw_changes(
    cdir: Path, *, moodle_url: str, token: str, detected: str | None = None
) -> list[ChangeEvent]:
    """Diff the newest snapshot against the last one already compared, then log the changes.

    The baseline is remembered per course (`changes_state.json`), so `cue fetch`, `cue check` and
    runs that stopped halfway never skip a change: the next run picks up from the baseline."""
    curr = latest_snapshot(cdir)
    if curr is None:
        return []
    snaps_dir = cdir / "snapshots"
    base_name = str(_load_state(cdir).get("raw_baseline") or "")
    base: Path | None = snaps_dir / base_name if base_name else None
    if base is None or not base.is_dir():
        older = sorted(p for p in snaps_dir.glob("*") if p.is_dir() and p.name < curr.name)
        base = older[-1] if older else None
    added: list[ChangeEvent] = []
    if base is not None and base.name != curr.name:
        events = diff_snapshots(base, curr, cdir, moodle_url=moodle_url, detected=detected)
        added = append_changes(cdir, _course_meta(cdir), events, token=token)
    _save_state(cdir, raw_baseline=curr.name)
    return added


def _extraction_by_generated(cdir: Path, generated: str) -> dict[str, Any] | None:
    for path in sorted((cdir / "extractions").glob("*.json"), reverse=True):
        data: Any = read_json(path, None)
        if isinstance(data, dict) and data.get("generated") == generated:
            return data
    return None


def record_project_changes(
    cdir: Path,
    *,
    token: str,
    detected: str | None = None,
    fallback_prev: Mapping[str, Any] | None = None,
) -> list[ChangeEvent]:
    """Diff the current extraction.json against the last one already compared, then log it.

    `fallback_prev` is the extraction before this run, used when no baseline was recorded yet.
    An extraction with errors is never a baseline: the next good one is compared to the last
    good one, so a failed run in between hides nothing."""
    curr: Any = read_json(cdir / "extraction.json", None)
    if not isinstance(curr, dict) or curr.get("errors") or "projects" not in curr:
        return []
    generated = str(curr.get("generated") or "")
    base_gen = str(_load_state(cdir).get("project_baseline") or "")
    prev = _extraction_by_generated(cdir, base_gen) if base_gen else None
    if prev is None:
        prev = dict(fallback_prev) if fallback_prev else None
    added: list[ChangeEvent] = []
    if prev is not None and str(prev.get("generated") or "") != generated:
        events = diff_extractions(prev, curr, detected=detected)
        added = append_changes(cdir, _course_meta(cdir), events, token=token)
    _save_state(cdir, project_baseline=generated)
    return added


# ---------- change log persistence & formatting ----------


def append_changes(
    cdir: Path,
    course: Mapping[str, Any],
    events: Sequence[ChangeEvent],
    *,
    token: str = "",
) -> list[ChangeEvent]:
    """Append deduplicated events (newest first) to changes.json. Returns newly added events."""
    if not events:
        return []
    path = cdir / "changes.json"
    existing_doc: dict[str, Any] = read_json(path, {})
    existing_events: list[dict[str, Any]] = list(existing_doc.get("events") or [])
    seen_ids = {str(e.get("id")) for e in existing_events if e.get("id")}

    added: list[ChangeEvent] = []
    for ev in events:
        if ev.id not in seen_ids:
            seen_ids.add(ev.id)
            added.append(ev)

    if not added:
        return []

    course_info = {
        "id": int(course.get("id") or 0),
        "shortname": clean_text(str(course.get("shortname") or cdir.name)),
        "fullname": clean_text(str(course.get("fullname") or "")),
    }
    combined = [ev.to_dict() for ev in added] + existing_events
    write_json(path, {"course": course_info, "events": combined}, token)
    return added


_DURATION = re.compile(r"^\s*(\d+)\s*([mhdw])\s*$", re.IGNORECASE)


def parse_since(spec: str, now: datetime | None = None) -> datetime:
    """Parse a duration like '7d', '30d', '24h', '2w' or an ISO date into a UTC datetime."""
    ref = (now or datetime.now(UTC)).astimezone(UTC)
    m = _DURATION.match(spec)
    if m:
        n = int(m.group(1))
        unit = m.group(2).lower()
        delta = {
            "m": timedelta(minutes=n),
            "h": timedelta(hours=n),
            "d": timedelta(days=n),
            "w": timedelta(weeks=n),
        }[unit]
        return ref - delta
    try:
        dt = datetime.fromisoformat(spec.strip())
    except ValueError as exc:
        raise ValueError(
            f"Invalid --since value {spec!r}: use e.g. 7d, 30d, 24h, or YYYY-MM-DD"
        ) from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ATHENS)
    return dt.astimezone(UTC)


def _parse_detected(iso: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    except ValueError:
        return None


def load_changes(
    data_dir: Path,
    *,
    course_ids: Iterable[int] = (),
    since: datetime | None = None,
) -> list[tuple[str, dict[str, Any]]]:
    """Load logged change events across courses, filtered and sorted newest first."""
    items: list[tuple[datetime, str, dict[str, Any]]] = []
    for cdir in course_dirs(data_dir, tuple(course_ids)):
        doc: dict[str, Any] = read_json(cdir / "changes.json", {})
        shortname = str((doc.get("course") or {}).get("shortname") or cdir.name)
        for ev in doc.get("events") or []:
            dt = _parse_detected(str(ev.get("detected") or ""))
            if since is not None and (dt is None or dt < since):
                continue
            items.append((dt or datetime.min.replace(tzinfo=UTC), shortname, ev))
    items.sort(key=lambda row: row[0], reverse=True)
    return [(short, ev) for _, short, ev in items]


def format_event(shortname: str, event: Mapping[str, Any]) -> str:
    """Render one change event in plain language."""
    dt = _parse_detected(str(event.get("detected") or ""))
    when = dt.astimezone(ATHENS).strftime("%Y-%m-%d %H:%M") if dt else "?"
    kind = str(event.get("kind") or "change")
    label = KIND_LABELS.get(kind, kind.replace("_", " "))
    title = str(event.get("title") or "")
    summary = str(event.get("summary") or "")
    detail = f"{title} ({summary})" if summary and summary != title else (title or summary)
    line = f"{when}  [{shortname}]  {label}: {detail}"
    src = event.get("source") or {}
    sid = str(src.get("source_id") or "")
    stitle = str(src.get("title") or "")
    url = str(src.get("url") or "")
    if sid or url:
        parts = []
        if stitle and stitle != title:
            parts.append(stitle)
        if sid:
            parts.append(f"[{sid}]" if parts else sid)
        if url:
            parts.append(url)
        line += f"\n    source: {' '.join(parts)}"
    return line
