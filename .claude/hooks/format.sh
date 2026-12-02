#!/usr/bin/env bash
# PostToolUse (Write|Edit): format the edited Python file with ruff. Never fails the edit.
input=$(cat)
file=$(printf '%s' "$input" | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("tool_input",{}).get("file_path",""))
except Exception: print("")' 2>/dev/null)
case "$file" in
  *.py|*.pyi) ;;
  *) exit 0 ;;
esac
[ -f "$file" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}/backend" || exit 0
uv run --frozen -q ruff check --fix -q "$file" >/dev/null 2>&1
uv run --frozen -q ruff format -q "$file" >/dev/null 2>&1
exit 0
