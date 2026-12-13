# cue redesign: Muse as the data source

Decided 2026-12-10. cue becomes a small open-source page for DMST students of one year: course
announcements, projects and deadlines, summarised, with links back to Moodle. A Muse agent pulls
and analyses Moodle; cue only validates, stores and shows the result.

## Decisions

- **Data source: Muse.** Muse reads Moodle on a schedule and sends a validated feed to cue.
  cue no longer fetches, extracts or calls an LLM.
- **Delivery: HTTPS POST, not GitHub.** Muse's GitHub connector asks for approval on every write,
  so it cannot publish unattended. Muse POSTs to `/api/feed` with a secret header stored in its
  secure credential storage.
- **Storage: Vercel Blob (private), one `feed.json`.** No database. Data is not kept in git, so a
  mistake is removed by overwriting it.
- **Moodle only.** No emails for now (most likely place for personal data; every email would
  need manual review).
- **Content rules.** Summaries and links only, never full announcement text or files. No teacher
  names, no student names or numbers, no emails, no phone numbers, no grades or submission status.
  Attachment names are sanitised.
- **Inferred deadlines** (read from a PDF or text, not supplied by Moodle) are published with an
  "unconfirmed, check the source" label and the exact quote, page and source id. No inferred
  date without a quote.
- **Automatic except the Moodle token.** When Moodle revokes the token, the page keeps the last
  good feed and shows a stale warning until a new token is given to Muse.
- **Removed:** `backend/` (fetch, Haiku extraction, eval, check, schedule, publish), Supabase
  (database, sign-in, account deletion), the Anthropic API, opportunities (events, hackathons),
  teams and the calendar. Old code stays in git history.
- **Public, open-source repo** with no data and no secrets in it. The only secret is the feed
  secret, kept in Vercel env vars and in Muse.

## Architecture

```
Muse (scheduled, Moodle only)
  → POST /api/feed   header X-Cue-Feed-Secret
  → Vercel function: secret → JSON Schema → personal-data rules → size < 1 MB
      → reject an older generated_at (409) and an unchanged content hash (no-op)
      → write feed.json to Vercel Blob (private), keep the previous good copy
  → GET /api/feed → minimal page (stale warning after 24 h)
```

### Feed format (draft, `schema_version: 1`)

Top level: `schema_version`, `generated_at`, `academic_year`, `source_status`
(`ok` | `partial` | `failed`, plus `last_successful_moodle_check`), `items[]`.

Each item:

| Field | Notes |
|---|---|
| `id` | Namespaced: `moodle:discussion:<id>`, `moodle:post:<id>`, `moodle:assign:<id>`, `moodle:cmid:<id>`, `moodle:event:<id>`, `moodle:file:<cmid>:<path>:<name>` |
| `source` | `moodle` |
| `course` | Course name (Greek kept) and Moodle course id |
| `kind` | `announcement` \| `project` \| `deadline` |
| `title` | Short, no personal names |
| `summary_el`, `summary_en` | Short, length-capped, no names |
| `published`, `modified` | ISO 8601, Europe/Athens |
| `deadline` | ISO 8601 or null |
| `deadline_origin` | `moodle` \| `inferred_text` \| `inferred_pdf` |
| `deadline_evidence` | Required when inferred: `quote`, `page` (PDF), `source_id` |
| `action_required` | boolean |
| `link` | Moodle URL on the host allowlist (edu.dmst.aueb.gr), never with a token |
| `attachments` | Sanitised file names only |
| `content_hash` | Hash of the canonical record, for edit detection |

## Milestones

Each milestone ends with its own "How we'll verify". Work on `feat/redesign` (or one branch per
milestone), `scripts/check.sh` green and the `reviewer` subagent run before each one is called done.

### M0. Plan and spec
- This file. Rewrite `docs/SPEC.md` (goal, users, flow, external services, risks) and
  `AGENTS.md` (commands, architecture, conventions) for the new scope.
