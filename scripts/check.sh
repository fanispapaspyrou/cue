#!/usr/bin/env bash
# Full check: fast checks + unit tests + package build.
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/check-fast.sh
uv run --frozen pytest -q
uv build -q --out-dir "$(mktemp -d)"
