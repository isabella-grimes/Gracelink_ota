/**
 * LiteAPI with the customer paying LiteAPI (Payment SDK), end to end on the real app + SQLite with
 * the in-memory mock: no Stripe account of GraceLink's own. Also the CRM and the visitor log, which
 * these bookings feed, and results that arrive while slower partners are still searching.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, scheduled } from '../src/app';
import { bookingHousekeeping } from '../src/booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { fitPreview } from '../src/preview';
import { deviceOf, isBot, maskIp } from '../src/visitor';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const LONDON = { country: 'GB', region: 'England', city: 'London', lat: 51.5074, lon: -0.1278, timezone: 'Europe/London' };
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false, geo: (ip) => (ip.startsWith('198.51.100.') ? LONDON : null) };
const app = createApp(() => ctx);
const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
const KEY = 'sand_test_key_123456', PK = 'pk_test_LiteApiMockPublishable123';
const mock = createBookingMock({ base: 'https://mock.test', liteApiKey: KEY, stripeKey: 'sk_test_unused000000' });
const lite = mock.liteapi;
let slow: Promise<void> | null = null, bulky = false;
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  if (u.hostname === 'slow.example') { await slow; return new Response(JSON.stringify({ items: [] }), { headers: { 'content-type': 'application/json' } }); }
  if (!/^(api|book)\.liteapi\.travel$/.test(u.hostname)) throw new Error(`unexpected host ${u.hostname}`);
  const res = (await mock.handle(new Request('https://mock.test/liteapi' + u.pathname + u.search, { method: init.method, headers: init.headers, body: init.body })))!;
  if (!bulky || !u.pathname.endsWith('/flights/rates')) return res;
  // like a real busy route: several megabytes
  const j = (await res.json()) as any;
  const all = j.data.flatMap((d: any) => d.journeys);
  return new Response(JSON.stringify({ ...j, data: [{ journeys: Array.from({ length: 400 }, (_, i) => ({ ...all[i % all.length], padding: 'x'.repeat(25_000) })) }] }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
let owner = { cookie: '', csrf: '' }, viewer = { cookie: '', csrf: '' }, ip = 1;
async function call(method: string, path: string, body?: unknown, who: typeof owner | null = owner, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'user-agent': UA, 'cf-connecting-ip': who ? '198.51.100.7' : `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...extra };
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  await flush();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const pub = (method: string, path: string, body?: unknown, extra?: Record<string, string>) => call(method, path, body, null, extra);
const login = async (email: string, password: string) => {
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: ((await r.json()) as any).csrfToken };
};
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const IN = future(40), OUT = future(43), PW = 'correct horse battery staple';
const contact = (email = 'adam.khan@example.com', phone = '+966536652276') => ({ email, phone });
const guest = { type: 'guest', title: 'mr', given_name: 'Adam', family_name: 'Khan' };
const adult = { type: 'adult', title: 'mr', given_name: 'Adam', family_name: 'Khan', gender: 'm', born_on: '1988-04-12', nationality: 'GB', document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(900) } };
const row = async (ref: string) => (await db.first<any>('SELECT * FROM bookings WHERE ref=?', ref))!;
const hotels = (over: object = {}) => pub('POST', '/api/search', { category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: IN, returnDate: OUT, adults: 2, rooms: 1, currency: 'GBP', ...over });
const flights = () => pub('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: IN, returnDate: OUT, adults: 1, currency: 'GBP' });
async function book(s: any, o: any, passengers: unknown[], who = contact()) {
  const q = await pub('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${o.id}`);
  expect(q.status, q.text).toBe(200);
  const r = await pub('POST', '/api/checkout/book', { s: s.json.search_id, o: o.id, expected: { amount_minor: q.json.quote.sell_minor, currency: 'GBP' }, passengers, contact: who, accept_terms: true });
  return { ...r, quote: q.json.quote, ref: r.json?.ref as string, token: r.json?.token as string };
}
const marina = (s: any) => s.json.offers.find((o: any) => o.hotel_name === 'Mock Marina Suites');
const bookHotel = async (who?: ReturnType<typeof contact>) => { const s = await hotels(); return book(s, marina(s), [guest], who); };
/** What Stripe.js does in the customer's browser. */
const payInBrowser = (b: Awaited<ReturnType<typeof bookHotel>>) => mock.handle(new Request(`https://mock.test/liteapi/v3.0/pay/${b.json.pay.client_secret}`, { method: 'POST' }));
const complete = (b: { ref: string; token: string }) => pub('POST', '/api/checkout/complete', { ref: b.ref, token: b.token });
const journal = (id: string) => db.all<any>('SELECT l.account, l.debit, l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.booking_id=? ORDER BY e.created_at, e.id, l.line', id);

