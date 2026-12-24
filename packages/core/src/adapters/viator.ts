/**
 * Viator as a booking supplier: tours and activities chosen, answered and paid for on GraceLink's own
 * page. For Viator partners with "Full Access + Booking Affiliate" access; Basic Access partners use
 * the affiliate connection (examples/connectors/viator-tours.json), which sends travellers to viator.com.
 *
 * Viator takes the customer's card in its own form, is the seller on the card statement, sends the
 * ticket by email and handles refunds. GraceLink earns the commission stated with each hold.
 *
 * Endpoints and fields follow Viator's Partner API v2 (https://docs.viator.com/partner-api/technical/):
 *   search        POST /search/freetext              tour page     GET  /products/{code}
 *   questions     GET  /products/booking-questions   place names   POST /locations/bulk
 *   live prices   POST /availability/check           hold          POST /bookings/cart/hold
 *   book          POST /bookings/cart/book           state         POST /bookings/status
 *   cancel        GET  /bookings/cancel-reasons, GET /bookings/{ref}/cancel-quote, POST /bookings/{ref}/cancel
 * Hosts: https://api.viator.com/partner (live) and https://api.sandbox.viator.com/partner (test bookings).
 *
 * Personal data is sent only when booking and never logged. Affiliate accounts get texts in English
 * (Viator offers them no Arabic).
 */
import type { AdapterContext, ClickContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from '../adapter';
import { offerId } from '../adapter';
import { HttpError, type SafeResponse } from '../http';
import { FALLBACK_PLACES } from '../places';
import type { NormalizedOffer, SearchQuery } from '../schema';
import { exponent } from '../booking/money';
import {
  SupplierRefusedError, UnknownOutcomeError,
  type BookingSupplier, type CancelQuote, type SupplierOffer, type SupplierOrder, type SupplierOrderInput, type SupplierVoucher, type TourHold, type TourHoldInput, type TourSupplier,
} from '../booking/supplier';
import {
  TOUR_BANDS, TOUR_LATER, TOUR_MEET,
  type TourBandId, type TourDetails, type TourDuration, type TourLanguage, type TourPax, type TourPickup, type TourPlaceKind, type TourPoint, type TourQuestion, type TourSlot, type TourStep,
} from '../booking/tour';
import { minorOf, plainText } from './liteapi';

export const VIATOR_LIVE = 'https://api.viator.com/partner';
export const VIATOR_SANDBOX = 'https://api.sandbox.viator.com/partner';
export const VIATOR_SECRETS = ['api_key'] as const;

export interface ViatorConfig {
  name: string;
  /** seller name customers see on the result: Viator does not allow its own name on partner pages */
  sellerName: string;
  environment: 'sandbox' | 'live';
  /** used when the traveller's display currency cannot be charged */
  fallbackCurrency: string;
  /** tours asked for per search (Viator allows up to 50 on a page) */
  resultLimit: number;
  timeoutMs: number;
  cacheSeconds: number;
  priority: number;
  rateLimit: { requests: number; perSeconds: number };
}

export const VIATOR_DEFAULTS: ViatorConfig = {
  name: 'Viator tours (booking)', sellerName: 'GraceLink Travel', environment: 'sandbox', fallbackCurrency: 'GBP', resultLimit: 50,
  timeoutMs: 12000, cacheSeconds: 1800, priority: 60, rateLimit: { requests: 60, perSeconds: 60 },
};

/** Viator charges these for booking affiliates; GraceLink's checkout knows only the first three of them. */
const CURRENCIES = new Set(['GBP', 'USD', 'EUR']);
const PRODUCT = /^[A-Za-z0-9_-]{1,40}$/;
const OPTION = /^[A-Za-z0-9_.-]{1,60}$/;
const CART = /^[A-Za-z0-9_-]{4,80}$/;
const BOOKING = /^BR-[A-Za-z0-9_-]{1,60}$/;
/** what Viator's card form hands over: opaque, but always one printable word */
export const VIATOR_PAYMENT_TOKEN = /^[\x21-\x7e]{16,8000}$/;
const HOUR = 3600, DAY = 24 * HOUR;
/** Viator: at most one status check per booking every three minutes */
export const VIATOR_POLL_MS = 3 * 60_000;

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
const uniq = (xs: (string | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))];
const cur = (s: unknown) => { const c = String(s ?? '').toUpperCase(); return /^[A-Z]{3}$/.test(c) ? c : ''; };
/** Viator refuses emojis in anything it is sent. */
const sendable = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
/** Partner pages must not name Viator, so its error texts lose the name before a customer can see them. */
const unnamed = (s: string) => s.replace(/viator/gi, 'the tour partner');

