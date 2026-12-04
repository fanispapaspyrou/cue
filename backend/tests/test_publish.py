"""Phase 5a tests: PII redaction, `cue publish`, `cue check --publish`, and hosted `vercel_app`.

All Supabase HTTP calls are mocked with respx; no network access is made.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from helpers import MOODLE, write
from test_changes import _base_extraction, _course_dir

from cue.changes import append_changes, diff_extractions
from cue.check import CheckReport
from cue.cli import main
from cue.config import ConfigError, load_supabase_config
from cue.fetch import set_skipped
from cue.publish import build_publish_payload, publish, redact_pii
from cue.schedule import build_plist
from cue.serve import create_app, vercel_app
from cue.supabase import SupabaseClient

SUPABASE_URL = "https://example.supabase.co"
SECRET_KEY = "sb_secret_super_secret_value_123"
PUBLISHABLE_KEY = "sb_publishable_public_key_456"
MOODLE_TOKEN = "moodle-secret-token-xyz"
USER_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6InAzMDAwMDAwQGF1ZWIuZ3IifQ.sig"


class FakeSupabaseStore:
    """In-memory PostgREST responder for respx: validates headers, stores rows, serves queries."""

    def __init__(self, *, expected_key: str, expected_bearer: str | None = None) -> None:
        self.expected_key = expected_key
        self.expected_bearer = expected_bearer
        self.tables: dict[str, dict[Any, dict[str, Any]]] = {
            "courses": {},
            "projects": {},
            "changes": {},
            "status": {},
            "events": {},
            "hackathons": {},
        }
        self.requests: list[tuple[str, str, dict[str, str], Any]] = []
        self.rpc_calls: list[tuple[str, dict[str, str], Any]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        headers = {k.lower(): v for k, v in request.headers.items()}
        assert headers.get("apikey") == self.expected_key
        if self.expected_bearer is not None:
            assert headers.get("authorization") == f"Bearer {self.expected_bearer}"
        else:
            # Non-JWT sb_secret_* keys must NOT be sent as Authorization: Bearer.
            assert "authorization" not in headers

        parsed = urlsplit(str(request.url))
        rel = parsed.path.removeprefix("/rest/v1/")
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        self.requests.append((request.method, rel, headers, body))

        if rel.startswith("rpc/"):
            fn = rel.removeprefix("rpc/")
            self.rpc_calls.append((fn, headers, body))
            return httpx.Response(204)

        table = rel
        assert table in self.tables, f"Unexpected table: {table}"
        store = self.tables[table]
        qs = parse_qs(parsed.query)

        if request.method == "GET":
            rows = list(store.values())
            if table == "courses" and any("projects(" in s for s in qs.get("select", [])):
                enriched = []
                for c in sorted(rows, key=lambda r: int(r["id"])):
                    projs = [
                        p for p in self.tables["projects"].values() if p["course_id"] == c["id"]
                    ]
                    enriched.append({**c, "projects": projs})
                return httpx.Response(200, json=enriched)
            if table == "status" and qs.get("id") == ["eq.1"]:
                rows = [r for r in rows if r.get("id") == 1]
            if table == "changes":
                if "detected" in qs:
                    since_iso = qs["detected"][0].removeprefix("gte.")
                    since_dt = datetime.fromisoformat(since_iso)
                    rows = [r for r in rows if datetime.fromisoformat(r["detected"]) >= since_dt]
                if "project_id" in qs:
                    raw_in = qs["project_id"][0].removeprefix("in.(").removesuffix(")")
                    wanted_p = {x.strip('"') for x in raw_in.split(",") if x}
                    rows = [r for r in rows if r.get("project_id") in wanted_p]
                if "course_id" in qs:
                    raw_in = qs["course_id"][0].removeprefix("in.(").removesuffix(")")
                    wanted = {int(x) for x in raw_in.split(",") if x}
                    rows = [r for r in rows if int(r["course_id"]) in wanted]
                rows.sort(key=lambda r: str(r["detected"]), reverse=True)
            if "range" in headers and "-" in headers["range"]:
                start_s, _, end_s = headers["range"].partition("-")
                rows = rows[int(start_s) : int(end_s) + 1]
            return httpx.Response(200, json=rows)

        if request.method == "POST":
            assert "resolution=merge-duplicates" in headers.get("prefer", "")
            assert isinstance(body, list)
            pk_cols = qs.get("on_conflict", ["id"])[0].split(",")
            for row in body:
                stored = dict(row)
                # Simulate Postgres returning `Z` instead of `+00:00` on timestamptz columns.
                for ts_col in ("detected", "last_check", "last_full_fetch", "last_attempt"):
                    if isinstance(stored.get(ts_col), str):
                        stored[ts_col] = stored[ts_col].replace("+00:00", "Z")
                key = stored[pk_cols[0]] if len(pk_cols) == 1 else tuple(stored[c] for c in pk_cols)
                store[key] = stored
            return httpx.Response(201)

        if request.method == "DELETE":
            for col, vals in qs.items():
                raw = vals[0].removeprefix("in.(").removesuffix(")")
                targets = {v.strip('"') for v in raw.split(",") if v}
                for key in list(store):
                    if str(store[key].get(col)) in targets:
                        del store[key]
                        if table == "courses":
                            # Simulate ON DELETE CASCADE on projects and changes.
                            for child in ("projects", "changes"):
                                for ck in list(self.tables[child]):
                                    if str(self.tables[child][ck].get("course_id")) in targets:
                                        del self.tables[child][ck]
            return httpx.Response(204)

        return httpx.Response(405)


def _sample_data(tmp_path: Path) -> Path:
    """Realistic local data folder including private files, snapshots, caches, and PII."""
    cdir = _course_dir(tmp_path)
    prev = _base_extraction()
    prev["projects"][0]["summary"] = (
        "Επικοινωνία: prof@aueb.gr, τηλ. 210 8203123, κιν. +30 697-123-4567, φοιτητής p3220045."
    )
    prev["projects"][0]["deadlines"][0]["sources"][0]["quote"] = (
        "Ο φοιτητής με ΑΜ 8220045 (student@gmail.com, 6981234567) παραδίδει έως 15/12/2026."
    )
    prev["projects"][0]["deadlines"][0]["sources"][0]["url"] = (
        f"{MOODLE}/pluginfile.php/1/brief.pdf?token={MOODLE_TOKEN}"
    )
    prev["open_questions"] = ["Να στείλουμε στο assistant@dmst.aueb.gr ή Α.Μ.: t8220012;"]
    write(
        cdir / "extraction.json",
        {**prev, "sources": [{"id": "file:secret.pdf", "text": "PRIVATE EXTRACTED TEXT"}]},
    )

    # Private files that must NEVER be read or uploaded.
    (cdir / "files").mkdir(parents=True, exist_ok=True)
    (cdir / "files" / "copyrighted.pdf").write_bytes(b"%PDF-1.4 PRIVATE_FILE_BYTES")
    (cdir / "snapshots" / "20261203T100000Z").mkdir(parents=True, exist_ok=True)
    write(
        cdir / "snapshots" / "20261203T100000Z" / "contents.json",
        [{"secret": "PRIVATE_SNAPSHOT_CONTENT"}],
    )
    (cdir / "cache" / "text").mkdir(parents=True, exist_ok=True)
    write(cdir / "cache" / "text" / "abc.json", {"text": "PRIVATE_CACHE_CONTENT"})

    curr = json.loads(json.dumps(prev))
    curr["projects"][0]["deadlines"][0]["due"] = "2026-12-20T23:59"
    now = datetime.now(UTC).replace(microsecond=0)
    append_changes(
        cdir,
        prev["course"],
        diff_extractions(prev, curr, detected=now.isoformat()),
        token=MOODLE_TOKEN,
    )
    old = (now - timedelta(days=45)).isoformat()
    curr2 = json.loads(json.dumps(curr))
    curr2["projects"][0]["deadlines"][0]["due"] = "2026-12-25T23:59"
    append_changes(
        cdir,
        prev["course"],
        diff_extractions(curr, curr2, detected=old),
        token=MOODLE_TOKEN,
    )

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
            "last_result": "ok",
        },
    )
    write(
        tmp_path / "events.json",
        [{"id": "e1", "title": "Talk", "starts": "2026-12-10", "summary": "Reach a@b.gr"}],
    )
    write(
        tmp_path / "hackathons.json",
        [{"id": "h1", "title": "Hack", "starts": "2026-12-15", "apply_by": "2026-12-12"}],
    )
    return tmp_path


# ---------- PII redaction ----------


def test_redact_pii_removes_student_numbers_emails_and_phones_but_keeps_dates() -> None:
    text = (
        "Email: p3220045@aueb.gr, prof@gmail.com | "
        "Phones: 6971234567, 697 123 4567, +30 210 820 3123, (210) 8203123, 0030 698-111-2222 | "
        "AM: ΑΜ 8220045, Α.Μ.: t8220012, p3190123, 3220099., 8220046/8220047, 8220048-8220049 | "
        "Keep dates: 21.10.2026, 2026-10-21T23:59, 2026-10-21 23:59, 2026-2027 10:00, "
        "2026-2027 15%, 30%, 3.000 €, 1234567.50, p. 3"
    )
    out = redact_pii(text, secrets=(MOODLE_TOKEN,))
    for forbidden in (
        "p3220045@aueb.gr",
        "prof@gmail.com",
        "6971234567",
        "697 123 4567",
        "820 3123",
        "8203123",
        "698-111-2222",
        "8220045",
        "t8220012",
        "p3190123",
        "3220099",
        "8220046",
        "8220047",
        "8220048",
        "8220049",
    ):
        assert forbidden not in out, f"Leaked PII: {forbidden} in {out}"
    for kept in (
        "21.10.2026",
        "2026-10-21T23:59",
        "2026-10-21 23:59",
        "2026-2027 10:00",
        "2026-2027 15%",
        "30%",
        "3.000 €",
        "1234567.50",
        "p. 3",
    ):
        assert kept in out, f"False positive redacted: {kept} in {out}"


# ---------- config ----------


def test_supabase_config_validation(tmp_path: Path) -> None:
    env = tmp_path / ".env"
    env.write_text(
        f"SUPABASE_URL={SUPABASE_URL}/\nSUPABASE_SECRET_KEY={SECRET_KEY}\n",
        encoding="utf-8",
    )
    cfg = load_supabase_config(env, need_secret=True)
    assert cfg.url == SUPABASE_URL
    assert cfg.secret_key == SECRET_KEY
    assert SECRET_KEY not in repr(cfg)

    bad = tmp_path / "bad.env"
    bad.write_text(
        f"SUPABASE_URL={SUPABASE_URL}/rest/v1\nSUPABASE_SECRET_KEY=x\n", encoding="utf-8"
    )
    with pytest.raises(ConfigError, match="no /rest/v1"):
        load_supabase_config(bad)

    with pytest.raises(ConfigError, match="SUPABASE_URL"):
        load_supabase_config(tmp_path / "missing.env")

    with pytest.raises(ConfigError, match="SUPABASE_URL"):
        load_supabase_config(env={"SUPABASE_URL": "   ", "SUPABASE_SECRET_KEY": "x"})


@respx.mock
def test_select_all_paginates_past_page_size() -> None:
    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    for i in range(5):
        store.tables["events"][f"e{i}"] = {
            "id": f"e{i}",
            "title": f"Event {i}",
            "starts": "2026-12-10",
        }
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)

    client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        rows = client.select_all("events", params={"select": "id,title,starts"}, page_size=2)
        assert len(rows) == 5
        assert len(store.requests) == 3  # 0-1, 2-3, 4-5 (len 1 < 2 -> stop)
    finally:
        client.close()


# ---------- cue publish ----------


def test_publish_payload_is_deterministic_redacted_and_excludes_private_files(
    tmp_path: Path,
) -> None:
    data = _sample_data(tmp_path)
    p1 = build_publish_payload(data, secrets=(MOODLE_TOKEN, SECRET_KEY))
    p2 = build_publish_payload(data, secrets=(MOODLE_TOKEN, SECRET_KEY))
    assert p1 == p2  # identical across runs

    dumped = json.dumps(
        {
            "courses": p1.courses,
            "projects": p1.projects,
            "changes": p1.changes,
            "status": p1.status,
            "events": p1.events,
            "hackathons": p1.hackathons,
        },
        ensure_ascii=False,
    )
    for forbidden in (
        "PRIVATE_FILE_BYTES",
        "PRIVATE_SNAPSHOT_CONTENT",
        "PRIVATE_CACHE_CONTENT",
        "PRIVATE EXTRACTED TEXT",
        MOODLE_TOKEN,
        SECRET_KEY,
        "prof@aueb.gr",
        "student@gmail.com",
        "assistant@dmst.aueb.gr",
        "a@b.gr",
        "8203123",
        "697-123-4567",
        "6981234567",
        "p3220045",
        "8220045",
        "t8220012",
        "Math2",  # skipped course excluded
    ):
        assert forbidden not in dumped, f"Forbidden content in publish payload: {forbidden}"

    assert [c["id"] for c in p1.courses] == [3, 7]
    assert len(p1.projects) == 1
    assert p1.projects[0]["course_id"] == 7
    # URLs survive without token.
    url = p1.projects[0]["deadlines"][0]["sources"][0]["url"]
    assert url == f"{MOODLE}/pluginfile.php/1/brief.pdf"


@respx.mock
def test_publish_upserts_then_second_run_reports_zero_changed_rows(tmp_path: Path) -> None:
    data = _sample_data(tmp_path)
    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)

    client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        first = publish(client, data, secrets=(MOODLE_TOKEN, SECRET_KEY))
        assert (
            first.changed_rows == 8
        )  # 2 courses + 1 project + 2 changes + 1 status + 1 event + 1 hack
        assert first.tables["courses"].upserted == 2
        assert first.tables["projects"].upserted == 1
        assert first.tables["changes"].upserted == 2
        assert first.tables["status"].upserted == 1

        writes_before = [r for r in store.requests if r[0] in ("POST", "DELETE")]
        assert len(writes_before) == 6

        second = publish(client, data, secrets=(MOODLE_TOKEN, SECRET_KEY))
        assert second.changed_rows == 0
        writes_after = [r for r in store.requests if r[0] in ("POST", "DELETE")]
        assert len(writes_after) == len(writes_before)  # zero writes on identical second run
    finally:
        client.close()


@respx.mock
def test_publish_cli_and_check_publish_flag(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from cue import cli

    data = _sample_data(tmp_path)
    env = tmp_path / ".env"
    env.write_text(
        f"MOODLE_URL={MOODLE}\nMOODLE_TOKEN={MOODLE_TOKEN}\n"
        f"SUPABASE_URL={SUPABASE_URL}\nSUPABASE_SECRET_KEY={SECRET_KEY}\n",
        encoding="utf-8",
    )
    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)

    assert main(["publish", "--data-dir", str(data), "--env-file", str(env)]) == 0
    out1 = capsys.readouterr().out
    assert "8 changed rows" in out1
    assert SECRET_KEY not in out1
    assert MOODLE_TOKEN not in out1

    assert main(["publish", "--data-dir", str(data), "--env-file", str(env)]) == 0
    out2 = capsys.readouterr().out
    assert "0 changed rows" in out2

    # `cue check --publish` runs publish after a successful check (updating status.last_attempt).
    monkeypatch.setattr(cli, "check", lambda *_a, **_k: CheckReport(mode="poll", requests=2))
    assert main(["check", "--publish", "--data-dir", str(data), "--env-file", str(env)]) == 0
    out3 = capsys.readouterr().out
    assert "Published to Supabase: 1 changed row" in out3
    assert "courses: 0 changed" in out3
    assert "status: 1 changed" in out3

    # `cue check --publish` skips publish if the check had errors.
    monkeypatch.setattr(
        cli, "check", lambda *_a, **_k: CheckReport(mode="poll", errors=["Moodle down"])
    )
    assert main(["check", "--publish", "--data-dir", str(data), "--env-file", str(env)]) == 1
    err = capsys.readouterr().err
    assert "Skipping publish" in err


def test_schedule_build_plist_supports_publish_flag(tmp_path: Path) -> None:
    plist = build_plist(
        every_minutes=60,
        data_dir=tmp_path,
        env_file=tmp_path / ".env",
        workdir=tmp_path,
        publish=True,
        cmd=["/usr/local/bin/cue"],
    )
    assert "--publish" in plist["ProgramArguments"]


# ---------- hosted vercel_app ----------


@respx.mock
def test_hosted_app_requires_bearer_token_and_matches_cue_serve_shapes(tmp_path: Path) -> None:
    data = _sample_data(tmp_path)
    # Publish sanitized data into the fake Supabase store first.
    pub_store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=pub_store.handler)
    pub_client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        publish(pub_client, data, secrets=(MOODLE_TOKEN, SECRET_KEY))
    finally:
        pub_client.close()

    # Now switch mock to expect publishable key + user Bearer JWT from vercel_app.
    hosted_store = FakeSupabaseStore(expected_key=PUBLISHABLE_KEY, expected_bearer=USER_JWT)
    hosted_store.tables = pub_store.tables
    respx.reset()
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=hosted_store.handler)

    hosted = TestClient(
        vercel_app(
            {
                "SUPABASE_URL": SUPABASE_URL,
                "SUPABASE_PUBLISHABLE_KEY": PUBLISHABLE_KEY,
                "VERCEL": "1",
            }
        )
    )
    local = TestClient(create_app(data, allowed_hosts=["testserver"]))

    # Without Authorization header: every route returns 401 and makes zero Supabase requests.
    for method, path in (
        ("GET", "/api/courses"),
        ("GET", "/api/changes"),
        ("GET", "/api/status"),
        ("GET", "/api/events"),
        ("GET", "/api/hackathons"),
        ("DELETE", "/api/me"),
    ):
        assert hosted.request(method, path).status_code == 401
        assert (
            hosted.request(method, path, headers={"Authorization": "Basic abc"}).status_code == 401
        )
        assert (
            hosted.request(method, path, headers={"Authorization": "Bearer a b"}).status_code == 401
        )
    assert hosted_store.requests == []

    auth = {"Authorization": f"Bearer {USER_JWT}", "host": "cue.vercel.app"}

    # Courses: same structure & keys as local `cue serve`.
    h_courses = hosted.get("/api/courses", headers=auth)
    l_courses = local.get("/api/courses")
    assert h_courses.status_code == 200
    assert [c["course"] for c in h_courses.json()] == [c["course"] for c in l_courses.json()]
    assert [set(c.keys()) for c in h_courses.json()] == [set(c.keys()) for c in l_courses.json()]
    assert len(h_courses.json()[1]["projects"]) == len(l_courses.json()[1]["projects"])
    assert set(h_courses.json()[1]["projects"][0].keys()) == set(
        l_courses.json()[1]["projects"][0].keys()
    )

    # Changes: filters (since, course) and shape match local `cue serve`.
    h_recent = hosted.get("/api/changes", params={"since": "30d"}, headers=auth)
    l_recent = local.get("/api/changes", params={"since": "30d"})
    assert h_recent.status_code == 200
    assert [e["id"] for e in h_recent.json()] == [e["id"] for e in l_recent.json()]
    assert set(h_recent.json()[0].keys()) == set(l_recent.json()[0].keys())
    assert h_recent.json()[0]["course"] == l_recent.json()[0]["course"]
    assert h_recent.json()[0]["project_id"] == l_recent.json()[0]["project_id"]
    assert hosted.get("/api/changes", params={"course": 3}, headers=auth).json() == []
    assert hosted.get("/api/changes", params={"since": "bad"}, headers=auth).status_code == 400

    # Status: same fields and values (normalized timestamps).
    h_status = hosted.get("/api/status", headers=auth).json()
    l_status = local.get("/api/status").json()
    assert set(h_status.keys()) == set(l_status.keys())
    assert h_status["pending_extract"] == l_status["pending_extract"]
    assert h_status["last_result"] == l_status["last_result"]
    # Only the local app can build packs and hide projects: the hosted one holds no course text.
    assert l_status["capabilities"] == {"pack": True, "hide": True}
    assert h_status["capabilities"] == {"pack": False, "hide": False}
    h_project = h_courses.json()[1]["projects"][0]
    assert h_project["work_mode"] in ("group", "individual", "unclear")
    assert isinstance(h_project["project_sources"], list)

    # Events & hackathons.
    assert hosted.get("/api/events", headers=auth).json()[0]["id"] == "e1"
    assert hosted.get("/api/hackathons", headers=auth).json()[0]["id"] == "h1"

    # DELETE /api/me calls rpc/delete_my_account with user's bearer token (never secret key).
    del_res = hosted.delete("/api/me", headers=auth)
    assert del_res.status_code == 204
    assert len(hosted_store.rpc_calls) == 1
    assert hosted_store.rpc_calls[0][0] == "delete_my_account"
    assert hosted_store.rpc_calls[0][1]["authorization"] == f"Bearer {USER_JWT}"
    assert hosted_store.rpc_calls[0][1]["apikey"] == PUBLISHABLE_KEY


@respx.mock
def test_hosted_app_maps_empty_rls_and_upstream_auth_errors() -> None:
    hosted = TestClient(
        vercel_app(
            {
                "SUPABASE_URL": SUPABASE_URL,
                "SUPABASE_PUBLISHABLE_KEY": PUBLISHABLE_KEY,
                "VERCEL": "1",
            }
        )
    )
    auth = {"Authorization": f"Bearer {USER_JWT}"}

    # When RLS hides every row, courses returns 404 and status returns empty state.
    respx.get(f"{SUPABASE_URL}/rest/v1/courses").mock(return_value=httpx.Response(200, json=[]))
    respx.get(f"{SUPABASE_URL}/rest/v1/status").mock(return_value=httpx.Response(200, json=[]))
    assert hosted.get("/api/courses", headers=auth).status_code == 404
    assert hosted.get("/api/status", headers=auth).json()["last_check"] is None

    # Rejected JWT from Supabase propagates as 401 without leaking keys.
    respx.get(f"{SUPABASE_URL}/rest/v1/courses").mock(
        return_value=httpx.Response(401, json={"message": f"bad jwt {USER_JWT}"})
    )
    res = hosted.get("/api/courses", headers=auth)
    assert res.status_code == 401
    assert USER_JWT not in res.text
    assert PUBLISHABLE_KEY not in res.text

    # Upstream 500 maps to 502 without leaking details.
    respx.post(f"{SUPABASE_URL}/rest/v1/rpc/delete_my_account").mock(
        return_value=httpx.Response(500, text=f"db error {PUBLISHABLE_KEY}")
    )
    res_del = hosted.delete("/api/me", headers=auth)
    assert res_del.status_code == 502
    assert PUBLISHABLE_KEY not in res_del.text


# ---------- review fixes ----------


@respx.mock
def test_publish_refuses_an_empty_data_dir_instead_of_emptying_the_site(tmp_path: Path) -> None:
    from cue.publish import PublishError

    data = _sample_data(tmp_path / "real")
    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)
    client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        publish(client, data, secrets=(SECRET_KEY,))
        writes = len([r for r in store.requests if r[0] in ("POST", "DELETE")])
        with pytest.raises(PublishError, match="refusing to publish"):
            publish(client, tmp_path / "typo", secrets=(SECRET_KEY,))
        assert len([r for r in store.requests if r[0] in ("POST", "DELETE")]) == writes
        assert store.tables["courses"] and store.tables["changes"]
    finally:
        client.close()


def test_source_ids_and_file_urls_lose_student_numbers(tmp_path: Path) -> None:
    data = _sample_data(tmp_path)
    ext_path = next(data.glob("courses/*/changes.json")).parent / "extraction.json"  # not Math2
    ext = json.loads(ext_path.read_text(encoding="utf-8"))
    src = ext["projects"][0]["deadlines"][0]["sources"][0]
    src["source_id"] = "file:Εργασίες/p3220045_omada3.pdf"
    src["url"] = f"{MOODLE}/pluginfile.php/1/p3220045_omada3.pdf"
    write(ext_path, ext)
    blob = json.dumps(build_publish_payload(data).projects, ensure_ascii=False)
    assert "p3220045" not in blob


def test_reply_authors_are_not_published(tmp_path: Path) -> None:
    data = _sample_data(tmp_path)
    cdir = next(data.glob("courses/*/changes.json")).parent
    reply = {
        "id": "r1",
        "detected": datetime.now(UTC).isoformat(),
        "category": "raw",
        "kind": "announcement_reply",
        "title": "Ομάδες",
        "summary": "Μαρία Παπαδοπούλου: έχουμε θέση στην ομάδα 3",
        "source": {"source_id": "post:5", "title": "Ομάδες", "url": f"{MOODLE}/mod/forum"},
        "before": None,
        "after": {"reply_id": 9, "author": "Μαρία Παπαδοπούλου", "message": "έχουμε θέση"},
    }
    doc = json.loads((cdir / "changes.json").read_text(encoding="utf-8"))
    doc["events"] = [reply, *doc["events"]]
    write(cdir / "changes.json", doc)
    blob = json.dumps(build_publish_payload(data).changes, ensure_ascii=False)
    assert "Παπαδοπούλου" not in blob
    assert "έχουμε θέση στην ομάδα 3" in blob


def test_redact_pii_removes_local_paths_and_spaced_mobiles_but_keeps_urls() -> None:
    out = redact_pii("[Errno 2] No such file: '/Users/someone/cue/backend/data/x.pdf'")
    assert "someone" not in out and "[path]" in out
    assert "5678" not in redact_pii("κινητό 69 1234 5678")
    url = "https://edu.dmst.aueb.gr/mod/resource/view.php?id=12"
    assert redact_pii(url) == url
    assert (
        redact_pii("https://example.com/variables/tmp/x") == "https://example.com/variables/tmp/x"
    )


def test_backend_env_file_inherits_root_env_even_when_absolute(tmp_path: Path) -> None:
    from cue.config import read_env_files

    (tmp_path / "backend").mkdir()
    (tmp_path / ".env").write_text("SUPABASE_URL=https://root.supabase.co\nA=root\n")
    (tmp_path / "backend" / ".env").write_text("A=backend\n")
    values = read_env_files(tmp_path / "backend" / ".env")
    assert values == {"SUPABASE_URL": "https://root.supabase.co", "A": "backend"}


def test_bad_supabase_url_does_not_stop_fetch_config(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cue.config import load_config

    for key in ("MOODLE_URL", "MOODLE_TOKEN", "SUPABASE_URL"):
        monkeypatch.delenv(key, raising=False)
    env = tmp_path / "x.env"
    env.write_text(f"MOODLE_URL={MOODLE}\nMOODLE_TOKEN=t\nSUPABASE_URL=not-a-url/rest/v1\n")
    assert load_config(env).moodle_url == MOODLE
    with pytest.raises(ConfigError):
        load_supabase_config(env)


def test_redact_pii_keeps_student_number_ranges_but_not_single_numbers() -> None:
    # Real shapes from a MATLAB midterm announcement: a range names a group, not a person.
    for text in (
        "Τμήμα 1 (ΑΜ 8260001-8260034), 11:00",
        "ΤΜΗΜΑ 1:8260001-8260034ΤΡΙΤΗ 1/12",
        "από p3220001 έως p3220500",
        "ΑΜ 8220001 – 8220250 Τρίτη",
    ):
        assert redact_pii(text) == text
    # Single numbers next to a kept range are still removed.
    out = redact_pii("ΑΜ 8260001-8260034 εκτός του 8260012 (p3220045)")
    assert out.startswith("ΑΜ 8260001-8260034 εκτός του ")
    assert "8260012" not in out and "3220045" not in out


def test_redact_pii_does_not_keep_what_only_looks_like_a_range() -> None:
    leaks = {
        "8220048-8220056": ("8220048", "8220056"),  # too narrow: may be two students
        "ΑΜ 8260034-8260001": ("8260034", "8260001"),  # descending
        "Ομάδα: 8220045 - 8220112": ("8220045", "8220112"),  # no schedule label
        "ΑΜ 8220045 to 12345678": ("8220045",),  # different length
        "ΑΜ p3220045-f3220112": ("3220045", "3220112"),  # different prefix
        "ΑΜ 8220045-8230112": ("8220045", "8230112"),  # different cohort
        "ΑΜ p3220045-p3220112_omada3.pdf": ("3220045", "3220112"),  # inside a filename
        "ΑΜ john_8220001-8220099@gmail.com": ("john_", "@gmail.com"),  # inside an email
        "ΑΜ x+8220001-8220099@aueb.gr": ("@aueb.gr",),
        "Τηλ 210 8203645 - 8203699": ("8203645",),  # a phone number
        "Team 8220045 - 8220112": ("8220045", "8220112"),  # "am" inside a word is no label
        "Exam 8220045-8220112": ("8220045", "8220112"),
        "Program: p3220045 - p3220112": ("3220045", "3220112"),
        "Email from 8220045 - 8220112": ("8220045", "8220112"),
        "/Users/fanis_8220001-8220099/x": ("fanis",),  # a local path
    }
    for text, forbidden in leaks.items():
        out = redact_pii(text)
        for part in forbidden:
            assert part not in out, f"{part!r} leaked from {text!r}: {out!r}"
    # Filenames and URLs never keep a range.
    assert "8260001" not in redact_pii("Τμήμα 1 (ΑΜ 8260001-8260034).pdf", keep_am_ranges=False)


@respx.mock
def test_failed_extraction_keeps_the_last_good_projects_and_a_clean_one_replaces_them(
    tmp_path: Path,
) -> None:
    """A run that fails (API spending limit) writes no projects: publishing it must not delete
    the hosted projects. The course still carries the errors so the UI flags it as stale."""
    cdir = _course_dir(tmp_path)
    good = _base_extraction()
    write(cdir / "extraction.json", good)
    write(cdir / "extractions" / "20261201T100000Z.json", good)
    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)
    client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        publish(client, tmp_path)
        good_ids = set(store.tables["projects"])
        assert len(good_ids) == 1

        # An older failed run in history is skipped too: the newest error-free file wins.
        write(cdir / "extractions" / "20261202T100000Z.json", {**good, "errors": ["old fail"]})
        failed = {
            **good,
            "generated": "2026-12-03T10:00:00+00:00",
            "errors": ["Anthropic API error: spending limit reached"],
            "projects": [],
            "open_questions": [],
        }
        write(cdir / "extraction.json", failed)
        report = publish(client, tmp_path)
        assert report.tables["projects"].deleted == 0
        assert set(store.tables["projects"]) == good_ids
        course = store.tables["courses"][7]
        assert course["errors"] == ["Anthropic API error: spending limit reached"]
        assert course["generated"] == good["generated"]  # the age of the projects shown

        clean = json.loads(json.dumps(good))
        clean["generated"] = "2026-12-04T10:00:00+00:00"
        clean["projects"][0]["title"] = "Τελικό Project"
        write(cdir / "extraction.json", clean)
        write(cdir / "extractions" / "20261204T100000Z.json", clean)
        report = publish(client, tmp_path)
        assert report.tables["projects"].deleted == 1
        assert len(store.tables["projects"]) == 1
        assert set(store.tables["projects"]) != good_ids
        assert [p["title"] for p in store.tables["projects"].values()] == ["Τελικό Project"]
        assert store.tables["courses"][7]["errors"] == []
    finally:
        client.close()


def test_failed_extraction_with_no_good_run_shows_its_errors_and_no_projects(
    tmp_path: Path,
) -> None:
    cdir = _course_dir(tmp_path)
    failed = {**_base_extraction(), "errors": ["Anthropic API error"], "projects": []}
    write(cdir / "extraction.json", failed)
    payload = build_publish_payload(tmp_path)
    assert payload.projects == []
    assert payload.courses[0]["errors"] == ["Anthropic API error"]


def test_handin_and_obligation_are_published_redacted_and_served_back(tmp_path: Path) -> None:
    from cue.serve import _course_from_row

    cdir = _course_dir(tmp_path)
    ext = _base_extraction()
    quote = {"source_id": "post:1", "page": 1, "quote": "Στείλτε στο prof@aueb.gr"}
    quote["verified"] = True
    ext["projects"][0]["handin"] = [{"text": "Email στο prof@aueb.gr", "sources": [quote]}]
    ext["projects"][0]["obligation"] = "required"
    ext["projects"][0]["obligation_basis"] = [{"text": "Υποχρεωτική", "sources": [quote]}]
    write(cdir / "extraction.json", ext)
    row = build_publish_payload(tmp_path).projects[0]
    assert row["obligation"] == "required"
    assert "prof@aueb.gr" not in json.dumps(row, ensure_ascii=False)
    assert row["handin"][0]["sources"][0]["quote"].startswith("Στείλτε στο ")
    served = _course_from_row({"id": 7, "projects": [row]})["projects"][0]
    assert served["obligation"] == "required"
    assert served["handin"] == row["handin"]
    assert served["obligation_basis"] == row["obligation_basis"]

    del ext["projects"][0]["obligation"]  # data from prompt version 1
    write(cdir / "extraction.json", ext)
    assert build_publish_payload(tmp_path).projects[0]["obligation"] == "unclear"


def test_local_serve_never_returns_rejected_items(tmp_path: Path) -> None:
    cdir = _course_dir(tmp_path)
    ext = {**_base_extraction(), "rejected": [{"title": "Excel", "reason": "practice"}]}
    write(cdir / "extraction.json", ext)
    res = TestClient(create_app(tmp_path, allowed_hosts=["testserver"])).get("/api/courses")
    assert res.status_code == 200
    assert "rejected" not in res.json()[0]


@respx.mock
def test_hidden_project_is_not_shown_published_or_in_changes(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cdir = _course_dir(tmp_path)
    prev = _base_extraction()
    second = json.loads(json.dumps(prev["projects"][0]))
    second["title"] = "Άσκηση 01 (εντολή date)"
    ext = {**prev, "projects": [*prev["projects"], second]}
    write(cdir / "extraction.json", ext)
    ids = [p["id"] for p in build_publish_payload(tmp_path).projects]
    assert len(ids) == 2
    old_id = next(p["id"] for p in build_publish_payload(tmp_path).projects if "date" in p["title"])
    moved = json.loads(json.dumps(ext))
    moved["projects"][1]["deadlines"][0]["due"] = "2026-12-20T23:59"
    append_changes(cdir, prev["course"], diff_extractions(ext, moved), token=MOODLE_TOKEN)

    store = FakeSupabaseStore(expected_key=SECRET_KEY)
    respx.route(url__startswith=f"{SUPABASE_URL}/rest/v1/").mock(side_effect=store.handler)
    client = SupabaseClient(SUPABASE_URL, secret_key=SECRET_KEY)
    try:
        publish(client, tmp_path)
        assert old_id in store.tables["projects"]
        assert any(c.get("project_id") == old_id for c in build_publish_payload(tmp_path).changes)

        assert main(["hide", old_id, "--data-dir", str(tmp_path)]) == 0
        assert f"hidden: {old_id}" in capsys.readouterr().out
        payload = build_publish_payload(tmp_path)
        assert [p["id"] for p in payload.projects] != ids
        assert all(c.get("project_id") != old_id for c in payload.changes)
        report = publish(client, tmp_path)
        assert report.tables["projects"].deleted == 1
        assert old_id not in store.tables["projects"]
        assert all(c.get("project_id") != old_id for c in store.tables["changes"].values())
        assert report.tables["changes"].deleted >= 1
        assert publish(client, tmp_path).changed_rows == 0  # idempotent once cleaned
        local = TestClient(create_app(tmp_path, allowed_hosts=["testserver"]))
        titles = [p["title"] for p in local.get("/api/courses").json()[0]["projects"]]
        assert titles == [prev["projects"][0]["title"]]

        assert main(["hide", old_id, "--undo", "--data-dir", str(tmp_path)]) == 0
        assert "No hidden projects." in capsys.readouterr().out
        assert len(build_publish_payload(tmp_path).projects) == 2
    finally:
        client.close()


def test_hide_ignores_empty_ids_and_warns_about_unknown_ones(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from cue.fetch import hidden_projects

    cdir = _course_dir(tmp_path)
    write(cdir / "extraction.json", _base_extraction())
    write(tmp_path / "hidden_projects.json", ["", "  "])
    assert hidden_projects(tmp_path) == set()  # a hand-edited empty id hides nothing
    assert main(["hide", "", "nope123", "--data-dir", str(tmp_path)]) == 0
    out = capsys.readouterr()
    assert "no current project or question has id 'nope123'" in out.err
    assert hidden_projects(tmp_path) == {"nope123"}
    changes_ids = [c["id"] for c in build_publish_payload(tmp_path).changes]
    assert build_publish_payload(tmp_path).projects  # nothing real was hidden
    assert changes_ids == [c["id"] for c in build_publish_payload(tmp_path).changes]


def test_possible_handins_become_open_questions_unless_hidden(tmp_path: Path) -> None:
    from cue.fetch import set_hidden

    cdir = _course_dir(tmp_path)
    ref = {"source_id": "link:x", "page": 1, "quote": "Στείλτε μου", "verified": True}
    ref["title"] = "IntroCS-001.txt"
    ext = {
        **_base_extraction(),
        "open_questions": ["Πότε είναι η εξέταση;"],
        "possible_handins": [
            {"id": "abc123def456", "text": "Email τα αποτελέσματα", "sources": [ref]}
        ],
    }
    write(cdir / "extraction.json", ext)
    local = TestClient(create_app(tmp_path, allowed_hosts=["testserver"]))
    course = local.get("/api/courses").json()[0]
    assert "possible_handins" not in course
    assert course["open_questions"] == [
        "Πότε είναι η εξέταση;",
        "Μήπως παραδίδεται και αυτό; Email τα αποτελέσματα (πηγή: IntroCS-001.txt)",
    ]
    assert build_publish_payload(tmp_path).courses[0]["open_questions"] == course["open_questions"]
    set_hidden(tmp_path, ["abc123def456"], hide=True)
    assert local.get("/api/courses").json()[0]["open_questions"] == ["Πότε είναι η εξέταση;"]
