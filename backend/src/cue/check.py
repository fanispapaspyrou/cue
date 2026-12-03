"""Phase 3: cheap Moodle polling (`cue check`), cost guard, and macOS notifications."""

from __future__ import annotations

import subprocess
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cue.changes import KIND_LABELS, ChangeEvent, record_project_changes, record_raw_changes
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
from cue.fetch import (
    CourseResult,
    FetchReport,
    Log,
    fetch,
    hidden_projects,
    read_json,
    write_json,
)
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
    pending_extract: list[int] = field(default_factory=list)  # left for a later run (cost guard)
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
            or (self.fetch_report and any(c.file_errors for c in self.fetch_report.courses))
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


def _course_name(cdir: Path) -> str:
    course: dict[str, Any] = read_json(cdir / "course.json", {})
    return str(course.get("shortname") or cdir.name)


def check_updates_since(client: MoodleClient, cid: int, since: int) -> list[dict[str, Any]]:
    """Ask Moodle what changed in course `cid` since unix time `since`."""
    payload = client.call("core_course_get_updates_since", courseid=cid, since=since)
    if not isinstance(payload, dict):
        return []
    instances = payload.get("instances") or []
    return [inst for inst in instances if isinstance(inst, dict) and inst.get("updates")]


def _save_check_state(
    data_dir: Path,
    *,
    checked_at: str,
    full_fetch_at: str | None = None,
    pending: list[int] | None = None,
) -> None:
    path = data_dir / "check_state.json"
    state: dict[str, Any] = read_json(path, {})
    state["last_check"] = checked_at
    if full_fetch_at is not None:
        state["last_full_fetch"] = full_fetch_at
    if pending is not None:
        state["pending_extract"] = sorted(set(pending))
    write_json(path, state, "")


def record_check_result(data_dir: Path, *, at: str, result: str, error: str = "") -> None:
    """How the last `cue check` ended ("ok", "partial" or "failed"), for `cue serve`'s status.
    `error` must already be redacted."""
    path = data_dir / "check_state.json"
    state: dict[str, Any] = read_json(path, {})
    state["last_attempt"] = at
    state["last_result"] = result
    if error:
        state["last_error"] = error
    else:
        state.pop("last_error", None)
    write_json(path, state, "")


def mark_pending(data_dir: Path, course_ids: Iterable[int]) -> None:
    """Queue courses for the next `cue check` to extract (e.g. after a manual `cue fetch`)."""
    ids = set(course_ids)
    if not ids:
        return
    path = data_dir / "check_state.json"
    state: dict[str, Any] = read_json(path, {})
    state["pending_extract"] = sorted(ids | set(pending_extractions(data_dir)))
    write_json(path, state, "")


def clear_pending(data_dir: Path, course_ids: Iterable[int]) -> None:
    """Courses just extracted successfully no longer wait for the next check."""
    done = set(course_ids)
    path = data_dir / "check_state.json"
    state: dict[str, Any] = read_json(path, {})
    if done and state.get("pending_extract"):
        state["pending_extract"] = [c for c in pending_extractions(data_dir) if c not in done]
        write_json(path, state, "")


def pending_extractions(data_dir: Path) -> list[int]:
    """Courses fetched earlier whose extraction the cost guard postponed."""
    state: dict[str, Any] = read_json(data_dir / "check_state.json", {})
    return [int(c) for c in state.get("pending_extract") or [] if str(c).isdigit()]


def _course_id(cdir: Path) -> int:
    course: dict[str, Any] = read_json(cdir / "course.json", {})
    return int(course.get("id") or cdir.name.split("-", 1)[0])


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


