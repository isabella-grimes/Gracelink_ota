/**
 * In-memory stand-ins for Duffel (flights), LiteAPI (flights and hotels, see mock-liteapi.ts),
 * Viator (tours, see mock-viator.ts) and Stripe (card payments), for tests and local
 * development only. Response shapes follow the published APIs (Duffel v2, Stripe 2024-06-20)
 * for the fields GraceLink reads. Never used in production: the API only calls these when
 * ENVIRONMENT=development and DEV_DUFFEL_BASE / DEV_LITEAPI_BASE / DEV_VIATOR_BASE / DEV_STRIPE_BASE point here.
 *
 *   const mock = createBookingMock({ base: 'http://localhost:8787/__mock' });
 *   mock.handle(request) -> Response | null   (null: not a mock URL)
 */

import { createLiteApiMock } from './mock-liteapi';
import { createViatorMock } from './mock-viator';

export interface BookingMockOptions {
  /** URL prefix the mock is served under, e.g. https://mock.test or http://localhost:8787/__mock */
  base: string;
  duffelToken?: string;
  liteApiKey?: string;
  viatorKey?: string;
  stripeKey?: string;
  /** Currency the fake airline prices in */
  currency?: string;
  /** called when the fake checkout page is paid (the dev server moves the booking on, as Stripe's webhook would) */
  onPaid?: (session: { id: string; client_reference_id: string }) => void;
}

interface MockOffer { id: string; data: any; requestId: string }
interface MockSession { id: string; status: 'open' | 'complete' | 'expired'; amount: number; currency: string; success_url: string; cancel_url: string; metadata: Record<string, string>; client_reference_id: string; payment_intent: string | null; expires_at: number }
interface MockIntent { id: string; status: string; amount: number; currency: string; metadata: Record<string, string>; amount_received: number }