/** Longer texts keep their paragraphs. */
function paragraphs(v: unknown, max: number): string {
  const s = String(v ?? '').split(/\n+|<\s*br\s*\/?\s*>|<\/\s*p\s*>/i).map((p) => plainText(p, max)).filter(Boolean).join('\n');
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

const REFUSALS: Record<string, string> = {
  BOOKABLE_ITEM_IS_NO_LONGER_AVAILABLE: 'This tour is no longer available for this date and time.',
  FAILED_TO_CHECK_AVAILABILITY_OR_PRICING: 'The price and places for this tour could not be checked. Please try again.',
  WEATHER: 'The tour operator cancelled this date because of the weather.',
  DUPLICATE_BOOKING: 'This tour is already booked with these details.',
  PRODUCT_NO_LONGER_OPERATING: 'This tour is no longer offered.',
  MINIMUM_NUMBER_OF_PASSENGERS_NOT_MET: 'There are too few travellers for this tour to run on this date.',
  TOUR_WAS_CANCELLED: 'The tour operator cancelled this date.',
  ISSUE_WITH_PICKUP: 'The tour operator could not arrange the pickup.',
  ISSUE_WITH_PAYMENT: 'The card payment did not go through.',
  INSUFFICIENT_FUNDS: 'The card payment did not go through: not enough money on the card.',
  INVALID_PAYMENT_DETAILS: 'The card details were not accepted.',
  SOFT_DECLINE: 'The bank declined the card payment. Please try again or use another card.',
  HARD_DECLINE: 'The bank declined the card payment. Please use another card or ask your bank.',
  THREE_D_SECURE_REQUIRED: 'Your bank could not confirm that it was you. Please try the payment again.',
  INTERNAL_ERROR: 'The card payment did not go through. Please try again.',
  PROCESSOR_UNAVAILABLE: 'Card payments are not available for a moment. Please try again shortly.',
  PROCESSOR_ISSUE_WITH_PAYMENT: 'The card payment did not go through. Please try again.',
};
const refusal = (code: unknown) => new SupplierRefusedError(REFUSALS[String(code)] ?? 'The tour operator could not accept this booking.', String(code || 'rejected').toLowerCase().slice(0, 60));

const LANG_TYPES = new Set(['GUIDE', 'AUDIO', 'WRITTEN']);
const languagesOf = (v: unknown): TourLanguage[] => list(v).filter((l) => LANG_TYPES.has(l?.type) && /^[a-z]{2,3}(_[A-Z]{2})?$/.test(l?.language))
  .map((l) => ({ type: l.type, language: l.language, ...(typeof l.legacyGuide === 'string' ? { legacy: l.legacyGuide.slice(0, 60) } : {}) }));
const minutesOf = (d: any): TourDuration => ({
  ...(num(d?.fixedDurationInMinutes) ?? num(d?.variableDurationFromMinutes) ? { minutes: num(d.fixedDurationInMinutes) ?? num(d.variableDurationFromMinutes) } : {}),
  ...(num(d?.variableDurationToMinutes) ? { max: num(d.variableDurationToMinutes) } : {}),
  ...(d?.unstructuredDuration ? { text: plainText(d.unstructuredDuration, 120) } : {}),
});
const KINDS = new Set<TourPlaceKind>(['AIRPORT', 'HOTEL', 'PORT', 'LOCATION', 'OTHER']);

interface Place { name?: string; address?: string; map?: string }
interface CancelReason { code: string; text: string }

export class ViatorAdapter implements ProviderAdapter, BookingSupplier, TourSupplier {
  readonly category = 'tours' as const;
  readonly supplier = 'viator';
  readonly name: string;
  readonly publicName: string;
  readonly priority: number;
  readonly timeoutMs: number;
  /** Viator's certification asks for no less than 120 seconds on booking calls */
  readonly bookingTimeoutMs = 120_000;
  readonly statusGapMs = VIATOR_POLL_MS;
  readonly cacheSeconds: number;
  readonly rateLimit: { requests: number; perSeconds: number };
  private readonly base: string;

  /** the hosts are fixed in production; tests and local development may point them at a mock */
  constructor(readonly id: string, readonly cfg: ViatorConfig, base?: string) {
    this.name = cfg.name;
    this.publicName = cfg.sellerName;
    this.priority = cfg.priority;
    this.timeoutMs = cfg.timeoutMs;
    this.cacheSeconds = cfg.cacheSeconds;
    this.rateLimit = cfg.rateLimit;
    this.base = base ?? (cfg.environment === 'live' ? VIATOR_LIVE : VIATOR_SANDBOX);
  }

  private get sandbox(): boolean { return this.cfg.environment !== 'live'; }

  allowedRedirectHosts(): string[] { return []; } // booked on GraceLink's own page, never redirected

  async buildDeepLink(_o: NormalizedOffer, _c: ClickContext, _x: AdapterContext): Promise<string> {
    throw new HttpError('These tours are booked on GraceLink\'s own page, not by redirect');
  }

  supports(q: SearchQuery): boolean { return q.category === 'tours' && !!this.term(q); }

  private term(q: SearchQuery): string {
    const text = sendable(q.location || q.destination || '').slice(0, 100);
    const place = /^[A-Z]{3}$/.test(text) ? FALLBACK_PLACES.find((p) => p.code === text) : FALLBACK_PLACES.find((p) => p.city.ar === text || p.name.ar === text);
    return place?.city.en ?? text;
  }

  // ---------------- calls ----------------

  private send(ctx: AdapterContext, method: 'GET' | 'POST', path: string, label: string, body?: unknown): Promise<SafeResponse> {
    const key = ctx.secrets.api_key;
    if (!key) throw new HttpError('Viator key is not set (Admin → Booking suppliers → Viator)');
    const headers: Record<string, string> = { 'exp-api-key': key, accept: 'application/json;version=2.0', 'accept-language': 'en' };
    if (body !== undefined) headers['content-type'] = 'application/json;version=2.0';
    return ctx.fetch({ url: this.base + path, method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, label);
  }

  private json(res: SafeResponse): any { try { return JSON.parse(res.text); } catch { return null; } }

  private problem(res: SafeResponse): string {
    const j = this.json(res);
    const said = plainText(j?.message || j?.code || '', 200);
    if (res.status === 401) return `Viator did not accept the key (HTTP 401). Check that it is the ${this.sandbox ? 'sandbox' : 'live'} key.`;
    if (res.status === 403) return `This Viator key has no access to this request (HTTP 403)${said ? `: ${said}` : ''}. Booking needs "Full Access + Booking Affiliate" access.`;
    if (res.status === 429) return 'Viator is busy: too many requests (HTTP 429)';
    return `Viator answered HTTP ${res.status}${said ? `: ${said}` : ''}`;
  }

  /** For reading: any error is thrown. */
  private async call(ctx: AdapterContext, method: 'GET' | 'POST', path: string, label: string, body?: unknown): Promise<any> {
    const res = await this.send(ctx, method, path, label, body);
    if (res.status < 200 || res.status > 299) throw new HttpError(this.problem(res), res.status, res);
    const j = this.json(res);
    if (!j || typeof j !== 'object') throw new HttpError('Viator sent an answer that could not be read', res.status, res);
    return j;
  }

  private key(k: string): string { return `viator:${this.cfg.environment}:${k}`; }
  private async cached<T>(ctx: AdapterContext, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = await ctx.cache.get(this.key(key));
    if (hit) { try { return JSON.parse(hit) as T; } catch { /* load again */ } }
    const v = await load();
    await ctx.cache.put(this.key(key), JSON.stringify(v), ttl);
    return v;
  }

  // ---------------- search ----------------

  async healthCheck(ctx: AdapterContext): Promise<HealthResult> {
    const t = Date.now();
    try {
      await this.call(ctx, 'POST', '/search/freetext', 'health', { searchTerm: 'London', currency: this.cfg.fallbackCurrency, searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: 1 } }] });
      await this.cancelReasons(ctx); // only answered for partners who may book
      return { ok: true, ms: Date.now() - t, message: this.sandbox ? 'OK (sandbox: test bookings)' : 'OK' };
    } catch (e) { return { ok: false, ms: Date.now() - t, message: (e as Error).message }; }
  }

  async search(q: SearchQuery, ctx: AdapterContext): Promise<RawResult> {
    const range = { ...(q.departDate ? { from: q.departDate } : {}), ...(q.departDate ? { to: q.returnDate && q.returnDate >= q.departDate ? q.returnDate : q.departDate } : {}) };
    return {
      payloads: [await this.call(ctx, 'POST', '/search/freetext', 'tour_search', {
        searchTerm: this.term(q), currency: CURRENCIES.has(q.currency) ? q.currency : this.cfg.fallbackCurrency,
        ...(q.departDate ? { productFiltering: { dateRange: range } } : {}),
        searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: this.cfg.resultLimit } }],
      })],
    };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    for (const p of raw.payloads.flatMap((x: any) => list(x?.products?.results))) {
      const code = String(p?.productCode ?? ''), currency = cur(p?.pricing?.currency);
      const amount = minorOf(p?.pricing?.summary?.fromPrice, currency);
      if (!PRODUCT.test(code) || !p.title || !amount || !CURRENCIES.has(currency)) { warnings.push(`Tour ${code.slice(0, 40) || '(no code)'} left out: no usable title or price`); continue; }
      const variants = list(list(p.images).find((i) => i?.isCover)?.variants ?? list(p.images)[0]?.variants).filter((v) => /^https:\/\//.test(v?.url)).sort((a, b) => a.width - b.width);
      const image = (variants.find((v) => v.width >= 400) ?? variants[variants.length - 1])?.url;
      const d = minutesOf(p.duration), rating = num(p.reviews?.combinedAverageRating);
      offers.push({
        id: offerId(this.id, [code]), category: 'tours', provider_id: this.id, provider_name: this.cfg.sellerName, provider_offer_id: code,
        price: amount / 10 ** exponent(currency), currency, price_basis: 'from_person', title: plainText(p.title, 200), image, location: q.location,
        ...(rating ? { rating: rating * 2 } : {}), reviews: num(p.reviews?.totalReviews),
        duration: d.minutes, duration_max: d.max, duration_text: d.text,
        direct: { supplier: this.supplier, documents_required: false, passenger_types: [], test_mode: this.sandbox, paid_to_supplier: true, ...(list(p.flags).includes('FREE_CANCELLATION') ? { refundable: true } : {}) },
        _supplier: { connector_id: this.id, supplier_offer_id: code, supplier_amount_minor: amount, supplier_currency: currency, supplier_passenger_ids: [], markup_minor: 0, hosted: true },
      });
    }
    return { offers, warnings };
  }

  // ---------------- the tour's own page ----------------

  async getTour(code: string, ctx: AdapterContext): Promise<TourDetails> {
    if (!PRODUCT.test(code)) throw new SupplierRefusedError('Invalid tour code', 'tour');
    return this.cached(ctx, `tour:${code}`, HOUR, async () => {
      let p: any;
      try { p = await this.call(ctx, 'GET', `/products/${encodeURIComponent(code)}`, 'tour'); }
      catch (e) { if (e instanceof HttpError && e.status === 404) throw new SupplierRefusedError('This tour is no longer offered.', 'offer_gone'); throw e; }
      if (p.status !== 'ACTIVE' || !p.title) throw new SupplierRefusedError('This tour is no longer offered.', 'offer_gone');
      return this.toTour(p, await this.questions(ctx), await this.places(p, ctx));
    });
  }

  private questions(ctx: AdapterContext): Promise<TourQuestion[]> {
    return this.cached(ctx, 'questions', 30 * DAY, async () => {
      const j = await this.call(ctx, 'GET', '/products/booking-questions', 'tour_questions');
      const out = list(j.bookingQuestions).filter((q) => /^[A-Z0-9_]{2,60}$/.test(q?.id)).map((q): TourQuestion => ({
        id: q.id, type: q.type, per: q.group === 'PER_TRAVELER' ? 'traveller' : 'booking', label: plainText(q.label, 200), required: ['OPTIONAL', 'CONDITIONAL'].includes(q.required) ? q.required : 'MANDATORY',
        max: Math.min(1000, num(q.maxLength) || 255), ...(q.hint ? { hint: plainText(q.hint, 200) } : {}),
        ...(list(q.units).length ? { units: list(q.units).map(String) } : {}), ...(list(q.allowedAnswers).length ? { allowed: list(q.allowedAnswers).map(String) } : {}),
      }));
      if (!out.length) throw new HttpError('Viator sent no booking questions');
      return out;
    });
  }

  /** Names of the places a tour mentions. Looked up once a month for each tour, and at once for new ones. */
  private async places(p: any, ctx: AdapterContext): Promise<Record<string, Place>> {
    const refs = new Set<string>();
    const logistics = [p.logistics, ...list(p.productOptions).map((o) => o?.logistics)];
    for (const l of logistics) {
      for (const x of [...list(l?.start), ...list(l?.end)]) refs.add(x?.location?.ref);
      for (const x of list(l?.travelerPickup?.locations)) refs.add(x?.location?.ref);
      for (const x of list(l?.redemption?.locations)) refs.add(x?.ref);
    }
    const it = p.itinerary ?? {};
    for (const s of [...list(it.itineraryItems), ...list(it.days).flatMap((d) => list(d?.items))]) refs.add(s?.pointOfInterestLocation?.location?.ref);
    for (const s of list(it.routes).flatMap((r) => list(r?.stops))) refs.add(s?.stopLocation?.ref);
    for (const x of [it.activityInfo?.location?.ref, ...list(it.pointOfInterestLocations).map((l) => l?.location?.ref)]) refs.add(x);
    const want = [...refs].filter((r) => typeof r === 'string' && r.length < 200 && r !== TOUR_MEET && r !== TOUR_LATER).slice(0, 1000);
    const key = `places:${p.productCode}`;
    let known: Record<string, Place> = {};
    try { known = JSON.parse((await ctx.cache.get(this.key(key))) || '{}'); } catch { /* look them up again */ }
    const missing = want.filter((r) => !(r in known));
    if (missing.length) {
      for (let i = 0; i < missing.length; i += 500) {
        let j: any;
        try { j = await this.call(ctx, 'POST', '/locations/bulk', 'tour_places', { locations: missing.slice(i, i + 500) }); }
        catch { return known; } // the page still works, with fewer names
        for (const l of list(j.locations)) if (typeof l?.reference === 'string') known[l.reference] = placeOf(l);
        for (const r of missing.slice(i, i + 500)) known[r] ??= {};
      }
      await ctx.cache.put(this.key(key), JSON.stringify(known), 30 * DAY);
    }
    return known;
  }

  private toTour(p: any, questions: TourQuestion[], places: Record<string, Place>): TourDetails {
    const point = (x: any): TourPoint => {
      const place = places[x?.location?.ref ?? x?.ref] ?? {};
      return { ...(x?.description ? { text: paragraphs(x.description, 600) } : {}), ...(place.name ? { name: [place.name, place.address].filter(Boolean).join(', ') } : {}), ...(place.map ? { map: place.map } : {}) };
    };
    const points = (v: unknown) => list(v).map(point).filter((x) => x.text || x.name || x.map).slice(0, 12);
    const pickupOf = (l: any, whole: boolean, description?: string): TourPickup => {
      const tp = l?.travelerPickup;
      const type = String(tp?.pickupOptionType ?? '');
      const offered = type === 'PICKUP_EVERYONE' || (type === 'PICKUP_AND_MEET_AT_START_POINT' && (!whole || description === undefined || /pickup included/i.test(description)));
      if (!offered) return { offered: false, custom: false, places: [] };
      const out: TourPickup = { offered: true, custom: tp.allowCustomTravelerPickup === true, places: [] };
      const hidden = new Set<TourPlaceKind>();
      const seen = new Set<string>();
      for (const x of list(tp.locations).slice(0, 1000)) {
        const ref = String(x?.location?.ref ?? ''), kind: TourPlaceKind = KINDS.has(x?.pickupType) ? x.pickupType : 'OTHER';
        if (!ref || seen.has(ref)) continue;
        seen.add(ref);
        if (ref === TOUR_MEET || ref === TOUR_LATER) { out.places.push({ ref, kind: 'OTHER', name: ref === TOUR_MEET ? 'I will meet at the departure point' : 'I will contact the supplier later' }); continue; }
        const place = places[ref];
        if (place?.name) out.places.push({ ref, kind, name: [place.name, place.address].filter(Boolean).join(', ') });
        else hidden.add(kind);
      }
      // without variants, the traveller may always choose the meeting point on these tours
      if (whole && type === 'PICKUP_AND_MEET_AT_START_POINT' && description === undefined && !out.places.some((x) => x.ref === TOUR_MEET)) out.places.unshift({ ref: TOUR_MEET, kind: 'OTHER', name: 'I will meet at the departure point' });
      if (hidden.size) out.hidden = [...hidden];
      return out;
    };
    const options = list(p.productOptions).filter((o) => OPTION.test(o?.productOptionCode)).slice(0, 60);
    const level = (o: any) => (o.logistics?.travelerPickup?.pickupOptionType ? pickupOf(o.logistics, false) : pickupOf(p.logistics, true, String(o.description ?? '') + ' ' + String(o.title ?? '')));
    const asked = new Set(list(p.bookingQuestions));
    const known = questions.filter((q) => asked.has(q.id));
    if (known.length < asked.size) throw new SupplierRefusedError('This tour asks something this page does not know yet. Please contact our team to book it.', 'question');
    const br = p.bookingRequirements ?? {};
    const bands = list(p.pricingInfo?.ageBands).filter((b) => (TOUR_BANDS as readonly string[]).includes(b?.ageBand))
      .map((b) => ({ band: b.ageBand as TourBandId, from: num(b.startAge) ?? 0, to: num(b.endAge) ?? 120, min: num(b.minTravelersPerBooking) ?? 0, max: num(b.maxTravelersPerBooking) ?? num(br.maxTravelersPerBooking) ?? 9 }))
      .filter((b) => b.max > 0).sort((a, b) => TOUR_BANDS.indexOf(a.band) - TOUR_BANDS.indexOf(b.band));
    if (!bands.length) throw new SupplierRefusedError('This tour cannot be booked online right now.', 'tour');
    const tp = p.logistics?.travelerPickup, red = p.logistics?.redemption, it = p.itinerary ?? {};
    const d = minutesOf(it.duration);
    const images = [...list(p.images)].sort((a, b) => Number(!!b?.isCover) - Number(!!a?.isCover)).map((i) => {
      const v = list(i?.variants).filter((x) => /^https:\/\//.test(x?.url)).sort((a, b) => a.width - b.width);
      return (v.find((x) => x.width >= 700) ?? v[v.length - 1])?.url as string | undefined;
    });
    const items = (v: unknown) => uniq(list(v).map((x) => plainText(x?.otherDescription || [x?.typeDescription && x.typeDescription !== 'Other' ? x.typeDescription : x?.categoryDescription, x?.description].filter(Boolean).join(': '), 300))).slice(0, 40);
    const pick = pickupOf(p.logistics, true);
    return {
      code: p.productCode, title: plainText(p.title, 200), description: paragraphs(p.description, 5000), images: uniq(images).slice(0, 12), duration: d,
      included: items(p.inclusions), excluded: items(p.exclusions), info: uniq(list(p.additionalInfo).map((x) => plainText(x?.description, 400))).slice(0, 40),
      steps: stepsOf(it, places), start: points(p.logistics?.start), end: points(p.logistics?.end),
      notes: uniq([
        red?.specialInstructions && paragraphs(red.specialInstructions, 1500), tp?.additionalInfo && paragraphs(tp.additionalInfo, 1500),
        pick.offered && num(tp?.minutesBeforeDepartureTimeForPickup) ? `Pickup starts ${num(tp.minutesBeforeDepartureTimeForPickup)} minutes before the start time.` : undefined,
      ]),
      languages: languagesOf(p.languageGuides),
      cancellation: { text: paragraphs(p.cancellationPolicy?.description, 1000), weather: p.cancellationPolicy?.cancelIfBadWeather === true, travellers: p.cancellationPolicy?.cancelIfInsufficientTravelers === true },
      ticket: uniq([plainText(p.ticketInfo?.ticketTypeDescription, 200), plainText(p.ticketInfo?.ticketsPerBookingDescription, 200)]),
      confirmation: ['MANUAL', 'INSTANT_THEN_MANUAL'].includes(p.bookingConfirmationSettings?.confirmationType) ? p.bookingConfirmationSettings.confirmationType : 'INSTANT',
      ...(p.supplier?.name ? { operator: plainText(p.supplier.name, 120) } : {}),
      ...(num(p.reviews?.combinedAverageRating) ? { rating: num(p.reviews.combinedAverageRating) } : {}), reviews: num(p.reviews?.totalReviews),
      per_group: p.pricingInfo?.type === 'UNIT', bands,
      group: { min: num(br.minTravelersPerBooking) ?? 1, max: num(br.maxTravelersPerBooking) ?? 9 }, needs_adult: br.requiresAdultForBooking === true,
      options: options.map((o) => ({
        code: o.productOptionCode, title: plainText(o.title || o.productOptionCode, 200), ...(o.description ? { description: paragraphs(o.description, 1200) } : {}),
        languages: languagesOf(o.languageGuides), pickup: level(o),
      })),
      pickup: pick, questions: known,
    };
  }

  async checkTour(input: { code: string; date: string; pax: TourPax[]; currency: string }, ctx: AdapterContext): Promise<TourSlot[]> {
    if (!PRODUCT.test(input.code)) throw new SupplierRefusedError('Invalid tour code', 'tour');
    let j: any;
    try {
      j = await this.call(ctx, 'POST', '/availability/check', 'tour_check', { productCode: input.code, travelDate: input.date, currency: input.currency, paxMix: paxMix(input.pax) });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 400 || e.status === 404)) throw new SupplierRefusedError('This tour cannot be booked for this date and these travellers.', 'unavailable');
      throw e;
    }
    const currency = cur(j.currency);
    if (currency !== input.currency) throw new HttpError('Viator answered in another currency');
    return list(j.bookableItems).slice(0, 200).map((b): TourSlot => {
      const amount = minorOf(b?.totalPrice?.price?.recommendedRetailPrice, currency);
      const before = minorOf(b?.totalPrice?.priceBeforeDiscount?.recommendedRetailPrice, currency);
      const available = b?.available === true && !!amount;
      const extras = list(b?.extraChargesSummary?.mandatory?.items).map((x) => {
        const local = cur(x?.inDestination?.currency) && num(x?.inDestination?.totalAmount) != null;
        return { name: plainText(x?.name, 120), amount: num(local ? x.inDestination.totalAmount : x?.totalAmount) ?? 0, currency: local ? cur(x.inDestination.currency) : currency };
      }).filter((x) => x.amount > 0);
      return {
        option: OPTION.test(b?.productOptionCode ?? '') ? b.productOptionCode : '', available,
        ...(/^\d{2}:\d{2}$/.test(b?.startTime ?? '') ? { start_time: b.startTime } : {}),
        ...(num(b?.capacity?.remainingCapacity) != null ? { left: num(b.capacity.remainingCapacity) } : {}),
        ...(available ? { amount_minor: amount!, ...(before && before > amount! ? { before_minor: before } : {}), ...(extras.length ? { extras } : {}) } : { reason: ['NOT_OPERATING', 'SOLD_OUT', 'PAST_BOOKING_CUTOFF', 'TRAVELER_MISMATCH'].includes(b?.unavailableReason) ? b.unavailableReason : 'UNKNOWN' }),
      };
    });
  }

  async holdTour(input: TourHoldInput, ctx: AdapterContext): Promise<TourHold> {
    if (!PRODUCT.test(input.code) || (input.option && !OPTION.test(input.option))) throw new SupplierRefusedError('Invalid tour', 'tour');
    const res = await this.send(ctx, 'POST', '/bookings/cart/hold', 'tour_hold', {
      currency: input.currency, partnerCartRef: input.reference, paymentDataSubmissionMode: 'VIATOR_FORM', hostingUrl: input.origin,
      items: [{
        partnerBookingRef: input.reference, productCode: input.code, ...(input.option ? { productOptionCode: input.option } : {}), ...(input.start_time ? { startTime: input.start_time } : {}),
        travelDate: input.date, paxMix: paxMix(input.pax),
      }],
    });
    if (res.status === 400 || res.status === 404) throw new SupplierRefusedError('This tour cannot be booked for this date and these travellers.', 'unavailable');
    if (res.status < 200 || res.status > 299) throw new HttpError(this.problem(res), res.status, res);
    const j = this.json(res);
    const item = list(j?.items)[0];
    if (!item) throw new HttpError('Viator sent no hold');
    if (item.status !== 'BOOKABLE') throw refusal(item.rejectionReasonCode);
    const price = item.itemTotalPrice?.price ?? {};
    const amount = minorOf(price.recommendedRetailPrice, input.currency);
    const token = String(j.paymentSessionToken ?? '');
    const until = Date.parse(item.bookingHoldInfo?.pricing?.validUntil ?? '');
    if (!amount || cur(j.currency) !== input.currency || !CART.test(j.cartRef ?? '') || !BOOKING.test(item.bookingRef ?? '')) throw new HttpError('Viator sent a hold that could not be read');
    if (!/^[A-Za-z0-9_.=-]{20,8000}$/.test(token)) throw new HttpError('Viator did not prepare a card payment. Check with Viator that your account may use its payment form.');
    return {
      cart_ref: j.cartRef, booking_ref: item.bookingRef, session_token: token, amount_minor: amount, currency: input.currency,
      commission_minor: minorOf(price.commission, input.currency), valid_until: Number.isFinite(until) ? until : Date.now() + 5 * 60_000,
    };
  }

  // ---------------- booking ----------------

  async getOffer(): Promise<SupplierOffer> {
    throw new SupplierRefusedError('Choose a date and the travellers on the tour\'s page first.', 'choose_date');
  }

  async createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder> {
    const { paid, tour } = input;
    if (!paid?.token || !VIATOR_PAYMENT_TOKEN.test(paid.token)) throw new SupplierRefusedError('The customer has not paid for this booking', 'not_paid');
    if (!tour || !CART.test(paid.prebook_id) || !BOOKING.test(paid.transaction_id)) throw new SupplierRefusedError('The tour was not held', 'hold');
    const id = paid.transaction_id;
    /** No clear answer: the booking may exist, so it is asked about later and never sent twice. */
    const unclear = (): SupplierOrder => ({ order_id: id, booking_reference: id, tickets: [], amount_minor: input.amount_minor, currency: input.currency, cancelled: false, test_mode: this.sandbox, pending: true, next_check_at: Date.now() + VIATOR_POLL_MS });
    let res: SafeResponse;
    try {
      res = await this.send(ctx, 'POST', '/bookings/cart/book', 'tour_book', {
        cartRef: paid.prebook_id, bookerInfo: { firstName: sendable(tour.booker.given_name), lastName: sendable(tour.booker.family_name) },
        communication: { email: input.contact.email, phone: input.contact.phone }, paymentToken: paid.token,
        items: [{
          bookingRef: id,
          ...(tour.language ? { languageGuide: { type: tour.language.type, language: tour.language.language, ...(tour.language.legacy ? { legacyGuide: tour.language.legacy } : {}) } } : {}),
          bookingQuestionAnswers: tour.answers.map((a) => ({ ...a, answer: sendable(a.answer) })),
        }],
        additionalBookingDetails: { fraudPreventionDetails: { voucherDeliveryType: 'EMAIL_TO_CUSTOMER' } },
      });
    } catch (e) {
      if (e instanceof HttpError && e.message.startsWith('Viator key')) throw new SupplierRefusedError('This tour cannot be booked right now.', 'supplier_off');
      return unclear();
    }
    if (res.status >= 400 && res.status < 500) throw new SupplierRefusedError(res.status === 429 ? 'The booking system is busy. Please try again in a minute.' : `The tour operator's system did not accept this booking (${unnamed(plainText(this.json(res)?.message || `HTTP ${res.status}`, 160))}).`, res.status === 429 ? 'busy' : 'refused');
    const j = this.json(res);
    const item = list(j?.items).find((x) => x?.bookingRef === id);
    if (res.status < 200 || res.status > 299 || !item) return unclear();
    if (item.status === 'REJECTED') throw refusal(item.rejectionReasonCode);
    if (item.status === 'FAILED') throw new SupplierRefusedError('The tour booking did not go through.', 'failed');
    return this.toOrder({ ...item, currency: j.currency, totalPrice: item.itemTotalPrice }, { minor: input.amount_minor, currency: input.currency });
  }

  private toOrder(b: any, fallback?: { minor: number; currency: string }): SupplierOrder {
    const id = String(b?.bookingRef ?? '');
    if (!BOOKING.test(id)) throw new HttpError('Viator sent a booking reference that could not be read');
    const currency = cur(b.currency) || fallback?.currency || '';
    const status = String(b.status);
    const gone = ['CANCELED', 'CANCELLED', 'REJECTED', 'FAILED'].includes(status);
    const ok = status === 'CONFIRMED';
    const commission = minorOf(b.totalPrice?.price?.commission, currency);
    const voucher = ok ? voucherOf(b.voucherInfo) : undefined;
    const poll = Date.parse(b.nextPollAt ?? '');
    return {
      order_id: id, booking_reference: id, tickets: [], amount_minor: minorOf(b.totalPrice?.price?.recommendedRetailPrice, currency) ?? fallback?.minor ?? 0, currency, cancelled: gone, test_mode: this.sandbox,
      ...(commission != null ? { commission_minor: commission } : {}), ...(voucher ? { voucher } : {}),
      ...(!gone && !ok ? { pending: true, next_check_at: Math.max(Number.isFinite(poll) ? poll : 0, Date.now() + VIATOR_POLL_MS), ...(status === 'ON_HOLD' ? { missing: true } : {}) } : {}),
    };
  }

  /** null: Viator has no booking with this reference (a hold alone is not a booking). */
  private async status(by: { bookingRef: string } | { partnerBookingRef: string }, ctx: AdapterContext): Promise<any | null> {
    const res = await this.send(ctx, 'POST', '/bookings/status', 'tour_status', by);
    if (res.status === 404) return null;
    if (res.status < 200 || res.status > 299) throw new HttpError(this.problem(res), res.status, res);
    return this.json(res);
  }

  async getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder> {
    if (!BOOKING.test(orderId)) throw new SupplierRefusedError('Invalid booking reference: Viator\'s start with BR-');
    const b = await this.status({ bookingRef: orderId }, ctx);
    if (!b) return { order_id: orderId, booking_reference: orderId, tickets: [], amount_minor: 0, currency: '', cancelled: false, test_mode: this.sandbox, pending: true, missing: true, next_check_at: Date.now() + VIATOR_POLL_MS };
    if (b.bookingRef !== orderId) throw new HttpError('Viator answered about another booking');
    return this.toOrder(b);
  }

  async findOrder(reference: string, ctx: AdapterContext): Promise<SupplierOrder | null> {
    const b = await this.status({ partnerBookingRef: reference }, ctx);
    if (!b || b.status === 'ON_HOLD') return null;
    if (b.partnerBookingRef && b.partnerBookingRef !== reference) throw new HttpError('Viator answered about another booking');
    return this.toOrder(b);
  }

  // ---------------- cancelling ----------------

  private cancelReasons(ctx: AdapterContext): Promise<CancelReason[]> {
    return this.cached(ctx, 'cancel-reasons', 7 * DAY, async () => {
      const j = await this.call(ctx, 'GET', '/bookings/cancel-reasons', 'cancel_reasons');
      const out = list(j.reasons).filter((r) => /^[A-Za-z0-9_.-]{3,120}$/.test(r?.cancellationReasonCode)).map((r) => ({ code: r.cancellationReasonCode, text: plainText(r.cancellationReasonText, 120) }));
      if (!out.length) throw new HttpError('Viator sent no cancellation reasons');
      return out;
    });
  }

  async quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    if (!BOOKING.test(orderId)) throw new SupplierRefusedError('Invalid booking reference');
    const j = await this.call(ctx, 'GET', `/bookings/${encodeURIComponent(orderId)}/cancel-quote`, 'tour_cancel_quote');
    if (j.status === 'CANCELLED') throw new SupplierRefusedError('This booking is already cancelled', 'already_cancelled');
    if (j.status !== 'CANCELLABLE') throw new SupplierRefusedError('Viator no longer cancels this booking itself (the travel date may have passed). Contact Viator partner support.', 'not_cancellable');
    const currency = cur(j.refundDetails?.currencyCode);
    const refund = minorOf(j.refundDetails?.refundAmount, currency);
    if (refund == null) throw new HttpError('Viator sent no refund amount for this booking');
    return { quote_id: `${orderId}.${refund}`, order_id: orderId, refund_minor: refund, currency, refund_to: 'customer' };
  }

  async confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const m = /^(BR-[A-Za-z0-9_-]{1,60})\.(\d{1,12})$/.exec(quoteId);
    if (!m || m[1] !== orderId) throw new SupplierRefusedError('This cancellation quote belongs to another booking', 'quote');
    const q = await this.quoteCancel(orderId, ctx);
    if (q.refund_minor !== Number(m[2])) throw new SupplierRefusedError('The refund changed since you saw it. Check the new amount and confirm again.', 'quote_changed');
    const reasons = await this.cancelReasons(ctx);
    const reasonCode = (reasons.find((r) => r.code === 'Customer_Service.I_canceled_my_entire_trip') ?? reasons[0]).code;
    let res: SafeResponse;
    try { res = await this.send(ctx, 'POST', `/bookings/${encodeURIComponent(orderId)}/cancel`, 'tour_cancel', { reasonCode }); }
    catch (e) { throw new UnknownOutcomeError(`The cancellation did not get an answer: ${(e as Error).message}`); }
    if (res.status >= 500) throw new UnknownOutcomeError(`${this.problem(res)}. Refresh the booking to see whether it was cancelled.`);
    if (res.status < 200 || res.status > 299) throw new SupplierRefusedError(this.problem(res), 'refused');
    const j = this.json(res);
    if (j?.status !== 'ACCEPTED') throw new SupplierRefusedError(`Viator did not cancel this booking${j?.reason ? ` (${plainText(String(j.reason).replace(/_/g, ' ').toLowerCase(), 80)})` : ''}`, 'declined');
    return q;
  }
}

