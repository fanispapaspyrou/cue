# cue frontend

TypeScript, React, Vite, Tailwind. Calm and scannable: built for students with ADHD and anyone
overwhelmed by scattered information.

```bash
npm install         # Node 22.22 or newer
npm run dev         # http://localhost:5173
npm test            # unit tests (dates, ordering, export)
npm run e2e         # browser tests, desktop and phone (once: npx playwright install chromium)
```

`npm run dev` shows what is in `../backend/data` and nothing else:

- **Projects**, once `uv run cue extract` has run. Courses that were fetched but not extracted show up as
  not fully read.
- **Events and hackathons**, from `events.json` and `hackathons.json` there, if you write them: lists of
  `AthensEvent` and `Hackathon` in `src/types.ts`.

Anything missing is simply empty. The made-up data in `e2e/fixtures.ts` is for tests and never ships.

## Design rules

- **The best UI is no UI.** Home is three parts with the next thing in each. No cards or
  menus, and icons only at the top right. Anything more appears only when asked for.
- **White first, ciel second.** White is the page. Ciel is for what matters: "New", buttons, today, the
  open tab and things in the calendar. Parts of cue do not get their own colours. The dark mode button
  swaps white for charcoal and keeps the same ciel. White is the default, whatever the device prefers. Everything
  is set at the top of `src/styles.css`.
- **The calendar holds everything**: every project deadline (not only the
  next one), events, and each hackathon's closing date and days. Anything longer than a week marks only
  its first and last day. Deadlines without a date are listed under the month, never dropped. Its logic
  is in `src/calendar.ts`.
- **One layout.** Left: when. Right: what. The same on every page (`Row` in `src/parts.tsx`).
- **Say how far, then when.** "5 days" is large, the exact date is small.
- **Every fact opens** to the professor's exact words and a link to Moodle. Unverified quotes are
  flagged on the line itself, and an unsure date is flagged wherever it appears. Course files are never hosted here.
- **"New"** shows for a week after something comes out, until opened.
- **The first visit** to `/` shows the landing page (`src/landing.tsx`): download the app, or continue in the
  browser. It is seen once, never in the installed app, and links to anything else skip it.
- **The top right is for you**: "Download now" until cue is installed, notifications (the bell, filled when
  on), dark mode, and your account. On phones these are on home only, as icons. Deleting your account takes a second press, and focus lands on Cancel.
- **Old data says so.** Without a connection cue shows the copy from last time, with its date at the top.
- **Motion only explains. The logo draws itself once per visit, then it, the open tab's line and the
  title you tapped travel between pages. Months come from the side you head to, quotes unfold, and dark
  mode spreads from its button. Everything takes under half a second except the logo's first drawing, and
  all of it is off when the device asks for less motion. No scroll effects, no entrances, no loops. See
  "Motion" in `src/styles.css`.
- Greek or English from the browser, every string in `src/text.ts`. The font is Commissioner, which
  is drawn for Greek as well as Latin.

## The installed app (PWA)

- `public/manifest.webmanifest` and `public/icons/` make it installable. "Download now" opens the
  browser's install window, or says how to do it by hand in Safari and Firefox (`src/install.ts`). It is gone once installed. Chrome and
  Edge remember it in normal tabs too, until they offer to install cue again. Safari and Firefox never say
  when an app is removed, so there the button only goes away inside the app.
- `src/sw.js` keeps the app's own files. The build adds the file list and a version (`vite.config.ts`). It
  never touches `/api`: the app keeps its last good data itself (`src/saved.ts`), so it knows when it is old.
- It only runs in a build: try it with `npm run build && npm run preview`. Anywhere but localhost, it needs https.

## What is real and what is not yet

| | Now | Needs |
|---|---|---|
| Projects | Real: locally from `cue serve` (`GET /api/courses`, Vite proxies `/api` and falls back to `backend/data`); hosted on Vercel from Supabase (`cue publish`) behind `@aueb.gr` sign-in | Per-student course selection and an official DMST source (Phase 5b) |
| Events, hackathons | Empty unless `events.json` / `hackathons.json` exist locally (or are published to Supabase `events` / `hackathons`) | An automated source (Phase 5b) |
| Find a team, find people | Shows groups from `GET /api/groups` (none yet). Yours stays in this browser (`src/groups.ts`); the UI says so | Shared teams store (`GET`/`POST` `/api/groups`, Phase 5b) |
| Login | Real when hosted (`VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY`): Supabase magic links for `@aueb.gr` only, "check your email" state, Bearer JWT sent on every `/api/*` call, landing page stays public and course data requires sign-in. Local `cue serve` still needs no login | — |
| Delete account | When hosted, calls `DELETE /api/me` (which deletes the Supabase user via `delete_my_account()` RPC) before clearing local browser data and signing out; locally clears browser data only | Deleting shared groups once Phase 5b adds them |
| Announcements | "New" marks, and notifications while cue is open. Kept fresh by scheduled `cue check --publish` | Web push for when cue is closed (Phase 5b) |
| Change log | Real, from `GET /api/changes?since=30d` (local or Supabase): "What changed" on a project page, "Changed this week" on home, everything on `/changes` (`src/changes.tsx`). Seen state stays in this browser | A shared "seen" per student (Phase 5b) |
| Freshness | Real, from `GET /api/status` (local or Supabase): "Moodle checked 12 minutes ago", and a warning when the last check failed or is over 2 hours old | — |

## Proposed API (to agree)

