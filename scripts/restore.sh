#!/usr/bin/env bash
# Replaces the app's database with a backup. The current one is backed up first.
set -euo pipefail
file="$(cd "$(dirname "${1:?Usage: scripts/restore.sh backups/<file>.dump}")" && pwd)/$(basename "$1")"
[ -s "$file" ] || { echo "No backup at $file" >&2; exit 1; }
cd "$(dirname "$0")/.."
docker compose exec -T db pg_restore --list <"$file" >/dev/null || { echo "That file is not a backup" >&2; exit 1; }
scripts/backup.sh
docker compose stop web api worker
docker compose exec -T db dropdb -U southerly --force southerly
docker compose exec -T db createdb -U southerly southerly
docker compose exec -T db pg_restore -U southerly -d southerly --no-owner --exit-on-error <"$file"
# Applies any newer migrations, then starts everything again.
docker compose up -d --wait
echo "Restored $file"
