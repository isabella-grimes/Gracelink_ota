/** Tours booked and paid on GraceLink's own page, end to end on the real app + SQLite with the in-memory Viator. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { advanceBooking, bookingHousekeeping, publicReason } from '../src/booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';
import { pdfText } from './pdf-text';

const SITE = 'https://gracelink.example';
const mails: any[] = [];
const env = {
  ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: SITE,
  ALLOWED_ORIGINS: 'https://www.gracelink.example', EMAIL_FROM: 'bookings@gracelink.example', EMAIL: { send: async (m: any) => { mails.push(m); return { messageId: '1' }; } },
} as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
const KEY = 'viator-test-key-000001', PAY = 'paytok_ABCDEFGHIJKLMNOP';
const mock = createBookingMock({ base: 'https://mock.test', viatorKey: KEY, stripeKey: 'sk_test_unused000000' });
const viator = mock.viator;
const hosts = new Set<string>();
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  hosts.add(u.hostname);
  if (!/^api\.(sandbox\.)?viator\.com$/.test(u.hostname)) throw new Error(`unexpected host ${u.hostname}`);
  return (await mock.handle(new Request('https://mock.test/viator' + u.pathname, { method: init.method, headers: init.headers, body: init.body })))!;
}) as typeof fetch;

let owner = { cookie: '', csrf: '' }, viewer = { cookie: '', csrf: '' }, ip = 1;
async function call(method: string, path: string, body?: unknown, who: typeof owner | null = owner, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...extra };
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
const DAY = future(30), PW = 'correct horse battery staple';
const row = async (ref: string) => (await db.first<any>('SELECT * FROM bookings WHERE ref=?', ref))!;
const journal = (id: string) => db.all<any>('SELECT l.account, l.debit, l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.booking_id=? ORDER BY e.created_at, e.id, l.line', id);
const later = (ref: string, ms: number) => db.run('UPDATE bookings SET updated_at=updated_at-?, next_check_at=next_check_at-? WHERE ref=?', ms, ms, ref);
const events = async (ref: string) => (await db.all<any>('SELECT message FROM booking_events WHERE booking_id=(SELECT id FROM bookings WHERE ref=?) ORDER BY id', ref)).map((e) => e.message).join('\n');

const search = (over: object = {}) => pub('POST', '/api/search', { category: 'tours', location: 'London', departDate: DAY, adults: 2, currency: 'GBP', ...over });
const named = (first: string) => ({ FULL_NAMES_FIRST: { answer: first }, FULL_NAMES_LAST: { answer: 'Khan' } });
async function pick(title = /Walking/, over: object = {}) {
  const s = await search(over);
  const o = s.json.offers.find((x: any) => title.test(x.title));
  return { s: s.json.search_id as string, o: o.id as string, offer: o };
}
const walking = (at: { s: string; o: string }, over: any = {}) => ({
  s: at.s, o: at.o, date: DAY, pax: [{ band: 'ADULT', count: 2 }], option: 'TG1', start_time: '09:00', language: { type: 'GUIDE', language: 'en' }, expected: { amount_minor: 8500, currency: 'GBP' },
  booker: { given_name: 'Zoë', family_name: 'Khan' }, contact: { email: 'zoe.khan@example.com', phone: '+447350490078' },
  answers: { booking: { PICKUP_POINT: { answer: 'LOC-hotel-1' }, SPECIAL_REQUIREMENTS: { answer: 'No nuts please' } }, travellers: [named('Zoë'), named('Adam')] }, accept_terms: true, ...over,
});
const book = (body: unknown, extra?: Record<string, string>) => pub('POST', '/api/checkout/tour/book', body, extra);
async function start(over: any = {}) { const r = await book(walking(await pick(), over)); expect(r.status, r.text).toBe(200); return r.json as { ref: string; token: string; pay: any }; }
const complete = (b: { ref: string; token: string }, payment_token: string | undefined = PAY) => pub('POST', '/api/checkout/complete', { ref: b.ref, token: b.token, payment_token });
const lookup = (b: { ref: string; token: string }) => pub('POST', '/api/booking/lookup', { ref: b.ref, token: b.token });
const staff = async (ref: string, action: string, body: unknown = {}, who = owner) => call('POST', `/api/admin/bookings/${(await row(ref)).id}/${action}`, body, who);
const sent = (path: string) => viator.calls.filter((c) => c.path === path).length;

beforeAll(async () => {
  expect((await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: PW })).status).toBe(200);
  owner = await login('owner@gracelink.example', PW);
  expect((await call('POST', '/api/admin/users', { email: 'viewer@gracelink.example', password: PW, role: 'viewer' })).status).toBeLessThan(300);
  viewer = await login('viewer@gracelink.example', PW);
});
beforeEach(() => { viator.failNext = null; viator.priceBump = 0; viator.soldOut = false; viator.holdMs = 15 * 60_000; viator.statusDown = false; mails.length = 0; });

describe('switching tours on', () => {
  it('is there from the start, switched off, on the sandbox', async () => {
    const c = (await call('GET', '/api/admin/connectors')).json.connectors.find((x: any) => x.id === 'viator_main');
    expect(c).toMatchObject({ category: 'tours', builtin: 'viator', enabled: false, definition: { environment: 'sandbox', sellerName: 'GraceLink Travel' } });
    expect((await call('PUT', '/api/admin/connectors/viator_main', { definition: { ...c.definition, sellerName: 'Viator deals' }, baseVersion: c.version })).text).toMatch(/does not allow its own name/);
  });
  it('shows no tours before online booking is on, then sells without a Stripe account of its own', async () => {
    expect((await call('PUT', '/api/admin/connectors/viator_main/secrets/api_key', { value: KEY })).status).toBe(200);
    expect((await call('POST', '/api/admin/connectors/viator_main/enabled', { enabled: true })).status).toBe(200);
    expect((await search()).json.offers).toEqual([]);
    const { setup } = (await call('GET', '/api/admin/selling')).json;
    // GraceLink's markup must not change a price the supplier charges
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: true, defaultMarkup: { ...setup.defaultMarkup, percent: 25 } })).status).toBe(200);
    const s = await search();
    expect(s.json.offers.map((o: any) => [o.title, o.price, o.price_basis])).toContainEqual(['Mock Old Town Walking Tour with Tasting', 42.5, 'from_person']);
    expect(s.text).not.toMatch(/"_supplier"|commission/i);
    expect(new Set([...s.json.offers, ...s.json.providers].map((x: any) => x.provider_name))).toEqual(new Set(['GraceLink Travel']));
    expect((await call('GET', '/api/pay-logos')).json.logos).toEqual(['visa', 'mastercard']);
    // a problem at the supplier is not explained to travellers in its own words
    viator.failNext = null;
    const old = env.ENCRYPTION_KEY; // unreadable key: the search fails inside
    (env as any).ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    expect((await search({ location: 'Paris' })).json.providers).toMatchObject([{ status: 'error', error: 'Not available right now' }]);
    (env as any).ENCRYPTION_KEY = old;
    expect([...hosts]).toEqual(['api.sandbox.viator.com']);
  });
  it('leads from a result to the tour page, in the language of the search', async () => {
    const at = await pick();
    expect((await pub('GET', `/api/go/${at.s}/${at.o}`)).headers.get('location')).toBe(`${SITE}/tour/?s=${at.s}&o=${at.o}`);
    const ar = await pick(/Walking/, { locale: 'ar' });
    expect((await pub('GET', `/api/go/${ar.s}/${ar.o}`)).headers.get('location')).toContain('/ar/tour/?s=');
    // the flight checkout does not try to sell it without a date
    expect((await pub('GET', `/api/checkout/quote?s=${at.s}&o=${at.o}`)).json.code).toBe('choose_date');
  });
});

describe('the tour page', () => {
  it('describes the tour and gives live prices for the chosen group', async () => {
    const at = await pick();
    const page = await pub('GET', `/api/checkout/tour?s=${at.s}&o=${at.o}`);
    expect(page.json).toMatchObject({ currency: 'GBP', from: 42.5, date: DAY, test_mode: true, tour: { title: 'Mock Old Town Walking Tour with Tasting', group: { max: 8 } } });
    const ask = (over: object) => pub('POST', '/api/checkout/tour/availability', { s: at.s, o: at.o, date: DAY, pax: [{ band: 'ADULT', count: 2 }], ...over });
    expect((await ask({})).json.slots.map((x: any) => [x.option, x.start_time, x.available, x.amount_minor])).toEqual([['TG1', '09:00', true, 8500], ['TG1', '14:30', true, 8500], ['TG2', '09:00', true, 17000], ['TG2', '14:30', false, undefined]]);
    const before = viator.calls.length;
    expect((await ask({ pax: [{ band: 'CHILD', count: 2 }] })).json).toMatchObject({ code: 'pax', pax: { code: 'adult' } });
    expect((await ask({ date: '2020-01-01' })).json.code).toBe('date');
    expect((await ask({ date: '2027-02-31' })).status).toBe(400);
    expect((await ask({ pax: [{ band: 'DOG', count: 2 }] })).status).toBe(400);
    expect((await ask({ s: 'unknown0000' })).status).toBe(404);
    expect(viator.calls.length).toBe(before);
  });
});

describe('booking a tour', () => {
  it('holds it, gives the card form to the paying browser only, and keeps no payment secret', async () => {
    const b = await start();
    expect(b.pay).toMatchObject({ kind: 'viator', amount_minor: 8500, currency: 'GBP' });
    expect(b.pay.valid_until).toBeGreaterThan(Date.now());
    expect(await row(b.ref)).toMatchObject({ status: 'awaiting_payment', category: 'tours', pay_mode: 'supplier', sell_minor: 8500, supplier_minor: 7820, commission_minor: 680, passenger_count: 2, lead_name: 'Zoë Khan', test_mode: 1, supplier_order_id: null });
    const done = await complete(b);
    expect(done.json.booking, done.text).toMatchObject({ status: 'confirmed', category: 'tours', total: { amount_minor: 8500, currency: 'GBP' }, passengers: [{ name: 'Zoë Khan' }], pickup: 'Mock Grand Hotel, 5 High Street', paid_to_supplier: true, voucher: { format: 'HTML' }, offer: { tour: { date: DAY, start_time: '09:00', option_title: 'Small group', language: { language: 'en' } } } });
    expect(done.json.booking.voucher.url).toMatch(/^https:\/\/shop\.live\.rc\.viator\.com\/ticket/);
    expect(done.json.booking.airline_ref).toMatch(/^BR-/);
    const dump = JSON.stringify([await db.all('SELECT * FROM bookings'), await db.all('SELECT * FROM provider_logs'), await db.all('SELECT * FROM booking_events'), await db.all('SELECT * FROM payments'), await db.all('SELECT * FROM audit_log')]);
    for (const secret of [PAY, b.pay.session_token, 'No nuts please', KEY]) expect(dump).not.toContain(secret);
  });

  it('books the commission, and tells the customer who sells the tour without naming Viator', async () => {
    const b = await start();
    await complete(b);
    const r = await row(b.ref);
    expect(await journal(r.id)).toEqual([{ account: '1400', debit: 680, credit: 0 }, { account: '4200', debit: 0, credit: 680 }]);
    expect(await db.first('SELECT name FROM accounts WHERE code=?', '1400')).toEqual({ name: 'Commission receivable' });
    expect(await db.first<any>('SELECT provider, status, amount_minor FROM payments WHERE booking_id=?', r.id)).toEqual({ provider: 'viator', status: 'captured', amount_minor: 8500 });
    expect(await db.first('SELECT 1 AS x FROM invoices WHERE booking_id=?', r.id)).toBeNull();
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: 'zoe.khan@example.com', subject: `Your booking ${b.ref} is confirmed` });
    expect(mails[0].text).toMatch(/Total paid: 85\.00 GBP.*tour partner/);
    expect(mails[0].text).not.toMatch(/viator|airline|flight/i);

    const r2 = await app.request('/api/booking/pdf', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '198.51.100.9' }, body: new URLSearchParams({ ref: b.ref, email: 'zoe.khan@example.com' }).toString() });
    expect(r2.status).toBe(200);
    const paper = await pdfText(await r2.arrayBuffer());
    expect(paper.text).toContain('This is not your ticket');
    expect(paper.text + paper.title).not.toMatch(/viator|airline|flight/i);
  });

  it('sends the operator what it asked, and nothing the page made up', async () => {
    const b = await start({ pax: [{ band: 'ADULT', count: 1 }, { band: 'CHILD', count: 1 }], expected: { amount_minor: 6375, currency: 'GBP' }, answers: { booking: { PICKUP_POINT: { answer: '12 High Street', unit: 'FREETEXT' }, AGEBAND: { answer: 'INFANT' } }, travellers: [named('Zoë'), named('Lina')] } });
    await complete(b);
    const got = [...viator.bookings.values()].at(-1);
    expect(got.answers).toEqual(expect.arrayContaining([{ question: 'PICKUP_POINT', answer: '12 High Street', unit: 'FREETEXT' }, { question: 'AGEBAND', answer: 'ADULT', travelerNum: 1 }, { question: 'AGEBAND', answer: 'CHILD', travelerNum: 2 }, { question: 'FULL_NAMES_FIRST', answer: 'Lina', travelerNum: 2 }]));
    expect(got.answers).toHaveLength(7);
    expect(got.language).toEqual({ type: 'GUIDE', language: 'en', legacyGuide: 'en/SERVICE_GUIDE' });
    expect(viator.calls.filter((c) => c.path === '/bookings/cart/hold').at(-1)!.body.hostingUrl).toBe(SITE);
  });

  it('opens the card form for the address the customer is on, but only for this site', async () => {
    const at = await pick();
    const url = async (origin: string) => { expect((await book(walking(at), { origin })).status).toBe(200); return viator.calls.filter((c) => c.path === '/bookings/cart/hold').at(-1)!.body.hostingUrl; };
    expect(await url('https://www.gracelink.example')).toBe('https://www.gracelink.example');
    expect(await url('https://evil.example')).toBe(SITE);
  });

  it('refuses a form that does not fit the tour, before anything is held', async () => {
    const at = await pick(), holds = sent('/bookings/cart/hold');
    const code = async (over: any) => { const r = await book(walking(at, over)); return `${r.status} ${r.json.code}`; };
    expect(await code({ option: 'TG9' })).toBe('422 option');
    expect(await code({ option: '' })).toBe('422 option');
    expect(await code({ language: { type: 'GUIDE', language: 'fr' } })).toBe('422 language');
    expect(await code({ language: undefined })).toBe('422 language');
    expect(await code({ start_time: '11:00' })).toBe('409 slot_gone');
    expect(await code({ pax: [{ band: 'ADULT', count: 9 }] })).toBe('422 pax');
    expect(await code({ accept_terms: false })).toBe('400 invalid');
    expect(await code({ booker: { given_name: '<b>', family_name: 'Khan' } })).toBe('400 invalid');
    expect(await code({ contact: { email: 'x', phone: '07350' } })).toBe('400 invalid');
    const r = await book(walking(at, { answers: { booking: { PICKUP_POINT: { answer: 'LOC-elsewhere' } }, travellers: [named('Zoë'), {}] } }));
    expect(r.json).toMatchObject({ code: 'answers', problems: [{ question: 'PICKUP_POINT', code: 'choice' }, { question: 'FULL_NAMES_FIRST', traveller: 1, code: 'required' }, { question: 'FULL_NAMES_LAST', traveller: 1, code: 'required' }] });
    expect(sent('/bookings/cart/hold')).toBe(holds);
  });

  it('never charges another price than the one shown', async () => {
    const at = await pick(), n = (await db.first<any>('SELECT COUNT(*) AS n FROM bookings'))!.n;
    viator.priceBump = 5;
    const r = await book(walking(at));
    expect([r.status, r.json.code, r.json.slots[0].amount_minor]).toEqual([409, 'price_changed', 9500]);
    expect((await book(walking(at, { expected: { amount_minor: 100, currency: 'GBP' } }))).json.code).toBe('price_changed');
    viator.priceBump = 0; viator.soldOut = true;
    expect((await book(walking(at))).json.code).toBe('slot_gone');
    expect((await db.first<any>('SELECT COUNT(*) AS n FROM bookings'))!.n).toBe(n);
  });

  it('books a tour where everybody meets at the start without asking about pickup', async () => {
    const b = await start({ option: 'TG2', expected: { amount_minor: 17000, currency: 'GBP' }, answers: { booking: {}, travellers: [named('Zoë'), named('Adam')] } });
    expect((await complete(b)).json.booking.status).toBe('confirmed');
    expect([...viator.bookings.values()].at(-1).answers[0]).toEqual({ question: 'PICKUP_POINT', answer: 'MEET_AT_DEPARTURE_POINT', unit: 'LOCATION_REFERENCE' });
  });
});

describe('paying', () => {
  it('does nothing without the card form\'s token, or for somebody else', async () => {
    const b = await start(), books = sent('/bookings/cart/book');
    expect((await pub('POST', '/api/checkout/complete', { ref: b.ref, token: b.token })).json.code).toBe('card');
    expect((await complete({ ref: b.ref, token: 'x'.repeat(32) })).status).toBe(404);
    expect((await complete(b, 'has a space in it and is long')).status).toBe(404);
    // staff cannot push an unpaid tour through either, and the schedule leaves it alone
    expect((await staff(b.ref, 'advance')).json.result).toBe('awaiting_payment');
    await bookingHousekeeping(ctx);
    expect(sent('/bookings/cart/book')).toBe(books);
    expect((await row(b.ref)).status).toBe('awaiting_payment');
  });
  it('is asked again when the price is no longer held, and is not charged', async () => {
    viator.holdMs = 50;
    const b = await start(), books = sent('/bookings/cart/book');
    await new Promise((r) => setTimeout(r, 60));
    expect(await complete(b).then((r) => [r.status, r.json.code])).toEqual([409, 'hold_expired']);
    await bookingHousekeeping(ctx);
    expect((await row(b.ref)).status).toBe('expired');
    expect((await complete(b)).json.code).toBe('hold_expired');
    expect(sent('/bookings/cart/book')).toBe(books);
  });
  it('books once, however often the page asks', async () => {
    const b = await start(), books = sent('/bookings/cart/book');
    await Promise.all([complete(b), complete(b), complete(b)]);
    await complete(b);
    expect(sent('/bookings/cart/book')).toBe(books + 1);
    expect((await row(b.ref)).status).toBe('confirmed');
    expect((await db.all('SELECT 1 FROM payments WHERE booking_id=?', (await row(b.ref)).id))).toHaveLength(1);
  });
  it('explains a declined card, and the customer can start again', async () => {
    const b = await start();
    viator.failNext = 'declined';
    const r = await complete(b);
    expect(r.json.booking).toMatchObject({ status: 'failed', reason: expect.stringMatching(/bank declined/) });
    expect(await journal((await row(b.ref)).id)).toEqual([]);
    expect(mails[0].text).toMatch(/could not complete your booking/);
    expect((await complete(await start())).json.booking.status).toBe('confirmed');
  });
  it('makes a new booking when the unchanged form is sent again after a refused card or a price hold that ran out', async () => {
    const form = walking(await pick()), again = () => book(form, { 'idempotency-key': 'c'.repeat(48) }).then((r) => r.json);
    const a = await again();
    expect((await again()).ref).toBe(a.ref); // a lost answer: the same hold
    viator.failNext = 'declined'; await complete(a);
    viator.holdMs = 50;
    const b = await again();
    expect(b.ref).not.toBe(a.ref);
    await new Promise((r) => setTimeout(r, 60));
    viator.holdMs = 15 * 60_000;
    const c = await again();
    expect(c.ref).not.toBe(b.ref);
    expect((await complete(c)).json.booking.status).toBe('confirmed');
  });
  it('closes a booking whose server stopped between the card and the operator', async () => {
    const b = await start(), books = sent('/bookings/cart/book');
    await db.run("UPDATE bookings SET status='authorized', updated_at=? WHERE ref=?", Date.now(), b.ref);
    await lookup(b);
    expect((await row(b.ref)).status).toBe('authorized'); // may still be on its way
    await later(b.ref, 3 * 60_000);
    await bookingHousekeeping(ctx);
    expect(await row(b.ref)).toMatchObject({ status: 'failed', error: expect.stringMatching(/interrupted/) });
    expect(sent('/bookings/cart/book')).toBe(books);
  });
});

describe('when the operator has to confirm', () => {
  const airport = async () => {
    const at = await pick(/Transfer/);
    return book({
      ...walking(at), option: '', start_time: undefined, language: undefined, pax: [{ band: 'TRAVELER', count: 3 }], expected: { amount_minor: 8800, currency: 'GBP' },
      answers: { booking: { TRANSFER_ARRIVAL_MODE: { answer: 'AIR' }, TRANSFER_AIR_ARRIVAL_AIRLINE: { answer: 'British Airways' }, TRANSFER_AIR_ARRIVAL_FLIGHT_NO: { answer: 'BA123' }, TRANSFER_ARRIVAL_TIME: { answer: '10:20' }, TRANSFER_ARRIVAL_DROP_OFF: { answer: 'Mock Grand Hotel' }, PICKUP_POINT: { answer: 'LOC-airport' } }, travellers: [] },
    });
  };
  it('waits, asks no more often than allowed, and confirms when the operator does', async () => {
    const r = await airport();
    expect(r.status, r.text).toBe(200);
    const b = r.json;
    expect((await complete(b)).json.booking).toMatchObject({ status: 'booking', status_text: 'Waiting for the tour operator to confirm' });
    expect(mails.map((m) => m.subject)).toEqual([`Your booking ${b.ref} is waiting for confirmation`]);
    expect(await journal((await row(b.ref)).id)).toEqual([]);
    const asked = sent('/bookings/status');
    await db.run('UPDATE bookings SET updated_at=updated_at-120000 WHERE ref=?', b.ref);
    await lookup(b); await bookingHousekeeping(ctx); await staff(b.ref, 'sync');
    expect(sent('/bookings/status')).toBe(asked);
    expect((await staff(b.ref, 'sync')).json.error).toMatch(/every few minutes/);
    await later(b.ref, 4 * 60_000);
    await Promise.all([lookup(b), lookup(b), bookingHousekeeping(ctx)]);
    expect(sent('/bookings/status')).toBe(asked + 1);
    expect((await row(b.ref)).next_check_at - Date.now()).toBeGreaterThan(4 * 60_000); // Viator said when
    viator.bookings.get((await row(b.ref)).supplier_order_id)!.status = 'CONFIRMED';
    await later(b.ref, 6 * 60_000);
    await bookingHousekeeping(ctx);
    expect(await row(b.ref)).toMatchObject({ status: 'confirmed', commission_minor: 704 });
    expect(mails.at(-1).subject).toContain('is confirmed');
  });
  it('tells the customer when the operator says no', async () => {
    const b = (await airport()).json;
    await complete(b);
    viator.bookings.get((await row(b.ref)).supplier_order_id)!.status = 'REJECTED';
    await later(b.ref, 6 * 60_000);
    expect((await lookup(b)).json.booking).toMatchObject({ status: 'failed', reason: 'The tour operator did not confirm this booking.' });
  });
  it('is not given up after a day, but after more than three', async () => {
    const b = (await airport()).json;
    await complete(b);
    await db.run('UPDATE bookings SET created_at=created_at-? WHERE ref=?', 30 * 3600_000, b.ref);
    await later(b.ref, 6 * 60_000); await bookingHousekeeping(ctx);
    expect((await row(b.ref)).status).toBe('booking');
    await db.run('UPDATE bookings SET created_at=created_at-? WHERE ref=?', 60 * 3600_000, b.ref);
    await later(b.ref, 6 * 60_000); await bookingHousekeeping(ctx);
    expect(await row(b.ref)).toMatchObject({ status: 'needs_attention', error: expect.stringMatching(/more than three days/) });
  });
});

describe('when Viator gives no answer', () => {
  it('finds a booking whose answer was lost, without booking twice', async () => {
    const b = await start(), books = sent('/bookings/cart/book');
    viator.failNext = 'lost';
    expect((await complete(b)).json.booking.status).toBe('booking');
    viator.statusDown = true;
    await later(b.ref, 4 * 60_000); await bookingHousekeeping(ctx);
    expect((await row(b.ref)).status).toBe('booking');
    viator.statusDown = false;
    await later(b.ref, 4 * 60_000);
    expect((await lookup(b)).json.booking.status).toBe('confirmed');
    expect(sent('/bookings/cart/book')).toBe(books + 1);
  });
  it('asks a person when Viator still does not know the booking after an hour', async () => {
    const b = await start();
    viator.failNext = 'timeout';
    await complete(b);
    await later(b.ref, 4 * 60_000); await bookingHousekeeping(ctx);
    expect((await row(b.ref)).status).toBe('booking');
    await db.run('UPDATE bookings SET created_at=created_at-? WHERE ref=?', 2 * 3600_000, b.ref);
    await later(b.ref, 4 * 60_000); await bookingHousekeeping(ctx);
    expect(await row(b.ref)).toMatchObject({ status: 'needs_attention', supplier_order_id: null, error: expect.stringMatching(/Ask Viator support/) });
    await later(b.ref, 4 * 60_000);
    expect((await staff(b.ref, 'resolve')).json.result.message).toMatch(/has no booking with reference/);
    expect((await staff(b.ref, 'release')).json.booking.status).toBe('failed');
  });
  it('can still be found by staff, and is finished from one answer', async () => {
    const b = await start();
    viator.failNext = 'lost';
    await complete(b);
    await db.run("UPDATE bookings SET status='needs_attention', supplier_order_id=NULL, next_check_at=NULL WHERE ref=?", b.ref);
    const asked = sent('/bookings/status');
    expect((await staff(b.ref, 'resolve')).json.result.message).toBe('The supplier confirmed the booking.');
    expect(sent('/bookings/status')).toBe(asked + 1);
    expect((await row(b.ref)).status).toBe('confirmed');
  });
});

describe('after booking', () => {
  it('shows staff what they need, and nobody the private answers', async () => {
    const at = await pick(/Helicopter/);
    const person = (first: string, born: string) => ({ ...named(first), DATE_OF_BIRTH: { answer: born }, WEIGHT: { answer: '71', unit: 'kg' }, PASSPORT_EXPIRY: { answer: '2033-03-03' }, PASSPORT_NATIONALITY: { answer: 'British' }, PASSPORT_PASSPORT_NO: { answer: 'P7654321' } });
    const r = await book({ ...walking(at), option: '', start_time: '10:00', language: undefined, pax: [{ band: 'ADULT', count: 1 }], expected: { amount_minor: 15000, currency: 'GBP' }, answers: { booking: {}, travellers: [person('Zoë', '1988-04-12')] } });
    expect(r.status, r.text).toBe(200);
    expect((await complete(r.json)).json.booking.offer.tour.extras).toEqual([{ name: 'Heliport fee', amount: 35, currency: 'AED' }]);
    const b = await row(r.json.ref);
    const seen = await call('GET', `/api/admin/bookings/${b.id}`);
    expect(seen.json.booking.tour).toMatchObject({ pax: [{ band: 'ADULT', count: 1 }], hidden_answers: 5 });
    for (const t of [seen.text, (await call('GET', `/api/admin/bookings/${b.id}`, undefined, viewer)).text, JSON.stringify(await row(r.json.ref)), (await lookup(r.json)).text]) expect(t).not.toMatch(/P7654321|1988-04-12/);
    expect((await call('GET', `/api/admin/bookings/${b.id}`, undefined, viewer)).json.booking.tour.answers).toBeUndefined();
    // after the trip only the name and the size of the group stay
    await db.run("UPDATE bookings SET last_departure='2020-01-01' WHERE id=?", b.id);
    await bookingHousekeeping(ctx);
    const after = (await call('GET', `/api/admin/bookings/${b.id}`)).json.booking;
    expect(after).toMatchObject({ pii_erased: true, passengers: [{ name: 'Zoë Khan' }], tour: { pax: [{ band: 'ADULT', count: 1 }], answers: [], hidden_answers: 0 } });
  });
  it('cancels with Viator: refund to the customer, commission out of the books', async () => {
    const b = await start();
    await complete(b);
    expect((await staff(b.ref, 'cancel-quote', {}, viewer)).status).toBe(403);
    const q = (await staff(b.ref, 'cancel-quote')).json.result;
    expect(q).toMatchObject({ refund_minor: 8500, currency: 'GBP', refund_to: 'customer' });
    expect((await staff(b.ref, 'refund', { amount: '10.00', reason: 'goodwill' })).json.error).toMatch(/paid Viator/);
    const r = await staff(b.ref, 'cancel-confirm', { quote_id: q.quote_id });
    expect(r.json.booking.status).toBe('cancelled');
    expect((await journal((await row(b.ref)).id)).reduce((a, l) => a + (l.account === '1400' ? l.debit - l.credit : 0), 0)).toBe(0);
    expect(await db.first<any>("SELECT provider, amount_minor FROM payments WHERE kind='refund' AND booking_id=?", (await row(b.ref)).id)).toEqual({ provider: 'viator', amount_minor: 8500 });
    expect((await lookup(b)).json.booking.voucher).toBeUndefined();
  });
  it('notices a tour the operator cancelled itself', async () => {
    const b = await start();
    await complete(b);
    viator.bookings.get((await row(b.ref)).supplier_order_id)!.status = 'CANCELED';
    await later(b.ref, 6 * 60_000);
    expect((await staff(b.ref, 'sync')).json.booking.status).toBe('cancelled');
    expect(await events(b.ref)).toMatch(/Viator did not report the refund amount/);
  });
  it('keeps a restricted ticket off the page', async () => {
    const b = await start();
    await complete(b);
    await db.run('UPDATE bookings SET voucher=? WHERE ref=?', JSON.stringify({ url: 'https://www.viator.com/ticket?code=SECRET', format: 'PDF', restricted: true }), b.ref);
    const r = await lookup(b);
    expect(r.json.booking.voucher).toEqual({ by_email: true });
    expect(r.text).not.toContain('SECRET');
  });
  it('stops selling when it is switched off', async () => {
    const at = await pick();
    await call('POST', '/api/admin/connectors/viator_main/enabled', { enabled: false });
    expect((await pub('GET', `/api/checkout/tour?s=${at.s}&o=${at.o}`)).json.code).toBe('supplier_off');
    const b = (await advanceBooking(ctx, 'nope'));
    expect(b).toBeNull();
  });

  it('tells customers why a tour failed, but not about the set-up behind it', () => {
    expect(publicReason({ error: 'This tour is no longer offered.' })).toBe('This tour is no longer offered.');
    for (const error of ['The booking could not be made: Viator key is not set (Admin → Booking suppliers → Viator)', 'Released by staff: no tour was booked', null]) expect(publicReason({ error })).toBe('');
  });
});