beforeAll(async () => {
  expect((await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: PW })).status).toBe(200);
  owner = await login('owner@gracelink.example', PW);
  expect((await call('POST', '/api/admin/users', { email: 'viewer@gracelink.example', password: PW, role: 'viewer' })).status).toBeLessThan(300);
  viewer = await login('viewer@gracelink.example', PW);
});

describe('setup', () => {
  it('needs the Payment SDK key, of the same kind as the API key', async () => {
    for (const [id, definition] of [['liteapi_hotels_main', { marginPercent: 10 }], ['liteapi_flights_main', {}]] as [string, object][]) {
      expect((await call('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: KEY })).status).toBe(200);
      const row = (await call('GET', '/api/admin/connectors')).json.connectors.find((c: any) => c.id === id);
      const save = (publishableKey: string) => call('PUT', `/api/admin/connectors/${id}`, { definition: { ...row.definition, ...definition, paymentMethod: 'TRANSACTION_ID', publishableKey }, baseVersion: row.version });
      expect((await save('')).text).toContain('publishableKey');
      expect((await save('sk_test_not_a_public_key')).status).toBe(400);
      expect((await save(PK)).status).toBe(200);
      const t = await call('POST', '/api/admin/connectors/test', { kind: 'builtin', builtin: id.replace('_main', ''), connectorId: id, mode: 'health', definition: { ...row.definition, paymentMethod: 'TRANSACTION_ID', publishableKey: 'pk_live_LiteApiMockPublishable123' } });
      expect(t.text).toMatch(/does not match the API key/);
    }
  });

  it('can be sold without a Stripe account of its own, once LiteAPI is on', async () => {
    const setup = (await call('GET', '/api/admin/selling')).json.setup;
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: true })).status).toBe(400);
    for (const id of ['liteapi_hotels_main', 'liteapi_flights_main']) expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
    // GraceLink's own markup must not be added on top of a price LiteAPI charges
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: true, defaultMarkup: { ...setup.defaultMarkup, percent: 25, fixed: 9 } })).status).toBe(200);
    // the footer promises only what LiteAPI's payment form is sure to take
    expect((await call('GET', '/api/pay-logos')).json.logos).toEqual(['visa', 'mastercard']);
  });
});

