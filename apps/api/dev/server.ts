/**
 * Local development server (Node 22+): same Hono app, SQLite file instead of D1, memory cache.
 *   npm run dev:api   -> http://localhost:8787
 * Reads non-secret config + dev secrets from apps/api/.dev.vars (same file wrangler uses).
 */
import { serve } from '@hono/node-server';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, scheduled } from '../src/app';
import { advanceBooking } from '../src/booking';
import { createBookingMock } from './mock-booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from './node-db';

function loadDevVars(): Record<string, string> {
  const f = join(import.meta.dirname, '..', '.dev.vars');
  if (!existsSync(f)) return {};
  return Object.fromEntries(readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')]; }));
}

const vars = { ...loadDevVars(), ...process.env } as Record<string, string>;
if (!vars.ENCRYPTION_KEY) {
  console.error('Missing ENCRYPTION_KEY. Create apps/api/.dev.vars (see .dev.vars.example).');
  process.exit(1);
}
const env = { ...vars, ENVIRONMENT: vars.ENVIRONMENT || 'development' } as unknown as Env;
const db = new NodeDb(vars.SQLITE_FILE || join(import.meta.dirname, '..', 'dev.sqlite'));
const cache = new MemoryCache();
const ctx: AppContext = { db, cache, env, defer: (p) => { p.catch((e) => console.error('deferred task failed', e)); }, isDev: env.ENVIRONMENT === 'development', searches: new Map() };

const app = createApp(() => ctx);
const port = Number(vars.PORT || 8787);

// DEV_BOOKING_MOCK=true: fake Duffel + LiteAPI + Viator + Stripe on this server (/__mock/...), so direct booking can be tried end to end.
const mock = env.ENVIRONMENT === 'development' && vars.DEV_BOOKING_MOCK === 'true'
  ? createBookingMock({
      base: `http://localhost:${port}/__mock`, duffelToken: 'duffel_test_localmock', liteApiKey: vars.DEV_MOCK_LITEAPI_KEY || 'sand_localmock', viatorKey: 'viator-localmock-0001', stripeKey: 'sk_test_localmock1234',
      onPaid: (cs) => { setTimeout(() => advanceBooking(ctx, cs.client_reference_id, 'stripe').catch((e) => console.error('mock advance failed', e)), 300); },
    })
  : null;
if (mock) {
  // to see how a slow search looks: DEV_LITEAPI_PACE=1500,2500,4000,8000 (when results arrive) and DEV_LITEAPI_MORE=60 (made-up flights and hotels)
  if (vars.DEV_LITEAPI_PACE) mock.liteapi.pace = vars.DEV_LITEAPI_PACE.split(',').map(Number);
  mock.liteapi.more = Number(vars.DEV_LITEAPI_MORE || 0);
  env.DEV_DUFFEL_BASE ||= mock.duffelBase;
  env.DEV_LITEAPI_BASE ||= mock.liteApiBase;
  env.DEV_VIATOR_BASE ||= mock.viatorBase;
  env.DEV_STRIPE_BASE ||= mock.stripeBase;
  console.log('Booking mock on: Duffel token duffel_test_localmock, LiteAPI key sand_localmock (or DEV_MOCK_LITEAPI_KEY), Viator key viator-localmock-0001, Stripe key sk_test_localmock1234, any whsec_… webhook secret');
}
const handler = async (req: Request) => (mock && (await mock.handle(req))) || app.fetch(req);
serve({ fetch: handler, port }, () => console.log(`GraceLink API (dev) on http://localhost:${port}`));
setInterval(() => scheduled(ctx).catch((e) => console.error('scheduled failed', e)), 15 * 60_000);