- Write the feed JSON Schema (`schema/feed.schema.json`) and send it to Muse.
- **Verify:** the spec has no remaining references to Supabase, Anthropic, opportunities or the
  Python backend as current; a sample feed validates against the schema.

### M1. Remove what is no longer needed
- Delete `backend/`, `supabase/`, the Vercel Python API, and their scripts and checks.
- Frontend: remove opportunities, teams (`together.tsx`), calendar, login, account, the
  supabase-js dependency, and their tests and fixtures.
- Update `scripts/check-fast.sh`, `scripts/check.sh`, `scripts/dev.sh` and CI.
- **Verify:** `scripts/check.sh` passes; `grep -ri supabase\|anthropic\|opportunit` finds nothing
  outside git history and this file.

### M2. Feed endpoint and storage
- Add Vercel Blob (new service, approved before adding; managed with `npx vercel` or the Vercel
  MCP plugin). Env vars: `CUE_FEED_SECRET`, Blob token.
- `POST /api/feed`: secret check (constant-time), JSON Schema, semantic checks (unique ids,
  dates, evidence on inferred deadlines, link host allowlist, summary length, recomputed
  `content_hash`, personal-data patterns, no raw body or token fields), size limit 1 MB,
  `generated_at` must be newer, same hash is a no-op. Keeps the previous good feed.
- `GET /api/feed`: returns the current feed with cache headers.
- **Verify:** endpoint tests: wrong secret 401, bad schema 400, personal data 400, over 1 MB 413,
  older `generated_at` 409, valid feed stored, repeated feed changes nothing, GET returns the
  stored feed.

### M3. UI redesign
- **Must use the `frontend-workflow` skill**: load it first, follow the design skill it points
  to, and follow its verify loop (screenshots, e2e). Update the design rules in
  `frontend/README.md`.
- One minimal, calm, scannable page: "Needs action / upcoming deadlines" first, then each course's
  items. Greek/English summaries, "unconfirmed" label with the quote for inferred deadlines,
  links to Moodle, `generated_at` and a stale warning after 24 h, a clear empty and error state.
- No made-up data in the app: test data lives in `frontend/e2e/fixtures.ts`.
- **Verify:** Playwright e2e on fixture data (order, unconfirmed label, stale warning, links,
  empty and error states); screenshots at mobile and desktop sizes; `npm test` and both builds.

### M4. Muse connection and shadow run
- In Muse (user): second Moodle credential with `token=` for PDF downloads; custom connector for
  the cue host with `X-Cue-Feed-Secret`; per-course current-year config.
- Muse POSTs to a **preview** deployment first.
- Score the shadow feed against `data/eval_labels.json` (copied there before M1 deleted
  the backend, git-ignored) to check Muse finds the same projects.
- **Verify:** the preview page shows Muse's real feed; eval comparison reported (matches,
  misses, false positives); no personal data found in a manual read of the feed.

### M5. Go live, unattended
- Point Muse at production. Grant Muse a lasting network allow for the host.
- Delete the Supabase project (user). The old launchd schedule is already removed.
- README for classmates: what cue is, where data comes from, that it may be stale, how to
  report a mistake.
- **Verify:** one real scheduled Muse run publishes with no approval prompt; the production page
  updates; a forced bad feed is rejected and the last good feed stays live.

### Later (not in this redesign)
- Emails through a private review in Muse.
- Ask DMST for permission or a service account, so the feed does not depend on one student's
  token.

## Status and handoff (end of 2026-12-10 session)

**Where things stand (updated 2026-12-10, second session)**
- M0 and M1 done on `feat/redesign`, uncommitted. `docs/SPEC.md`, `README.md`, `PRODUCT.md`,
  `frontend/README.md` and `AGENTS.md` rewritten; `schema/feed.schema.json` and a made-up
  `schema/feed.sample.json` added. `backend/`, `supabase/`, `scripts/dev.sh`, both `.env.example`
  files and the Python Vercel service removed. Frontend: opportunities, teams, calendar, login,
  account, supabase-js, the Copy for AI full-text pack and "Not a project" removed (the last two
  needed the deleted backend; Copy for AI keeps its links-only form).
