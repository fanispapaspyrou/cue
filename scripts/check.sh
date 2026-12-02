#!/usr/bin/env bash
# Full check: fast checks + unit tests + builds. Browser tests: `npm run e2e` in frontend/ (CI runs them).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/scripts/check-fast.sh"
cd "$root/backend"
uv run --frozen pytest -q
uv build -q --out-dir "$(mktemp -d)"
cd "$root/frontend"
npm test --silent
npm run --silent build -- --logLevel warn