const paxMix = (pax: TourPax[]) => pax.filter((p) => p.count > 0).map((p) => ({ ageBand: p.band, numberOfTravelers: p.count }));

/** Tickets are only linked when they are really Viator's, and only shown on a page when Viator says that is safe. */
function voucherOf(v: any): SupplierVoucher | undefined {
  let u: URL;
  try { u = new URL(String(v?.url ?? '')); } catch { return undefined; }
  if (u.protocol !== 'https:' || !(u.hostname === 'viator.com' || u.hostname.endsWith('.viator.com')) || u.username || u.password) return undefined;
  return { url: u.toString().slice(0, 1000), format: v.format === 'PDF' ? 'PDF' : 'HTML', restricted: v.isVoucherRestrictionRequired !== false };
}

/** A place as Viator describes it. Places from Google come without a name, but can still be opened on the map. */
function placeOf(l: any): Place {
  const name = plainText(l.name, 160);
  const address = uniq([l.address?.street, l.address?.administrativeArea].map((s) => plainText(s, 120).replace(/^[\s,]+|[\s,]+$/g, ''))).join(', ');
  const id = l.provider === 'GOOGLE' && /^[A-Za-z0-9_-]{10,300}$/.test(l.providerReference ?? '') ? l.providerReference : null;
  const lat = num(l.center?.latitude), lng = num(l.center?.longitude);
  const map = id ? `https://www.google.com/maps/search/?api=1&query=Meeting%20point&query_place_id=${id}` : lat != null && lng != null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : undefined;
  return { ...(name ? { name } : {}), ...(address && address !== name ? { address } : {}), ...(map ? { map } : {}) };
}

