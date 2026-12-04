"""Fetch course data and files from Moodle into data/.

Layout (see docs/SPEC.md):
  data/courses/<id>-<shortname>/{course.json, manifest.json, snapshots/<ts>/, files/}
"""

from __future__ import annotations

import html
import json
import os
import re
import tempfile
import threading
import time
import unicodedata
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from cue.moodle import (
    JSON,
    REDACTED,
    InvalidTokenError,
    MoodleClient,
    MoodleError,
    MoodleNetworkError,
    strip_token,
)

if TYPE_CHECKING:
    from cue.links import LinkFetcher

# Modules whose files are course materials worth downloading. Pages/labels/books keep
# their text in JSON; their embedded images would only add noise.
FILE_MODULES = {"resource", "folder"}
SENSITIVE_KEYS = {"userprivateaccesskey", "wstoken", "token"}
SITE_INFO_KEYS = ("sitename", "siteurl", "userid", "username", "fullname", "lang", "release")
CALENDAR_LOOKBACK_DAYS = 30

Log = Callable[[str], None]


@dataclass
class FileRef:
    url: str  # token-free
    filename: str
    rel_dir: PurePosixPath
    timemodified: int
    filesize: int
    source: str


@dataclass
class CourseResult:
    id: int
    shortname: str
    fullname: str
    dir: Path
    downloaded: int = 0
    updated: int = 0
    skipped: int = 0
    failed: int = 0
    bytes_downloaded: int = 0
    assignments: list[dict[str, Any]] = field(default_factory=list)
    announcements: int = 0
    errors: list[str] = field(default_factory=list)  # the course itself could not be fetched
    file_errors: list[str] = field(default_factory=list)  # single files that failed to download
    snapshot: str = ""  # name of the snapshot this run wrote ("" when none)
    links_fetched: int = 0  # linked university pages downloaded (new or changed)
    links_unchanged: int = 0
    links_failed: int = 0


@dataclass
class FetchReport:
    started: str
    finished: str = ""
    sitename: str = ""
    courses_total: int = 0
    courses: list[CourseResult] = field(default_factory=list)
    upcoming_events: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    requests: int = 0

    @property
    def has_errors(self) -> bool:
        return any(c.errors for c in self.courses)


# ---------- helpers ----------


def utc_stamp(when: datetime | None = None) -> str:
    return (when or datetime.now(UTC)).strftime("%Y%m%dT%H%M%SZ")


def unique_stamp(parent: Path, base: str | None = None, suffix: str = "") -> str:
    """A UTC timestamp that will not overwrite an existing entry in `parent`."""
    stamp = base or utc_stamp()
    if not (parent / f"{stamp}{suffix}").exists():
        return stamp
    n = 1
    while (parent / f"{stamp}_{n}{suffix}").exists():
        n += 1
    return f"{stamp}_{n}"


def clean_text(text: str) -> str:
    """Display form of a Moodle name: unescaped, single spaces."""
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


_UNSAFE = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|]')


def _truncate_bytes(text: str, max_bytes: int) -> str:
    encoded = text.encode("utf-8")[:max_bytes]
    return encoded.decode("utf-8", errors="ignore").rstrip()


def sanitize(name: str, fallback: str = "untitled", max_bytes: int = 180) -> str:
    """Make a single, safe path component while keeping Greek and other letters.
    Moodle returns names HTML-escaped (&amp;), so unescape first. The limit is in UTF-8
    bytes (Greek is 2 bytes/char) and leaves room for collision suffixes and temp
    extensions under the usual 255-byte filename limit."""
    clean = unicodedata.normalize("NFC", html.unescape(name))
    clean = _UNSAFE.sub("_", clean)
    clean = re.sub(r"\s+", " ", clean).strip().strip(".").strip()
    if not clean:
        clean = fallback
    if len(clean.encode("utf-8")) > max_bytes:
        stem, dot, ext = clean.rpartition(".")
        if dot and 0 < len(ext) <= 10:
            clean = _truncate_bytes(stem, max_bytes - len(ext.encode("utf-8")) - 1) + "." + ext
        else:
            clean = _truncate_bytes(clean, max_bytes)
    return clean


