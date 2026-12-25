/**
 * LiteAPI (by Nuitee, "Nuitee Connect") as a booking supplier: live flights and hotels that
 * GraceLink sells itself. Two ways to pay:
 * - the traveller pays GraceLink by card; LiteAPI then charges GraceLink's own LiteAPI account (the
 *   card saved there, or a credit line);
 * - the traveller pays LiteAPI on GraceLink's checkout (their Payment SDK keys), and LiteAPI pays
 *   GraceLink a commission. No Stripe account of GraceLink's own is needed for this one.
 *
 * Endpoints and fields follow the public documentation, https://docs.nuitee.com
 *   Hotels   search   POST {api}/hotels/rates            re-price  POST {book}/rates/prebook
 *            book     POST {book}/rates/book             read      GET  {book}/bookings/{id}
 *            find     GET  {book}/bookings?clientReference=…       cancel  PUT {book}/bookings/{id}
 *   Flights  search   POST {api}/flights/rates           re-price  POST {api}/flights/verify
 *            book     POST {api}/flights/prebooks, then  POST {api}/flights/bookings
 *            read     GET  {api}/flights/bookings/{id}   cancel    GET + POST …/{id}/cancellations
 * with {api} = https://api.liteapi.travel/v3.0 and {book} = https://book.liteapi.travel/v3.0.
 *
 * When the traveller pays GraceLink, prices are requested with a 0% LiteAPI margin (net rates) and
 * GraceLink's own pricing rules add the markup. When the traveller pays LiteAPI, the margin sent with
 * the search is GraceLink's commission and the price is final. Test mode: a key starting "sand_" or "sandbox_" uses the sandbox, where nothing is booked or charged.
 * Personal data is sent only when booking and never logged.
 *
 * Search results are shown as they come in: LiteAPI sends them as an event stream (flights with
 * "Accept: text/event-stream", hotels with "stream": true). See `liveOrWhole` for the safety net.
 */
import type { AdapterContext, ClickContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from '../adapter';
import { offerId } from '../adapter';
import { operatedBy, type Carrier } from '../airlines';
import { HttpError, type SafeResponse } from '../http';
import { sseReader } from '../sse';
import type { NormalizedOffer, SearchQuery } from '../schema';
import { occupancies } from '../template';
import { FALLBACK_PLACES } from '../places';
import { exponent, toMinor } from '../booking/money';
import {
  SupplierRefusedError, UnknownOutcomeError,
  type BookingSupplier, type CancelQuote, type HostedPayment, type SupplierOffer, type SupplierOrder, type SupplierOrderInput,
} from '../booking/supplier';

export const LITEAPI_API = 'https://api.liteapi.travel/v3.0';
export const LITEAPI_BOOK = 'https://book.liteapi.travel/v3.0';

/** How LiteAPI is paid: the card saved in the LiteAPI account, a signed credit line, or by the traveller (Payment SDK). */
export const LITEAPI_PAYMENTS = ['ACC_CREDIT_CARD', 'CREDIT', 'TRANSACTION_ID'] as const;
export type LiteApiPayment = (typeof LITEAPI_PAYMENTS)[number];

interface CommonConfig {
  name: string;
  /** seller name customers see on the result */
  sellerName: string;
  paymentMethod: LiteApiPayment;
  /** LiteAPI's Stripe publishable key (dashboard → API keys → Payment SDK keys). Public by design; for TRANSACTION_ID only. */
  publishableKey: string;
  /** TRANSACTION_ID only: GraceLink's commission in percent; null = the margin set in the LiteAPI dashboard */
  marginPercent: number | null;
  /** used when the traveller's display currency cannot be charged by card on GraceLink */
  fallbackCurrency: string;
  timeoutMs: number;
  cacheSeconds: number;
  priority: number;
  rateLimit: { requests: number; perSeconds: number };
}

export interface LiteApiFlightsConfig extends CommonConfig {
  maxStops: 0 | 1 | 2;
  offerLimit: number;
  /** country of sale sent with searches (ISO 3166-1 alpha-2) */
  pointOfSale: string;
  childAge: number;
  infantAge: number;
  /**
   * `usePaymentSdk` sent when preparing a flight booking. CONFIGURATION POINT: LiteAPI documents
   * "false" for accounts with payment bypass (credit line) and "true" for all others, but does not
   * say which one goes with the card saved on the account. "auto" sends true for the saved card and
   * false for a credit line; confirm with LiteAPI support before live flight sales.
   */
  prebookMode: 'auto' | 'sdk' | 'bypass';
}

export interface LiteApiHotelsConfig extends CommonConfig {
  /** hotels asked for per search */
  hotelLimit: number;
  /** how long LiteAPI waits for its own suppliers (seconds) */
  supplierTimeoutSec: number;
  /** guest nationality when the traveller's country is not known (rates can depend on it) */
  guestNationality: string;
  /** never sell below LiteAPI's suggested selling price (their floor for public prices) */
  respectSuggestedPrice: boolean;
}

export const LITEAPI_FLIGHTS_DEFAULTS: LiteApiFlightsConfig = {
  name: 'LiteAPI flights', sellerName: 'GraceLink Travel', paymentMethod: 'ACC_CREDIT_CARD', publishableKey: '', marginPercent: null, fallbackCurrency: 'GBP',
  maxStops: 2, offerLimit: 60, pointOfSale: 'GB', childAge: 7, infantAge: 1, prebookMode: 'auto',
  timeoutMs: 25000, // live searches have been seen to take from 1.5 to over 11 seconds
  cacheSeconds: 300, priority: 68, rateLimit: { requests: 300, perSeconds: 60 },
};

export const LITEAPI_HOTELS_DEFAULTS: LiteApiHotelsConfig = {
  name: 'LiteAPI hotels', sellerName: 'GraceLink Travel', paymentMethod: 'ACC_CREDIT_CARD', publishableKey: '', marginPercent: null, fallbackCurrency: 'GBP',
  hotelLimit: 100, supplierTimeoutSec: 6, guestNationality: 'GB', respectSuggestedPrice: true,
  timeoutMs: 11000, cacheSeconds: 300, priority: 68, rateLimit: { requests: 300, perSeconds: 60 },
};

// ---------------- small helpers ----------------

/** LiteAPI offer ids are long opaque tokens (often 600+ characters). */
const OFFER_ID = /^[A-Za-z0-9_=+/.~-]{1,6000}$/;
const BOOKING_ID = /^[A-Za-z0-9_-]{1,80}$/;
const HOTEL_ID = /^[A-Za-z0-9_-]{1,40}$/;
const TRANSACTION_ID = /^[A-Za-z0-9_-]{4,200}$/;
export const LITEAPI_PUBLISHABLE_KEY = /^pk_(test|live)_[A-Za-z0-9]{10,300}$/;
/** currencies GraceLink can charge by card (Admin → Selling narrows this further) */
const CARD_CURRENCIES = new Set(['GBP', 'USD', 'EUR', 'SAR']);
const iata = (s?: string) => (s && /^[A-Z]{3}$/.test(s) ? s : undefined);
const cur = (s: unknown) => { const c = String(s ?? '').toUpperCase(); return /^[A-Z]{3}$/.test(c) ? c : ''; };
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Amounts arrive as JSON numbers (or numeric strings); null when missing or not a plain price. */
export function minorOf(amount: unknown, currency: string): number | null {
  if (amount == null || amount === '' || !currency) return null;
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) return null;
  try { return toMinor(n.toFixed(exponent(currency) + 2), currency); } catch { return null; }
}

