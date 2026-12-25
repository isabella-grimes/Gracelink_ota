#!/usr/bin/env bash
# Deploy or update GraceLink on this server: get the latest code, rebuild, restart.
#   ./deploy.sh            fast-forward main from origin/main, build and start
#   ./deploy.sh --no-pull  build and start what is checked out
set -euo pipefail
cd "$(dirname "$0")"

[[ -f .env ]] || { echo "No .env yet: run ./setup.sh <domain> first."; exit 1; }
command -v docker >/dev/null || { echo "Docker is not installed. See README.md in this folder."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The Docker Compose plugin is missing (docker compose)."; exit 1; }

if [[ "${1:-}" != "--no-pull" ]] && git -C ../.. rev-parse --git-dir >/dev/null 2>&1; then
  echo "Getting the latest code..."
  # run git as the owner of the checkout (git refuses a repository owned by someone else, e.g. under sudo)
  owner="$(stat -c %U ../.. 2>/dev/null || echo "$USER")"
  repo() { if [[ $EUID -eq 0 && "$owner" != root ]]; then sudo -u "$owner" git -C ../.. "$@"; else git -C ../.. "$@"; fi; }
  [[ "$(repo branch --show-current)" == main ]] || { echo "Select main before deploying, or use --no-pull for an intentional local build."; exit 1; }
  repo fetch origin main
  repo merge --ff-only FETCH_HEAD
  [[ "$(repo rev-parse HEAD)" == "$(repo rev-parse FETCH_HEAD)" ]] || { echo "Local main is ahead of origin/main. Review it before deploying."; exit 1; }
fi

echo "Building and starting (the first build takes a few minutes)..."
docker compose build --pull
CADDYFILE_HASH="$(sha256sum Caddyfile | cut -c1-16)" # a changed Caddyfile restarts Caddy (see compose.yml)
export CADDYFILE_HASH
docker compose up -d --remove-orphans

echo -n "Waiting for the API"
for _ in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || true)"
  if [[ "$status" == healthy ]]; then echo " ok"; break; fi
  echo -n "."; sleep 2
done
[[ "${status:-}" == healthy ]] || { echo; echo "The API did not become healthy. Logs:"; docker compose logs --tail 60 api; exit 1; }

docker image prune -f >/dev/null || true
site="$(grep -E '^PUBLIC_SITE_URL=' .env | cut -d= -f2-)"
echo
echo "GraceLink is running: $site  (admin: $site/admin/)"
echo "The site rebuilds itself with the latest content in about a minute. Logs: docker compose logs -f"
