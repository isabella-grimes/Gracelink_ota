/**
 * Direct selling end to end, on the real Hono app + SQLite, with Duffel and Stripe answered by the
 * in-memory mock (dev/mock-booking.ts) at their production URLs:
 * search → quote → book → Stripe Checkout → signed webhook → ticket → capture → invoice + journal,
 * then the customer's booking page, refunds, cancellation, failure paths and accounting.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { signStripePayload } from '@gracelink/core';
import { createApp } from '../src/app';
import { bookingHousekeeping, retryMail, sendBookingEmail, getBooking } from '../src/booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';
import { pdfText } from './pdf-text';

const KEY = Buffer.alloc(32, 9).toString('base64');
const sent: any[] = [];
const env = {
  ENCRYPTION_KEY: KEY, SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example',
  EMAIL_FROM: 'bookings@gracelink.example', EMAIL: { send: async (m: unknown) => { sent.push(m); return { messageId: 'm1' }; } },
} as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };

const WHSEC = 'whsec_test_0123456789abcdef';
const mock = createBookingMock({ base: 'https://mock.test', duffelToken: 'duffel_test_token', stripeKey: 'sk_test_51AbCdEfGhIjKl' });
const realFetch = globalThis.fetch;
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const u = new URL(url);
  if (u.hostname === 'cloudflare-dns.com') {
    return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  }
  const target = u.hostname === 'api.duffel.com' ? 'https://mock.test/duffel' : u.hostname === 'api.stripe.com' ? 'https://mock.test/stripe' : null;
  if (target) {
    const r = await mock.handle(new Request(target + u.pathname + u.search, { method: init.method || 'GET', headers: init.headers, body: init.body }));
    if (r) return r;
  }
  return realFetch(input, init);
}) as typeof fetch;

let cookie = '';
let csrf = '';
async function call(method: string, path: string, body?: unknown, opts: { auth?: boolean; headers?: Record<string, string>; raw?: string; as?: { cookie: string; csrf: string } } = {}) {
  const who = opts.as ?? { cookie, csrf };
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.7', ...(opts.headers || {}) };
  if (opts.auth !== false && who.cookie) headers.cookie = who.cookie;
  if (method !== 'GET' && opts.auth !== false && who.csrf) headers['x-csrf-token'] = who.csrf;
  const res = await app.request(path, { method, headers, body: opts.raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  await flush();
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* html or csv */ }
  return { status: res.status, json, text, headers: res.headers };
}
async function login(email: string, password: string) {
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.8' }, body: JSON.stringify({ email, password }) });
  expect(r.status).toBe(200);
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: ((await r.json()) as any).csrfToken as string };
}

const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const DEPART = future(45);
const RETURN = future(52);
const adult = (over: Record<string, unknown> = {}) => ({
  type: 'adult', title: 'mr', given_name: 'Adam', family_name: 'Khan', gender: 'm', born_on: '1988-04-12',
  document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(900) }, ...over,
});
const contact = { email: 'Adam.Khan@Example.com', phone: '+447350490078' };

async function stripeWebhook(event: unknown, secret = WHSEC) {
  const raw = JSON.stringify(event);
  return call('POST', '/api/payments/stripe/webhook', undefined, { auth: false, raw, headers: { 'stripe-signature': await signStripePayload(raw, secret), 'content-type': 'application/json' } });
}
let evtSeq = 0;
async function pay(bookingId: string) {
  const b = (await db.first<{ stripe_session_id: string }>('SELECT stripe_session_id FROM bookings WHERE id=?', bookingId))!;
  mock.completeSession(mock.state.sessions.get(b.stripe_session_id)!);
  return stripeWebhook({ id: `evt_${++evtSeq}`, type: 'checkout.session.completed', data: { object: { id: b.stripe_session_id, object: 'checkout.session', client_reference_id: bookingId, metadata: { booking_id: bookingId } } } });
}
async function searchDirect(currency = 'GBP') {
  const r = await call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: DEPART, returnDate: RETURN, adults: 1, currency }, { auth: false });
  expect(r.status).toBe(200);
  return r;
}
let ipSeq = 10;
async function bookOne(): Promise<{ id: string; ref: string; token: string; url: string; sell: number }> {
  const ip = { headers: { 'cf-connecting-ip': `198.51.100.${++ipSeq}` }, auth: false };
  const s = await searchDirect();
  const offer = s.json.offers.find((o: any) => o.direct);
  const q = await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${offer.id}`, undefined, ip);
  expect(q.status).toBe(200);
  const r = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: offer.id, expected: { amount_minor: q.json.quote.sell_minor, currency: q.json.quote.currency }, passengers: [adult()], contact, accept_terms: true }, ip);
  expect(r.status, r.text).toBe(200);
  const row = (await db.first<{ id: string }>('SELECT id FROM bookings WHERE ref=?', r.json.ref))!;
  return { id: row.id, ref: r.json.ref, token: r.json.token, url: r.json.url, sell: q.json.quote.sell_minor };
}
const status = async (id: string) => (await db.first<{ status: string }>('SELECT status FROM bookings WHERE id=?', id))!.status;

beforeAll(async () => {
  expect((await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: 'correct horse battery staple' })).status).toBe(200);
  ({ cookie, csrf } = await login('owner@gracelink.example', 'correct horse battery staple'));
});
const count = async (sql: string, ...p: unknown[]) => (await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`, ...p))!.n;

