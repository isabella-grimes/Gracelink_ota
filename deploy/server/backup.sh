#!/usr/bin/env bash
# Copy the database to deploy/server/backups/ (safe while the site is running).
# Also keep a copy of .env somewhere safe: the database's partner keys need its ENCRYPTION_KEY.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups
name="gracelink-$(date -u +%Y%m%d-%H%M%S).sqlite"
docker compose exec -T api node --experimental-sqlite --disable-warning=ExperimentalWarning -e "
  const { DatabaseSync } = require('node:sqlite');
  new DatabaseSync('/data/gracelink.sqlite').exec(\"VACUUM INTO '/data/$name'\");"
docker compose cp "api:/data/$name" "backups/$name.partial"
docker compose exec -T api rm -f "/data/$name"
chmod 600 "backups/$name.partial"
docker compose exec -T api node --experimental-sqlite deploy/server/verify-backup.mjs - < "backups/$name.partial"
mv "backups/$name.partial" "backups/$name"
echo "Saved backups/$name"
# keep the 14 newest
ls -1t backups/gracelink-*.sqlite 2>/dev/null | tail -n +15 | xargs -r rm -f
