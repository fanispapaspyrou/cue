# cue — spec

## Goal
Gather everything about each AUEB course project into one clear page: what it is, whether it
is group or individual and required, its deadlines in the teacher's own words (updated
automatically), a log of what changed, links to every source on Moodle, and a one-click
**Copy for AI** pack of the original course text a student can paste into their own chatbot.
cue collects and classifies; it does not retell the brief (see "Collect → Classify → Copy for AI").

## Users
- Now (Phase 1–4): one student (the developer) on localhost, own Moodle token. A collaborator
  runs the same code with their own token and their own `data/`.
- Later: AUEB students signing up with @aueb.gr. The UI is minimal, calm and scannable, built
  for people with ADHD and anyone overwhelmed by scattered information.

## Core flow (end state)
fetch course data → extract project facts → detect changes → show one page per project
→ "Copy for AI" for any AI chatbot.

## Phase 1 scope (done 2026-12-02): fetch only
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

## Phase 2 scope (done 2026-12-03): extraction with sources
Goal: `uv run cue extract` turns the fetched data into a list of this year's projects per course,
where every deadline, deliverable and rule points to the exact place it came from.

What the fetched data looks like (2026-12-02): 102 PDFs (~1,850 pages, ~2.5M characters of
text, mostly lecture slides), 4 PPTX, 2 DOCX, 1 HTML; 74 announcements (InfIntro alone has 50,
from 2024-10 on); short section summaries and module descriptions. Two PDFs are scans with no
text. Project briefs are a handful of files (e.g. "Εργασία Εξαμήνου 2026.pdf",
"ΣΧΕΤΙΚΑ ΜΕ ΤΙΣ ΕΡΓΑΣΙΕΣ/*") plus announcements.

In scope:
1. **Sources.** Per course, from the latest snapshot + manifest: every file with readable text
   (PDF, PPTX, DOCX, HTML, plain text), every announcement (subject + body), and the course
   page text (section summaries, module descriptions, page modules). Each source gets a stable id
   (`file:<path>`, `post:<id>`, `course:<section>`). Other types (xls, code) are listed as skipped.
2. **Text.** PDF per page, PPTX per slide, DOCX/HTML/announcements as one unit. Cached in
   `cache/text/<sha256 of file>.json`, so unchanged files are never parsed twice. A file with no text
   (a scan) is reported, not guessed at.
3. **Year.** The current academic year runs 1 Sept to 31 Aug (now 2026-2027). Announcements are
   judged by date. Files are judged by Claude from their content and name (with evidence),
   falling back to Moodle's `timemodified`. Claude's label is parsed loosely ("2026-27",
   "2026/2027"); a lone year Y is current if Y = start+1, past if earlier, else unknown. Past-year sources are kept in the output but marked
   `past_year` and never used for this year's deadlines.
4. **Stage 1, screen (per source).** Claude reads the whole text of one source and returns notes:
   is it about a project, assignment, exam or grading; which year; and each fact (project,
   deliverable, deadline, submission rule, team rule, grading weight) with the page and a short
   verbatim quote. Cached by text hash + prompt version + model, so a re-run only pays for new or
   changed sources.
5. **Stage 2, assemble (per course).** Claude gets the relevant notes of this year plus the
   course name (not today's date: that would rebuild the list daily; the UI decides what is
   upcoming or past from `due`) and returns the projects: title, type, summary, instructions,
   deliverables, deadlines (ISO date/time when known, the original wording always, and whether it
   is confirmed, tentative or changed by a later announcement), team and submission rules, grading
   weight, and sources. When sources disagree, the newest one wins and the conflict is listed.
   Cached by a hash of its inputs, prompt version and model.
6. **Verification (no trust in the model).** Every quote must appear (letters and digits only,
   no accents, case-folded) in the cited source, with parts around "..." in order. A quote under
   12 such characters proves nothing and fails. If it is on another page than cited, `page` is
   corrected and `cited_page` keeps Claude's number. Facts that fail are kept but marked
   `unverified` and shown as such. Output is validated against a pydantic schema.
7. **Output.** `data/courses/<id>-<short>/extraction.json` (projects + per-source notes + skipped
   sources + `errors`; a failed run still rewrites it with no projects, so it never looks current) and a CLI summary: per course, projects with deadlines and their sources, unverified
   counts, API calls, tokens and estimated cost. Each run is appended to `data/extract_log.json`.
8. **Flags.** `--course ID` (repeat), `--force` (ignore caches), `--dry-run` (list sources and the
   estimated tokens/cost, no API calls).
9. **Safety.** Text and notes come from `data/` and stay there (git-ignored). The Anthropic key is
   read from the environment, `.env` or an `ant auth login` profile and never printed or saved.

Models (decided 2026-12-02): stage 1 `claude-haiku-5-5` (cheap, reads every source),
stage 2 `claude-opus-5-5` until 2026-12-04, then `claude-haiku-5-5` (see "Stage 2 on Haiku" below). First full run (2026-12-03): 146 calls, 1.32M input + 107K output tokens, $1.29;
a second run made 0 calls. Later runs only pay for new or changed sources.
Key: `ANTHROPIC_API_KEY` in `.env` (or the environment).

Out of scope for Phase 2: OCR for scans, change detection between runs (Phase 3), UI, `.md` export.

Pipeline: `sources -> text (cache) -> screen (cache) -> assemble (cache) -> verify -> extraction.json`.

## The deliverable rule (decided 2026-12-03, prompt version 2)
The list is only work students HAND IN. Version 1 listed every "graded work" item and showed
practice sheets (Math I "Excel Άσκηση 2", a 2020 MATLAB sheet), exams and grading lines as projects.
A piece of work is a project only when all four hold, each backed by a verified quote:
1. **Hand-in proof.** Some source of any kind (brief PDF, slides, course page, linked page or
   announcement; an announcement is not required) says it is handed in, submitted, sent,
   uploaded or presented for credit. Exercise wording ("λύστε", "δημιουργήστε") is not proof.
