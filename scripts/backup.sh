#!/usr/bin/env bash
# Saves the app's database to backups/. Restore with scripts/restore.sh <file>.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
file="backups/southerly-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db pg_dump -U southerly -Fc southerly >"$file.partial"
mv "$file.partial" "$file"
echo "Saved $file"
