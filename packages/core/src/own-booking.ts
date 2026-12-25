/**
 * GraceLink's own bookings, issued by the GraceLink team instead of a partner.
 *  - Own fares: fares the team enters in the admin panel. They appear in flight results as
 *    "GraceLink Travel" offers, served through the same ProviderAdapter interface as partners.
 *  - Rules: airlines and routes the team can ticket. Matching partner results keep their
 *    "Book on [partner]" button and get a second "book with our team on WhatsApp" option.
 *  - Supplier offers (LiteAPI, Duffel) while they cannot be paid on the site: see priceDirectOffers.
 * In every case the traveller sends their choice to GraceLink's WhatsApp with a reference code;
 * nothing is booked automatically.
 */
import * as z from 'zod';
import type { NormalizedOffer, SearchQuery } from './schema';
import type { AdapterContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from './adapter';
import { offerId } from './adapter';
import { FALLBACK_PLACES } from './places';
import { fromMinor } from './booking/money';

const iata = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter IATA code');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const optTime = z.union([time, z.literal('')]).default('');
const localized = z.object({ en: z.string().max(500).default(''), ar: z.string().max(500).default('') });
const price = z.number().positive().nullable().default(null);

export const OwnFareSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  active: z.boolean().default(true),
  airline: z.string().regex(/^[A-Z0-9]{2}$/, 'Airline: 2-character IATA code'),
  airline_name: z.string().max(80).default(''),
  flight_number: z.string().max(12).default(''),
  origin: iata,
  destination: iata,
  trip: z.enum(['oneway', 'round']).default('round'),
  /** departures on dates in this window (inclusive) */
  from: date,
  to: date,
  depart_time: time,
  arrive_time: optTime,
  duration: z.number().int().min(0).max(4000).nullable().default(null),
  stops: z.number().int().min(0).max(3).default(0),
  return_flight_number: z.string().max(12).default(''),
  return_depart_time: optTime,
  return_arrive_time: optTime,
  return_duration: z.number().int().min(0).max(4000).nullable().default(null),
  return_stops: z.number().int().min(0).max(3).default(0),
  cabin: z.enum(['economy', 'premium', 'business', 'first']).default('economy'),
  /** per traveller, in `currency`; round-trip fares are the round-trip price */
  price_adult: z.number().positive(),
  price_child: price, // empty = adult price
  price_infant: price, // empty = free / on request
  currency: z.string().regex(/^[A-Z]{3}$/).default('SAR'),
  baggage: z.string().max(120).default(''),
  note: localized.default({ en: '', ar: '' }),
}).refine((f) => f.from <= f.to, { message: 'The "to" date must be on or after the "from" date', path: ['to'] });
export type OwnFare = z.infer<typeof OwnFareSchema>;
export const OwnFaresSchema = z.array(OwnFareSchema).max(500);

export const OwnRuleSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  active: z.boolean().default(true),
  /** empty list = any */
  airlines: z.array(z.string().regex(/^[A-Z0-9]{2}$/)).max(50).default([]),
  origins: z.array(iata).max(50).default([]),
  destinations: z.array(iata).max(50).default([]),
  note: z.string().max(200).default(''),
});
export type OwnRule = z.infer<typeof OwnRuleSchema>;

export const OwnBookingSchema = z.object({
  enabled: z.boolean().default(false),
  /** WhatsApp number that receives requests; empty = the contact WhatsApp number */
  whatsapp: z.union([z.string().regex(/^\+?[0-9 ()-]{6,24}$/), z.literal('')]).default(''),
  rules: z.array(OwnRuleSchema).max(50).default([]),
});
export type OwnBooking = z.infer<typeof OwnBookingSchema>;

export const OWN_PROVIDER_ID = 'gracelink';
export const OWN_PROVIDER_NAME = 'GraceLink Travel';

// ---- place matching: a city code (LON) matches its airports (LHR, LGW, …) ----
const CITY_OF: Record<string, string> = (() => {
  const cityByName = new Map(FALLBACK_PLACES.filter((p) => p.type === 'city').map((p) => [p.city.en, p.code]));
  const out: Record<string, string> = {};
  for (const p of FALLBACK_PLACES) out[p.code] = p.type === 'city' ? p.code : cityByName.get(p.city.en) ?? p.code;
  return out;
})();
const cityOf = (code?: string) => (code ? CITY_OF[code.toUpperCase()] ?? code.toUpperCase() : '');

/**
 * true if any of `codes` is the same place as `wanted`: the same code, or a city code and one
 * of its airports (LON and LHR). Two different airports of one city (LHR, LGW) do not match.
 */
