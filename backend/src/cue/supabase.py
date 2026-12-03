"""Minimal Supabase PostgREST client built on httpx (no Supabase Python SDK).

Supports both:
- Publisher (`cue publish`): authenticates with `SUPABASE_SECRET_KEY` (service_role).
- Hosted API (`vercel_app`): forwards the caller's `Authorization: Bearer <jwt>` alongside
  `SUPABASE_PUBLISHABLE_KEY` so Postgres row-level security decides what is visible.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import urlsplit

import httpx

from cue.moodle import REDACTED

JSONDict = dict[str, Any]
QueryInput = Mapping[str, str] | Sequence[tuple[str, str]] | None


def _query_params(params: QueryInput) -> httpx.QueryParams | None:
    if params is None:
        return None
    if isinstance(params, Mapping):
        return httpx.QueryParams(params)
    return httpx.QueryParams([(k, v) for k, v in params])


class SupabaseError(Exception):
    """A Supabase REST request failed."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class SupabaseAuthError(SupabaseError):
    """Rejected credentials or session (401/403)."""


class SupabaseNetworkError(SupabaseError):
    """Network or transport failure talking to Supabase."""


def _is_jwt(value: str) -> bool:
    """Legacy Supabase keys are JWTs; new `sb_secret_`/`sb_publishable_` keys are opaque."""
    return value.startswith("eyJ") and value.count(".") == 2


def _quote_in_value(value: int | str) -> str:
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    escaped = str(value).replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


class SupabaseClient:
    """Thin PostgREST client for `{base_url}/rest/v1/...`."""

    def __init__(
        self,
        base_url: str,
        *,
        secret_key: str = "",
        publishable_key: str = "",
        timeout: float = 15.0,
        http: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._secret_key = secret_key
        self._publishable_key = publishable_key
        self._owns_http = http is None
        self._http = http or httpx.Client(
            timeout=timeout,
            headers={"Accept": "application/json"},
        )

    def close(self) -> None:
        if self._owns_http:
            self._http.close()

    def redact(self, text: str, extra: Sequence[str] = ()) -> str:
        out = text
        for secret in (self._secret_key, self._publishable_key, *extra):
            if secret:
                out = out.replace(secret, REDACTED)
        return out

    def _headers(
        self, *, bearer_token: str | None = None, extra: Mapping[str, str] | None = None
    ) -> dict[str, str]:
        headers: dict[str, str] = {}
        if bearer_token is not None:
            headers["apikey"] = self._publishable_key
            headers["Authorization"] = f"Bearer {bearer_token}"
        elif self._secret_key:
            headers["apikey"] = self._secret_key
            # New `sb_secret_*` keys are opaque API keys, not JWTs: PostgREST rejects non-JWT
            # values in Authorization: Bearer, while legacy JWT service_role keys require it.
            if _is_jwt(self._secret_key):
                headers["Authorization"] = f"Bearer {self._secret_key}"
        elif self._publishable_key:
            headers["apikey"] = self._publishable_key
        if extra:
            headers.update(extra)
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: QueryInput = None,
        json_body: Any = None,
        bearer_token: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        url = f"{self.base_url}/rest/v1/{path.lstrip('/')}"
        headers = self._headers(bearer_token=bearer_token, extra=extra_headers)
        secrets = (bearer_token,) if bearer_token else ()
        try:
            response = self._http.request(
                method,
                url,
                params=_query_params(params),
                json=json_body,
                headers=headers,
            )
        except httpx.TransportError as exc:
            host = urlsplit(self.base_url).netloc
            raise SupabaseNetworkError(
                f"Network error talking to {host}: {type(exc).__name__}"
            ) from None
        if response.status_code in (401, 403):
            detail = self._error_detail(response, secrets)
            raise SupabaseAuthError(
                f"Supabase auth failed ({response.status_code}): {detail}",
                status_code=response.status_code,
            )
        if response.status_code >= 400:
            detail = self._error_detail(response, secrets)
            raise SupabaseError(
                f"Supabase HTTP {response.status_code}: {detail}",
                status_code=response.status_code,
            )
        return response

    def _error_detail(self, response: httpx.Response, secrets: Sequence[str]) -> str:
        try:
            payload = response.json()
            if isinstance(payload, dict):
                msg = str(
                    payload.get("message") or payload.get("error") or payload.get("hint") or ""
                )
                if msg:
                    return self.redact(msg, secrets)
        except ValueError:
            pass
        return self.redact(response.text[:300].strip() or "request failed", secrets)

    def select(
        self,
        table: str,
        *,
        params: QueryInput = None,
        bearer_token: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> list[JSONDict]:
        res = self._request(
            "GET",
            table,
            params=params,
            bearer_token=bearer_token,
            extra_headers=extra_headers,
        )
        try:
            data = res.json()
        except ValueError as exc:
            raise SupabaseError(f"Invalid JSON from Supabase table {table}") from exc
        if not isinstance(data, list):
            raise SupabaseError(f"Expected list from Supabase table {table}")
        return [row for row in data if isinstance(row, dict)]

    def select_all(
        self,
        table: str,
        *,
        params: QueryInput = None,
        page_size: int = 1000,
        bearer_token: str | None = None,
    ) -> list[JSONDict]:
        """Fetch every row in `table` using PostgREST Range pagination past the 1,000-row cap."""
        out: list[JSONDict] = []
        offset = 0
        while True:
            page = self.select(
                table,
                params=params,
                bearer_token=bearer_token,
                extra_headers={
                    "Range-Unit": "items",
                    "Range": f"{offset}-{offset + page_size - 1}",
                },
            )
            out.extend(page)
            if len(page) < page_size:
                return out
            offset += page_size

    def upsert(
        self,
        table: str,
        rows: Sequence[JSONDict],
        *,
        on_conflict: str | None = None,
    ) -> None:
        if not rows:
            return
        params: dict[str, str] = {}
        if on_conflict:
            params["on_conflict"] = on_conflict
        self._request(
            "POST",
            table,
            params=params or None,
            json_body=list(rows),
            extra_headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )

    def delete_ids(self, table: str, id_column: str, ids: Sequence[int | str]) -> None:
        if not ids:
            return
        joined = ",".join(_quote_in_value(v) for v in ids)
        self._request(
            "DELETE",
            table,
            params={id_column: f"in.({joined})"},
            extra_headers={"Prefer": "return=minimal"},
        )

    def rpc(
        self,
        fn_name: str,
        *,
        payload: Mapping[str, Any] | None = None,
        bearer_token: str | None = None,
    ) -> Any:
        res = self._request(
            "POST",
            f"rpc/{fn_name}",
            json_body=dict(payload) if payload is not None else {},
            bearer_token=bearer_token,
        )
        if res.status_code == 204 or not res.content:
            return None
        try:
            return res.json()
        except ValueError:
            return None