/** Supplier remarks come as HTML: plain text only, shortened. */
export function plainText(html: unknown, max = 500): string {
  const s = String(html ?? '')
    .replace(/<\s*(br|\/p|\/li|\/div)\s*\/?\s*>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;/g, "'").replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

const CC1 = /^(1|7)/;
const CC2 = /^(20|27|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/;
/** "+447350490078" → country calling code and national number, as LiteAPI wants them. */
export function splitPhone(e164: string): { code: string; number: string } {
  const d = e164.replace(/\D/g, '');
  const n = CC1.test(d) ? 1 : CC2.test(d) ? 2 : 3;
  return { code: d.slice(0, n), number: d.slice(n) };
}

/** City codes that are not airports: LiteAPI finds these hotels by city name and country instead. */
const METRO: Record<string, [string, string]> = {
  LON: ['London', 'GB'], PAR: ['Paris', 'FR'], NYC: ['New York', 'US'], ROM: ['Rome', 'IT'], MIL: ['Milan', 'IT'], TYO: ['Tokyo', 'JP'], OSA: ['Osaka', 'JP'],
  WAS: ['Washington', 'US'], CHI: ['Chicago', 'US'], MOW: ['Moscow', 'RU'], STO: ['Stockholm', 'SE'], BUE: ['Buenos Aires', 'AR'], RIO: ['Rio de Janeiro', 'BR'],
  SAO: ['Sao Paulo', 'BR'], SEL: ['Seoul', 'KR'], BJS: ['Beijing', 'CN'], YTO: ['Toronto', 'CA'], YMQ: ['Montreal', 'CA'], JKT: ['Jakarta', 'ID'],
};

/** Where to search hotels: a city by name, an airport code, or free text, best known first. */
export function hotelPlace(q: Pick<SearchQuery, 'destination' | 'location'>): Record<string, string> | null {
  const text = (q.location || (iata(q.destination) ? '' : q.destination) || '').trim();
  const name = text.split(/[,(]/)[0].trim().toLowerCase();
  if (name) {
    const p = FALLBACK_PLACES.find((x) => x.city.en.toLowerCase() === name || x.city.ar === name);
    if (p) return { cityName: p.city.en, countryCode: p.country };
  }
  const code = iata(q.destination);
  if (code && METRO[code]) return { cityName: METRO[code][0], countryCode: METRO[code][1] };
  if (code) return { iataCode: code };
  const clean = text.replace(/[^\p{L}\p{N} ,.'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return clean.length >= 2 ? { aiSearch: `Hotels in ${clean}`.slice(0, 100) } : null;
}

// ---------------- shared by flights and hotels ----------------

/** how long live results stay off when only the answer in one piece had results */
const LIVE_OFF_SECONDS = 6 * 3600;

abstract class LiteApiBase {
  abstract readonly supplier: string;
  readonly name: string;
  readonly priority: number;
  readonly timeoutMs: number;
  /** re-pricing and booking may take LiteAPI up to about two minutes */
  readonly bookingTimeoutMs = 90_000;
  readonly cacheSeconds: number;
  readonly rateLimit: { requests: number; perSeconds: number };

  /** the hosts are fixed in production; tests and local development may point them at a mock */
  constructor(readonly id: string, private readonly common: CommonConfig, readonly apiBase: string, readonly bookBase: string) {
    this.name = common.name;
    this.priority = common.priority;
    this.timeoutMs = common.timeoutMs;
    this.cacheSeconds = common.cacheSeconds;
    this.rateLimit = common.rateLimit;
  }

  allowedRedirectHosts(): string[] { return []; } // booked on GraceLink's own checkout, never redirected

  async buildDeepLink(_offer: NormalizedOffer, _click: ClickContext, _ctx: AdapterContext): Promise<string> {
    throw new HttpError('LiteAPI offers are booked on GraceLink checkout, not by redirect');
  }

  isSandbox(ctx: AdapterContext) { return this.sandbox(ctx); }
  protected sandbox(ctx: AdapterContext): boolean { return /^sand(box)?_/.test(ctx.secrets.api_key || ''); }

  /** The traveller pays LiteAPI, not GraceLink. */
  get hosted(): boolean { return this.common.paymentMethod === 'TRANSACTION_ID'; }

  /** Credit-line bookings are always real, so test keys use the (simulated) saved card instead. */
  protected payment(ctx: AdapterContext): LiteApiPayment { return this.sandbox(ctx) && !this.hosted ? 'ACC_CREDIT_CARD' : this.common.paymentMethod; }

  /** The publishable key for the browser. A test key with a live account (or the reverse) can never take a payment. */
  protected publishableKey(ctx: AdapterContext): string {
    const pk = this.common.publishableKey;
    if (!LITEAPI_PUBLISHABLE_KEY.test(pk)) throw new HttpError('LiteAPI Payment SDK key is not set (Admin → Booking suppliers → LiteAPI)');
    if (pk.startsWith('pk_test_') !== this.sandbox(ctx)) throw new HttpError(`The LiteAPI Payment SDK key does not match the API key: a ${this.sandbox(ctx) ? 'sandbox key needs pk_test_…' : 'live key needs pk_live_…'}`);
    return pk;
  }

  /** The payment LiteAPI prepared with a prebook (`usePaymentSdk: true`). */
  protected hostedPayment(d: any, amount: number, currency: string, ctx: AdapterContext): HostedPayment {
    const id = String(d?.transactionId ?? ''), secret = String(d?.secretKey ?? '');
    if (!TRANSACTION_ID.test(id) || !/^[A-Za-z0-9_]{10,400}$/.test(secret)) throw new HttpError('LiteAPI did not prepare a card payment. Check that the Payment SDK is available on your LiteAPI account.');
    return { prebook_id: d.prebookId, transaction_id: id, client_secret: secret, publishable_key: this.publishableKey(ctx), amount_minor: amount, currency, commission_minor: minorOf(d.commission, currency) };
  }

  /** `payment` of a booking call. */
  protected paymentBody(input: SupplierOrderInput, ctx: AdapterContext) {
    if (!input.paid) {
      // a booking meant to be paid by the traveller must never fall back to charging GraceLink
      if (this.hosted) throw new SupplierRefusedError('The customer has not paid for this booking', 'not_paid');
      return { method: this.payment(ctx) };
    }
    if (!TRANSACTION_ID.test(input.paid.transaction_id) || !BOOKING_ID.test(input.paid.prebook_id)) throw new SupplierRefusedError('The payment reference is not valid', 'payment');
    return { method: 'TRANSACTION_ID', transactionId: input.paid.transaction_id };
  }

  protected currencyFor(q: SearchQuery): string { return CARD_CURRENCIES.has(q.currency) ? q.currency : this.common.fallbackCurrency; }

  protected send(ctx: AdapterContext, method: 'GET' | 'POST' | 'PUT', url: string, label: string, body?: unknown, opts: { accept?: string; onText?: (piece: string) => boolean; /** for the log */ note?: string } = {}): Promise<SafeResponse> {
    const key = ctx.secrets.api_key;
    if (!key) throw new HttpError('LiteAPI key is not set (Admin → Booking suppliers → LiteAPI)');
    const headers: Record<string, string> = { 'x-api-key': key, accept: opts.accept ?? 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const at = ctx.exchanges?.length;
    const answer = ctx.fetch({ url, method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(opts.onText ? { onText: opts.onText } : {}) }, label);
    if (opts.note && ctx.exchanges?.[at]) ctx.exchanges[at].note = opts.note;
    return answer;
  }

  protected json(res: SafeResponse): any { try { return JSON.parse(res.text); } catch { return null; } }

  private textOf(e: any): string {
    return plainText(typeof e === 'string' ? e : [e.message, e.description].filter((x: unknown) => typeof x === 'string' && x).join(': '), 300);
  }

  /** LiteAPI's error from a response: { error: { code, message, description } }. */
  protected errorOf(res: SafeResponse): { code?: string; message: string } | null {
    const e = this.json(res)?.error;
    if (e) return { code: e.code != null ? String(e.code) : undefined, message: this.textOf(e) || `HTTP ${res.status}` };
    return res.status >= 400 ? { message: `LiteAPI HTTP ${res.status}` } : null;
  }

  protected async call(ctx: AdapterContext, method: 'GET' | 'POST' | 'PUT', url: string, label: string, body?: unknown, note?: string): Promise<any> {
    return this.parsed(await this.send(ctx, method, url, label, body, { note }));
  }

  /** The JSON of an answer; throws LiteAPI's own error. */
  protected parsed(res: SafeResponse): any {
    const e = this.errorOf(res);
    if (res.status === 401 || res.status === 403) throw new HttpError(`LiteAPI refused this request (HTTP ${res.status})${e ? `: ${e.message}` : ''}. Check the API key and that this product is switched on in your LiteAPI account.`, res.status, res);
    if (e) throw new HttpError(e.message, res.status, res);
    const j = this.json(res);
    if (!j) throw new HttpError('LiteAPI sent an answer that could not be read', res.status, res);
    return j;
  }

  /**
   * Sends a search and reads its answer while it arrives. `take` gets each message of the event stream and says whether
   * it had results and whether it was the last one. Never throws: after a timeout or a lost connection, what had come
   * still counts (`cut`). `answer` is set when LiteAPI sent one piece of JSON instead, such as an error.
   */
  protected async listen(ctx: AdapterContext, url: string, label: string, accept: string, body: unknown, take: (event: string, x: any) => { results: boolean; last?: boolean }): Promise<{ answer?: SafeResponse; error?: Error; cut?: Error }> {
    let json: boolean | undefined, over = false, any = false, error: Error | undefined;
    const started = Date.now(), at = ctx.exchanges?.length;
    const reader = sseReader(({ event, data }) => {
      if (over) return;
      if (data.trim() === '[DONE]') { over = true; return; }
      try {
        const x = JSON.parse(data);
        const e = x?.error ?? (event === 'error' ? x : null);
        if (e) error = Object.assign(new HttpError(this.textOf(e) || 'LiteAPI could not finish this search'), { code: String(e.code ?? '') });
        const { results, last } = take(event, x);
        if (results && !any && ctx.exchanges?.[at]) ctx.exchanges[at].note = `live, first results after ${((Date.now() - started) / 1000).toFixed(1)} s`;
        any ||= results;
        over = !!last;
      } catch { error ??= new HttpError('LiteAPI sent an answer that could not be read'); }
    });
    try {
      const answer = await this.send(ctx, 'POST', url, label, body, {
        accept, note: 'live',
        onText: (piece) => {
          if (json === undefined && piece.trim()) json = /^[[{]/.test(piece.trimStart());
          if (!json) reader.push(piece);
          return over;
        },
      });
      if (json || !answer.text.trim()) return { answer };
      reader.end();
      return answer.status >= 400 && !error ? { error: new HttpError(`LiteAPI HTTP ${answer.status}`, answer.status) } : { error };
    } catch (e) {
      return { cut: e as Error };
    }
  }

  abstract normalize(raw: RawResult, q: SearchQuery): NormalizeResult;

  /**
   * Results as LiteAPI sends them (`live`), with the answer in one piece (`whole`) as the safety net. Until live results
   * have been seen to work with this account, and again after three empty answers in a row, both are asked for at once.
   * When only the answer in one piece has results, live results are left out for some hours.
   */
  protected async liveOrWhole(q: SearchQuery, ctx: AdapterContext, onBatch: (soFar: RawResult) => void, live: (onBatch: (soFar: RawResult) => void) => Promise<{ raw: RawResult; error?: Error }>, whole: (note?: string) => Promise<RawResult>): Promise<RawResult> {
    const any = (raw?: RawResult) => !!raw && this.normalize(raw, q).offers.length > 0;
    const key = `live:${this.id}`;
    const state = await ctx.cache.get(key); // null: not seen yet; "off"; "0", "1", "2"…: works, this many empty answers in a row
    const save = (v: string) => ctx.cache.put(key, v, v === 'off' ? LIVE_OFF_SECONDS : 30 * 86400).catch(() => {});
    const listen = (got: typeof onBatch) => live(got).catch((error: Error) => ({ raw: { payloads: [] } as RawResult, error }));
    if (state === 'off') return whole('in one piece, live results are off for now');

    if (state && Number(state) < 3) {
      const { raw, error } = await listen(onBatch);
      if (any(raw)) { if (state !== '0') await save('0'); return raw; }
      if (!error) { await save(String(Number(state) + 1)); return raw; }
      const status = (error as HttpError).status;
      if (status && status < 500) throw error; // a clear no, the other way would get it as well
      const all = await whole('in one piece, live results failed');
      if (any(all)) await save('off');
      return all;
    }

    let came = false, wholeFirst = false;
    const listening = listen((raw) => { came ||= any(raw); if (!wholeFirst) onBatch(raw); });
    const all = await whole('in one piece, to check the live results').then((raw) => ({ raw, error: undefined }), (error: Error) => ({ raw: undefined, error }));
    if (!came && any(all.raw)) { wholeFirst = true; onBatch(all.raw!); }
    // live results get a little longer to show that they work
    const r = await (all.raw ? Promise.race([listening, new Promise<undefined>((done) => { setTimeout(done, 3000); })]) : listening);
    came ||= any(r?.raw);
    if (came || (state && all.raw && !wholeFirst)) await save('0');
    else if (wholeFirst) await save('off');
    if (all.raw && (wholeFirst || !r || r.raw.incomplete || !any(r.raw))) return all.raw;
    if (r && came) return r.raw;
    throw all.error;
  }

  protected async health(ctx: AdapterContext, path: string): Promise<HealthResult> {
    const t = Date.now();
    try {
      if (this.hosted && ctx.secrets.api_key) this.publishableKey(ctx);
      await this.call(ctx, 'GET', this.apiBase + path, 'health');
      return { ok: true, ms: Date.now() - t, message: this.sandbox(ctx) ? 'Connected (sandbox: bookings are not real)' : 'Connected (live key)' };
    } catch (e) {
      return { ok: false, ms: Date.now() - t, message: (e as Error).message };
    }
  }

  /** Same-terms check: a cancellation quote names the booking and the refund that staff saw. */
  protected quoteId(orderId: string, refundMinor: number): string { return `${orderId}.${refundMinor}`; }
  protected parseQuoteId(quoteId: string, orderId: string): number {
    const i = quoteId.lastIndexOf('.');
    if (!BOOKING_ID.test(orderId) || i < 1 || quoteId.slice(0, i) !== orderId || !/^\d{1,12}$/.test(quoteId.slice(i + 1))) {
      throw new SupplierRefusedError('This cancellation quote is for a different booking', 'quote_order_mismatch');
    }
    return Number(quoteId.slice(i + 1));
  }
  protected sameTerms(quoted: number, q: CancelQuote) {
    if (q.refund_minor < quoted) throw new SupplierRefusedError('The refund is now lower than in this quote. Get a new cancellation quote.', 'quote_changed');
  }
}

// ---------------- flights ----------------

const CABIN_TO: Record<string, string> = { economy: 'ECONOMY', premium: 'PREMIUM_ECONOMY', business: 'BUSINESS', first: 'FIRST' };
function cabinFrom(s: unknown): string | undefined {
  const c = String(s ?? '').toLowerCase();
  return /premium/.test(c) ? 'premium' : /business/.test(c) ? 'business' : /first/.test(c) ? 'first' : /econom/.test(c) ? 'economy' : undefined;
}

function flightBaggage(b: any): string | undefined {
  if (!b) return undefined;
  const of = (t: string) => list(b.included).filter((x) => x.bagType === t && (!x.passengerType || x.passengerType === 'ADT' || x.passengerType === 'ALL'));
  const text = (xs: any[], what: string) => {
    if (!xs.length) return '';
    const n = Math.max(...xs.map((x) => Number(x.pieces) || 1)), kg = Math.max(...xs.map((x) => Number(x.weightKg) || 0));
    return `${n} ${what}${n > 1 && what !== 'carry-on' ? 's' : ''}${kg ? ` (${kg} kg)` : ''}`;
  };
  const parts = [text(of('checked'), 'checked bag') || (b.hasCheckedBag ? 'checked bag included' : b.hasCheckedBag === false ? 'No checked bag' : ''), text(of('cabin'), 'carry-on')].filter(Boolean);
  return parts.join(', ') || undefined;
}

/** Airline change and refund rules in a line or two. */
function flightConditions(t: any): string[] {
  if (!t) return [];
  const fee = (f: any) => { const d = f?.pricing?.display; return d && Number(d.amount) > 0 ? `, fee ${Number(d.amount).toFixed(2)} ${cur(d.currency)}` : ''; };
  const out: string[] = [];
  if (typeof t.refundable === 'boolean') out.push(t.refundable ? `Refund: allowed${fee(t.refundFee)}` : 'Refund: not allowed');
  if (typeof t.changeable === 'boolean') out.push(t.changeable ? `Change: allowed${fee(t.changeFee)}` : 'Change: not allowed');
  return out;
}

/** The fare is gone or changed: search again (not a system failure). */
const FLIGHT_GONE = new Set(['42004', '42013', '42015', '42017', '42018', '42019', '52001', '52016', '52019', '52020', '52021']);

export class LiteApiFlightsAdapter extends LiteApiBase implements ProviderAdapter, BookingSupplier {
  readonly category = 'flights' as const;
  readonly supplier = 'liteapi_flights';

  constructor(id: string, readonly cfg: LiteApiFlightsConfig, apiBase = LITEAPI_API, bookBase = LITEAPI_BOOK) { super(id, cfg, apiBase, bookBase); }

  supports(q: SearchQuery): boolean {
    return q.category === 'flights' && q.tripType !== 'multi' && !!iata(q.origin) && !!iata(q.destination) && !!q.departDate && q.adults >= 1 && q.infants <= q.adults
      && q.adults + q.children + q.infants <= 9;
  }

  healthCheck(ctx: AdapterContext): Promise<HealthResult> { return this.health(ctx, '/data/flights/airlines/iatas/BA'); }

  async search(q: SearchQuery, ctx: AdapterContext, onBatch?: (soFar: RawResult) => void): Promise<RawResult> {
    const legs = [{ origin: q.origin, destination: q.destination, date: q.departDate, direction: 'OUTBOUND' }];
    if (this.hosted) this.publishableKey(ctx); // no offers that could not be paid
    if (q.returnDate) legs.push({ origin: q.destination, destination: q.origin, date: q.returnDate, direction: 'INBOUND' });
    const body = {
      legs, adults: q.adults, children: q.children, infants: q.infants,
      ...(q.children ? { childrenAges: q.childAges ?? Array(q.children).fill(this.cfg.childAge) } : {}),
      ...(q.infants ? { infantAges: q.infantAges ?? Array(q.infants).fill(this.cfg.infantAge) } : {}),
      ...(q.cabin ? { cabinClass: CABIN_TO[q.cabin] ?? 'ECONOMY' } : {}),
      currency: this.currencyFor(q), country: this.cfg.pointOfSale,
      ...(!this.hosted ? { margin: { rateSearch: 0, seats: 0, bags: 0, penalties: 0 } } : this.cfg.marginPercent != null ? { margin: { rateSearch: this.cfg.marginPercent } } : {}),
      filters: { maxStops: this.cfg.maxStops, showCheapestOfferOnly: true },
      sort: { sortBy: 'price', sortOrder: 'asc' },
    };
    const url = `${this.apiBase}/flights/rates`;
    const whole = async (note?: string) => this.fromAnswer(await this.call(ctx, 'POST', url, 'flight_rates', body, note), ctx);
    return onBatch ? this.liveOrWhole(q, ctx, onBatch, (got) => this.live(ctx, url, body, got), whole) : whole();
  }

  private fromAnswer(j: any, ctx: AdapterContext): RawResult {
    return { payloads: [{ journeys: list(j.data).flatMap((d) => list(d?.journeys)).slice(0, this.cfg.offerLimit), sandbox: this.sandbox(ctx) }] };
  }

  /** The same search as an event stream: one message for each airline system that has answered, then "rates-complete". */
  private async live(ctx: AdapterContext, url: string, body: unknown, onBatch: (soFar: RawResult) => void): Promise<{ raw: RawResult; error?: Error }> {
    const found = new Map<string, any>();
    const price = (j: any) => Number((list(j?.offers)[0] ?? j?.cheapestOffer)?.pricing?.display?.total) || Infinity;
    const soFar = (): RawResult => ({ payloads: [{ journeys: [...found.values()].sort((a, b) => price(a) - price(b)).slice(0, this.cfg.offerLimit), sandbox: this.sandbox(ctx) }] });
    const { answer, error, cut } = await this.listen(ctx, url, 'flight_rates', 'text/event-stream', body, (event, x) => {
      const journeys = list(x?.data).flatMap((d) => list(d?.journeys));
      const last = event === 'rates-complete';
      if (last && journeys.length) found.clear(); // a full list at the end replaces the early ones; an empty one does not
      for (const j of journeys) {
        // the same journey can come from several airline systems: the cheaper one counts
        const id = String(j?.journeyKey || list(j?.segments).map((s) => s?.segmentKey || `${s?.departureTime}${s?.carrier?.marketingCode}${s?.flight?.marketingNumber}`).join('|'));
        const old = found.get(id);
        if (!old || price(j) <= price(old)) found.set(id, j);
      }
      if (journeys.length) onBatch(soFar());
      return { results: journeys.length > 0, last };
    });
    if (answer) { try { return { raw: this.fromAnswer(this.parsed(answer), ctx) }; } catch (e) { return { raw: { payloads: [] }, error: e as Error }; } }
    return { raw: { ...soFar(), ...(cut ? { incomplete: true } : {}) }, error: cut ?? error };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    for (const p of raw.payloads as { journeys: any[]; sandbox: boolean }[]) {
      for (const j of p.journeys) {
        const o = list(j?.offers)[0] ?? j?.cheapestOffer;
        if (!o) continue;
        try {
          const n = this.toOffer({ ...j, ...o, passengers: q }, String(o.offerId ?? ''), p.sandbox);
          if (n) offers.push(n);
        } catch (e) { warnings.push((e as Error).message); }
      }
    }
    return { offers, warnings };
  }

  /** A journey with one fare as a directly bookable offer (price = what LiteAPI charges GraceLink). */
  private toOffer(j: any, id: string, sandbox: boolean): NormalizedOffer | null {
    const price = j.pricing?.display;
    const currency = cur(price?.currency);
    const amount = minorOf(price?.total, currency);
    if (!OFFER_ID.test(id) || !amount) return null;
    const segs = list(j.segments);
    const back = segs.filter((s) => s.direction === 'INBOUND'), out = segs.filter((s) => s.direction !== 'INBOUND');
    if (!out.length) return null;
    const first = out[0], last = out[out.length - 1];
    const stops = (xs: any[]) => xs.length - 1 + xs.reduce((a, s) => a + (Number(s.stopCount) || 0), 0);
    // elapsed time comes from LiteAPI; segment times are local, so they cannot simply be subtracted
    const mins = (dir: string, xs: any[]) => Number(list(j.legDurations).find((d) => d.direction === dir)?.duration?.minutes) || (xs.length === 1 ? Number(xs[0].duration?.minutes) || undefined : undefined);
    const flightNo = (s: any) => (s.carrier?.marketingCode && s.flight?.marketingNumber ? `${s.carrier.marketingCode}${s.flight.marketingNumber}` : undefined);
    const airlineOf = (s: any): Carrier => ({ code: s?.carrier?.marketingCode, name: s?.carrier?.marketingName });
    const flownBy = (s: any): Carrier => {
      const { marketingCode, operatingCode, operatingName } = s.carrier ?? {};
      return (operatingCode ? operatingCode === marketingCode : !operatingName) ? airlineOf(s) : { code: operatingCode, name: operatingName };
    };
    const via = (xs: any[]) => xs.slice(1).map((s) => s.originCode).filter(Boolean).join(', ') || undefined;
    const airline = airlineOf(first), home = airlineOf(back[0]);
    const pax = j.passengers ?? {};
    const types = [
      ...Array(Number(pax.adults) || 0).fill('adult'), ...Array(Number(pax.children) || 0).fill('child'), ...Array(Number(pax.infants) || 0).fill('infant_without_seat'),
    ] as string[];
    const conditions = flightConditions(j.terms);
    return {
      id: offerId(this.id, [id]), category: 'flights', provider_id: this.id, provider_name: this.cfg.sellerName,
      price: amount / 10 ** exponent(currency), currency,
      airline: airline.code, airline_name: airline.name,
      flight_number: flightNo(first),
      origin: first.originCode, destination: last.destinationCode, depart_at: first.departureTime, arrive_at: last.arrivalTime,
      duration: mins('OUTBOUND', out), stops: stops(out), stop_airports: via(out), operated_by: operatedBy(airline, out.map(flownBy)),
      ...(back.length ? {
        ...(home.code && home.code !== airline.code ? { return_airline: home.code, return_airline_name: home.name } : {}),
        return_flight_number: flightNo(back[0]),
        return_depart_at: back[0].departureTime, return_arrive_at: back[back.length - 1].arrivalTime, return_duration: mins('INBOUND', back), return_stops: stops(back),
        return_stop_airports: via(back), return_operated_by: operatedBy(home, back.map(flownBy)),
      } : {}),
      cabin: cabinFrom(list(j.segmentFares)[0]?.cabin),
      baggage: flightBaggage(j.baggage),
      subtitle: conditions.join(' · ') || undefined,
      direct: {
        supplier: this.supplier, expires_at: j.expiration, documents_required: j.bookingRequirements ? j.bookingRequirements.document !== 'optional' : true,
        refundable: typeof j.terms?.refundable === 'boolean' ? j.terms.refundable : undefined,
        changeable: typeof j.terms?.changeable === 'boolean' ? j.terms.changeable : undefined,
        passenger_types: types, test_mode: sandbox, ...(this.hosted ? { paid_to_supplier: true } : {}),
      },
      _supplier: {
        connector_id: this.id, supplier_offer_id: id, supplier_amount_minor: amount, supplier_currency: currency,
        supplier_passenger_ids: types.map((_, i) => String(i + 1)), markup_minor: 0, ...(this.hosted ? { hosted: true } : {}),
      },
    };
  }

  async getOffer(supplierOfferId: string, ctx: AdapterContext): Promise<SupplierOffer> {
    if (!OFFER_ID.test(supplierOfferId)) throw new SupplierRefusedError('Invalid offer id');
    const gone = () => new SupplierRefusedError('This fare is no longer available. Please search again.', 'offer_no_longer_available');
    const res = await this.send(ctx, 'POST', `${this.apiBase}/flights/verify`, 'flight_verify', { offerId: supplierOfferId });
    const err = this.errorOf(res);
    if (err) {
      if (res.status === 404 || (err.code && FLIGHT_GONE.has(err.code))) throw gone();
      throw new HttpError(err.message, res.status, res);
    }
    const j = list(this.json(res)?.data)[0]?.journey;
    const n = j ? this.toOffer(j, supplierOfferId, this.sandbox(ctx)) : null;
    if (!n?._supplier || !n.direct || !n.direct.passenger_types.length) throw gone();
    if (j.expiration && Date.parse(j.expiration) <= Date.now()) throw gone();
    const dates = list(j.segments).map((s) => String(s.departureTime).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (!dates.length) throw gone();
    const nationalities = list(j.bookingRequirements?.nationalities).map(String).filter((x) => /^[A-Z]{2}$/.test(x));
    return {
      supplier_offer_id: supplierOfferId, amount_minor: n._supplier.supplier_amount_minor, currency: n.currency, expires_at: j.expiration,
      passenger_ids: n._supplier.supplier_passenger_ids, passenger_types: n.direct.passenger_types,
      documents_required: n.direct.documents_required, nationality_required: true, ...(nationalities.length ? { nationalities } : {}),
      refundable: n.direct.refundable, changeable: n.direct.changeable, conditions: flightConditions(j.terms),
      first_departure: dates[0], last_departure: dates[dates.length - 1], test_mode: n.direct.test_mode, offer: n, ...(this.hosted ? { hosted: true } : {}),
    };
  }

  /** Holds the passengers and the final price. Nothing is booked or charged yet. */
  private async prebook(input: SupplierOrderInput, ctx: AdapterContext, usePaymentSdk: boolean): Promise<{ pre: any; price: number; currency: string }> {
    const lead = input.passengers.find((p) => p.type === 'adult') ?? input.passengers[0];
    const phone = splitPhone(input.contact.phone);
    if (input.passengers.some((p) => !p.nationality)) throw new SupplierRefusedError('The nationality of every passenger is needed for this flight', 'nationality');
    let pre: any;
    try {
      const j = await this.call(ctx, 'POST', `${this.apiBase}/flights/prebooks`, 'flight_prebook', {
        offerId: input.supplier_offer_id,
        usePaymentSdk,
        contact: { firstName: lead.given_name, lastName: lead.family_name, email: input.contact.email, phoneCountryCode: phone.code, phoneNumber: phone.number },
        passengers: input.passengers.map((p) => ({
          passengerType: p.type === 'adult' ? 0 : p.type === 'child' ? 1 : 2,
          firstName: p.given_name, lastName: p.family_name, birthday: p.born_on, gender: p.gender.toUpperCase(), nationality: p.nationality,
          ...(p.title === 'dr' ? {} : { title: p.title.toUpperCase() }),
          ...(p.document ? { documentType: 'passport', documentNumber: p.document.number, documentExpiry: p.document.expires_on, documentIssueCountry: p.document.issuing_country } : {}),
        })),
      });
      pre = list(j.data)[0];
    } catch (e) {
      const st = (e as HttpError).status;
      throw new SupplierRefusedError(st && st < 500 ? `The airline did not accept this booking: ${(e as Error).message}` : 'We could not reach the airline to confirm this fare.', 'prebook');
    }
    if (typeof pre?.prebookId !== 'string' || !BOOKING_ID.test(pre.prebookId)) throw new SupplierRefusedError('The airline did not confirm this fare.', 'prebook');
    const total = pre.booking?.pricing?.totalAmount;
    const currency = cur(total?.currency ?? pre.currency);
    const price = minorOf(total?.amount ?? pre.price, currency);
    if (price == null || currency !== input.currency) throw new SupplierRefusedError('The airline price changed before the ticket was issued.', 'price_changed');
    return { pre, price, currency };
  }

  /** The total can be higher than the fare: LiteAPI may add its payment fee here. The customer sees it before paying. */
  async preparePayment(input: SupplierOrderInput, ctx: AdapterContext): Promise<HostedPayment> {
    const { pre, price, currency } = await this.prebook(input, ctx, true);
    return this.hostedPayment(pre, price, currency, ctx);
  }

  async createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder> {
    const payment = this.paymentBody(input, ctx);
    if (input.paid) return this.book(input.paid.prebook_id, payment, input, ctx, { minor: input.amount_minor, currency: input.currency });
    const { method } = payment;
    const { pre, price, currency } = await this.prebook(input, ctx, this.cfg.prebookMode === 'auto' ? method !== 'CREDIT' && !this.sandbox(ctx) : this.cfg.prebookMode === 'sdk');
    if (price > input.amount_minor) throw new SupplierRefusedError('The airline price changed before the ticket was issued.', 'price_changed');
    const methods = list(pre.paymentTypes).map(String);
    if (methods.length && !methods.includes(method)) {
      throw new SupplierRefusedError(`LiteAPI does not offer the payment method "${method}" on this account (offered: ${methods.join(', ').slice(0, 120)})`, 'payment_method');
    }
    return this.book(pre.prebookId, payment, input, ctx, { minor: price, currency });
  }

  /** From here on a missing answer means "unknown", never "try again". */
  private async book(prebookId: string, payment: { method: string }, input: SupplierOrderInput, ctx: AdapterContext, agreed: { minor: number; currency: string }): Promise<SupplierOrder> {
    let res: SafeResponse;
    try {
      res = await this.send(ctx, 'POST', `${this.apiBase}/flights/bookings`, 'flight_book', { prebookId, payment, clientReference: input.reference });
    } catch (e) {
      throw new UnknownOutcomeError(`LiteAPI flight booking did not complete: ${(e as Error).message}`);
    }
    const err = this.errorOf(res);
    if (err) {
      if (res.status >= 500 || res.status === 409 || res.status < 400) throw new UnknownOutcomeError(`LiteAPI answered HTTP ${res.status} to the flight booking: ${err.message}`);
      throw new SupplierRefusedError(err.message, err.code);
    }
    const b = list(this.json(res)?.data)[0]?.booking;
    if (!b?.bookingId || !BOOKING_ID.test(String(b.bookingId))) throw new UnknownOutcomeError('LiteAPI flight booking answer has no booking id');
    if (b.status === 'CREATED') throw new SupplierRefusedError('The airline booking was not started (LiteAPI could not take the payment)', 'not_sent');
    const order = this.toOrder(b, this.sandbox(ctx), agreed);
    if (order.cancelled) throw new SupplierRefusedError('The airline did not confirm this booking', 'cancelled');
    return order;
  }

  private toOrder(b: any, sandbox: boolean, fallback?: { minor: number; currency: string }): SupplierOrder {
    const pnrs = [...new Set(list(b.airlineLocators).map((x) => String(x?.airlinePnr ?? '')).filter((x) => /^[A-Z0-9]{4,12}$/i.test(x)))];
    const total = b.pricing?.totalAmount ?? b.payment;
    const currency = cur(total?.currency) || fallback?.currency || '';
    const cancelled = b.status === 'CANCELLED' || b.status === 'CANCELLED_WITH_CHARGES';
    const refund = b.cancellation ? minorOf(b.cancellation.refund_amount, cur(b.cancellation.currency)) : null;
    return {
      order_id: String(b.bookingId), booking_reference: pnrs.join(', ') || String(b.bookingRef ?? ''),
      tickets: [], // LiteAPI issues e-tickets under the airline reference and does not list their numbers
      amount_minor: minorOf(total?.amount, currency) ?? fallback?.minor ?? 0, currency, cancelled, test_mode: sandbox,
      ...(!cancelled && b.status !== 'CONFIRMED' ? { pending: true } : {}),
      ...(cancelled && refund != null ? { refund_minor: refund, refund_currency: cur(b.cancellation.currency) } : {}),
    };
  }

  async getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder> {
    if (!BOOKING_ID.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const j = await this.call(ctx, 'GET', `${this.apiBase}/flights/bookings/${orderId}`, 'flight_get');
    const d = Array.isArray(j.data) ? j.data[0] : j.data;
    const b = d?.booking ?? list(d?.bookings)[0] ?? d;
    if (String(b?.bookingId ?? '') !== orderId) throw new HttpError('LiteAPI does not know this flight booking');
    return this.toOrder(b, this.sandbox(ctx));
  }

  async quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    if (!BOOKING_ID.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const j = await this.call(ctx, 'GET', `${this.apiBase}/flights/bookings/${orderId}/cancellations`, 'flight_cancel_quote');
    const q = Array.isArray(j.data) ? j.data[0] : j.data;
    if (!q) throw new HttpError('LiteAPI has no cancellation quote for this booking. Contact their support.');
    const currency = cur(q.refund?.display?.currency ?? q.penalty?.display?.currency);
    const refund = minorOf(q.refund?.display?.amount, currency) ?? 0;
    return { quote_id: this.quoteId(orderId, refund), order_id: orderId, refund_minor: refund, currency, refund_to: refundTo(q.destination), expires_at: q.expiresAt ?? undefined, estimated: true };
  }

  async confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const quoted = this.parseQuoteId(quoteId, orderId);
    const q = await this.quoteCancel(orderId, ctx);
    this.sameTerms(quoted, q);
    let res: SafeResponse;
    try { res = await this.send(ctx, 'POST', `${this.apiBase}/flights/bookings/${orderId}/cancellations`, 'flight_cancel'); }
    catch (e) { throw new UnknownOutcomeError(`LiteAPI flight cancellation did not complete: ${(e as Error).message}`); }
    const err = this.errorOf(res);
    if (err) {
      if (res.status >= 500 || res.status < 400) throw new UnknownOutcomeError(`LiteAPI answered HTTP ${res.status} to the cancellation: ${err.message}`);
      throw new SupplierRefusedError(err.message, err.code);
    }
    const j = this.json(res);
    const d = Array.isArray(j?.data) ? j.data[0] : j?.data;
    const done = d?.status === 'CANCELLED' || d?.status === 'CANCELLED_WITH_CHARGES';
    if (res.status === 202 || !done) return { ...q, pending: true };
    const currency = cur(d.currency) || q.currency;
    return { ...q, refund_minor: minorOf(d.refund_amount, currency) ?? 0, currency, refund_to: refundTo(d.destination ?? q.refund_to), estimated: false };
  }
}

/** Refunds to the card or credit line GraceLink paid with go back to the supplier account in the books. */
function refundTo(destination: unknown): string {
  const d = String(destination ?? '');
  return d === 'original_payment' || d === 'agency_deposit' || d === 'account' ? 'account' : d || 'unknown';
}

// ---------------- hotels ----------------

/** LiteAPI times such as "2027-03-08 10:00:00" or "2027-03-08", in GMT. */
function gmt(s: unknown): number {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?/.exec(String(s ?? ''));
  return m ? Date.parse(`${m[1]}T${m[2] || '00:00'}:00Z`) : NaN;
}
const gmtText = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' GMT';

interface Policy { at: number; minor: number }
/** Charges in date order: from `at` on, cancelling costs `minor`. Every room's policies are added up. */
function policiesOf(perRoom: any[], currency: string): Policy[] {
  const rooms = perRoom.map((p) => list(p?.cancelPolicyInfos)
    .map((x) => ({ at: gmt(x.cancelTime), minor: minorOf(x.amount, currency) ?? 0, ok: !x.currency || cur(x.currency) === currency }))
    .filter((x) => Number.isFinite(x.at) && x.minor > 0 && x.ok).sort((a, b) => a.at - b.at));
  const times = [...new Set(rooms.flat().map((x) => x.at))].sort((a, b) => a - b);
  return times.map((at) => ({ at, minor: rooms.reduce((sum, r) => sum + (r.filter((x) => x.at <= at).pop()?.minor ?? 0), 0) }));
}

/** Cancellation terms for the traveller, as shares of the price (GraceLink's own cost is never shown). */
export function cancellationText(policies: Policy[], nonRefundable: boolean, totalMinor: number, at = Date.now()): string[] {
  if (!policies.length) return [nonRefundable ? 'Non-refundable: no money back if you cancel' : 'Refundable: contact us for the cancellation deadline'];
  const pct = (m: number) => Math.min(100, Math.round((m / Math.max(1, totalMinor)) * 100));
  const out: string[] = [];
  const passed = policies.filter((p) => p.at <= at);
  if (passed.length) { const p = pct(passed[passed.length - 1].minor); out.push(p >= 100 ? 'Non-refundable: no money back if you cancel' : `If you cancel now, ${p}% of the price is not refunded`); }
  else if (!nonRefundable) out.push(`Free cancellation until ${gmtText(policies[0].at)}`);
  for (const p of policies.filter((x) => x.at > at)) out.push(`From ${gmtText(p.at)}: ${pct(p.minor)}% of the price is not refunded`);
  return out;
}

export class LiteApiHotelsAdapter extends LiteApiBase implements ProviderAdapter, BookingSupplier {
  readonly category = 'hotels' as const;
  readonly supplier = 'liteapi_hotels';

  constructor(id: string, readonly cfg: LiteApiHotelsConfig, apiBase = LITEAPI_API, bookBase = LITEAPI_BOOK) { super(id, cfg, apiBase, bookBase); }

  supports(q: SearchQuery): boolean {
    // Never silently search adults-only when the request includes children.
    return q.category === 'hotels' && !!q.departDate && !!q.returnDate && q.returnDate > q.departDate && q.adults >= 1 && !q.infants && !!hotelPlace(q)
      && (!q.children || q.roomGuests?.reduce((n, room) => n + room.children.length, 0) === q.children);
  }

  healthCheck(ctx: AdapterContext): Promise<HealthResult> { return this.health(ctx, '/data/currencies'); }

  async search(q: SearchQuery, ctx: AdapterContext, onBatch?: (soFar: RawResult) => void): Promise<RawResult> {
    const place = hotelPlace(q);
    if (!place) return { payloads: [] };
    if (this.hosted) this.publishableKey(ctx); // no offers that could not be paid
    const url = `${this.apiBase}/hotels/rates`;
    const body = {
      ...place, checkin: q.departDate, checkout: q.returnDate, occupancies: occupancies(q), currency: this.currencyFor(q),
      guestNationality: /^[A-Z]{2}$/.test(q.country || '') && !['XX', 'T1'].includes(q.country!) ? q.country : this.cfg.guestNationality,
      ...(!this.hosted ? { margin: 0 } : this.cfg.marginPercent != null ? { margin: this.cfg.marginPercent } : {}), maxRatesPerHotel: 1, limit: this.cfg.hotelLimit, timeout: this.cfg.supplierTimeoutSec, includeHotelData: true,
    };
    const whole = async (note?: string) => this.fromAnswer(await this.send(ctx, 'POST', url, 'hotel_rates', body, { note }), ctx);
    return onBatch ? this.liveOrWhole(q, ctx, onBatch, (got) => this.live(ctx, url, { ...body, stream: true }, JSON.stringify(place), got), whole) : whole();
  }

  private fromAnswer(res: SafeResponse, ctx: AdapterContext): RawResult {
    const err = this.errorOf(res);
    // 2001: no availability for these dates, which is an answer and not a failure
    if (err?.code === '2001' || res.status === 204) return { payloads: [] };
    if (err) throw new HttpError(res.status === 401 || res.status === 403 ? `LiteAPI refused this request (HTTP ${res.status}): ${err.message}. Check the API key.` : err.message, res.status, res);
    const j = this.json(res);
    if (!j) throw new HttpError('LiteAPI sent an answer that could not be read', res.status, res);
    return { payloads: [{ data: list(j.data), hotels: list(j.hotels), sandbox: this.sandbox(ctx) || j.sandbox === true }] };
  }

  /**
   * The same search as an event stream: prices of some hotels in each message, all names and photos at the very end, then
   * "[DONE]". So that hotels can be shown at once, their names come from LiteAPI's hotel list, which is kept for a week
   * for each place.
   */
  private async live(ctx: AdapterContext, url: string, body: unknown, place: string, onBatch: (soFar: RawResult) => void): Promise<{ raw: RawResult; error?: Error }> {
    const key = `hotels:${place}`;
    const known = new Map<string, any>(Object.entries(JSON.parse((await ctx.cache.get(key)) || '{}')));
    const found = new Map<string, any>(), asked = new Set<string>();
    let sandbox = this.sandbox(ctx), learned = false, over = false, asking: Promise<void> | undefined, request: AdapterContext['exchanges'][number] | undefined;
    const price = (rt: any) => Number(rt?.offerRetailRate?.amount) || Infinity;
    const soFar = (): RawResult => ({ payloads: [{ data: [...found.values()], hotels: [...found.keys()].flatMap((id) => known.get(id) ?? []), sandbox }] });
    const learn = (hotels: any[]) => {
      for (const h of hotels) {
        if (!HOTEL_ID.test(h?.id) || !h.name) continue;
        // the hotel list and the search answer spell some fields differently
        known.set(h.id, {
          id: h.id, name: h.name, stars: h.stars, rating: h.rating, review_count: h.review_count ?? h.reviewCount, address: h.address, city_name: h.city_name ?? h.city,
          latitude: h.latitude, longitude: h.longitude, main_photo: h.main_photo || h.thumbnail,
        });
        learned = true;
      }
    };
    const askNames = () => {
      const ids = [...found.keys()].filter((id) => !known.has(id) && !asked.has(id) && HOTEL_ID.test(id)).slice(0, 200);
      if (over || asking || !ids.length || asked.size >= 1000) return;
      for (const id of ids) asked.add(id);
      const at = ctx.exchanges?.length;
      asking = this.call(ctx, 'GET', `${this.apiBase}/data/hotels?hotelIds=${ids.join(',')}&limit=${ids.length}`, 'hotel_names')
        .then((j) => { learn(list(j.data)); if (!over) onBatch(soFar()); }, () => { /* the names still come at the end */ })
        .finally(() => { asking = undefined; askNames(); });
      request = ctx.exchanges?.[at];
    };
    const { answer, error, cut } = await this.listen(ctx, url, 'hotel_rates', '*/*', body, (_event, x) => {
      const rates = list(x?.rates ?? x?.data).filter((h) => h?.hotelId && list(h.roomTypes).length);
      sandbox ||= x?.sandbox === true;
      for (const h of rates) {
        const id = String(h.hotelId), old = found.get(id);
        found.set(id, { ...h, roomTypes: [...list(old?.roomTypes), ...h.roomTypes].sort((a, b) => price(a) - price(b)).slice(0, 1) });
      }
      learn(list(x?.hotels));
      if (rates.length || list(x?.hotels).length) onBatch(soFar());
      if (rates.length) askNames();
      return { results: rates.length > 0 };
    });
    while (asking && [...found.keys()].some((id) => !known.has(id))) await asking; // broken off before the names came
    over = true;
    if (asking && request) request.unneeded = true;
    if (learned) await ctx.cache.put(key, JSON.stringify(Object.fromEntries([...known].slice(-500))), 7 * 86400).catch(() => {});
    if (answer) { try { return { raw: this.fromAnswer(answer, ctx) }; } catch (e) { return { raw: { payloads: [] }, error: e as Error }; } }
    const none = (error as { code?: string } | undefined)?.code === '2001'; // no availability for these dates
    return { raw: { ...soFar(), ...(cut ? { incomplete: true } : {}) }, error: cut ?? (none ? undefined : error) };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    for (const p of raw.payloads as { data: any[]; hotels: any[]; sandbox: boolean }[]) {
      const info = new Map(p.hotels.map((h) => [String(h?.id), h]));
      for (const h of p.data) {
        const hotel = info.get(String(h?.hotelId));
        for (const rt of list(h?.roomTypes).slice(0, 1)) {
          try {
            const n = this.toOffer(rt, String(rt.offerId ?? ''), { hotel, checkin: q.departDate!, checkout: q.returnDate!, sandbox: p.sandbox });
            if (n?.hotel_name) offers.push(n);
          } catch (e) { warnings.push((e as Error).message); }
        }
      }
    }
    return { offers, warnings };
  }

  private toOffer(rt: any, id: string, x: { hotel?: any; checkin: string; checkout: string; sandbox: boolean; price?: { amount: unknown; currency: unknown } }): NormalizedOffer | null {
    const rates = list(rt?.rates);
    if (!rates.length || !OFFER_ID.test(id)) return null;
    const total = x.price ?? rt.offerRetailRate ?? {};
    const currency = cur(total.currency);
    const amount = minorOf(total.amount, currency);
    if (!amount) return null;
    const h = x.hotel;
    const nonRefundable = rates.some((r) => r.cancellationPolicies?.refundableTag !== 'RFN');
    const policies = policiesOf(rates.map((r) => r.cancellationPolicies), currency);
    const free = !nonRefundable && (policies.length === 0 || policies[0].at > Date.now());
    const ssp = this.cfg.respectSuggestedPrice && cur(rt.suggestedSellingPrice?.currency) === currency ? minorOf(rt.suggestedSellingPrice?.amount, currency) : null;
    const due = new Map<string, { description: string; amount: number; currency: string }>();
    for (const t of rates.flatMap((r) => list(r.retailRate?.taxesAndFees))) {
      const c = cur(t?.currency), m = minorOf(t?.amount, c);
      if (t?.included !== false || !m) continue;
      const description = plainText(t.description || 'Local taxes and fees', 60);
      const k = `${description}|${c}`, old = due.get(k);
      due.set(k, { description, currency: c, amount: Number(((old?.amount ?? 0) + m / 10 ** exponent(c)).toFixed(exponent(c))) });
    }
    const uniq = (xs: unknown[]) => [...new Set(xs.map((s) => plainText(s, 120)).filter(Boolean))].join(' + ');
    const nights = Math.max(1, Math.round((Date.parse(x.checkout) - Date.parse(x.checkin)) / 86400_000));
    const price = amount / 10 ** exponent(currency);
    const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const image = String(h?.main_photo || h?.thumbnail || '');
    return {
      id: offerId(this.id, [id]), category: 'hotels', provider_id: this.id, provider_name: this.cfg.sellerName, price, currency,
      hotel_name: h?.name ? plainText(h.name, 160) : undefined, stars: num(h?.stars), address: h?.address ? plainText(h.address, 200) : undefined, city: h?.city_name ? plainText(h.city_name, 80) : undefined,
      lat: num(h?.latitude), lng: num(h?.longitude), rating: num(h?.rating) || undefined, reviews: num(h?.review_count),
      image: /^https:\/\//.test(image) ? image : undefined,
      check_in: x.checkin, check_out: x.checkout, price_per_night: Number((price / nights).toFixed(2)),
      room_name: uniq(rates.map((r) => r.name)) || undefined, board: uniq(rates.map((r) => r.boardName)) || undefined,
      rooms: rates.length, guests: rates.reduce((a, r) => a + (Number(r.adultCount) || 0) + (Number(r.childCount) || 0), 0) || undefined,
      ...(due.size ? { pay_at_hotel: [...due.values()] } : {}),
      direct: {
        supplier: this.supplier, documents_required: false, refundable: free, passenger_types: rates.map(() => 'guest'), test_mode: x.sandbox, ...(this.hosted ? { paid_to_supplier: true } : {}),
        ...(free && policies[0] ? { free_cancel_until: new Date(policies[0].at).toISOString() } : {}),
      },
      _supplier: {
        connector_id: this.id, supplier_offer_id: id, supplier_amount_minor: amount, supplier_currency: currency,
        supplier_passenger_ids: rates.map((r, i) => String(Number(r.occupancyNumber) || i + 1)), markup_minor: 0,
        ...(ssp ? { min_sell_minor: ssp } : {}), ...(this.hosted ? { hosted: true } : {}),
      },
    };
  }

  /** Prebook: confirms availability, price and terms for one rate. Nothing is booked or charged. */
  async getOffer(supplierOfferId: string, ctx: AdapterContext, opts: { collect?: boolean } = {}): Promise<SupplierOffer> {
    if (!OFFER_ID.test(supplierOfferId)) throw new SupplierRefusedError('Invalid offer id');
    const collect = this.hosted && !!opts.collect;
    const gone = () => new SupplierRefusedError('This room is no longer available at this price. Please search again.', 'offer_no_longer_available');
    const res = await this.send(ctx, 'POST', `${this.bookBase}/rates/prebook`, 'hotel_prebook', { offerId: supplierOfferId, usePaymentSdk: collect });
    const err = this.errorOf(res);
    if (err) {
      if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) throw new HttpError(err.message, res.status, res);
      throw gone();
    }
    const d = this.json(res)?.data;
    const rts = list(d?.roomTypes);
    const date = (s: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(s)) ? String(s).slice(0, 10) : '');
    const checkin = date(d?.checkin), checkout = date(d?.checkout);
    if (typeof d?.prebookId !== 'string' || !BOOKING_ID.test(d.prebookId) || !checkin || !checkout) throw gone();
    // in the order the rooms were asked for: checkout compares them with the search and names a lead guest for each
    const rates = rts.flatMap((r) => list(r.rates)).sort((a, b) => (Number(a.occupancyNumber) || 0) - (Number(b.occupancyNumber) || 0));
    const rt = { ...rts[0], rates, suggestedSellingPrice: d.suggestedSellingPrice ?? rts[0]?.suggestedSellingPrice };
    const n = this.toOffer(rt, supplierOfferId, { checkin, checkout, sandbox: this.sandbox(ctx) || this.json(res)?.sandbox === true, price: { amount: d.price, currency: d.currency } });
    if (!n?._supplier || !n.direct) throw gone();
    const nonRefundable = rates.some((r) => r.cancellationPolicies?.refundableTag !== 'RFN');
    const notes = [...new Set([...rates.flatMap((r) => [...list(r.cancellationPolicies?.hotelRemarks), r.remarks]), d.termsAndConditions].map((s) => plainText(s, 600)).filter(Boolean))].slice(0, 6);
    return {
      supplier_offer_id: supplierOfferId, amount_minor: n._supplier.supplier_amount_minor, currency: n.currency,
      min_sell_minor: n._supplier.min_sell_minor, session_id: d.prebookId,
      room_counts: rates.map(r => ({ adults: Number(r.adultCount), children: Number(r.childCount ?? 0) })),
      passenger_ids: n._supplier.supplier_passenger_ids, passenger_types: n.direct.passenger_types, documents_required: false,
      refundable: n.direct.refundable,
      conditions: [
        ...cancellationText(policiesOf(rates.map((r) => r.cancellationPolicies), n.currency), nonRefundable, n._supplier.supplier_amount_minor),
        ...(n.pay_at_hotel ?? []).map((t) => `Pay at the hotel, not included in this price: ${t.description} ${t.amount.toFixed(2)} ${t.currency}`),
        ...notes,
      ],
      first_departure: checkin, last_departure: checkout, test_mode: n.direct.test_mode, offer: n,
      ...(this.hosted ? { hosted: true } : {}), ...(collect ? { payment: this.hostedPayment(d, n._supplier.supplier_amount_minor, n.currency, ctx) } : {}),
    };
  }

  async createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder> {
    const guests = input.guests ?? [];
    const payment = this.paymentBody(input, ctx);
    const prebookId = input.paid?.prebook_id ?? input.session_id;
    if (!prebookId || !BOOKING_ID.test(prebookId) || !guests.length) throw new SupplierRefusedError('The room was not confirmed by the hotel supplier', 'prebook');
    const person = (g: { given_name: string; family_name: string }) => ({ firstName: g.given_name, lastName: g.family_name, email: input.contact.email, phone: input.contact.phone });
    const body = {
      prebookId, clientReference: input.reference, holder: person(guests[0]),
      guests: guests.map((g) => ({ occupancyNumber: Number(g.supplier_passenger_id), ...person(g) })),
      payment,
    };
    /** No clear answer: look for the booking by GraceLink's reference before calling it unknown. */
    const settle = async (why: string): Promise<SupplierOrder> => {
      let found: SupplierOrder | null = null;
      try { found = await this.findOrder(input.reference, ctx); } catch { /* still unknown */ }
      if (found && !found.cancelled) return found;
      throw new UnknownOutcomeError(why);
    };
    let res: SafeResponse;
    try { res = await this.send(ctx, 'POST', `${this.bookBase}/rates/book`, 'hotel_book', body); }
    catch (e) { return settle(`LiteAPI hotel booking did not complete: ${(e as Error).message}`); }
    const err = this.errorOf(res);
    if (err) {
      // 2014 and 5000: supplier did not answer in time; 4005: this reference was already used
      if (res.status >= 500 || res.status < 400 || ['2014', '5000', '4005'].includes(err.code ?? '')) return settle(`LiteAPI answered HTTP ${res.status} to the hotel booking: ${err.message}`);
      throw new SupplierRefusedError(err.message, err.code);
    }
    const j = this.json(res);
    if (!j?.data?.bookingId) return settle('LiteAPI hotel booking answer has no booking id');
    const order = this.toOrder(j.data, this.sandbox(ctx), { minor: input.amount_minor, currency: input.currency });
    if (order.cancelled) throw new SupplierRefusedError('The hotel did not confirm this booking', 'cancelled');
    return order;
  }

  private toOrder(b: any, sandbox: boolean, fallback?: { minor: number; currency: string }): SupplierOrder {
    const id = String(b.bookingId);
    if (!BOOKING_ID.test(id)) throw new UnknownOutcomeError('LiteAPI sent a booking id that could not be read');
    const currency = cur(b.currency) || fallback?.currency || '';
    const cancelled = /^CANCEL/.test(String(b.status));
    return {
      order_id: id, booking_reference: plainText(b.hotelConfirmationCode || b.supplierBookingId || id, 60), tickets: [],
      amount_minor: minorOf(b.price, currency) ?? fallback?.minor ?? 0, currency, cancelled, test_mode: sandbox,
      ...(!cancelled && b.status !== 'CONFIRMED' ? { pending: true } : {}),
    };
  }

  private async read(orderId: string, ctx: AdapterContext): Promise<any> {
    if (!BOOKING_ID.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const j = await this.call(ctx, 'GET', `${this.bookBase}/bookings/${orderId}`, 'hotel_get');
    if (String(j.data?.bookingId ?? '') !== orderId) throw new HttpError('LiteAPI does not know this hotel booking');
    return j.data;
  }

  async getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder> {
    return this.toOrder(await this.read(orderId, ctx), this.sandbox(ctx));
  }

  async findOrder(reference: string, ctx: AdapterContext): Promise<SupplierOrder | null> {
    const j = await this.call(ctx, 'GET', `${this.bookBase}/bookings?clientReference=${encodeURIComponent(reference)}`, 'hotel_find');
    const hits = list(j.data).filter((b) => b?.clientReference === reference && b.bookingId);
    const b = hits.find((x) => !/^CANCEL/.test(String(x.status))) ?? hits[0];
    return b ? this.getOrder(String(b.bookingId), ctx) : null;
  }

  /** LiteAPI has no cancellation quote for hotels: it follows from the booking's own policies. */
  async quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const b = await this.read(orderId, ctx);
    if (/^CANCEL/.test(String(b.status))) throw new SupplierRefusedError('This booking is already cancelled', 'already_cancelled');
    const currency = cur(b.currency);
    const price = minorOf(b.price, currency);
    if (price == null) throw new HttpError('LiteAPI sent no price for this booking');
    const perRoom = list(b.bookedRooms).map((r) => r.cancellationPolicies ?? r.rate?.cancellationPolicies).filter(Boolean);
    const src = perRoom.length ? perRoom : [b.cancellationPolicies ?? {}];
    const policies = policiesOf(src, currency);
    const passed = policies.filter((p) => p.at <= Date.now()).pop();
    const locked = policies.length === 0 && src.some((p) => p?.refundableTag !== 'RFN');
    const refund = locked ? 0 : Math.max(0, price - (passed?.minor ?? 0));
    return {
      quote_id: this.quoteId(orderId, refund), order_id: orderId, refund_minor: refund, currency, refund_to: 'account', estimated: true,
      expires_at: policies.find((p) => p.at > Date.now()) ? new Date(policies.find((p) => p.at > Date.now())!.at).toISOString() : undefined,
    };
  }

  async confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const quoted = this.parseQuoteId(quoteId, orderId);
    const q = await this.quoteCancel(orderId, ctx);
    this.sameTerms(quoted, q);
    let res: SafeResponse;
    try { res = await this.send(ctx, 'PUT', `${this.bookBase}/bookings/${orderId}`, 'hotel_cancel'); }
    catch (e) { throw new UnknownOutcomeError(`LiteAPI hotel cancellation did not complete: ${(e as Error).message}`); }
    const err = this.errorOf(res);
    if (err) {
      if (res.status >= 500 || res.status < 400) throw new UnknownOutcomeError(`LiteAPI answered HTTP ${res.status} to the cancellation: ${err.message}`);
      throw new SupplierRefusedError(err.message, err.code);
    }
    const d = this.json(res)?.data;
    if (!/^CANCEL/.test(String(d?.status))) return { ...q, pending: true };
    const currency = cur(d.currency) || q.currency;
    return { ...q, refund_minor: minorOf(d.refund_amount, currency) ?? q.refund_minor, currency, estimated: false };
  }
}
