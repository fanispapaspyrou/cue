"""Phase 4: `cue serve`, read-only JSON from data/ for the web UI.

Bound to 127.0.0.1 by the CLI: one user on their own Mac, so there is no login. Every response
comes from files `cue fetch/extract/check` wrote; nothing is cached, so a check that finishes
while the server runs shows up on the next request. No response carries a token or a local path.
"""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Annotated, Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from cue.changes import load_changes, parse_since
from cue.check import pending_extractions
from cue.extract import assign_project_ids, course_dirs, normalise
from cue.fetch import clean_text, read_json

JSONDict = dict[str, Any]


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
    error: the UI must not say "nothing to hand in" about a course nobody read."""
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
    # The per-source debug list is large and the UI never shows it.
    course = {k: v for k, v in extraction.items() if k != "sources"}
    if not isinstance(course.get("course"), dict) or not course["course"].get("id"):
        course["course"] = _course_meta(cdir)  # the UI keys everything on the course id
    projects = list(course.get("projects") or [])
    if any(not p.get("id") for p in projects):  # written before Phase 4: the ids it would get
        course["projects"] = assign_project_ids(projects, _course_meta(cdir)["id"], None)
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


LOCAL_HOSTS = ("127.0.0.1", "localhost")


def create_app(data_dir: Path, allowed_hosts: Sequence[str] = LOCAL_HOSTS) -> FastAPI:
    app = FastAPI(title="cue", docs_url=None, redoc_url=None, openapi_url=None)
    # Binding to 127.0.0.1 does not stop DNS rebinding: a web page whose name now points here could
    # read course data. Only requests addressed to this machine by name are answered.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed_hosts))

    @app.get("/api/courses")
    def courses() -> list[JSONDict]:
        dirs = course_dirs(data_dir)
        if not any((d / "extraction.json").is_file() for d in dirs):
            raise HTTPException(404, "no extracted courses yet: run `cue extract`")
        return [_safe_read(d) for d in dirs]

    @app.get("/api/changes")
    def changes(
        since: str | None = None, course: Annotated[list[int] | None, Query()] = None
    ) -> list[JSONDict]:
        try:
            when = parse_since(since) if since else None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        out: list[JSONDict] = []
        for cdir in course_dirs(data_dir, tuple(course or ())):
            meta = _course_meta(cdir)
            projects = list(_safe_read(cdir).get("projects") or [])
            for _short, ev in load_changes(data_dir, course_ids=(meta["id"],), since=when):
                item = {**ev, "course": {"id": meta["id"], "shortname": meta["shortname"]}}
                if ev.get("category") == "project" and not ev.get("project_id"):
                    pid = _project_of(ev, projects)
                    if pid:
                        item["project_id"] = pid
                out.append(item)
        out.sort(key=lambda e: str(e.get("detected") or ""), reverse=True)
        return out

    @app.get("/api/status")
    def status() -> JSONDict:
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


def vercel_app(env: Mapping[str, str] = os.environ) -> FastAPI:
    """The app Vercel runs (backend/main.py). data/ never reaches Vercel (git-ignored and in
    .vercelignore), so every route answers as for a fresh install until Phase 5 gives it storage.
    The host check guards a server on 127.0.0.1 against DNS rebinding; behind Vercel's public
    domains it has nothing to protect, and the Host Vercel forwards is not ours to list."""
    data_dir = Path(env.get("CUE_DATA_DIR") or "data")
    # Anywhere but Vercel (uvicorn main:app, vercel dev) the guard stays: data/ may be real there.
    hosts: Sequence[str] = ["*"] if env.get("VERCEL") == "1" else LOCAL_HOSTS
    return create_app(data_dir, allowed_hosts=hosts)
