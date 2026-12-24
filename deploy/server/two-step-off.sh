#!/usr/bin/env bash
# Lost phone and no recovery codes left? Turns two-step login off for one admin, who can then sign in
# with the password and set it up again.
#   sudo ./two-step-off.sh name@example.com
set -euo pipefail
cd "$(dirname "$0")"
[[ $# -eq 1 ]] || { echo "Usage: sudo $0 <the admin's email address>"; exit 1; }
docker compose exec -T api node --experimental-sqlite --disable-warning=ExperimentalWarning --import tsx apps/api/server/two-step-off.ts "$1"
