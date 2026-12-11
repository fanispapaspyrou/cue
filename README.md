# cue

A small, open-source page for DMST (AUEB) students of one year: course announcements, projects and
deadlines from Moodle, summarised, each with a link back to Moodle.

cue does not read Moodle itself. An agent (Muse) reads Moodle on a schedule, summarises what it
finds and POSTs a feed to cue. cue checks the feed (schema and personal-data rules), stores it, and
shows it. The data may be a few hours old; the page says when it was last updated.

## Layout

| Folder | What |
|---|---|
| `frontend/` | The web page (React + Vite + Tailwind + TypeScript). |
| `schema/` | `feed.schema.json`: the feed format Muse sends. `feed.sample.json`: a made-up example. |
| `docs/` | `SPEC.md` (goal, decisions, risks) and `REDESIGN.md` (the milestones in progress). |
| `scripts/` | `scripts/check.sh` runs lint, types, unit tests and the build. CI runs it on every push and PR. |

## Quick start

```bash
cd frontend
npm install               # Node 22.22 or newer
npm run dev               # http://localhost:5173
```

## Rules

- No course files and no full announcement text: summaries and links to Moodle only.
- No names, student numbers, emails, phone numbers, grades or submission status.
- No data and no secrets in this repository.

Found a mistake? Open an issue. Always check the original on Moodle before relying on a date.