def notifiable(
    events: list[tuple[str, ChangeEvent]], hidden: set[str]
) -> list[tuple[str, ChangeEvent]]:
    """New events worth an alert: none about a project hidden with `cue hide`."""
    return [(c, e) for c, e in events if not (e.project_id and e.project_id in hidden)]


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

        if mode == "poll" and not changed_ids and not pending_extractions(data_dir):
            report.requests = client.request_count
            _save_check_state(data_dir, checked_at=started_iso)
            return report

    report.courses_changed = list(changed_ids)
    detected_iso = now.isoformat(timespec="seconds")

    # 1. Fetch, and log each course's raw changes as soon as its snapshot is written, so a run
    # that stops halfway loses nothing (the baseline only moves once the changes are logged).
    def log_raw(result: CourseResult) -> None:
        if not result.snapshot:
            return  # the course failed before its snapshot: nothing new to compare
        added = record_raw_changes(
            result.dir, moodle_url=client.base_url, token=token, detected=detected_iso
        )
        if added:
            report.raw_events[result.shortname] = added

    fetch_report: FetchReport | None = None
    if mode != "poll" or changed_ids:
        fetch_report = fetch(
            client,
            data_dir,
            token=token,
            since_days=since_days,
            include_all=include_all,
            course_ids=changed_ids if mode == "poll" else wanted_ids,
            log=log,
            on_course=log_raw,
        )
        report.fetch_report = fetch_report
        report.warnings.extend(fetch_report.warnings)
    report.requests = client.request_count

    # 2. What to extract: courses fetched now (a failed file download is fine) plus courses the
    # cost guard postponed before.
    candidates: dict[int, Path] = {}
    if fetch_report is not None:
        for cr in fetch_report.courses:
            if not cr.errors and cr.snapshot:
                candidates[cr.id] = cr.dir
    old_pending = pending_extractions(data_dir)
    for cdir in course_dirs(data_dir, tuple(old_pending)) if old_pending else []:
        candidates.setdefault(_course_id(cdir), cdir)

    # 3. Cost guard, per course and cheapest first: what fits now runs, the rest waits.
    chosen: list[tuple[int, Path]] = []
    postponed: list[int] = []
    if candidates:
        estimates = sorted(
            (
                estimate_cost([extract_course(cdir, None, moodle_url=client.base_url, now=now)]),
                cid,
                cdir,
            )
            for cid, cdir in candidates.items()
        )
        budget = max_cost
        for cost, cid, cdir in estimates:
            report.estimated_cost += cost
            if cost <= budget:
                budget -= cost
                chosen.append((cid, cdir))
            else:
                postponed.append(cid)
                if cost > max_cost:
                    report.warnings.append(
                        f"{_course_name(cdir)} alone needs ~${cost:.2f}, more than --max-cost "
                        f"${max_cost:.2f}: run `cue extract --course {cid}` or raise --max-cost"
                    )
        if postponed:
            names = ", ".join(_course_name(candidates[c]) for c in postponed)
            report.extraction_skipped_reason = (
                f"estimated Claude cost ~${report.estimated_cost:.2f} is over --max-cost "
                f"${max_cost:.2f}; postponed {names} to the next check (or run `cue extract`)"
            )
            log(f"\nPostponing extraction: {report.extraction_skipped_reason}")

    # 4. Extract, then log project changes per course. Everything is queued first and a course
    # leaves the queue only once extracted cleanly, so a crash or a bad API key loses nothing.
    if candidates:
        _save_check_state(data_dir, checked_at=started_iso, pending=list(candidates))
    retry: list[int] = []
    if chosen:
        active_llm: LLM = (
            llm if llm is not None else _LazyLLM(llm_factory or (lambda: AnthropicLLM()))
        )
        try:
            for cid, cdir in chosen:
                before = previous_extraction(cdir)
                ext = extract_course(
                    cdir,
                    active_llm,
                    moodle_url=client.base_url,
                    now=now,
                    workers=workers,
                    progress=log,
                    track=report.extractions,
                )
                if ext.errors:
                    retry.append(cid)  # reported in the summary; tried again next check
                    continue
                added = record_project_changes(
                    cdir, token=token, detected=detected_iso, fallback_prev=before
                )
                if added:
                    report.project_events[ext.course.shortname] = added
        finally:
            if isinstance(active_llm, _LazyLLM):
                active_llm.close()
            if any(e.usage.calls for e in report.extractions):
                log_run(data_dir, started_iso, report.extractions)
    report.pending_extract = sorted({*postponed, *retry})

    full_at = (
        started_iso
        if mode in ("full", "daily_full", "fallback_full")
        and not wanted_ids
        and fetch_report is not None
        and not fetch_report.has_errors
        else None
    )
    _save_check_state(
        data_dir, checked_at=started_iso, full_fetch_at=full_at, pending=report.pending_extract
    )

    to_notify = notifiable(report.all_new_events, hidden_projects(data_dir))
    if notify and to_notify:
        ntitle, nbody = _notification_summary(to_notify)
        notifier(ntitle, nbody)

    return report