describe('direct selling: setup', () => {
  it('connects Duffel with an encrypted token', async () => {
    const list = await call('GET', '/api/admin/connectors');
    const d = list.json.connectors.find((c: any) => c.builtin === 'duffel');
    expect(d).toBeTruthy();
    expect(d.enabled).toBe(false);
    expect((await call('POST', `/api/admin/connectors/${d.id}/enabled`, { enabled: true })).status).toBe(400);
    expect((await call('PUT', `/api/admin/connectors/${d.id}/secrets/access_token`, { value: 'duffel_test_token' })).status).toBe(200);
    expect((await call('POST', `/api/admin/connectors/${d.id}/enabled`, { enabled: true })).status).toBe(200);
    const t = await call('POST', `/api/admin/connectors/${d.id}/health`);
    expect(t.json?.ok ?? t.json?.health?.ok ?? true).toBeTruthy();
  });

  const payLogos = async () => (await call('GET', '/api/pay-logos', undefined, { auth: false })).json.logos;

  it('hides directly bookable fares while selling is off', async () => {
    const r = await searchDirect();
    expect(r.json.offers).toHaveLength(0);
  });

  it('refuses to switch selling on before card payments are set up, then stores Stripe keys masked', async () => {
    const sel = await call('GET', '/api/admin/selling');
    expect(sel.json.setup.enabled).toBe(false);
    expect(sel.json.suppliers.map((s: any) => s.id)).toEqual(expect.arrayContaining(['duffel', 'amadeus', 'sabre']));
    expect((await call('PUT', '/api/admin/selling', { ...sel.json.setup, enabled: true })).status).toBe(400);
    expect((await call('PUT', '/api/admin/payments/stripe', { secretKey: 'pk_test_wrong' })).status).toBe(400);
    expect((await call('PUT', '/api/admin/payments/stripe', { webhookSecret: 'nope' })).status).toBe(400);
    const p = await call('PUT', '/api/admin/payments/stripe', { secretKey: 'sk_test_51AbCdEfGhIjKl', webhookSecret: WHSEC });
    expect(p.status).toBe(200);
    expect(p.json.stripe).toMatchObject({ ready: true, mode: 'test' });
    expect(p.text).not.toContain('sk_test_51AbCdEfGhIjKl');
    expect(p.text).not.toContain(WHSEC);
    const pay = await call('GET', '/api/admin/payments');
    expect(pay.json.webhookUrl).toBe('https://gracelink.example/api/payments/stripe/webhook');
    expect((await call('POST', '/api/admin/payments/stripe/test')).json).toMatchObject({ ok: true, livemode: false });
    const stored = await db.all<{ ciphertext: string }>('SELECT ciphertext FROM app_secrets');
    expect(stored.every((s) => !s.ciphertext.includes('sk_test_51AbCdEfGhIjKl'))).toBe(true);
    expect(await payLogos()).toEqual([]); // Stripe is ready, but nothing is sold on the site yet
  });

  it('switches selling on with a markup and VAT on the margin', async () => {
    const sel = await call('GET', '/api/admin/selling');
    const setup = {
      ...sel.json.setup, enabled: true,
      defaultMarkup: { ...sel.json.setup.defaultMarkup, percent: 5, fixed: 10 },
      vat: { ...sel.json.setup.vat, treatment: 'margin_inclusive', rate: 20, showOnInvoice: true, note: 'VAT on our service fee only' },
      company: { ...sel.json.setup.company, vatNumber: 'GB123456789', address: '1 Test Street, London' },
    };
    const r = await call('PUT', '/api/admin/selling', setup);
    expect(r.status, r.text).toBe(200);
    // duplicate rule ids are refused
    const dup = { id: 'a', percent: 1 };
    expect((await call('PUT', '/api/admin/selling', { ...setup, markupRules: [dup, dup] })).status).toBe(400);
    // the terms link is put in an href on the checkout page: script URLs are refused
    for (const termsUrl of ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', '//evil.example/terms', 'http://example.com/terms']) {
      const bad = await call('PUT', '/api/admin/selling', { ...setup, checkout: { ...setup.checkout, termsUrl } });
      expect(bad.status, termsUrl).toBe(400);
    }
    expect((await call('PUT', '/api/admin/selling', { ...setup, checkout: { ...setup.checkout, termsUrl: 'https://gracelinktravel.com/legal/terms' } })).status).toBe(200);
    expect((await call('PUT', '/api/admin/selling', setup)).status).toBe(200);
    expect(await payLogos()).toEqual(['visa', 'mastercard', 'applepay', 'googlepay']);
  });
});

