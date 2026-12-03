"""Phase 4 & 5a: `cue serve` (local data/) and `vercel_app` (hosted Supabase mode).

Local `cue serve` binds to 127.0.0.1 with no login and reads files `cue fetch/extract/check` wrote.
When `SUPABASE_URL` is set (Vercel), `vercel_app` reads from Supabase with the same response
shapes, forwarding the caller's `Authorization: Bearer` token alongside `SUPABASE_PUBLISHABLE_KEY`
so Postgres row-level security decides, and answering 401 without a bearer token.
"""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from cue.changes import load_changes, parse_since
from cue.check import pending_extractions
from cue.config import load_supabase_config
from cue.extract import assign_project_ids, course_dirs, normalise, previous_extraction
from cue.fetch import clean_text, hidden_projects, read_json
from cue.supabase import SupabaseAuthError, SupabaseClient, SupabaseError

JSONDict = dict[str, Any]

COURSE_COLUMNS = (
    "id,shortname,fullname,generated,academic_year,errors,open_questions,"
    "models,prompt_version,quotes"
)
PROJECT_COLUMNS = (
    "id,course_id,position,title,kind,summary,handin,obligation,obligation_basis,"
    "instructions,deliverables,deadlines,rules,grading,conflicts"
)
CHANGE_COLUMNS = (
    "id,course_id,course_shortname,project_id,detected,category,kind,title,"
    "summary,source,before,after"
)
STATUS_COLUMNS = "last_check,last_full_fetch,last_attempt,last_result,last_error,pending_extract"
EVENT_COLUMNS = "id,title,summary,starts,ends,place,price,url,announced"
HACKATHON_COLUMNS = "id,title,summary,apply_by,starts,ends,place,team,prize,url,announced"


def _course_meta(cdir: Path) -> JSONDict:
    """Never raises: one broken course.json must not take the other courses down."""
    try:
        raw: Any = read_json(cdir / "course.json", {})
    except (ValueError, OSError):
        raw = {}
    if not isinstance(raw, dict):
        raw = {}
    prefix = cdir.name.split("-", 1)[0]
    try:
        cid = int(raw.get("id") or prefix)
    except (TypeError, ValueError):
        cid = 0
    return {
        "id": cid,
        "shortname": clean_text(str(raw.get("shortname") or "")),
        # course.json is raw Moodle, where names are HTML-escaped.
        "fullname": clean_text(str(raw.get("fullname") or cdir.name)),
    }


def _read_course(cdir: Path) -> JSONDict:
    """One course for the UI. One never extracted, or whose file is broken, still appears with an
    error: the UI must not say "nothing to hand in" about a course nobody read. One whose last run
    failed shows its newest error-free run from `extractions/`, with the failed run's errors."""
    extraction: Any = read_json(cdir / "extraction.json", None)
    if not isinstance(extraction, dict) or "projects" not in extraction:
        error = "not extracted" if extraction is None else "extraction unreadable"
        return {
            "course": _course_meta(cdir),
            "generated": "",
            "errors": [error],
            "open_questions": [],
            "projects": [],
        }
    if extraction.get("errors"):
        # A failed run (API down, spending limit) writes no projects. Show the last good run's
        # projects instead of none, keeping this run's errors so the UI flags them as stale.
        good = previous_extraction(cdir)
        if good is not None:
            extraction = {**good, "errors": extraction["errors"]}
    # The per-source debug list is large, and left-out items are never shown: same shape as hosted.
    course = {k: v for k, v in extraction.items() if k not in ("sources", "rejected")}
    if not isinstance(course.get("course"), dict) or not course["course"].get("id"):
        course["course"] = _course_meta(cdir)  # the UI keys everything on the course id
    projects = list(course.get("projects") or [])
    if any(not p.get("id") for p in projects):  # written before Phase 4: the ids it would get
        course["projects"] = assign_project_ids(projects, _course_meta(cdir)["id"], None)
    # Prompt version 1 data has no hand-in fields: same defaults as the hosted API.
    course["projects"] = [
        {"handin": [], "obligation": "unclear", "obligation_basis": [], **p}
        for p in course["projects"]
    ]
    return course


def _safe_read(cdir: Path) -> JSONDict:
    try:
        return _read_course(cdir)
    # A half-written or broken file must not take the other courses down.
    except (ValueError, OSError, KeyError, TypeError, AttributeError):
        return {
            "course": _course_meta(cdir),
            "generated": "",
            "errors": ["extraction unreadable"],
            "open_questions": [],
            "projects": [],
        }


