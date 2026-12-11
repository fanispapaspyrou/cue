# cue frontend

TypeScript, React, Vite, Tailwind. Crisp Swiss / Linear precision workspace built for DMST students to check deadlines, projects, and announcements without scrolling through scattered Moodle pages.

```bash
npm install         # Node 22.22 or newer
npm run dev         # http://localhost:5173
npm test            # unit tests (model, load, time, feed endpoint)
npm run e2e         # browser tests, desktop and phone (once: npx playwright install chromium)
```

`api/feed.ts` is the Vercel function that receives and serves `/api/feed` (checks in `server/`). Vite does not run `api/`, so `npm run dev` shows the empty state unless mocked. Test data lives in `e2e/fixtures.ts` and never ships.

## Design rules

- **Sidebar workspace.** Desktop (`>= 64rem`) uses a fixed left sidebar (`18rem`, `--sidebar`) with **Overview** (`0`) and your courses (`1`–`9`, instant keyboard switching with zero animation). The right pane shows only what you selected — **Smart Overview** (Deadlines & Projects + the 5 latest announcements) or a single course's dedicated feed. On mobile/tablet, a sticky header with horizontal workspace pills provides one-tap switching.
- **Crisp Swiss / Linear precision.** White canvas (`#ffffff`) with cool slate sidebar (`#f7f8fa`) in light mode, obsidian (`#111215` / `#16181d`) in dark mode, sharp 1px hairlines, and Ciel (`#7ecdf2`) reserved strictly for high-signal focus (active sidebar bar, required pills, imminent deadlines ≤ 3 days, live status dot, active language pill). All colours live as `@theme` tokens at the top of `src/styles.css`.
- **Always-visible concise summaries.** Tight editorial rows with `16px` readable summaries (`max-w-[64ch]`), tabular date badges, and direct `Moodle ↗` links.
- **Unconfirmed deadlines are unmistakable.** Any deadline inferred from text or a PDF (`inferred_text` / `inferred_pdf`) displays an "Unconfirmed — check source" badge alongside the exact quote and PDF page number.
- **Freshness and offline clarity.** Sidebar footer shows `generated_at`; a warning banner appears when `generated_at` is over 24 hours old, when `source_status.state !== 'ok'`, or when viewing the Cache API offline copy (`src/saved.ts`).
- **Bilingual Greek & English.** Every string is in `src/text.ts`, with an `EL / EN` switch for `summary_el` / `summary_en`. Course names keep Greek primary. Typography uses `Commissioner Variable` (`'FLAR' 100` for headings) with `tabular-nums`.

## The installed app (PWA)

- `public/manifest.webmanifest`, `public/icons/`, and `src/sw.js` make cue installable and offline-capable. `src/sw.js` caches app assets only and never intercepts `/api/feed`; `src/saved.ts` stores the last good feed in the Cache API (`cue-data` / `/saved-feed`).