describe('hotel paid to LiteAPI', () => {
  let b: Awaited<ReturnType<typeof bookHotel>>;

  it('shows LiteAPI prices with the commission inside, never under the public minimum', async () => {
    const s = await hotels();
    // 150 × 3 nights + 10% = 495. The other hotel would be 297, under its minimum of 354, so it is left out.
    expect(s.json.offers.map((o: any) => [o.hotel_name, o.price])).toEqual([['Mock Marina Suites', 495]]);
    expect(s.json.offers[0].direct).toMatchObject({ paid_to_supplier: true, test_mode: true });
    expect(s.text).not.toMatch(/"_supplier"|hosted|commission/);
  });

  it('does not count offers travellers cannot see while online booking is off', async () => {
    const { setup } = (await call('GET', '/api/admin/selling')).json;
    const shown = (s: any) => [s.json.offers.length, s.json.providers.find((p: any) => /hotels/.test(p.provider_id)).count];
    await call('PUT', '/api/admin/selling', { ...setup, enabled: false });
    expect(shown(await hotels())).toEqual([0, 0]);
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: true })).status).toBe(200);
    const [offers, count] = shown(await hotels());
    expect(offers).toBeGreaterThan(0);
    expect(count).toBe(offers);
  });

  it('gives the payment details to the paying browser only, and stores no client secret', async () => {
    b = await bookHotel();
    expect(b.status, b.text).toBe(200);
    expect(b.quote).toMatchObject({ sell_minor: 49500, paid_to_supplier: true });
    expect(b.json.pay).toMatchObject({ publishable_key: PK, amount_minor: 49500, currency: 'GBP' });
    expect(b.json.url).toBeUndefined();
    const secret = b.json.pay.client_secret;
    for (const t of ['bookings', 'provider_logs', 'booking_events', 'payments', 'audit_log']) expect(JSON.stringify(await db.all(`SELECT * FROM ${t}`))).not.toContain(secret);
    expect(await row(b.ref)).toMatchObject({ status: 'awaiting_payment', pay_mode: 'supplier', commission_minor: 4500, supplier_minor: 45000 });
    const look = await pub('POST', '/api/booking/lookup', { ref: b.ref, token: b.token });
    expect(look.text).not.toMatch(/tr_ct_|prebook|4500[^0]/);
  });

  it('cannot be completed by someone else, with only the email address', async () => {
    for (const token of [undefined, 'wrong-token-000', 'adam.khan@example.com']) expect((await pub('POST', '/api/checkout/complete', { ref: b.ref, token, email: 'adam.khan@example.com' })).status).toBe(404);
    expect((await row(b.ref)).status).toBe('awaiting_payment');
  });

  it('books with the customer\'s payment and only puts the commission in the books', async () => {
    await payInBrowser(b);
    const done = await complete(b);
    expect(done.json.booking, done.text).toMatchObject({ status: 'confirmed', invoice: null, paid_to_supplier: true, total: { amount_minor: 49500 } });
    const r = await row(b.ref);
    expect(lite.calls.filter((c) => c.path === '/rates/book').pop()!.body).toMatchObject({ clientReference: b.ref, payment: { method: 'TRANSACTION_ID', transactionId: JSON.parse(r.pay_session).transaction_id } });
    expect(await journal(r.id)).toEqual([{ account: '1400', debit: 4500, credit: 0 }, { account: '4200', debit: 0, credit: 4500 }]);
    expect(await db.all('SELECT * FROM invoices')).toEqual([]);
    expect(await db.first('SELECT status, amount_minor, provider FROM payments WHERE booking_id=?', r.id)).toMatchObject({ status: 'captured', amount_minor: 49500, provider: 'liteapi' });
    expect(mock.state.sessions.size).toBe(0);
  });

  it('does nothing more when the browser reports the payment twice, or the job runs', async () => {
    const orders = lite.hotelBookings.size;
    expect((await complete(b)).json.booking.status).toBe('confirmed');
    await scheduled(ctx); await flush();
    expect(lite.hotelBookings.size).toBe(orders);
    expect(await journal((await row(b.ref)).id)).toHaveLength(2);
  });

  it('is refunded by LiteAPI, not by GraceLink', async () => {
    const r = await row(b.ref);
    expect((await call('POST', `/api/admin/bookings/${r.id}/refund`, { amount: '10.00', reason: 'test refund' })).status).toBe(400);
    const detail = await call('GET', `/api/admin/bookings/${r.id}`);
    expect(detail.text).not.toMatch(/pay_session|prebook_id|_secret_/);
    // non-refundable rate: cancelling gives nothing back and the commission is taken out again
    const q = await call('POST', `/api/admin/bookings/${r.id}/cancel-quote`);
    expect(q.json.result, q.text).toMatchObject({ refund_minor: 0, refund_to: 'customer' });
    expect((await call('POST', `/api/admin/bookings/${r.id}/cancel-confirm`, { quote_id: q.json.result.quote_id })).status).toBe(200);
    expect((await row(b.ref)).status).toBe('cancelled');
    const sum: Record<string, number> = {};
    for (const l of await journal(r.id)) sum[l.account] = (sum[l.account] ?? 0) + l.debit - l.credit;
    expect(sum).toEqual({ 1400: 0, 4200: 0 });
  });

  it('books nothing when the payment was not made', async () => {
    const x = await bookHotel();
    const done = await complete(x);
    expect(done.json.booking.status).toBe('failed');
    expect([...lite.hotelBookings.values()].some((h) => h.clientReference === x.ref)).toBe(false);
  });

  it('asks LiteAPI when the booking answer got lost', async () => {
    const x = await bookHotel();
    await payInBrowser(x);
    lite.failNext = 'lost';
    expect((await complete(x)).json.booking.status).toBe('confirmed');
    expect([...lite.hotelBookings.values()].filter((h) => h.clientReference === x.ref)).toHaveLength(1);
    const y = await bookHotel();
    await payInBrowser(y);
    lite.failNext = 'timeout';
    expect((await complete(y)).json.booking.status).toBe('needs_attention');
  });

  it('expires checkouts nobody paid, and still accepts a payment made just before', async () => {
    const x = await bookHotel();
    await db.run('UPDATE bookings SET expires_at=? WHERE ref=?', Date.now() - 1000, x.ref);
    await bookingHousekeeping(ctx); await flush();
    expect((await row(x.ref)).status).toBe('expired');
    await payInBrowser(x);
    expect((await complete(x)).json.booking.status).toBe('confirmed');
  });
});