def _project_of(event: JSONDict, projects: list[JSONDict]) -> str | None:
    """Events logged before Phase 4 have no project_id: find it by the project title they name."""
    raw = str(event.get("title") or "").strip().casefold()
    title = normalise(raw)
    for p in sorted(projects, key=lambda p: -len(str(p.get("title") or ""))):  # longest first
        praw = str(p.get("title") or "").strip().casefold()
        if not normalise(praw):
            continue
        # "Εργασία 1: deadline moved" names "Εργασία 1"; "Εργασία 12: ..." does not.
        if title == normalise(praw) or (
            raw.startswith(praw) and not raw[len(praw) : len(praw) + 1].isalnum()
        ):
            return str(p["id"])
    return None


# ---------- shared builders used by both `cue serve` and `cue publish` ----------


def _for_ui(course: JSONDict, hidden: set[str]) -> JSONDict:
    """Drop hidden projects, and turn possible hand-ins (see extract.missed_handins) into open
    questions: the student checks the source; it is never shown as a project."""
    out = {k: v for k, v in course.items() if k != "possible_handins"}
    out["projects"] = [p for p in course.get("projects") or [] if str(p.get("id")) not in hidden]
    questions = list(course.get("open_questions") or [])
    for ph in course.get("possible_handins") or []:
        if not isinstance(ph, dict) or str(ph.get("id")) in hidden:
            continue
        title = next((str(s.get("title") or "") for s in ph.get("sources") or []), "")
        where = f" (πηγή: {title})" if title else ""
        questions.append(f"Μήπως παραδίδεται και αυτό; {ph.get('text', '')}{where}")
    out["open_questions"] = questions
    return out


def build_courses(data_dir: Path) -> list[JSONDict] | None:
    """Return every active course for the UI, or None when no course has been extracted yet."""
    dirs = course_dirs(data_dir)
    if not any((d / "extraction.json").is_file() for d in dirs):
        return None
    hidden = hidden_projects(data_dir)
    return [_for_ui(_safe_read(d), hidden) for d in dirs]


def build_changes(
    data_dir: Path,
    *,
    since: datetime | None = None,
    course_ids: Sequence[int] = (),
) -> list[JSONDict]:
    """Return change log events across active courses, newest first, with course and project_id."""
    out: list[JSONDict] = []
    hidden = hidden_projects(data_dir)
    for cdir in course_dirs(data_dir, tuple(course_ids)):
        meta = _course_meta(cdir)
        projects = list(_safe_read(cdir).get("projects") or [])
        for _short, ev in load_changes(data_dir, course_ids=(meta["id"],), since=since):
            item = {**ev, "course": {"id": meta["id"], "shortname": meta["shortname"]}}
            if ev.get("category") == "project" and not ev.get("project_id"):
                pid = _project_of(ev, projects)
                if pid:
                    item["project_id"] = pid
            pid = item.get("project_id")
            if pid and str(pid) in hidden:
                continue
            out.append(item)
    out.sort(key=lambda e: str(e.get("detected") or ""), reverse=True)
    return out


def build_status(data_dir: Path) -> JSONDict:
    """Return freshness and pending extraction status for `/api/status`."""
    state: JSONDict = read_json(data_dir / "check_state.json", {})
    names = {_course_meta(d)["id"]: _course_meta(d)["shortname"] for d in course_dirs(data_dir)}
    return {
        "last_check": state.get("last_check"),
        "last_full_fetch": state.get("last_full_fetch"),
        "last_attempt": state.get("last_attempt"),
        "last_result": state.get("last_result"),
        "last_error": state.get("last_error"),
        "pending_extract": [
            {"id": cid, "shortname": names[cid]}
            for cid in pending_extractions(data_dir)
            if cid in names
        ],
    }


def build_hand_written(data_dir: Path, name: str) -> list[JSONDict] | None:
    """Read a hand-written list (`events` or `hackathons`), returning None if the file is absent."""
    path = data_dir / f"{name}.json"
    if not path.is_file():
        return None
    data: Any = read_json(path, None)
    if not isinstance(data, list):
        raise ValueError(f"{name}.json is not a list")
    return [row for row in data if isinstance(row, dict)]