let seq = 0;
const id = (prefix: string) => `${prefix}_${(Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 8)).replace(/[^a-z0-9]/g, '')}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const duffelError = (status: number, code: string, message: string) => json({ errors: [{ code, message, title: message, type: 'invalid_request_error' }], meta: { status } }, status);
const stripeError = (status: number, message: string, code?: string) => json({ error: { message, code, type: 'invalid_request_error' } }, status);

/** Parse Stripe's bracket form encoding (a[b][c]=1) into nested objects. */
export function parseStripeForm(body: string): any {
  const out: any = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const parts = k.replace(/\]/g, '').split('[');
    let o = out;
    parts.forEach((p, i) => {
      if (i === parts.length - 1) o[p] = v;
      else o = o[p] ??= /^\d+$/.test(parts[i + 1]) ? [] : {};
    });
  }
  return out;
}

const AIRLINES = [
  { code: 'ZZ', name: 'Duffel Airways', base: 182, dur: 395, stops: 0 },
  { code: 'ZZ', name: 'Duffel Airways', base: 149, dur: 610, stops: 1 },
  { code: 'ZZ', name: 'Duffel Airways', base: 236, dur: 380, stops: 0 },
];

function plusMinutes(date: string, hhmm: string, minutes: number): string {
  const t = Date.parse(`${date}T${hhmm}:00Z`) + minutes * 60_000;
  return new Date(t).toISOString().slice(0, 19);
}

function makeOffer(req: any, i: number, currency: string, requestId: string): any {
  const a = AIRLINES[i % AIRLINES.length];
  const pax = (req.passengers as any[]).map((p) => ({ id: id('pas'), type: p.type ?? null, age: p.age ?? null }));
  const seats = pax.filter((p) => p.type !== 'infant_without_seat').length;
  const total = (a.base * seats + 38 * (req.slices.length)).toFixed(2);
  const slices = (req.slices as any[]).map((s, si) => {
    const dep = si === 0 ? ['08:10', '13:45', '19:30'][i % 3] : ['10:05', '16:20', '22:15'][i % 3];
    const segs = a.stops === 0
      ? [{ from: s.origin, to: s.destination, dep: plusMinutes(s.departure_date, dep, 0), arr: plusMinutes(s.departure_date, dep, a.dur), no: String(100 + i * 10 + si).padStart(4, '0') }]
      : [
          { from: s.origin, to: 'IST', dep: plusMinutes(s.departure_date, dep, 0), arr: plusMinutes(s.departure_date, dep, 235), no: String(200 + i * 10 + si).padStart(4, '0') },
          { from: 'IST', to: s.destination, dep: plusMinutes(s.departure_date, dep, 330), arr: plusMinutes(s.departure_date, dep, a.dur), no: String(300 + i * 10 + si).padStart(4, '0') },
        ];
    return {
      duration: `PT${Math.floor(a.dur / 60)}H${a.dur % 60}M`, origin: { iata_code: s.origin }, destination: { iata_code: s.destination },
      segments: segs.map((g) => ({
        departing_at: g.dep, arriving_at: g.arr, origin: { iata_code: g.from }, destination: { iata_code: g.to },
        marketing_carrier: { iata_code: a.code, name: a.name }, marketing_carrier_flight_number: g.no, operating_carrier: g.to === 'IST' ? { iata_code: 'VF', name: 'AJet' } : { iata_code: a.code, name: a.name }, stops: [],
        passengers: pax.filter((p) => p.type !== 'infant_without_seat').map((p) => ({ passenger_id: p.id, cabin_class: req.cabin_class || 'economy', baggages: [{ type: 'checked', quantity: i === 1 ? 0 : 1 }, { type: 'carry_on', quantity: 1 }] })),
      })),
    };
  });
  return {
    id: id('off'), live_mode: false, partial: false, expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    total_amount: total, total_currency: currency, base_amount: total, tax_amount: '0.00',
    owner: { iata_code: a.code, name: a.name, logo_symbol_url: null },
    passenger_identity_documents_required: true,
    conditions: { refund_before_departure: { allowed: i !== 1, penalty_amount: i !== 1 ? '60.00' : null, penalty_currency: i !== 1 ? currency : null }, change_before_departure: { allowed: true, penalty_amount: '40.00', penalty_currency: currency } },
    passengers: pax, slices, offer_request_id: requestId,
  };
}

export function createBookingMock(opts: BookingMockOptions) {
  const base = opts.base.replace(/\/$/, '');
  const duffelToken = opts.duffelToken ?? 'duffel_test_mock';
  const stripeKey = opts.stripeKey ?? 'sk_test_mock';
  const currency = opts.currency ?? 'GBP';
  const liteapi = createLiteApiMock(opts.liteApiKey);
  const viator = createViatorMock(opts.viatorKey);
  const state = {
    offers: new Map<string, MockOffer>(),
    orders: new Map<string, any>(),
    cancellations: new Map<string, any>(),
    sessions: new Map<string, MockSession>(),
    intents: new Map<string, MockIntent>(),
    refunds: new Map<string, any>(),
    /** permissions the Stripe key lacks, e.g. 'charge_write' (a limited key) */
    denied: new Set<string>(),
    idempotency: new Map<string, Response>(),
    /** tests set these to simulate failures */
    failNextOrder: null as null | 'timeout' | 'refused' | 'price',
    priceBump: 0,
    calls: [] as { method: string; path: string; body?: any }[],
  };

  function completeSession(cs: MockSession) {
    if (cs.status !== 'open') return;
    const pi: MockIntent = { id: id('pi'), status: 'requires_capture', amount: cs.amount, currency: cs.currency, metadata: cs.metadata, amount_received: 0 };
    state.intents.set(pi.id, pi);
    cs.status = 'complete';
    cs.payment_intent = pi.id;
  }

  async function duffel(method: string, path: string, url: URL, req: Request): Promise<Response> {
    if (req.headers.get('authorization') !== `Bearer ${duffelToken}`) return duffelError(401, 'unauthorized', 'The access token was not recognised');
    const body = method === 'POST' && req.headers.get('content-type')?.includes('json') ? (await req.json().catch(() => ({})) as any)?.data : undefined;
    state.calls.push({ method, path: '/duffel' + path, body });
    if (method === 'GET' && path === '/air/airlines') return json({ data: [{ iata_code: 'ZZ', name: 'Duffel Airways' }], meta: { after: null } });
    if (method === 'POST' && path === '/air/offer_requests') {
      if (!Array.isArray(body?.slices) || !Array.isArray(body?.passengers)) return duffelError(422, 'validation_required', 'slices and passengers are required');
      const requestId = id('orq');
      for (let i = 0; i < 3; i++) { const o = makeOffer(body, i, currency, requestId); state.offers.set(o.id, { id: o.id, data: o, requestId }); }
      return json({ data: { id: requestId, live_mode: false } }, 201);
    }
    if (method === 'GET' && path === '/air/offers') {
      const rq = url.searchParams.get('offer_request_id');
      const list = [...state.offers.values()].filter((o) => o.requestId === rq).map((o) => o.data)
        .sort((a, b) => Number(a.total_amount) - Number(b.total_amount));
      return json({ data: list, meta: { after: null } });
    }
    let m = path.match(/^\/air\/offers\/(off_[a-z0-9]+)$/);
    if (method === 'GET' && m) {
      const o = state.offers.get(m[1]);
      if (!o) return duffelError(404, 'not_found', 'Offer not found');
      if (state.priceBump) o.data.total_amount = (Number(o.data.total_amount) + state.priceBump).toFixed(2);
      state.priceBump = 0;
      return json({ data: o.data });
    }
    if (method === 'POST' && path === '/air/orders') {
      const fail = state.failNextOrder; state.failNextOrder = null;
      if (fail === 'timeout') return new Response('upstream timeout', { status: 504 });
      if (fail === 'refused') return duffelError(422, 'offer_no_longer_available', 'The selected offer is no longer available');
      const o = state.offers.get(body?.selected_offers?.[0]);
      if (!o) return duffelError(422, 'offer_no_longer_available', 'The selected offer is no longer available');
      const pay = body?.payments?.[0];
      if (!pay || pay.type !== 'balance' || pay.currency !== o.data.total_currency || pay.amount !== o.data.total_amount) return duffelError(422, 'price_changed', 'The payment amount does not match the offer total');
      const pax = body.passengers as any[];
      if (o.data.passenger_identity_documents_required && pax.some((p) => !p.identity_documents?.length && o.data.passengers.find((x: any) => x.id === p.id)?.type !== 'infant_without_seat')) return duffelError(422, 'validation_required', 'Passport details are required');
      const order = {
        id: id('ord'), live_mode: false, booking_reference: Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X'),
        total_amount: o.data.total_amount, total_currency: o.data.total_currency, cancelled_at: null,
        passengers: pax.map((p) => ({ id: p.id, given_name: p.given_name, family_name: p.family_name })),
        documents: pax.map((p, i) => ({ type: 'electronic_ticket', unique_identifier: `125${String(Date.now()).slice(-7)}${i}`, passenger_ids: [p.id] })),
        metadata: body.metadata ?? {},
      };
      state.orders.set(order.id, order);
      return json({ data: order }, 201);
    }
    m = path.match(/^\/air\/orders\/(ord_[a-z0-9]+)$/);
    if (method === 'GET' && m) {
      const o = state.orders.get(m[1]);
      return o ? json({ data: o }) : duffelError(404, 'not_found', 'Order not found');
    }
    if (method === 'POST' && path === '/air/order_cancellations') {
      const o = state.orders.get(body?.order_id);
      if (!o) return duffelError(404, 'not_found', 'Order not found');
      if (o.cancelled_at) return duffelError(422, 'already_cancelled', 'Order already cancelled');
      const c = { id: id('ore'), order_id: o.id, refund_amount: (Number(o.total_amount) - 60).toFixed(2), refund_currency: o.total_currency, refund_to: 'balance', expires_at: new Date(Date.now() + 15 * 60_000).toISOString(), confirmed_at: null, live_mode: false };
      state.cancellations.set(c.id, c);
      return json({ data: c }, 201);
    }
    m = path.match(/^\/air\/order_cancellations\/(ore_[a-z0-9]+)$/);
    if (method === 'GET' && m) {
      const c = state.cancellations.get(m[1]);
      return c ? json({ data: c }) : duffelError(404, 'not_found', 'Cancellation not found');
    }
    m = path.match(/^\/air\/order_cancellations\/(ore_[a-z0-9]+)\/actions\/confirm$/);
    if (method === 'POST' && m) {
      const c = state.cancellations.get(m[1]);
      if (!c) return duffelError(404, 'not_found', 'Cancellation not found');
      if (!c.confirmed_at) { c.confirmed_at = new Date().toISOString(); state.orders.get(c.order_id).cancelled_at = c.confirmed_at; }
      return json({ data: c });
    }
    return duffelError(404, 'not_found', `No mock for ${method} ${path}`);
  }

  async function stripe(method: string, path: string, req: Request): Promise<Response> {
    if (req.headers.get('authorization') !== `Bearer ${stripeKey}`) return stripeError(401, 'Invalid API Key provided');
    const idem = req.headers.get('idempotency-key');
    const key = idem ? `${method} ${path} ${idem}` : null;
    if (key && state.idempotency.has(key)) return state.idempotency.get(key)!.clone();
    const form = method === 'POST' ? parseStripeForm(await req.text()) : {};
    state.calls.push({ method, path: '/stripe' + path, body: form });
    const reply = (r: Response) => { if (key && r.status < 500) state.idempotency.set(key, r.clone()); return r; };
    const needs = path === '/v1/balance' ? 'balance_read' : path.startsWith('/v1/checkout/') ? 'checkout_session_write' : path.startsWith('/v1/payment_intents') ? 'payment_intent_write' : 'charge_write';
    if (state.denied.has(needs)) return stripeError(403, `The provided key does not have the required permissions for this endpoint. Having the '${needs}' permission would allow this request to continue.`);
    if (method === 'GET' && path === '/v1/balance') return json({ object: 'balance', livemode: false, available: [{ amount: 0, currency: 'gbp' }], pending: [] });
    if (method === 'POST' && path === '/v1/checkout/sessions') {
      const li = form.line_items?.[0]?.price_data;
      if (form.payment_intent_data?.capture_method !== 'manual') return reply(stripeError(400, 'Mock expects manual capture'));
      const cs: MockSession = {
        id: id('cs_test'), status: 'open', amount: Number(li?.unit_amount), currency: String(li?.currency), success_url: form.success_url, cancel_url: form.cancel_url,
        metadata: form.metadata ?? {}, client_reference_id: form.client_reference_id, payment_intent: null, expires_at: Number(form.expires_at),
      };
      state.sessions.set(cs.id, cs);
      return reply(json(sessionJson(cs)));
    }
    let m = path.match(/^\/v1\/checkout\/sessions\/(cs_[A-Za-z0-9_]+)$/);
    if (method === 'GET' && m) {
      const cs = state.sessions.get(m[1]);
      return cs ? json(sessionJson(cs)) : stripeError(404, 'No such checkout.session', 'resource_missing');
    }
    m = path.match(/^\/v1\/payment_intents\/(pi_[A-Za-z0-9_]+)(\/capture|\/cancel)?$/);
    if (m) {
      const pi = state.intents.get(m[1]);
      if (!pi) return stripeError(404, 'No such payment_intent', 'resource_missing');
      if (method === 'POST' && m[2] === '/capture') {
        if (pi.status !== 'requires_capture' && pi.status !== 'succeeded') return reply(stripeError(400, `This PaymentIntent could not be captured because it has a status of ${pi.status}.`, 'payment_intent_unexpected_state'));
        pi.status = 'succeeded'; pi.amount_received = pi.amount;
        const expand = JSON.stringify(form.expand ?? []).includes('latest_charge.balance_transaction');
        return reply(json(intentJson(pi, expand)));
      }
      if (method === 'POST' && m[2] === '/cancel') {
        if (pi.status !== 'requires_capture' && pi.status !== 'canceled') return reply(stripeError(400, `Cannot cancel a PaymentIntent with status ${pi.status}`, 'payment_intent_unexpected_state'));
        pi.status = 'canceled';
        return reply(json(intentJson(pi, false)));
      }
      if (method === 'GET' && !m[2]) return json(intentJson(pi, false));
    }
    if (method === 'POST' && path === '/v1/refunds') {
      const pi = state.intents.get(form.payment_intent);
      if (!pi || pi.status !== 'succeeded') return reply(stripeError(400, 'This PaymentIntent has no successful charge to refund', 'charge_not_refundable'));
      const already = [...state.refunds.values()].filter((r) => r.payment_intent === pi.id).reduce((a, r) => a + r.amount, 0);
      const amount = form.amount ? Number(form.amount) : pi.amount - already;
      if (amount + already > pi.amount) return reply(stripeError(400, 'Refund amount is greater than the unrefunded amount', 'amount_too_large'));
      const r = { id: id('re'), object: 'refund', amount, currency: pi.currency, payment_intent: pi.id, status: 'succeeded', metadata: form.metadata ?? {} };
      state.refunds.set(r.id, r);
      return reply(json(r));
    }
    return stripeError(404, `No mock for ${method} ${path}`);
  }

  function sessionJson(cs: MockSession) {
    return {
      id: cs.id, object: 'checkout.session', status: cs.status, payment_status: cs.status === 'complete' ? 'unpaid' : 'unpaid',
      payment_intent: cs.payment_intent, client_reference_id: cs.client_reference_id, metadata: cs.metadata, expires_at: cs.expires_at,
      amount_total: cs.amount, currency: cs.currency, url: cs.status === 'open' ? `${base}/stripe/pay/${cs.id}` : null,
    };
  }
  function intentJson(pi: MockIntent, expand: boolean) {
    const fee = Math.round(pi.amount * 0.015) + 20;
    return {
      id: pi.id, object: 'payment_intent', status: pi.status, amount: pi.amount, currency: pi.currency, metadata: pi.metadata,
      amount_capturable: pi.status === 'requires_capture' ? pi.amount : 0, amount_received: pi.amount_received,
      latest_charge: expand ? { id: id('ch'), balance_transaction: { id: id('txn'), fee, currency: 'gbp' } } : id('ch'),
    };
  }

  /** The fake Stripe Checkout page (development only). */
  function payPage(csId: string, method: string): Response {
    const cs = state.sessions.get(csId);
    if (!cs) return new Response('Unknown checkout session', { status: 404 });
    if (method === 'POST') {
      completeSession(cs);
      opts.onPaid?.(cs);
      return new Response(null, { status: 303, headers: { location: cs.success_url } });
    }
    const amount = (cs.amount / 100).toFixed(2) + ' ' + cs.currency.toUpperCase();
    const html = `<!doctype html><meta name="viewport" content="width=device-width"><title>Test payment</title>
