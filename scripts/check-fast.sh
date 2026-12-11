#!/usr/bin/env bash
# Seconds: lint (zero warnings) and strict typecheck.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/frontend"
[ -d node_modules ] || npm ci --silent
npm run --silent lint
npm run --silent typecheck
