#!/usr/bin/env bash
# Starts `cue serve` (127.0.0.1:8765) and the UI (http://localhost:5173) together. Ctrl-C stops both.
# Keep the data fresh with `cd backend && uv run cue schedule install --every 60`.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/backend"
uv run cue serve --env-file ../.env &
serve=$!
trap 'kill "$serve" 2>/dev/null' EXIT
cd "$root/frontend"
npm run dev