def scrub(obj: Any, token: str) -> Any:
    """Drop sensitive keys, strip tokens from URLs and redact the raw token anywhere."""
    if isinstance(obj, dict):
        return {k: scrub(v, token) for k, v in obj.items() if k not in SENSITIVE_KEYS}
    if isinstance(obj, list):
        return [scrub(v, token) for v in obj]
    if isinstance(obj, str):
        if token and token in obj:
            obj = obj.replace(token, REDACTED)
        if "token=" in obj and obj.startswith("http"):
            obj = strip_token(obj)
        return obj
    return obj


def write_json(path: Path, obj: Any, token: str) -> None:
    """Atomic: a unique temporary file beside the target, then a rename. Two threads (the local
    API runs sync handlers in a pool) writing the same file never share a temporary name."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(scrub(obj, token), ensure_ascii=False, indent=2) + "\n"
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False
    ) as tmp:
        tmp.write(text)
    try:
        os.replace(tmp.name, path)
    except OSError:
        Path(tmp.name).unlink(missing_ok=True)
        raise


def read_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def course_dir(data_dir: Path, course_id: int, shortname: str) -> Path:
    root = data_dir / "courses"
    if root.is_dir():
        for existing in root.iterdir():
            if existing.is_dir() and existing.name.split("-", 1)[0] == str(course_id):
                return existing
    return root / f"{course_id}-{sanitize(shortname, fallback='course')}"


SKIP_FILE = "skipped_courses.json"


def skipped_courses(data_dir: Path) -> set[int]:
    """Course ids the user dropped with `cue skip`: never fetched, extracted or shown again
    unless named with --course."""
    data: Any = read_json(data_dir / SKIP_FILE, [])
    return {int(x) for x in data if isinstance(x, int)} if isinstance(data, list) else set()


HIDDEN_FILE = "hidden_projects.json"


def hidden_projects(data_dir: Path) -> set[str]:
    """Project ids the user dropped with `cue hide` (a past or wrong item the model keeps
    listing): never shown, published or notified, whatever later extractions say."""
    data: Any = read_json(data_dir / HIDDEN_FILE, [])
    if not isinstance(data, list):
        return set()
    return {x.strip() for x in data if isinstance(x, str) and x.strip()}


_HIDDEN_LOCK = threading.Lock()  # read-modify-write: two quick clicks must not lose one


def set_hidden(data_dir: Path, project_ids: Iterable[str], *, hide: bool) -> set[str]:
    wanted = {p.strip() for p in project_ids if p.strip()}
    with _HIDDEN_LOCK:
        ids = hidden_projects(data_dir)
        ids = ids | wanted if hide else ids - wanted
        write_json(data_dir / HIDDEN_FILE, sorted(ids), "")
    return ids


def set_skipped(data_dir: Path, course_ids: Iterable[int], *, skip: bool) -> set[int]:
    ids = skipped_courses(data_dir)
    ids = ids | set(course_ids) if skip else ids - set(course_ids)
    write_json(data_dir / SKIP_FILE, sorted(ids), "")
    return ids


def select_courses(
    courses: list[dict[str, Any]],
    *,
    since_days: int,
    include_all: bool,
    course_ids: Iterable[int] = (),
    skip: Iterable[int] = (),
    now: float | None = None,
) -> list[dict[str, Any]]:
    """DMST reuses course shells across years, so start/end dates are meaningless.
    'Active' means the user opened the course recently. Skipped courses are left out unless
    asked for by id."""
    wanted = set(course_ids)
    if wanted:
        return [c for c in courses if c["id"] in wanted]
    skipped = set(skip)
    kept = [c for c in courses if c["id"] not in skipped]
    if include_all:
        return kept
    cutoff = (now or time.time()) - since_days * 86400
    return [c for c in kept if (c.get("lastaccess") or 0) >= cutoff]


# ---------- file references ----------


def refs_from_contents(contents: list[dict[str, Any]]) -> list[FileRef]:
    refs: list[FileRef] = []
    for index, section in enumerate(contents):
        sec = sanitize(f"{index:02d} {section.get('name') or f'Section {index}'}")
        for module in section.get("modules", []):
            if module.get("modname") not in FILE_MODULES:
                continue
            base = PurePosixPath(sec)
            if module.get("modname") == "folder":
                base = base / sanitize(module.get("name", ""), fallback="folder")
            for item in module.get("contents", []):
                if item.get("type") != "file" or not item.get("fileurl"):
                    continue
                sub = [sanitize(p) for p in (item.get("filepath") or "/").split("/") if p]
                refs.append(
                    FileRef(
                        url=strip_token(item["fileurl"]),
                        filename=item.get("filename", "file"),
                        rel_dir=base.joinpath(*sub),
                        timemodified=int(item.get("timemodified") or 0),
                        filesize=int(item.get("filesize") or 0),
                        source=f"module:{module.get('id')}",
                    )
                )
    return refs


def refs_from_assignments(assignments: list[dict[str, Any]]) -> list[FileRef]:
    refs: list[FileRef] = []
    for a in assignments:
        rel = PurePosixPath("Assignments") / sanitize(a.get("name", ""), fallback="assignment")
        for item in [*a.get("introattachments", []), *a.get("introfiles", [])]:
            if not item.get("fileurl"):
                continue
            refs.append(
                FileRef(
                    url=strip_token(item["fileurl"]),
                    filename=item.get("filename", "file"),
                    rel_dir=rel,
                    timemodified=int(item.get("timemodified") or 0),
                    filesize=int(item.get("filesize") or 0),
                    source=f"assign:{a.get('id')}",
                )
            )
    return refs


def refs_from_discussions(discussions: list[dict[str, Any]]) -> list[FileRef]:
    refs: list[FileRef] = []
    for d in discussions:
        rel = PurePosixPath("Announcements") / sanitize(d.get("subject", ""), fallback="post")
        for item in d.get("attachments") or []:
            if not item.get("fileurl"):
                continue
            refs.append(
                FileRef(
                    url=strip_token(item["fileurl"]),
                    filename=item.get("filename", "file"),
                    rel_dir=rel,
                    timemodified=int(item.get("timemodified") or d.get("modified") or 0),
                    filesize=int(item.get("filesize") or 0),
                    source=f"discussion:{d.get('discussion') or d.get('id')}",
                )
            )
    return refs


# ---------- file sync ----------


_REVISION = re.compile(r"(/mod_(?:resource|folder)/content/)\d+/")


def file_key(url: str) -> str:
    """Stable identity of a Moodle file. Resource/folder URLs carry a revision number
    (.../mod_resource/content/3/brief.pdf) that goes up when a teacher replaces the file;
    without normalising it, a replaced file would look like a brand-new one."""
    return _REVISION.sub(r"\1-/", strip_token(url))


def _allocate_path(ref: FileRef, taken: set[str]) -> str:
    """Pick a free relative path. `taken` holds casefolded paths: macOS and Windows
    disks are case-insensitive, so A.pdf and a.pdf would be the same file."""
    name = sanitize(ref.filename, fallback="file")
    candidate = str(ref.rel_dir / name)
    if candidate.casefold() not in taken:
        return candidate
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    tag = ref.source.split(":", 1)[-1]
    n = 1
    while True:
        suffix = f" ({tag})" if n == 1 else f" ({tag}-{n})"
        candidate = str(ref.rel_dir / (f"{stem}{suffix}.{ext}" if ext else f"{stem}{suffix}"))
        if candidate.casefold() not in taken:
            return candidate
        n += 1


def _load_manifest(path: Path) -> dict[str, Any]:
    manifest: dict[str, Any] = read_json(path, {"files": {}})
    # Re-key entries saved under raw URLs (older manifests) by stable file key.
    manifest["files"] = {file_key(k): v for k, v in manifest.get("files", {}).items()}
    return manifest


def sync_files(
    client: MoodleClient,
    cdir: Path,
    refs: list[FileRef],
    run_ts: str,
    result: CourseResult,
    log: Log,
) -> None:
    files_root = cdir / "files"
    manifest_path = cdir / "manifest.json"
    manifest = _load_manifest(manifest_path)
    entries: dict[str, dict[str, Any]] = manifest["files"]
    taken = {e["path"].casefold() for e in entries.values()}
    seen: set[str] = set()

    for ref in refs:
        key = file_key(ref.url)
        if key in seen:  # same file linked twice in one course
            continue
        seen.add(key)
        entry = entries.get(key)
        if entry:
            path = entry["path"]
        else:
            path = _allocate_path(ref, taken)
            taken.add(path.casefold())
        dest = files_root / path
        unchanged = (
            entry is not None
            and entry.get("url", ref.url) == ref.url
            and entry.get("timemodified") == ref.timemodified
            and entry.get("filesize") == ref.filesize
            and dest.is_file()
            and dest.stat().st_size == entry.get("local_size", ref.filesize)
        )
        if unchanged:
            assert entry is not None
            entry["last_seen"] = run_ts
            result.skipped += 1
            continue

        # Download beside the current copy; only touch history once the new file is good.
        incoming = dest.with_name(dest.name + ".new")
        changed = entry is not None and dest.is_file()
        try:
            size = client.download(ref.url, incoming)
            if changed:
                history = files_root / ".history" / run_ts / path
                history.parent.mkdir(parents=True, exist_ok=True)
                dest.replace(history)
            incoming.replace(dest)
        except InvalidTokenError:
            raise
        except (MoodleError, OSError) as exc:
            incoming.unlink(missing_ok=True)
            message = client.redact(f"{type(exc).__name__}: {exc}")
            result.failed += 1
            result.file_errors.append(f"{path}: {message}")
            log(f"    ! {path}: {message}")
            continue
        if ref.filesize and size != ref.filesize:
            log(f"    note: {path} is {size} bytes, Moodle reported {ref.filesize}")
        entries[key] = {
            "path": path,
            "url": ref.url,
            "filename": ref.filename,
            "timemodified": ref.timemodified,
            "filesize": ref.filesize,
            "local_size": size,
            "source": ref.source,
            "downloaded_at": run_ts,
            "last_seen": run_ts,
        }
        result.bytes_downloaded += size
        if changed:
            result.updated += 1
            log(f"    ~ {path}")
        else:
            result.downloaded += 1
            log(f"    + {path}")
        write_json(manifest_path, manifest, "")

    write_json(manifest_path, manifest, "")


# ---------- main fetch ----------


def _optional(
    client: MoodleClient, report: FetchReport, function: str, default: JSON, **params: Any
) -> JSON:
    """Call a function that adds value but isn't essential; warn instead of failing."""
    try:
        return client.call(function, **params)
    except (InvalidTokenError, MoodleNetworkError):
        raise
    except MoodleError as exc:
        report.warnings.append(str(exc))
        return default