export function samePlace(wanted: string, ...codes: (string | undefined)[]): boolean {
  const w = wanted.toUpperCase();
  return codes.some((c) => {
    if (!c) return false;
    const x = c.toUpperCase();
    return x === w || cityOf(x) === w || cityOf(w) === x;
  });
}

function addMinutes(isoLocal: string, mins: number): string {
  const d = new Date(Date.parse(isoLocal + 'Z') + mins * 60000);
  return d.toISOString().slice(0, 16);
}

/** "119" or "SV 119" → "SV119" (only a leading copy of the airline code is dropped) */
function flightNo(airline: string, n: string): string {
  const x = n.trim().toUpperCase().replace(/\s+/g, '');
  return x.startsWith(airline) && x.length > airline.length ? x : airline + x;
}

function at(dateStr: string, hhmm: string) { return `${dateStr}T${hhmm}`; }

/** arrival on the same day, or the next day when the clock time is earlier than departure */
function arrival(dateStr: string, dep: string, arr: string, duration: number | null): string | undefined {
  if (arr) return arr < dep ? at(addMinutes(at(dateStr, '00:00'), 1440).slice(0, 10), arr) : at(dateStr, arr);
  return duration ? addMinutes(at(dateStr, dep), duration) : undefined;
}

function minutesBetween(a?: string, b?: string): number | undefined {
  if (!a || !b) return undefined;
  const m = (Date.parse(b + 'Z') - Date.parse(a + 'Z')) / 60000;
  return m > 0 ? m : undefined;
}

/** Fares that serve this query, as normalized offers (prices for all travellers). */
export function ownFareOffers(fares: OwnFare[], q: SearchQuery): NormalizedOffer[] {
  if (q.category !== 'flights' || !q.origin || !q.destination || !q.departDate) return [];
  const round = q.tripType === 'round' && !!q.returnDate;
  const out: NormalizedOffer[] = [];
  for (const f of fares) {
    if (!f.active) continue;
    if ((f.trip === 'round') !== round) continue;
    if (q.departDate < f.from || q.departDate > f.to) continue;
    if (!samePlace(q.origin, f.origin) || !samePlace(q.destination, f.destination)) continue;
    if (q.cabin && q.cabin !== f.cabin) continue;
    const total = f.price_adult * q.adults + (f.price_child ?? f.price_adult) * q.children + (f.price_infant ?? 0) * q.infants;
    const depart_at = at(q.departDate, f.depart_time);
    const arrive_at = arrival(q.departDate, f.depart_time, f.arrive_time, f.duration);
    const o: NormalizedOffer = {
      id: offerId(OWN_PROVIDER_ID, [f.id, q.departDate, q.returnDate, q.adults, q.children, q.infants]),
      category: 'flights',
      provider_id: OWN_PROVIDER_ID,
      provider_name: OWN_PROVIDER_NAME,
      price: Math.round(total * 100) / 100,
      currency: f.currency,
      title: f.airline_name || f.airline,
      provider_offer_id: f.id,
      airline: f.airline,
      airline_name: f.airline_name || undefined,
      flight_number: f.flight_number ? flightNo(f.airline, f.flight_number) : undefined,
      return_flight_number: round && f.return_flight_number ? flightNo(f.airline, f.return_flight_number) : undefined,
      origin: f.origin,
      destination: f.destination,
      depart_at,
      arrive_at,
      duration: f.duration ?? minutesBetween(depart_at, arrive_at),
      stops: f.stops,
      cabin: f.cabin,
      baggage: f.baggage || undefined,
      own_booking: { kind: 'own_fare', note: (q.locale === 'ar' ? f.note.ar : f.note.en) || f.note.en || undefined },
    };
    if (round && f.return_depart_time) {
      o.return_depart_at = at(q.returnDate!, f.return_depart_time);
      o.return_arrive_at = arrival(q.returnDate!, f.return_depart_time, f.return_arrive_time, f.return_duration);
      o.return_duration = f.return_duration ?? minutesBetween(o.return_depart_at, o.return_arrive_at);
      o.return_stops = f.return_stops;
    }
    out.push(o);
  }
  return out;
}

