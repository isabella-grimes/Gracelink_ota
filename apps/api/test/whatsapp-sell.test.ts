/**
 * Supplier flights and hotels (LiteAPI) while they cannot be paid on the site: they are still shown,
 * and the traveller sends the choice to the team on WhatsApp.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const LIVE = 'prod_test_key_123456', SANDBOX = 'sand_test_key_123456';
const mocks = Object.fromEntries([LIVE, SANDBOX].map((k) => [k, createBookingMock({ base: 'https://mock.test', liteApiKey: k, stripeKey: 'sk_test_unused000000' })]));
let key = LIVE;
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  if (!/^(api|book)\.liteapi\.travel$/.test(u.hostname)) throw new Error(`unexpected host ${u.hostname}`);
  return (await mocks[key].handle(new Request('https://mock.test/liteapi' + u.pathname + u.search, { method: init.method, headers: init.headers, body: init.body })))!;
}) as typeof fetch;

let auth = { cookie: '', csrf: '' }, ip = 1;
async function call(method: string, path: string, body?: unknown, admin = true) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(++ip % 200) + 20}`, ...(admin ? { cookie: auth.cookie, 'x-csrf-token': auth.csrf } : {}) };
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  while (pending.length) await Promise.all(pending.splice(0));
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const IN = future(40), OUT = future(43);
const hotels = (over: object = {}) => call('POST', '/api/search', { category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: IN, returnDate: OUT, adults: 2, rooms: 1, currency: 'GBP', ...over }, false);
const flights = (over: object = {}) => call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: IN, returnDate: OUT, adults: 1, currency: 'GBP', ...over }, false);
const setKey = async (k: string) => { key = k; for (const id of ['liteapi_hotels_main', 'liteapi_flights_main']) expect((await call('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: k })).status).toBe(200); ctx.cache = new MemoryCache(); };
const go = async (s: any, o: any) => { const r = await call('GET', `/api/go/${s.json.search_id}/${o.id}`, undefined, false); return { status: r.status, url: new URL(r.headers.get('location')!) }; };
const requests = async () => (await call('GET', '/api/admin/clicks?channel=whatsapp')).json.clicks;

beforeAll(async () => {
  const PW = 'correct horse battery staple';
  await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: PW });
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@gracelink.example', password: PW }) });
  auth = { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: ((await r.json()) as any).csrfToken };
  await setKey(LIVE);
  for (const id of ['liteapi_hotels_main', 'liteapi_flights_main']) expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
  const { setup } = (await call('GET', '/api/admin/selling')).json;
  expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: false, defaultMarkup: { ...setup.defaultMarkup, percent: 10 } })).status).toBe(200);
});

describe('LiteAPI while online booking is off', () => {
  it('shows flights with a WhatsApp button, the markup included and no supplier cost', async () => {
    const s = await flights();
    expect(s.status).toBe(200);
    expect(s.json.offers.length).toBeGreaterThan(0);
    expect(s.json.providers[0].count).toBeGreaterThanOrEqual(s.json.offers.length);
    for (const o of s.json.offers) { expect(o.own_booking.kind).toBe('team'); expect(o.direct).toBeUndefined(); }
    expect(s.text).not.toMatch(/_supplier|supplier_amount|markup_minor/);
    // no way round the switch: the checkout stays closed
    expect((await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${s.json.offers[0].id}`, undefined, false)).status).toBe(503);
  });

  it('opens WhatsApp with the flight, and lists the request with the cost for the team only', async () => {
    const s = await flights();
    const o = s.json.offers[0];
    const { status, url } = await go(s, o);
    expect(status).toBe(302);
    expect(url.origin + url.pathname).toBe('https://wa.me/966536652276');
    const text = url.searchParams.get('text')!;
    const [r] = await requests();
    expect(text).toContain('LHR → JED');
    expect(text).toContain(`GBP ${Math.round(o.display_price).toLocaleString('en-US')} (total)`);
    expect(text).toContain(r.reference);
    expect(r).toMatchObject({ connector_id: 'liteapi_flights_main', lead_status: 'new', details: { kind: 'team', category: 'flights', origin: 'LHR', destination: 'JED', cost_currency: 'GBP' } });
    expect(r.details.cost).toBeGreaterThan(0);
    expect(r.details.cost).toBeLessThan(o.price);
    expect(text).not.toContain(String(r.details.cost));
  });

  it('does the same for hotels, in English and Arabic', async () => {
    const s = await hotels();
    const o = s.json.offers.find((x: any) => x.hotel_name === 'Mock Marina Suites');
    expect(o.own_booking).toMatchObject({ kind: 'team' });
    const text = (await go(s, o)).url.searchParams.get('text')!;
    expect(text).toContain('I would like to book this hotel');
    expect(text).toContain('Mock Marina Suites');
    expect(text).toMatch(/Check-in: .*\nCheck-out: /);
    expect(text).toContain('2 adult(s), 1 room(s)');
    expect((await requests())[0].details).toMatchObject({ category: 'hotels', hotel_name: 'Mock Marina Suites', check_in: IN, check_out: OUT, rooms: 1 });
    const ar = await hotels({ locale: 'ar' });
    const arText = (await go(ar, ar.json.offers[0])).url.searchParams.get('text')!;
    expect(arText).toContain('أرغب في حجز هذا الفندق');
    expect(arText).toContain('تسجيل الوصول');
  });

  it('never sends sandbox prices to the team', async () => {
    await setKey(SANDBOX);
    expect((await flights()).json.offers).toEqual([]);
    expect((await hotels()).json.offers).toEqual([]);
    await setKey(LIVE);
  });

  it('shows nothing when there is no WhatsApp number', async () => {
    const contacts = (await call('GET', '/api/admin/content')).json.contacts;
    expect((await call('PUT', '/api/admin/content/contacts', { value: { ...contacts, whatsapp: '' } })).status).toBe(200);
    expect((await call('GET', '/api/admin/selling')).json.whatsapp).toBe(false);
    expect((await flights()).json.offers).toEqual([]);
    expect((await call('PUT', '/api/admin/content/contacts', { value: contacts })).status).toBe(200);
    expect((await call('GET', '/api/admin/selling')).json.whatsapp).toBe(true);
  });

  it('goes back to Book now once online booking can take payments', async () => {
    const PK = 'pk_live_LiteApiMockPublishable123';
    for (const id of ['liteapi_hotels_main', 'liteapi_flights_main']) {
      const row = (await call('GET', '/api/admin/connectors')).json.connectors.find((c: any) => c.id === id);
      expect((await call('PUT', `/api/admin/connectors/${id}`, { definition: { ...row.definition, paymentMethod: 'TRANSACTION_ID', publishableKey: PK }, baseVersion: row.version })).status).toBe(200);
    }
    // the customer would pay LiteAPI, but the switch is still off: WhatsApp, and no cost to show
    const off = await flights();
    expect(off.json.offers[0].own_booking.kind).toBe('team');
    await go(off, off.json.offers[0]);
    expect((await requests())[0].details.cost).toBeUndefined();
    const { setup } = (await call('GET', '/api/admin/selling')).json;
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: true })).status).toBe(200);
    const on = await flights();
    expect(on.json.offers[0].direct).toMatchObject({ paid_to_supplier: true, test_mode: false });
    expect(on.json.offers[0].own_booking).toBeUndefined();
    expect((await go(on, on.json.offers[0])).url.pathname).toBe('/checkout/');
  });
});
