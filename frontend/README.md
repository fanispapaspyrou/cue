# cue frontend

TypeScript, React, Vite, Tailwind. Calm and scannable: built for students with ADHD and anyone
overwhelmed by scattered information.

```bash
npm install         # Node 22.22 or newer
npm run dev         # http://localhost:5173
npm test            # unit tests (dates, ordering, export)
npm run e2e         # browser tests, desktop and phone (once: npx playwright install chromium)
```

`api/feed.ts` is the Vercel function that receives and serves the feed (checks in `server/`). Vite does
not run it, so `npm run dev` shows the "not connected" state. Until M3 the app still reads the old shapes (`GET /api/courses`, `/api/changes`, `/api/status`, see
`src/types.ts`). M3 (`docs/REDESIGN.md`) rebuilds the page on the feed in `../schema/feed.schema.json`.
The made-up data in `e2e/fixtures.ts` is for tests and never ships.

## Design rules

- **Organised by time.** Every list is cut into This week, Next week, Later this month, then month by
  month, and last what has no date (`src/agenda.ts`). Nobody reads a long list, they read the top of a short one.
- **One row.** Date, what it is, what happens then, how long is left: in that order and in line, on every page
  (`src/rows.tsx`). It lays itself out by the room it has (container queries), so the same row works in a
  narrow column and on a phone. The date is a tile, ciel when it is three days away or less.
- **Home** is a calm semester overview in one column: concise 2-line project rows (plus an inline
  note for checked courses with no project) and only high-signal changes this week (deadline changes
  and real Moodle uploads/announcements).
- **Projects** includes a per-device "My courses" filter (`src/courses.tsx`) that filters Home,
  Projects and Changes, shows `Required` / `Optional` badges directly on rows, and lists
  checked courses with no hand-in work under "No project to hand in" so coverage is never ambiguous.
- **A project's page** leads with its `Required` / `Optional` badge, the one quote that proves it is
  handed in, and **Copy for AI** / **Download .md**: what cue knows plus the Moodle links, never course
  text (`src/markdown.ts`). Deadlines stay in the right column; sources on Moodle and what changed below.
- **White first, ciel second.** White is the page. Ciel is for what matters: what is close, "New", the main
  button, today and the open tab. Everything else is a hairline or grey. The dark mode button
  swaps white for charcoal and keeps the same ciel. White is the default, whatever the device prefers. Everything
  is set at the top of `src/styles.css`.
- **Tabs** are in the top bar, and along the bottom on phones.
- **Every fact opens** to the professor's exact words and a link to Moodle. Unverified quotes are
  flagged on the line itself, and an unsure date is flagged wherever it appears. Course files are never hosted here.
- **"New"** shows for a week after something comes out, until opened.
- **The first visit** to `/` shows the landing page (`src/landing.tsx`): download the app, or continue in the
  browser. It is seen once, never in the installed app, and links to anything else skip it.
- **The top right is for you**: "Download now" until cue is installed, notifications (the bell, filled when
  on) and dark mode. There are no accounts.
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
