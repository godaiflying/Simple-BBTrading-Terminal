#!/usr/bin/env bash
# Browser tests against a throwaway copy of the whole app, on its own port and database.
# Your own paper account is never touched. Needs Docker, Node 22 and Google Chrome.
set -euo pipefail
cd "$(dirname "$0")/.."
export WEB_PORT="${E2E_PORT:-3199}" POSTGRES_PASSWORD=southerly-local
compose=(docker compose -p southerly-e2e --env-file /dev/null)
cleanup() { "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1; }
trap cleanup EXIT
cleanup || true
"${compose[@]}" --progress quiet build
"${compose[@]}" up -d --wait
cd web
[ -d node_modules ] || npm ci --no-audit --no-fund
npm run -s lint
npm run -s typecheck
E2E_PORT="$WEB_PORT" npx playwright test "$@"
