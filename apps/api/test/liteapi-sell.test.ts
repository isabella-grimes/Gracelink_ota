/**
 * LiteAPI as a booking supplier, end to end on the real app + SQLite, with LiteAPI and Stripe
 * answered by the in-memory mocks at their production URLs: hotels and flights from search to
 * confirmation, invoice, accounting and cancellation, and what happens when an answer is missing.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { airlineLook, signStripePayload } from '@gracelink/core';
import { createApp } from '../src/app';
import { bookingHousekeeping } from '../src/booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
const KEY = 'sand_test_key_123456', WHSEC = 'whsec_test_0123456789abcdef';
const mock = createBookingMock({ base: 'https://mock.test', liteApiKey: KEY, stripeKey: 'sk_test_51AbCdEfGhIjKl' });
const lite = mock.liteapi;
const TARGET: Record<string, string> = { 'api.liteapi.travel': 'https://mock.test/liteapi', 'book.liteapi.travel': 'https://mock.test/liteapi', 'api.stripe.com': 'https://mock.test/stripe' };
const hosts: string[] = [];
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  const t = TARGET[u.hostname];
  if (!t) throw new Error(`unexpected host ${u.hostname}`);
  hosts.push(`${init.method} ${u.hostname}${u.pathname}`);
  return (await mock.handle(new Request(t + u.pathname + u.search, { method: init.method, headers: init.headers, body: init.body })))!;
}) as typeof fetch;

let cookie = '', csrf = '', ip = 1;
async function call(method: string, path: string, body?: unknown, pub = false, extra: Record<string, string> = {}, raw?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${pub ? (++ip % 250) + 1 : 7}`, ...extra, ...(pub ? {} : { cookie, 'x-csrf-token': csrf }) };
  const res = await app.request(path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  await flush();
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text };
}
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const IN = future(40), OUT = future(43);
const contact = { email: 'adam.khan@example.com', phone: '+966536652276' };
const guest = (n = 'Adam') => ({ type: 'guest', title: 'mr', given_name: n, family_name: 'Khan' });
const adult = (o: object = {}) => ({ type: 'adult', title: 'mr', given_name: 'Adam', family_name: 'Khan', gender: 'm', born_on: '1988-04-12', nationality: 'GB', document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(900) }, ...o });
const row = async (id: string) => (await db.first<any>('SELECT * FROM bookings WHERE id=?', id))!;
const intent = async (id: string) => mock.state.intents.get((await row(id)).stripe_payment_intent)!.status;

const hotelSearch = (over: object = {}) => call('POST', '/api/search', { category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: IN, returnDate: OUT, adults: 2, rooms: 1, currency: 'GBP', ...over }, true);
const flightSearch = () => call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: IN, returnDate: OUT, adults: 1, currency: 'GBP' }, true);
async function book(s: any, offer: any, passengers: unknown[]) {
  const q = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${offer.id}`, undefined, true);
  expect(q.status, q.text).toBe(200);
  expect(q.json.quote.airlines).toEqual(offer.airline ? { [offer.airline]: airlineLook(offer.airline) } : undefined); // the page draws the trip with them
  const r = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: offer.id, expected: { amount_minor: q.json.quote.sell_minor, currency: 'GBP' }, passengers, contact, accept_terms: true }, true);
  expect(r.status, r.text).toBe(200);
  return { id: (await db.first<{ id: string }>('SELECT id FROM bookings WHERE ref=?', r.json.ref))!.id, ref: r.json.ref, token: r.json.token, quote: q.json.quote };
}
let evt = 0;
async function pay(id: string) {
  const sid = (await row(id)).stripe_session_id;
  mock.completeSession(mock.state.sessions.get(sid)!);
  const raw = JSON.stringify({ id: `evt_${++evt}`, type: 'checkout.session.completed', data: { object: { id: sid, client_reference_id: id } } });
  expect((await call('POST', '/api/payments/stripe/webhook', undefined, true, { 'stripe-signature': await signStripePayload(raw, WHSEC) }, raw)).status).toBe(200);
}
const bookHotel = async () => { const s = await hotelSearch(); return book(s, s.json.offers.find((o: any) => o.hotel_name === 'Mock Creek Hotel'), [guest()]); };
const bookFlight = async () => { const s = await flightSearch(); return book(s, s.json.offers[0], [adult()]); };
const journal = (id: string, kind: string) => db.all<any>('SELECT l.account, l.debit, l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.booking_id=? AND e.kind=? ORDER BY l.line', id, kind);

beforeAll(async () => {
  expect((await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: 'correct horse battery staple' })).status).toBe(200);
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@gracelink.example', password: 'correct horse battery staple' }) });
  cookie = (r.headers.get('set-cookie') || '').split(';')[0]; csrf = ((await r.json()) as any).csrfToken;
  expect((await call('PUT', '/api/admin/payments/stripe', { secretKey: 'sk_test_51AbCdEfGhIjKl', webhookSecret: WHSEC })).status).toBe(200);
  const sel = await call('GET', '/api/admin/selling');
  const set = await call('PUT', '/api/admin/selling', { ...sel.json.setup, enabled: true, defaultMarkup: { ...sel.json.setup.defaultMarkup, percent: 10, fixed: 0 } });
  expect(set.status, set.text).toBe(200);
});

describe('LiteAPI setup', () => {
  it('is seeded for flights and hotels, off until a key is saved', async () => {
    const { json } = await call('GET', '/api/admin/connectors');
    for (const [builtin, category] of [['liteapi_flights', 'flights'], ['liteapi_hotels', 'hotels']]) {
      const c = json.connectors.find((x: any) => x.builtin === builtin);
      expect(c).toMatchObject({ enabled: false, category });
      expect((await call('POST', `/api/admin/connectors/${c.id}/enabled`, { enabled: true })).status).toBe(400);
      expect((await call('PUT', `/api/admin/connectors/${c.id}/secrets/api_key`, { value: KEY })).status).toBe(200);
      expect((await call('POST', `/api/admin/connectors/${c.id}/enabled`, { enabled: true })).status).toBe(200);
    }
    const sel = await call('GET', '/api/admin/selling');
    expect(sel.json.suppliers.find((s: any) => s.id === 'liteapi').connectors.map((c: any) => c.category).sort()).toEqual(['flights', 'hotels']);
    const t = await call('POST', '/api/admin/connectors/test', { kind: 'builtin', builtin: 'liteapi_hotels', connectorId: 'liteapi_hotels_main', definition: {} });
    expect(t.json).toMatchObject({ ok: true, offerCount: 2, bookedOnCheckout: true });
    expect(t.text).not.toContain(KEY);
  });

  it('refuses settings that would point the key at another host or never get an answer', async () => {
    const t = await call('POST', '/api/admin/connectors/test', { kind: 'builtin', builtin: 'liteapi_hotels', connectorId: 'liteapi_hotels_main', definition: { supplierTimeoutSec: 20 } });
    expect(t.status).toBe(400);
    hosts.length = 0;
    await call('POST', '/api/admin/connectors/test', { kind: 'builtin', builtin: 'liteapi_hotels', connectorId: 'liteapi_hotels_main', definition: { apiBase: 'https://evil.example', baseUrl: 'https://evil.example' } });
    expect(hosts.every((h) => h.includes('api.liteapi.travel'))).toBe(true);
  });
});

describe('LiteAPI hotels', () => {
  let s: any, offer: any, b: Awaited<ReturnType<typeof bookHotel>>;

  it('sells at cost plus markup, but never under the suggested price, and hides the cost', async () => {
    s = await hotelSearch();
    expect(s.json.offers).toHaveLength(2);
    offer = s.json.offers.find((o: any) => o.hotel_name === 'Mock Creek Hotel');
    // net 270 + 10% = 297, but the supplier's floor is 118 × 3 nights = 354
    expect(offer).toMatchObject({ price: 354, currency: 'GBP', board: 'Room Only', rooms: 1, guests: 2, pay_at_hotel: [{ description: 'Tourism fee', amount: 16.5, currency: 'AED' }] });
    expect(offer.direct).toMatchObject({ supplier: 'liteapi_hotels', refundable: true, test_mode: true, passenger_types: ['guest'] });
    // no floor: 450 + 10% = 495
    expect(s.json.offers.find((o: any) => o.hotel_name === 'Mock Marina Suites')).toMatchObject({ price: 495 });
    expect(s.text).not.toMatch(/_supplier|min_sell|supplier_amount|270/);
  });

  it('re-checks the room, keeps the hotel details and shows terms without the cost', async () => {
    const q = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${offer.id}`, undefined, true);
    expect(q.json.quote).toMatchObject({ category: 'hotels', sell_minor: 35400, passenger_types: ['guest'], documents_required: false, nationality_required: false });
    expect(q.json.quote.offer).toMatchObject({ hotel_name: 'Mock Creek Hotel', address: '12 Creek Road', stars: 4 });
    const text = q.json.quote.conditions.join('\n');
    expect(text).toMatch(/Free cancellation until .* GMT/);
    expect(text).toContain('50% of the price is not refunded');
    expect(text).toContain('Pay at the hotel, not included in this price: Tourism fee 16.50 AED');
    expect(text).toContain('Check-in from 15:00');
    expect(q.text).not.toMatch(/_supplier|min_sell|prebook|"270|270\.00|135/);
    const wrong = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: offer.id, expected: { amount_minor: 35400, currency: 'GBP' }, passengers: [guest(), guest('Sara')], contact, accept_terms: true }, true);
    expect(wrong.status).toBe(422);
    expect((await call('POST', '/api/checkout/book', { s: s.json.search_id, o: offer.id, expected: { amount_minor: 35400, currency: 'GBP' }, passengers: [adult()], contact, accept_terms: true }, true)).status).toBe(422);
  });

  it('books the room after payment, on the booking host, and keeps the books', async () => {
    b = await bookHotel();
    hosts.length = 0;
    await pay(b.id);
    const r = await row(b.id);
    expect(r.status, r.error).toBe('confirmed');
    expect(r).toMatchObject({ category: 'hotels', supplier: 'liteapi_hotels', supplier_minor: 27000, sell_minor: 35400, passenger_count: 2 });
    expect(r.supplier_ref).toMatch(/^HC/);
    expect(r.summary).toMatch(/^Mock Creek Hotel · .* · 1 room, 2 guests$/);
    expect(hosts).toEqual(expect.arrayContaining(['POST book.liteapi.travel/v3.0/rates/prebook', 'POST book.liteapi.travel/v3.0/rates/book']));
    expect(lite.calls.find((c) => c.path === '/rates/book')!.body).toMatchObject({ clientReference: b.ref, payment: { method: 'ACC_CREDIT_CARD' }, holder: { firstName: 'Adam', email: 'adam.khan@example.com' }, guests: [{ occupancyNumber: 1 }] });
    expect(await intent(b.id)).toBe('succeeded');
    // bought on GraceLink's card, so it is owed to the supplier and not taken from a deposit
    expect((await journal(b.id, 'cost')).map((l) => l.account)).toContain('2300');
    expect((await journal(b.id, 'cost')).map((l) => l.account)).not.toContain('1300');
    expect((await db.first<any>('SELECT doc FROM invoices WHERE booking_id=?', b.id)).doc).toContain('Hotel stay');
    const view = await call('POST', '/api/booking/lookup', { ref: b.ref, token: b.token }, true);
    expect(view.json.booking).toMatchObject({ category: 'hotels', status: 'confirmed', passengers: [{ name: 'MR Adam Khan' }] });
    expect(view.text).not.toContain('27000');
    const logs = JSON.stringify(await db.all('SELECT * FROM provider_logs'));
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain('adam.khan@example.com');
    const sum = await call('GET', '/api/admin/sales/summary?mode=test');
    expect(sum.json.hotels[0]).toMatchObject({ hotel: 'Mock Creek Hotel', bookings: 1 });
    expect(sum.json.routes).toEqual([]);
  });

  it('cancels with the refund the policy gives and posts it against the supplier account', async () => {
    const q = await call('POST', `/api/admin/bookings/${b.id}/cancel-quote`);
    expect(q.json.result, q.text).toMatchObject({ refund_minor: 27000, currency: 'GBP', refund_to: 'account' });
    const other = await call('POST', `/api/admin/bookings/${b.id}/cancel-confirm`, { quote_id: 'someoneelse.27000' });
    expect(other.status).toBeGreaterThanOrEqual(400);
    const c = await call('POST', `/api/admin/bookings/${b.id}/cancel-confirm`, { quote_id: q.json.result.quote_id });
    expect(c.status, c.text).toBe(200);
    expect((await row(b.id)).status).toBe('cancelled');
    expect(await journal(b.id, 'supplier_refund')).toContainEqual({ account: '2300', debit: 27000, credit: 0 });
  });

  it('finds a room that was booked although the answer got lost', async () => {
    const x = await bookHotel();
    lite.failNext = 'lost';
    await pay(x.id);
    expect((await row(x.id)).status).toBe('confirmed');
    expect([...lite.hotelBookings.values()].filter((h) => h.clientReference === x.ref)).toHaveLength(1);
  });

  it('never charges on an unknown outcome; staff can ask the supplier', async () => {
    const x = await bookHotel();
    lite.failNext = 'timeout';
    await pay(x.id);
    expect((await row(x.id)).status).toBe('needs_attention');
    expect(await intent(x.id)).toBe('requires_capture');
    const r = await call('POST', `/api/admin/bookings/${x.id}/resolve`);
    expect(r.json.result.message, r.text).toMatch(/no booking with reference/);
    // it turns up later
    lite.hotelBookings.set('LATE12345', { ...[...lite.hotelBookings.values()][0], bookingId: 'LATE12345', clientReference: x.ref, status: 'CONFIRMED' });
    expect((await call('POST', `/api/admin/bookings/${x.id}/resolve`)).status).toBe(200);
    expect(await row(x.id)).toMatchObject({ status: 'confirmed', supplier_order_id: 'LATE12345' });
    expect(await intent(x.id)).toBe('succeeded');
  });

  it('releases the card when the hotel refuses or the price rises', async () => {
    const x = await bookHotel();
    lite.failNext = 'refused';
    await pay(x.id);
    expect((await row(x.id)).status).toBe('failed');
    expect(await intent(x.id)).toBe('canceled');
    const y = await bookHotel();
    lite.priceBump = 200;
    await pay(y.id);
    expect((await row(y.id)).status).toBe('failed');
    expect(await intent(y.id)).toBe('canceled');
  });

  it('takes one lead guest per room', async () => {
    const m = await hotelSearch({ adults: 4, rooms: 2 });
    const x = await book(m, m.json.offers[0], [guest(), guest('Sara')]);
    await pay(x.id);
    expect((await row(x.id)).status).toBe('confirmed');
    expect(lite.calls.filter((c) => c.path === '/rates/book').pop()!.body.guests.map((g: any) => [g.occupancyNumber, g.firstName])).toEqual([[1, 'Adam'], [2, 'Sara']]);
  });
});

describe('family checkout', () => {
  it('includes children in guest counts across rooms', async () => {
    const s = await hotelSearch({ rooms: 2, adults: 3, children: 1, roomGuests: [{ adults: 2, children: [] }, { adults: 1, children: [5] }] });
    expect(s.json.offers[0]).toMatchObject({ guests: 4, rooms: 2 });
    const quote = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${s.json.offers[0].id}`, undefined, true);
    expect(quote.status, quote.text).toBe(200);
    expect(quote.json.quote.passenger_types).toEqual(['guest', 'guest']);
    // the supplier may list the rooms in another order: the room numbers count, not the order
    const answered = lite.offers.get(lite.calls.filter(c => c.path === '/rates/prebook').at(-1)!.body.offerId)!;
    answered.rt.rates.reverse();
    expect((await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${s.json.offers[0].id}`, undefined, true)).status).toBe(200);
    answered.rt.rates.reverse();
    // Same total guests, but the supplier has moved the child to the other room.
    const offer = lite.offers.get(lite.calls.filter(c => c.path === '/rates/prebook').at(-1)!.body.offerId)!;
    offer.rt.rates[0].childCount = 1;
    offer.rt.rates[1].childCount = 0;
    const changed = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${s.json.offers[0].id}`, undefined, true);
    expect(changed.status).toBe(409);
  });
  it('rejects a different child age before starting payment', async () => {
    const s = await call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED',
      departDate: IN, returnDate: OUT, adults: 1, children: 1, childAges: [8], currency: 'GBP' }, true);
    const o = s.json.offers[0];
    const q = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${o.id}`, undefined, true);
    expect(q.json.quote.childAges).toEqual([8]);
    const before = mock.state.intents.size;
    const child = adult({ type: 'child', given_name: 'Amin', born_on: (Number(IN.slice(0, 4)) - 6) + IN.slice(4) });
    const r = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: o.id,
      expected: { amount_minor: q.json.quote.sell_minor, currency: 'GBP' }, passengers: [adult(), child], contact, accept_terms: true }, true);
    expect(r.status, r.text).toBe(422);
    expect(r.text).toContain('age priced');
    expect(mock.state.intents.size).toBe(before);
  });
});

describe('LiteAPI flights', () => {
  it('sells, tickets and records a flight', async () => {
    const s = await flightSearch();
    // 310 × 2 legs + 10% = 682
    expect(s.json.offers[0]).toMatchObject({ price: 682, airline: 'BA', stops: 0, duration: 410, return_duration: 410 });
    const o = s.json.offers[0];
    const noNat = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: o.id, expected: { amount_minor: 68200, currency: 'GBP' }, passengers: [adult({ nationality: undefined })], contact, accept_terms: true }, true);
    expect(noNat.status).toBe(422);
    expect(noNat.text).toContain('nationality');
    const x = await book(s, o, [adult()]);
    expect(x.quote).toMatchObject({ category: 'flights', nationality_required: true, documents_required: true });
    await pay(x.id);
    const r = await row(x.id);
    expect(r.status, r.error).toBe('confirmed');
    expect(r.supplier_ref).toMatch(/^[A-Z0-9]{6}$/);
    const pre = lite.calls.find((c) => c.path === '/flights/prebooks')!.body;
    expect(pre).toMatchObject({ contact: { phoneCountryCode: '966', phoneNumber: '536652276' }, passengers: [{ passengerType: 0, gender: 'M', nationality: 'GB', documentNumber: 'P1234567', documentIssueCountry: 'GB' }] });
    expect(JSON.stringify(await db.all('SELECT * FROM provider_logs'))).not.toContain('P1234567');
  });

  it('waits for the airline without charging, then confirms from the scheduled job', async () => {
    const x = await bookFlight();
    lite.failNext = 'pending';
    await pay(x.id);
    let r = await row(x.id);
    expect(r).toMatchObject({ status: 'booking' });
    expect(r.supplier_order_id).toBeTruthy();
    expect(await intent(x.id)).toBe('requires_capture');
    const later = async () => { await db.run('UPDATE bookings SET updated_at=? WHERE id=?', Date.now() - 60_000, x.id); await bookingHousekeeping(ctx); await flush(); };
    await later();
    expect((await row(x.id)).status).toBe('booking');
    lite.flightBookings.get(r.supplier_order_id).status = 'CONFIRMED';
    await later();
    r = await row(x.id);
    expect(r.status, r.error).toBe('confirmed');
    expect(await intent(x.id)).toBe('succeeded');
    expect(lite.calls.filter((c) => c.path === '/flights/bookings' && c.body?.clientReference === x.ref)).toHaveLength(1);
  });

  it('releases the card when the airline turns a waiting booking down', async () => {
    const x = await bookFlight();
    lite.failNext = 'pending';
    await pay(x.id);
    lite.flightBookings.get((await row(x.id)).supplier_order_id).status = 'CANCELLED';
    await db.run('UPDATE bookings SET updated_at=? WHERE id=?', Date.now() - 60_000, x.id);
    await bookingHousekeeping(ctx); await flush();
    expect((await row(x.id)).status).toBe('failed');
    expect(await intent(x.id)).toBe('canceled');
  });

  it('hands over to a person after a day without an answer', async () => {
    const x = await bookFlight();
    lite.failNext = 'pending';
    await pay(x.id);
    await db.run('UPDATE bookings SET updated_at=?, created_at=? WHERE id=?', Date.now() - 60_000, Date.now() - 25 * 3600_000, x.id);
    await bookingHousekeeping(ctx); await flush();
    expect((await row(x.id)).status).toBe('needs_attention');
    expect(await intent(x.id)).toBe('requires_capture');
    // staff cancel it: the customer's card hold is freed and nothing is posted to the books
    const q = await call('POST', `/api/admin/bookings/${x.id}/cancel-quote`);
    expect((await call('POST', `/api/admin/bookings/${x.id}/cancel-confirm`, { quote_id: q.json.result.quote_id })).status).toBe(200);
    expect((await row(x.id)).status).toBe('failed');
    expect(await intent(x.id)).toBe('canceled');
    expect(await journal(x.id, 'supplier_refund')).toEqual([]);
  });

  it('parks a flight whose booking answer failed, and never sends it twice', async () => {
    const x = await bookFlight();
    lite.failNext = 'timeout';
    await pay(x.id);
    expect((await row(x.id)).status).toBe('needs_attention');
    expect(lite.calls.filter((c) => c.path === '/flights/bookings' && c.body?.clientReference === x.ref)).toHaveLength(1);
  });

  it('records a cancellation that the airline confirms later, once', async () => {
    const x = await bookFlight();
    await pay(x.id);
    const q = await call('POST', `/api/admin/bookings/${x.id}/cancel-quote`);
    expect(q.json.result, q.text).toMatchObject({ refund_minor: 57000, estimated: true });
    lite.pendingCancel = true;
    const c = await call('POST', `/api/admin/bookings/${x.id}/cancel-confirm`, { quote_id: q.json.result.quote_id });
    expect(c.json.result, c.text).toMatchObject({ pending: true });
    expect((await row(x.id)).status).toBe('confirmed');
    expect(await journal(x.id, 'supplier_refund')).toEqual([]);
    lite.flightBookings.get((await row(x.id)).supplier_order_id).status = 'CANCELLED';
    for (let i = 0; i < 2; i++) expect((await call('POST', `/api/admin/bookings/${x.id}/sync`)).status).toBe(200);
    expect((await row(x.id)).status).toBe('cancelled');
    expect((await journal(x.id, 'supplier_refund')).filter((l) => l.account === '2300')).toEqual([{ account: '2300', debit: 57000, credit: 0 }]);
  });

  it('keeps the accounts balanced', async () => {
    const tb = (await call('GET', '/api/admin/accounting/reports?mode=test')).json.trialBalance as any[];
    expect(tb.reduce((a, r) => a + r.debit - r.credit, 0)).toBe(0);
  });
});
