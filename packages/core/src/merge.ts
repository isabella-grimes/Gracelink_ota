/** Merge, de-duplicate, convert currency and sort offers from many providers. */
import type { NormalizedOffer } from './schema';

export type SortKey = 'cheapest' | 'fastest' | 'best';

export type Rates = Record<string, number>; // units of currency per 1 USD

export function convert(amount: number, from: string, to: string, rates: Rates): number | undefined {
  if (from === to) return amount;
  const f = rates[from];
  const t = rates[to];
  if (!f || !t) return undefined;
  return (amount / f) * t;
}

function minuteKey(iso?: string): string {
  return iso ? iso.slice(0, 16) : '';
}

/** Identity used to detect the same itinerary / property sold by different providers. */
export function dedupeKey(o: NormalizedOffer): string {
  // GraceLink's own fares stay visible even when a partner sells the same flight
  if (o.own_booking?.kind === 'own_fare') return 'OWN|' + o.id;
  switch (o.category) {
    case 'flights': {
      // trips that begin on the same plane can go on in different ways: with a connection, the arrival tells them apart
      const connection = (stops?: number, arrive?: string) => (stops ? `${stops}>${minuteKey(arrive)}` : '');
      return ['F', o.airline, (o.flight_number || '').replace(/\s/g, ''), minuteKey(o.depart_at), o.origin, o.destination, connection(o.stops, o.arrive_at),
        o.stop_airports, o.operated_by, o.return_airline, o.return_flight_number,
        minuteKey(o.return_depart_at), connection(o.return_stops, o.return_arrive_at), o.return_stop_airports, o.return_operated_by,
        o.cabin, o.baggage, o.direct?.refundable ?? o.own_booking?.refundable, o.direct?.changeable, o.direct?.test_mode ?? false].join('|').toUpperCase();
    }
    case 'hotels': {
      const name = (o.hotel_name || o.title || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
      const geo = o.lat != null && o.lng != null ? `${o.lat.toFixed(3)},${o.lng.toFixed(3)}` : (o.city || '').toLowerCase();
      return ['H', name, geo, o.check_in, o.check_out, o.rooms, o.guests, o.room_name, o.board,
        o.direct?.refundable ?? o.own_booking?.refundable, o.direct?.free_cancel_until ?? o.own_booking?.free_cancel_until, o.direct?.test_mode ?? false].join('|');
    }
    default:
      return [o.category, (o.title || '').toLowerCase().trim(), (o.location || '').toLowerCase(), o.provider_offer_id && !o.title ? o.provider_offer_id : ''].join('|');
  }
}

export interface MergeOptions {
  displayCurrency: string;
  rates: Rates;
  /** provider priority (higher wins ties) */
  priority: Record<string, number>;
  ordering?: 'price' | 'priority';
}

export function mergeOffers(lists: NormalizedOffer[][], opts: MergeOptions): NormalizedOffer[] {
  const byKey = new Map<string, NormalizedOffer>();
  for (const list of lists) {
    for (const o of list) {
      const dp = convert(o.price, o.currency, opts.displayCurrency, opts.rates);
      if (dp === undefined) continue; // unknown currency: cannot compare, drop
      const offer: NormalizedOffer = { ...o, display_price: Math.round(dp * 100) / 100, display_currency: opts.displayCurrency };
      const key = dedupeKey(offer);
      // un-dedupable flights (no flight number + no time) stay separate
      const weak = offer.category === 'flights' && !offer.flight_number && !offer.depart_at;
      const k = weak ? key + '|' + offer.id : key;
      const existing = byKey.get(k);
      if (!existing) { byKey.set(k, offer); continue; }
      // the same tour here and on a partner's site: booking it here comes first, whatever the starting price
      const better = offer.category === 'tours' && !offer.direct !== !existing.direct ? !!offer.direct : offer.display_price! < existing.display_price! ||
        (offer.display_price === existing.display_price && (opts.priority[offer.provider_id] ?? 0) > (opts.priority[existing.provider_id] ?? 0));
      const [winner, loser] = better ? [offer, existing] : [existing, offer];
      const alts = [...(winner.alternatives || []), ...(loser.alternatives || []), { provider_id: loser.provider_id, provider_name: loser.provider_name, price: loser.display_price!, currency: opts.displayCurrency, offer_id: loser.id, ...(loser.direct ? { direct: true } : {}) }]
        .filter((a, i, arr) => a.provider_id !== winner.provider_id && arr.findIndex((b) => b.provider_id === a.provider_id) === i)
        .sort((a, b) => a.price - b.price);
      byKey.set(k, { ...winner, alternatives: alts });
    }
  }
  const merged = [...byKey.values()];
  return opts.ordering === 'priority'
    ? merged.sort((a, b) => (opts.priority[b.provider_id] ?? 0) - (opts.priority[a.provider_id] ?? 0) || a.display_price! - b.display_price!)
    : sortOffers(merged, 'cheapest');
}

const totalDuration = (o: NormalizedOffer) => (o.duration ?? Infinity) + (o.return_duration ?? 0);

export function sortOffers(offers: NormalizedOffer[], key: SortKey): NormalizedOffer[] {
  const arr = [...offers];
  if (key === 'cheapest') return arr.sort((a, b) => (a.display_price ?? a.price) - (b.display_price ?? b.price));
  if (key === 'fastest') return arr.sort((a, b) => totalDuration(a) - totalDuration(b) || (a.display_price ?? 0) - (b.display_price ?? 0));
  // best: weighted score of normalized price, duration, stops (flights) or rating (hotels)
  const prices = arr.map((o) => o.display_price ?? o.price);
  const pMin = Math.min(...prices), pMax = Math.max(...prices);
  const durs = arr.map(totalDuration).filter(isFinite);
  const dMin = Math.min(...durs), dMax = Math.max(...durs);
  const norm = (v: number, lo: number, hi: number) => (hi > lo ? (v - lo) / (hi - lo) : 0);
  const score = (o: NormalizedOffer) => {
    const p = norm(o.display_price ?? o.price, pMin, pMax);
    if (o.category === 'flights') {
      const d = isFinite(totalDuration(o)) ? norm(totalDuration(o), dMin, dMax) : 0.5;
      const s = Math.min((o.stops ?? 1) + (o.return_stops ?? 0), 4) / 4;
      return 0.55 * p + 0.3 * d + 0.15 * s;
    }
    const r = o.rating != null ? 1 - o.rating / 10 : 0.5;
    const st = o.stars != null ? 1 - o.stars / 5 : 0.5;
    return 0.6 * p + 0.3 * r + 0.1 * st;
  };
  return arr.map((o) => [o, score(o)] as const).sort((a, b) => a[1] - b[1]).map(([o]) => o);
}

/** Default rates per 1 USD. SAR is pegged at 3.75; the others are PLACEHOLDERS — set real rates in Admin → Settings. */
export const DEFAULT_RATES: Rates = { USD: 1, SAR: 3.75, AED: 3.6725, GBP: 0.79, EUR: 0.92 };
