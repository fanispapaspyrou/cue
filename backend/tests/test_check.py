from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx
import respx
from helpers import BRIEF_P2, make_pdf, ts
from test_extract import FakeLLM
from test_fetch import BASE, REST, TOKEN, FakeMoodle

from cue.check import check
from cue.extract import extract_course
from cue.fetch import fetch
from cue.moodle import MoodleClient

NOW = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)


class UpdatesMoodle(FakeMoodle):
    """FakeMoodle extended with core_course_get_updates_since and a real brief PDF."""

    def __init__(self) -> None:
        super().__init__()
        self.files = {"1/brief.pdf": make_pdf(["Semester project 2026-2027", BRIEF_P2])}
        self.discussions: list[dict[str, Any]] = [
            {
                "discussion": 501,
                "subject": "Deadline moved",
                "message": "<p>The project deadline moves to 20/12/2026.</p>",
                "created": ts(2026, 11, 20),
                "timemodified": ts(2026, 11, 20),
                "userfullname": "Teacher",
                "numreplies": 0,
            }
        ]
        self.updates_by_course: dict[int, list[dict[str, Any]]] = {2: []}
        self.refuse_updates_since = False

    def contents(self) -> list[dict[str, Any]]:
        return [
            {
                "id": 1,
                "name": "Projects",
                "summary": "<p>Course projects</p>",
                "modules": [
                    {
                        "id": 11,
                        "modname": "resource",
                        "name": "Brief",
                        "contents": [self.item("brief.pdf", "1/brief.pdf", self.tm)],
                    }
                ],
            }
        ]

    def rest(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        fn = form["wsfunction"]
        if fn == "core_course_get_updates_since":
            self.calls.append(fn)
            if self.refuse_updates_since:
                return httpx.Response(
                    200,
                    json={
                        "exception": "webservice_access_exception",
                        "errorcode": "accessexception",
                        "message": "not allowed",
                    },
                )
            cid = int(form["courseid"])
            return httpx.Response(
                200, json={"instances": self.updates_by_course.get(cid, []), "warnings": []}
            )
        if fn == "mod_forum_get_forum_discussions":
            self.calls.append(fn)
            return httpx.Response(200, json={"discussions": self.discussions})
        return super().rest(request)


def _seed(moodle: UpdatesMoodle, data: Path) -> Path:
    """Initial fetch + extraction so `data` looks like an already-synced course."""
    with respx.mock:
        respx.post(REST).mock(side_effect=moodle.rest)
        respx.get(url__startswith=f"{BASE}/webservice/pluginfile.php/").mock(
            side_effect=moodle.file
        )
        client = MoodleClient(BASE, TOKEN, delay=0)
        fetch(client, data, token=TOKEN, log=lambda _m: None)
    cdir = data / "courses" / "2-MathI"
    extract_course(cdir, FakeLLM(), moodle_url=BASE, now=NOW - timedelta(hours=2))
    # Set fetch_log timestamps to 2 hours before NOW so daily full fetch doesn't trigger.
    log_path = data / "fetch_log.json"
    runs = json.loads(log_path.read_text(encoding="utf-8"))
    t = (NOW - timedelta(hours=2)).isoformat(timespec="seconds")
    runs[-1]["started"] = t
    runs[-1]["finished"] = t
    log_path.write_text(json.dumps(runs), encoding="utf-8")
    moodle.calls.clear()
    return cdir


def _run_check(moodle: UpdatesMoodle, data: Path, llm: FakeLLM | None = None, **kwargs: Any) -> Any:
    with respx.mock:
        respx.post(REST).mock(side_effect=moodle.rest)
        respx.get(url__startswith=f"{BASE}/webservice/pluginfile.php/").mock(
            side_effect=moodle.file
        )
        client = MoodleClient(BASE, TOKEN, delay=0)
        return check(
            client,
            data,
            token=TOKEN,
            llm=llm,
            now=kwargs.pop("now", NOW),
            log=lambda _m: None,
            **kwargs,
        )


def test_check_no_updates_stops_without_fetch_or_claude(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    llm = FakeLLM()
    notified: list[tuple[str, str]] = []

    def record(title: str, body: str) -> bool:
        notified.append((title, body))
        return True

    report = _run_check(moodle, tmp_path, llm, notify=True, notifier=record)
    assert report.mode == "poll"
    assert report.requests == 1
    assert moodle.calls == ["core_course_get_updates_since"]
    assert report.fetch_report is None
    assert llm.calls == []
    assert report.all_new_events == []
    assert notified == []


def test_check_updates_detected_fetches_and_logs_changes_and_notifies(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    moodle.updates_by_course[2] = [
        {"contextlevel": "module", "id": 3, "updates": [{"name": "discussions", "itemids": [502]}]}
    ]
    moodle.discussions.append(
        {
            "discussion": 502,
            "subject": "Bonus points",
            "message": "<p>Extra credit available.</p>",
            "created": ts(2026, 12, 3),
            "timemodified": ts(2026, 12, 3),
            "userfullname": "Teacher",
            "numreplies": 0,
        }
    )
    llm = FakeLLM()
    notified: list[tuple[str, str]] = []

    def record(title: str, body: str) -> bool:
        notified.append((title, body))
        return True

    report = _run_check(moodle, tmp_path, llm, notify=True, notifier=record)
    assert report.mode == "poll"
    assert report.courses_changed == [2]
    assert any(ev.kind == "announcement_new" for _, ev in report.all_new_events)
    assert len(notified) == 1 and "new announcement" in notified[0][1]

    # Token must never leak into any saved file.
    for path in tmp_path.rglob("*"):
        if path.is_file():
            assert TOKEN.encode() not in path.read_bytes(), path


def test_check_cost_guard_skips_expensive_extraction(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    moodle.updates_by_course[2] = [
        {"contextlevel": "module", "id": 3, "updates": [{"name": "discussions", "itemids": [503]}]}
    ]
    moodle.discussions.append(
        {
            "discussion": 503,
            "subject": "Long update",
            "message": "<p>New instructions.</p>",
            "created": ts(2026, 12, 3),
            "timemodified": ts(2026, 12, 3),
            "userfullname": "Teacher",
            "numreplies": 0,
        }
    )
    llm = FakeLLM()

    # Default stage 2 estimate is $0.15; setting max_cost=0.05 must block extraction.
    report = _run_check(moodle, tmp_path, llm, max_cost=0.05)
    assert llm.calls == []
    assert report.extraction_skipped_reason
    assert report.estimated_cost > 0.05
    # Raw change was still detected and recorded.
    assert any(ev.kind == "announcement_new" for _, ev in report.all_new_events)


def test_check_falls_back_to_full_fetch_when_updates_since_refused(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    moodle.refuse_updates_since = True
    llm = FakeLLM()

    report = _run_check(moodle, tmp_path, llm)
    assert report.mode == "fallback_full"
    assert report.fetch_report is not None
    assert any("falling back" in w for w in report.warnings)


def test_check_triggers_daily_full_fetch_after_24h(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    llm = FakeLLM()

    later = NOW + timedelta(hours=25)
    report = _run_check(moodle, tmp_path, llm, now=later)
    assert report.mode == "daily_full"
    assert report.fetch_report is not None
    assert "core_course_get_updates_since" not in moodle.calls


def test_replay_new_announcement_and_deadline_moved_is_idempotent(tmp_path: Path) -> None:
    """Mirrors Acceptance Test 2 without hitting the network."""
    moodle = UpdatesMoodle()
    cdir = _seed(moodle, tmp_path)

    # Remove the newest announcement from the previous snapshot.
    snap = sorted((cdir / "snapshots").iterdir())[-1]
    (snap / "discussions.json").write_text("[]", encoding="utf-8")

    # Move one deadline in the previous extraction.
    ext_path = cdir / "extraction.json"
    ext = json.loads(ext_path.read_text(encoding="utf-8"))
    ext["projects"][0]["deadlines"][0]["due"] = "2026-12-10"
    ext_path.write_text(json.dumps(ext), encoding="utf-8")

    llm1 = FakeLLM()
    first = _run_check(moodle, tmp_path, llm1, full=True)
    # Everything was already cached: zero Claude calls!
    assert llm1.calls == []
    kinds = sorted(ev.kind for _, ev in first.all_new_events)
    assert kinds == ["announcement_new", "deadline_moved"]
    moved = next(ev for _, ev in first.all_new_events if ev.kind == "deadline_moved")
    assert moved.before == "2026-12-10" and moved.after == "2026-12-20"
    assert moved.source["source_id"] == "post:501"
    ann = next(ev for _, ev in first.all_new_events if ev.kind == "announcement_new")
    assert ann.source["source_id"] == "post:501"

    # Second run adds nothing.
    llm2 = FakeLLM()
    second = _run_check(moodle, tmp_path, llm2, full=True)
    assert llm2.calls == []
    assert second.all_new_events == []


# ---------- reviewer findings ----------


def test_failed_file_download_still_records_raw_changes(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)
    # New announcement arrives AND a changed file 404s during download.
    moodle.updates_by_course[2] = [
        {"contextlevel": "module", "id": 3, "updates": [{"name": "discussions", "itemids": [504]}]}
    ]
    moodle.discussions.append(
        {
            "discussion": 504,
            "subject": "Room changed",
            "message": "<p>Exam moved to room B.</p>",
            "created": ts(2026, 12, 3),
            "timemodified": ts(2026, 12, 3),
            "userfullname": "Teacher",
            "numreplies": 0,
        }
    )
    moodle.tm = 200
    moodle.rev["1/brief.pdf"] = 2
    moodle.unavailable = {"1/brief.pdf"}

    report = _run_check(moodle, tmp_path, FakeLLM())
    assert report.has_errors
    assert any(ev.kind == "announcement_new" for _, ev in report.all_new_events)


def test_single_course_poll_fetch_does_not_suppress_daily_full_fetch(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    # Initial full fetch with both enrolled courses (2 and 9).
    with respx.mock:
        respx.post(REST).mock(side_effect=moodle.rest)
        respx.get(url__startswith=f"{BASE}/webservice/pluginfile.php/").mock(
            side_effect=moodle.file
        )
        client = MoodleClient(BASE, TOKEN, delay=0)
        fetch(client, tmp_path, token=TOKEN, include_all=True, log=lambda _m: None)
    log_path = tmp_path / "fetch_log.json"
    runs = json.loads(log_path.read_text(encoding="utf-8"))
    t0 = (NOW - timedelta(hours=25)).isoformat(timespec="seconds")
    runs[-1]["started"] = t0
    runs[-1]["finished"] = t0
    log_path.write_text(json.dumps(runs), encoding="utf-8")

    # Simulate a 1-course poll fetch for course 2 at T-12h (leaving course 9 stale at T-25h).
    t12 = (NOW - timedelta(hours=12)).isoformat(timespec="seconds")
    runs.append(
        {
            "started": t12,
            "finished": t12,
            "requests": 5,
            "warnings": [],
            "courses": [{"id": 2, "shortname": "MathI", "errors": []}],
        }
    )
    log_path.write_text(json.dumps(runs), encoding="utf-8")
    moodle.calls.clear()

    report = _run_check(moodle, tmp_path, FakeLLM(), now=NOW)
    assert report.mode == "daily_full"
    assert "core_course_get_updates_since" not in moodle.calls


def test_check_course_flag_fetches_unfetched_requested_course(tmp_path: Path) -> None:
    moodle = UpdatesMoodle()
    _seed(moodle, tmp_path)  # only course 2 is fetched; course 9 is enrolled but not local yet
    moodle.updates_by_course[2] = []

    report = _run_check(moodle, tmp_path, FakeLLM(), course_ids=[2, 9])
    assert report.courses_changed == [9]
    assert report.fetch_report is not None
    assert [c.id for c in report.fetch_report.courses] == [9]