# ---------- Supabase row -> API response mappers (same shapes as `cue serve`) ----------


def _course_from_row(row: JSONDict) -> JSONDict:
    raw_projects = row.get("projects")
    projects_list = (
        [p for p in raw_projects if isinstance(p, dict)] if isinstance(raw_projects, list) else []
    )
    projects_list.sort(key=lambda p: int(p.get("position") or 0))
    out: JSONDict = {
        "course": {
            "id": row["id"],
            "shortname": row.get("shortname") or "",
            "fullname": row.get("fullname") or "",
        },
        "generated": row.get("generated") or "",
        "errors": list(row.get("errors") or []),
        "open_questions": list(row.get("open_questions") or []),
        "projects": [
            {
                "id": p["id"],
                "title": p["title"],
                "kind": p["kind"],
                "summary": p.get("summary") or "",
                "handin": list(p.get("handin") or []),
                "obligation": p.get("obligation") or "unclear",
                "obligation_basis": list(p.get("obligation_basis") or []),
                "instructions": list(p.get("instructions") or []),
                "deliverables": list(p.get("deliverables") or []),
                "deadlines": list(p.get("deadlines") or []),
                "rules": list(p.get("rules") or []),
                "grading": list(p.get("grading") or []),
                "conflicts": list(p.get("conflicts") or []),
            }
            for p in projects_list
        ],
    }
    for optional in ("academic_year", "models", "prompt_version", "quotes"):
        if row.get(optional) is not None:
            out[optional] = row[optional]
    return out


def _change_from_row(row: JSONDict) -> JSONDict:
    out: JSONDict = {
        "id": row["id"],
        "detected": row["detected"],
        "category": row["category"],
        "kind": row["kind"],
        "title": row.get("title") or "",
        "summary": row.get("summary") or "",
        "source": row.get("source") or {},
        "before": row.get("before"),
        "after": row.get("after"),
        "course": {
            "id": row["course_id"],
            "shortname": row.get("course_shortname") or "",
        },
    }
    if row.get("project_id"):
        out["project_id"] = row["project_id"]
    return out


def _empty_status() -> JSONDict:
    return {
        "last_check": None,
        "last_full_fetch": None,
        "last_attempt": None,
        "last_result": None,
        "last_error": None,
        "pending_extract": [],
    }


def _require_bearer(request: Request) -> str:
    header = request.headers.get("authorization", "").strip()
    scheme, _, token = header.partition(" ")
    tok = token.strip()
    if (
        scheme.casefold() != "bearer"
        or not tok
        or any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in tok)
    ):
        raise HTTPException(401, "sign-in required")
    return tok


def _map_supabase_error(exc: SupabaseError) -> HTTPException:
    if isinstance(exc, SupabaseAuthError):
        return HTTPException(exc.status_code or 401, "sign-in required")
    return HTTPException(502, "upstream data service unavailable")


LOCAL_HOSTS = ("127.0.0.1", "localhost")


def create_app(data_dir: Path, allowed_hosts: Sequence[str] = LOCAL_HOSTS) -> FastAPI:
    app = FastAPI(title="cue", docs_url=None, redoc_url=None, openapi_url=None)
    # Binding to 127.0.0.1 does not stop DNS rebinding: a web page whose name now points here could
    # read course data. Only requests addressed to this machine by name are answered.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed_hosts))

    @app.get("/api/courses")
    def courses() -> list[JSONDict]:
        items = build_courses(data_dir)
        if items is None:
            raise HTTPException(404, "no extracted courses yet: run `cue extract`")
        return items

    @app.get("/api/changes")
    def changes(
        since: str | None = None, course: Annotated[list[int] | None, Query()] = None
    ) -> list[JSONDict]:
        try:
            when = parse_since(since) if since else None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return build_changes(data_dir, since=when, course_ids=tuple(course or ()))

    @app.get("/api/status")
    def status() -> JSONDict:
        return build_status(data_dir)

    def hand_written(name: str) -> JSONResponse:
        path = data_dir / f"{name}.json"
        if not path.is_file():
            raise HTTPException(404, f"no {name}.json")
        try:
            data: Any = read_json(path, None)
        except ValueError as exc:
            raise HTTPException(500, f"{name}.json is not valid JSON") from exc
        if not isinstance(data, list):
            raise HTTPException(500, f"{name}.json is not a list")
        return JSONResponse(data)

    @app.get("/api/events")
    def events() -> JSONResponse:
        return hand_written("events")

    @app.get("/api/hackathons")
    def hackathons() -> JSONResponse:
        return hand_written("hackathons")

    return app


