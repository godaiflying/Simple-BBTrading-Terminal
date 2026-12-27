#!/usr/bin/env bash
# Web lint, type check and Jest tests, then browser tests and an endpoint check against a throwaway copy
# of the whole app, on its own port and database. Your own paper account is never touched. Needs Docker,
# Node 22 and Google Chrome.
set -euo pipefail
cd "$(dirname "$0")/.."

# Quick checks first, side by side, so a mistake shows before the slow build.
(
  cd web
  [ -d node_modules ] || npm ci --no-audit --no-fund
  npm run -s lint &
  lint=$!
  npm run -s typecheck &
  types=$!
  failed=0
  npm test --silent || failed=1
  wait "$lint" || failed=1
  wait "$types" || failed=1
  exit "$failed"
)

export WEB_PORT="${E2E_PORT:-3199}" POSTGRES_PASSWORD=southerly-local
results="$PWD/web/test-results"
# Full paths: this script is in web/ by the time it cleans up.
compose=(docker compose -f "$PWD/compose.yaml" -f "$PWD/compose.e2e.yaml" -p southerly-e2e --env-file /dev/null)
cleanup() { "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1; }
finish() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    # The logs disappear with the containers. A file keeps them from burying the failure above.
    mkdir -p "$results"
    "${compose[@]}" logs --no-color >"$results/containers.log" 2>&1 || true
    echo "Container logs: web/test-results/containers.log" >&2
  fi
  cleanup || true
  exit "$status"
}
cleanup || true
trap finish EXIT
"${compose[@]}" --progress quiet build
"${compose[@]}" up -d --wait
cd web
E2E_PORT="$WEB_PORT" npx playwright test "$@"
# Last, so there is a finished backtest to read. Also fails if a new endpoint is not on the checker's list.
../scripts/check-endpoints.sh "http://localhost:$WEB_PORT"
