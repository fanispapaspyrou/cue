"""Command line entry point: fetch, extract, check, changes, schedule, skip, hide, serve, publish,
eval."""

from __future__ import annotations

import argparse
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from cue.changes import (
    format_event,
    load_changes,
    parse_since,
    record_project_changes,
    record_raw_changes,
)
from cue.check import (
    DEFAULT_MAX_COST,
    CheckReport,
    check,
    clear_pending,
    mark_pending,
    record_check_result,
)
from cue.config import (
    ConfigError,
    load_config,
    load_supabase_config,
    optional_moodle_token,
    read_env_files,
)
from cue.extract import (
    ASSEMBLE_MODEL,
    LLM,
    SCREEN_MODEL,
    AnthropicLLM,
    CourseExtraction,
    FatalExtractError,
    Usage,
    course_dirs,
    estimate_cost,
    extract_course,
    log_run,
    previous_extraction,
)
from cue.fetch import CourseResult, FetchReport, fetch, set_skipped, skipped_courses
from cue.moodle import InvalidTokenError, MoodleClient, MoodleError
from cue.publish import PublishError, PublishReport, publish
from cue.schedule import ScheduleError, install_schedule, schedule_status, uninstall_schedule
from cue.supabase import SupabaseClient, SupabaseError

ATHENS = ZoneInfo("Europe/Athens")
EXIT_OK, EXIT_PARTIAL, EXIT_FATAL = 0, 1, 2


def fmt_time(ts: int | float | None) -> str:
    if not ts:
        return "no date"
    return datetime.fromtimestamp(ts, ATHENS).strftime("%a %d %b %Y %H:%M")


def fmt_bytes(n: int) -> str:
    size = float(n)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024 or unit == "GB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{n} B"


def print_summary(report: FetchReport) -> None:
    print("\n" + "=" * 60)
    print(f"{report.sitename}")
    print(f"Courses: {len(report.courses)} fetched of {report.courses_total} enrolled")
    print(f"Requests to Moodle: {report.requests}")
    total = {"downloaded": 0, "updated": 0, "skipped": 0, "failed": 0, "bytes": 0}
    for c in report.courses:
        total["downloaded"] += c.downloaded
        total["updated"] += c.updated
        total["skipped"] += c.skipped
        total["failed"] += c.failed
        total["bytes"] += c.bytes_downloaded
        print(
            f"\n  {c.shortname} - {c.fullname}\n"
            f"    files: {c.downloaded} new, {c.updated} updated, {c.skipped} unchanged, "
            f"{c.failed} failed  |  announcements: {c.announcements}"
        )
        if c.links_fetched or c.links_unchanged or c.links_failed:
            print(
                f"    linked pages: {c.links_fetched} new or changed, "
                f"{c.links_unchanged} unchanged, {c.links_failed} failed"
            )
        for a in sorted(c.assignments, key=lambda a: a.get("duedate") or 0):
            print(f"    assignment: {a.get('name')}  ->  due {fmt_time(a.get('duedate'))}")
        for err in c.errors:
            print(f"    error: {err}")
        for err in c.file_errors:
            print(f"    file failed: {err}")
    print(
        f"\nFiles total: {total['downloaded']} new, {total['updated']} updated, "
        f"{total['skipped']} unchanged, {total['failed']} failed "
        f"({fmt_bytes(total['bytes'])} downloaded)"
    )
    if report.upcoming_events:
        print("\nUpcoming (Moodle calendar):")
        for e in report.upcoming_events:
            course = (e.get("course") or {}).get("shortname", "?")
            print(f"  {fmt_time(e.get('timesort'))}  [{course}] {e.get('name')}")
    for w in report.warnings:
        print(f"warning: {w}")


