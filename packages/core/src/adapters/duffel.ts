/**
 * Duffel built-in adapter: live flight search and direct booking (tickets issued by the airline
 * through Duffel, paid from GraceLink's Duffel balance after the customer's card payment).
 *
 * Endpoints and fields follow Duffel's public API v2 and its official client library
 * (@duffel/api): https://duffel.com/docs/api
 *   - search:   POST /air/offer_requests?return_offers=false&supplier_timeout=…  then
 *               GET  /air/offers?offer_request_id=…&sort=total_amount&limit=…
 *   - re-price: GET  /air/offers/{id}
 *   - book:     POST /air/orders  { type: "instant", payments: [{ type: "balance", … }] }
 *   - order:    GET  /air/orders/{id}
 *   - cancel:   POST /air/order_cancellations, then POST /air/order_cancellations/{id}/actions/confirm
 *   - health:   GET  /air/airlines?limit=1
 * Test mode: an access token starting "duffel_test_" books against Duffel's test airline only.
 * Personal data (names, passports) is sent only in the order request and never logged.
 */
import type { AdapterContext, ClickContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from '../adapter';
import { offerId } from '../adapter';
import { operatedBy, type Carrier } from '../airlines';
import { HttpError, type SafeResponse } from '../http';
import type { NormalizedOffer, SearchQuery } from '../schema';
import { fromMinor, toMinor } from '../booking/money';
import {
  SupplierRefusedError, UnknownOutcomeError,
  type BookingSupplier, type CancelQuote, type SupplierOffer, type SupplierOrder, type SupplierOrderInput,
} from '../booking/supplier';

export const DUFFEL_API = 'https://api.duffel.com';
export const DUFFEL_VERSION = 'v2';

export interface DuffelConfig {
  /** admin-facing connector name */
  name: string;
  /** seller name customers see on the result ("Book with …") */
  sellerName: string;
  maxConnections: 0 | 1 | 2;
  /** how long Duffel waits for each airline (ms, 2000–60000) */
  supplierTimeoutMs: number;
  /** offers fetched per search (cheapest first) */
  offerLimit: number;
  timeoutMs: number;
  cacheSeconds: number;
  priority: number;
  rateLimit: { requests: number; perSeconds: number };
  /** fallback ages for internal searches without selections */
  childAge: number;
  infantAge: number;
}

export const DUFFEL_DEFAULTS: DuffelConfig = {
  name: 'Duffel',
  sellerName: 'GraceLink Travel',
  maxConnections: 1,
  supplierTimeoutMs: 8000,
  offerLimit: 50,
  timeoutMs: 11000,
  cacheSeconds: 300,
  priority: 70,
  rateLimit: { requests: 60, perSeconds: 60 },
  childAge: 7,
  infantAge: 1,
};

const CABIN_TO_DUFFEL: Record<string, string> = { economy: 'economy', premium: 'premium_economy', business: 'business', first: 'first' };
const CABIN_FROM_DUFFEL: Record<string, string> = { economy: 'economy', premium_economy: 'premium', business: 'business', first: 'first' };
const iata = (s?: string) => (s && /^[A-Z]{3}$/.test(s) ? s : undefined);

/** ISO 8601 duration ("P1DT2H30M") in minutes. */
export function isoMinutes(d?: string | null): number | undefined {
  const m = d ? /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d) : null;
  if (!m) return undefined;
  return (Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3] || 0) + Math.round(Number(m[4] || 0) / 60);
}

/** Our passenger type for a Duffel offer passenger (Duffel gives a type, or an age for under-18s). */
export function duffelPassengerType(p: { type?: string | null; age?: number | null }): string {
  if (p.type) return p.type;
  const age = p.age ?? 30;
  return age < 2 ? 'infant_without_seat' : age < 12 ? 'child' : 'adult';
}

function conditionText(label: string, c: any, currency: string): string | null {
  if (!c) return null;
  if (!c.allowed) return `${label}: not allowed`;
  if (c.penalty_amount && Number(c.penalty_amount) > 0) return `${label}: allowed, fee ${c.penalty_amount} ${c.penalty_currency || currency}`;
  return `${label}: allowed, no fee`;
}

