# cue — spec

Rewritten 2026-12-10 for the Muse redesign (milestone M0). The milestones and their status are in
`docs/REDESIGN.md`. The spec before the redesign (Python fetch, Haiku extraction, Supabase,
opportunities) is in git history up to commit 83d215d.

## Goal
One calm, scannable page for DMST (AUEB) students of one year: course announcements, projects and
deadlines from Moodle, summarised in Greek, each with a link back to Moodle. Built for
students with ADHD and anyone overwhelmed by scattered course pages.

## Users
- The students of one DMST year. The page is public: no sign-in, no accounts.
- One maintainer (the developer), who runs Muse with their own Moodle token.

## Core flow
```
Muse (scheduled, reads Moodle only)
  → POST /api/feed   header X-Cue-Feed-Secret
  → Vercel function: secret → JSON Schema → personal-data rules → size < 1 MB
      → reject an older generated_at (409); an unchanged content hash changes nothing
      → write feed.json to Vercel Blob (private), keep the previous good copy
  → GET /api/feed → the page (stale warning after 24 h)
```
cue itself never contacts Moodle, never calls an LLM and holds no Moodle token.

## The feed
- Format: `schema/feed.schema.json` (JSON Schema 2020-12, `schema_version: 1`). Example:
  `schema/feed.sample.json` (made up).
- Top level: `schema_version`, `generated_at`, `academic_year`, `source_status`
  (`state`: `ok` | `partial` | `failed`, `last_successful_moodle_check`), `items[]` (at most 300).
- Item: `id` (namespaced, e.g. `moodle:discussion:<id>`), `source`, `course` (`id`, `name`), `kind`
  (`announcement` | `project` | `deadline`), `title`, `summary_el`, `published`,
  `modified`, `deadline`, `deadline_origin` (`moodle` | `inferred_text` | `inferred_pdf`, null without
  a deadline), `deadline_evidence` (`quote`, `page`, `source_id`; required when inferred, `page`
  required for PDFs), `action_required`, `link`, `attachments`, `content_hash`.
- Optional on any item (meant for projects and deadlines): `details`, null or an object with any
  of `goal` (≤ 600), `deliverables[]` (≤ 15 lines), `requirements[]` (≤ 20 lines), `submission`,
  `grading` (lines ≤ 300), `team` (≤ 100), all in Greek. Added 2026-12-13 for the project page and
  Copy for AI; feeds without it stay valid. When present it is part of `content_hash`.
- Optional on any item: `deadline_note` (≤ 120, one line, Greek), the deadline in words when the
  source gives no exact date ("πριν την εξεταστική"). Added 2026-12-13.
- `summary_en` is deprecated (2026-12-13, cue is Greek only): optional, ignored by the page, still
  checked for personal data if sent. Muse should stop sending it.
- Times are ISO 8601 with the Europe/Athens offset (`+02:00` / `+03:00`).
- `content_hash` is `sha256:` + the hex sha256 of the item as canonical JSON (keys sorted, no
  whitespace, UTF-8, `ensure_ascii` off) without `content_hash`. The server recomputes it.
- Every object is closed (`additionalProperties: false`), so extra fields such as a raw body or a
  token are rejected by the schema itself.

## Content rules (checked by Muse and again by the server)
- Summaries and links only. Never full announcement text, never files.
- No teacher or student names, no student numbers, no emails, no phone numbers, no grades, no
  submission status. Attachment names are sanitised.
- Links only to `https://edu.dmst.aueb.gr/`, never with `token=` or `wstoken=`.
- An inferred deadline (read from a PDF or text, not supplied by Moodle) is published with an
  "unconfirmed, check the source" label and its exact quote, page and source id. No inferred date
  without a quote.
- `details` are short facts in Muse's own words (what to hand in, rules, how to submit, weight in
  the grade, team size), never the assignment text pasted whole. Same rules as summaries; the server
  runs the personal-data patterns over every `details` text.
- The link rule covers `link`. Free text (summaries, `details`) may name another site as plain text
  (e.g. "upload to the course Drive"); cue never makes it clickable, and Copy for AI strips anything
  that looks like an address.
- Summaries at most 500 characters, titles and names at most 200, quotes at most 300.

## Server checks (`POST /api/feed`, built in M2)
Code: `frontend/api/feed.ts` (the Vercel function), `frontend/server/feed.ts` (the checks, validated
with ajv against `schema/feed.schema.json`), `frontend/server/blob-store.ts` (storage).

| Check | Answer |
|---|---|
| Missing or wrong `X-Cue-Feed-Secret` (constant-time compare) | 401 |
| Body over 1 MB | 413 |
| Not JSON, or fails the schema | 400 |
| Semantic rules: unique ids, `modified` ≥ `published`, academic year spans one year, evidence on inferred deadlines, link host, recomputed `content_hash`, personal-data patterns (emails, phone numbers, student numbers) | 400 |
| `generated_at` not newer than the stored feed | 409 |
| Exactly the stored feed again (a retry) | 200 `unchanged`, nothing written |
| Newer `generated_at`, same items | 200 `refreshed`: `feed.json` updated so the page is not stale; no new backup |
| Valid, new content | 200 `stored`; the feed it replaces becomes `feed.previous.json` |

`GET /api/feed` returns the stored feed with cache headers, or 404 before the first feed.

