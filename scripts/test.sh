#!/usr/bin/env bash
# Backend tests and lint, in containers, on a throwaway database. Needs only Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
export POSTGRES_PASSWORD=southerly-local
compose=(docker compose -p southerly-test --env-file /dev/null)
cleanup() { "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1; }
trap cleanup EXIT
cleanup || true
docker build -q --target test -t southerly-backend-test backend >/dev/null
"${compose[@]}" up -d --wait db 2>/dev/null
run() {
  docker run --rm --network southerly-test_default \
    -e DATABASE_URL="postgresql+psycopg://southerly:southerly-local@db:5432/southerly" \
    southerly-backend-test "$@"
}
run ruff check --no-cache .
run ruff format --no-cache --check .
run pytest "$@"