/** The programme, whichever of Viator's five shapes it comes in. */
function stepsOf(it: any, places: Record<string, Place>): TourStep[] {
  const nameOf = (ref: unknown) => places[String(ref)]?.name;
  const stop = (s: any, day?: number): TourStep => ({
    ...(day ? { day } : {}), ...(nameOf(s?.pointOfInterestLocation?.location?.ref) ? { title: nameOf(s.pointOfInterestLocation.location.ref) } : {}), text: paragraphs(s?.description, 900),
    ...(minutesOf(s?.duration).minutes ? { minutes: minutesOf(s.duration).minutes } : {}), ...(s?.passByWithoutStopping ? { passing: true } : {}),
  });
  const out: TourStep[] = [];
  if (it.unstructuredDescription) out.push({ text: paragraphs(it.unstructuredDescription, 4000) });
  if (it.unstructuredItinerary) out.push({ text: paragraphs(it.unstructuredItinerary, 4000) });
  if (it.activityInfo?.description) out.push({ ...(nameOf(it.activityInfo.location?.ref) ? { title: nameOf(it.activityInfo.location.ref) } : {}), text: paragraphs(it.activityInfo.description, 2000) });
  for (const s of list(it.itineraryItems)) out.push(stop(s));
  for (const d of list(it.days)) {
    if (d?.title) out.push({ day: num(d.dayNumber), title: plainText(d.title, 200), text: '' });
    for (const s of list(d?.items)) out.push(stop(s, num(d?.dayNumber)));
    for (const s of [...list(d?.accommodations), ...list(d?.foodAndDrinks)]) if (s?.description) out.push({ day: num(d?.dayNumber), ...(s.typeDescription ? { title: plainText(s.typeDescription, 80) } : {}), text: paragraphs(s.description, 500) });
  }
  for (const r of list(it.routes)) {
    out.push({ title: plainText(r?.name, 200), text: paragraphs(r?.operatingSchedule, 900) });
    for (const s of list(r?.stops)) out.push({ ...(nameOf(s?.stopLocation?.ref) ? { title: nameOf(s.stopLocation.ref) } : {}), text: paragraphs(s?.description, 400) });
  }
  for (const m of list(it.foodMenus)) out.push({ title: uniq([plainText(m?.course, 80), plainText(m?.dishName, 120)]).join(': '), text: paragraphs(m?.dishDescription, 400) });
  return out.filter((s) => s.text || s.title).slice(0, 80);
}
