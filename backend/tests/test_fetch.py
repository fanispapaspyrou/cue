from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest
import respx

from cue.fetch import fetch, sanitize, select_courses
from cue.moodle import InvalidTokenError, MoodleClient

BASE = "https://moodle.test"
TOKEN = "secret-token-123"
REST = f"{BASE}/webservice/rest/server.php"
NOW = 1_800_000_000


def file_item(name: str, url: str, size: int, tm: int = 100, path: str = "/") -> dict[str, Any]:
    return {
        "type": "file",
        "filename": name,
        "filepath": path,
        "fileurl": f"{BASE}/webservice/pluginfile.php/{url}?forcedownload=1",
        "filesize": size,
        "timemodified": tm,
    }


class FakeMoodle:
    """Answers REST calls from a dict; files are served from self.files."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {"1/a.pdf": b"AAAA", "2/a.pdf": b"BB", "3/s.pptx": b"CCC"}
        self.tm = 100
        self.rev: dict[str, int] = {}  # Moodle bumps the URL revision when a file is replaced
        self.reported_size: dict[str, int] = {}
        self.extra: list[dict[str, Any]] = []
        self.broken_courses: set[int] = set()
        self.unavailable: set[str] = set()
        self.calls: list[str] = []

    def item(self, name: str, key: str, tm: int = 100, path: str = "/") -> dict[str, Any]:
        ctx = key.split("/", 1)[0]
        url = f"{ctx}/mod_resource/content/{self.rev.get(key, 1)}{path}{name}"
        size = self.reported_size.get(key, len(self.files[key]))
        return file_item(name, url, size, tm, path)

    def contents(self) -> list[dict[str, Any]]:
        return [
            {
                "name": "General",
                "modules": [
                    {
                        "id": 11,
                        "modname": "resource",
                        "name": "Brief",
                        "contents": [self.item("a.pdf", "1/a.pdf", self.tm)],
                    },
                    {
                        "id": 12,
                        "modname": "resource",
                        "name": "Other brief",
                        "contents": [self.item("a.pdf", "2/a.pdf")],
                    },
                    *self.extra,
                    {
                        "id": 13,
                        "modname": "url",
                        "name": "Drive",
                        "contents": [{"type": "url", "fileurl": "https://drive/x"}],
                    },
                ],
            },
            {
                "name": "Εβδομάδα 2: Project/Οδηγίες",
                "modules": [
                    {
                        "id": 14,
                        "modname": "folder",
                        "name": "Slides",
                        "contents": [self.item("s.pptx", "3/s.pptx", path="/w2/")],
                    }
                ],
            },
        ]

    def rest(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        fn = form["wsfunction"]
        self.calls.append(fn)
        if fn == "core_course_get_contents" and int(form["courseid"]) in self.broken_courses:
            return httpx.Response(200, json=["not a section"])
        if form["wstoken"] != TOKEN:
            return httpx.Response(
                200, json={"exception": "e", "errorcode": "invalidtoken", "message": "bad"}
            )
        answers: dict[str, Any] = {
            "core_webservice_get_site_info": {
                "sitename": "Test",
                "userid": 5,
                "userprivateaccesskey": "PRIVATE",
            },
            "core_enrol_get_users_courses": [
                {"id": 2, "shortname": "MathI", "fullname": "Math", "lastaccess": NOW},
                {"id": 9, "shortname": "Old", "fullname": "Old", "lastaccess": 1},
            ],
            "mod_assign_get_assignments": {
                "courses": [
                    {
                        "id": 2,
                        "assignments": [
                            {
                                "id": 70,
                                "name": "Project 1",
                                "duedate": NOW + 86400,
                                "introattachments": [],
                            }
                        ],
                    }
                ]
            },
            "mod_page_get_pages_by_courses": {"pages": []},
            "mod_url_get_urls_by_courses": {"urls": [{"course": 2, "externalurl": "x"}]},
            "mod_folder_get_folders_by_courses": {"folders": []},
            "mod_forum_get_forums_by_courses": [{"id": 3, "course": 2, "type": "news"}],
            "mod_forum_get_forum_discussions": {
                "discussions": [{"discussion": 4, "subject": "Deadline moved", "numreplies": 0}]
            },
            "core_calendar_get_action_events_by_timesort": {"events": []},
            "core_course_get_contents": self.contents(),
        }
        if fn not in answers:
            return httpx.Response(
                200,
                json={"exception": "webservice_access_exception", "errorcode": "accessexception"},
            )
        return httpx.Response(200, json=answers[fn])

    def file(self, request: httpx.Request) -> httpx.Response:
        assert request.url.params["token"] == TOKEN
        parts = request.url.path.split("pluginfile.php/", 1)[1].split("/")
        key = f"{parts[0]}/{parts[-1]}"
        if key not in self.files or key in self.unavailable:
            return httpx.Response(404)
        return httpx.Response(200, content=self.files[key], headers={"content-type": "bin"})


@pytest.fixture
def moodle() -> FakeMoodle:
    return FakeMoodle()


def run(moodle: FakeMoodle, data: Path, token: str = TOKEN, **kwargs: Any) -> Any:
    with respx.mock:
        respx.post(REST).mock(side_effect=moodle.rest)
        respx.get(url__startswith=f"{BASE}/webservice/pluginfile.php/").mock(
            side_effect=moodle.file
        )
        client = MoodleClient(BASE, token, delay=0)
        return fetch(client, data, token=token, log=lambda _m: None, **kwargs)


def test_select_courses_uses_last_access_not_dates() -> None:
    courses = [{"id": 1, "lastaccess": NOW}, {"id": 2, "lastaccess": NOW - 400 * 86400}]
    assert [
        c["id"] for c in select_courses(courses, since_days=180, include_all=False, now=NOW)
    ] == [1]
    assert len(select_courses(courses, since_days=180, include_all=True, now=NOW)) == 2
    assert [
        c["id"] for c in select_courses(courses, since_days=1, include_all=False, course_ids=[2])
    ] == [2]


def test_sanitize_keeps_greek_and_strips_separators() -> None:
    assert sanitize("Εβδομάδα 2: Project/Οδηγίες") == "Εβδομάδα 2_ Project_Οδηγίες"
    assert sanitize("Μέρος Α &amp; Β") == "Μέρος Α & Β"
    assert sanitize("..") == "untitled"
    long = "x" * 300 + ".pdf"
    assert sanitize(long).endswith(".pdf") and len(sanitize(long)) == 180
    greek = sanitize("α" * 200 + ".pdf")
    assert greek.endswith(".pdf") and len(greek.encode()) <= 180


def test_first_fetch_saves_json_and_files(moodle: FakeMoodle, tmp_path: Path) -> None:
    report = run(moodle, tmp_path)
    course = report.courses[0]
    assert [c.shortname for c in report.courses] == ["MathI"]  # Old course filtered out
    assert (course.downloaded, course.skipped, course.failed) == (3, 0, 0)
    assert course.announcements == 1
    cdir = tmp_path / "courses" / "2-MathI"
    files = cdir / "files"
    assert (files / "00 General" / "a.pdf").read_bytes() == b"AAAA"
    assert (files / "00 General" / "a (12).pdf").read_bytes() == b"BB"  # name collision
    assert (files / "01 Εβδομάδα 2_ Project_Οδηγίες" / "Slides" / "w2" / "s.pptx").exists()
    snaps = list((cdir / "snapshots").iterdir())
    assert len(snaps) == 1
    assert json.loads((snaps[0] / "urls.json").read_text())[0]["externalurl"] == "x"
    assert json.loads((snaps[0] / "discussions.json").read_text())[0]["subject"] == (
        "Deadline moved"
    )


def test_rerun_skips_unchanged_and_updates_changed(moodle: FakeMoodle, tmp_path: Path) -> None:
    run(moodle, tmp_path)
    second = run(moodle, tmp_path).courses[0]
    assert (second.downloaded, second.updated, second.skipped) == (0, 0, 3)

    moodle.files["1/a.pdf"] = b"NEWER"
    moodle.tm = 200
    moodle.rev["1/a.pdf"] = 2  # teacher replaced the file: new revision in the URL
    third = run(moodle, tmp_path).courses[0]
    assert (third.updated, third.skipped) == (1, 2)
    files = tmp_path / "courses" / "2-MathI" / "files"
    assert (files / "00 General" / "a.pdf").read_bytes() == b"NEWER"
    old = list((files / ".history").rglob("a.pdf"))
    assert len(old) == 1 and old[0].read_bytes() == b"AAAA"
    assert not (files / "00 General" / "a (11).pdf").exists()  # not saved as a duplicate
    manifest = json.loads((tmp_path / "courses" / "2-MathI" / "manifest.json").read_text())
    assert len(manifest["files"]) == 3
    assert run(moodle, tmp_path).courses[0].skipped == 3


def test_case_insensitive_name_collision(moodle: FakeMoodle, tmp_path: Path) -> None:
    moodle.files["4/A.pdf"] = b"UPPER"
    moodle.extra = [
        {
            "id": 15,
            "modname": "resource",
            "name": "Upper",
            "contents": [moodle.item("A.pdf", "4/A.pdf")],
        }
    ]
    run(moodle, tmp_path)
    general = tmp_path / "courses" / "2-MathI" / "files" / "00 General"
    assert (general / "a.pdf").read_bytes() == b"AAAA"
    assert (general / "A (15).pdf").read_bytes() == b"UPPER"
    assert run(moodle, tmp_path).courses[0].skipped == 4


def test_wrong_reported_size_does_not_redownload_forever(
    moodle: FakeMoodle, tmp_path: Path
) -> None:
    moodle.reported_size["1/a.pdf"] = 999
    first = run(moodle, tmp_path).courses[0]
    assert first.downloaded == 3 and not first.errors
    assert run(moodle, tmp_path).courses[0].skipped == 3


def test_failed_update_keeps_current_file_and_no_history(
    moodle: FakeMoodle, tmp_path: Path
) -> None:
    run(moodle, tmp_path)
    moodle.tm = 200
    moodle.rev["1/a.pdf"] = 2
    moodle.unavailable = {"1/a.pdf"}  # Moodle answers 404 for the new revision
    result = run(moodle, tmp_path).courses[0]
    assert result.failed == 1
    files = tmp_path / "courses" / "2-MathI" / "files"
    assert (files / "00 General" / "a.pdf").read_bytes() == b"AAAA"
    assert not (files / ".history").exists()
    assert not list(files.rglob("*.new")) and not list(files.rglob("*.part"))


def test_one_broken_course_does_not_stop_others(moodle: FakeMoodle, tmp_path: Path) -> None:
    moodle.broken_courses = {9}
    report = run(moodle, tmp_path, include_all=True)
    by_name = {c.shortname: c for c in report.courses}
    assert by_name["MathI"].downloaded == 3 and not by_name["MathI"].errors
    assert by_name["Old"].errors
    assert json.loads((tmp_path / "fetch_log.json").read_text())[-1]["courses"]


def test_missing_local_file_is_redownloaded(moodle: FakeMoodle, tmp_path: Path) -> None:
    run(moodle, tmp_path)
    (tmp_path / "courses" / "2-MathI" / "files" / "00 General" / "a.pdf").unlink()
    again = run(moodle, tmp_path).courses[0]
    assert (again.downloaded, again.skipped) == (1, 2)


def test_token_and_private_key_never_written(moodle: FakeMoodle, tmp_path: Path) -> None:
    run(moodle, tmp_path)
    for path in tmp_path.rglob("*"):
        if path.is_file():
            data = path.read_bytes()
            assert TOKEN.encode() not in data, path
            assert b"PRIVATE" not in data, path


def test_invalid_token_aborts(moodle: FakeMoodle, tmp_path: Path) -> None:
    with pytest.raises(InvalidTokenError):
        run(moodle, tmp_path, token="wrong")