- `GET /api/courses`: a list of the `extraction.json` objects below (top-level `sources` can be left
  out). A 404 means "no course data yet"; an empty list means no projects.
- `GET /api/events`, `GET /api/hackathons`: lists of `AthensEvent` and `Hackathon` in `src/types.ts`.
  Times are Athens time without an offset, like `due`. `announced` is unix seconds.
- `GET /api/groups`, `POST /api/groups`, `POST` and `DELETE /api/groups/ID/me`: `Group` in
  `src/types.ts`. Only send `contact` to people who are in the group.
- `DELETE /api/me`: deletes the account, its groups and its place in other people's groups.
- `GET /api/changes?since=30d&course=ID`: change log events (shape below), newest first, plus
  `course: {id, shortname}` and, for project events, `project_id`.
- `GET /api/status`: `last_check`, `last_full_fetch`, `last_attempt`, `last_result`
  (`ok`/`partial`/`failed`), `last_error`, `pending_extract`.
- Projects carry a stable `id` that survives rewording and renaming. Data from before it had none:
  the UI then derives one from the course id and the title.

## Data the backend produces today

Until the API exists (FastAPI, Phase 4; endpoints still to agree), the backend writes one JSON file
per course: `backend/data/courses/<id>-<short>/extraction.json`. That folder holds real course
content and must never be committed; build against a small made-up file in the same shape.

```jsonc
{
  "course": { "id": 47, "shortname": "InfIntro", "fullname": "Εισαγωγή στην Πληροφορική ..." },
  "generated": "2026-12-03T10:00:00+00:00",
  "academic_year": "2026-2027",
  "errors": [],                       // non-empty: projects/open_questions are [] or incomplete
  "models": { "screen": "claude-haiku-5-5", "assemble": "claude-opus-5-5" },
  "prompt_version": 2,
  "quotes": { "checked": 27, "unverified": 2 },
  "open_questions": ["Πότε είναι η τελική εξέταση;"],
  "rejected": [{ "title": "…", "reason": "practice", "detail": "…", "sources": [Source], "by": "model" }],
                                      // left out on purpose (not shown in the app); reason: no_handin |
                                      // not_yet | assessment | old | practice | other; by: model | gate
  "projects": [
    {
      "title": "Εργασία Εξαμήνου (ομαδική)",
      "kind": "group_project",        // individual_assignment | exercise_set | presentation | other
      "summary": "…",
      "handin": [Item],               // why it is listed: where a source says it is handed in
      "obligation": "required",       // optional | unclear (no source says)
      "obligation_basis": [Item],     // the words behind required/optional; empty when unclear
      "instructions": [Item], "deliverables": [Item], "rules": [Item], "grading": [Item],
      "deadlines": [
        {
          "what": "Σχηματισμός ομάδων",
          "due": "2026-10-21T23:59",  // ISO, Athens time; null when not fixed yet
          "due_text": "Ομάδες μέχρι 21.10.2026 @ 23:59",
          "status": "confirmed",      // tentative | changed | unknown
          "sources": [Source]
        }
      ],
      "conflicts": ["…"]
    }
  ],
  "sources": [ /* every source with status, year and per-source facts (for debugging views) */ ]
}
```

`Item` is `{ "text": "…", "sources": [Source] }`. `Source` is:

```jsonc
{
  "source_id": "file:00 Activities/brief.pdf",
  "page": 3,          // where the quote is (page or slide; 1 for announcements)
  "quote": "…",       // exact words from the source
  "verified": true,   // the quote was found in the source text
  // Only when the source_id is known (absent if Claude cited something that does not exist):
  "title": "brief.pdf",
  "url": "https://edu.dmst.aueb.gr/…",  // original on Moodle; may be "": then show no link
  "date": 1791291900,                    // unix time (post date or file upload); 0 = unknown
  // Only when Claude cited a different page than where the quote really is:
  "cited_page": 1
}
```

`source_id` prefixes: `file:<path>` (a file), `post:<id>` (an announcement), `assign:<id>`
(a Moodle assignment), `page:<cmid>` (a Moodle page), `course:page` (the course page text).
Entries of the top-level `sources[]` list use the key `id` for the same value.

## Change log (`changes.json`, Phase 3)

One file per course next to `extraction.json`, written by `cue check`, `cue fetch` and `cue extract`.
Newest first, never rewritten, and an event never repeats.

```jsonc
{
  "course": { "id": 47, "shortname": "InfIntro", "fullname": "…" },
  "events": [
    {
      "id": "3f9c0a1b2c3d4e5f",          // stable: use it for "seen" and "New"
      "detected": "2026-12-03T10:00:00+00:00",
      "category": "project",              // "project" (from extraction) | "raw" (Moodle itself)
      "kind": "deadline_moved",           // full list: KIND_LABELS in backend/src/cue/changes.py
      "title": "Εργασία Εξαμήνου: Παράδοση",          // project: deadline
      "summary": "2026-12-15T23:59 -> 2026-12-20T23:59",
      "source": { "source_id": "post:501", "title": "…", "url": "https://edu.dmst.aueb.gr/…" },
      "before": "2026-12-15T23:59",       // shape depends on kind; null when not relevant
      "after": "2026-12-20T23:59"
    }
  ]
}
```

Students mostly care about `category: "project"` events; `raw` ones (new file, activity renamed)
are useful in a per-course "what changed on Moodle" list.

Text is mostly Greek: pick fonts with full Greek support.