2. **Something to do now.** Instructions or deliverables exist. "Homework will count later" with
   nothing posted is `not_yet`.
3. **This year.** The hand-in proof itself comes from a current source. An old sheet re-linked
   from a current lesson is `old`; a reused brief counts when a current source says to hand it in.
4. **Not an assessment.** Exams, midterms (πρόοδος), quizzes and lab tests never count, even as a bonus.

How it is enforced:
- Stage 1 splits facts into `task` (what to do) and `handin` (proof it is handed in), plus
  `obligation` and `assessment`. A linked page is dated by its own text and server date; the
  lesson that links to it is context, never year evidence.
- Stage 2 gets the full text of every relevant source up to 30K characters (longer ones:
  the pages with facts or hand-in words), and also any source stage 1 called irrelevant whose
  text has hand-in words (παραδοτέο, υποβολή, προθεσμία, εργασία εξαμήνου, ...). It returns each
  project with `handin`, `obligation` (required / optional / unclear) and `obligation_basis`, and
  everything it considered and left out in `rejected` (`no_handin`, `not_yet`, `assessment`,
  `old`, `practice`, `other`).
- A code gate after quote verification moves a project to `rejected` (`by: "gate"`) when it has
  no verified hand-in quote, nothing to do, or no current source behind the hand-in quote, and
  turns `required`/`optional` into `unclear` when no verified quote backs it.
- `cue eval` scores the extraction against hand-made labels in `data/eval_labels.json`
  (keep / drop / obligation per course; no API calls). Labels 2026-12-03: keep ManIntro group
  project (required), MarkIntro group project (optional), InfIntro semester project (required);
  drop Math I Excel/MATLAB sheets, πρόοδος and "εργασίες στο σπίτι", the InfIntro Ηλεκτρονική
  Υποστήριξη / Unix part, and every exam.
- Models: Haiku 5.5 screens. Stage 2 was Opus 5.5 until prompt version 3 (below) moved it to
  Haiku 5.5. Stage 1 moves to Sonnet only if `cue eval` shows Haiku missing a real project.

## Stage 2 on Haiku (decided 2026-12-04, prompt version 3)
Opus cost about $0.45 per course rebuild (~$20/month for five courses, far more for a
department). Tested on the five courses with cached stage 1 notes (scripts outside the repo):
- Haiku 5.5, effort high, version 2 prompt: same projects, titles and deadlines as Opus in four of
  five courses, ~$0.015 per course, but small rules dropped (no-email rule, filename pattern,
  forbidden topics, citation rule).
- Effort xhigh: most rules back, ~$0.027 per course, but up to 52K output tokens.
- "Keep every requirement as its own item": every rule back, but items split into ~40 per
  project, 2 unverified quotes, two courses cut off at 64K tokens. Rejected.
- Chosen: effort high plus a gentler rule ("keep the specific rules a student could lose marks
  over ... one item per rule ... about as long as the brief's own list"): ManIntro and MarkIntro
  match or beat Opus, ~$0.016 per course, 13K-36K output tokens. Still misses some small rules
  (InfIntro's filename pattern in one run) and 0-2 quotes per run fail verification (flagged).
- Also: `max_tokens` is 64K; the
  cost estimate assumes 30K output tokens; server-side refusal fallback stays for Opus/Sonnet
  only (Haiku has none).
- **Missed hand-ins** (`extract.missed_handins`, free): a verified stage 1 `handin` fact in a
  current, relevant source that no kept project cites (verified or not), whose words do not
  name a kept project, and that no rejection settles (`old`, `assessment`, `not_yet`,
  `practice`) is saved as `possible_handins`: one per source, `id` hashed from the source id
  alone so a hide survives a new stage 1 run. `cue extract` prints the id. The InfIntro Unix
  exercise label stays `drop` (it was a real hand-in, but a past one): if it shows as a
  question, hide its id.
  `cue serve` and `cue publish` turn each into an open question ("Μήπως παραδίδεται και αυτό;
  ..."), never a project; `cue hide <id>` drops one. No database change: it rides in
  `open_questions`.
- Rebuilds stay incremental: the stage 2 prompt holds only relevant sources and sources with
  hand-in words, and its answer is cached by the exact prompt, so a change to an irrelevant
  source costs one cheap stage 1 call and no stage 2 call.

**Linked pages (fetch).** Teachers sometimes put tasks on a page the course links to (InfIntro's
"Περιεχόμενα οπτικού υλικού" on prometheus.dmst.aueb.gr). `cue fetch` follows links found in
section summaries, module descriptions, page modules, URL modules and announcements: only
`*.aueb.gr` hosts other than Moodle, never a home page, text/HTML/PDF up to 5 MB, at most 60 per
course, one level deep, with the client delay. No token is ever sent. Copies go to
`links/` with `links.json` (keyed by URL; conditional GET with ETag/Last-Modified, and HTML compared
by its text so dynamic markup does not count as a change). Only pages the newest fetch still saw
become `link:<url>` sources. Redirects are followed by hand (up to 5) and every hop must pass the
same host check; a bad URL or header on one link is counted as failed, never fails the course.

**Side effects.** Change detection skips a diff when `prompt_version` differs (a rule change is not a
course change, so v1 -> v2 does not report dropped exams as "project removed"), and also when the
stage 2 model (`models.assemble`) differs: a new model rewords every deliverable and rule, and the
first Haiku run on version 2 logged 22 false "added/removed" events that way. Trade-off: a real
project change in the very run that switches rules or model is logged only as its raw
announcement or file event. The `--max-cost`
estimate for stage 2 is sized from the real prompt (cached notes plus unscreened sources with
hand-in words, stage 2 model price, ~30K output tokens since version 3) instead of a flat $0.15.

Result 2026-12-03: `cue eval` went from 0/12 to 11/12 (live run, $2.34). Every false positive is
gone and the three real projects are kept with the right obligation. The one failure, InfIntro
"Άσκηση 01" ("Στειλτε μου τα αποτελέσματα στο seed@dmst.aueb.gr" in a 2020 video index re-linked
from a 2026 lesson), led to rule 3's "the hand-in proof itself is current" and to dating linked
pages by their own text. That fix is unit-tested but not yet confirmed live: the Anthropic account
reached its spending limit (access returns 2027-01-01).

## Collect → Classify → Copy for AI (decided 2026-12-04, prompt version 4)
Why: Haiku's retellings (summary, instructions, deliverables, rules, grading) could not be trusted
in the details, so students opened Moodle anyway. New split: **cue collects** every course file,
linked page, Moodle page, URL module and announcement; **Haiku only classifies and indexes** (is it
a project, title, group or individual, required or optional, the deadlines in the teacher's own
words, one verified proof quote, which sources belong to it); **the student's own chatbot reasons**
over a pack of the original text that "Copy for AI" builds.

- **Stage 2 schema (v4).** `title, kind, work_mode (group | individual | either | unclear),
  work_mode_basis, obligation, obligation_basis, handin, task_proof, deadlines, project_sources`.
  Gone from the model's output: `summary, instructions, deliverables, rules, grading, conflicts`
  and the course's `open_questions` (possible hand-ins still ride in `open_questions` as before).
  `kind` stays because `match_projects` compares it across runs, so ids survive v3 → v4.
- **Rule 2 now reads `task_proof`**: one short verified quote that concrete work exists now (it
  used to need verified instructions or deliverables). `handin` and `obligation_basis` stay apart:
  in ManIntro and InfIntro they come from different files. Quotes are 5–25 words around the fact,
  so a table cell like «Υποχρεωτική» (shorter than `MIN_QUOTE`) is not lost. `work_mode` without a
  verified basis becomes `unclear`.
- **Deadlines**: `due_text` is the teacher's exact wording (`due_text_verified` when found word for
  word in a cited source); `due` is set only for a full calendar date and is used only for
  sorting, the calendar and "3 days". The UI shows `due_text`. An undated deadline whose wording
  really changes (numbers, or word overlap under the rewording threshold) is a `deadline_moved`.
- **`project_sources`** are checked after the model answers: NFC ids, unknown ids dropped, `brief`
  wins on duplicates, every verified cited source is added (`brief` when its stage 1 doc type is
  a project brief or assignment), lectures, syllabi and exam info are demoted to `supporting` (a
  syllabus is kept as `brief` only when nothing else is), and each gets title, URL, kind and date.
- **Version split.** `SCREEN_PROMPT_VERSION = 3` keys stage 1's cache (unchanged, so no stage 1
  note was redone) and `PROMPT_VERSION = 4` is stage 2's, written to `extraction.json` (the spec
  draft said 2 → 3, but version 3 was already taken by the Haiku rule above). Change detection
  skips the v3 → v4 diff like every version change.