describe('flight paid to LiteAPI', () => {
  it('shows the final total, fee included, before the customer pays', async () => {
    lite.flightFee = 2;
    const s = await flights();
    const o = s.json.offers.find((x: any) => x.airline === 'BA');
    expect(o.price).toBe(620); // no markup of GraceLink's own
    const x = await book(s, o, [adult]);
    expect(x.json.pay, x.text).toMatchObject({ amount_minor: 63240, quoted_minor: 62000 });
    await payInBrowser(x as any);
    expect((await complete(x)).json.booking).toMatchObject({ status: 'confirmed', total: { amount_minor: 63240 } });
    expect(lite.calls.filter((c) => c.path === '/flights/prebooks')).toHaveLength(1);
    // LiteAPI did not say what the commission is, so nothing is guessed
    expect((await row(x.ref)).commission_minor).toBeNull();
    expect(await journal((await row(x.ref)).id)).toEqual([]);
    lite.flightFee = 0;
  });
});

describe('very long answers', () => {
  it('can be tested in the admin and are searched in full', async () => {
    bulky = true;
    try {
      const definition = (await call('GET', '/api/admin/connectors')).json.connectors.find((c: any) => c.id === 'liteapi_flights_main').definition;
      const t = await call('POST', '/api/admin/connectors/test', { kind: 'builtin', builtin: 'liteapi_flights', connectorId: 'liteapi_flights_main', definition });
      expect(t.json.error).toBeUndefined();
      expect(t.json).toMatchObject({ ok: true, previewCut: true });
      expect(t.json.exchanges[0].bytes).toBeGreaterThan(8_000_000);
      expect(t.json.offerCount).toBeGreaterThan(20);
      expect(t.json.previews[0].data.journeys.length).toBeGreaterThan(0);
      expect(JSON.stringify(t.json.previews).length).toBeLessThan(610_000);
    } finally { bulky = false; }
  });

  it('are shortened without breaking them', () => {
    const small = { a: [1, 2, 3] };
    expect(fitPreview(small, 100)).toEqual({ data: small, cut: false });
    const big = fitPreview({ list: Array.from({ length: 5000 }, (_, i) => ({ id: i, text: 'y'.repeat(200) })) }, 50_000);
    expect(big.cut).toBe(true);
    expect(big.data!.list[0]).toEqual({ id: 0, text: 'y'.repeat(200) });
    expect(fitPreview({ s: Object.fromEntries(Array.from({ length: 900 }, (_, i) => ['k' + i, 'z'.repeat(80)])) }, 1000)).toEqual({ data: null, cut: true });
  });
});

describe('results as they come in', () => {
  it('sends the first partner at once and the full list at the end', async () => {
    let release!: () => void;
    slow = new Promise((r) => { release = r; });
    const def = {
      name: 'Slow hotels', category: 'hotels', protocol: 'rest', environment: 'live', baseUrls: { live: 'https://slow.example' }, auth: [],
search: { method: 'GET', path: '/s' }, mapping: { format: 'json', itemsPath: '$.items[*]', fields: { price: { path: 'p' }, currency: { default: 'GBP' }, hotel_name: { path: 'n' } } }, deeplink: { template: 'https://slow.example/?s={sub_id}' },
    };
    const made = await call('POST', '/api/admin/connectors', { definition: def });
    expect(made.status, made.text).toBeLessThan(300);
    expect((await call('POST', `/api/admin/connectors/${made.json.connector.id}/enabled`, { enabled: true })).status).toBe(200);
    const res = await app.request('/api/search', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'user-agent': UA, 'cf-connecting-ip': '198.51.100.9' }, body: JSON.stringify({ category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: IN, returnDate: OUT, adults: 1, rooms: 1, currency: 'GBP' }) });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader(), dec = new TextDecoder();
    const read = async () => { const { value } = await reader.read(); return JSON.parse(dec.decode(value).replace(/^data: /, '')); };
    const first = await read();
    expect(first).toMatchObject({ done: false, result: { offers: [{ hotel_name: 'Mock Marina Suites' }] } });
    // its button already works, while the slow partner is still searching
    expect((await app.request(`/api/checkout/quote?s=${first.result.search_id}&o=${first.result.offers[0].id}`, { headers: { 'cf-connecting-ip': '198.51.100.9' } })).status).toBe(200);
    release();
    const last = await read();
    expect(last).toMatchObject({ done: true, result: { search_id: first.result.search_id } });
    expect(last.result.providers).toHaveLength(2);
    expect(JSON.stringify([first, last])).not.toContain('"_supplier"');
    await flush();
  });
});

