"""Command line entry point: `cue fetch`."""

from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from cue.config import ConfigError, load_config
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
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    result: int = args.func(args)
    return result


if __name__ == "__main__":
    sys.exit(main())
