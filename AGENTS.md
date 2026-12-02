# cue
Gathers each AUEB course project (instructions, deliverables, deadlines, changes) from Moodle into one clear page. Full spec: docs/SPEC.md (read it when a task needs it).

## Commands
- Layout: Python in `backend/` (run uv/cue commands there), UI in `frontend/` (Phase 4), checks in root `scripts/`.
- Setup: `cd backend && uv sync`, then `cp .env.example .env` and add your own MOODLE_TOKEN
- Fetch: `uv run cue fetch` (`--all`, `--since-days N`, `--course ID`, `--delay S`) -> `backend/data/`
- Extract: `uv run cue extract` (`--dry-run`, `--course ID`, `--force`, `--workers N`) -> `extraction.json` per course. Needs ANTHROPIC_API_KEY. Stage 1 Haiku 5.5, stage 2 Opus 5.5; both cached in `cache/`.
- Check/Changes/Schedule: `uv run cue check` (`--full`, `--max-cost 0.50`, `--notify`), `uv run cue changes` (`--since 30d`, `--course ID`), `uv run cue schedule install --every 60` / `uninstall` / `status`.
- Fast check: `scripts/check-fast.sh` (ruff + format + mypy strict) | Full: `scripts/check.sh` (+ pytest + build)
- E2E (Phase 1): a live `uv run cue fetch`, run twice (second run must skip every file). Playwright arrives with the UI (Phase 4).

## Architecture decisions
- Python + uv, package `src/cue`, CLI `cue`: the later FastAPI backend reuses it.
- JSON files in `data/`, no database: one user for now. Timestamped snapshots per run feed change detection.
- Moodle REST via POST: keeps the token out of URLs. Downloads need `?token=`; every message is redacted.
- Courses chosen by `lastaccess`, not dates: DMST reuses course shells across years.
- Files keyed by token-free `fileurl` in `manifest.json`; skip when timemodified + filesize match; old versions go to `files/.history/`.
- Later: Claude API for extraction, FastAPI + React/Vite/Tailwind UI, e-class via public RSS.

## Phases
1. Fetch (done). 2. Extraction with sources (done). 3. Change detection (done). 4. Web UI + Download .md. 5. Multi-user, e-class, alerts. Details in docs/SPEC.md.

## Conventions that differ from defaults
- Never print, log or save MOODLE_TOKEN. Save JSON through `fetch.write_json` (it scrubs). Never Read `.env`.
- `data/` holds copyrighted course files: never commit, never rehost. UIs link to Moodle for originals.
- Be polite to Moodle: sequential requests, `client.delay` spacing, bulk `courseids[]` calls where possible.
- Tests never hit the network: mock Moodle with respx; Claude through a fake `LLM` (see tests/test_extract.py). The anthropic SDK uses httpx2, so respx cannot mock it. Never run `cue fetch` inside tests or CI.
- Course text is Greek: keep Greek in names; ruff's confusable-letter rules (RUF001-003) are off on purpose.

## Definition of done
- `scripts/check.sh` passes; for fetch changes, a live run plus a second run showing skips.
- UI work (Phase 4+): follow the frontend-workflow skill's verify loop.
- Report evidence (command + result), not "done". Run the `reviewer` subagent on the diff first.

## Moodle facts (edu.dmst.aueb.gr, Moodle 4.5, service moodle_mobile_app)
- REST: `{MOODLE_URL}/webservice/rest/server.php` with wstoken, wsfunction, moodlewsrestformat=json. Arrays as `courseids[0]=2`.
- Used: core_webservice_get_site_info, core_enrol_get_users_courses, core_course_get_contents, mod_assign_get_assignments, mod_{page,url,folder}_get_*_by_courses, mod_forum_get_forums_by_courses, mod_forum_get_forum_discussions, mod_forum_get_discussion_posts, core_calendar_get_action_events_by_timesort.
- Errors arrive as HTTP 200 JSON with `exception`/`errorcode` (`invalidtoken`, `accessexception`).
- Names come HTML-escaped (`&amp;`). site_info contains `userprivateaccesskey`: never save it.

## Gotchas
- None of the current courses use `assign` modules and the calendar is empty: projects live in PDFs and announcements.
- Announcements: only the 50 newest per news forum are fetched. Old-year posts and files are mixed in.

## Compaction
- When compacting, keep the list of modified files and the current failing check.
