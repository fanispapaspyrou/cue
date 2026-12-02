# cue

Gathers everything about each AUEB course project from Moodle into one clear page:
instructions, deliverables, deadlines and what changed, each linked to its source.

## Layout

| Folder | What | Who |
|---|---|---|
| `backend/` | Python package `cue`: fetches Moodle, extracts projects with Claude. Later the FastAPI server. | backend |
| `frontend/` | Web UI (React + Vite + Tailwind + TypeScript): projects, Athens events, hackathons. | frontend |
| `docs/SPEC.md` | The plan: goals, phases, decisions, acceptance tests. Read it first. | everyone |
| `scripts/` | Repo-wide checks: `scripts/check.sh` runs every part's lint, types, tests and build. CI runs it on every push and PR. | everyone |

## Quick start (backend)

```bash
cd backend
uv sync
cp .env.example .env     # add your own MOODLE_TOKEN and ANTHROPIC_API_KEY
uv run cue fetch         # mirror your courses into backend/data/
uv run cue extract       # find this year's projects and deadlines (costs a little; --dry-run first)
```

## Quick start (frontend)

```bash
cd frontend
npm install               # Node 22.22 or newer
npm run dev               # shows what is in backend/data
```

Details in [backend/README.md](backend/README.md). The frontend's data contract is in
[frontend/README.md](frontend/README.md).

`backend/data/` holds copyrighted course materials and your results. It is git-ignored and must
never be committed or rehosted. Each collaborator uses their own tokens.