- `backend/data/eval_labels.json` copied to `data/eval_labels.json` (git-ignored) for M4.
- Open from M0: send the schema to Muse. (The sample is now validated by ajv in the M2 tests.)
- Leftover CSS for the removed views stays until the M3 redesign replaces `styles.css`.
- **M2 done** (same session): Blob store `cue-feed` (private, fra1) connected to the Vercel
  project (`BLOB_READ_WRITE_TOKEN`); `VITE_SUPABASE_*` env vars removed. `frontend/api/feed.ts`,
  `frontend/server/feed.ts`, `frontend/server/blob-store.ts`, 12 endpoint tests in
  `frontend/server/feed.test.ts` (Blob mocked). Dependencies added: `@vercel/blob`, `ajv`,
  `ajv-formats`. Change from the plan: a newer feed with the same items still updates
  `feed.json` (`refreshed`), or the page would turn stale while Muse is fine.
- **M3 done** (2026-12-12): Rebuilt the frontend on `GET /api/feed` (`schema_version: 1`) as one calm, scannable page (`Needs action` + `By course` with sticky desktop filter rail, EL/EN summary toggle, signature date tiles, unconfirmed inferred-deadline quote/page callout, >24h / non-`ok` stale banner, empty/error/offline states, tokens-only CSS). Replaced legacy multi-page views and updated unit + Playwright e2e tests; verified with `scripts/check.sh`, `npm run e2e`, and `ui-check.mjs` across 390/768/1440 viewports.
- **M3b visual redesign** (2026-12-12, branch `feat/visual-redesign`): after designer feedback (less text, more visuals, aligned centred layout, a less generic font). Dark-first, Geologica + JetBrains Mono, centred top-bar layout with course pills (sidebar removed), hand-built charts (5-week deadline ruler with a lane per course, course load bars with 8-week activity, weekly activity columns), collapsed rows that open for the summary. Direction in `PRODUCT.md`. `CUE_MOCK_FEED=demo npm run dev` shows fixture data locally.
- **M3c minimal redesign** (2026-12-13, branch `feat/visual-redesign`): the user found M3b too busy. Rebuilt as a plain light page: glass sidebar (Everything + courses; drawer on phones), Everything = Due next + Latest, course tabs Projects | Announcements, an item page with Open in Moodle and Copy for AI (`src/ai.ts`, no links). Dark mode, charts, course hues and JetBrains Mono removed; `gsap`, `@gsap/react`, `lucide-react` added. Feed: optional `details` on items (schema stays `schema_version: 1`, old feeds still valid); **Muse must be told** to fill it. Direction in `PRODUCT.md`.
- **Frame + font** (2026-12-13): every card uses one frame (Animated Border: hairline, indigo light on hover/focus, lit for the newest announcement of the last day). Font Geologica → IBM Plex Sans (clean, sharp, full Greek).
- **Cards** (2026-12-13): sidebar "Όλα" replaced by Προθεσμίες and Ανακοινώσεις; card grid fills the width; deadlines in words, no day counts; optional `deadline_note` in the feed (Muse to fill).
- **Greek only** (2026-12-13): EL/EN switch and English strings removed; `summary_en` optional and ignored (deprecated), `details.lang` dropped. Muse prompt in the session summary: Greek only, no `summary_en`, fill `details`.
- **M4 shadow run in progress** (2026-12-11/12): Fixed `vercel.json` to expose `frontend/api/feed.ts` as a `feed` service; Muse POSTed its 36-item shadow feed (`200 {"result": "stored", "items": 36}`). Scored against `data/eval_labels.json`: 3/3 KEEP matched, 9/9 DROP avoided, 0 false positives, 0 personal data found in manual read.
- Next step: push M3 to `feat/redesign` to verify the new UI live on Preview against Muse's stored 36-item shadow feed, then **M5** (point Muse at production).

