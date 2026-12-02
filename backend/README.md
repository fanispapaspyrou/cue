# cue backend

Python 3.14 + uv. Package `cue` in `src/cue`, CLI `cue`, tests in `tests/`.
Run every command from this folder.

```bash
uv sync
cp .env.example .env              # MOODLE_URL, MOODLE_TOKEN, ANTHROPIC_API_KEY
uv run cue fetch                  # --all, --since-days N, --course ID, --delay S
uv run cue extract --dry-run      # sources and estimated cost, no API calls
uv run cue extract                # --course ID, --force, --workers N
../scripts/check.sh               # lint, format, mypy strict, tests, build
```

| Module | Does |
|---|---|
| `moodle.py` | Moodle REST client (POST, token never in URLs or output). |
| `fetch.py` | `cue fetch`: courses, contents, announcements, files with a manifest and snapshots. |
| `sources.py` | Turns fetched data into citable text sources (PDF pages, PPTX slides, DOCX, posts). |
| `extract.py` | `cue extract`: Claude stage 1 (Haiku, per source) and stage 2 (Opus, per course), caching, quote checks. |
| `cli.py` / `config.py` | Commands and settings from `.env`. |

Output per course: `data/courses/<id>-<short>/extraction.json`. Its shape is documented in
[../frontend/README.md](../frontend/README.md). Tests never touch the network: Moodle is mocked
with respx and Claude with a fake `LLM`.
