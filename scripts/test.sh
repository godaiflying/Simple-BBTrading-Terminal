#!/usr/bin/env bash
# Backend lint, type check, import rules and tests, in containers, on a throwaway database.
# Needs only Docker. The coverage checks apply to full runs, not when you pass pytest arguments.
set -euo pipefail
cd "$(dirname "$0")/.."
export POSTGRES_PASSWORD=southerly-local
compose=(docker compose -p southerly-test --env-file /dev/null)
static_log="$(mktemp)"
cleanup() { "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1; }
# shellcheck disable=SC2329 # called by the trap
finish() {
  local status=$?
  cleanup || true
  rm -f "$static_log"
  exit "$status"
}
cleanup || true
trap finish EXIT
docker build -q --target test -t southerly-backend-test backend >/dev/null

# These need no database, so they run beside the tests. Every tool runs, even after one fails.
docker run --rm southerly-backend-test sh -c '
  failed=0
  ruff check --no-cache . || failed=1
  ruff format --no-cache --check . || failed=1
  mypy --cache-dir=/dev/null || failed=1
  lint-imports --no-cache || failed=1
  exit $failed
' >"$static_log" 2>&1 &
static=$!

failed=0
"${compose[@]}" up -d --wait db 2>/dev/null
[ $# -gt 0 ] || set -- --cov --cov-report=term --cov-report=json:/tmp/coverage.json
docker run --rm --network southerly-test_default \
  -e DATABASE_URL="postgresql+psycopg://southerly:southerly-local@db:5432/southerly" \
  southerly-backend-test sh -c '
    failed=0
    pytest "$@" || failed=1
    [ ! -f /tmp/coverage.json ] || python check_functions.py /tmp/coverage.json || failed=1
    exit $failed
  ' pytest "$@" || failed=1
wait "$static" || failed=1
cat "$static_log"
exit "$failed"