function baggageText(seg: any): string | undefined {
  const bags: { type: string; quantity: number }[] = seg?.passengers?.[0]?.baggages ?? [];
  const n = (t: string) => bags.filter((b) => b.type === t).reduce((a, b) => a + (b.quantity || 0), 0);
  const parts: string[] = [];
  const checked = n('checked'), carry = n('carry_on');
  if (checked) parts.push(`${checked} checked bag${checked > 1 ? 's' : ''}`);
  if (carry) parts.push(`${carry} carry-on`);
  return parts.length ? parts.join(', ') : bags.length === 0 ? undefined : 'No checked bag';
}

export class DuffelAdapter implements ProviderAdapter, BookingSupplier {
  readonly category = 'flights' as const;
  readonly supplier = 'duffel';
  readonly name: string;
  readonly priority: number;
  readonly timeoutMs: number;
  readonly cacheSeconds: number;
  readonly rateLimit: { requests: number; perSeconds: number };

  /** apiBase is fixed in production; tests and local development may point it at a mock */
  constructor(readonly id: string, readonly cfg: DuffelConfig, readonly apiBase = DUFFEL_API) {
    this.name = cfg.name;
    this.priority = cfg.priority;
    this.timeoutMs = cfg.timeoutMs;
    this.cacheSeconds = cfg.cacheSeconds;
    this.rateLimit = cfg.rateLimit;
  }

  supports(q: SearchQuery): boolean {
    return q.category === 'flights' && !!iata(q.origin) && !!iata(q.destination) && !!q.departDate && q.adults >= 1 && q.infants <= q.adults;
  }

  allowedRedirectHosts(): string[] {
    return []; // booked on GraceLink's own checkout, never redirected
  }

  private headers(ctx: AdapterContext, body: boolean): Record<string, string> {
    const t = ctx.secrets.access_token;
    if (!t) throw new HttpError('Duffel access token is not set (Admin → Suppliers → Duffel → Secrets)');
    const h: Record<string, string> = { authorization: `Bearer ${t}`, 'duffel-version': DUFFEL_VERSION, accept: 'application/json', 'accept-encoding': 'gzip' };
    if (body) h['content-type'] = 'application/json';
    return h;
  }

  /** Duffel's error message from an error response ({ errors: [{ title, message, code }] }). */
  private errorOf(res: SafeResponse): { message: string; code?: string } {
    try {
      const e = JSON.parse(res.text)?.errors?.[0];
      if (e) return { message: String(e.message || e.title || `HTTP ${res.status}`).slice(0, 300), code: e.code ? String(e.code) : undefined };
    } catch { /* not JSON */ }
    return { message: `Duffel HTTP ${res.status}` };
  }

  private async call(ctx: AdapterContext, method: 'GET' | 'POST', path: string, label: string, body?: unknown): Promise<any> {
    const res = await ctx.fetch({ url: this.apiBase + path, method, headers: this.headers(ctx, body !== undefined), body: body === undefined ? undefined : JSON.stringify({ data: body }) }, label);
    if (res.status === 401 || res.status === 403) throw new HttpError(`Duffel rejected the access token (HTTP ${res.status})`, res.status, res);
    if (res.status >= 400) { const e = this.errorOf(res); throw new HttpError(e.message, res.status, res); }
    return JSON.parse(res.text);
  }

  // ---------------- search ----------------