describe('visitor log', () => {
  it('records pages, searches and checkouts with IP address and place, not bots', async () => {
    expect((await pub('POST', '/api/visit', { path: '/ar/', referrer: 'www.google.com', locale: 'ar' })).status).toBe(204);
    await pub('POST', '/api/visit', { path: '/hidden/', referrer: '' }, { 'user-agent': 'Googlebot/2.1' });
    await pub('POST', '/api/visit', { path: '/x?card=4242' });
    const r = await call('GET', '/api/admin/visits');
    expect(r.json.visits[0]).toMatchObject({ kind: 'page', path: '/ar/', referrer: 'www.google.com', city: 'London', country: 'GB', device: 'Phone · Safari · iPhone', locale: 'ar' });
    expect(r.json.visits[0].ip).toMatch(/^198\.51\.100\.\d+$/);
    expect(new Set(r.json.visits.map((v: any) => v.kind))).toEqual(new Set(['page', 'search', 'checkout']));
    // only what was asked for: the times in the log can hold any digits
    expect(r.json.visits.map((v: any) => `${v.path} ${v.detail} ${v.referrer}`).join('\n')).not.toMatch(/hidden|4242/);
    expect(r.json.last24h.countries[0].country).toBe('GB');
  });

  it('shows viewers part of the address only, and does not let them search by it', async () => {
    const full = (await call('GET', '/api/admin/visits?kind=page')).json.visits[0].ip;
    const v = await call('GET', '/api/admin/visits?kind=page', undefined, viewer);
    expect(v.json.visits[0].ip).toBe('198.51.100.…');
    expect((await call('GET', `/api/admin/visits?q=${full}`, undefined, viewer)).json.visits).toEqual([]);
    expect((await call('GET', `/api/admin/visits?q=${full}`)).json.visits.length).toBeGreaterThan(0);
    expect((await pub('GET', '/api/admin/visits')).status).toBe(401);
  });

  it('gives the site the rounded location for the day and night theme', async () => {
    expect((await pub('GET', '/api/geo')).json).toEqual({ lat: 51.5, lon: -0.1, timezone: 'Europe/London' });
  });

  it('is erased when it is switched off', async () => {
    expect((await call('PUT', '/api/admin/settings', { visitorLogDays: 0 })).status).toBe(200);
    await scheduled(ctx); await flush();
    expect((await call('GET', '/api/admin/visits')).json.visits).toEqual([]);
    await pub('POST', '/api/visit', { path: '/' });
    expect((await call('GET', '/api/admin/visits')).json.visits).toEqual([]);
    expect((await call('PUT', '/api/admin/settings', { visitorLogDays: 30 })).status).toBe(200);
  });

  it('knows devices, bots and address shapes', () => {
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Computer · Edge · Windows');
    expect(isBot(UA)).toBe(false);
    expect([isBot(''), isBot('curl/8.0'), isBot('Mozilla/5.0 (compatible; bingbot/2.0)')]).toEqual([true, true, true]);
    expect(maskIp('2001:db8:85a3:1:2:3:4:5')).toBe('2001:db8:85a3:…');
  });
});