/** Own fares behind the same interface as partner adapters. */
export class OwnFaresAdapter implements ProviderAdapter {
  readonly id = OWN_PROVIDER_ID;
  readonly name = OWN_PROVIDER_NAME;
  readonly category = 'flights' as const;
  readonly priority = 100;
  readonly timeoutMs = 1000;
  readonly cacheSeconds = 0;
  readonly rateLimit = { requests: 1_000_000, perSeconds: 60 };
  constructor(private fares: OwnFare[]) {}
  supports(q: SearchQuery) { return q.category === 'flights'; }
  async search(): Promise<RawResult<OwnFare[]>> { return { payloads: [this.fares] }; }
  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    return { offers: ownFareOffers((raw.payloads[0] as OwnFare[]) || [], q), warnings: [] };
  }
  async buildDeepLink(): Promise<string> { throw new Error('GraceLink fares are booked through WhatsApp, not a partner link'); }
  async healthCheck(_ctx?: AdapterContext): Promise<HealthResult> { return { ok: true, ms: 0, message: `${this.fares.filter((f) => f.active).length} active fares` }; }
  allowedRedirectHosts() { return ['wa.me']; }
}

/** The first active rule matching a partner flight offer, if any. */
export function matchRule(o: NormalizedOffer, q: SearchQuery, rules: OwnRule[]): OwnRule | null {
  if (o.category !== 'flights' || o.own_booking) return null;
  for (const r of rules) {
    if (!r.active) continue;
    if (r.airlines.length && !(o.airline && r.airlines.includes(o.airline.toUpperCase()))) continue;
    if (r.origins.length && !r.origins.some((c) => samePlace(c, o.origin, q.origin))) continue;
    if (r.destinations.length && !r.destinations.some((c) => samePlace(c, o.destination, q.destination))) continue;
    return r;
  }
  return null;
}

/** Flag partner offers that GraceLink's team can also issue. Returns new offer objects. */
export function applyOwnRules(offers: NormalizedOffer[], q: SearchQuery, cfg: OwnBooking): NormalizedOffer[] {
  if (!cfg.enabled || !cfg.rules.length) return offers;
  return offers.map((o) => {
    const r = matchRule(o, q, cfg.rules);
    return r ? { ...o, own_booking: { kind: 'rule' as const, note: r.note || undefined } } : o;
  });
}

// ---- WhatsApp hand-off ----

