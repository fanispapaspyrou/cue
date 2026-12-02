# cue — spec

## Goal
Gather everything about each AUEB course project into one clear page: instructions,
deliverables, deadlines that update automatically, a log of what changed, and a one-click
`.md` export a student can hand to any AI to be guided through the project.

## Users
- Now (Phase 1–4): one student (the developer) on localhost, own Moodle token. A collaborator
  runs the same code with their own token and their own `data/`.
- Later: AUEB students signing up with @aueb.gr. The UI is minimal, calm and scannable, built
  for people with ADHD and anyone overwhelmed by scattered information.

## Core flow (end state)
fetch course data → extract project facts → detect changes → show one page per project
→ "Download .md" for an AI assistant.

## Phase 1 scope (this milestone): fetch only
In scope:
- `uv run cue fetch` reads `.env` (MOODLE_URL, MOODLE_TOKEN), calls site info, lists courses.
- Course filter: courses the user accessed in the last 180 days (`--since-days N`), or `--all`,
  or `--course ID` (repeatable). Moodle start/end dates are NOT used: DMST reuses course shells
  across years, so they are meaningless (e.g. an active course shows end date 2014).
- Per course, saves raw JSON: course contents, assignments, forums + announcement discussions
  and posts, pages, URLs (link only, never followed), folders, calendar action events.
- Downloads every file under its real filename (`files/<section>/<filename>`).
- Idempotent: skips a file when Moodle's `timemodified` and `filesize` match the manifest.
  A changed file overwrites the current copy; the previous version is kept in `files/.history/`.
- Polite: one request at a time, ~0.5 s delay, timeouts, limited retry on network errors only.
- Clear errors: invalid token, function not allowed (`accessexception`/`webservice_access_exception`),
  network errors, unexpected response. The token never appears in output, logs, or saved JSON.
- Prints a summary: courses, files downloaded/skipped, assignments with due dates.

Out of scope for Phase 1: text extraction, LLM calls, change detection, UI, auth, e-class.

Phase 1 status (2026-12-02): done. First real run: 5 courses, 108 files (123 MB), 126 requests.
Re-run: 18 requests, 0 downloads. What the real data showed:
- None of the 5 courses uses Moodle `assign` modules, and the calendar is empty. Project briefs
  live in resource files (e.g. a section named "ΣΧΕΤΙΚΑ ΜΕ ΤΙΣ ΕΡΓΑΣΙΕΣ") and in announcements.
  Phase 2 must find projects and deadlines in files and announcement text, not just `assign` due dates.
- Announcements: the 50 most recent per news forum (one page). Older posts are from past years.
- Moodle names are HTML-escaped (`&amp;`) and must be unescaped.
- Reused course shells mean announcements and files from past years are mixed in. Phase 2 must
  judge which year a document belongs to.

## Data layout (`data/`, git-ignored, never committed or rehosted)
```
data/
  fetch_log.json                       # list of runs: started, finished, counts, errors
  site_info.json                       # token-free subset (userid, sitename, release)
  courses/<id>-<shortname>/
    course.json                        # enrolment record for this course
    manifest.json                      # files: path -> {fileurl, timemodified, filesize, module}
    snapshots/<UTC timestamp>/         # raw JSON of this run (small; kept for change detection)
      contents.json assignments.json forums.json discussions.json
      pages.json urls.json folders.json calendar.json
    files/<section>/<filename>         # current version of every file
    files/.history/<timestamp>/...     # previous versions of changed files
```
`fileurl` values are stored without the token. The token is appended only at download time.

## Architecture decisions
- Python 3.13+, uv, one package `cue` with a CLI entry point: fits the later FastAPI backend.
- httpx (sync) for HTTP: timeouts and a clean testable client (respx for mocks).
- JSON files, no database: enough for one user. Snapshots give history for Phase 3.
- Moodle REST via POST to keep the token out of URLs in server logs and tracebacks.
- Frontend later: TypeScript + React + Vite + Tailwind. Backend: FastAPI.
- LLM: Claude API (Anthropic SDK), structured output via tool use.
- Link to Moodle for original files in any UI. Never rehost course files publicly.

## Later phases (planned, not built)
2. **Extraction**: PDF/PPTX/DOCX/HTML → text with page/slide numbers. Claude extracts per project:
   title, course, instructions, deliverables, deadlines, team rules. Every deadline cites its source
   (file + page/slide, assignment, or forum post). Output is validated JSON, cached by file hash.
3. **Change detection**: diff consecutive snapshots + file manifest → `changes.json` per course
   (new or changed files, moved due dates, new announcements).
4. **Web UI**: FastAPI + React. Project list, then one page per project (instructions, deadlines
   with sources, change log, Download .md). Playwright e2e is added here.
5. **Multi-user**: @aueb.gr magic link, course selection, shared per-course fetching (fetched once,
   not per student), e-class via public announcement RSS
   (`/modules/announcements/rss.php?c=COURSECODE`), alerts.

## External services
- DMST Moodle (edu.dmst.aueb.gr, Moodle 4.5) web services, mobile token. No CLI or MCP needed:
  the fetch command is the tool.
- Later: Anthropic API, GitHub (gh CLI).

## Risks
- Token is a full mobile-app token for a personal account: leaking it exposes the account.
  Mitigation: `.env` only, POST requests, a redaction helper, tests that assert no token in saved output.
- Course materials are copyrighted: `data/` is git-ignored and never rehosted.
- Moodle can rate-limit or go down: sequential requests, a delay, and clear failures. A failed
  course doesn't abort the others.
- Filenames can repeat across sections or contain unsafe characters: path is
  `section/filename`, sanitized, and a module-id suffix is added on collision.

## Milestones
1. Phase 1 fetch (this session). 2. Extraction. 3. Change detection. 4. Web UI. 5. Multi-user + e-class.

## Acceptance test (Phase 1)
1. With a valid `.env`, run `uv run cue fetch`.
2. Exit code 0. The summary lists the active courses, downloaded file count, and assignments with due dates.
3. `data/courses/<id>-<shortname>/` contains `snapshots/<ts>/contents.json`, `manifest.json`, and files
   with their real names, which open correctly (PDF/PPTX/DOCX).
4. Run again: every file is reported as skipped, and a new snapshot folder exists.
5. `grep -r "$MOODLE_TOKEN" data/` finds nothing. Output never showed the token.
6. With `MOODLE_TOKEN=bad`, the command exits non-zero with "Invalid Moodle token".
