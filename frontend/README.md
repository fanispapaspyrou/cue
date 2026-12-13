# cue frontend

TypeScript, React, Vite, Tailwind. A plain, quiet page for DMST students: what is due next, each course's projects and announcements, and a Copy for AI button per item.

```bash
npm install         # Node 22.22 or newer
npm run dev         # http://localhost:5173
npm test            # unit tests (model, load, time, feed endpoint)
npm run e2e         # browser tests, desktop and phone (once: npx playwright install chromium)
```

`api/feed.ts` is the Vercel function that receives and serves `/api/feed` (checks in `server/`). Vite does not run `api/`, so `npm run dev` shows the empty state unless you set `CUE_MOCK_FEED` (below). Test data lives in `e2e/fixtures.ts` and never ships.

## Design rules

Full direction in `PRODUCT.md` (Visual direction). In short:

- **Two lists.** Pages: Προθεσμίες, Ανακοινώσεις, a course (the same two tabs), an item. Routes live in the URL hash (`src/route.ts`): `#/`, `#/announcements`, `#/course/<id>[/announcements]`, `#/item/<id>`.
- **Cards, words not numbers.** `DeadlineCard` and `AnnouncementCard` in `src/ui.tsx` share one frame (`FramedCard` → `AnimatedBorder`: hairline, light on hover/focus, lit for the newest announcement), in a grid that fills the width. Font: IBM Plex Sans. Deadlines read "Προθεσμία: …" (`deadlineValue`), never a day count.
- **Tokens only.** Colours, font and radius are `@theme` tokens at the top of `src/styles.css` (Tailwind's default palette is switched off). Red means due in 3 days or less, amber means "Date not confirmed" or stale.
- **shadcn-style components** live in `src/components/ui/` and import as `@/components/ui/…`: the glass sidebar (GSAP Flip for collapsing) and the background glow.
- **Copy for AI** (`src/ai.ts`) builds plain text from the item: course, type, title, deadline and whether it is confirmed, summary, `details`, file names. It strips anything that looks like a link; `src/ai.test.ts` checks that.
- **Freshness and offline.** The sidebar shows `generated_at`; a note appears when it is over 24 hours old, when `source_status.state !== 'ok'`, or when showing the offline copy (`src/saved.ts`).
- **Greek only.** Every string is in `src/text.ts`; the page shows `summary_el` and ignores the deprecated `summary_en`.
- **Looking at it with data.** `CUE_MOCK_FEED=demo npm run dev` (or `=test`) serves the made-up fixtures from `e2e/fixtures.ts` on `/api/feed`, in development only.

## The installed app (PWA)

- `public/manifest.webmanifest`, `public/icons/`, and `src/sw.js` make cue installable and offline-capable. `src/sw.js` caches app assets only and never intercepts `/api/feed`; `src/saved.ts` stores the last good feed in the Cache API (`cue-data` / `/saved-feed`).
