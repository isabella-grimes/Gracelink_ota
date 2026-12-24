#!/usr/bin/env bash
# Install GraceLink on a Linux server in one command (Ubuntu or Debian; other Linux with Docker works too).
#
#   sudo deploy/server/install.sh test.gracelinktravel.com --test
#
#   <domain>               the address of this server, e.g. test.gracelinktravel.com (its DNS A record
#                          must point at this server)
#   --test                 a development/test server: kept out of search engines
#   --behind-proxy [port]  another web server here already uses ports 80/443 (chosen automatically when
#                          they are taken); GraceLink then listens on 127.0.0.1:<port>, default 8080
#
# It installs Docker if it is missing, writes deploy/server/.env with new secrets (only the first time),
# builds and starts GraceLink, and adds a daily database back-up. Running it again is safe: it keeps
# .env and the database and just rebuilds. For later updates use deploy/server/deploy.sh.
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" || "$DOMAIN" == -* ]]; then
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1
fi
shift
ARGS=("$@")
want_proxy=0; for a in "${ARGS[@]}"; do [[ "$a" == --behind-proxy ]] && want_proxy=1; done

if [[ $EUID -ne 0 ]] && ! docker info >/dev/null 2>&1; then
  echo "Run this with sudo (it may need to install Docker and start containers)."; exit 1
fi

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# 1. Docker
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker (official install script from get.docker.com)..."
  command -v curl >/dev/null || { apt-get update -qq && apt-get install -y -qq curl ca-certificates; }
  tmp="$(mktemp)"; curl -fsSL https://get.docker.com -o "$tmp"; sh "$tmp"; rm -f "$tmp"
  systemctl enable --now docker >/dev/null 2>&1 || true
fi
docker compose version >/dev/null 2>&1 || { echo "Docker Compose is still missing; install the docker-compose-plugin package."; exit 1; }

# 2. Settings (.env), first time only
if [[ ! -f .env ]]; then
  if [[ $want_proxy == 0 ]] && command -v ss >/dev/null 2>&1 && ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    say "Ports 80/443 are already used by another web server here, so GraceLink will sit behind it (127.0.0.1:8080)."
    ARGS+=(--behind-proxy 8080)
  fi
  say "Writing settings..."
  ./setup.sh "$DOMAIN" "${ARGS[@]}"
else
  say "Keeping the existing settings in $(pwd)/.env"
fi

# 3. DNS check (a warning only: the HTTPS certificate is fetched again once DNS is right)
public_ip="$(curl -fsS --max-time 5 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)"
dns_ip="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
if [[ -n "$public_ip" && "$dns_ip" != "$public_ip" ]]; then
  say "Note: $DOMAIN points to ${dns_ip:-nothing yet}, but this server's address is $public_ip."
  echo "Add a DNS A record: $DOMAIN -> $public_ip (on Cloudflare: 'DNS only', grey cloud). HTTPS starts working once it does."
fi

# 4. Build and start
./deploy.sh --no-pull

# 5. Daily back-up at 03:15 (keeps the newest 14 copies in deploy/server/backups)
if [[ $EUID -eq 0 ]] && command -v crontab >/dev/null 2>&1; then
  line="15 3 * * * $(pwd)/backup.sh >/dev/null 2>&1"
  if ! crontab -l 2>/dev/null | grep -qF "$(pwd)/backup.sh"; then
    (crontab -l 2>/dev/null; echo "$line") | crontab -
    echo "Added a daily database back-up (03:15) to root's crontab."
  fi
fi

site="$(grep -E '^PUBLIC_SITE_URL=' .env | cut -d= -f2-)"
token="$(grep -E '^SETUP_TOKEN=' .env | cut -d= -f2-)"
ipline=""
[[ -n "$public_ip" ]] && ipline="4. If a supplier only accepts calls from known IP addresses, give them this server's address: $public_ip"
say "Done. Next steps"
cat <<TXT
1. Open $site/admin/ and create the super admin with this one-time setup token:
     $token
2. Keep a copy of $(pwd)/.env somewhere safe. Its ENCRYPTION_KEY unlocks every API key you save in the admin.
3. Connect your APIs in the admin panel (keys are saved encrypted, never in files):
     - Flights you sell yourself: Booking suppliers -> Duffel (a duffel_test_ token for testing)
     - Card payments: Payments -> Stripe test keys; Stripe webhook URL: $site/api/payments/stripe/webhook
     - Referral partners (LiteAPI, Viator, GetYourGuide): Partner APIs -> Connect
     - Travelpayouts widgets: Content -> Official partners
     - Any other flight, hotel or travel API: Partner APIs -> Any other API
$ipline

Update later:  sudo $(pwd)/deploy.sh      Logs:  cd $(pwd) && docker compose logs -f
TXT
