"""Minimal, polite Moodle web service client.

Calls go through POST so the token never appears in a URL (server logs, tracebacks).
File downloads must carry the token in the query string; every error message is redacted.
"""

from __future__ import annotations

import json
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx

JSON = Any
REDACTED = "[REDACTED]"


class MoodleError(Exception):
    """A Moodle call failed."""


class InvalidTokenError(MoodleError):
    pass


class FunctionNotAllowedError(MoodleError):
    pass


class MoodleNetworkError(MoodleError):
    pass


def flatten_params(params: Mapping[str, Any], prefix: str = "") -> dict[str, str]:
    """Encode nested params the way Moodle expects: courseids[0]=2, options[0][name]=x."""
    flat: dict[str, str] = {}
    for key, value in params.items():
        name = f"{prefix}[{key}]" if prefix else str(key)
        if isinstance(value, Mapping):
            flat.update(flatten_params(value, name))
        elif isinstance(value, Sequence) and not isinstance(value, str | bytes):
            flat.update(flatten_params({str(i): v for i, v in enumerate(value)}, name))
        elif isinstance(value, bool):
            flat[name] = "1" if value else "0"
        else:
            flat[name] = str(value)
    return flat


def strip_token(url: str) -> str:
    """Remove any token=/wstoken= query parameter from a URL."""
    parts = urlsplit(url)
    if not parts.query:
        return url
    kept = [p for p in parts.query.split("&") if p.split("=", 1)[0] not in ("token", "wstoken")]
    return urlunsplit(parts._replace(query="&".join(kept)))


class MoodleClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        delay: float = 0.5,
        retries: int = 2,
        timeout: float = 60.0,
        http: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._token = token
        self.delay = delay
        self.retries = retries
        self._http = http or httpx.Client(
            timeout=timeout, follow_redirects=True, headers={"User-Agent": "cue-fetch/0.1"}
        )
        self._last_request = 0.0
        self.request_count = 0

    def close(self) -> None:
        self._http.close()

    def redact(self, text: str) -> str:
        return text.replace(self._token, REDACTED) if self._token else text

    def _wait(self) -> None:
        elapsed = time.monotonic() - self._last_request
        if elapsed < self.delay:
            time.sleep(self.delay - elapsed)
        self._last_request = time.monotonic()

    def _send(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        """One request with polite spacing and limited retries on network/5xx errors."""
        attempt = 0
        while True:
            self._wait()
            self.request_count += 1
            try:
                response = self._http.request(method, url, **kwargs)
            except httpx.TransportError as exc:
                if attempt < self.retries:
                    attempt += 1
                    time.sleep(self.delay * 4 * attempt)
                    continue
                host = urlsplit(self.base_url).netloc
                raise MoodleNetworkError(
                    f"Network error talking to {host}: {type(exc).__name__}. "
                    "Check your connection or whether Moodle is up."
                ) from None
            if response.status_code >= 500 and attempt < self.retries:
                attempt += 1
                time.sleep(self.delay * 4 * attempt)
                continue
            return response

    def call(self, function: str, **params: Any) -> JSON:
        data = {
            "wstoken": self._token,
            "wsfunction": function,
            "moodlewsrestformat": "json",
            **flatten_params(params),
        }
        response = self._send("POST", f"{self.base_url}/webservice/rest/server.php", data=data)
        if response.status_code != 200:
            raise MoodleError(f"{function}: HTTP {response.status_code} from Moodle")
        try:
            payload = response.json()
        except ValueError:
            raise MoodleError(f"{function}: Moodle returned a non-JSON response") from None
        if isinstance(payload, dict) and "exception" in payload:
            raise self._error_for(function, payload)
        return payload

    def _error_for(self, function: str, payload: Mapping[str, Any]) -> MoodleError:
        code = str(payload.get("errorcode", ""))
        message = self.redact(str(payload.get("message", "")))
        exception = str(payload.get("exception", ""))
        if code in ("invalidtoken", "invalidtokenexpired") or "invalid token" in message.lower():
            return InvalidTokenError(
                "Invalid Moodle token. Create a new mobile token and update MOODLE_TOKEN in .env."
            )
        if code == "accessexception" or exception.endswith("webservice_access_exception"):
            return FunctionNotAllowedError(
                f"{function} is not allowed for this token's service ({message})."
            )
        return MoodleError(f"{function} failed: {code or exception}: {message}")

    def _raise_if_error_json(self, body: bytes, safe_url: str) -> None:
        try:
            payload = json.loads(body)
        except ValueError:
            return
        if not isinstance(payload, dict):
            return
        if "exception" in payload or "errorcode" in payload:
            raise self._error_for("download", payload)
        if "error" in payload:
            raise MoodleError(
                f"Moodle refused download of {safe_url}: {self.redact(str(payload['error']))}"
            )

    def download(self, fileurl: str, dest: Path) -> int:
        """Stream a file to dest (atomically). Returns bytes written."""
        sep = "&" if urlsplit(fileurl).query else "?"
        url = f"{strip_token(fileurl)}{sep}token={self._token}"
        safe_url = strip_token(fileurl)
        attempt = 0
        while True:
            self._wait()
            self.request_count += 1
            tmp = dest.with_name(dest.name + ".part")
            try:
                with self._http.stream("GET", url) as response:
                    if response.status_code >= 500 and attempt < self.retries:
                        attempt += 1
                        time.sleep(self.delay * 4 * attempt)
                        continue
                    if response.status_code != 200:
                        raise MoodleError(f"HTTP {response.status_code} downloading {safe_url}")
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    if response.headers.get("content-type", "").startswith("application/json"):
                        # Moodle reports pluginfile errors as JSON with HTTP 200.
                        body = response.read()
                        self._raise_if_error_json(body, safe_url)
                        tmp.write_bytes(body)
                    else:
                        with tmp.open("wb") as fh:
                            for chunk in response.iter_bytes():
                                fh.write(chunk)
                tmp.replace(dest)
                return dest.stat().st_size
            except httpx.TransportError as exc:
                tmp.unlink(missing_ok=True)
                if attempt < self.retries:
                    attempt += 1
                    time.sleep(self.delay * 4 * attempt)
                    continue
                raise MoodleNetworkError(
                    f"Network error downloading {safe_url}: {type(exc).__name__}"
                ) from None
            except httpx.HTTPError as exc:  # redirects loop, bad encoding, invalid URL
                tmp.unlink(missing_ok=True)
                raise MoodleNetworkError(
                    f"Download failed for {safe_url}: {type(exc).__name__}"
                ) from None
            except BaseException:
                tmp.unlink(missing_ok=True)
                raise
