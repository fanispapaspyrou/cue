#!/usr/bin/env bash
# Full check: fast checks + unit tests + package build.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/scripts/check-fast.sh"
cd "$root/backend"
uv run --frozen pytest -q
uv build -q --out-dir "$(mktemp -d)"
# frontend/: add its tests and build here once it exists.