  async search(q: SearchQuery, ctx: AdapterContext): Promise<RawResult> {
    const slices = [{ origin: q.origin, destination: q.destination, departure_date: q.departDate }];
    if (q.returnDate) slices.push({ origin: q.destination, destination: q.origin, departure_date: q.returnDate });
    const passengers = [
      ...Array.from({ length: q.adults }, () => ({ type: 'adult' })),
      ...Array.from({ length: q.children }, (_, i) => ({ age: q.childAges?.[i] ?? this.cfg.childAge })),
      ...Array.from({ length: q.infants }, (_, i) => ({ age: q.infantAges?.[i] ?? this.cfg.infantAge })),
    ];
    const body: Record<string, unknown> = { slices, passengers, max_connections: this.cfg.maxConnections };
    if (q.cabin) body.cabin_class = CABIN_TO_DUFFEL[q.cabin] ?? 'economy';
    const created = await this.call(ctx, 'POST', `/air/offer_requests?return_offers=false&supplier_timeout=${this.cfg.supplierTimeoutMs}`, 'offer_request', body);
    const requestId = created?.data?.id;
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_]+$/.test(requestId)) throw new HttpError('Duffel did not return an offer request id');
    const list = await this.call(ctx, 'GET', `/air/offers?offer_request_id=${encodeURIComponent(requestId)}&sort=total_amount&limit=${this.cfg.offerLimit}&max_connections=${this.cfg.maxConnections}`, 'offers');
    return { payloads: [{ offers: Array.isArray(list?.data) ? list.data : [] }] };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    for (const p of raw.payloads as { offers: any[] }[]) {
      for (const o of p.offers) {
        try {
          const n = this.toOffer(o, q);
          if (n) offers.push(n);
        } catch (e) { warnings.push((e as Error).message); }
      }
    }
    return { offers, warnings };
  }

  /** One Duffel offer as a normalised, directly bookable GraceLink offer (price = supplier price; markup is added later). */
  toOffer(o: any, q?: SearchQuery): NormalizedOffer | null {
    if (!o?.id || o.partial) return null; // partial offers cannot be booked on their own
    const currency = String(o.total_currency || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return null;
    const amount = toMinor(String(o.total_amount), currency);
    const out = o.slices?.[0], back = o.slices?.[1];
    const segs = (s: any): any[] => (Array.isArray(s?.segments) ? s.segments : []);
    if (!segs(out).length) return null;
    const first = segs(out)[0], last = segs(out)[segs(out).length - 1];
    const stops = (s: any) => segs(s).length - 1 + segs(s).reduce((a: number, g: any) => a + (Array.isArray(g.stops) ? g.stops.length : 0), 0);
    // the airline whose flight number is on the ticket; the owner of the offer (who sells it) can be another one
    const carrierOf = (g: any): Carrier => {
      const c = g?.marketing_carrier?.iata_code ? g.marketing_carrier : o.owner;
      return { code: c?.iata_code, name: c?.name ?? (c?.iata_code === o.owner?.iata_code ? o.owner?.name : undefined) };
    };
    const flightNo = (g: any) => (carrierOf(g).code && g.marketing_carrier_flight_number ? `${carrierOf(g).code}${g.marketing_carrier_flight_number}` : undefined);
    const flownBy = (g: any): Carrier => (g.operating_carrier?.iata_code || g.operating_carrier?.name ? { code: g.operating_carrier.iata_code ?? undefined, name: g.operating_carrier.name } : carrierOf(g));
    const via = (s: any) => segs(s).slice(1).map((g) => g.origin?.iata_code).filter(Boolean).join(', ') || undefined;
    const carrier = carrierOf(first), home = carrierOf(segs(back)[0]);
    const passengers: any[] = Array.isArray(o.passengers) ? o.passengers : [];
    const cabin = first.passengers?.[0]?.cabin_class;
    const fmtCond = [
      conditionText('Refund before departure', o.conditions?.refund_before_departure, currency),
      conditionText('Change before departure', o.conditions?.change_before_departure, currency),
    ].filter(Boolean) as string[];
    return {
      id: offerId(this.id, [o.id]),
      category: 'flights',
      provider_id: this.id,
      provider_name: this.cfg.sellerName,
      price: Number(fromMinor(amount, currency)),
      currency,
      airline: carrier.code,
      airline_name: carrier.name,
      flight_number: flightNo(first),
      origin: out.origin?.iata_code || first.origin?.iata_code || q?.origin,
      destination: out.destination?.iata_code || last.destination?.iata_code || q?.destination,
      depart_at: first.departing_at,
      arrive_at: last.arriving_at,
      duration: isoMinutes(out.duration),
      stops: stops(out),
      stop_airports: via(out),
      operated_by: operatedBy(carrier, segs(out).map(flownBy)),
      ...(back && segs(back).length ? {
        ...(home.code && home.code !== carrier.code ? { return_airline: home.code, return_airline_name: home.name } : {}),
        return_flight_number: flightNo(segs(back)[0]),
        return_depart_at: segs(back)[0].departing_at,
        return_arrive_at: segs(back)[segs(back).length - 1].arriving_at,
        return_duration: isoMinutes(back.duration),
        return_stops: stops(back),
        return_stop_airports: via(back),
        return_operated_by: operatedBy(home, segs(back).map(flownBy)),
      } : {}),
      cabin: CABIN_FROM_DUFFEL[cabin] ?? undefined,
      baggage: baggageText(first),
      subtitle: fmtCond.join(' · ') || undefined,
      direct: {
        supplier: 'duffel',
        expires_at: o.expires_at,
        documents_required: !!o.passenger_identity_documents_required,
        refundable: o.conditions?.refund_before_departure ? !!o.conditions.refund_before_departure.allowed : undefined,
        changeable: o.conditions?.change_before_departure ? !!o.conditions.change_before_departure.allowed : undefined,
        passenger_types: passengers.map(duffelPassengerType),
        test_mode: o.live_mode === false,
      },
      _supplier: {
        connector_id: this.id,
        supplier_offer_id: o.id,
        supplier_amount_minor: amount,
        supplier_currency: currency,
        supplier_passenger_ids: passengers.map((x) => String(x.id)),
        markup_minor: 0,
      },
    };
  }

  async buildDeepLink(_offer: NormalizedOffer, _click: ClickContext, _ctx: AdapterContext): Promise<string> {
    throw new HttpError('Duffel offers are booked on GraceLink checkout, not by redirect');
  }

  async healthCheck(ctx: AdapterContext): Promise<HealthResult> {
    const t = Date.now();
    try {
      await this.call(ctx, 'GET', '/air/airlines?limit=1', 'health');
      const test = (ctx.secrets.access_token || '').startsWith('duffel_test_');
      return { ok: true, ms: Date.now() - t, message: test ? 'Connected (test mode: bookings are not real)' : 'Connected (live mode)' };
    } catch (e) {
      return { ok: false, ms: Date.now() - t, message: (e as Error).message };
    }
  }

  // ---------------- booking ----------------

  async getOffer(supplierOfferId: string, ctx: AdapterContext): Promise<SupplierOffer> {
    if (!/^[A-Za-z0-9_]{1,80}$/.test(supplierOfferId)) throw new SupplierRefusedError('Invalid offer id');
    let j: any;
    try {
      j = await this.call(ctx, 'GET', `/air/offers/${supplierOfferId}`, 'get_offer');
    } catch (e) {
      const st = (e as HttpError).status;
      if (st === 404 || st === 410 || st === 422) throw new SupplierRefusedError('This fare is no longer available. Please search again.', 'offer_no_longer_available');
      throw e;
    }
    const o = j?.data;
    const n = this.toOffer(o);
    if (!n || !n._supplier || !n.direct) throw new SupplierRefusedError('This fare can no longer be booked. Please search again.', 'offer_not_bookable');
    if (o.expires_at && Date.parse(o.expires_at) <= Date.now()) throw new SupplierRefusedError('This fare has expired. Please search again.', 'offer_expired');
    const dates = (o.slices as any[]).flatMap((s) => (s.segments as any[]).map((g) => String(g.departing_at).slice(0, 10))).sort();
    return {
      supplier_offer_id: o.id,
      amount_minor: n._supplier.supplier_amount_minor,
      currency: n.currency,
      expires_at: o.expires_at,
      passenger_ids: n._supplier.supplier_passenger_ids,
      passenger_types: n.direct.passenger_types,
      documents_required: n.direct.documents_required,
      refundable: n.direct.refundable,
      changeable: n.direct.changeable,
      conditions: n.subtitle ? n.subtitle.split(' · ') : [],
      first_departure: dates[0],
      last_departure: dates[dates.length - 1],
      test_mode: n.direct.test_mode,
      offer: n,
    };
  }

  async createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder> {
    const adults = input.passengers.filter((p) => p.type === 'adult');
    const infants = input.passengers.filter((p) => p.type === 'infant_without_seat');
    const passengers = input.passengers.map((p) => {
      const ai = adults.indexOf(p);
      const infant = ai >= 0 ? infants[ai] : undefined;
      return {
        id: p.supplier_passenger_id,
        title: p.title,
        given_name: p.given_name,
        family_name: p.family_name,
        gender: p.gender,
        born_on: p.born_on,
        email: input.contact.email,
        phone_number: input.contact.phone,
        ...(infant ? { infant_passenger_id: infant.supplier_passenger_id } : {}),
        ...(p.document ? { identity_documents: [{ type: 'passport', unique_identifier: p.document.number, issuing_country_code: p.document.issuing_country, expires_on: p.document.expires_on }] } : {}),
      };
    });
    const body = {
      type: 'instant',
      selected_offers: [input.supplier_offer_id],
      passengers,
      payments: [{ type: 'balance', amount: fromMinor(input.amount_minor, input.currency), currency: input.currency }],
      metadata: { gracelink_ref: input.reference },
    };
    let res: SafeResponse;
    try {
      res = await ctx.fetch({ url: this.apiBase + '/air/orders', method: 'POST', headers: this.headers(ctx, true), body: JSON.stringify({ data: body }) }, 'create_order');
    } catch (e) {
      // timeout or network failure: the airline may or may not have issued the ticket
      throw new UnknownOutcomeError(`Duffel order request did not complete: ${(e as Error).message}`);
    }
    if (res.status >= 500) throw new UnknownOutcomeError(`Duffel answered HTTP ${res.status} to the order request`);
    if (res.status === 429) throw new SupplierRefusedError('The airline system is busy. Please try again in a minute.', 'rate_limited');
    if (res.status === 401 || res.status === 403) throw new SupplierRefusedError(`Duffel rejected the access token (HTTP ${res.status})`, 'auth');
    if (res.status >= 400) { const e = this.errorOf(res); throw new SupplierRefusedError(e.message, e.code); }
    let order: any;
    try { order = JSON.parse(res.text)?.data; } catch { throw new UnknownOutcomeError('Duffel order response could not be read'); }
    if (!order?.id) throw new UnknownOutcomeError('Duffel order response has no order id');
    return this.toOrder(order, input.passengers.map((p) => p.supplier_passenger_id));
  }

  private toOrder(order: any, passengerIds: string[]): SupplierOrder {
    const currency = String(order.total_currency || '').toUpperCase();
    const tickets = (Array.isArray(order.documents) ? order.documents : [])
      .filter((d: any) => d.type === 'electronic_ticket' && d.unique_identifier)
      .flatMap((d: any) => (Array.isArray(d.passenger_ids) && d.passenger_ids.length ? d.passenger_ids : [null]).map((pid: string | null) => ({
        number: String(d.unique_identifier), passenger_index: pid ? passengerIds.indexOf(pid) : -1,
      })));
    return {
      order_id: String(order.id),
      booking_reference: String(order.booking_reference || ''),
      tickets,
      amount_minor: /^[A-Z]{3}$/.test(currency) ? toMinor(String(order.total_amount), currency) : 0,
      currency,
      cancelled: !!order.cancelled_at,
      test_mode: order.live_mode === false,
    };
  }

  async getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder> {
    if (!/^[A-Za-z0-9_]{1,80}$/.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const j = await this.call(ctx, 'GET', `/air/orders/${orderId}`, 'get_order');
    const ids = (Array.isArray(j?.data?.passengers) ? j.data.passengers : []).map((p: any) => String(p.id));
    return this.toOrder(j.data, ids);
  }

  private toQuote(c: any): CancelQuote {
    const currency = String(c?.refund_currency || '').toUpperCase();
    return {
      quote_id: String(c.id),
      order_id: String(c?.order_id || ''),
      refund_minor: c?.refund_amount != null && /^[A-Z]{3}$/.test(currency) ? toMinor(String(c.refund_amount), currency) : 0,
      currency,
      refund_to: String(c?.refund_to || ''),
      expires_at: c?.expires_at ?? undefined,
    };
  }

  async quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    if (!/^[A-Za-z0-9_]{1,80}$/.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const j = await this.call(ctx, 'POST', '/air/order_cancellations', 'cancel_quote', { order_id: orderId });
    if (!j?.data?.id) throw new HttpError('Duffel returned no cancellation quote');
    return this.toQuote(j.data);
  }

  async confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    if (!/^[A-Za-z0-9_]{1,80}$/.test(quoteId)) throw new SupplierRefusedError('Invalid cancellation id');
    // the quote must cancel this booking's order, not another one
    const quote = this.toQuote((await this.call(ctx, 'GET', `/air/order_cancellations/${quoteId}`, 'cancel_get'))?.data);
    if (!orderId || quote.order_id !== orderId) throw new SupplierRefusedError('This cancellation quote is for a different airline order', 'quote_order_mismatch');
    let res: SafeResponse;
    try {
      res = await ctx.fetch({ url: `${this.apiBase}/air/order_cancellations/${quoteId}/actions/confirm`, method: 'POST', headers: this.headers(ctx, false) }, 'cancel_confirm');
    } catch (e) {
      throw new UnknownOutcomeError(`Duffel cancellation did not complete: ${(e as Error).message}`);
    }
    if (res.status >= 500) throw new UnknownOutcomeError(`Duffel answered HTTP ${res.status} to the cancellation`);
    if (res.status >= 400) { const e = this.errorOf(res); throw new SupplierRefusedError(e.message, e.code); }
    return this.toQuote(JSON.parse(res.text)?.data);
  }
}
