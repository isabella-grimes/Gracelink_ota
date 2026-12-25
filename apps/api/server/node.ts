/**
 * GraceLink on your own Linux server (Docker, see deploy/server/). The same Hono app as the
 * Cloudflare Worker, with:
 * - a SQLite file (node:sqlite) in DATA_DIR instead of D1, migrations applied at start;
 * - an in-memory cache and rate limits (one process);
 * - the 15-minute job on a timer instead of a cron trigger;
 * - outbound connections checked again when they are made, so a provider host that resolves to a
 *   private or internal address is refused even if its DNS changes after the first check;
 * - the visitor IP taken only from X-Real-IP, which Caddy sets (client headers are dropped);
 * - visitors' approximate location looked up in a database file here (geo-ip.ts), never at a service;
 * - the public site built here from the CMS into SITE_DIR, which Caddy serves: at start, every
 *   SITE_REBUILD_HOURS hours, and from the admin's "Rebuild site" button.
 *
 * Settings come from the environment (deploy/server/.env); there is no .dev.vars here.
 */
import { smtpBinding } from './mail';
import { serve } from '@hono/node-server';
import { spawn } from 'node:child_process';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Agent, setGlobalDispatcher } from 'undici';
import { isPrivateAddress } from '@gracelink/core';
import { createApp, scheduled } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { startGeo } from './geo-ip';

const vars = process.env as Record<string, string | undefined>;
const ROOT = join(import.meta.dirname, '..', '..', '..');
const PORT = Number(vars.PORT || 8787);
const DATA_DIR = vars.DATA_DIR || join(ROOT, 'data');
const SITE_DIR = vars.SITE_DIR || '';
const REBUILD_HOURS = Number(vars.SITE_REBUILD_HOURS ?? 24);

for (const k of ['ENCRYPTION_KEY', 'SETUP_TOKEN', 'IP_HASH_SALT', 'PUBLIC_SITE_URL']) {
  if (!vars[k]) { console.error(`Missing ${k}. Run deploy/server/setup.sh, or set it in deploy/server/.env.`); process.exit(1); }
}

// Outbound guard at connect time (see the header). DEV_ALLOW_PRIVATE_NETWORK=1 turns it off for tests.
if (vars.DEV_ALLOW_PRIVATE_NETWORK !== '1') {
  setGlobalDispatcher(new Agent({
    // keep provider connections open between searches and the checkout: no new TLS handshake each time
    keepAliveTimeout: 20_000,
    connect: {
      lookup(hostname: string, options: any, callback: any) {
        dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return callback(err);
          const list = addresses as unknown as LookupAddress[];
          const bad = list.find((a) => isPrivateAddress(a.address));
          if (bad || !list.length) return callback(Object.assign(new Error(`Refused: ${hostname} resolves to a private or reserved address`), { code: 'ESSRF' }));
          if (options?.all) callback(null, list);
          else callback(null, list[0].address, list[0].family);
        });
      },
    },
  }));
}

mkdirSync(DATA_DIR, { recursive: true });
const db = new NodeDb(join(DATA_DIR, 'gracelink.sqlite'));
db.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');

const env = { ...vars, EMAIL: smtpBinding(vars), ENVIRONMENT: vars.ENVIRONMENT || 'production' } as unknown as Env;

// ---------- public site build ----------
let building: Promise<{ ok: boolean; message: string }> | null = null;

function runBuild(): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('npm', ['run', 'build', '--workspace', '@gracelink/web'], {
      cwd: ROOT,
      env: { ...process.env, SITE_URL: vars.PUBLIC_SITE_URL, API_BUILD_URL: `http://127.0.0.1:${PORT}`, ASTRO_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    const keep = (b: Buffer) => { tail = (tail + b.toString()).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('close', (code) => {
      if (code !== 0) return resolve({ ok: false, message: `site build exited with ${code}: ${tail.slice(-800)}` });
      try {
        publish(join(ROOT, 'apps', 'web', 'dist'));
        resolve({ ok: true, message: `site built in ${Math.round((Date.now() - started) / 1000)} s` });
      } catch (e) {
        resolve({ ok: false, message: `publishing the site failed: ${(e as Error).message}` });
      }
    });
  });
}

/** Copy a finished build into SITE_DIR/builds/<time> and switch SITE_DIR/current to it in one step. */
function publish(dist: string) {
  const builds = join(SITE_DIR, 'builds');
  mkdirSync(builds, { recursive: true });
  const name = new Date().toISOString().replace(/[:.]/g, '-');
  cpSync(dist, join(builds, name), { recursive: true });
  const tmp = join(SITE_DIR, `.current-${process.pid}`);
  rmSync(tmp, { force: true });
  symlinkSync(join('builds', name), tmp);
  renameSync(tmp, join(SITE_DIR, 'current'));
  for (const old of readdirSync(builds).sort().slice(0, -2)) rmSync(join(builds, old), { recursive: true, force: true });
}

function rebuildSite(): Promise<{ ok: boolean; message: string }> {
  if (!building) {
    building = runBuild().then((r) => { console.log(r.ok ? r.message : `site build failed: ${r.message}`); return r; }).finally(() => { building = null; });
  }
  return building;
}

const ctx: AppContext = {
  db,
  cache: new MemoryCache(),
  env,
  defer: (p) => { p.catch((e) => console.error('deferred task failed', e)); },
  isDev: env.ENVIRONMENT === 'development',
  searches: new Map(),
  rebuildSite: SITE_DIR ? rebuildSite : undefined,
};

if (!/^(off|0|false|no)$/i.test(vars.GEOIP || '')) startGeo(DATA_DIR, (lookup) => { ctx.geo = lookup; });

const app = createApp(() => ctx);

serve({
  port: PORT,
  hostname: vars.HOST || '0.0.0.0',
  fetch(req: Request) {
    // Only Caddy reaches this port; it sets X-Real-IP to the visitor's address. Anything the visitor
    // sent in these headers is dropped, so rate limits and click logs can't be spoofed.
    const real = req.headers.get('x-real-ip');
    for (const h of ['cf-connecting-ip', 'cf-ipcountry', 'x-forwarded-for']) req.headers.delete(h);
    if (real) req.headers.set('cf-connecting-ip', real);
    return app.fetch(req);
  },
}, () => {
  console.log(`GraceLink API on :${PORT} (${env.ENVIRONMENT}), database ${join(DATA_DIR, 'gracelink.sqlite')}`);
  if (!SITE_DIR) return;
  // First start: publish the build that ships in the image, so the site is up at once,
  // then rebuild with the live content.
  const baked = join(ROOT, 'apps', 'web', 'dist');
  if (!existsSync(join(SITE_DIR, 'current')) && existsSync(baked)) {
    try { publish(baked); console.log('published the site that ships with this version'); } catch (e) { console.error('could not publish the bundled site', e); }
  }
  rebuildSite();
  if (REBUILD_HOURS > 0) setInterval(rebuildSite, REBUILD_HOURS * 3600_000);
});

setInterval(() => scheduled(ctx).catch((e) => console.error('scheduled job failed', e)), 15 * 60_000);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => { try { db.raw.close(); } catch { /* already closed */ } process.exit(0); });
}