## The page (milestone M3, redone 2026-12-13)
- A minimal sidebar: "Προθεσμίες", "Ανακοινώσεις", then one link per course (a drawer on phones).
- Προθεσμίες: every project and deadline as a card, "Μπροστά σου" (by date, then undated) and
  "Έληξαν". Ανακοινώσεις: every announcement as a card, newest first.
- A course: the same two tabs, for that course only.
- Cards and item pages say the deadline in words, never as a day count: "Προθεσμία: Τρίτη 15 Δεκ,
  21:59", "αύριο, 23:59", the `deadline_note` when there is no exact date ("πριν την εξεταστική"),
  or "δεν αναφέρεται". Inferred dates add "ανεπιβεβαίωτη".
- An item page: when it is due, the "unconfirmed" label with the quote for inferred deadlines, the
  summary, `details` when present, attachment names, "Open in Moodle", and "Copy for AI".
- Copy for AI copies plain text for the student's own AI chat: course, type, title, deadline (and
  whether it is confirmed, with the quote), summary, details and file names. No links, nothing
  beyond what the page already shows.
- Greek only (decided 2026-12-13): the page, the summaries, `details` and Copy for AI.
- When it was generated, and a stale warning when `generated_at` is over 24 hours old or
  `source_status.state` is not `ok`.
- Clear empty and error states. Keeps the last good feed for offline use (PWA).
- Readable without JavaScript (added 2027-01-01): `frontend/index.html` carries a static intro (what
  cue is, links to Moodle, `/api/feed` and GitHub Issues for contact) that the app replaces on load,
  plus canonical, Open Graph and `WebSite` JSON-LD tags. `public/sitemap.xml` lists the one address.
  Feed items are not in the HTML.
- Design rules in `frontend/README.md` and `PRODUCT.md`.

## Architecture decisions
- **Muse is the data source.** It reads Moodle on a schedule and sends a validated feed. cue only
  validates, stores and shows it.
- **Delivery by HTTPS POST, not GitHub.** Muse's GitHub connector asks for approval on every write,
  so it cannot publish unattended.
- **Storage: Vercel Blob (private), one `feed.json`.** No database. Data is never in git, so a
  mistake is removed by overwriting it.
- **Moodle only.** No emails for now.
- **Automatic except the Moodle token.** When Moodle revokes Muse's token, the page keeps the last
  good feed and shows the stale warning until Muse has a new token.
- **Public, open-source repository** with no data and no secrets. The only secret is the feed
  secret, in Vercel env vars and Muse's credential storage.
- **Frontend:** React, Vite, Tailwind, TypeScript in `frontend/`, deployed on Vercel. Test data lives
  in `frontend/e2e/fixtures.ts`; the app never ships made-up data.

## External services
| Service | Used for | Managed with |
|---|---|---|
| Muse | Reads Moodle, builds and POSTs the feed | Muse itself (user) |
| Vercel | Hosts the page and the `/api/feed` function | `npx vercel` CLI or the Vercel MCP plugin |
| Vercel Blob (private) | Store `cue-feed` (fra1): `feed.json` and `feed.previous.json` | `npx vercel blob` or the Vercel MCP plugin; token in env `BLOB_READ_WRITE_TOKEN` |
| Moodle (edu.dmst.aueb.gr) | The source, read by Muse only | — |
| Toldyou (usetoldyou.com) | Scans how well AI agents can read the page; not used at runtime | Local `toldyou` skill; `public/.well-known/toldyou-verify.txt` proves we own the domain |

Removed in M1: the Python backend (fetch, Haiku extraction, eval, check, schedule, publish), the
Anthropic API, Supabase (database, sign-in, account deletion), opportunities (events, hackathons),
teams and the calendar.

## Moodle facts (for Muse's configuration)
- edu.dmst.aueb.gr, Moodle 4.5, service `moodle_mobile_app`. REST at
  `/webservice/rest/server.php` with `wstoken`; file downloads (`pluginfile`) need `token=` instead.
- Errors come as HTTP 200 JSON with `exception`/`errorcode` (`invalidtoken`, `accessexception`).
- Names come HTML-escaped (`&amp;`). `site_info` contains `userprivateaccesskey`: never store it.
- Course start dates are unreliable (shells reused across years): choose the current year per course.
- Forums: `mod_forum_get_forum_discussions` rejects `sortby`/`sortdirection` here; use
  `sortorder=-1` with `page`/`perpage`. In its results `id` is the first post id and `discussion` is
  the discussion id.
- None of the current courses use `assign` modules and the calendar is empty: projects live in PDFs
  and announcements.

## Risks
- **One personal token** feeds a public page: revocation stops updates. The stale warning covers it.
- **LLM summaries** can be wrong or leak a name: rules in Muse, server-side checks, and a shadow run
  on a preview deployment before going live (M4).
- **Muse approvals:** if Muse only offers "allow once" for the host, each run needs one tap. Tested in M5.
- **Copyright:** course files and full texts are never stored or shown, only summaries and links.

## Milestones
M0 plan and spec, M1 remove what is no longer needed, M2 feed endpoint and storage, M3 UI redesign,
M4 Muse connection and shadow run, M5 go live. Details, status and "How we'll verify" for each are
in `docs/REDESIGN.md`.