**Moodle token**
- The token in the repo root `.env` (the only `.env`; `backend/.env` does not exist) was revoked:
  `core_webservice_get_site_info` returned `invalidtoken`. Last good scheduled run:
  2026-12-09 17:25.
- Muse says the token in *its* secure storage works (verified by Muse on 2026-12-10).
- cue's own token only matters until M1 removes the backend. To get a new one: POST
  `username`, `password`, `service=moodle_mobile_app` to
  `https://edu.dmst.aueb.gr/login/token.php`; the JSON answer has `token`. Read the password with
  a hidden prompt, write the token straight into the root `.env` as `MOODLE_TOKEN=...`, never
  print it. (A helper script was in the session scratchpad and may be gone.)

**Hourly schedule: paused**
- `cue schedule uninstall` ran on 2026-12-10; `cue schedule status` says "not installed".
  Nothing fetches, extracts or publishes to Supabase now. The hosted data is frozen.
- Only if it must be resumed before M1 (from `backend/`):
  `uv run cue schedule install --every 60 --publish --max-cost 0.50 --env-file /Users/pfanis/Documents/Coding/cue/.env`
  (needs a working token first).

**Kept from the backend**
- `data/eval_labels.json` (git-ignored, local) is needed in M4 to score Muse's feed.

**Facts from Muse (2026-12-10)**
- GitHub connector: every write (branch, push, PR) needs fresh approval, also in scheduled runs.
  That is why delivery is a POST, not GitHub.
- POST via a Muse custom connector: register the exact host, store the secret by secure entry,
  placement `custom_header:X-Cue-Feed-Secret`. First connection and first request need approval;
  a lasting network allow for the host may make later scheduled runs silent. Not guaranteed
  until tested (M5).
- Body limit: Vercel's 4.5 MB; we cap at 1 MB.
- PDFs: Moodle `pluginfile` downloads need `token=`, but Muse's credential is registered as
  `wstoken=`, so downloads fail with `invalidtoken`. Fix: a second registration of the same token
  with placement `query_param:token` (user, in Muse). Scanned PDFs need OCR, lower confidence.
- Forums: pagination past 50 works. `mod_forum_get_forum_discussions` rejects
  `sortby`/`sortdirection` on this site; use `sortorder=-1` with `page`/`perpage`. In its results
  `id` is the first post id and `discussion` is the discussion id: don't mix them up.
- Current year: course start dates are unreliable (shells reused, some show 2013 or 2020). Use a
  per-course config (cutoff date, allowed sections/modules, include/exclude patterns, pinned
  items); ambiguous old-but-modified items go to review.
- Deletions: only after a complete fetch of that course/forum, confirmed on a second run.
- Limits: ~0.5 s between Moodle requests, a few-hourly schedule is fine; cap the feed at
  ~200–300 items / a few hundred KB and ~50 new or changed items per run; archive by year.
- Muse's run is fail-closed: on any failure it publishes nothing and tells the user in chat.
- Emails (for later): candidate institutional senders seen were noc@, pr-office@,
  DigitalGovDir@, info@ace.aueb.gr; exclude `noreply@edu.dmst.aueb.gr` (duplicates Moodle and
  sends personal notices). Email would be review-only.

**Decisions made in the session (already reflected above)**
- Teacher names stay out of summaries.
- No manual review in the steady state: no emails, inferred deadlines labelled "unconfirmed",
  feed published automatically after server-side checks. Manual only for the token and for any
  Muse approval prompts.

## Risks
- **One personal token** feeds a public page: revocation stops updates (stale warning covers it).
- **LLM summaries** can be wrong or leak a name: rules in Muse, server-side checks, and the
  shadow run before going live.
- **Muse approvals:** if Muse only offers "allow once" for the host, each run needs one tap.
  Tested in M5.
