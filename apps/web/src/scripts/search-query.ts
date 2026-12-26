/** The address of a results page as a search, for the results page itself and for the pages that lead to it. */
import { api, getCurrency, locale } from './common';

export function buildQuery(p: URLSearchParams) {
  const category = p.get('category') || 'flights';
  const q: Record<string, unknown> = { category, locale: locale(), currency: getCurrency() };
  if (category === 'flights') {
    const trip = p.get('trip') || 'round';
    q.tripType = trip;
    if (trip === 'multi') {
      q.legs = (p.get('legs') || '').split(',').filter(Boolean).map((l) => { const [o, d, dt] = l.split('-'); return { origin: o, destination: d, date: `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` }; });
    } else {
      q.origin = p.get('from'); q.destination = p.get('to'); q.departDate = p.get('depart');
      if (trip === 'round' && p.get('return')) q.returnDate = p.get('return');
    }
    q.adults = Number(p.get('adults') || 1); q.children = Number(p.get('children') || 0); q.infants = Number(p.get('infants') || 0);
    for (const k of ['childAges', 'infantAges']) if (p.get(k)) q[k] = p.get(k)!.split(',').map(Number);
    q.cabin = p.get('cabin') || 'economy';
  } else {
    q.location = p.get('location'); q.destination = p.get('dest') || p.get('location');
    q.departDate = p.get('checkin'); q.returnDate = p.get('checkout');
    const [a, r] = (p.get('guests') || '2:1').split(':');
    q.adults = Number(a) || 2; q.rooms = Number(r) || 1; q.children = 0; q.infants = 0;
  }
  if (category === 'hotels' && p.get('roomGuests')) {
    const rooms = p.get('roomGuests')!.split('|').map(room => {
      const [adults, ...children] = room.split(':').map(Number);
      return { adults, children };
    });
    q.roomGuests = rooms;
    q.children = rooms.reduce((sum, room) => sum + room.children.length, 0);
  }
  for (const k of Object.keys(q)) if (q[k] === null || q[k] === '') delete q[k];
  return q;
}

/**
 * Tells the server to start searching now, while the results page is still loading: that page's own request then joins
 * this search. When it does not get through, nothing is lost, as the results page starts the search itself.
 */
export function startSearch(p: URLSearchParams) {
  try {
    fetch(api('/search/start'), { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(buildQuery(p)) }).catch(() => { /* see above */ });
  } catch { /* see above */ }
}

/**
 * What another page has already found (takeoff.ts) goes along to the results page, which then opens with it. `result`
 * is missing if nothing had come yet, `done` says whether that was all.
 */
export interface Found<T> { result?: T; done: boolean }
const KEY = 'gl-found', FRESH = 120_000; // ms: older ones are not shown, as prices change

export function handOver(query: unknown, result: unknown, done: boolean): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ query, at: Date.now(), result, done })); } catch { /* full, or not allowed: the results page asks for everything itself */ }
}

/** Only for the same search, and only once: a page that is opened again asks again. */
export function takeOver<T>(query: unknown): Found<T> | undefined {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null') as (Found<T> & { query: unknown; at: number }) | null;
    sessionStorage.removeItem(KEY);
    if (kept && JSON.stringify(kept.query) === JSON.stringify(query) && Math.abs(Date.now() - kept.at) < FRESH) return { result: kept.result, done: kept.done && !!kept.result };
  } catch { /* see above */ }
}