def create_hosted_app(
    supabase_url: str,
    publishable_key: str,
    *,
    allowed_hosts: Sequence[str] = LOCAL_HOSTS,
    http: httpx.Client | None = None,
) -> FastAPI:
    """Hosted API backed by Supabase. Forwards the user's Bearer JWT so Postgres RLS decides."""
    app = FastAPI(title="cue", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed_hosts))
    client = SupabaseClient(supabase_url, publishable_key=publishable_key, http=http)

    @app.get("/api/courses")
    def courses(request: Request) -> list[JSONDict]:
        token = _require_bearer(request)
        try:
            rows = client.select(
                "courses",
                params={
                    "select": f"{COURSE_COLUMNS},projects({PROJECT_COLUMNS})",
                    "order": "id.asc",
                },
                bearer_token=token,
            )
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None
        if not rows:
            raise HTTPException(404, "no extracted courses yet")
        return [_course_from_row(r) for r in rows]

    @app.get("/api/changes")
    def changes(
        request: Request,
        since: str | None = None,
        course: Annotated[list[int] | None, Query()] = None,
    ) -> list[JSONDict]:
        token = _require_bearer(request)
        try:
            when = parse_since(since) if since else None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        params: list[tuple[str, str]] = [
            ("select", CHANGE_COLUMNS),
            ("order", "detected.desc"),
        ]
        if when is not None:
            params.append(("detected", f"gte.{when.isoformat()}"))
        if course:
            params.append(("course_id", f"in.({','.join(str(cid) for cid in course)})"))
        try:
            # Past PostgREST's 1000-row cap, like `cue serve`, which returns every event.
            rows = client.select_all("changes", params=params, bearer_token=token)
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None
        return [_change_from_row(r) for r in rows]

    @app.get("/api/status")
    def status(request: Request) -> JSONDict:
        token = _require_bearer(request)
        try:
            rows = client.select(
                "status",
                params={"select": STATUS_COLUMNS, "id": "eq.1"},
                bearer_token=token,
            )
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None
        if not rows:
            return _empty_status()
        row = rows[0]
        return {
            "last_check": row.get("last_check"),
            "last_full_fetch": row.get("last_full_fetch"),
            "last_attempt": row.get("last_attempt"),
            "last_result": row.get("last_result"),
            "last_error": row.get("last_error"),
            "pending_extract": list(row.get("pending_extract") or []),
        }

    @app.get("/api/events")
    def events(request: Request) -> list[JSONDict]:
        token = _require_bearer(request)
        try:
            return client.select(
                "events",
                params={"select": EVENT_COLUMNS, "order": "starts.asc"},
                bearer_token=token,
            )
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None

    @app.get("/api/hackathons")
    def hackathons(request: Request) -> list[JSONDict]:
        token = _require_bearer(request)
        try:
            return client.select(
                "hackathons",
                params={"select": HACKATHON_COLUMNS, "order": "starts.asc"},
                bearer_token=token,
            )
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None

    @app.delete("/api/me")
    def delete_me(request: Request) -> Response:
        token = _require_bearer(request)
        try:
            client.rpc("delete_my_account", bearer_token=token)
        except SupabaseError as exc:
            raise _map_supabase_error(exc) from None
        return Response(status_code=204)

    return app


def vercel_app(env: Mapping[str, str] = os.environ) -> FastAPI:
    """The app Vercel runs (backend/main.py). When `SUPABASE_URL` is set, reads from Supabase
    behind @aueb.gr auth; otherwise falls back to local `data/` as a fresh install."""
    # Anywhere but Vercel (uvicorn main:app, vercel dev) the guard stays: data/ may be real there.
    hosts: Sequence[str] = ["*"] if env.get("VERCEL") == "1" else LOCAL_HOSTS
    if env.get("SUPABASE_URL", "").strip():
        cfg = load_supabase_config(env=env, need_secret=False, need_publishable=True)
        return create_hosted_app(cfg.url, cfg.publishable_key, allowed_hosts=hosts)
    data_dir = Path(env.get("CUE_DATA_DIR") or "data")
    return create_app(data_dir, allowed_hosts=hosts)