def _by_course(items: list[dict[str, Any]], key: str = "course") -> dict[int, list[Any]]:
    grouped: dict[int, list[Any]] = {}
    for item in items:
        grouped.setdefault(int(item.get(key) or 0), []).append(item)
    return grouped


def fetch(
    client: MoodleClient,
    data_dir: Path,
    *,
    token: str,
    since_days: int = 180,
    include_all: bool = False,
    course_ids: Iterable[int] = (),
    log: Log = print,
    on_course: Callable[[CourseResult], object] | None = None,
    links: LinkFetcher | None = None,
) -> FetchReport:
    """Mirror the selected courses. `on_course` runs after each course, before the next one.
    `links` follows links to university pages (see cue.links); one is made when not given."""
    from cue.links import LinkFetcher  # cue.links imports this module

    own_links = links is None
    link_fetcher = links or LinkFetcher(
        moodle_host=urlsplit(client.base_url).hostname or "", delay=client.delay
    )
    try:
        return _fetch(
            client,
            data_dir,
            token=token,
            since_days=since_days,
            include_all=include_all,
            course_ids=course_ids,
            log=log,
            on_course=on_course,
            links=link_fetcher,
        )
    finally:
        if own_links:
            link_fetcher.close()


def _fetch(
    client: MoodleClient,
    data_dir: Path,
    *,
    token: str,
    since_days: int,
    include_all: bool,
    course_ids: Iterable[int],
    log: Log,
    on_course: Callable[[CourseResult], object] | None,
    links: LinkFetcher,
) -> FetchReport:
    run_ts = utc_stamp()
    report = FetchReport(started=datetime.now(UTC).isoformat(timespec="seconds"))
    data_dir.mkdir(parents=True, exist_ok=True)

    site = client.call("core_webservice_get_site_info")
    report.sitename = clean_text(str(site.get("sitename", "")))
    write_json(data_dir / "site_info.json", {k: site.get(k) for k in SITE_INFO_KEYS}, token)

    all_courses = client.call("core_enrol_get_users_courses", userid=site["userid"])
    report.courses_total = len(all_courses)
    courses = select_courses(
        all_courses,
        since_days=since_days,
        include_all=include_all,
        course_ids=course_ids,
        skip=skipped_courses(data_dir),
    )
    log(f"{len(all_courses)} enrolled courses, fetching {len(courses)}.")
    ids = [c["id"] for c in courses]
    if not ids:
        report.requests = client.request_count
        return _finish(report, data_dir, token)

    # Bulk calls: one request for all courses instead of one per course.
    assign_payload = _optional(
        client, report, "mod_assign_get_assignments", {"courses": []}, courseids=ids
    )
    assignments = {c["id"]: c.get("assignments", []) for c in assign_payload.get("courses", [])}
    pages = _by_course(
        _optional(client, report, "mod_page_get_pages_by_courses", {}, courseids=ids).get(
            "pages", []
        )
    )
    urls = _by_course(
        _optional(client, report, "mod_url_get_urls_by_courses", {}, courseids=ids).get("urls", [])
    )
    folders = _by_course(
        _optional(client, report, "mod_folder_get_folders_by_courses", {}, courseids=ids).get(
            "folders", []
        )
    )
    forums = _by_course(
        _optional(client, report, "mod_forum_get_forums_by_courses", [], courseids=ids)
    )
    calendar_events = _optional(
        client,
        report,
        "core_calendar_get_action_events_by_timesort",
        {"events": []},
        timesortfrom=int(time.time()) - CALENDAR_LOOKBACK_DAYS * 86400,
        limitnum=50,
    ).get("events", [])
    calendar = _by_course(
        [{**e, "_course": (e.get("course") or {}).get("id")} for e in calendar_events], "_course"
    )
    report.upcoming_events = sorted(
        (e for e in calendar_events if e.get("timesort", 0) >= time.time()),
        key=lambda e: e.get("timesort", 0),
    )

    for course in courses:
        cid = int(course["id"])
        cdir = course_dir(data_dir, cid, course.get("shortname", ""))
        result = CourseResult(
            id=cid,
            shortname=clean_text(str(course.get("shortname", ""))),
            fullname=clean_text(str(course.get("fullname", ""))),
            dir=cdir,
            assignments=assignments.get(cid, []),
        )
        report.courses.append(result)
        log(f"\n[{result.shortname}] {result.fullname}")
        try:
            _fetch_course(
                client,
                cdir,
                run_ts,
                course,
                result,
                token,
                log,
                assignments=assignments.get(cid, []),
                pages=pages.get(cid, []),
                urls=urls.get(cid, []),
                folders=folders.get(cid, []),
                forums=forums.get(cid, []),
                calendar=calendar.get(cid, []),
                report=report,
                links=links,
            )
        except InvalidTokenError:
            raise
        except MoodleError as exc:
            result.errors.append(str(exc))
            log(f"  ! {exc}")
        except Exception as exc:  # one broken course must not lose the others or the log
            message = client.redact(f"{type(exc).__name__}: {exc}")
            result.errors.append(message)
            log(f"  ! {message}")
        if on_course is not None:
            on_course(result)

    report.requests = client.request_count
    return _finish(report, data_dir, token)


