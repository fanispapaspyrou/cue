# cue frontend

TypeScript, React, Vite, Tailwind. Calm, editorial, scannable clarity built for DMST students with ADHD and anyone overwhelmed by scattered Moodle pages.

```bash
npm install         # Node 22.22 or newer
npm run dev         # http://localhost:5173
npm test            # unit tests (model, load, time, feed endpoint)
npm run e2e         # browser tests, desktop and phone (once: npx playwright install chromium)
```

`api/feed.ts` is the Vercel function that receives and serves `/api/feed` (checks in `server/`). Vite does not run `api/`, so `npm run dev` shows the empty state unless mocked. Test data lives in `e2e/fixtures.ts` and never ships.

## Design rules

- **One calm page.** No tab bar or multi-route maze: **Needs action** leads with upcoming deadlines, active projects, and recent action-required announcements (last 14 days), followed by **By course** with a sticky course/kind filter rail on desktop and horizontal chips on mobile.
- **White first, Ciel second.** White ground (`#ffffff`) / charcoal dark mode (`#17181c`), Ciel (`#7ecdf2`) reserved for high-signal focus: imminent deadlines (≤ 3 days), required status, active language pill, live freshness dot, and the logo dot. All colours live as `@theme` tokens at the top of `src/styles.css`.
- **Signature date tile.** Each action row opens with a tabular date tile (Ciel when ≤ 3 days away; dashed muted tile with an icon for exam-tied projects or undated notices).
- **Unconfirmed deadlines are unmistakable.** Any deadline inferred from text or a PDF (`inferred_text` / `inferred_pdf`) displays an "Unconfirmed — check source" badge alongside the exact quote and PDF page number.
- **Freshness and offline clarity.** The header and stats show `academic_year` and when the feed was generated (`generated_at`). A calm warning banner appears when `generated_at` is over 24 hours old, when `source_status.state !== 'ok'`, or when viewing the Cache API offline copy (`src/saved.ts`).
- **Bilingual Greek & English.** Every string is in `src/text.ts`, with an `EL / EN` segmented switch in the top bar that switches between `summary_el` and `summary_en`. Course names keep Greek primary. Typography uses `Commissioner Variable` (`'FLAR' 100` for display headings) with `tabular-nums`.
- **Tactile, restrained motion.** Custom `--ease-out` curves, `scale(0.97)` on `:active`, hover states gated by `@media (hover: hover) and (pointer: fine)`, circular dark-mode reveal (`src/theme.ts`), and full `prefers-reduced-motion` support.

## The installed app (PWA)

- `public/manifest.webmanifest`, `public/icons/`, and `src/sw.js` make cue installable and offline-capable. `src/sw.js` caches app assets only and never intercepts `/api/feed`; `src/saved.ts` stores the last good feed in the Cache API (`cue-data` / `/saved-feed`).
