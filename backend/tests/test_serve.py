"""Phase 4: stable project ids, the skip list and `cue serve` (made-up data folder, no network)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from helpers import ATHENS, MOODLE, build_course, make_pdf, write
from test_changes import _base_extraction, _course_dir
from test_extract import FakeLLM

from cue.changes import append_changes, diff_extractions, load_changes
from cue.cli import main
from cue.extract import assign_project_ids, course_dirs, extract_course, project_id
from cue.fetch import select_courses, set_skipped, skipped_courses
from cue.serve import create_app

TOKEN = "secret-token-abc123"


def create_app_t(data_dir: Path) -> Any:
    return create_app(data_dir, allowed_hosts=["testserver"])


def _project(title: str, kind: str = "group_project", source: str = "file:brief.pdf") -> Any:
    ref = {"source_id": source, "page": 1, "quote": "q", "verified": True}
    return {
        "title": title,
        "kind": kind,
        "summary": "",
        "instructions": [],
        "deliverables": [{"text": "A report", "sources": [ref]}],
        "deadlines": [],
        "rules": [],
        "grading": [],
        "conflicts": [],
    }


# ---------- stable project ids ----------


def test_project_ids_survive_rewording_and_renaming_and_change_for_new_work() -> None:
    first = assign_project_ids([_project("Semester project 2026")], 7, None)
    pid = first[0]["id"]
    assert pid == project_id(7, "Semester project 2026")
    prev = {"projects": first}

    reworded = assign_project_ids([_project("Semester Project, 2026")], 7, prev)
    assert reworded[0]["id"] == pid  # same letters and digits once normalised

    renamed = assign_project_ids([_project("Java semester project 2026")], 7, prev)
    assert renamed[0]["id"] == pid  # shares title words and cites the same brief
    # ...and keeps that id on the next run, though its title now hashes to something else.
    again = assign_project_ids([_project("Java semester project 2026")], 7, {"projects": renamed})
    assert again[0]["id"] == pid

    new_work = assign_project_ids(
        [_project("Java semester project 2026"), _project("Exam", "exam", "post:9")],
        7,
        {"projects": renamed},
    )
    assert new_work[0]["id"] == pid
    assert new_work[1]["id"] not in {pid, ""}
    # Another course with the same title is another project.
    assert project_id(8, "Semester project 2026") != pid


def test_numbered_parts_are_different_work() -> None:
    for old, new in (("Project Part A", "Project Part B"), ("Εργασία 1", "Εργασία 2")):
        prev = {"projects": assign_project_ids([_project(old)], 7, None)}
        assert assign_project_ids([_project(new)], 7, prev)[0]["id"] == project_id(7, new)


def test_requests_for_other_hosts_are_refused(tmp_path: Path) -> None:
    api = TestClient(create_app(_data(tmp_path)), base_url="http://evil.example")
    assert api.get("/api/courses").status_code == 400
    local = TestClient(create_app(tmp_path), base_url="http://127.0.0.1:8765")
    assert local.get("/api/status").status_code == 200


def test_one_odd_extraction_does_not_take_the_others_down(tmp_path: Path) -> None:
    data = _data(tmp_path)
    write(data / "courses" / "3-ManIntro" / "extraction.json", {"projects": [{"title": 5}]})
    res = TestClient(create_app_t(data)).get("/api/courses")
    assert res.status_code == 200
    assert [c["course"]["id"] for c in res.json()] == [3, 7]


def test_new_project_never_takes_a_kept_id() -> None:
    # "A" was renamed to "B" (keeps id(A)); then a brand-new project titled "A" appears.
    prev = {"projects": [{**_project("B"), "id": project_id(7, "A")}]}
    out = assign_project_ids([_project("B"), _project("A", "exam", "post:1")], 7, prev)
    assert out[0]["id"] == project_id(7, "A")
    assert out[1]["id"] != out[0]["id"]


def test_extraction_writes_ids_and_rename_is_not_added_plus_removed(tmp_path: Path) -> None:
    cdir = build_course(tmp_path)
    t1 = datetime(2026, 12, 2, 12, 0, tzinfo=ATHENS)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=t1)
    ext = json.loads((cdir / "extraction.json").read_text())
    ids = [p["id"] for p in ext["projects"]]
    assert ids and all(ids)

    # Re-extract after the brief changed: ids stay.
    (cdir / "files/Projects/brief.pdf").write_bytes(
        make_pdf(["Semester project 2026-2027", "Deliverable: one PDF report. Deadline 22/12/2026"])
    )
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE, now=t1 + timedelta(days=1))
    ext2 = json.loads((cdir / "extraction.json").read_text())
    assert [p["id"] for p in ext2["projects"]] == ids

    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["title"] = "Εργασία Εξαμήνου Java"
    events = diff_extractions(prev, curr, detected="2026-12-03T10:00:00+00:00")
    assert events == []
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    moved = diff_extractions(prev, curr, detected="2026-12-03T10:00:00+00:00")
    assert [e.kind for e in moved] == ["deadline_moved"]
    assert moved[0].project_id == project_id(7, "Εργασία Εξαμήνου")
    assert moved[0].to_dict()["project_id"] == moved[0].project_id


# ---------- skip list ----------


def test_skipped_courses_are_left_out_unless_named(tmp_path: Path) -> None:
    for cid, short in ((2, "MathI"), (60, "Math2")):
        write(tmp_path / "courses" / f"{cid}-{short}" / "course.json", {"id": cid})
    assert main(["skip", "60", "--data-dir", str(tmp_path)]) == 0
    assert skipped_courses(tmp_path) == {60}
    assert [d.name for d in course_dirs(tmp_path)] == ["2-MathI"]
    assert [d.name for d in course_dirs(tmp_path, (60,))] == ["60-Math2"]

    courses = [{"id": 2, "lastaccess": 10**10}, {"id": 60, "lastaccess": 10**10}]
    picked = select_courses(courses, since_days=180, include_all=False, skip={60})
    assert [c["id"] for c in picked] == [2]
    everything = select_courses(courses, since_days=1, include_all=True, skip={60})
    assert [c["id"] for c in everything] == [2]
    named = select_courses(courses, since_days=1, include_all=False, course_ids=[60], skip={60})
    assert [c["id"] for c in named] == [60]

    set_skipped(tmp_path, [60], skip=False)
    assert skipped_courses(tmp_path) == set()


# ---------- cue serve ----------


def _data(tmp_path: Path) -> Path:
    """Two courses (one extracted, with a change log; one never extracted) and a skipped one."""
    cdir = _course_dir(tmp_path)
    prev = _base_extraction()
    write(cdir / "extraction.json", {**prev, "sources": [{"id": "file:x", "note": "debug"}]})
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    now = datetime.now(UTC)
    append_changes(cdir, prev["course"], diff_extractions(prev, curr, detected=now.isoformat()))
    old = (now - timedelta(days=45)).isoformat()
    curr2 = json.loads(json.dumps(curr))
    curr2["projects"][0]["deadlines"][0]["due"] = "2026-12-25T23:59"
    append_changes(cdir, prev["course"], diff_extractions(curr, curr2, detected=old))
    write(
        tmp_path / "courses" / "3-ManIntro" / "course.json",
        {"id": 3, "shortname": "ManIntro", "fullname": "Management &amp; Org"},
    )
    write(tmp_path / "courses" / "60-Math2" / "course.json", {"id": 60, "shortname": "Math2"})
    write(tmp_path / "courses" / "60-Math2" / "extraction.json", {**prev, "course": {"id": 60}})
    set_skipped(tmp_path, [60], skip=True)
    write(
        tmp_path / "check_state.json",
        {
            "last_check": "2026-12-03T10:00:00+00:00",
            "last_full_fetch": "2026-12-03T04:00:00+00:00",
            "pending_extract": [3, 60],
            "last_attempt": "2026-12-03T11:00:00+00:00",
            "last_result": "failed",
            "last_error": "Moodle network error",
        },
    )
    write(tmp_path / "events.json", [{"id": "e1", "title": "Talk", "starts": "2026-12-10"}])
    return tmp_path


def test_courses_endpoint(tmp_path: Path) -> None:
    api = TestClient(create_app_t(_data(tmp_path)))
    res = api.get("/api/courses")
    assert res.status_code == 200
    courses = res.json()
    assert [c["course"]["id"] for c in courses] == [3, 7]  # Math2 skipped
    not_extracted, extracted = courses
    assert not_extracted["errors"] == ["not extracted"]
    assert not_extracted["course"]["fullname"] == "Management & Org"
    assert "sources" not in extracted
    # Written before Phase 4: served with the id it will get.
    assert extracted["projects"][0]["id"] == project_id(7, "Εργασία Εξαμήνου")


def test_courses_404_until_something_is_extracted(tmp_path: Path) -> None:
    write(tmp_path / "courses" / "3-ManIntro" / "course.json", {"id": 3})
    api = TestClient(create_app_t(tmp_path))
    assert api.get("/api/courses").status_code == 404
    (tmp_path / "courses" / "3-ManIntro" / "extraction.json").write_text("{broken")
    res = api.get("/api/courses")
    assert res.status_code == 200
    assert res.json()[0]["errors"] == ["extraction unreadable"]


def test_changes_endpoint_matches_cue_changes(tmp_path: Path) -> None:
    data = _data(tmp_path)
    api = TestClient(create_app_t(data))
    recent = api.get("/api/changes", params={"since": "30d"}).json()
    cli = load_changes(data, since=datetime.now(UTC) - timedelta(days=30))
    assert [e["id"] for e in recent] == [ev["id"] for _s, ev in cli]
    assert len(recent) == 1
    ev = recent[0]
    assert ev["kind"] == "deadline_moved"
    assert ev["course"] == {"id": 7, "shortname": "InfIntro"}
    assert ev["project_id"] == project_id(7, "Εργασία Εξαμήνου")

    assert len(api.get("/api/changes").json()) == 2
    assert api.get("/api/changes", params={"course": 3}).json() == []
    assert len(api.get("/api/changes", params=[("course", 3), ("course", 7)]).json()) == 2
    assert api.get("/api/changes", params={"since": "yesterday"}).status_code == 400


def test_status_and_hand_written_lists(tmp_path: Path) -> None:
    api = TestClient(create_app_t(_data(tmp_path)))
    status = api.get("/api/status").json()
    assert status["last_check"] == "2026-12-03T10:00:00+00:00"
    assert status["last_result"] == "failed"
    assert status["pending_extract"] == [{"id": 3, "shortname": "ManIntro"}]  # 60 is skipped

    assert api.get("/api/events").json()[0]["id"] == "e1"
    assert api.get("/api/hackathons").status_code == 404
    (tmp_path / "hackathons.json").write_text('{"not": "a list"}')
    assert api.get("/api/hackathons").status_code == 500
    assert api.get("/api/groups").status_code == 404
    assert api.get("/docs").status_code == 404


def test_no_token_or_local_path_in_any_response(tmp_path: Path) -> None:
    data = _data(tmp_path)
    # A token that slipped into a URL is scrubbed when the change log is written.
    cdir = data / "courses" / "7-InfIntro"
    prev = _base_extraction()
    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2027-01-10T23:59"
    curr["projects"][0]["deadlines"][0]["sources"][0]["url"] += f"?token={TOKEN}"
    append_changes(cdir, prev["course"], diff_extractions(prev, curr), token=TOKEN)
    api = TestClient(create_app_t(data))
    for path in ("/api/courses", "/api/changes", "/api/status", "/api/events"):
        body = api.get(path).text
        assert TOKEN not in body
        assert str(tmp_path) not in body


def test_cli_check_failure_is_recorded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from cue import cli
    from cue.moodle import MoodleNetworkError

    def boom(*_a: Any, **_k: Any) -> Any:
        raise MoodleNetworkError(f"could not reach Moodle (token={TOKEN})")

    monkeypatch.setattr(cli, "check", boom)
    monkeypatch.setenv("MOODLE_URL", MOODLE)
    monkeypatch.setenv("MOODLE_TOKEN", TOKEN)
    assert main(["check", "--data-dir", str(tmp_path), "--env-file", "/nonexistent"]) == 2
    state = json.loads((tmp_path / "check_state.json").read_text())
    assert state["last_result"] == "failed"
    assert "could not reach Moodle" in state["last_error"]
    assert TOKEN not in json.dumps(state)


def test_vercel_app_without_data_answers_as_a_fresh_install(tmp_path: Path) -> None:
    from cue.serve import vercel_app

    client = TestClient(vercel_app({"CUE_DATA_DIR": str(tmp_path / "missing"), "VERCEL": "1"}))
    # Vercel forwards its own domain as Host: the local DNS-rebinding guard must not reject it.
    headers = {"host": "cue-abc123.vercel.app"}
    assert client.get("/api/courses", headers=headers).status_code == 404
    assert client.get("/api/changes", headers=headers).json() == []
    assert client.get("/api/events", headers=headers).status_code == 404
    status = client.get("/api/status", headers=headers).json()
    assert status["last_check"] is None and status["pending_extract"] == []


def test_vercel_app_reads_cue_data_dir(tmp_path: Path) -> None:
    from cue.serve import vercel_app

    write(tmp_path / "events.json", [])
    client = TestClient(vercel_app({"CUE_DATA_DIR": str(tmp_path), "VERCEL": "1"}))
    assert client.get("/api/events").json() == []


def test_vercel_app_keeps_the_host_guard_off_vercel(tmp_path: Path) -> None:
    from cue.serve import vercel_app

    client = TestClient(vercel_app({"CUE_DATA_DIR": str(tmp_path)}))
    assert client.get("/api/changes", headers={"host": "evil.example"}).status_code == 400


def test_one_broken_course_json_does_not_hide_the_others(tmp_path: Path) -> None:
    write(tmp_path / "courses" / "7-Good" / "course.json", {"id": 7, "shortname": "Good"})
    broken = tmp_path / "courses" / "x-Broken" / "course.json"
    broken.parent.mkdir(parents=True)
    broken.write_text("{not json", encoding="utf-8")
    client = TestClient(create_app_t(tmp_path))
    assert client.get("/api/status").status_code == 200
    assert client.get("/api/changes").status_code == 200


def test_old_event_title_does_not_match_a_longer_numbered_project() -> None:
    from cue.serve import _project_of

    projects = [{"id": "p1", "title": "Εργασία 1"}]
    assert _project_of({"title": "Εργασία 1: deadline moved"}, projects) == "p1"
    assert _project_of({"title": "Εργασία 12: Report"}, projects) is None


# ---------- Copy for AI pack and "Not a project" (local API only) ----------

SAME_SITE = {"X-Cue-Request": "1", "Origin": "http://localhost:5173"}


def _extracted(tmp_path: Path) -> tuple[TestClient, str]:
    data = tmp_path / "data"
    cdir = build_course(data)
    extract_course(cdir, FakeLLM(), moodle_url=MOODLE)
    pid = json.loads((cdir / "extraction.json").read_text(encoding="utf-8"))["projects"][0]["id"]
    return TestClient(create_app_t(data)), pid


def test_pack_endpoint(tmp_path: Path) -> None:
    api, pid = _extracted(tmp_path)
    res = api.get(f"/api/projects/{pid}/pack")
    assert res.status_code == 200
    body = res.json()
    assert body["project_id"] == pid and body["course_id"] == 7
    assert "Copy for AI" in body["markdown"] and "Semester project 2026-2027" in body["markdown"]
    assert set(body["stats"]) >= {"chars", "approx_tokens", "files_full", "truncated"}
    assert {s["mode"] for s in body["sources"]} <= {"full", "excerpt", "unreadable", "announcement"}
    assert api.get("/api/projects/nope/pack").status_code == 404
    assert api.get("/api/projects/bad%20id/pack").status_code == 400


def test_hide_and_undo(tmp_path: Path) -> None:
    api, pid = _extracted(tmp_path)
    assert api.post(f"/api/projects/{pid}/hide", headers=SAME_SITE).json() == {
        "id": pid,
        "hidden": True,
    }
    assert api.get("/api/courses").json()[0]["projects"] == []
    assert api.get(f"/api/projects/{pid}/pack").status_code == 404
    hidden = api.get("/api/hidden").json()
    assert hidden == [
        {
            "id": pid,
            "title": "Semester project",
            "course": {
                "id": 7,
                "shortname": "InfIntro",
                "fullname": hidden[0]["course"]["fullname"],
            },
        }
    ]
    assert api.delete(f"/api/projects/{pid}/hide", headers=SAME_SITE).json()["hidden"] is False
    assert len(api.get("/api/courses").json()[0]["projects"]) == 1
    assert api.get("/api/hidden").json() == []


def test_hidden_list_keeps_ids_no_extraction_knows(tmp_path: Path) -> None:
    api, _ = _extracted(tmp_path)
    api.post("/api/projects/gone123/hide", headers=SAME_SITE)
    assert api.get("/api/hidden").json() == [{"id": "gone123", "title": None, "course": None}]


@pytest.mark.parametrize(
    "headers",
    [
        {},  # a plain HTML form cannot send a custom header
        {"X-Cue-Request": "1", "Sec-Fetch-Site": "cross-site"},
        # Another dev server on localhost, through the Vite proxy (another port is same-site).
        {"X-Cue-Request": "1", "Sec-Fetch-Site": "same-site", "Origin": "http://localhost:3000"},
        {"X-Cue-Request": "1", "Origin": "https://evil.example"},
        {"X-Cue-Request": "1", "Origin": "null"},
        {"X-Cue-Request": "1", "Origin": "https://localhost"},  # not how cue is served
    ],
)
def test_hide_refuses_cross_site_requests(tmp_path: Path, headers: dict[str, str]) -> None:
    api, pid = _extracted(tmp_path)
    assert api.post(f"/api/projects/{pid}/hide", headers=headers).status_code == 403
    assert api.delete(f"/api/projects/{pid}/hide", headers=headers).status_code == 403
    assert api.get("/api/hidden").json() == []


def test_hide_accepts_same_origin_without_origin_header(tmp_path: Path) -> None:
    api, pid = _extracted(tmp_path)
    ok = {"X-Cue-Request": "1", "Sec-Fetch-Site": "same-origin"}
    assert api.post(f"/api/projects/{pid}/hide", headers=ok).status_code == 200


def test_concurrent_hides_lose_nothing(tmp_path: Path) -> None:
    from concurrent.futures import ThreadPoolExecutor

    from cue.fetch import hidden_projects, set_hidden

    ids = [f"p{i}" for i in range(40)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda pid: set_hidden(tmp_path, [pid], hide=True), ids))
    assert hidden_projects(tmp_path) == set(ids)
    assert not [p for p in tmp_path.iterdir() if p.name.endswith(".tmp")]


def test_v3_projects_get_v4_fields_when_served(tmp_path: Path) -> None:
    api = TestClient(create_app_t(_data(tmp_path)))
    course = next(c for c in api.get("/api/courses").json() if c["course"]["id"] == 7)
    p = course["projects"][0]
    assert p["work_mode"] == "group"  # from kind group_project
    assert p["deliverables"] and p["task_proof"] == []  # legacy kept, new keys defaulted
    assert [s["source_id"] for s in p["project_sources"]] == ["file:Projects/brief.pdf"]
    assert p["project_sources"][0]["title"] == "brief.pdf"