def cmd_fetch(args: argparse.Namespace) -> int:
    try:
        config = load_config(Path(args.env_file))
    except ConfigError as exc:
        print(f"Config error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    client = MoodleClient(config.moodle_url, config.moodle_token, delay=args.delay)
    data_dir = Path(args.data_dir) if args.data_dir else config.data_dir
    changed: dict[str, int] = {}

    def log_changes(result: CourseResult) -> None:
        if not result.snapshot or result.errors:
            return  # the course failed: nothing new to compare or extract
        # The next `cue check` extracts it even if Moodle reports nothing new by then.
        mark_pending(data_dir, [result.id])
        # Every fetch logs what changed, so a later `cue check` never compares past it.
        events = record_raw_changes(
            result.dir, moodle_url=client.base_url, token=config.moodle_token
        )
        if events:
            changed[result.shortname] = len(events)

    try:
        report = fetch(
            client,
            data_dir,
            token=config.moodle_token,
            since_days=args.since_days,
            include_all=args.all,
            course_ids=args.course or (),
            on_course=log_changes,
        )
    except InvalidTokenError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    except MoodleError as exc:
        print(f"Error: {client.redact(str(exc))}", file=sys.stderr)
        return EXIT_FATAL
    except KeyboardInterrupt:
        print("\nInterrupted. Re-run to continue; finished files are kept.", file=sys.stderr)
        return EXIT_FATAL
    finally:
        client.close()
    print_summary(report)
    for shortname, count in changed.items():
        print(f"{shortname}: {count} change(s) logged (see `cue changes`)")
    file_failed = any(c.file_errors for c in report.courses)
    return EXIT_PARTIAL if report.has_errors or file_failed else EXIT_OK


def _ref(ref: dict[str, Any]) -> str:
    mark = "ok" if ref.get("verified") else "UNVERIFIED"
    where = ref.get("title") or ref.get("source_id", "?")
    sid = str(ref.get("source_id", ""))
    if sid.startswith("file:"):
        where += f" p.{ref['page']}"
    elif sid.startswith("post:") and ref.get("date"):
        where = f"announcement {fmt_time(ref['date'])}: {where}"
    return f"{where} [{mark}]"


def print_extraction(ext: CourseExtraction) -> None:
    cs = ext.course
    counts: dict[str, int] = {}
    for r in ext.results:
        counts[r.status] = counts.get(r.status, 0) + 1
    print(f"\n{cs.shortname} - {cs.fullname}")
    print("  sources: " + ", ".join(f"{n} {k}" for k, n in sorted(counts.items())))
    if ext.errors:
        print("  projects not built or incomplete (errors below)")
    elif not ext.projects:
        print("  nothing to hand in found for this year")
    for p in ext.projects:
        mode = p.get("work_mode", "unclear")
        print(f"  * {p['title']} ({p['kind']}, {mode}, {p.get('obligation', 'unclear')})")
        for item in p.get("handin", [])[:1]:
            refs = "; ".join(_ref(r) for r in item.get("sources", [])[:1])
            print(f"      hand-in: {item['text']}  <- {refs}")
        for d in p.get("deadlines", []):
            due = d.get("due") or "no date"
            said = f'"{d["due_text"]}"  ' if d.get("due_text") else ""
            refs = "; ".join(_ref(r) for r in d.get("sources", []))
            print(f"      {due:16}  {d['what']}  {said}[{d['status']}]  <- {refs}")
        if not p.get("deadlines"):
            print("      no deadline found")
        listed = p.get("project_sources") or []
        if listed:
            briefs = sum(1 for s in listed if s.get("role") == "brief")
            print(f"      sources: {len(listed)} ({briefs} brief)")
    for rej in ext.rejected:
        why = f"{rej['reason']}, {rej.get('by', 'model')}"
        print(f"  - left out: {rej['title']} [{why}] {rej['detail']}")
    if ext.quotes_checked:
        print(f"  quotes: {ext.quotes_checked} checked, {ext.quotes_failed} unverified")
    for q in ext.open_questions:
        print(f"  ? {q}")
    for ph in ext.possible_handins:
        refs = "; ".join(_ref(r) for r in ph.get("sources", [])[:1])
        print(f"  ? possible hand-in [{ph['id']}]: {ph['text']}  <- {refs}")
    for e in ext.errors:
        print(f"  error: {e}")


def print_dry_run(exts: list[CourseExtraction]) -> None:
    print("\nDry run (no API calls):")
    for e in exts:
        print(
            f"\n  {e.course.shortname}: {e.screen_count} sources to screen, "
            f"{len(e.estimates)} not cached, ~{e.estimate_tokens:,} new input tokens"
        )
        for r in e.results:
            print(f"    {r.status:9} {r.source.id}" + (f"  ({r.error})" if r.error else ""))
        for src, tokens in e.estimates:
            print(f"    screen    {src.id}  ~{tokens:,} tokens")
        if e.needs_assemble:
            print(f"    assemble  project list ({ASSEMBLE_MODEL})")
    cost = estimate_cost(exts)
    models = f"stage 1 on {SCREEN_MODEL}, stage 2 on {ASSEMBLE_MODEL}"
    print(f"\nEstimated cost: ~${cost:.2f} ({models})")


def cmd_extract(args: argparse.Namespace) -> int:
    try:
        config = load_config(Path(args.env_file), need_moodle_token=False)
    except ConfigError as exc:
        print(f"Config error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    data_dir = Path(args.data_dir) if args.data_dir else config.data_dir
    dirs = course_dirs(data_dir, tuple(args.course or ()))
    if not dirs:
        print(f"No fetched courses in {data_dir}. Run `cue fetch` first.", file=sys.stderr)
        return EXIT_FATAL
    started = datetime.now(UTC).isoformat(timespec="seconds")
    llm: LLM | None = None if args.dry_run else AnthropicLLM(config.anthropic_api_key)
    exts: list[CourseExtraction] = []  # filled as each course starts, so usage survives errors
    try:
        for cdir in dirs:
            print(f"{cdir.name}: extracting...", flush=True)
            before = None if args.dry_run else previous_extraction(cdir)
            ext = extract_course(
                cdir,
                llm,
                moodle_url=config.moodle_url,
                force=args.force,
                workers=args.workers,
                progress=lambda msg: print(msg, flush=True),
                track=exts,
            )
            if not args.dry_run and not ext.errors:
                # Log project changes here too, or the next `cue check` compares past them.
                events = record_project_changes(cdir, token="", fallback_prev=before)
                clear_pending(data_dir, [ext.course.course_id])
                if events:
                    print(f"{cdir.name}: {len(events)} project change(s) logged", flush=True)
    except FatalExtractError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        if llm is not None:
            log_run(data_dir, started, exts)
        return EXIT_FATAL
    except KeyboardInterrupt:
        print("\nInterrupted. Re-run to continue; finished sources are cached.", file=sys.stderr)
        if isinstance(llm, AnthropicLLM):
            llm.close()  # abort calls still streaming instead of waiting for them
        if llm is not None:
            print("Calls in flight at the interrupt are not in the cost log.", file=sys.stderr)
            log_run(data_dir, started, exts)
        return EXIT_FATAL

    if args.dry_run:
        print_dry_run(exts)
        return EXIT_OK

    for e in exts:
        print_extraction(e)
    total = Usage()
    for e in exts:
        total.add(e.usage)
    print(
        f"\nClaude: {total.calls} calls, {total.input_tokens:,} input + "
        f"{total.output_tokens:,} output tokens, ~${total.cost:.2f}"
    )
    log_run(data_dir, started, exts)
    return EXIT_PARTIAL if any(e.errors for e in exts) else EXIT_OK


def _resolve_data_dir(data_dir_arg: str | None, env_file: str) -> Path:
    if data_dir_arg:
        return Path(data_dir_arg)
    file_values = read_env_files(Path(env_file))
    return Path(os.environ.get("CUE_DATA_DIR") or file_values.get("CUE_DATA_DIR") or "data")


def print_check_summary(report: CheckReport) -> None:
    now_s = datetime.now(ATHENS).strftime("%Y-%m-%d %H:%M")
    total_usage = Usage()
    for e in report.extractions:
        total_usage.add(e.usage)
    events = report.all_new_events
    downloaded = (
        sum(c.downloaded + c.updated for c in report.fetch_report.courses)
        if report.fetch_report
        else 0
    )

    if not events and not report.extraction_skipped_reason and not report.has_errors:
        print(
            f"[{now_s}] No changes "
            f"({report.requests} Moodle requests, {downloaded} files downloaded, "
            f"{total_usage.calls} Claude calls)."
        )
        return

    print(f"\n[{now_s}] Check summary ({report.mode}, {report.requests} Moodle requests):")
    if events:
        for short, ev in events:
            print("  " + format_event(short, ev.to_dict()).replace("\n", "\n  "))
    else:
        print("  No changes.")
    if report.extraction_skipped_reason:
        print(f"  Extraction skipped: {report.extraction_skipped_reason}")
    elif total_usage.calls:
        print(
            f"  Claude: {total_usage.calls} calls, {total_usage.input_tokens:,} input + "
            f"{total_usage.output_tokens:,} output tokens, ~${total_usage.cost:.2f}"
        )
    for w in report.warnings:
        print(f"  warning: {w}")
    if report.fetch_report:
        for c in report.fetch_report.courses:
            for err in c.errors:
                print(f"  error [{c.shortname}]: {err}")
            for err in c.file_errors:
                print(f"  file failed [{c.shortname}]: {err}")
    for ext in report.extractions:
        for err in ext.errors:
            print(f"  error [{ext.course.shortname}]: {err}")


def cmd_check(args: argparse.Namespace) -> int:
    try:
        config = load_config(Path(args.env_file))
    except ConfigError as exc:
        print(f"Config error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    data_dir = Path(args.data_dir) if args.data_dir else config.data_dir
    client = MoodleClient(config.moodle_url, config.moodle_token, delay=args.delay)
    started = datetime.now(UTC).isoformat(timespec="seconds")

    def failed(message: str) -> int:
        print(f"Error: {message}", file=sys.stderr)
        record_check_result(data_dir, at=started, result="failed", error=message)
        return EXIT_FATAL

    try:
        report = check(
            client,
            data_dir,
            token=config.moodle_token,
            llm_factory=lambda: AnthropicLLM(config.anthropic_api_key),
            full=args.full,
            since_days=args.since_days,
            include_all=args.all,
            course_ids=args.course or (),
            max_cost=args.max_cost,
            workers=args.workers,
            notify=args.notify,
            log=lambda msg: print(msg, flush=True),
        )
    except InvalidTokenError as exc:
        return failed(client.redact(str(exc)))
    except MoodleError as exc:
        return failed(client.redact(str(exc)))
    except FatalExtractError as exc:
        return failed(client.redact(str(exc)))
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        return EXIT_FATAL
    finally:
        client.close()
    print_check_summary(report)
    record_check_result(data_dir, at=started, result="partial" if report.has_errors else "ok")
    if args.publish:
        if report.has_errors:
            print("Skipping publish because the check had errors.", file=sys.stderr)
            return EXIT_PARTIAL
        pub_code = _run_publish(
            data_dir=data_dir,
            env_file=Path(args.env_file),
            extra_secrets=(config.moodle_token,),
        )
        if pub_code != EXIT_OK:
            return pub_code
    return EXIT_PARTIAL if report.has_errors else EXIT_OK


def print_publish_summary(report: PublishReport) -> None:
    order = ("courses", "projects", "changes", "status", "events", "hackathons")
    parts: list[str] = []
    for name in order:
        diff = report.tables.get(name)
        if diff is None:
            continue
        if diff.deleted:
            parts.append(f"{name}: {diff.upserted} upserted, {diff.deleted} deleted")
        else:
            parts.append(f"{name}: {diff.upserted} changed")
    total = report.changed_rows
    word = "row" if total == 1 else "rows"
    detail = f" ({', '.join(parts)})" if parts else ""
    print(f"Published to Supabase: {total} changed {word}{detail}.")


def _run_publish(*, data_dir: Path, env_file: Path, extra_secrets: tuple[str, ...] = ()) -> int:
    try:
        sb = load_supabase_config(env_file, need_secret=True)
    except ConfigError as exc:
        print(f"Config error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    moodle_token = optional_moodle_token(env_file)
    secrets = tuple(s for s in (*extra_secrets, moodle_token, sb.secret_key) if s)
    client = SupabaseClient(sb.url, secret_key=sb.secret_key)
    try:
        pub_report = publish(client, data_dir, secrets=secrets)
    except (SupabaseError, PublishError, ValueError) as exc:
        print(f"Publish error: {client.redact(str(exc), secrets)}", file=sys.stderr)
        return EXIT_FATAL
    finally:
        client.close()
    print_publish_summary(pub_report)
    return EXIT_OK


def cmd_publish(args: argparse.Namespace) -> int:
    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    return _run_publish(data_dir=data_dir, env_file=Path(args.env_file))


def cmd_changes(args: argparse.Namespace) -> int:
    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    since: datetime | None = None
    if args.since:
        try:
            since = parse_since(args.since)
        except ValueError as exc:
            print(f"Error: {exc}", file=sys.stderr)
            return EXIT_FATAL
    items = load_changes(data_dir, course_ids=args.course or (), since=since)
    if not items:
        suffix = f" in the last {args.since}" if args.since else ""
        print(f"No changes{suffix}.")
        return EXIT_OK
    for short, ev in items:
        print(format_event(short, ev))
    return EXIT_OK


def cmd_schedule_install(args: argparse.Namespace) -> int:
    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    try:
        plist_path, log_path = install_schedule(
            every_minutes=args.every,
            data_dir=data_dir,
            env_file=Path(args.env_file),
            notify=args.notify,
            publish=args.publish,
            max_cost=args.max_cost,
        )
    except ScheduleError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    print(f"Installed launchd agent: {plist_path}")
    print(f"Runs `cue check` every {args.every} minutes; logs -> {log_path}")
    return EXIT_OK


def cmd_schedule_uninstall(_args: argparse.Namespace) -> int:
    try:
        removed = uninstall_schedule()
    except ScheduleError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    if removed:
        print("Removed launchd agent.")
    else:
        print("No launchd agent was installed.")
    return EXIT_OK


def cmd_schedule_status(_args: argparse.Namespace) -> int:
    try:
        st = schedule_status()
    except ScheduleError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return EXIT_FATAL
    if st.loaded:
        state = "loaded"
    elif st.installed:
        state = "installed (not loaded)"
    else:
        state = "not installed"
    print(f"Schedule: {state}")
    if st.installed:
        print(f"  plist: {st.plist_path}")
        if st.interval_minutes is not None:
            print(f"  every: {st.interval_minutes} minutes")
        if st.log_path is not None:
            print(f"  logs:  {st.log_path}")
    return EXIT_OK


def cmd_skip(args: argparse.Namespace) -> int:
    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    ids = (
        set_skipped(data_dir, args.course, skip=not args.undo)
        if args.course
        else skipped_courses(data_dir)
    )
    names = {
        int(d.name.split("-", 1)[0]): d.name
        for d in (data_dir / "courses").glob("*-*")
        if d.name.split("-", 1)[0].isdigit()
    }
    if not ids:
        print("No skipped courses.")
    for cid in sorted(ids):
        print(f"skipped: {names.get(cid, cid)}")
    return EXIT_OK


def cmd_hide(args: argparse.Namespace) -> int:
    from cue.extract import course_dirs
    from cue.fetch import hidden_projects, set_hidden
    from cue.serve import _safe_read

    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    if args.project and not args.undo:
        known: set[str] = set()
        for d in course_dirs(data_dir):
            current = _safe_read(d)
            known |= {str(p.get("id")) for p in current.get("projects") or []}
            known |= {str(p.get("id")) for p in current.get("possible_handins") or []}
        for pid in args.project:
            if pid.strip() and pid.strip() not in known:
                print(
                    f"warning: no current project or question has id {pid!r} (hidden anyway)",
                    file=sys.stderr,
                )
    ids = (
        set_hidden(data_dir, args.project, hide=not args.undo)
        if args.project
        else hidden_projects(data_dir)
    )
    if not ids:
        print("No hidden projects.")
    for pid in sorted(ids):
        print(f"hidden: {pid}")
    return EXIT_OK


def cmd_eval(args: argparse.Namespace) -> int:
    from cue.evaluate import evaluate

    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    labels = Path(args.labels) if args.labels else data_dir / "eval_labels.json"
    if not labels.is_file():
        print(f"No labels file at {labels}. See cue/evaluate.py for its shape.", file=sys.stderr)
        return 2
    scores = evaluate(data_dir, labels)
    failures = 0
    for sc in scores:
        print(f"\n{sc.name}")
        print("\n".join(sc.lines))
        failures += sc.failures
    checks = sum(len(sc.lines) for sc in scores)
    print(f"\n{checks - failures}/{checks} checks pass across {len(scores)} courses.")
    return 1 if failures or not scores else 0


def cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn  # only `cue serve` needs the web server

    from cue.serve import create_app

    data_dir = _resolve_data_dir(args.data_dir, args.env_file)
    print(f"cue serve: http://127.0.0.1:{args.port}/api/courses (reading {data_dir})")
    uvicorn.run(create_app(data_dir), host="127.0.0.1", port=args.port, log_level="warning")
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cue", description="AUEB course project tracker")
    sub = parser.add_subparsers(dest="command", required=True)
    f = sub.add_parser("fetch", help="Fetch course data and files from Moodle into data/")
    f.add_argument("--all", action="store_true", help="fetch every enrolled course")
    f.add_argument(
        "--since-days",
        type=int,
        default=180,
        help="only courses you opened in the last N days (default 180)",
    )
    f.add_argument("--course", type=int, action="append", help="only this course id (repeat)")
    f.add_argument("--data-dir", help="output folder (default: CUE_DATA_DIR or ./data)")
    f.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    f.add_argument(
        "--delay", type=float, default=0.5, help="seconds between requests (default 0.5)"
    )
    f.set_defaults(func=cmd_fetch)

    e = sub.add_parser("extract", help="Find this year's projects and deadlines with sources")
    e.add_argument("--course", type=int, action="append", help="only this course id (repeat)")
    e.add_argument("--force", action="store_true", help="ignore cached Claude results")
    e.add_argument("--dry-run", action="store_true", help="estimate cost, make no API calls")
    e.add_argument("--workers", type=int, default=4, help="parallel Claude calls (default 4)")
    e.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    e.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    e.set_defaults(func=cmd_extract)

    c = sub.add_parser("check", help="Poll Moodle for changes, update changed courses, log diffs")
    c.add_argument("--full", action="store_true", help="run a full fetch instead of updates_since")
    c.add_argument("--all", action="store_true", help="include every enrolled course on full fetch")
    c.add_argument(
        "--since-days",
        type=int,
        default=180,
        help="active course window on full fetch (default 180)",
    )
    c.add_argument("--course", type=int, action="append", help="only this course id (repeat)")
    c.add_argument(
        "--max-cost",
        type=float,
        default=DEFAULT_MAX_COST,
        help=f"skip extraction if estimated cost exceeds USD (default {DEFAULT_MAX_COST:.2f})",
    )
    c.add_argument("--workers", type=int, default=4, help="parallel Claude calls (default 4)")
    c.add_argument(
        "--delay", type=float, default=0.5, help="seconds between requests (default 0.5)"
    )
    c.add_argument(
        "--notify", action="store_true", help="show a macOS notification when something changed"
    )
    c.add_argument(
        "--publish",
        action="store_true",
        help="publish updated data to Supabase after a successful check",
    )
    c.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    c.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    c.set_defaults(func=cmd_check)

    ch = sub.add_parser("changes", help="Print the change log in plain language")
    ch.add_argument("--since", help="only changes since e.g. 7d, 30d, 24h, or YYYY-MM-DD")
    ch.add_argument("--course", type=int, action="append", help="only this course id (repeat)")
    ch.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    ch.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    ch.set_defaults(func=cmd_changes)

    sc = sub.add_parser("schedule", help="Manage the macOS launchd agent for `cue check`")
    sc_sub = sc.add_subparsers(dest="schedule_command", required=True)
    si = sc_sub.add_parser("install", help="Install and load the launchd agent")
    si.add_argument("--every", type=int, default=60, help="minutes between checks (default 60)")
    si.add_argument(
        "--notify", action="store_true", help="show a macOS notification when something changed"
    )
    si.add_argument(
        "--publish",
        action="store_true",
        help="pass --publish to `cue check` so hosted data stays fresh",
    )
    si.add_argument(
        "--max-cost",
        type=float,
        default=DEFAULT_MAX_COST,
        help=f"skip extraction above USD (default {DEFAULT_MAX_COST:.2f})",
    )
    si.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    si.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    si.set_defaults(func=cmd_schedule_install)

    su = sc_sub.add_parser("uninstall", help="Unload and remove the launchd agent")
    su.set_defaults(func=cmd_schedule_uninstall)

    ss = sc_sub.add_parser("status", help="Show whether the launchd agent is installed and loaded")
    ss.set_defaults(func=cmd_schedule_status)

    sk = sub.add_parser("skip", help="Drop courses from fetch, extract, check and the UI")
    sk.add_argument("course", type=int, nargs="*", help="course ids (none: list skipped ones)")
    sk.add_argument("--undo", action="store_true", help="bring these courses back")
    sk.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    sk.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    sk.set_defaults(func=cmd_skip)

    hd = sub.add_parser("hide", help="Never show or publish these projects (ids from the app URL)")
    hd.add_argument("project", nargs="*", help="project ids (none: list hidden ones)")
    hd.add_argument("--undo", action="store_true", help="show these projects again")
    hd.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    hd.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    hd.set_defaults(func=cmd_hide)

    ev = sub.add_parser("eval", help="Score extraction.json against data/eval_labels.json")
    ev.add_argument("--labels", help="labels file (default: <data>/eval_labels.json)")
    ev.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    ev.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    ev.set_defaults(func=cmd_eval)

    sv = sub.add_parser("serve", help="Serve data/ as read-only JSON for the UI (127.0.0.1 only)")
    sv.add_argument("--port", type=int, default=8765, help="port (default 8765)")
    sv.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    sv.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    sv.set_defaults(func=cmd_serve)

    pb = sub.add_parser("publish", help="Upload sanitized project data to Supabase")
    pb.add_argument("--data-dir", help="data folder (default: CUE_DATA_DIR or ./data)")
    pb.add_argument("--env-file", default=".env", help="path to .env (default ./.env)")
    pb.set_defaults(func=cmd_publish)

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    result: int = args.func(args)
    return result


if __name__ == "__main__":
    sys.exit(main())