def _fetch_course(
    client: MoodleClient,
    cdir: Path,
    run_ts: str,
    course: dict[str, Any],
    result: CourseResult,
    token: str,
    log: Log,
    *,
    assignments: list[Any],
    pages: list[Any],
    urls: list[Any],
    folders: list[Any],
    forums: list[Any],
    calendar: list[Any],
    report: FetchReport,
    links: LinkFetcher,
) -> None:
    contents = client.call("core_course_get_contents", courseid=result.id)

    discussions: list[dict[str, Any]] = []
    replies: dict[str, Any] = {}
    for forum in forums:
        if forum.get("type") != "news":  # announcements forum only
            continue
        payload = _optional(
            client,
            report,
            "mod_forum_get_forum_discussions",
            {"discussions": []},
            forumid=forum["id"],
            page=0,
            perpage=50,
        )
        for d in payload.get("discussions", []):
            discussions.append(d)
            if d.get("numreplies"):
                did = d.get("discussion") or d.get("id")
                replies[str(did)] = _optional(
                    client,
                    report,
                    "mod_forum_get_discussion_posts",
                    {},
                    discussionid=did,
                )
    result.announcements = len(discussions)

    snap_ts = unique_stamp(cdir / "snapshots", run_ts)
    snap = cdir / "snapshots" / snap_ts
    write_json(cdir / "course.json", course, token)
    for name, obj in {
        "contents": contents,
        "assignments": assignments,
        "forums": forums,
        "discussions": discussions,
        "discussion_replies": replies,
        "pages": pages,
        "urls": urls,
        "folders": folders,
        "calendar": calendar,
    }.items():
        write_json(snap / f"{name}.json", obj, token)
    result.snapshot = snap_ts

    refs = [
        *refs_from_contents(contents),
        *refs_from_assignments(assignments),
        *refs_from_discussions(discussions),
    ]
    sync_files(client, cdir, refs, snap_ts, result, log)

    # Tasks sometimes live on a linked university page, not in Moodle: keep a copy to read.
    from cue.links import find_links, sync_links

    try:
        found = find_links(snap, urlsplit(client.base_url).hostname or "")
        stats = sync_links(links, cdir, found, snap_ts, log, token)
    except Exception as exc:  # linked pages are extra: never fail the course over them
        result.file_errors.append(f"links: {type(exc).__name__}: {exc}")
        log(f"    ! links: {type(exc).__name__}")
    else:
        result.links_fetched = stats.fetched
        result.links_unchanged = stats.unchanged
        result.links_failed = stats.failed


def _finish(report: FetchReport, data_dir: Path, token: str) -> FetchReport:
    report.finished = datetime.now(UTC).isoformat(timespec="seconds")
    log_path = data_dir / "fetch_log.json"
    runs: list[Any] = read_json(log_path, [])
    runs.append(
        {
            "started": report.started,
            "finished": report.finished,
            "requests": report.requests,
            "warnings": report.warnings,
            "courses": [
                {
                    "id": c.id,
                    "shortname": c.shortname,
                    "downloaded": c.downloaded,
                    "updated": c.updated,
                    "skipped": c.skipped,
                    "failed": c.failed,
                    "links": {
                        "fetched": c.links_fetched,
                        "unchanged": c.links_unchanged,
                        "failed": c.links_failed,
                    },
                    "errors": c.errors,
                    "file_errors": c.file_errors,
                }
                for c in report.courses
            ],
        }
    )
    write_json(log_path, runs, token)
    return report