describe('direct selling: customer journey', () => {
  let searchId = '';
  let offer: any;
  let quote: any;
  let booking: { ref: string; token: string; url: string };
  let bookingId = '';

  it('shows bookable fares at the selling price, without supplier cost or ids', async () => {
    const r = await searchDirect();
    expect(r.json.offers.length).toBe(3);
    offer = r.json.offers[0];
    searchId = r.json.search_id;
    expect(offer.direct).toMatchObject({ supplier: 'duffel', test_mode: true });
    // cheapest mock fare: 149 × 1 + 38 × 2 = 225.00; +5% (11.25) + 10 → 246.25 → rounded up to 247
    expect(offer).toMatchObject({ price: 247, currency: 'GBP' });
    expect(r.text).not.toContain('_supplier');
    expect(r.text).not.toContain('supplier_amount');
    expect(r.text).not.toMatch(/off_[a-z0-9]{6,}/);
    expect(r.text).not.toContain('duffel_test_token');
  });

  it('sends "Book" clicks to GraceLink checkout, not to a partner', async () => {
    const r = await call('GET', `/api/go/${searchId}/${offer.id}`, undefined, { auth: false });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`https://gracelink.example/checkout/?s=${searchId}&o=${offer.id}`);
  });

  it('re-checks the fare with the airline before the passenger form', async () => {
    const r = await call('GET', `/api/checkout/quote?s=${searchId}&o=${offer.id}`, undefined, { auth: false });
    expect(r.status).toBe(200);
    quote = r.json.quote;
    expect(quote).toMatchObject({ sell_minor: 24700, currency: 'GBP', price_changed: false, passenger_types: ['adult'], documents_required: true, test_mode: true });
    expect(r.text).not.toContain('_supplier');
    expect((await call('GET', '/api/checkout/quote?s=../x&o=1', undefined, { auth: false })).status).toBe(400);
  });

  it('refuses a stale price, bad passengers and unaccepted terms', async () => {
    const base = { s: searchId, o: offer.id, passengers: [adult()], contact, accept_terms: true };
    const stale = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 20000, currency: 'GBP' } }, { auth: false });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('price_changed');
    expect(stale.json.quote.sell_minor).toBe(24700);
    const noPassport = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult({ document: undefined })] }, { auth: false });
    expect(noPassport.status).toBe(422);
    const expired = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult({ document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(50) } })] }, { auth: false });
    expect(expired.status).toBe(422);
    const child = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult({ born_on: future(-3000) })] }, { auth: false });
    expect(child.status).toBe(422);
    const terms = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 24700, currency: 'GBP' }, accept_terms: false }, { auth: false });
    expect(terms.status).toBe(400);
    const arabicName = await call('POST', '/api/checkout/book', { ...base, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult({ given_name: 'آدم' })] }, { auth: false });
    expect(arabicName.status).toBe(400);
    expect(await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM bookings')).toEqual({ n: 0 });
  });

  it('blocks a live Stripe key paired with a sandbox offer before booking', async () => {
    await call('PUT', '/api/admin/payments/stripe', { secretKey: 'sk_live_51AbCdEfGhIjKl' });
    try {
      const r = await call('POST', '/api/checkout/book', { s: searchId, o: offer.id, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult()], contact, accept_terms: true }, { auth: false, headers: { 'cf-connecting-ip': '198.51.100.95' } });
      expect(r.json.code).toBe('payments_off');
      expect(await count('bookings')).toBe(0);
    } finally {
      await call('PUT', '/api/admin/payments/stripe', { secretKey: 'sk_test_51AbCdEfGhIjKl' });
    }
  });

  it('creates the booking and a Stripe Checkout page with manual capture', async () => {
    const body = { s: searchId, o: offer.id, expected: { amount_minor: 24700, currency: 'GBP' }, passengers: [adult()], contact, accept_terms: true };
    const opts = { auth: false, headers: { 'idempotency-key': 'a'.repeat(48), 'cf-connecting-ip': '198.51.100.96' } };
    const r = await call('POST', '/api/checkout/book', body, opts);
    expect((await call('POST', '/api/checkout/book', body, opts)).json).toEqual(r.json);
    expect((await call('POST', '/api/checkout/book', { ...body, locale: 'ar' }, opts)).status).toBe(409);
    expect(await count('bookings')).toBe(1);
    expect((await db.first<any>('SELECT response_enc FROM checkout_attempts')).response_enc).not.toContain(r.json.token);
    expect(r.status, r.text).toBe(200);
    booking = r.json;
    expect(booking.ref).toMatch(/^GL[A-Z0-9]{8}$/);
    expect(booking.url).toMatch(/^https:\/\/mock\.test\/stripe\/pay\/cs_test_/);
    const row = (await db.first<any>('SELECT * FROM bookings WHERE ref=?', booking.ref))!;
    bookingId = row.id;
    expect(row).toMatchObject({ status: 'awaiting_payment', sell_minor: 24700, supplier_minor: 22500, markup_minor: 2200, currency: 'GBP', email: 'adam.khan@example.com' });
    expect(row.passengers_enc).not.toContain('P1234567');
    expect(row.access_hash).not.toContain(booking.token);
    const cs = mock.state.calls.find((c) => c.path === '/stripe/v1/checkout/sessions' && c.body?.mode === 'payment')!.body;
    expect(cs).toMatchObject({ mode: 'payment', client_reference_id: bookingId, payment_intent_data: { capture_method: 'manual' } });
    expect(cs.line_items[0].price_data).toMatchObject({ currency: 'gbp', unit_amount: '24700' });
    expect(cs.success_url).toBe(`https://gracelink.example/booking/?ref=${booking.ref}&paid=1`);
  });

  it('ignores webhooks with a bad signature', async () => {
    const evt = { id: 'evt_bad', type: 'checkout.session.completed', data: { object: { client_reference_id: bookingId } } };
    expect((await stripeWebhook(evt, 'whsec_wrong_secret_00')).status).toBe(400);
    expect(await status(bookingId)).toBe('awaiting_payment');
  });

  it('on payment: orders the ticket, captures the card, issues the invoice and books the journal', async () => {
    const r = await pay(bookingId);
    expect(r.status).toBe(200);
    const row = (await db.first<any>('SELECT * FROM bookings WHERE id=?', bookingId))!;
    expect(row.status, row.error).toBe('confirmed');
    expect(row.supplier_ref).toMatch(/^[A-Z0-9]{6}$/);
    expect(JSON.parse(row.tickets)).toHaveLength(1);
    // margin 2200 includes VAT at 20%: 2200 × 20 / 120 = 367
    expect(row.vat_minor).toBe(367);
    // the order was paid from the Duffel balance at the exact supplier price, with the passport
    const order = mock.state.calls.find((c) => c.path === '/duffel/air/orders')!.body;
    expect(order.payments).toEqual([{ type: 'balance', amount: '225.00', currency: 'GBP' }]);
    expect(order.passengers[0]).toMatchObject({ given_name: 'Adam', family_name: 'Khan', identity_documents: [{ type: 'passport', unique_identifier: 'P1234567', issuing_country_code: 'GB' }] });
    expect(order.metadata).toEqual({ gracelink_ref: booking.ref });
    const capture = mock.state.calls.find((c) => /\/capture$/.test(c.path));
    expect(capture).toBeTruthy();
    expect(await db.first('SELECT status, fee_minor FROM payments WHERE booking_id=?', bookingId)).toEqual({ status: 'captured', fee_minor: Math.round(24700 * 0.015) + 20 });
    const inv = (await db.first<any>("SELECT * FROM invoices WHERE booking_id=? AND kind='invoice'", bookingId))!;
    expect(inv.number).toBe(`TEST-GLT-${new Date().getFullYear()}-000001`);
    expect(inv).toMatchObject({ total_minor: 24700, vat_minor: 367, currency: 'GBP' });
    const kinds = (await db.all<{ kind: string }>('SELECT kind FROM journal_entries WHERE booking_id=? ORDER BY kind', bookingId)).map((k) => k.kind);
    expect(kinds).toEqual(['cost', 'fee', 'sale']);
    expect(sent.some((m) => m.subject === `Your booking ${booking.ref} is confirmed` && m.to === 'adam.khan@example.com')).toBe(true);
    // no passport number or supplier secrets in the provider logs
    const logs = await db.all<any>("SELECT * FROM provider_logs");
    const dump = JSON.stringify(logs);
    expect(dump).not.toContain('P1234567');
    expect(dump).not.toContain('duffel_test_token');
    expect(dump).not.toContain('sk_test_51AbCdEfGhIjKl');
  });

  it('handles each Stripe event once', async () => {
    const before = mock.state.calls.length;
    const evt = { id: `evt_${evtSeq}`, type: 'checkout.session.completed', data: { object: { client_reference_id: bookingId } } };
    const r = await stripeWebhook(evt);
    expect(r.json).toEqual({ ok: true, duplicate: true });
    expect(mock.state.calls.length).toBe(before);
    // a fresh event for a confirmed booking changes nothing either
    const again = await stripeWebhook({ ...evt, id: 'evt_other' });
    expect(again.status).toBe(200);
    expect(mock.state.calls.filter((c) => c.path === '/duffel/air/orders')).toHaveLength(1);
  });

  it('shows the booking to the customer by token or by reference + email, never otherwise', async () => {
    const byToken = await call('POST', '/api/booking/lookup', { ref: booking.ref, token: booking.token }, { auth: false });
    expect(byToken.status).toBe(200);
    expect(byToken.json.booking).toMatchObject({ ref: booking.ref, status: 'confirmed', total: { amount_minor: 24700, currency: 'GBP' }, test_mode: true });
    expect(byToken.json.booking.passengers[0]).toMatchObject({ name: 'MR Adam Khan' });
    expect(byToken.json.booking.passengers[0].tickets[0]).toMatch(/^125\d+/);
    expect(byToken.text).not.toContain('P1234567');
    expect(byToken.text).not.toContain('supplier_minor');
    const byEmail = await call('POST', '/api/booking/lookup', { ref: booking.ref.toLowerCase(), email: ' ADAM.KHAN@example.com ' }, { auth: false });
    expect(byEmail.status).toBe(200);
    expect((await call('POST', '/api/booking/lookup', { ref: booking.ref, email: 'someone@else.com' }, { auth: false })).status).toBe(404);
    expect((await call('POST', '/api/booking/lookup', { ref: booking.ref, token: 'x'.repeat(32) }, { auth: false })).status).toBe(404);
    expect((await call('POST', '/api/booking/lookup', { ref: booking.ref }, { auth: false })).status).toBe(404);
  });

  const paper = (path: string, form: Record<string, string>, ip = '198.51.100.41') => app.request(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip }, body: new URLSearchParams(form).toString() });

  it('gives the customer the invoice and the confirmation as PDF files', async () => {
    const number = `TEST-GLT-${new Date().getFullYear()}-000001`;
    const r = await paper('/api/booking/invoice', { ref: booking.ref, token: booking.token });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="${number}.pdf"`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const inv = (await pdfText(await r.arrayBuffer())).text;
    for (const t of [number, 'GB123456789', 'Booking service fee', '£247.00', 'TEST: not a real sale']) expect(inv).toContain(t);

    const c = await paper('/api/booking/pdf', { ref: booking.ref, email: 'adam.khan@example.com' });
    expect(c.headers.get('content-disposition')).toBe(`attachment; filename="GraceLink-booking-${booking.ref}.pdf"`);
    const conf = (await pdfText(await c.arrayBuffer())).text;
    for (const t of ['Booking confirmation', booking.ref, 'MR Adam Khan', '£247.00']) expect(conf).toContain(t);
    // each flight with its number and who really flies: the first part of the way out is flown by another airline
    for (const t of [/Duffel Airways\s+ZZ0210/, /Duffel Airways\s+ZZ0211/, /Operated by AJet, Duffel Airways/]) expect(conf).toMatch(t);
    expect(conf).not.toMatch(/4567|225\.00/); // no passport, not what the ticket cost us
    const ar = await paper('/api/booking/pdf?lang=ar', { ref: booking.ref, token: booking.token });
    expect((await pdfText(await ar.arrayBuffer())).text).toMatch(/[\u0600-\u06ff\ufb50-\ufeff]/);
  });

  it('gives no paper to anybody else, and not without end', async () => {
    for (const path of ['/api/booking/invoice', '/api/booking/pdf']) {
      for (const form of [{ ref: booking.ref, email: 'someone@else.com' }, { ref: booking.ref, token: 'x'.repeat(32) }, { ref: booking.ref }, { ref: 'GLAAAAAAAA', email: 'adam.khan@example.com' }, { ref: "GL' OR 1=1" }] as Record<string, string>[]) {
        expect((await paper(path, form, '198.51.100.42')).status, `${path} ${JSON.stringify(form)}`).toBe(404);
      }
    }
    expect((await paper('/api/booking/pdf', { ref: booking.ref, token: booking.token }, '198.51.100.42')).status).toBe(429);
    for (const path of [`/bookings/${bookingId}/pdf`, '/invoices?mode=test&format=pdf', '/sales/summary?mode=test&format=pdf', '/accounting/reports?mode=test&format=pdf', '/accounting/journal?mode=test&format=pdf']) {
      expect((await call('GET', `/api/admin${path}`, undefined, { auth: false })).status, path).toBe(401);
    }
  });

  it('gives staff the same papers and the reports as PDF', async () => {
    const pdf = async (path: string) => {
      const r = await app.request(`/api/admin${path}`, { headers: { cookie, 'cf-connecting-ip': '198.51.100.7' } });
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type')).toBe('application/pdf');
      return { name: r.headers.get('content-disposition'), text: (await pdfText(await r.arrayBuffer())).text };
    };
    const inv = (await call('GET', '/api/admin/invoices?mode=test')).json.invoices[0];
    expect((await pdf(`/invoices/${inv.id}/pdf`)).text).toContain(inv.number);
    expect((await pdf(`/bookings/${bookingId}/pdf`)).text).toContain(booking.ref);
    const list = await pdf('/invoices?mode=test&format=pdf');
    expect(list.name).toMatch(/^attachment; filename="gracelink-invoices-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.pdf"$/);
    expect(list.text.replace(/\s/g, '')).toContain(inv.number);
    const sales = await pdf('/sales/summary?mode=test&format=pdf');
    for (const t of ['Sales report', '£247.00', '£22.00', 'Duffel']) expect(sales.text).toContain(t);
    expect((await pdf('/accounting/reports?mode=test&format=pdf')).text).toContain('Trial balance');
    expect((await pdf('/accounting/journal?mode=test&format=pdf')).text).toContain(booking.ref);
    expect((await call('GET', '/api/admin/invoices/nope/pdf')).status).toBe(404);
    expect((await call('GET', '/api/admin/bookings/nope/pdf')).status).toBe(404);
  });

  it('shows the booking to staff with the passport masked, and accounts that balance', async () => {
    const list = await call('GET', '/api/admin/bookings?mode=test');
    expect(list.json.bookings[0]).toMatchObject({ ref: booking.ref, status: 'confirmed' });
    const d = await call('GET', `/api/admin/bookings/${bookingId}`);
    expect(d.json.booking.passengers[0].passport.number).toBe('••••4567');
    expect(d.text).not.toContain('P1234567');
    expect(d.text).not.toContain('access_hash');
    expect(d.json.booking.invoices).toHaveLength(1);
    const rep = await call('GET', '/api/admin/accounting/reports?mode=test');
    const tb = rep.json.trialBalance as any[];
    for (const cur of new Set(tb.map((r) => r.currency))) {
      const rows = tb.filter((r) => r.currency === cur);
      expect(rows.reduce((a, r) => a + r.debit, 0)).toBe(rows.reduce((a, r) => a + r.credit, 0));
    }
    const pl = rep.json.profitAndLoss.find((p: any) => p.currency === 'GBP');
    // margin 2200 − VAT 367 − card fee 391 = 1442
    expect(pl.profit).toBe(2200 - 367 - (Math.round(24700 * 0.015) + 20));
    expect(rep.json.vat.find((v: any) => v.currency === 'GBP')).toMatchObject({ payable: 367 });
    const csv = await call('GET', '/api/admin/accounting/journal?mode=test&format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.text.split('\r\n')[0]).toBe('Entry,Date,Type,Description,Account code,Account,Debit,Credit,Currency,Reference');
    const sum = await call('GET', '/api/admin/sales/summary?mode=test');
    expect(sum.json.totals[0]).toMatchObject({ currency: 'GBP', bookings: 1, sales: 24700, margin: 2200 });
  });

  it('excludes test sales, invoices and journals from default production reports', async () => {
    expect((await call('GET', '/api/admin/sales/summary')).json).toMatchObject({ totals: [], checkouts: 0 });
    expect((await call('GET', '/api/admin/invoices')).json.invoices).toEqual([]);
    const modes = (await call('GET', '/api/admin/sales/modes')).json;
    expect(modes.live).toBe(0);
    expect(modes.test).toBeGreaterThan(0);
    expect((await call('GET', '/api/admin/accounting/journal?format=csv')).text).not.toContain(booking.ref);
    expect((await call('GET', '/api/admin/accounting/reports')).json.profitAndLoss).toEqual([]);
    await db.run("UPDATE bookings SET fee_currency='SAR' WHERE id=?", bookingId);
    expect((await call('GET', '/api/admin/sales/summary?mode=test')).json.totals[0].fees).toBeNull();
    await db.run("UPDATE bookings SET fee_currency='GBP' WHERE id=?", bookingId);
  });

  it('retries failed confirmation delivery only once after recovery', async () => {
    const mail = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const instance = { ...ctx, env: { ...env, EMAIL: { send: mail } } };
    await sendBookingEmail(instance, (await getBooking(ctx, bookingId))!, 'confirmed');
    await db.run('UPDATE mail_retries SET due_at=0');
    await Promise.all([retryMail(instance), retryMail(instance)]);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(await count('mail_retries')).toBe(0);
  });

  it('refunds part of the payment with a credit note, never more than was paid', async () => {
    const viewer = await call('POST', '/api/admin/users', { email: 'viewer@gracelink.example', role: 'viewer', password: 'viewer password 123' });
    expect(viewer.status).toBe(201);
    const v = await login('viewer@gracelink.example', 'viewer password 123');
    expect((await call('POST', `/api/admin/bookings/${bookingId}/refund`, { amount: '10', reason: 'goodwill' }, { as: v })).status).toBe(403);
    const vd = await call('GET', `/api/admin/bookings/${bookingId}`, undefined, { as: v });
    expect(vd.json.booking.passengers[0].passport).toBeUndefined();

    const r = await call('POST', `/api/admin/bookings/${bookingId}/refund`, { amount: '60.00', reason: 'Seat not as booked' });
    expect(r.status, r.text).toBe(200);
    expect(r.json.result.credit_note).toBe(`TEST-GLTCN-${new Date().getFullYear()}-000001`);
    expect(r.json.booking.refunded_minor).toBe(6000);
    expect((await call('POST', `/api/admin/bookings/${bookingId}/refund`, { amount: '187.01', reason: 'too much' })).status).toBe(400);
    expect((await call('POST', `/api/admin/bookings/${bookingId}/refund`, { amount: '-1', reason: 'negative' })).status).toBe(400);
    const cn = await call('GET', '/api/admin/invoices?mode=test&kind=credit_note');
    expect(cn.json.invoices).toHaveLength(1);
    const html = await call('GET', `/api/admin/invoices/${cn.json.invoices[0].id}/html`);
    expect(html.text).toContain(`TEST-GLT-${new Date().getFullYear()}-000001`); // the credit note names the invoice it credits
  });

  it('cancels the airline booking and records the airline refund', async () => {
    const q = await call('POST', `/api/admin/bookings/${bookingId}/cancel-quote`);
    expect(q.status, q.text).toBe(200);
    expect(q.json.result).toMatchObject({ refund_minor: 16500, currency: 'GBP', refund_to: 'balance' });
    const c = await call('POST', `/api/admin/bookings/${bookingId}/cancel-confirm`, { quote_id: q.json.result.quote_id });
    expect(c.status, c.text).toBe(200);
    expect(c.json.booking.status).toBe('cancelled');
    expect(await db.first("SELECT COUNT(*) AS n FROM journal_entries WHERE booking_id=? AND kind='supplier_refund'", bookingId)).toEqual({ n: 1 });
    const audit = await db.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'booking.%'");
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['booking.refund', 'booking.cancel-confirm']));
  });
});

describe('direct selling: when things go wrong', () => {
  it('releases the card when the airline refuses the order', async () => {
    const b = await bookOne();
    mock.state.failNextOrder = 'refused';
    await pay(b.id);
    expect(await status(b.id)).toBe('failed');
    const pi = (await db.first<{ stripe_payment_intent: string }>('SELECT stripe_payment_intent FROM bookings WHERE id=?', b.id))!.stripe_payment_intent;
    expect(mock.state.intents.get(pi)!.status).toBe('canceled');
    expect(await db.first("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id)).toEqual({ status: 'released' });
    expect(await db.first('SELECT COUNT(*) AS n FROM invoices WHERE booking_id=?', b.id)).toEqual({ n: 0 });
    expect(sent.some((m) => m.subject === `Your booking ${b.ref} could not be completed`)).toBe(true);
  });

  it('releases the card when the airline price rises before ticketing', async () => {
    const b = await bookOne();
    mock.state.priceBump = 15;
    await pay(b.id);
    expect(await status(b.id)).toBe('failed');
    expect(mock.state.calls.filter((c) => c.path === '/duffel/air/orders' && c.body?.metadata?.gracelink_ref === b.ref)).toHaveLength(0);
  });

  it('parks the booking for a person when the order outcome is unknown, and lets staff resolve it', async () => {
    const b = await bookOne();
    mock.state.failNextOrder = 'timeout';
    await pay(b.id);
    expect(await status(b.id)).toBe('needs_attention');
    const pi = (await db.first<{ stripe_payment_intent: string }>('SELECT stripe_payment_intent FROM bookings WHERE id=?', b.id))!.stripe_payment_intent;
    expect(mock.state.intents.get(pi)!.status).toBe('requires_capture'); // never charged blindly
    expect((await call('POST', `/api/admin/bookings/${b.id}/attach-order`, { order_id: 'ord_doesnotexist' })).status).toBe(409);
    const r = await call('POST', `/api/admin/bookings/${b.id}/release`);
    expect(r.status, r.text).toBe(200);
    expect(r.json.booking.status).toBe('failed');
    expect(mock.state.intents.get(pi)!.status).toBe('canceled');
  });

  it('never tickets on a payment that does not match the booking', async () => {
    const b = await bookOne();
    const row = (await db.first<{ stripe_session_id: string }>('SELECT stripe_session_id FROM bookings WHERE id=?', b.id))!;
    const cs = mock.state.sessions.get(row.stripe_session_id)!;
    cs.amount = 100; // e.g. a tampered session
    await pay(b.id);
    expect(await status(b.id)).toBe('failed');
    expect(mock.state.calls.filter((c) => c.path === '/duffel/air/orders' && c.body?.metadata?.gracelink_ref === b.ref)).toHaveLength(0);
  });

  it('expires unpaid checkouts', async () => {
    const b = await bookOne();
    const row = (await db.first<{ stripe_session_id: string }>('SELECT stripe_session_id FROM bookings WHERE id=?', b.id))!;
    mock.state.sessions.get(row.stripe_session_id)!.status = 'expired';
    await stripeWebhook({ id: 'evt_exp', type: 'checkout.session.expired', data: { object: { id: row.stripe_session_id, client_reference_id: b.id } } });
    expect(await status(b.id)).toBe('expired');
  });

  it('catches up from the scheduled job when the webhook never arrives', async () => {
    const b = await bookOne();
    const row = (await db.first<{ stripe_session_id: string }>('SELECT stripe_session_id FROM bookings WHERE id=?', b.id))!;
    mock.completeSession(mock.state.sessions.get(row.stripe_session_id)!);
    await db.run('UPDATE bookings SET updated_at=? WHERE id=?', Date.now() - 5 * 60_000, b.id);
    await bookingHousekeeping(ctx);
    await flush();
    expect(await status(b.id)).toBe('confirmed');
    expect(await db.first<{ number: string }>("SELECT number FROM invoices WHERE booking_id=? AND kind='invoice'", b.id)).toEqual({ number: `TEST-GLT-${new Date().getFullYear()}-000002` });
  });

  it('turns selling off cleanly: no bookable fares, no new checkouts', async () => {
    const sel = await call('GET', '/api/admin/selling');
    expect((await call('PUT', '/api/admin/selling', { ...sel.json.setup, enabled: false })).status).toBe(200);
    const r = await searchDirect();
    expect(r.json.offers).toHaveLength(0);
    expect((await call('GET', '/api/checkout/quote?s=abcd1234&o=abcd1234', undefined, { auth: false })).status).toBe(503);
    await call('PUT', '/api/admin/selling', { ...sel.json.setup, enabled: true });
  });
});

describe('Stripe: refunds made elsewhere, failed refunds and chargebacks', () => {
  let b: Awaited<ReturnType<typeof bookOne>>;
  let intent = '';
  const event = (type: string, object: any, created = Math.floor(Date.now() / 1000)) => stripeWebhook({ id: `evt_${++evtSeq}`, type, created, livemode: false, data: { object } });
  const refundObj = (id: string, amount: number, status = 'succeeded', over: any = {}) => ({ id, object: 'refund', amount, currency: 'gbp', payment_intent: intent, status, metadata: {}, ...over });
  const detail = async () => (await call('GET', `/api/admin/bookings/${b.id}`)).json.booking;
  /** what the books say is in the Stripe account from this booking */
  const clearing = async () => (await db.first<{ s: number }>("SELECT SUM(l.debit-l.credit) AS s FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.booking_id=? AND l.account='1100'", b.id))!.s;
  let paidIn = 0;

  beforeAll(async () => {
    b = await bookOne();
    await pay(b.id);
    expect(await status(b.id)).toBe('confirmed');
    intent = (await db.first<{ i: string }>('SELECT stripe_payment_intent AS i FROM bookings WHERE id=?', b.id))!.i;
    paidIn = await clearing();
  });

  it('records a refund made in the Stripe dashboard once, with its credit note and journal entry', async () => {
    expect((await event('refund.created', refundObj('re_dash1', 2500, 'pending'))).status).toBe(200);
    expect((await event('refund.updated', refundObj('re_dash1', 2500))).status).toBe(200);
    await event('refund.updated', refundObj('re_dash1', 2500, 'pending')); // late and out of order
    const d = await detail();
    expect(d.refunded_minor).toBe(2500);
    const p = d.payments.filter((x: any) => x.kind === 'refund');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ provider_ref: 're_dash1', status: 'succeeded', amount_minor: 2500, reason: 'Refunded in the Stripe dashboard' });
    expect(d.invoices.filter((i: any) => i.kind === 'credit_note')).toHaveLength(1);
    expect(await clearing()).toBe(paidIn - 2500);
  });

  it('a refund that fails later voids the credit note, reverses the books and alerts staff', async () => {
    await event('refund.failed', refundObj('re_dash1', 2500, 'failed'));
    await event('refund.updated', refundObj('re_dash1', 2500, 'failed'));
    await event('refund.updated', refundObj('re_dash1', 2500, 'succeeded')); // an old event cannot revive it
    const d = await detail();
    expect(d.refunded_minor).toBe(0);
    const cn = d.invoices.find((i: any) => i.kind === 'credit_note');
    expect(cn.voided_at).toBeGreaterThan(0);
    expect((await call('GET', `/api/admin/invoices/${cn.id}/html`)).text).toContain('VOID since');
    expect((await call('GET', '/api/admin/invoices?mode=test&format=csv')).text).toMatch(new RegExp(`${cn.number}.*,void`));
    expect(await clearing()).toBe(paidIn);
    expect(d.events.filter((e: any) => /FAILED/.test(e.message))).toHaveLength(1);
    expect((await call('GET', '/api/admin/bookings?mode=test')).json.alerts.refunds).toMatchObject([{ booking_id: b.id, amount_minor: 2500 }]);
    expect((await call('GET', '/api/admin/sales/summary?mode=test')).json.alerts.refunds).toHaveLength(1);
  });

  it('refunding again clears the alert; an out-of-date screen cannot refund twice', async () => {
    const stale = await call('POST', `/api/admin/bookings/${b.id}/refund`, { amount: '25.00', reason: 'second try', seen: 2500 });
    expect(stale.status).toBe(409);
    const r = await call('POST', `/api/admin/bookings/${b.id}/refund`, { amount: '25.00', reason: 'second try', seen: 0 });
    expect(r.status, r.text).toBe(200);
    expect(r.json.booking.refunded_minor).toBe(2500);
    expect((await call('GET', '/api/admin/bookings?mode=test')).json.alerts.refunds).toEqual([]);
    // Stripe's own event about it changes nothing
    const before = [await count('invoices'), await count('journal_entries'), await count('payments')];
    await event('refund.created', mock.state.refunds.get(r.json.result.refund_id));
    expect([await count('invoices'), await count('journal_entries'), await count('payments')]).toEqual(before);
  });

  it('staff can mark a failed refund as dealt with; a refund that never worked gets no credit note', async () => {
    const notes = await count("invoices WHERE kind='credit_note'");
    await event('refund.failed', refundObj('re_neverok', 1000, 'failed'));
    expect(await count("invoices WHERE kind='credit_note'")).toBe(notes);
    expect((await call('GET', '/api/admin/bookings?mode=test')).json.alerts.refunds).toHaveLength(1);
    expect((await call('POST', `/api/admin/bookings/${b.id}/refund-handled`)).status).toBe(200);
    expect((await call('GET', '/api/admin/bookings?mode=test')).json.alerts.refunds).toEqual([]);
  });

  it('finishes our own refund from the webhook when the request died, under the right name and reason', async () => {
    const owner = (await db.first<{ id: string; email: string }>("SELECT id, email FROM users WHERE role='super_admin'"))!;
    await event('refund.created', refundObj('re_ours', 700, 'succeeded', { metadata: { booking_id: b.id, note: 'Late meal', by: owner.id } }));
    expect((await detail()).payments.find((x: any) => x.provider_ref === 're_ours')).toMatchObject({ reason: 'Late meal', created_by: owner.email });
  });

  it('repairs half-recorded refunds from the scheduled job', async () => {
    const old = Date.now() - 5 * 60_000;
    await db.run("INSERT INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,provider_ref,created_at,updated_at) VALUES('pay_x',?,'stripe','refund','succeeded',300,'GBP','re_half',?,?)", b.id, old, old);
    await bookingHousekeeping(ctx);
    expect(await count("journal_entries WHERE source_key='refund:re_half'")).toBe(1);
    await db.run("UPDATE payments SET status='failed', handled_at=1, updated_at=? WHERE provider_ref='re_half'", old);
    await bookingHousekeeping(ctx);
    await bookingHousekeeping(ctx);
    expect(await count("journal_entries WHERE source_key='refund_failed:re_half'")).toBe(1);
    expect(await count("invoices WHERE id='inv_re_half' AND voided_at IS NOT NULL")).toBe(1);
    const report = await call('GET', '/api/admin/accounting/reports?mode=test');
    expect(report.status).toBe(200);
    const sums = await db.all<{ d: number; c: number }>('SELECT SUM(debit) AS d, SUM(credit) AS c FROM journal_lines GROUP BY currency');
    expect(sums.every((s) => s.d === s.c)).toBe(true);
  });

  it('never treats a released card hold, or a payment that is not ours, as a refund', async () => {
    const h = await bookOne();
    mock.state.failNextOrder = 'refused';
    await pay(h.id);
    expect(await status(h.id)).toBe('failed');
    const pi = (await db.first<{ i: string }>('SELECT stripe_payment_intent AS i FROM bookings WHERE id=?', h.id))!.i;
    const before = await count('payments');
    await event('refund.created', refundObj('re_hold', h.sell, 'succeeded', { payment_intent: pi }));
    await event('refund.created', refundObj('re_other', 100, 'succeeded', { payment_intent: 'pi_someoneelse' }));
    expect(await count('payments')).toBe(before);
    expect(await count('invoices WHERE booking_id=?', h.id)).toBe(0);
  });

  it('alerts on a chargeback with its deadline, and keeps the newest state', async () => {
    const t = Math.floor(Date.now() / 1000);
    const due = t + 7 * 86400;
    const dispute = (st: string) => ({ id: 'du_test0001', object: 'dispute', amount: b.sell, currency: 'gbp', payment_intent: intent, reason: 'product_not_received', status: st, evidence_details: { due_by: due } });
    expect((await event('charge.dispute.created', dispute('needs_response'), t)).status).toBe(200);
    const list = await call('GET', '/api/admin/bookings?mode=test');
    expect(list.json.alerts.disputes).toMatchObject([{ id: 'du_test0001', ref: b.ref, due_by: due * 1000, live: 0, reason: 'product_not_received' }]);
    expect((await detail()).events.some((e: any) => /disputed the card payment .*reply in Stripe before/.test(e.message))).toBe(true);
    await event('charge.dispute.closed', dispute('lost'), t + 100);
    await event('charge.dispute.updated', dispute('under_review'), t + 50); // older event, delivered late
    const d = await detail();
    expect(d.disputes).toMatchObject([{ status: 'lost' }]);
    expect((await call('GET', '/api/admin/sales/summary?mode=test')).json.alerts.disputes).toEqual([]);
    // a dispute on a payment that is not a booking still shows
    await event('charge.dispute.created', { ...dispute('needs_response'), id: 'du_test0002', payment_intent: 'pi_elsewhere' }, t);
    expect((await call('GET', '/api/admin/bookings?mode=test')).json.alerts.disputes).toMatchObject([{ id: 'du_test0002', booking_id: null, ref: null }]);
    await event('charge.dispute.closed', { ...dispute('won'), id: 'du_test0002', payment_intent: 'pi_elsewhere' }, t + 1);
  });

  it('asks Stripe to send the event again when it could not be stored', async () => {
    const run = db.run.bind(db);
    const spy = vi.spyOn(db, 'run').mockImplementation(async (sql: string, ...p: any[]) => { if (/INSERT INTO disputes/.test(sql)) throw new Error('disk full'); return run(sql, ...p); });
    const evt = { id: 'evt_retry', type: 'charge.dispute.created', created: 5, livemode: true, data: { object: { id: 'du_test0003', object: 'dispute', amount: 5, currency: 'gbp', payment_intent: null, reason: 'general', status: 'won' } } };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await stripeWebhook(evt)).status).toBe(500);
    spy.mockRestore(); quiet.mockRestore();
    expect((await stripeWebhook(evt)).json).toEqual({ ok: true });
    expect(await count("disputes WHERE id='du_test0003'")).toBe(1);
  });

  it('names the permissions a limited key is missing, without creating anything', async () => {
    const sizes = () => [mock.state.sessions.size, mock.state.refunds.size, mock.state.intents.size];
    const before = sizes();
    mock.state.denied = new Set(['charge_write', 'balance_read']);
    const r = await call('POST', '/api/admin/payments/stripe/test');
    expect(r.json).toMatchObject({ ok: false, missing: ['Charges and Refunds: Write', 'Balance: Read'] });
    mock.state.denied = new Set();
    expect((await call('POST', '/api/admin/payments/stripe/test')).json).toMatchObject({ ok: true, missing: [] });
    expect(sizes()).toEqual(before);
    const p = await call('GET', '/api/admin/payments');
    expect(p.json.stripe.fullAccess).toBe(true); // the test key is an sk_ key
    expect(p.json.events).toEqual(expect.arrayContaining(['refund.created', 'refund.failed', 'charge.dispute.created', 'charge.dispute.closed']));
  });
});

describe('accounting tools', () => {
  it('posts balanced manual entries only, and reverses each once', async () => {
    const bad = await call('POST', '/api/admin/accounting/journal', { date: future(0), memo: 'Office rent', lines: [{ account: '6000', debit: '500', currency: 'GBP' }, { account: '1200', credit: '400', currency: 'GBP' }] });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/does not balance/);
    expect((await call('POST', '/api/admin/accounting/journal', { date: future(0), memo: 'Ghost', lines: [{ account: '9999', debit: '5', currency: 'GBP' }, { account: '1200', credit: '5', currency: 'GBP' }] })).status).toBe(400);
    const ok = await call('POST', '/api/admin/accounting/journal', { date: future(0), memo: 'Office rent', lines: [{ account: '6000', debit: '500', currency: 'GBP' }, { account: '1200', credit: '500', currency: 'GBP' }] });
    expect(ok.status, ok.text).toBe(201);
    const rev = await call('POST', `/api/admin/accounting/journal/${ok.json.id}/reverse`);
    expect(rev.status).toBe(201);
    expect((await call('POST', `/api/admin/accounting/journal/${ok.json.id}/reverse`)).status).toBe(409);
    const lines = await db.all<{ account: string; debit: number; credit: number }>('SELECT account, debit, credit FROM journal_lines WHERE entry_id=? ORDER BY line', rev.json.id);
    expect(lines).toEqual([{ account: '6000', debit: 0, credit: 50000 }, { account: '1200', debit: 50000, credit: 0 }]);
  });

  it('does not reverse automatic booking entries', async () => {
    const auto = await db.first<{ id: string }>("SELECT id FROM journal_entries WHERE kind='sale' LIMIT 1");
    expect(auto).toBeTruthy();
    const r = await call('POST', `/api/admin/accounting/journal/${auto!.id}/reverse`);
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/Only manual entries/);
  });

  it('adds accounts, but never archives system accounts', async () => {
    expect((await call('POST', '/api/admin/accounting/accounts', { code: '6100', name: 'Marketing', type: 'expense' })).status).toBe(201);
    expect((await call('POST', '/api/admin/accounting/accounts', { code: '6100', name: 'Again', type: 'expense' })).status).toBe(409);
    expect((await call('PUT', '/api/admin/accounting/accounts/4000', { archived: true })).status).toBe(400);
    expect((await call('PUT', '/api/admin/accounting/accounts/6100', { archived: true })).status).toBe(200);
  });

  it('exports invoices as CSV, safe for spreadsheets', async () => {
    await db.run("UPDATE invoices SET customer_name='=HYPERLINK(\"x\")' WHERE kind='invoice'");
    const r = await call('GET', '/api/admin/invoices?mode=test&format=csv');
    expect(r.headers.get('content-disposition')).toMatch(/attachment; filename="gracelink-invoices-/);
    expect(r.text).toContain(`'=HYPERLINK`);
    expect(r.text).not.toMatch(/,=HYPERLINK/);
  });
});
