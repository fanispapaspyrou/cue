"""Command line entry point: `cue fetch` and `cue extract`."""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from cue.config import ConfigError, load_config
from cue.extract import (
    LLM,
    SCREEN_MODEL,
    STAGE2_ESTIMATE,
    AnthropicLLM,
    CourseExtraction,
    FatalExtractError,
    Usage,
    course_dirs,
    extract_course,
    log_run,
    price,
)
from cue.fetch import FetchReport, fetch
from cue.moodle import InvalidTokenError, MoodleClient, MoodleError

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
        for a in sorted(c.assignments, key=lambda a: a.get("duedate") or 0):
            print(f"    assignment: {a.get('name')}  ->  due {fmt_time(a.get('duedate'))}")
        for err in c.errors:
            print(f"    error: {err}")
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
    try:
        report = fetch(
            client,
            Path(args.data_dir) if args.data_dir else config.data_dir,
            token=config.moodle_token,
            since_days=args.since_days,
            include_all=args.all,
            course_ids=args.course or (),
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
    return EXIT_PARTIAL if report.has_errors else EXIT_OK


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
        print("  no graded work found for this year")
    for p in ext.projects:
        print(f"  * {p['title']} ({p['kind']})")
        for d in p.get("deadlines", []):
            due = d.get("due") or "no date"
            refs = "; ".join(_ref(r) for r in d.get("sources", []))
            print(f"      {due:16}  {d['what']}  [{d['status']}]  <- {refs}")
        if not p.get("deadlines"):
            print("      no deadline found")
    if ext.quotes_checked:
        print(f"  quotes: {ext.quotes_checked} checked, {ext.quotes_failed} unverified")
    for q in ext.open_questions:
        print(f"  ? {q}")
    for e in ext.errors:
        print(f"  error: {e}")


def print_dry_run(exts: list[CourseExtraction]) -> None:
    print("\nDry run (no API calls):")
    cost = 0.0
    for e in exts:
        print(
            f"\n  {e.course.shortname}: {e.screen_count} sources to screen, "
            f"{len(e.estimates)} not cached, ~{e.estimate_tokens:,} new input tokens"
        )
        for r in e.results:
            print(f"    {r.status:9} {r.source.id}" + (f"  ({r.error})" if r.error else ""))
        for src, tokens in e.estimates:
            print(f"    screen    {src.id}  ~{tokens:,} tokens")
            cost += price(SCREEN_MODEL, tokens, tokens // 20)  # priced per request
        if e.needs_assemble:
            print("    assemble  project list (Opus)")
            cost += STAGE2_ESTIMATE  # the course's project list is rebuilt
    print(f"\nEstimated cost: ~${cost:.2f} (stage 1 on {SCREEN_MODEL}, stage 2 on Opus)")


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
            extract_course(
                cdir,
                llm,
                moodle_url=config.moodle_url,
                force=args.force,
                workers=args.workers,
                progress=lambda msg: print(msg, flush=True),
                track=exts,
            )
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
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    result: int = args.func(args)
    return result


if __name__ == "__main__":
    sys.exit(main())