<body style="font-family:system-ui;max-width:420px;margin:60px auto;padding:0 16px;color:#141a2e">
<p style="background:#fff3cd;padding:8px 12px;border-radius:8px">Development mock of Stripe Checkout. No card is charged.</p>
<h1 style="font-size:22px">Pay ${amount}</h1>
<form method="post"><button style="font-size:17px;padding:12px 20px;border-radius:10px;border:0;background:#0e1735;color:#fff;cursor:pointer">Pay with test card</button></form>
<p><a href="${cs.cancel_url.replace(/"/g, '&quot;')}">Cancel and go back</a></p></body>`;
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  async function handle(req: Request): Promise<Response | null> {
    if (!req.url.startsWith(base + '/')) return null;
    const url = new URL(req.url);
    const rest = req.url.slice(base.length).replace(/\?.*$/, '');
    const method = req.method.toUpperCase();
    if (rest.startsWith('/duffel/')) return duffel(method, rest.slice('/duffel'.length), url, req);
    if (rest.startsWith('/liteapi/')) return liteapi.handle(method, rest.slice('/liteapi'.length), url, req);
    if (rest.startsWith('/viator/partner/')) return viator.handle(req, rest.slice('/viator/partner'.length));
    const pay = rest.match(/^\/stripe\/pay\/(cs_[A-Za-z0-9_]+)$/);
    if (pay) return payPage(pay[1], method);
    if (rest.startsWith('/stripe/')) return stripe(method, rest.slice('/stripe'.length), req);
    return null;
  }

  return { handle, state, completeSession, liteapi: liteapi.state, viator: viator.state, duffelBase: `${base}/duffel`, liteApiBase: `${base}/liteapi/v3.0`, viatorBase: `${base}/viator/partner`, stripeBase: `${base}/stripe` };
}
