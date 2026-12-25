# GraceLink on your own server

This runs the whole platform on one Linux server (a VPS, like the one behind labayak.com):
- the public site
- the admin panel
- the API
- the database

It's an alternative to Cloudflare; the code is the same.

Two containers do the work:

| Container | What it does |
| --- | --- |
| `api` | The GraceLink backend (the same app as the Cloudflare Worker) with its SQLite database. It also builds the public site from the CMS content: when it starts, every 24 hours, and when you press **Rebuild site** in the admin. |
| `web` | [Caddy](https://caddyserver.com). It serves the site and admin, sends `/api/*` to the backend, and gets and renews the HTTPS certificate. |

Data lives in Docker volumes and survives updates and restarts:
- `data`: the database
- `site`: the built site
- `caddy_data`: the certificates

## Quick start: a test server in one command

For development and testing, use a subdomain such as `test.gracelinktravel.com`. Your current website on gracelinktravel.com is not touched.

1. **DNS:** add an A record `test` → your server's IP address. gracelinktravel.com's DNS is on Cloudflare: Cloudflare dashboard → gracelinktravel.com → DNS → Add record, type A, name `test`, proxy status **DNS only** (grey cloud).
2. **On the server** (Ubuntu or Debian, as a user with sudo):

   ```bash
   git clone --branch main https://github.com/isabella-grimes/Gracelink_ota.git
   cd Gracelink_ota
   sudo deploy/server/install.sh test.gracelinktravel.com --test
   ```

   The installer:
   - installs Docker if it is missing;
   - writes `deploy/server/.env` with new secrets (the first time only);
   - notices when another web server already uses ports 80/443 (like labayak's) and then sits behind it;
   - warns if the DNS record doesn't point at the server yet;
   - builds and starts GraceLink, and adds a daily database back-up.

   It ends by printing the admin address, the one-time setup token and the server's public IP address. Running it again is safe: settings and data are kept.
3. **Admin:** open `https://test.gracelinktravel.com/admin/`, enter the setup token and create your super admin account.
4. **Connect your APIs:** see [Connecting your flight and hotel APIs](#connecting-your-flight-and-hotel-apis) below.

`--test` keeps the server out of search engines. For the real site later, run the same installer on the production server without `--test`, with your real domain.

## What you need

- A Linux server with Docker and the Compose plugin. On Ubuntu, follow the official steps at https://docs.docker.com/engine/install/ubuntu/. `docker compose version` should work.
- The repository on the server: `git clone --branch main https://github.com/isabella-grimes/Gracelink_ota.git`. The repository is public, so no key is needed. If you make it private later, use a deploy key.
- At least 2 GB of RAM (or 1 GB plus swap) and 5 GB of free disk. The first build downloads Node packages and builds the site.
- Ports 80 and 443 open to the internet (unless another web server on the machine already handles them).
- Outgoing HTTPS allowed, so the server can reach your partner APIs, Duffel, LiteAPI and Stripe.

The installer below sets up Docker itself; the manual steps follow after it.

## Install

The steps below are what `install.sh` does, for setting up by hand.

### A. The server only runs GraceLink (Caddy here handles HTTPS)

```bash
cd Gracelink_ota/deploy/server
./setup.sh gracelinktravel.com
```

Point the domain's DNS A record at the server's IP. If the domain is on Cloudflare, use **DNS only** (grey cloud), as labayak.com does. Then:

```bash
./deploy.sh
```

Ports 80 and 443 must be open in the server's firewall.

### B. The server already has a reverse proxy (like labayak's Caddy)

labayak.com's server already answers on ports 80 and 443 with Caddy. GraceLink then listens only on `127.0.0.1:8080`, and the existing Caddy forwards the domain to it:

```bash
cd Gracelink_ota/deploy/server
./setup.sh gracelinktravel.com --behind-proxy 8080
./deploy.sh
```

Then add this to the existing Caddyfile and reload that Caddy (`caddy reload`, or `docker exec <caddy> caddy reload --config /etc/caddy/Caddyfile`):

```
gracelinktravel.com {
    reverse_proxy 127.0.0.1:8080
}
```

If that Caddy itself runs in Docker, `127.0.0.1` means its own container. In that case, connect it to GraceLink's network with `docker network connect gracelink_default <caddy container>` and use `reverse_proxy gracelink-web-1:80`.

### First sign-in

`setup.sh` prints a one-time setup token; it is also `SETUP_TOKEN` in `.env`.
1. Open `https://<your domain>/admin/`.
2. Enter the token, your email and a password to create the super admin.
3. Open **My account** at the bottom of the menu and set up your authenticator app (two-step login).
4. Continue with "First configuration in the admin panel" in the main README.

Add `--test` to `setup.sh` for a test server: every page then gets `noindex`, and `robots.txt` blocks search engines.

## Connecting your flight and hotel APIs

Everything is done in the admin panel, with no code and no redeploy. Keys are stored encrypted in the database, shown masked, and never sent to the browser or written to files.

| What | Where in the admin | For testing |
| --- | --- | --- |
| Flights you sell and ticket yourself | **Booking suppliers → Duffel** | An access token starting `duffel_test_` books test flights only |
| Hotels and flights you sell yourself through LiteAPI | **Booking suppliers → LiteAPI** | A key starting `sand_` uses the sandbox; one key covers both |
| Card payments for those bookings | **Payments** (super admin) | Stripe **test** keys (`sk_test_…`). In Stripe → Developers → Webhooks, add `https://<your domain>/api/payments/stripe/webhook` with the events listed on the Payments page |
| Any flight, hotel, car, tour, insurance, eSIM or transfer API (REST, GraphQL, JSON or XML) | **All connectors → + New connector**, or **Hotel APIs** | Choose environment "sandbox" and the partner's sandbox address |
| Referral partners: LiteAPI, Viator, GetYourGuide | **Partner APIs → Connect** | Your key; LiteAPI and Viator have test keys or a test environment |
| Travelpayouts widgets and banners | **Content → Official partners** | Paste the code from Travelpayouts, then **Save** and **Rebuild site** |

For each new API, the wizard asks for the address, sign-in method, the search request, and which response fields are the price, airline or hotel, times and booking link. **Test request** shows the partner's raw answer next to GraceLink's reading of it before you switch it on. The main README has a full example ("Adding a new API from the admin panel").

Things to know about your server:
- **IP allow-lists:** many suppliers (GDS, consolidators, bed banks) only accept calls from known IP addresses. Give them the server address the installer printed.
- **Public addresses only:** for safety, GraceLink refuses to call private or internal network addresses (`10.x`, `192.168.x`, `localhost`, and the like). An API must be reachable on a public HTTPS address.
- **Booking emails** require SMTP on this server. See the configuration below.
- **Visitors' locations:** at the first start the server downloads a free location database (DB-IP City Lite, about 60 MB, then once a month). It takes about 130 MB of disk and up to 180 MB of memory. Backups leave it out. `GEOIP=off` in `.env` switches it off.
- **Real visitor addresses:** if you put Cloudflare's proxy (orange cloud) or another proxy in front, set `TRUSTED_PROXIES` to its address ranges, otherwise the log shows the proxy's address for everyone.
- **Stripe needs a real certificate:** the webhook only works on a domain with a valid HTTPS certificate, which Caddy gets once the DNS record points at the server.

## Everyday use

| Task | Command (in `deploy/server`) |
| --- | --- |
| Update to the latest code | `sudo ./deploy.sh` (pulls, rebuilds, restarts; the database is kept) |
| Status | `docker compose ps` |
| Logs | `docker compose logs -f` (or `logs -f api`) |
| Back up the database | `./backup.sh` → `backups/gracelink-<time>.sqlite` (keeps the newest 14) |
| An admin lost their phone and has no recovery codes | `sudo ./two-step-off.sh name@example.com` (turns two-step login off for that person; they sign in with the password and set it up again) |
| Restart | `docker compose restart` |
| Stop | `docker compose down` (data stays; `down -v` would delete it) |

The installer adds `backup.sh` to root's crontab (daily at 03:15). If you set up by hand, add it yourself, for example `15 3 * * * /path/to/Gracelink_ota/deploy/server/backup.sh`. Copy `backups/` off the server regularly.

**Keep a safe copy of `.env`.** Its `ENCRYPTION_KEY` encrypts every partner key saved in the admin. A backup of the database can't be used without it, and `setup.sh` never overwrites an existing `.env`.

## Settings (`.env`)

| Variable | Meaning |
| --- | --- |
| `COMPOSE_FILE` | `compose.yml:compose.standalone.yml` (ports 80/443) or `compose.yml:compose.behind-proxy.yml` (127.0.0.1:`WEB_PORT`) |
| `SITE_ADDRESS` | Your domain in mode A (comma-separate more names, e.g. `gracelinktravel.com, www.gracelinktravel.com`); `:80` in mode B |
| `GEOIP` | `off` = do not download the location database, so the visitor log shows no places |
| `WEB_PORT`, `TRUSTED_PROXIES` | Mode B: the local port, and which proxies may pass on the visitor's IP (`private_ranges`) |
| `PUBLIC_SITE_URL` | The address visitors use; used in redirects, postback links, the sitemap and canonical URLs |
| `SITE_REBUILD_HOURS` | How often the site is rebuilt from the CMS (default 24; 0 = only from the admin button) |
| `SITE_NOINDEX` | `1` for a test server |
| `ENCRYPTION_KEY`, `SETUP_TOKEN`, `IP_HASH_SALT` | Secrets written by `setup.sh`; never commit them |

After changing `.env`, run `docker compose up -d`.

## How it differs from Cloudflare

| | Cloudflare | Your server |
| --- | --- | --- |
| **Database** | D1 | A SQLite file. Migrations are applied when the API starts, and back-ups are your job (`backup.sh`). |
| **Cache and rate limits** | Kept by Cloudflare | Kept in the API's memory. They reset on restart, which is fine for one server. |
| **Visitor IP** | Read from Cloudflare's headers | Comes only from Caddy (`X-Real-IP`). Headers a visitor sends are dropped, so rate limits and click logs can't be spoofed. If you later turn on Cloudflare's proxy (orange cloud) in front, every visitor will show up with a Cloudflare address. |
| **Connections to partners** | Checked when added | Also checked by the server at the moment it connects. A partner address that resolves to a private or internal network address is refused, even if its DNS changes after it was added. |
| **Site rebuilds** | A Pages deploy hook | The server rebuilds the site itself, with no hook to set up. Admin → Settings → Site rebuild shows this. |

## Phase 1 rollout

Use a clean checkout of `main`. Check the current branch with `git branch --show-current` before installing. The normal update command refuses a different branch or a local commit ahead of the remote. The explicit `--no-pull` option builds the checked-out revision, including for staging.

Before updating, save the current database and encryption key separately. Node applies migration 0014 at startup. For Workers apply D1 migrations before publishing the API. The migration preserves existing records and invoice numbers. New sandbox documents use independent TEST- sequences. Reports, invoices, journals and booking lists show live records by default. Use the Live / Test switch at the top of the sales pages to see bookings made with test keys (API requests: `mode=test`). A dash for card fees and net margin means a settlement currency is different or unknown. Reconcile those fees using the journal.

### Booking email and monitoring

Set `SMTP_HOST`, `SMTP_PORT`, `EMAIL_FROM` and, for authenticated delivery, `SMTP_USER` and `SMTP_PASSWORD` in the private server .env. Use 465 for implicit TLS or 587 for required STARTTLS. Recreate the API container with `docker compose up -d --force-recreate api`. Without SMTP the server records unsent mail in booking history. Use a test recipient to verify delivery. Configured email failures retry up to four times on the scheduled job. The booking's history shows why a delivery failed; resolve the cause and resend from the booking. Incomplete SMTP settings switch emails off (see `docker compose logs api`) and never stop the server.

Set `OPS_EMAIL` for hourly summary alerts about live bookings requiring attention, orders stalled for 30 minutes and, once each, customer emails that could not be delivered. The scheduled job also logs counts. Monitor container health and logs separately because SMTP outages can prevent alerts.

### Backups and recovery

Each new backup is restored to an isolated temporary copy and checked for SQLite integrity, foreign keys and essential tables before rotation. For a manual drill run `docker compose exec -T api node --experimental-sqlite deploy/server/verify-backup.mjs - < backups/NAME.sqlite` with the actual filename. This does not check encryption keys or external accounts. Verify decryption on an isolated staging server before relying on an off-site backup.

### Checkout verification

Keep provider sandbox and Stripe test keys together in staging. Test a price change, a repeated submit, a captured payment, an interrupted order, cancellation, refund, delivery and report totals before enabling live selling. Web checkout uses an Idempotency-Key for retries of an unchanged form. API clients should supply a fresh random 32–96 character URL-safe key per attempt and reuse it only for an identical retry. Responses including access tokens are encrypted for 31 minutes and purged on the next scheduled cleanup. A start that failed, was refused or whose price hold ran out can be tried again at once with the same key: nothing is charged while a checkout is started.
