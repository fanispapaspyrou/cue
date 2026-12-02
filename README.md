# cue

Gathers everything about each AUEB course project from Moodle into one place.
Phase 1: a fetch command that mirrors your own courses into a local `data/` folder.

```bash
uv sync
cp .env.example .env   # add your own Moodle mobile token
uv run cue fetch       # courses you opened in the last 180 days
scripts/check.sh       # lint, types, tests, build
```

`data/` holds course materials and stays local: it is git-ignored and must never be committed
or rehosted. Each collaborator uses their own token. See `docs/SPEC.md` for the plan.
