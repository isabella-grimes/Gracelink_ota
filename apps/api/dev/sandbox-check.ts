/** Isolated checks only. No production database, live keys or supplier orders. Stripe test writes require --stripe-payment. */
import { randomBytes } from 'node:crypto';
import type { SearchQuery } from '@gracelink/core';
import { NodeDb } from './node-db';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { buildAdapter } from '../src/repo';
import { makeContext } from '../src/search';
import { checkTestPayment } from './stripe-sandbox';
import { stripeKeyMode, STRIPE_SECRETS } from '../src/stripe';
import { setAppSecret } from '../src/app-secrets';

const db = new NodeDb();
const pending: Promise<unknown>[] = [];
const app: AppContext = {
  db, cache: new MemoryCache(), isDev: false, defer: promise => { pending.push(promise); },
  env: { ENCRYPTION_KEY: randomBytes(32).toString('base64') } as Env,
};
const date = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const base = { departDate: date(45), adults: 2, children: 0, infants: 0, currency: 'GBP', locale: 'en', country: 'GB' } as const;
const flight: SearchQuery = { ...base, category: 'flights', origin: 'LHR', destination: 'JFK', tripType: 'oneway', cabin: 'economy' };
const results: Record<string, string> = {};
async function check(name: string, variable: string, accept: (v: string) => boolean, run: (v: string) => Promise<string>) {
  const key = process.env[variable]?.trim();
  if (!key) { results[name] = 'MISSING ' + variable; return; }
  if (!accept(key)) { results[name] = 'BLOCKED unexpected credential type'; return; }
  // Supplier errors can contain request details. Output controlled diagnostics only.
  try { results[name] = await run(key); } catch { results[name] = 'FAILED request or response validation'; }
}
function supplier(builtin: string, query: SearchQuery) {
  return async (key: string) => {
    const adapter = buildAdapter({ id: 'sandbox_' + builtin, kind: 'builtin', builtin,
      definition: JSON.stringify(builtin === 'viator' ? { environment: 'sandbox' } : {}) });
    const context = makeContext(app, adapter, builtin === 'duffel' ? { access_token: key } : { api_key: key }, { noBodies: true });
    if (!(await adapter.healthCheck(context)).ok) return 'FAILED health or permissions';
    if (!adapter.supports(query)) return 'FAILED unsupported fixture';
    const { offers, providerError } = adapter.normalize(await adapter.search(query, context), query);
    if (providerError || !offers.length) return 'INCONCLUSIVE no usable inventory';
    if (!offers.every(o => o.direct?.test_mode === true)) return 'BLOCKED unverified supplier mode';
    return 'PASS health and sandbox search (' + offers.length + ' offers)';
  };
}
const lite = (key: string) => /^sand(box)?_/.test(key);
await check('Duffel', 'DUFFEL_TEST_TOKEN', k => k.startsWith('duffel_test_'), supplier('duffel', flight));
await check('LiteAPI flights', 'LITEAPI_SANDBOX_KEY', lite, supplier('liteapi_flights', flight));
await check('LiteAPI hotels', 'LITEAPI_SANDBOX_KEY', lite, supplier('liteapi_hotels',
  { ...base, category: 'hotels', rooms: 1, location: 'Dubai', destination: 'DXB', returnDate: date(48) }));
// Viator has no reliable key prefix. The adapter is pinned to the sandbox host above.
await check('Viator', 'VIATOR_SANDBOX_KEY', () => true, supplier('viator', { ...base, category: 'tours', location: 'London' }));
await check('Stripe', 'STRIPE_TEST_KEY', k => stripeKeyMode(k) === 'test', async key => {
  await setAppSecret(app, STRIPE_SECRETS.secretKey, key, 'sandbox-check');
  return checkTestPayment(app, process.argv.includes('--stripe-payment'));
});
await Promise.allSettled(pending);
db.raw.close();
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2));
if (Object.values(results).some(v => !v.startsWith('PASS'))) process.exitCode = 1;
