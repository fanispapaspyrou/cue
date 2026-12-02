#!/usr/bin/env bash
# Seconds: lint (zero warnings), format check, strict typecheck for every part of the repo.
set -euo pipefail
cd "$(dirname "$0")/../backend"
uv run --frozen ruff check .
uv run --frozen ruff format --check .
uv run --frozen mypy
# frontend/: add its fast checks here (lint, typecheck) once it exists.