describe('CRM', () => {
  const find = async (q: string) => (await call('GET', `/api/admin/crm/contacts?q=${encodeURIComponent(q)}`)).json.contacts;
  let id = '';

  it('already has everyone who booked or sent a request, once', async () => {
    const all = await find('adam.khan');
    expect(all).toHaveLength(1);
    id = all[0].id;
    const c = (await call('GET', `/api/admin/crm/contacts/${id}`)).json;
    expect(c.contact).toMatchObject({ name: 'Adam Khan', email: 'adam.khan@example.com', source: 'booking' });
    expect(new Set(c.deals.map((d: any) => d.stage))).toEqual(new Set(['won', 'lost', 'new']));
    expect(c.deals.every((d: any) => d.title.startsWith('TEST · ') && d.value_minor === null)).toBe(true);
  });

  it('adds a new enquiry with its place, and never overwrites a known person from a public form', async () => {
    const x = await bookHotel(contact('ADAM.khan@example.com', '+447350490078'));
    expect(x.status).toBe(200);
    const again = await find('adam.khan');
    expect(again).toMatchObject([{ id, phone: '+966536652276', email: 'adam.khan@example.com', city: 'London', country: 'GB' }]);
    // the same phone with another address is another person
    await bookHotel(contact('sara@example.com', '+966536652276'));
    expect(await find('sara@example.com')).toHaveLength(1);
    expect((await find('966536652276')).length).toBe(2);
  });

  it('keeps the stage staff chose until the booking itself changes', async () => {
    const x = await bookHotel(contact('lead@example.com', '+447700900123'));
    const deals = (await call('GET', '/api/admin/crm/deals')).json.deals;
    const d = deals.find((v: any) => v.title.includes(x.ref));
    expect(d.stage).toBe('new');
    expect((await call('PUT', `/api/admin/crm/deals/${d.id}`, { stage: 'quoted' })).status).toBe(200);
    await db.run('UPDATE bookings SET updated_at=? WHERE ref=?', Date.now() + 5, x.ref);
    const stage = async () => (await call('GET', '/api/admin/crm/deals')).json.deals.find((v: any) => v.id === d.id).stage;
    expect(await stage()).toBe('quoted');
    await payInBrowser(x); await complete(x);
    expect(await stage()).toBe('won');
  });

  it('takes notes, tasks, tags and deals, and lets viewers only look', async () => {
    const made = await call('POST', '/api/admin/crm/contacts', { name: '=HYPERLINK("x")', email: 'walkin@example.com', phone: '', tags: ['vip', 'vip'], marketing_consent: true });
    expect(made.status, made.text).toBe(201);
    const c = made.json.id;
    expect((await call('POST', '/api/admin/crm/contacts', { name: 'Copy', email: 'WalkIn@example.com' })).status).toBe(409);
    expect((await call('POST', `/api/admin/crm/contacts/${c}/activities`, { kind: 'task', text: 'Call back' })).status).toBe(400);
    expect((await call('POST', `/api/admin/crm/contacts/${c}/activities`, { kind: 'task', text: 'Call back', due_on: '2026-01-01' })).status).toBe(201);
    expect((await call('POST', `/api/admin/crm/contacts/${c}/deals`, { title: 'Umrah group', stage: 'won', value_minor: 250000, currency: 'GBP' })).status).toBe(201);
    let home = (await call('GET', '/api/admin/crm')).json;
    expect(home.tasks).toMatchObject([{ text: 'Call back', due_on: '2026-01-01' }]);
    expect(home.won30).toEqual([{ currency: 'GBP', total: 250000 }]);
    expect((await call('PUT', `/api/admin/crm/tasks/${home.tasks[0].id}`, { done: true })).status).toBe(200);
    home = (await call('GET', '/api/admin/crm')).json;
    expect(home.tasks).toEqual([]);
    expect((await call('GET', '/api/admin/crm/contacts?tag=vip')).json.contacts).toMatchObject([{ id: c, tags: ['vip'], marketing_consent: true }]);
    const csv = await call('GET', '/api/admin/crm/contacts?format=csv');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect((await call('GET', '/api/admin/crm/contacts', undefined, viewer)).status).toBe(200);
    expect((await call('GET', '/api/admin/crm/contacts?format=csv', undefined, viewer)).status).toBe(403);
    for (const [m, p, b] of [['POST', '/crm/contacts', { name: 'x' }], ['PUT', `/crm/contacts/${c}`, { name: 'x' }], ['DELETE', `/crm/contacts/${c}`, undefined], ['POST', `/crm/contacts/${c}/activities`, { kind: 'note', text: 'x' }]] as const) {
      expect((await call(m, '/api/admin' + p, b, viewer)).status).toBe(403);
    }
    expect((await call('POST', '/api/admin/crm/contacts', { name: 'x' }, { ...owner, csrf: 'wrong' })).status).toBe(403);
  });

  it('erases a person for good, but not their bookings', async () => {
    const bookings = (await db.first<any>('SELECT COUNT(*) AS n FROM bookings')).n;
    expect((await call('DELETE', `/api/admin/crm/contacts/${id}`)).status).toBe(200);
    await db.run('UPDATE bookings SET updated_at=?', Date.now());
    expect(await find('adam.khan')).toEqual([]);
    expect((await db.first<any>('SELECT COUNT(*) AS n FROM bookings')).n).toBe(bookings);
    expect(JSON.stringify(await db.all('SELECT * FROM crm_erased'))).not.toMatch(/adam|9665/);
    // someone who comes back later is a new contact
    await new Promise((r) => setTimeout(r, 5));
    await bookHotel();
    expect(await find('adam.khan')).toHaveLength(1);
  });
});
