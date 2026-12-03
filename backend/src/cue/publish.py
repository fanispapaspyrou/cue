"""Phase 5a: `cue publish`, uploading sanitized `/api/*` data to Supabase via PostgREST.

Builds rows with the exact functions `cue serve` uses (zero duplicated logic), redacts student
numbers, emails and phone numbers from quotes and summaries, and upserts idempotently so a
second run with unchanged data reports 0 changed rows. Never touches `files/`, `snapshots/`,
`cache/`, or the Moodle token.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cue.fetch import hidden_projects
from cue.moodle import REDACTED, strip_token
from cue.serve import (
    CHANGE_COLUMNS,
    COURSE_COLUMNS,
    EVENT_COLUMNS,
    HACKATHON_COLUMNS,
    PROJECT_COLUMNS,
    STATUS_COLUMNS,
    JSONDict,
    build_changes,
    build_courses,
    build_hand_written,
    build_status,
)
from cue.supabase import SupabaseClient, _quote_in_value


class PublishError(Exception):
    """Publishing was refused before anything was sent."""


# ---------- PII & secret redaction ----------

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")

# International phone numbers (+30 ..., 0030 ..., +44 ...) with 9-15 digits (same line only).
_INTL_PHONE_RE = re.compile(
    r"(?<![A-Za-z0-9])(?:\+|00)\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,6}(?![A-Za-z0-9])"
)

# Greek 10-digit mobile (69xxxxxxxx) or geographic landline (2[1-8]xxxxxxxx), same line only.
_GR_PHONE_RE = re.compile(r"(?<!\d)\(?(?:69|2[1-8])\)?(?:[ .-]?\d){8}(?!\d)")

# Explicitly labelled student registration number (ΑΜ / Α.Μ. / AM / A.M.).
_LABELLED_AM_RE = re.compile(
    r"(?<![A-Za-zΑ-Ωα-ω])(Α\.?\s*Μ\.?|A\.?\s*M\.?)(\s*[:#-]?\s*)[A-Za-zΑ-Ωα-ω]?\d{5,9}"
    r"(?![A-Za-z0-9Α-Ωα-ω])",
    re.IGNORECASE,
)

# Prefixed AUEB student number (e.g. p3220045, t8220012, f2820012, π3220045).
_PREFIXED_AM_RE = re.compile(
    r"(?<![A-Za-z0-9Α-Ωα-ω])[pPtTfFmMdDsSπΠτΤφΦ]\d{6,8}(?![A-Za-z0-9Α-Ωα-ω])"
)

# Bare 7-digit AUEB student number (e.g. 8220045), allowing trailing punctuation/separators while
# avoiding decimal numbers like 1234567.50 or .1234567.
_BARE_AM_RE = re.compile(r"(?<![A-Za-z0-9Α-Ωα-ω.])\d{7}(?![A-Za-z0-9Α-Ωα-ω]|\.\d)")

# A range of student numbers in an exam or lab schedule ("Τμήμα 1 (ΑΜ 8260001-8260034)",
# "από p3220001 έως p3220500") names a group, not a person, so it is kept, but only when all hold:
# - a whole-word label right before it (ΑΜ, Τμήμα N:, από): "Ομάδα: 8220045 - 8220112" is not kept;
# - both ends the same length and prefix, sharing the first 4 digits (one cohort), ascending, and
#   spanning at least _MIN_AM_RANGE numbers ("8220048-8220049" may be two students);
# - standing alone, not inside a filename, email, path or URL (no _ . / @ + - or Latin next to it).
# Only the student-number rules skip a kept range; emails, phones and paths run over all text.
_AM_RANGE_RE = re.compile(
    r"(?<![A-Za-zΑ-Ωα-ωά-ώ])"
    r"(?P<label>(?:Α\.?\s*Μ\.?|A\.?\s*M\.?|τμ[ηή]μα\s*\d*|απ[οό])\s*[:(]?\s*)"
    r"(?<![A-Za-z0-9_./@+-])(?P<p1>[pPtTfFmMdDsSπΠτΤφΦ]?)(?P<n1>\d{7,8})"
    r"\s*(?:[-–—]|έως|εως|ως|to|until)\s*"
    r"(?P<p2>[pPtTfFmMdDsSπΠτΤφΦ]?)(?P<n2>\d{7,8})(?![A-Za-z0-9_./@+-])",
    re.IGNORECASE,
)
_MIN_AM_RANGE = 10


def _is_am_range(match: re.Match[str]) -> bool:
    n1, n2 = match["n1"], match["n2"]
    return (
        match["p1"].lower() == match["p2"].lower()
        and len(n1) == len(n2)
        and n1[:4] == n2[:4]
        and int(n2) - int(n1) + 1 >= _MIN_AM_RANGE
    )


# Absolute local paths (error messages): they carry the developer's home folder name.
# Only where a path starts (not inside a URL such as https://host/variables).
_LOCAL_PATH_RE = re.compile(r"(?<![\w./-])(?:/Users|/home|/private|/var|/tmp)/[^\s'\"]*")

# source_id is redacted too: a file source is `file:<section>/<filename>`, and filenames can hold
# student numbers ("p3220045_omada3.pdf").
_SKIP_REDACT_KEYS = frozenset({"id", "course_id", "project_id", "url", "due", "detected"})


def _digits_only(text: str) -> str:
    return "".join(ch for ch in text if ch.isdigit())


def _replace_intl_phone(match: re.Match[str]) -> str:
    raw = match.group(0)
    digits = _digits_only(raw)
    if (raw.startswith("+") and 9 <= len(digits) <= 15) or (
        raw.startswith("00") and 11 <= len(digits) <= 16
    ):
        return REDACTED
    return raw


def _replace_gr_phone(match: re.Match[str]) -> str:
    raw = match.group(0)
    return REDACTED if len(_digits_only(raw)) == 10 else raw


def redact_pii(text: str, *, secrets: Sequence[str] = (), keep_am_ranges: bool = True) -> str:
    """Remove emails, phone numbers, AUEB student numbers, and any literal secret from text.
    Student-number ranges in a schedule are kept unless keep_am_ranges is False (for URLs)."""
    out = text
    for secret in secrets:
        if secret:
            out = out.replace(secret, REDACTED)
    out = _LOCAL_PATH_RE.sub("[path]", out)
    out = _EMAIL_RE.sub(REDACTED, out)
    out = _INTL_PHONE_RE.sub(_replace_intl_phone, out)
    out = _GR_PHONE_RE.sub(_replace_gr_phone, out)
    if not keep_am_ranges:
        return _redact_student_numbers(out)
    parts: list[str] = []
    start = 0
    for match in _AM_RANGE_RE.finditer(out):
        if _is_am_range(match):
            parts.append(_redact_student_numbers(out[start : match.start()]))
            parts.append(match.group(0))
            start = match.end()
    parts.append(_redact_student_numbers(out[start:]))
    return "".join(parts)


def _redact_student_numbers(text: str) -> str:
    out = _LABELLED_AM_RE.sub(rf"\1\2{REDACTED}", text)
    out = _PREFIXED_AM_RE.sub(REDACTED, out)
    return _BARE_AM_RE.sub(REDACTED, out)


def _sanitize_url(url: str, *, secrets: Sequence[str]) -> str:
    """Token stripped; a student number or email in the path (an uploaded file's name) is
    redacted too, even though that breaks the link: a dead link beats leaking it."""
    return redact_pii(strip_token(url), secrets=secrets, keep_am_ranges=False)


def _redact_source(source: JSONDict, *, secrets: Sequence[str]) -> JSONDict:
    out = dict(source)
    if isinstance(out.get("source_id"), str):
        out["source_id"] = redact_pii(out["source_id"], secrets=secrets, keep_am_ranges=False)
    if isinstance(out.get("quote"), str):
        out["quote"] = redact_pii(out["quote"], secrets=secrets)
    if isinstance(out.get("title"), str):
        out["title"] = redact_pii(out["title"], secrets=secrets)
    if isinstance(out.get("url"), str):
        out["url"] = _sanitize_url(out["url"], secrets=secrets)
    return out


def _redact_sourced_items(items: Any, *, secrets: Sequence[str]) -> list[JSONDict]:
    if not isinstance(items, list):
        return []
    out: list[JSONDict] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        copy = dict(item)
        if isinstance(copy.get("text"), str):
            copy["text"] = redact_pii(copy["text"], secrets=secrets)
        copy["sources"] = [
            _redact_source(s, secrets=secrets)
            for s in (copy.get("sources") or [])
            if isinstance(s, dict)
        ]
        out.append(copy)
    return out


def _redact_deadlines(deadlines: Any, *, secrets: Sequence[str]) -> list[JSONDict]:
    if not isinstance(deadlines, list):
        return []
    out: list[JSONDict] = []
    for dl in deadlines:
        if not isinstance(dl, dict):
            continue
        copy = dict(dl)
        for key in ("what", "due_text"):
            if isinstance(copy.get(key), str):
                copy[key] = redact_pii(copy[key], secrets=secrets)
        copy["sources"] = [
            _redact_source(s, secrets=secrets)
            for s in (copy.get("sources") or [])
            if isinstance(s, dict)
        ]
        out.append(copy)
    return out


def _redact_nested_value(value: Any, *, secrets: Sequence[str]) -> Any:
    if isinstance(value, str):
        return redact_pii(value, secrets=secrets)
    if isinstance(value, list):
        return [_redact_nested_value(v, secrets=secrets) for v in value]
    if isinstance(value, dict):
        return {
            k: (
                _sanitize_url(v, secrets=secrets)
                if k == "url" and isinstance(v, str)
                else v
                if k in _SKIP_REDACT_KEYS
                else _redact_nested_value(v, secrets=secrets)
            )
            for k, v in value.items()
        }
    return value


# ---------- payload builder ----------


@dataclass(frozen=True)
class PublishPayload:
    courses: list[JSONDict]
    projects: list[JSONDict]
    changes: list[JSONDict]
    status: JSONDict
    events: list[JSONDict] | None = None
    hackathons: list[JSONDict] | None = None


@dataclass
class TableDiff:
    upserted: int = 0
    deleted: int = 0

    @property
    def changed(self) -> int:
        return self.upserted + self.deleted


@dataclass
class PublishReport:
    tables: dict[str, TableDiff] = field(default_factory=dict)

    @property
    def changed_rows(self) -> int:
        return sum(t.changed for t in self.tables.values())


def _project_row(
    project: JSONDict, *, course_id: int, position: int, secrets: Sequence[str]
) -> JSONDict:
    return {
        "id": str(project["id"]),
        "course_id": course_id,
        "position": position,
        "title": redact_pii(str(project.get("title") or ""), secrets=secrets),
        "kind": str(project.get("kind") or "other"),
        "summary": redact_pii(str(project.get("summary") or ""), secrets=secrets),
        "handin": _redact_sourced_items(project.get("handin"), secrets=secrets),
        "obligation": (
            project["obligation"]
            if project.get("obligation") in ("required", "optional", "unclear")
            else "unclear"
        ),
        "obligation_basis": _redact_sourced_items(project.get("obligation_basis"), secrets=secrets),
        "instructions": _redact_sourced_items(project.get("instructions"), secrets=secrets),
        "deliverables": _redact_sourced_items(project.get("deliverables"), secrets=secrets),
        "deadlines": _redact_deadlines(project.get("deadlines"), secrets=secrets),
        "rules": _redact_sourced_items(project.get("rules"), secrets=secrets),
        "grading": _redact_sourced_items(project.get("grading"), secrets=secrets),
        "conflicts": [
            redact_pii(str(c), secrets=secrets) for c in (project.get("conflicts") or [])
        ],
    }


def _event_row(raw: JSONDict, *, secrets: Sequence[str]) -> JSONDict:
    return {
        "id": str(raw["id"]),
        "title": redact_pii(str(raw.get("title") or ""), secrets=secrets),
        "summary": redact_pii(str(raw.get("summary") or ""), secrets=secrets),
        "starts": str(raw.get("starts") or ""),
        "ends": str(raw["ends"]) if raw.get("ends") is not None else None,
        "place": redact_pii(str(raw.get("place") or ""), secrets=secrets),
        "price": redact_pii(str(raw.get("price") or ""), secrets=secrets),
        "url": _sanitize_url(str(raw.get("url") or ""), secrets=secrets),
        "announced": int(raw.get("announced") or 0),
    }


def _hackathon_row(raw: JSONDict, *, secrets: Sequence[str]) -> JSONDict:
    return {
        "id": str(raw["id"]),
        "title": redact_pii(str(raw.get("title") or ""), secrets=secrets),
        "summary": redact_pii(str(raw.get("summary") or ""), secrets=secrets),
        "apply_by": str(raw["apply_by"]) if raw.get("apply_by") is not None else None,
        "starts": str(raw.get("starts") or ""),
        "ends": str(raw["ends"]) if raw.get("ends") is not None else None,
        "place": redact_pii(str(raw.get("place") or ""), secrets=secrets),
        "team": redact_pii(str(raw.get("team") or ""), secrets=secrets),
        "prize": redact_pii(str(raw.get("prize") or ""), secrets=secrets),
        "url": _sanitize_url(str(raw.get("url") or ""), secrets=secrets),
        "announced": int(raw.get("announced") or 0),
    }


def build_publish_payload(
    data_dir: Path,
    *,
    secrets: Sequence[str] = (),
) -> PublishPayload:
    """Build sanitized, deterministic Supabase rows using `cue serve`'s exact data builders."""
    raw_courses = build_courses(data_dir) or []
    courses: list[JSONDict] = []
    projects: list[JSONDict] = []
    course_ids: set[int] = set()

    for entry in raw_courses:
        meta = entry["course"]
        cid = int(meta["id"])
        course_ids.add(cid)
        courses.append(
            {
                "id": cid,
                "shortname": str(meta.get("shortname") or ""),
                "fullname": str(meta.get("fullname") or ""),
                "generated": str(entry.get("generated") or ""),
                "academic_year": entry.get("academic_year"),
                "errors": [
                    redact_pii(str(e), secrets=secrets) for e in (entry.get("errors") or [])
                ],
                "open_questions": [
                    redact_pii(str(q), secrets=secrets) for q in (entry.get("open_questions") or [])
                ],
                "models": entry.get("models"),
                "prompt_version": entry.get("prompt_version"),
                "quotes": entry.get("quotes"),
            }
        )
        for pos, proj in enumerate(entry.get("projects") or []):
            if isinstance(proj, dict) and proj.get("id"):
                projects.append(_project_row(proj, course_id=cid, position=pos, secrets=secrets))

    courses.sort(key=lambda r: int(r["id"]))
    projects.sort(key=lambda r: (int(r["course_id"]), int(r["position"]), str(r["id"])))

    changes: list[JSONDict] = []
    for ev in build_changes(data_dir):
        ev_course = ev.get("course") or {}
        ev_cid = int(ev_course.get("id") or 0)
        if ev_cid not in course_ids:
            continue  # respects changes.course_id FK
        src = ev.get("source")
        redacted_src = _redact_source(src, secrets=secrets) if isinstance(src, dict) else {}
        summary = str(ev.get("summary") or "")
        after = ev.get("after")
        if ev.get("kind") == "announcement_reply":
            # Reply authors are often students: their names are not published.
            author = str(after.get("author") or "") if isinstance(after, dict) else ""
            if author and summary.startswith(f"{author}: "):
                summary = summary[len(author) + 2 :]
            elif author and summary == f"Reply by {author}":
                summary = "New reply"
            if isinstance(after, dict):
                after = {k: v for k, v in after.items() if k != "author"}
        changes.append(
            {
                "id": str(ev["id"]),
                "course_id": ev_cid,
                "course_shortname": str(ev_course.get("shortname") or ""),
                "project_id": str(ev["project_id"]) if ev.get("project_id") else None,
                "detected": str(ev["detected"]),
                "category": str(ev.get("category") or "raw"),
                "kind": str(ev.get("kind") or ""),
                "title": redact_pii(str(ev.get("title") or ""), secrets=secrets),
                "summary": redact_pii(summary, secrets=secrets),
                "source": redacted_src,
                "before": _redact_nested_value(ev.get("before"), secrets=secrets),
                "after": _redact_nested_value(after, secrets=secrets),
            }
        )
    changes.sort(key=lambda r: (int(r["course_id"]), str(r["id"])))

    raw_status = build_status(data_dir)
    last_error = raw_status.get("last_error")
    status_row: JSONDict = {
        "id": 1,
        "last_check": raw_status.get("last_check"),
        "last_full_fetch": raw_status.get("last_full_fetch"),
        "last_attempt": raw_status.get("last_attempt"),
        "last_result": raw_status.get("last_result"),
        "last_error": redact_pii(str(last_error), secrets=secrets) if last_error else None,
        "pending_extract": list(raw_status.get("pending_extract") or []),
    }

    raw_events = build_hand_written(data_dir, "events")
    events_rows = (
        sorted(
            (_event_row(e, secrets=secrets) for e in raw_events if e.get("id")),
            key=lambda r: str(r["id"]),
        )
        if raw_events is not None
        else None
    )

    raw_hackathons = build_hand_written(data_dir, "hackathons")
    hackathons_rows = (
        sorted(
            (_hackathon_row(h, secrets=secrets) for h in raw_hackathons if h.get("id")),
            key=lambda r: str(r["id"]),
        )
        if raw_hackathons is not None
        else None
    )

    return PublishPayload(
        courses=courses,
        projects=projects,
        changes=changes,
        status=status_row,
        events=events_rows,
        hackathons=hackathons_rows,
    )


# ---------- idempotent table sync ----------

_TS_FIELDS = frozenset({"detected", "last_check", "last_full_fetch", "last_attempt"})


def _canonical_ts(value: Any) -> Any:
    if not isinstance(value, str) or not value:
        return value
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return value
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat()


def _canonical_row(row: JSONDict, keys: Sequence[str]) -> JSONDict:
    out: JSONDict = {}
    for k in keys:
        v = row.get(k)
        out[k] = _canonical_ts(v) if k in _TS_FIELDS else v
    return out


def _row_key(row: JSONDict, pk: tuple[str, ...]) -> Any:
    return row[pk[0]] if len(pk) == 1 else tuple(row[col] for col in pk)


def _sync_table(
    client: SupabaseClient,
    table: str,
    columns: str,
    pk: str | tuple[str, ...],
    desired: Sequence[JSONDict],
    *,
    delete_missing: bool = True,
) -> TableDiff:
    pk_cols = (pk,) if isinstance(pk, str) else pk
    order = ",".join(f"{col}.asc" for col in pk_cols)
    existing_rows = client.select_all(table, params={"select": columns, "order": order})
    col_list = [c.strip() for c in columns.split(",")]
    existing_by_pk = {
        _row_key(row, pk_cols): _canonical_row(row, col_list)
        for row in existing_rows
        if all(col in row for col in pk_cols)
    }

    to_upsert: list[JSONDict] = []
    desired_pks: set[Any] = set()
    for row in desired:
        key = _row_key(row, pk_cols)
        desired_pks.add(key)
        if key not in existing_by_pk or existing_by_pk[key] != _canonical_row(row, col_list):
            to_upsert.append(row)

    to_delete = [k for k in existing_by_pk if k not in desired_pks] if delete_missing else []

    if to_upsert:
        client.upsert(table, to_upsert, on_conflict=",".join(pk_cols))
    if to_delete:
        assert len(pk_cols) == 1, "delete_missing requires a single-column primary key"
        client.delete_ids(table, pk_cols[0], to_delete)
    return TableDiff(upserted=len(to_upsert), deleted=len(to_delete))


def publish(
    client: SupabaseClient,
    data_dir: Path,
    *,
    secrets: Sequence[str] = (),
) -> PublishReport:
    """Sync local cue data to Supabase. Re-running with unchanged data reports 0 changed rows."""
    payload = build_publish_payload(data_dir, secrets=secrets)
    if not payload.courses:
        # Publishing nothing would delete every hosted course and, by cascade, its change history.
        raise PublishError(
            f"No extracted courses in {data_dir}: refusing to publish (it would empty the site)."
        )
    report = PublishReport()

    # Upsert courses before projects/changes (FK), and delete stale courses last (cascades).
    existing_courses = client.select_all(
        "courses", params={"select": COURSE_COLUMNS, "order": "id.asc"}
    )
    course_cols = [c.strip() for c in COURSE_COLUMNS.split(",")]
    existing_courses_by_id = {
        row["id"]: _canonical_row(row, course_cols) for row in existing_courses if "id" in row
    }
    courses_to_upsert = [
        row
        for row in payload.courses
        if row["id"] not in existing_courses_by_id
        or existing_courses_by_id[row["id"]] != _canonical_row(row, course_cols)
    ]
    desired_course_ids = {row["id"] for row in payload.courses}
    courses_to_delete = [cid for cid in existing_courses_by_id if cid not in desired_course_ids]

    if courses_to_upsert:
        client.upsert("courses", courses_to_upsert, on_conflict="id")

    report.tables["projects"] = _sync_table(
        client, "projects", PROJECT_COLUMNS, "id", payload.projects, delete_missing=True
    )
    report.tables["changes"] = _sync_table(
        client,
        "changes",
        CHANGE_COLUMNS,
        ("course_id", "id"),
        payload.changes,
        delete_missing=False,
    )
    # The change log is never pruned, except for projects the user hid with `cue hide`.
    hidden = sorted(hidden_projects(data_dir))
    if hidden:
        quoted = ",".join(_quote_in_value(h) for h in hidden)
        rows = client.select_all(
            "changes",
            params={"select": "id", "project_id": f"in.({quoted})", "order": "id.asc"},
        )
        if rows:
            client.delete_ids("changes", "project_id", hidden)
            report.tables["changes"].deleted += len(rows)

    if courses_to_delete:
        client.delete_ids("courses", "id", courses_to_delete)
    report.tables["courses"] = TableDiff(
        upserted=len(courses_to_upsert), deleted=len(courses_to_delete)
    )

    report.tables["status"] = _sync_table(
        client, "status", f"id,{STATUS_COLUMNS}", "id", [payload.status], delete_missing=False
    )

    if payload.events is not None:
        report.tables["events"] = _sync_table(
            client, "events", EVENT_COLUMNS, "id", payload.events, delete_missing=True
        )
    if payload.hackathons is not None:
        report.tables["hackathons"] = _sync_table(
            client, "hackathons", HACKATHON_COLUMNS, "id", payload.hackathons, delete_missing=True
        )

    return report
