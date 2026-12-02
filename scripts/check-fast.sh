#!/usr/bin/env bash
# Seconds: lint (zero warnings), format check, strict typecheck for every part of the repo.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/backend"
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen mypy
cd "$root/frontend"
[ -d node_modules ] || npm ci --silent
npm run --silent lint
npm run --silent typecheck