- **`STAGE2_OUTPUT_TOKENS = 15_000`**, not the 4K first planned: measured ~12K per course on real
  data, thinking included. `cue check --max-cost` estimates from it.
- **Older data.** `cue serve` gives v1–v3 projects `work_mode` from `kind`, `task_proof: []`, and
  `project_sources` from the sources their quotes cite; hosted rows get the same. No new Supabase
  column: `PROJECT_COLUMNS` is unchanged, the hosted API serves the derived fields.
- Result 2026-12-04 (worktree copy of the data, Haiku 5.5): 14 calls, ~$0.07; `cue eval` 12/12.

**Copy for AI pack** (`backend/src/cue/pack.py`, `GET /api/projects/{id}/pack`, local only).
Read-only (a GET never writes a cache file) and never imported by `publish.py`. Because Moodle
links require a student login and no external chatbot can open them, the pack puts as much real
course text as fits directly into the copy (soft budget 150K characters, ~50K Greek tokens).
Order: starter prompt (explicitly noting that Moodle links require login so the AI relies on the
pasted text); project snapshot (course, title, group or individual, required or optional, deadlines
verbatim); project briefs in full with `[page N]` markers; supporting project sources in full up to
50K characters (only huge files above 50K are excerpted around fact and hand-in pages ±1);
unreadable files beside the project (`scanned`, `.java`...) listed with their link; this year's
announcements in full, newest activity (including replies) first, with attached files up to 25K
characters (plus a note when Moodle returned its 50-post limit); course page, Moodle pages,
assignments, and non-past fetched university linked pages (up to 30K each) in full; other non-past
course files while within budget (non-lecture and relevant files first, then lecture slides — up to
30K each in full, or fact/hand-in excerpts when larger); and anything not pasted (external URLs,
binary/scanned/past-year/omitted files) clearly flagged as login-gated Moodle links the student can
upload if needed. Tokens and local paths are stripped; `redact_pii` is **not** run (it would remove
the teacher's submission email). Measured: ManIntro 152K characters (15 files full), MarkIntro 116K
(14 files full), InfIntro 161K (14 sources full + 12 announcements).

**"Not a project"** (`POST`/`DELETE /api/projects/{id}/hide`, `GET /api/hidden`, local only): the
same `hidden_projects.json` as `cue hide`. Ids must match `^[A-Za-z0-9_-]{1,64}$`. Mutations need
`X-Cue-Request: 1`, refuse `Sec-Fetch-Site: cross-site`, and accept only an `http` Origin on
`127.0.0.1` or `localhost`; no CORS is added. `write_json` now writes a unique temp file and
`os.replace`s it, and `set_hidden` holds a lock, so two quick clicks never lose one.
`GET /api/status` says what the backend can do: `capabilities: {pack, hide}`, both true locally
and both false hosted. The Vite dev proxy forwards method, body and the `origin`, `referer`,
`sec-fetch-site`, `x-cue-request`, `authorization` and `content-type` headers (30 s timeout); its
file fallback leaves out skipped courses and hidden projects like `cue serve`.

**Source fixes found on the way** (all in `sources.py`): folder file links (`/mod_folder/content/-/`
→ `/0/`, and the manifest's own `url` first); linked pages kept when `links.json` has no `run`
(the newest `last_seen` stands in); files no longer in the newest snapshot dropped, except
attachments of announcements that only paged out of Moodle's 50-post window; an announcement's
year taken from its newest activity (created, edited, or a reply); short Moodle pages kept; source
ids NFC-normalised (InfIntro mixes NFD file names with NFC ids).

**UI.** Each project shows the course, title, group or individual, required or optional, every
deadline in the teacher's words (quoted «…» when verified), and one proof quote with its Moodle
link; **Copy for AI** is the main action (with **Download .md** next to it, for a clipboard that
refuses or a pack too long to paste), and a quiet "Not a project" button hides it at once with
Undo in the note. Projects lists what you hid ("Hidden by you") with "Show again". Hosted cue
(no course text) copies the facts and the source links instead of the pack. The AI retelling,
the breakdown drawer, "How to hand in", "Sources disagree" and the hedging hint are gone. The
copy is Safari-safe (`ClipboardItem` with a promise, started inside the click), falling back to
`writeText`.

## Phase 3 scope (done 2026-12-03): change detection and automatic updates
Goal: cue notices by itself when something changes on Moodle, updates only what changed, and
says in one plain list what is new: "new announcement", "brief replaced", "deadline moved".

Checked live (2026-12-03): the token may call `core_course_get_updates_since`. One request per
course returns what changed since a time: new forum discussions (with ids), changed files
(`contentfiles`) and edited activities (`configuration`). It does not report section summaries.

In scope:
1. **Raw changes (no Claude).** After each course in every fetch (`cue fetch` and `cue check`),
   compare its newest snapshot with the last snapshot already compared (the per-course baseline in
   `changes_state.json`) plus the file manifest. A run that stops halfway therefore loses nothing. Events: file added / replaced (old copy in `files/.history/`) /
   removed; announcement new / edited / new reply / removed; activity added / removed / renamed /
   hidden; section or activity description changed; assignment new / due date changed; new
   calendar event. Each event uses the Phase 2 source ids (`file:…`, `post:…`) and Moodle URLs.
2. **Project changes (from Phase 2 output).** Compare the previous and new `extraction.json`:
   project added / removed; deadline added, moved (old and new date), status changed (e.g.
   tentative to confirmed); deliverable or rule added / removed. Only structured fields count,
   so Claude rewording a sentence is not a change. To keep identities stable, stage 2 gets the
   previous project titles and reuses them for the same work. Every finished extraction is kept
   in `extractions/<timestamp>.json`; `extraction.json` stays the latest.
3. **Change log.** `courses/<id>-<short>/changes.json`: append-only, newest first, each event with
   a stable id (so re-running never duplicates), detected time, kind, title, source, before/after.
   The id includes what it was compared against, so a change that happens again later (hidden,
   shown, hidden again) is logged again. Rewording never changes a number: an item whose numbers
   differ, or that shares under 80% of its words, is a real change. `cue extract` logs project
   changes too, so the next check never compares past them.
4. **`cue check`** (the cheap poll): per course, ask `core_course_get_updates_since` since the
   last successful fetch. Nothing changed: stop (about 5 requests in total). Something changed:
   fetch those courses, extract them, compute changes, print a short summary. Once a day it does
   a full fetch anyway, because section summaries are not covered. If the function is ever
   refused, fall back to a full `cue fetch` (about 18 requests when nothing changed). A file that
   fails to download is reported (exit "partial") but does not fail its course: the course is
   still extracted, the daily full fetch still counts, and that fetch retries the file.
5. **Cost guard.** Before extracting, `cue check` estimates each course's Claude cost (the
   dry-run logic) and extracts the cheapest first while the total stays under `--max-cost`
   (default $0.50). The rest are postponed (`pending_extract` in `check_state.json`) and
   extracted by the next check, even if Moodle has nothing new by then. `cue fetch` queues its
   courses the same way (free when nothing changed: everything is cached).
6. **`cue changes`** prints the log in plain language (`--since 7d`, `--course ID`).
7. **Running by itself (macOS).** `cue schedule install --every 60` writes a launchd agent that
   runs `cue check` every 60 minutes while the Mac is on; `cue schedule uninstall` removes it.
   Logs go to `data/logs/`. `--notify` shows a macOS notification when something changed.
   No new external service. On a server (Phase 5) the same `cue check` runs from cron.

Out of scope for Phase 3: showing changes in a UI (Phase 4), email or push alerts and e-class
(Phase 5), a "seen" state per student (Phase 4/5).

Pipeline: `check -> (changed?) fetch -> raw changes -> extract -> project changes -> changes.json`.

How we'll verify:
- Unit tests (no network): pairs of made-up snapshots produce each raw change kind; pairs of
  extractions produce "deadline moved" and "project added", and ignore pure rewording; running
  the diff twice adds no duplicate events; `cue check` with a mocked "no updates" answer makes no
  fetch and no Claude call; the cost guard stops an expensive extraction.
- Live: the acceptance test below.

## Acceptance test (Phase 3)
1. `uv run cue check` with nothing new on Moodle: exit 0, "no changes", about 5 Moodle requests,
   no download, 0 Claude calls.
2. Replay on a copy of `data/`: remove the newest announcement from the previous snapshot and move
   one deadline in the previous extraction; `cue check --full --data-dir <copy>` reports exactly
   "new announcement" and "deadline moved" with the right sources, and a second run adds nothing.
3. `uv run cue changes --since 30d` prints the events in plain language.
4. `cue schedule install --every 60` creates the launchd agent (`launchctl list` shows it), the
   first scheduled run writes a log in `data/logs/`, and `cue schedule uninstall` removes it.
5. `scripts/check.sh` passes.

## Phase 4 scope (built 2026-12-03): the web app runs on real backend data
Goal: on your own Mac, `cue serve` plus the UI show every project, deadline and change from
Moodle, kept up to date by the hourly `cue check`, with nothing made up and nothing hosted
publicly. One user (you); the site is local only. Multi-user and hosting stay in Phase 5.

Already done by the frontend (2026-12-03): home with projects, events and hackathons; one page
per project with sources and quotes; the calendar; "New" marks; the installable app;
Download .md (`frontend/src/markdown.ts`). Until now Vite reads `backend/data` itself.

In scope:
1. **`cue serve`** (FastAPI + uvicorn, new dependencies: ask first). Read-only JSON from
   `backend/data`, bound to 127.0.0.1 only, no login (single user, local):
   - `GET /api/courses`: each course's `extraction.json` without the debug `sources` list; a
     fetched course that was never extracted appears with `errors: ["not extracted"]` (the same
     rule as `vite.config.ts` today).
   - `GET /api/changes?since=30d&course=ID`: all courses' `changes.json` events, newest first,
     each with `course` (id, shortname) and, for project events, `project_id`.
   - `GET /api/status`: last check, last full fetch, courses waiting to extract, last errors, so
     the UI can say "updated 12 minutes ago" or "last check failed".
   - `GET /api/events`, `GET /api/hackathons`: the same files the UI reads today; 404 when absent.
   Vite proxies `/api` to `cue serve` in dev; its built-in reader stays only as a fallback.
2. **Stable project ids.** Each project in `extraction.json` gets `id`: a short hash of the course
   id and the project's first title. When stage 2 renames a project that the diff matches as the
   same work, the old id is kept (looked up in the previous extraction). Change events for a
   project carry `project_id`. The UI keys teams, "seen" and "New" on it instead of its own
   course+title id.
3. **Change log in the UI.** On a project page: "What changed" (deadline moved, rule added, ...)
   with the source link. On home: changes from the last 7 days, project changes first; raw Moodle
   events (new file, activity renamed) in a per-course list. "New" uses the event id.
4. **Freshness.** The UI shows when the data was last checked (`/api/status`) and says so when
   the last check failed or is more than 2 hours old.
5. **Running it daily.** `cue schedule install --every 60` (done in Phase 3) keeps data fresh; one
   documented command starts `cue serve` and the UI. Optional: a launchd agent for `cue serve`.
6. **Housekeeping from Phase 3.** Extract MathI (new files); run the Phase 3
   acceptance steps not yet done live (schedule install, replay on a copy of `data/`).

Out of scope for Phase 4: hosting real course data anywhere public (the Vercel deploy below has none), real sign-in and shared teams (Phase 5);
a source for events and hackathons (decide separately: who curates them, from where);
web push when the app is closed; e-class.

Decisions (2026-12-03):
- `fastapi` and `uvicorn` added to the backend (the only new dependencies; no new external service).
- Events and hackathons stay hand-written files (`data/events.json`, `data/hackathons.json`) for now.
- Math2 (course 60) is dropped: 5 courses remain (MathI, ManIntro, MarkIntro, InfIntro, Acc).
  `cue skip ID` keeps a course out of fetch, extract, check and `cue serve` (`data/skipped_courses.json`;
  `--undo` brings it back; naming it with `--course` still works). Its folder stays on disk.
- Vercel (2026-12-03): the repo deploys as one Vercel project with two services (`vercel.json`):
  `frontend` (Vite, static) on `/`, `backend` (FastAPI, `backend/main.py` -> `cue.serve.vercel_app`)
  on `/api/*`. No course data reaches Vercel (`data/` is git-ignored and in `.vercelignore`), so the
  hosted API answers as a fresh install (`/api/courses` 404, empty change log) and the hosted UI shows
  no projects. It needs no environment variables; MOODLE_TOKEN and ANTHROPIC_API_KEY must never be
  set there. The daily setup stays local (`scripts/dev.sh`). Real data on Vercel waits for Phase 5
  (sign-in, storage, a scheduled fetch), and must never mean uploading `data/`.

What was built:
- `cue serve [--port 8765]`: the four endpoints above on 127.0.0.1, reading files on every request.
  `/api/status` also carries `last_attempt` and `last_result` (`ok`/`partial`/`failed`), which
  `cue check` now writes, so a failed check shows even though `last_check` does not move.
- Project ids: 12 hex characters of sha256(course id | normalised first title). A project matches
  the previous run by normalised title, else (renamed) by same kind plus title-word overlap and
  half the cited-source overlap >= 0.5; matched projects keep the old id, new work never takes one.
  `cue serve` gives older `extraction.json` files the same ids on the fly, and older project events
  their `project_id` by title.
- UI: "What changed" on a project page (seen once opened), "Changed this week" under the projects on
  home (up to 3, project changes first) with a link to a new `/changes` page (project changes, then
  Moodle's own per course; seen once listed). The footer says "Moodle checked N minutes ago"; a
  warning appears when the last check failed or is older than 2 hours.
- `scripts/dev.sh` starts `cue serve` and the UI together.

How we'll verify:
- pytest with FastAPI's TestClient on a made-up data folder: each endpoint's shape, 404s, a
  course without extraction, `since`/`course` filters, no token or local paths in any response.
- Unit tests: project ids stay the same across a reworded or renamed re-extraction and change
  when the work is new.
- Playwright (frontend e2e) against `cue serve` with the made-up data folder: home shows the
  projects and this week's changes, a project page shows "What changed", the status line shows
  the last check. Screenshots on desktop and phone.
- Live: `cue serve` + `npm run dev` on real data; check that every visible deadline links to
  its Moodle source and that a change from `cue changes` appears in the UI.

## Acceptance test (Phase 4)
1. `uv run cue serve` starts on 127.0.0.1; `curl localhost:<port>/api/courses` lists every
   fetched course; `/api/changes?since=30d` matches `cue changes --since 30d`.
2. `npm run dev` shows the same projects as before, now through `cue serve`, plus a "What changed"
   list; Download .md still works.
3. Re-extracting a course with `--force` keeps every project's `id` (no lost teams, no false "New").
4. Stopping `cue check` for 3 hours makes the UI say the data is old.
5. `scripts/check.sh` and `npm run e2e` pass.

## Phase 5a scope (planned 2026-12-03): hosted data behind @aueb.gr sign-in
Goal: the Vercel site shows the same projects, deadlines and changes as `cue serve`, to anyone
signed in with an @aueb.gr email, while fetching and extraction keep running on the developer's
Mac. Nothing about how data is fetched changes.

In scope:
1. **Supabase** (new external service; CLI `supabase`, official MCP server for inspection). One
   project. Schema as SQL migrations in `supabase/migrations/` (committed): `courses`,
   `projects`, `changes`, `status`, `events`, `hackathons`. Row-level security on every table:
   `select` only for signed-in users whose email ends in `@aueb.gr`; no client writes. The project
   does not grant new tables to the Data API automatically, so each migration grants explicitly:
   `select` to `authenticated`, writes to `service_role`, nothing to `anon`.
2. **`cue publish`** (backend CLI). Uploads to Supabase what `/api/*` returns today, built by the
   same functions `cue serve` uses: each course's extraction without `sources`, the change log,
   the status. Upserts, so a re-run changes nothing. Before upload, quotes and summaries go
   through a redaction pass for student numbers, email addresses and phone numbers. Never
   uploads files, extracted text, snapshots, caches or the Moodle token. Uses `SUPABASE_URL` and
   the Supabase secret key `SUPABASE_SECRET_KEY` from the local `.env`; never printed, logged or saved.
   `cue check --publish` publishes after a successful check, so the hourly schedule keeps the
   hosted site fresh.
3. **Hosted API.** On Vercel, `vercel_app` reads from Supabase instead of `data/`, with the same
   response shapes, so the UI needs no second code path. Every `/api/*` call must carry the
   user's Supabase session (`Authorization: Bearer`); the backend forwards it to Supabase, so
   row-level security decides, and answers 401 without it. Vercel holds no secret key.
   `cue serve` on the Mac is unchanged and needs no login.
4. **Sign-in.** `login.tsx` sends a Supabase magic link (`@supabase/supabase-js`, new frontend
   dependency) and accepts only @aueb.gr addresses; a Supabase "before user created" hook
   rejects other domains server-side too. The landing page stays public; course data needs a
   session. Signing out clears it. "Delete account" calls `DELETE /api/me`, which invokes a
   `SECURITY DEFINER` Postgres RPC (`public.delete_my_account()`) with the caller's own Bearer
   token so Vercel deletes the signed-in Supabase user without holding `SUPABASE_SECRET_KEY`.
5. **Vercel env vars**: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (backend), and the same two as
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (frontend build). Never `MOODLE_TOKEN`,
   `ANTHROPIC_API_KEY` or the Supabase secret key.

Implementation notes (Phase 5a):
- `cue publish` also syncs `events.json` and `hackathons.json` when present in `data/`, reads
  existing remote rows before writing so unchanged rows are skipped (reporting 0 changed rows),
  and `cue schedule install --publish` passes `--publish` to `cue check`.
- A failed extraction (e.g. the Anthropic API refusing calls) still writes `extraction.json` with
  `errors` and no projects. `cue serve` and `cue publish` then show the projects of the newest
  error-free `extractions/<stamp>.json` with the failed run's `errors` (and the good run's
  `generated`), so the hosted projects are not deleted and the UI lists the course as incomplete.
  With no error-free run, the course shows its errors and no projects. If a new year's first run
  fails, last year's projects stay up (flagged incomplete) until a clean run. Decided 2026-12-03.
- When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are unset (local `cue serve`),
  the frontend stays in no-login local mode; when set, signed-out visitors see only the landing
  page on `/` and deep links redirect to `/login`.
- Email domain matching (`is_aueb_email` in SQL and `auebEmail` in the frontend) requires
  strictly `@aueb.gr` (not subdomains like `@dmst.aueb.gr`).

Out of scope for 5a (Phase 5b): shared teams (`/api/groups`), per-student course selection,
e-class RSS, alerts and web push, an official DMST data source.

Decisions (2026-12-03):
- Supabase for sign-in and storage: one service gives magic links, Postgres and row-level security.
- Any @aueb.gr email may sign in now, before the DMST and DPO answers listed under "Later phases".
  The developer accepts that data fetched with their personal token is shown to other students.
  Mitigations: only summaries, deadlines and short quotes with Moodle links are published (links
  open only for enrolled students), the redaction pass above, and no course files ever.
- Reading course data now needs sign-in (the Phase 4 UI let anyone read): a public site must not
  show course content to the whole internet.

How we'll verify:
- pytest: `cue publish` sends the right rows (Supabase mocked with respx, no network), sends
  nothing from `files/`, `snapshots/` or `cache/`, never the Moodle token or secret key, and the
  redaction pass removes student numbers, emails and phones. A second publish sends identical rows.
- pytest: the hosted API answers 401 without a session, forwards the bearer token, and returns
  the same shapes as `cue serve` for the same data.
- SQL: an RLS test (`supabase test db`, pgTAP) shows a non-@aueb.gr user and an anonymous user
  read nothing.
- vitest + Playwright: login rejects a non-aueb address, shows "check your email", signed-out
  visitors see the landing page and no course data, signed-in visitors see projects (Supabase
  faked in `frontend/e2e/fixtures.ts`). Screenshots on desktop and phone.
- Live: `cue publish` against the real Supabase project, then sign in on the Vercel preview with
  an @aueb.gr address and see the same projects as `cue serve`.

What was built (2026-12-03, by Antigravity, reviewed and fixed here):
- `supabase/migrations/20261203000000_phase5a.sql`: the six tables, explicit grants, RLS through
  `public.is_aueb_member()` (reads `auth.users`: the account must exist, have a confirmed email
  and be @aueb.gr; the JWT's email claim alone is not trusted), the sign-up hook function, and
  `delete_my_account()` (security definer, deletes only the caller). pgTAP tests in
  `supabase/tests/rls.sql`.
- `supabase/migrations/20261204000000_project_handin.sql` (2026-12-04): `projects.handin`,
  `obligation` (`required | optional | unclear`, default `unclear`) and `obligation_basis`, so the
  hosted API serves prompt version 2's fields. Apply it (`supabase db push`) before the next
  `cue publish`: publishing to a database without these columns fails. Local `cue serve` fills the
  same defaults for version 1 data, so both APIs return the same project shape.
- `cue hide <project id>` (2026-12-04; `--undo`, no id lists them): `data/hidden_projects.json`.
  A hidden project is never served by `cue serve` or published, its change events are dropped,
  and `cue publish` deletes its already published projects and changes rows. For a past or wrong
  item the model keeps listing (first use: InfIntro's past Unix `date` exercise). The id is the one
  in the app's `/projects/<id>` URL. `cue eval` still scores the raw extraction.
  `cue check --notify` sends no alert about a hidden project. Limit: if a later run leaves the
  project out and a still later one lists it under a new title, it gets a new id and shows again.
- `cue publish` / `cue check --publish` (`backend/src/cue/publish.py`, `supabase.py`). It refuses
  to publish when no course is extracted (that would delete every hosted course and, by cascade,
  the change history). Redaction also covers `source_id`, file URLs (a student number in a file
  name breaks that link on purpose), local paths in error text, and the names of announcement
  reply authors, which are dropped.
- Hosted API in `serve.py` (`create_hosted_app`), sign-in in `frontend/src/session.ts` and `login.tsx`.
- **Semester Radar + AI Brief Pack UI redesign (2026-12-04; its project page is superseded by
  prompt version 4, see "Collect → Classify → Copy for AI"):** repositioned the frontend around the
  facts the pipeline gets reliably right rather than presenting AI checklists as a replacement for
  professor PDFs.
  - Per-student course filter stored on-device (`cue.hiddenCourses`, all courses on by default) so
    students can hide courses they are not taking across Home, Projects, Changes and Calendar.
  - Zero-project courses (e.g. Math I, Accounting) are now shown explicitly under "No project to
    hand in" so coverage is transparent instead of vanishing silently.
  - Home hides the 14-day `Fortnight` strip when there are no dated items in that window, renders
    calm 2-line project rows (with single-column reading flow when Opportunities is empty), and
    surfaces only high-signal changes (deadline changes and real Moodle file/announcement updates;
    removed `(exam)` artifacts and noisy AI rule/deliverable rewordings are filtered out).
  - Project pages lead with `Required` / `Optional` pills (expandable to `obligation_basis` quotes),
    one-click **Copy for AI** (ready to paste into any AI chatbot, with AI guide header, submission
    rules and official Moodle brief links; the secondary `Download .md` button was removed to keep
    one clear action), a **How to hand in** block and deduplicated **Official Moodle briefs** links
    in the sidebar. Detailed extracted checklists (`Deliverables`, `Instructions`, `Rules`,
    `Grading`) are tucked inside a single collapsible breakdown drawer, noisy course `open_questions`
    are dropped from project pages, and browser-only "Find a team" (`Together`) is deferred on
    project pages until shared teams ship in Phase 5b.

One-time setup on the Supabase project (dashboard; not in a migration):
1. Apply the migration (SQL editor, or `supabase db push` once the CLI is linked).
2. Authentication → Hooks → "Before user created": Postgres function
   `public.hook_before_user_created`. Without it, the domain is checked only by the app and RLS.
3. Authentication → Providers → Email: "Confirm email" on. Sign-in is by magic link only.
4. URL configuration: Site URL = the Vercel URL; redirect URLs include `http://localhost:5173/**`
   and the Vercel preview pattern.

## Acceptance test (Phase 5a)
1. `uv run cue publish` exits 0; a second run reports 0 changed rows.
2. Signed out, `curl https://<vercel-url>/api/courses` returns 401; the site shows only the landing page.
3. Signing in with a non-@aueb.gr email is refused; with an @aueb.gr email the magic link signs in
   and the projects match `cue serve`.
4. `cue check --publish` after a Moodle change makes that change appear on the hosted site.
5. `scripts/check.sh` and `npm run e2e` pass.

## Data layout (`backend/data/`, git-ignored, never committed or rehosted)
```
data/
  fetch_log.json                       # list of runs: started, finished, counts, errors
  check_state.json                     # last check, last full fetch, courses waiting to extract
  logs/check.log                       # scheduled `cue check` output
  site_info.json                       # token-free subset (userid, sitename, release)
  courses/<id>-<shortname>/
    course.json                        # enrolment record for this course
    manifest.json                      # files: path -> {fileurl, timemodified, filesize, module}
    snapshots/<UTC timestamp>/         # raw JSON of this run (small; kept for change detection)
      contents.json assignments.json forums.json discussions.json
      pages.json urls.json folders.json calendar.json
    files/<section>/<filename>         # current version of every file
    files/.history/<timestamp>/...     # previous versions of changed files
    links/<hash>-<name>.<ext>          # copies of linked university pages (see the deliverable rule)
    links.json                         # linked pages by URL: label, where found, ETag, dates
    extraction.json                    # Phase 2 output: projects, rejected, sources, verified quotes
    extractions/<UTC timestamp>.json   # every finished extraction (Phase 3 history)
    changes.json                       # Phase 3 change log, newest first
    changes_state.json                 # what the change log last compared against
    cache/text|notes|projects/         # Phase 2 caches (parsed text, stage 1, stage 2)
```
`fileurl` values are stored without the token. The token is appended only at download time.

## Architecture decisions
- Python 3.13+, uv, one package `cue` with a CLI entry point: fits the later FastAPI backend.
- Repo layout (2026-12-03): `backend/` (Python package, data/, .env), `frontend/` (UI, built by a
  second developer), `docs/`, and root `scripts/check.sh` that runs every part's checks (CI too).
  The frontend's data contract (extraction.json shape) lives in `frontend/README.md`.
- httpx (sync) for HTTP: timeouts and a clean testable client (respx for mocks).
- JSON files, no database: enough for one user. Snapshots give history for Phase 3.
- Moodle REST via POST to keep the token out of URLs in server logs and tracebacks.
- Frontend later: TypeScript + React + Vite + Tailwind. Backend: FastAPI.
- LLM: Claude API (Anthropic SDK), structured outputs (`messages.parse` with pydantic models).
  Tests never call the API: the extractor takes a client interface that tests replace with a fake.
- Link to Moodle for original files in any UI. Never rehost course files publicly.

## Later phases
2. **Extraction**: see "Phase 2 scope" above.
3. **Change detection**: see "Phase 3 scope" above.
4. **Web UI**: see "Phase 4 scope" above.
   Frontend built 2026-12-03 (see `frontend/README.md`), with the scope widened to three parts:
   university projects, important events in Athens, and hackathons. Each announces new items and
   lets students find a team or people to go with. A calendar shows all three together. Reading needs no
   login; joining a team does. Still missing: FastAPI, showing the change log (the backend writes `changes.json` since Phase 3),
   a source for events and hackathons, shared teams (Phase 5b), and push
   notifications when cue is closed.
5. **Multi-user**: 5a (hosted data and @aueb.gr sign-in) is planned above. 5b: course selection, shared per-course fetching (fetched once,
   not per student), e-class via public announcement RSS
   (`/modules/announcements/rss.php?c=COURSECODE`), alerts.
   Login direction (discussed 2026-12-03): students never handle Moodle tokens (the token is
   not shown anywhere in eduportal; getting one needs a password request). The @aueb.gr email
   proves AUEB, not the department, so students pick their department and courses; that is
   acceptable because cue shows only short summaries with links that open only for enrolled
   students. The real open question is the data source: one student's token fetching for
   everyone is the main risk. Before opening cue to other students: ask DMST for an official
   web service account and ask AUEB's DPO (dpo@aueb.gr) about the personal data in
   announcements (names, student numbers). Never collect eduportal passwords.

## External services
- DMST Moodle (edu.dmst.aueb.gr, Moodle 4.5) web services, mobile token. No CLI or MCP needed:
  the fetch command is the tool.
- Anthropic API (Claude; `anthropic` SDK), GitHub (gh CLI). Phase 4 adds no external service.
- Vercel hosting (vercel.json services; Vercel CLI `vercel` via `npx vercel`, not installed). Hosts
  the UI and an API with no data until Phase 5.
- Supabase (Phase 5a): sign-in and Postgres. CLI `supabase` (migrations, local stack, `supabase
  test db`) and the official Supabase MCP server for inspecting the project. Neither installed yet.

## Risks
- Token is a full mobile-app token for a personal account: leaking it exposes the account.
  Mitigation: `.env` only, POST requests, a redaction helper, tests that assert no token in saved output.
- Course materials are copyrighted: `data/` is git-ignored and never rehosted.
- Moodle can rate-limit or go down: sequential requests, a delay, and clear failures. A failed
  course doesn't abort the others.
- Filenames can repeat across sections or contain unsafe characters: path is
  `section/filename`, sanitized, and a module-id suffix is added on collision.

## Milestones
1. Phase 1 fetch (done). 2. Extraction (done 2026-12-03). 3. Change detection (done 2026-12-03). 4. Web app on real backend data (built and merged 2026-12-03, deployed on Vercel without data; live acceptance steps 3-5 still open). 5a. Hosted data + @aueb.gr sign-in (built 2026-12-03; Supabase set up and sign-in tested live on the PR preview 2026-12-03; acceptance step 4, `cue check --publish`, still open). 5b. Teams, course selection, e-class, alerts.

## Acceptance test (Phase 1)
1. With a valid `.env`, run `uv run cue fetch`.
2. Exit code 0. The summary lists the active courses, downloaded file count, and assignments with due dates.
3. `data/courses/<id>-<shortname>/` contains `snapshots/<ts>/contents.json`, `manifest.json`, and files
   with their real names, which open correctly (PDF/PPTX/DOCX).
4. Run again: every file is reported as skipped, and a new snapshot folder exists.
5. `grep -r "$MOODLE_TOKEN" data/` finds nothing. Output never showed the token.
6. With `MOODLE_TOKEN=bad`, the command exits non-zero with "Invalid Moodle token".

## Acceptance test (Phase 2)
1. `uv run cue extract --dry-run` lists every source per course with estimated tokens and cost, and
   makes no API call.
2. `uv run cue extract` exits 0 and prints, per course, this year's projects with deadlines and
   their sources (file + page, or announcement + date).
3. Known briefs are found: InfIntro "Εργασία Εξαμήνου 2026" and ManIntro's
   "ΣΧΕΤΙΚΑ ΜΕ ΤΙΣ ΕΡΓΑΣΙΕΣ" project, with deadlines that match the PDFs when opened by hand.
4. Past-year material (e.g. the MarkIntro 2024 exam announcement) is marked past year and is not
   shown as a current deadline.
5. Run again: zero API calls, same output.
6. Every quote in `extraction.json` is either verified or marked `unverified`.


Phase 2 result (2026-12-03): all 6 acceptance checks pass. Found: InfIntro semester project (teams by
21.10.2026 23:59; report "the day before the exam period", no date yet), ManIntro group project
(PowerPoint on eduportal by the evening of the exam day), MarkIntro optional group project, MathI
MATLAB midterm slots 1-4 Dec, Acc written exam only. 103 quotes checked, 2 unverified (too short).
