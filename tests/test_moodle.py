from __future__ import annotations

from pathlib import Path

import httpx
import pytest
import respx

from cue.config import ConfigError, load_config, parse_env_file
from cue.moodle import (
    FunctionNotAllowedError,
    InvalidTokenError,
    MoodleClient,
    MoodleError,
    MoodleNetworkError,
    flatten_params,
    strip_token,
)

BASE = "https://moodle.test"
TOKEN = "secret-token-123"
REST = f"{BASE}/webservice/rest/server.php"


def client() -> MoodleClient:
    return MoodleClient(BASE, TOKEN, delay=0, retries=1)


def test_flatten_params_uses_moodle_array_syntax() -> None:
    assert flatten_params({"courseids": [2, 48], "opt": {"a": True}, "x": 1}) == {
        "courseids[0]": "2",
        "courseids[1]": "48",
        "opt[a]": "1",
        "x": "1",
    }


def test_strip_token_removes_only_token_params() -> None:
    assert strip_token("https://m/f.pdf?forcedownload=1&token=abc") == (
        "https://m/f.pdf?forcedownload=1"
    )
    assert strip_token("https://m/f.pdf?token=abc") == "https://m/f.pdf"
    assert strip_token("https://m/f.pdf") == "https://m/f.pdf"


@respx.mock
def test_call_posts_token_in_body_not_url() -> None:
    route = respx.post(REST).mock(return_value=httpx.Response(200, json={"userid": 7}))
    assert client().call("core_webservice_get_site_info") == {"userid": 7}
    request = route.calls.last.request
    assert TOKEN not in str(request.url)
    assert f"wstoken={TOKEN}" in request.content.decode()


@respx.mock
def test_invalid_token_error() -> None:
    respx.post(REST).mock(
        return_value=httpx.Response(
            200,
            json={
                "exception": "moodle_exception",
                "errorcode": "invalidtoken",
                "message": "Invalid token - token not found",
            },
        )
    )
    with pytest.raises(InvalidTokenError, match="Invalid Moodle token"):
        client().call("core_webservice_get_site_info")


@respx.mock
def test_function_not_allowed_error() -> None:
    respx.post(REST).mock(
        return_value=httpx.Response(
            200,
            json={
                "exception": "webservice_access_exception",
                "errorcode": "accessexception",
                "message": "Access control exception",
            },
        )
    )
    with pytest.raises(FunctionNotAllowedError, match="mod_x_y is not allowed"):
        client().call("mod_x_y")


@respx.mock
def test_error_message_never_contains_token() -> None:
    respx.post(REST).mock(
        return_value=httpx.Response(
            200,
            json={"exception": "x", "errorcode": "weird", "message": f"bad {TOKEN}"},
        )
    )
    with pytest.raises(MoodleError) as info:
        client().call("f")
    assert TOKEN not in str(info.value)


@respx.mock
def test_network_error_retries_then_fails_cleanly() -> None:
    route = respx.post(REST).mock(side_effect=httpx.ConnectError("boom"))
    with pytest.raises(MoodleNetworkError, match=r"Network error talking to moodle\.test"):
        client().call("f")
    assert route.call_count == 2  # first try + 1 retry


@respx.mock
def test_server_error_is_retried() -> None:
    route = respx.post(REST).mock(
        side_effect=[httpx.Response(503), httpx.Response(200, json={"ok": 1})]
    )
    assert client().call("f") == {"ok": 1}
    assert route.call_count == 2


@respx.mock
def test_download_appends_token_and_writes_atomically(tmp_path: Path) -> None:
    route = respx.get("https://moodle.test/pluginfile.php/1/a.pdf").mock(
        return_value=httpx.Response(200, content=b"%PDF-1", headers={"content-type": "x"})
    )
    dest = tmp_path / "sub" / "a.pdf"
    assert client().download("https://moodle.test/pluginfile.php/1/a.pdf", dest) == 6
    assert dest.read_bytes() == b"%PDF-1"
    assert route.calls.last.request.url.params["token"] == TOKEN
    assert not list(tmp_path.rglob("*.part"))


@respx.mock
def test_download_json_error_is_raised_not_saved(tmp_path: Path) -> None:
    respx.get("https://moodle.test/f.pdf").mock(
        return_value=httpx.Response(200, json={"error": "file not found", "errorcode": "x"})
    )
    dest = tmp_path / "f.pdf"
    with pytest.raises(MoodleError):
        client().download("https://moodle.test/f.pdf?forcedownload=1", dest)
    assert not dest.exists()


def test_env_file_parsing_and_missing_values(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("MOODLE_URL", raising=False)
    monkeypatch.delenv("MOODLE_TOKEN", raising=False)
    env = tmp_path / ".env"
    env.write_text('# c\nMOODLE_URL="https://m.test/"\nexport MOODLE_TOKEN=abc\n')
    assert parse_env_file(env) == {"MOODLE_URL": "https://m.test/", "MOODLE_TOKEN": "abc"}
    config = load_config(env)
    assert config.moodle_url == "https://m.test"
    assert "abc" not in repr(config)
    with pytest.raises(ConfigError, match="MOODLE_URL, MOODLE_TOKEN"):
        load_config(tmp_path / "missing.env")
