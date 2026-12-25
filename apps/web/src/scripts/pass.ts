/**
 * A flight result as a boarding pass: a strip in the airline's colours with its logo, the flights, and a stub to tear off
 * with the price and the buttons. Nothing is booked yet, so it shows no gate, seat or name, and the bars are only drawn.
 * The colours and the city names come with the search results (packages/core: airlines.ts, cities.ts).
 * The checkout and the booking page show the airline and the flights with the same parts.
 */
import type { NormalizedOffer, SearchResponse } from '@gracelink/core/schema';
import { dateLabel, duration, esc, t, timeOf } from './common';

type Details = Pick<SearchResponse, 'airlines' | 'cities'>;

/** the airliner of the search box's flights button (lib/tab-icons.ts) */
const PLANE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';

/** The airline's colours, for everything inside; without them pass.css uses GraceLink's. */
function colours(d: Details, code = '') {
  const look = d.airlines?.[code];
  return look ? ` style="--air:${esc(look.color)};--air-ink:${esc(look.ink)};--air2:${esc(look.accent)}"` : '';
}

function strip(d: Details, code = '', name = '', cabin = '') {
  const look = d.airlines?.[code];
  const logo = look?.logo ? `<img src="https://pics.avs.io/240/80/${encodeURIComponent(code)}.webp" width="240" height="80" alt="" loading="lazy" decoding="async"${look.shift ? ` style="translate:0 ${Number(look.shift)}%"` : ''} onerror="this.parentNode.classList.add('no-logo');this.remove()">` : '';
  return `<div class="pass-strip${logo ? '' : ' no-logo'}">${logo}<strong>${esc(name || look?.name || code)}</strong>${cabin ? `<span>${esc(cabin)}</span>` : ''}</div>`;
}

/** The strip by itself, outside a pass. */
export const airlineHtml = (airlines: Details['airlines'], code?: string, name?: string) => (code || name ? `<div class="pass-air"${colours({ airlines }, code)}>${strip({ airlines }, code, name)}</div>` : '');

export interface Flight { from?: string; to?: string; dep?: string; arr?: string; mins?: number; stops?: number; via?: string; no?: string; by?: string }

/** The way out and, on a round trip, the way back. */
export const flightsOf = (o: NormalizedOffer): [Flight, Flight?] => [
  { from: o.origin, to: o.destination, dep: o.depart_at, arr: o.arrive_at, mins: o.duration, stops: o.stops, via: o.stop_airports, no: o.flight_number, by: o.operated_by },
  o.return_depart_at ? { from: o.destination, to: o.origin, dep: o.return_depart_at, arr: o.return_arrive_at, mins: o.return_duration, stops: o.return_stops, via: o.return_stop_airports, no: o.return_flight_number, by: o.return_operated_by } : undefined,
];
/** Whether another airline flies the way back. */
export const otherBack = (o: NormalizedOffer) => !!o.return_airline && o.return_airline !== o.airline;

/** "BA 133" */
export const numberHtml = (no = '') => (no ? `<bdi>${esc(no.replace(/^([A-Z\d]{2})\s*(\d)/, '$1 $2'))}</bdi>` : '');
export const stopsText = (n?: number) => (n == null ? '' : n === 0 ? t('results.direct') : n === 1 ? t('results.oneStop') : n === 2 ? t('results.twoStops') : t('results.nStops', { n }));
export const byHtml = (by?: string) => (by ? `<p class="by">${esc(t('results.operatedBy'))} <bdi>${esc(by)}</bdi></p>` : '');

function flight(d: Details, f: Flight) {
  const airport = (cls: string, label: string, code = '') => `<div class="${cls}"><small>${esc(label)}</small> <b>${esc(code)}</b> <span>${esc(d.cities?.[code] ?? '')}</span></div>`;
  const field = (cls: string, label: string, value: string, below = '') => (value || below ? `<div class="${cls}">${value ? `<small>${esc(label)}</small> <b>${value}</b>` : ''}${below ? ` <span>${below}</span>` : ''}</div>` : '');
  const stops = stopsText(f.stops);
  const via = (f.via ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  // narrow passes have room for the city of the stop, below the airliner; wide ones show its code below the duration (pass.css)
  const cities = via.length ? t('results.stopsIn', { stops, where: via.map((c) => d.cities?.[c] ?? c).join(', ') }) : stops;
  const day = (iso?: string) => /^\d{4}-\d\d-\d\d/.exec(iso ?? '')?.[0], timed = timeOf(f.dep) || timeOf(f.arr);
  return `<div class="pass-flight">
    ${field('no', t('results.flight'), numberHtml(f.no))}
    <div class="route">
      ${airport('from', t('form.from'), f.from)}
      <div class="way">${PLANE}</div><div class="stops">${esc(cities)}</div>
      ${airport('to', t('form.to'), f.to)}
    </div>
    ${field('dep', t('results.departs'), timed && esc(timeOf(f.dep) || '—'))}
    ${field('date', t('results.date'), day(f.dep) ? esc(dateLabel(f.dep!)) : '')}
    ${field('arr', t('results.arrives'), timed && esc(timeOf(f.arr) || '—'), day(f.dep) && day(f.arr) && day(f.arr) !== day(f.dep) ? esc(dateLabel(f.arr!)) : '')}
    ${field('dur', t('results.duration'), esc(duration(f.mins)), `${esc(stops)}${via.length ? ` <bdi>${esc(via.join(', '))}</bdi>` : ''}`)}
    ${byHtml(f.by)}
  </div>`;
}

/** `side`: the price and the buttons, as on every other result; `notes`: what to know about booking it. */
export function passHtml(o: NormalizedOffer, d: Details, side: string, notes: string[]) {
  const cabin = o.cabin ? t('cabin.' + o.cabin) : '';
  const [there, home] = flightsOf(o), back = home ? flight(d, home) : '';
  const bars = [...o.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7);
  const own = o.own_booking?.kind;
  return `<article class="offer pass${own === 'own_fare' ? ' offer-own' : ''}${own && own !== 'rule' && !o.direct ? ' pass-ask' : ''}"${colours(d, o.airline)}>
    ${strip(d, o.airline, o.airline_name || (o.airline ? '' : o.title || t('results.flight')), cabin.startsWith('cabin.') ? o.cabin : cabin)}
    <div class="pass-main">
      ${flight(d, there)}
      ${back && otherBack(o) ? `<div class="pass-other"${colours(d, o.return_airline)}>${strip(d, o.return_airline, o.return_airline_name)}${back}</div>` : back}
      <div class="pass-foot"><div>${o.baggage ? `<p>${esc(t('results.baggage'))}: <bdi>${esc(o.baggage)}</bdi></p>` : ''}${o.own_booking?.note ? `<p><bdi>${esc(o.own_booking.note)}</bdi></p>` : ''}${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}</div><i aria-hidden="true" style="--at:${bars}px"></i></div>
    </div>
    ${side}
  </article>`;
}
