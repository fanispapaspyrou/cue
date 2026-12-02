"""Phase 3: cheap Moodle polling (`cue check`), cost guard, and macOS notifications."""

from __future__ import annotations

import subprocess
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cue.changes import KIND_LABELS, ChangeEvent, append_changes, diff_extractions, diff_snapshots
from cue.extract import (
    LLM,
    AnthropicLLM,
    CourseExtraction,
    Effort,
    T,
    Usage,
    course_dirs,
    estimate_cost,
    extract_course,
    log_run,
    previous_extraction,
)
from cue.fetch import FetchReport, Log, fetch, read_json, write_json
from cue.moodle import (
    FunctionNotAllowedError,
    InvalidTokenError,
    MoodleClient,
    MoodleError,
    MoodleNetworkError,
)
from cue.sources import latest_snapshot

DEFAULT_MAX_COST = 0.50
DAILY_FULL_HOURS = 24.0

Notifier = Callable[[str, str], bool]


class _LazyLLM:
    """Delays creating AnthropicLLM until a real API call is actually needed."""

    def __init__(self, factory: Callable[[], LLM]) -> None:
        self._factory = factory
        self._inner: LLM | None = None

    def parse(
        self, *, model: str, system: str, user: str, schema: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        if self._inner is None:
            self._inner = self._factory()
        return self._inner.parse(
            model=model, system=system, user=user, schema=schema, effort=effort
        )

    def close(self) -> None:
        if isinstance(self._inner, AnthropicLLM):
            self._inner.close()


@dataclass
class CheckReport:
    mode: str  # poll | full | daily_full | fallback_full
    requests: int = 0
    courses_checked: list[int] = field(default_factory=list)
    courses_changed: list[int] = field(default_factory=list)
    fetch_report: FetchReport | None = None
    extractions: list[CourseExtraction] = field(default_factory=list)
    raw_events: dict[str, list[ChangeEvent]] = field(default_factory=dict)
    project_events: dict[str, list[ChangeEvent]] = field(default_factory=dict)
    estimated_cost: float = 0.0
    extraction_skipped_reason: str = ""
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    @property
    def all_new_events(self) -> list[tuple[str, ChangeEvent]]:
        out: list[tuple[str, ChangeEvent]] = []
        for short, evs in self.raw_events.items():
            for ev in evs:
                out.append((short, ev))
        for short, evs in self.project_events.items():
            for ev in evs:
                out.append((short, ev))
        return out

    @property
    def has_errors(self) -> bool:
        return bool(
            self.errors
            or (self.fetch_report and self.fetch_report.has_errors)
            or any(e.errors for e in self.extractions)
        )


def _parse_iso_utc(iso: str) -> datetime | None:
    if not iso:
        return None
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _parse_snap_stamp(name: str) -> datetime | None:
    base = name.split("_", 1)[0]
    try:
        return datetime.strptime(base, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
    except ValueError:
        return None


def last_course_fetch_ts(data_dir: Path, cdir: Path, cid: int) -> int:
    """Unix timestamp of the last successful fetch for `cid` (0 if never fetched)."""
    runs: list[dict[str, Any]] = read_json(data_dir / "fetch_log.json", [])
    for run in reversed(runs):
        for c in run.get("courses") or []:
            if int(c.get("id") or 0) == cid and not c.get("errors"):
                dt = _parse_iso_utc(str(run.get("started") or run.get("finished") or ""))
                if dt is not None:
                    return int(dt.timestamp())
    snap = latest_snapshot(cdir)
    if snap is not None:
        dt = _parse_snap_stamp(snap.name)
        if dt is not None:
            return int(dt.timestamp())
    return 0


def last_full_fetch_time(data_dir: Path) -> datetime | None:
    """UTC time of the last full fetch across active courses, if known.
    Falls back to the oldest per-course fetch so a 1-course poll fetch never hides stale courses."""
    state: dict[str, Any] = read_json(data_dir / "check_state.json", {})
    dt = _parse_iso_utc(str(state.get("last_full_fetch") or ""))
    if dt is not None:
        return dt
    dirs = course_dirs(data_dir)
    if not dirs:
        return None
    oldest_ts: int | None = None
    for cdir in dirs:
        course: dict[str, Any] = read_json(cdir / "course.json", {})
        cid = int(course.get("id") or cdir.name.split("-", 1)[0])
        ts_val = last_course_fetch_ts(data_dir, cdir, cid)
        if ts_val <= 0:
            return None
        if oldest_ts is None or ts_val < oldest_ts:
            oldest_ts = ts_val
    return datetime.fromtimestamp(oldest_ts, UTC) if oldest_ts is not None else None


def needs_daily_full_fetch(
    data_dir: Path, now: datetime, max_age_hours: float = DAILY_FULL_HOURS
) -> bool:
    last = last_full_fetch_time(data_dir)
    if last is None:
        return True
    age_seconds = (now.astimezone(UTC) - last).total_seconds()
    return age_seconds >= max_age_hours * 3600


def check_updates_since(client: MoodleClient, cid: int, since: int) -> list[dict[str, Any]]:
    """Ask Moodle what changed in course `cid` since unix time `since`."""
    payload = client.call("core_course_get_updates_since", courseid=cid, since=since)
    if not isinstance(payload, dict):
        return []
    instances = payload.get("instances") or []
    return [inst for inst in instances if isinstance(inst, dict) and inst.get("updates")]


def _save_check_state(data_dir: Path, *, checked_at: str, full_fetch_at: str | None = None) -> None:
    path = data_dir / "check_state.json"
    state: dict[str, Any] = read_json(path, {})
    state["last_check"] = checked_at
    if full_fetch_at is not None:
        state["last_full_fetch"] = full_fetch_at
    write_json(path, state, "")


def send_notification(title: str, body: str) -> bool:
    """Show a macOS Notification Center alert via osascript (no external services)."""
    if sys.platform != "darwin":
        return False
    proc = subprocess.run(
        [
            "osascript",
            "-e",
            "on run argv",
            "-e",
            "display notification (item 1 of argv) with title (item 2 of argv)",
            "-e",
            "end run",
            "--",
            body,
            title,
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    return proc.returncode == 0


def _notification_summary(events: list[tuple[str, ChangeEvent]]) -> tuple[str, str]:
    n = len(events)
    title = f"cue: {n} new change{'s' if n != 1 else ''}"
    lines = []
    for short, ev in events[:3]:
        label = KIND_LABELS.get(ev.kind, ev.kind.replace("_", " "))
        lines.append(f"[{short}] {label}: {ev.title}")
    if n > 3:
        lines.append(f"… and {n - 3} more")
    return title, "\n".join(lines)


def check(
    client: MoodleClient,
    data_dir: Path,
    *,
    token: str,
    llm: LLM | None = None,
    llm_factory: Callable[[], LLM] | None = None,
    full: bool = False,
    since_days: int = 180,
    include_all: bool = False,
    course_ids: Iterable[int] = (),
    max_cost: float = DEFAULT_MAX_COST,
    workers: int = 4,
    notify: bool = False,
    notifier: Notifier = send_notification,
    now: datetime | None = None,
    log: Log = print,
) -> CheckReport:
    """Run Phase 3 check: poll -> fetch -> raw diff -> cost guard -> extract -> project diff."""
    now = (now or datetime.now(UTC)).astimezone(UTC)
    started_iso = now.isoformat(timespec="seconds")
    wanted_ids = tuple(course_ids)
    dirs = course_dirs(data_dir, wanted_ids)

    if full or not dirs:
        mode = "full"
    elif not wanted_ids and needs_daily_full_fetch(data_dir, now):
        mode = "daily_full"
    else:
        mode = "poll"

    report = CheckReport(mode=mode)
    changed_ids: list[int] = []

    if mode == "poll":
        for cdir in dirs:
            course: dict[str, Any] = read_json(cdir / "course.json", {})
            cid = int(course.get("id") or cdir.name.split("-", 1)[0])
            report.courses_checked.append(cid)
            since = last_course_fetch_ts(data_dir, cdir, cid)
            if since <= 0:
                changed_ids.append(cid)
                continue
            since = min(since, int(now.timestamp()))
            try:
                updates = check_updates_since(client, cid, since)
            except FunctionNotAllowedError as exc:
                msg = f"core_course_get_updates_since refused ({exc}); falling back to full fetch."
                report.warnings.append(msg)
                log(f"note: {msg}")
                mode = "fallback_full"
                report.mode = mode
                break
            except (InvalidTokenError, MoodleNetworkError):
                raise
            except MoodleError as exc:
                msg = client.redact(str(exc))
                report.warnings.append(f"course {cid}: {msg}")
                changed_ids.append(cid)
                continue
            if updates:
                changed_ids.append(cid)

        if mode == "poll":
            known_ids = set(report.courses_checked)
            for req_cid in wanted_ids:
                if req_cid not in known_ids and req_cid not in changed_ids:
                    changed_ids.append(req_cid)

        if mode == "poll" and not changed_ids:
            report.requests = client.request_count
            _save_check_state(data_dir, checked_at=started_iso)
            return report

    report.courses_changed = list(changed_ids)

    # Snapshot previous state BEFORE fetching so we can diff raw + project changes accurately.
    prev_snaps: dict[int, Path] = {}
    prev_extractions: dict[int, dict[str, Any]] = {}
    for cdir in course_dirs(data_dir):
        course_data: dict[str, Any] = read_json(cdir / "course.json", {})
        cid = int(course_data.get("id") or cdir.name.split("-", 1)[0])
        snap = latest_snapshot(cdir)
        if snap is not None:
            prev_snaps[cid] = snap
        prev_ext = previous_extraction(cdir)
        if prev_ext is not None:
            prev_extractions[cid] = prev_ext

    fetch_course_ids: Iterable[int] = changed_ids if mode == "poll" else wanted_ids
    fetch_report = fetch(
        client,
        data_dir,
        token=token,
        since_days=since_days,
        include_all=include_all,
        course_ids=fetch_course_ids,
        log=log,
    )
    report.fetch_report = fetch_report
    report.requests = client.request_count
    report.warnings.extend(fetch_report.warnings)

    detected_iso = now.isoformat(timespec="seconds")
    fetched_ok = [c for c in fetch_report.courses if not c.errors]

    # 1. Raw changes per fetched course (even if one file download failed, the new snapshot
    # was already written; skipping it here would permanently miss those raw changes).
    for cr in fetch_report.courses:
        curr_snap = latest_snapshot(cr.dir)
        prev_snap = prev_snaps.get(cr.id)
        if prev_snap is None or curr_snap is None or prev_snap == curr_snap:
            continue
        raw_evs = diff_snapshots(
            prev_snap, curr_snap, cr.dir, moodle_url=client.base_url, detected=detected_iso
        )
        course_meta: dict[str, Any] = read_json(
            cr.dir / "course.json",
            {"id": cr.id, "shortname": cr.shortname, "fullname": cr.fullname},
        )
        added = append_changes(cr.dir, course_meta, raw_evs, token=token)
        if added:
            report.raw_events[cr.shortname] = added

    # 2. Cost guard + extraction + project changes.
    if fetched_ok:
        dry_exts = [
            extract_course(cr.dir, None, moodle_url=client.base_url, now=now) for cr in fetched_ok
        ]
        report.estimated_cost = estimate_cost(dry_exts)
        if report.estimated_cost > max_cost:
            report.extraction_skipped_reason = (
                f"estimated Claude cost ~${report.estimated_cost:.2f} exceeds "
                f"--max-cost ${max_cost:.2f}; run `cue extract` or raise --max-cost"
            )
            log(f"\nSkipping extraction: {report.extraction_skipped_reason}")
        else:
            active_llm: LLM = (
                llm if llm is not None else _LazyLLM(llm_factory or (lambda: AnthropicLLM()))
            )
            try:
                for cr in fetched_ok:
                    ext = extract_course(
                        cr.dir,
                        active_llm,
                        moodle_url=client.base_url,
                        now=now,
                        workers=workers,
                        progress=log,
                        track=report.extractions,
                    )
                    if ext.errors:
                        continue
                    curr_ext: Any = read_json(cr.dir / "extraction.json", None)
                    prev_ext = prev_extractions.get(cr.id)
                    proj_evs = diff_extractions(prev_ext, curr_ext, detected=detected_iso)
                    course_meta = read_json(
                        cr.dir / "course.json",
                        {"id": cr.id, "shortname": cr.shortname, "fullname": cr.fullname},
                    )
                    added = append_changes(cr.dir, course_meta, proj_evs, token=token)
                    if added:
                        report.project_events[cr.shortname] = added
            finally:
                if isinstance(active_llm, _LazyLLM):
                    active_llm.close()
                if any(e.usage.calls for e in report.extractions):
                    log_run(data_dir, started_iso, report.extractions)

    full_at = (
        started_iso
        if mode in ("full", "daily_full", "fallback_full")
        and not wanted_ids
        and not fetch_report.has_errors
        else None
    )
    _save_check_state(data_dir, checked_at=started_iso, full_fetch_at=full_at)

    if notify and report.all_new_events:
        ntitle, nbody = _notification_summary(report.all_new_events)
        notifier(ntitle, nbody)

    return report