export function whatsappUrl(number: string, text: string): string {
  const digits = number.replace(/[^\d]/g, '');
  if (digits.length < 6) throw new Error('No valid WhatsApp number is configured');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

const L = {
  en: { hello: 'Hello GraceLink Travel, I would like to book this flight:', helloHotel: 'Hello GraceLink Travel, I would like to book this hotel:', checkIn: 'Check-in', checkOut: 'Check-out', room: 'Room', rooms: 'room(s)', payAtHotel: 'Also paid at the hotel', depart: 'Depart', ret: 'Return', direct: 'direct', stops: (n: number) => `${n} stop${n > 1 ? 's' : ''}`, cabin: 'Cabin', travellers: 'Travellers', adults: 'adult(s)', children: 'child(ren)', infants: 'infant(s)', price: 'Price seen', total: 'total', via: 'Seen on', ref: 'Reference', baggage: 'Baggage', cabins: { economy: 'Economy', premium: 'Premium economy', business: 'Business', first: 'First' } as Record<string, string> },
  ar: { hello: 'مرحباً جريس لينك للسفر، أرغب في حجز هذه الرحلة:', helloHotel: 'مرحباً جريس لينك للسفر، أرغب في حجز هذا الفندق:', checkIn: 'تسجيل الوصول', checkOut: 'تسجيل المغادرة', room: 'الغرفة', rooms: 'غرفة', payAtHotel: 'يُدفع أيضاً في الفندق', depart: 'المغادرة', ret: 'العودة', direct: 'مباشرة', stops: (n: number) => `${n} توقف`, cabin: 'الدرجة', travellers: 'المسافرون', adults: 'بالغ', children: 'طفل', infants: 'رضيع', price: 'السعر المعروض', total: 'الإجمالي', via: 'المصدر', ref: 'رقم المرجع', baggage: 'الأمتعة', cabins: { economy: 'السياحية', premium: 'السياحية المميزة', business: 'رجال الأعمال', first: 'الأولى' } as Record<string, string> },
};

function fmtWhen(isoLocal: string | undefined, locale: 'en' | 'ar'): string {
  if (!isoLocal) return '';
  const d = new Date(Date.parse((isoLocal.length === 10 ? isoLocal + 'T00:00' : isoLocal.slice(0, 16)) + 'Z'));
  if (isNaN(d.getTime())) return isoLocal;
  const day = d.toLocaleDateString(locale === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return isoLocal.length > 10 ? `${day} ${isoLocal.slice(11, 16)}` : day;
}

/** Short reference the traveller quotes and the team looks up in the admin panel. */
export const leadReference = (subId: string) => subId.toUpperCase();

const flightNumbers = (o: NormalizedOffer) => [o.flight_number, o.return_flight_number].filter(Boolean).join(' / ') || undefined;

/** The pre-filled WhatsApp message. The traveller reviews it and presses send. */
export function whatsappMessage(o: NormalizedOffer, q: SearchQuery, reference: string): string {
  const loc = q.locale === 'ar' ? 'ar' : 'en';
  const t = L[loc];
  const priceLine = `${t.price}: ${o.display_currency ?? o.currency} ${Math.round(o.display_price ?? o.price).toLocaleString('en-US')} (${t.total})`;
  if (o.category === 'hotels') {
    const guests = [q.adults ? `${q.adults} ${t.adults}` : '', q.children ? `${q.children} ${t.children}` : '', `${o.rooms || q.rooms || 1} ${t.rooms}`].filter(Boolean).join(', ');
    return [
      t.helloHotel,
      `🏨 ${[o.hotel_name || o.title, o.city || q.destination || q.location].filter(Boolean).join(' · ')}`,
      `${t.checkIn}: ${fmtWhen(o.check_in || q.departDate, loc)}`,
      `${t.checkOut}: ${fmtWhen(o.check_out || q.returnDate, loc)}`,
      o.room_name || o.board ? `${t.room}: ${[o.room_name, o.board].filter(Boolean).join(' · ')}` : '',
      `${t.travellers}: ${guests}`,
      priceLine,
      o.pay_at_hotel?.length ? `${t.payAtHotel}: ${o.pay_at_hotel.slice(0, 4).map((x) => `${x.currency} ${x.amount} (${x.description})`).join(', ')}` : '',
      `${t.ref}: ${reference}`,
    ].filter(Boolean).join('\n');
  }
  const route = `${o.origin || q.origin || ''} → ${o.destination || q.destination || ''}`;
  const flight = [o.airline_name || o.airline, flightNumbers(o)].filter(Boolean).join(' ');
  const pax = [q.adults ? `${q.adults} ${t.adults}` : '', q.children ? `${q.children} ${t.children}` : '', q.infants ? `${q.infants} ${t.infants}` : ''].filter(Boolean).join(', ');
  const stops = o.stops == null ? '' : o.stops === 0 ? t.direct : t.stops(o.stops);
  const lines = [
    t.hello,
    `✈ ${route}${flight ? ' · ' + flight : ''}`,
    `${t.depart}: ${fmtWhen(o.depart_at || q.departDate, loc)}`,
    o.return_depart_at || (q.tripType === 'round' && q.returnDate) ? `${t.ret}: ${fmtWhen(o.return_depart_at || q.returnDate, loc)}` : '',
    [stops, o.cabin || q.cabin ? `${t.cabin}: ${t.cabins[(o.cabin || q.cabin)!] ?? (o.cabin || q.cabin)}` : ''].filter(Boolean).join(' · '),
    o.baggage ? `${t.baggage}: ${o.baggage}` : '',
    `${t.travellers}: ${pax}`,
    priceLine,
    o.own_booking?.kind === 'rule' ? `${t.via}: ${o.provider_name}` : '',
    `${t.ref}: ${reference}`,
  ];
  return lines.filter(Boolean).join('\n');
}

/** Compact summary stored with the request so the team sees the trip in the admin panel (never sent to the traveller). */
export function leadDetails(o: NormalizedOffer, q: SearchQuery) {
  const s = o._supplier;
  return {
    category: o.category, kind: o.own_booking?.kind,
    // what the team pays the supplier; a price the supplier sells at itself has GraceLink's commission inside, so it is no cost
    ...(s && !s.hosted ? { cost: Number(fromMinor(s.supplier_amount_minor, s.supplier_currency)), cost_currency: s.supplier_currency } : {}),
    ...(o.category === 'hotels' ? { hotel_name: o.hotel_name || o.title, city: o.city || q.destination || q.location, room: [o.room_name, o.board].filter(Boolean).join(' · ') || undefined, rooms: o.rooms || q.rooms, check_in: o.check_in || q.departDate, check_out: o.check_out || q.returnDate, free_cancel_until: o.own_booking?.free_cancel_until } : {}),
    provider: o.provider_name, airline: o.airline, airline_name: o.airline_name, flight_number: flightNumbers(o),
    origin: o.origin || q.origin, destination: o.destination || q.destination, depart_at: o.depart_at || q.departDate, return_at: o.return_depart_at || q.returnDate,
    stops: o.stops, cabin: o.cabin || q.cabin, baggage: o.baggage, adults: q.adults, children: q.children, infants: q.infants,
    price: o.display_price ?? o.price, currency: o.display_currency ?? o.currency, fare_id: o.own_booking?.kind === 'own_fare' ? o.provider_offer_id : undefined,
  };
}
