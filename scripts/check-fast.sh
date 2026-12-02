#!/usr/bin/env bash
# Seconds: lint (zero warnings), format check, strict typecheck.
set -euo pipefail
cd "$(dirname "$0")/.."
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen mypy
