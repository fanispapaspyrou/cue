#!/usr/bin/env bash
# Stop: run the fast check + unit tests when there are uncommitted changes. Exit 2 feeds failures back.
input=$(cat)
if printf '%s' "$input" | python3 -c 'import json,sys
sys.exit(0 if json.load(sys.stdin).get("stop_hook_active") else 1)' 2>/dev/null; then
  exit 0
fi
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0
if [ -z "$(git status --porcelain 2>/dev/null)" ]; then
  exit 0
fi
if ! out=$( { scripts/check-fast.sh && uv run --frozen pytest -q; } 2>&1 ); then
  echo "checks failed (check-fast + pytest):" >&2
  printf '%s\n' "$out" | tail -40 >&2
  exit 2
fi
exit 0
