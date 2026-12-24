/** Results page: run the search, then sort / filter / render client-side. */
import { sortOffers, type SortKey } from '@gracelink/core/merge';
import type { NormalizedOffer, SearchResponse } from '@gracelink/core/schema';
import { addDays, api, dateLabel, duration, esc, getCurrency, getJson, locale, localeHref, money, searchStream, t, timeOf } from './common';
import { cancelBadge, payAtHotel, tc } from './stay';

const AIRLINE_LOGO = (code: string) => `https://pics.avs.io/56/56/${encodeURIComponent(code)}.png`;

interface Filters { stops: Set<number>; airlines: Set<string>; times: Set<string>; maxDuration?: number; maxPrice?: number; stars: Set<number>; minRating: number }

const state: { resp?: SearchResponse; sort: SortKey; leg: number; filters: Filters } = {
  sort: 'best', leg: 0,
  filters: { stops: new Set(), airlines: new Set(), times: new Set(), stars: new Set(), minRating: 0 },
};

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;

function buildQuery(p: URLSearchParams) {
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
    q.cabin = p.get('cabin') || 'economy';
  } else {
    q.location = p.get('location'); q.destination = p.get('dest') || p.get('location');
    q.departDate = p.get('checkin'); q.returnDate = p.get('checkout');
    const [a, r] = (p.get('guests') || '2:1').split(':');
    q.adults = Number(a) || 2; q.rooms = Number(r) || 1; q.children = 0; q.infants = 0;
  }
  for (const k of Object.keys(q)) if (q[k] === null || q[k] === '') delete q[k];
  return q;
}

function offersForView(): NormalizedOffer[] {
  const r = state.resp!;
  return r.legs?.length ? r.legs[state.leg]?.offers ?? [] : r.offers;
}

function bucket(iso?: string): string {
  const h = Number(timeOf(iso).slice(0, 2));
  if (!iso || isNaN(h)) return '';
  return h < 6 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
}

function applyFilters(list: NormalizedOffer[]): NormalizedOffer[] {
  const f = state.filters;
  return list.filter((o) => {
    const price = o.display_price ?? o.price;
    if (f.maxPrice && price > f.maxPrice) return false;
    if (o.category === 'flights') {
      const st = Math.min(o.stops ?? 0, 2);
      if (f.stops.size && !f.stops.has(st)) return false;
      if (f.airlines.size && !f.airlines.has(o.airline || '')) return false;
      if (f.times.size && !f.times.has(bucket(o.depart_at))) return false;
      if (f.maxDuration && o.duration && o.duration > f.maxDuration) return false;
    }
    if (o.category === 'hotels') {
      if (f.stars.size && !f.stars.has(Math.round(o.stars ?? 0))) return false;
      if (f.minRating && (o.rating ?? 0) < f.minRating) return false;
    }
    return true;
  });
}

function bookLink(o: NormalizedOffer) {
  return api(`/go/${encodeURIComponent(state.resp!.search_id)}/${encodeURIComponent(o.id)}`);
}

function sideHtml(o: NormalizedOffer) {
  const price = o.display_price ?? o.price;
  const cur = o.display_currency ?? o.currency;
  const nightly = o.category === 'hotels' && o.check_in && o.check_out ? Math.max(1, Math.round((Date.parse(o.check_out) - Date.parse(o.check_in)) / 86400000)) : 0;
  const own = o.own_booking;
  const wa = (href: string, label: string, cls: string) => `<a class="btn ${cls}" href="${href}" target="_blank" rel="nofollow noopener">${WA_ICON}<span>${esc(label)}</span></a>`;
  // fares GraceLink sells itself: checkout on this site (same tab), card payment, e-ticket
  const book = o.direct
    ? `<a class="btn btn-gold" href="${bookLink(o)}" rel="nofollow">${esc(t('results.bookNow'))}</a>`
    : own && own.kind !== 'rule'
    ? wa(bookLink(o), t('results.bookWhatsapp'), 'btn-wa')
    : `<a class="btn btn-gold" href="${bookLink(o)}" target="_blank" rel="nofollow sponsored noopener">${esc(t('results.book', { partner: o.provider_name }))}</a>`
      + (own?.kind === 'rule' ? wa(`${bookLink(o)}?via=whatsapp`, t('results.orWhatsapp'), 'btn-wa-ghost') : '');
  return `<div class="side">
    <div class="amount">${esc(money(price, cur))}${nightly ? ` <small>${esc(t('results.total'))}</small>` : ''}</div>
    ${nightly ? `<div class="partner">${esc(money(price / nightly, cur))} ${esc(t('results.perNight'))}</div>` : ''}
    ${book}
    ${o.direct ? `<div class="partner">${esc(tc(o.category, 'results.directNote'))}${o.direct.test_mode ? ` <span class="badge warn">${esc(t('results.testFare'))}</span>` : ''}</div>` : ''}
    ${own ? `<div class="partner">${esc(tc(o.category, 'results.whatsappNote'))}</div>` : ''}
    ${o.alternatives?.length ? `<div class="partner">${esc(t('results.alsoOn', { n: o.alternatives.length }))}: ${o.alternatives.slice(0, 3).map((a) => `<a href="${api(`/go/${encodeURIComponent(state.resp!.search_id)}/${encodeURIComponent(a.offer_id)}`)}"${a.direct ? ' rel="nofollow"' : ' target="_blank" rel="nofollow sponsored noopener"'}>${esc(a.provider_name)} ${esc(money(a.price, cur))}</a>`).join(' · ')}</div>` : ''}
    ${o.subtitle === 'cached' ? `<span class="badge warn" title="${esc(t('results.cached'))}">${esc(t('results.cached'))}</span>` : ''}
  </div>`;
}

function itin(dep?: string, arr?: string, from?: string, to?: string, mins?: number, stops?: number) {
  const st = stops == null ? '' : stops === 0 ? t('results.direct') : stops === 1 ? t('results.oneStop') : t('results.twoPlus');
  return `<div class="itin">
    <div><div class="t">${esc(timeOf(dep) || '—')}</div><div class="c">${esc(from || '')}${dep ? ' · ' + esc(dateLabel(dep, { day: 'numeric', month: 'short' })) : ''}</div></div>
    <div class="mid">${esc(duration(mins))}<div class="line"></div>${esc(st)}</div>
    <div style="text-align:end"><div class="t">${esc(timeOf(arr) || '')}</div><div class="c">${esc(to || '')}</div></div>
  </div>`;
}

const WA_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';

function flightCard(o: NormalizedOffer) {
  const logo = o.airline ? `<img src="${AIRLINE_LOGO(o.airline)}" width="28" height="28" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : '';
  const own = o.own_booking?.kind === 'own_fare';
  return `<article class="offer${own ? ' offer-own' : ''}">
    <div>
      ${own ? `<span class="badge own">${esc(t('results.ownBadge'))}</span>` : ''}
      <div class="airline">${logo}<span>${esc(o.airline_name || o.airline || '')}</span>${o.flight_number ? `<span class="c" style="color:var(--muted);font-weight:500">${esc(o.flight_number)}</span>` : ''}</div>
      ${itin(o.depart_at, o.arrive_at, o.origin, o.destination, o.duration, o.stops)}
      ${o.return_depart_at ? itin(o.return_depart_at, o.return_arrive_at, o.destination, o.origin, o.return_duration, o.return_stops) : ''}
      ${o.baggage || o.own_booking?.note ? `<p class="own-info">${o.baggage ? `<span>${esc(t('results.baggage'))}: <bdi>${esc(o.baggage)}</bdi></span>` : ''}${o.own_booking?.note ? `<span>${esc(o.own_booking.note)}</span>` : ''}</p>` : ''}
    </div>
    ${sideHtml(o)}
  </article>`;
}

function hotelCard(o: NormalizedOffer) {
  const stars = o.stars ? '★'.repeat(Math.round(o.stars)) : '';
  return `<article class="offer">
    <div class="hotel">
      ${o.image ? `<img src="${esc(o.image)}" alt="" width="160" height="120" loading="lazy" decoding="async">` : '<div></div>'}
      <div>
        <h3 style="margin:0 0 .2rem;font-size:1.1rem"><bdi>${esc(o.hotel_name || o.title || '')}</bdi></h3>
        ${stars ? `<div class="stars" aria-label="${o.stars} stars">${stars}</div>` : ''}
        <div class="c" style="color:var(--muted);font-size:.9rem"><bdi>${esc([o.address, o.city].filter(Boolean).join(', '))}</bdi></div>
        ${o.room_name || o.board ? `<div style="margin-top:.3rem;font-size:.9rem"><bdi>${esc([o.room_name, o.board].filter(Boolean).join(' · '))}</bdi></div>` : ''}
        ${cancelBadge(o)}
        ${o.pay_at_hotel?.length ? `<div class="c" style="color:var(--muted);font-size:.85rem">${esc(payAtHotel(o))}</div>` : ''}
        ${o.rating != null ? `<p style="margin:.4rem 0 0"><span class="badge ok">${o.rating.toFixed(1)}/10</span> ${o.reviews ? `<span class="c" style="color:var(--muted);font-size:.85rem">(${o.reviews})</span>` : ''}</p>` : ''}
      </div>
    </div>
    ${sideHtml(o)}
  </article>`;
}

function genericCard(o: NormalizedOffer) {
  return `<article class="offer">
    <div class="hotel">
      ${o.image ? `<img src="${esc(o.image)}" alt="" width="160" height="120" loading="lazy" decoding="async">` : '<div></div>'}
      <div>
        <h3 style="margin:0 0 .2rem;font-size:1.1rem">${esc(o.title || o.provider_name)}</h3>
        <div style="color:var(--muted)">${esc([o.subtitle !== 'cached' ? o.subtitle : '', o.location, o.duration_text || duration(o.duration)].filter(Boolean).join(' · '))}</div>
        ${o.rating != null ? `<span class="badge ok">${o.rating.toFixed(1)}/10</span>` : ''}
      </div>
    </div>
    ${sideHtml(o)}
  </article>`;
}

function renderFilters(all: NormalizedOffer[]) {
  const box = $('[data-filters]');
  const cat = state.resp!.query.category;
  const prices = all.map((o) => o.display_price ?? o.price);
  const maxP = prices.length ? Math.ceil(Math.max(...prices)) : 0;
  const cur = state.resp!.currency;
  let html = '';
  if (cat === 'flights') {
    const airlines = [...new Set(all.map((o) => o.airline).filter(Boolean))] as string[];
    const durs = all.map((o) => o.duration).filter((d): d is number => !!d);
    const maxD = durs.length ? Math.max(...durs) : 0;
    html += `<h3>${esc(t('results.stops'))}</h3>${[[0, 'results.direct'], [1, 'results.oneStop'], [2, 'results.twoPlus']].map(([v, k]) => `<label><input type="checkbox" data-f="stops" value="${v}" ${state.filters.stops.has(v as number) ? 'checked' : ''}> ${esc(t(k as string))}</label>`).join('')}`;
    html += `<h3>${esc(t('results.departTime'))}</h3>${['morning', 'afternoon', 'evening', 'night'].map((b) => `<label><input type="checkbox" data-f="times" value="${b}" ${state.filters.times.has(b) ? 'checked' : ''}> ${esc(t('time.' + b))}</label>`).join('')}`;
    if (airlines.length) html += `<h3>${esc(t('results.airlines'))}</h3>${airlines.map((a) => `<label><input type="checkbox" data-f="airlines" value="${esc(a)}" ${state.filters.airlines.has(a) ? 'checked' : ''}> ${esc(a)}</label>`).join('')}`;
    if (maxD) html += `<h3>${esc(t('results.maxDuration'))}: <output data-out="dur">${esc(duration(state.filters.maxDuration ?? maxD))}</output></h3><input type="range" data-f="maxDuration" min="60" max="${maxD}" step="15" value="${state.filters.maxDuration ?? maxD}">`;
  }
  if (cat === 'hotels') {
    html += `<h3>${esc(t('results.stars'))}</h3>${[5, 4, 3, 2].map((s) => `<label><input type="checkbox" data-f="stars" value="${s}" ${state.filters.stars.has(s) ? 'checked' : ''}> ${'★'.repeat(s)}</label>`).join('')}`;
    html += `<h3>${esc(t('results.minRating'))}: <output data-out="rating">${state.filters.minRating || '—'}</output></h3><input type="range" data-f="minRating" min="0" max="9" step="0.5" value="${state.filters.minRating}">`;
  }
  if (maxP) html += `<h3>${esc(t('results.maxPrice'))}: <output data-out="price">${esc(money(state.filters.maxPrice ?? maxP, cur))}</output></h3><input type="range" data-f="maxPrice" min="0" max="${maxP}" step="${Math.max(1, Math.round(maxP / 100))}" value="${state.filters.maxPrice ?? maxP}">`;
  html += `<p><button type="button" class="link-btn" data-f-reset>${esc(t('results.reset'))}</button></p>`;
  box.innerHTML = html;
  box.querySelectorAll<HTMLInputElement>('input[data-f]').forEach((inp) => inp.addEventListener(inp.type === 'range' ? 'input' : 'change', () => {
    const f = state.filters as any;
    const k = inp.dataset.f!;
    if (inp.type === 'checkbox') { const v = k === 'airlines' || k === 'times' ? inp.value : Number(inp.value); inp.checked ? f[k].add(v) : f[k].delete(v); }
    else {
      f[k] = Number(inp.value);
      const out = box.querySelector(`[data-out="${k === 'maxDuration' ? 'dur' : k === 'minRating' ? 'rating' : 'price'}"]`);
      if (out) out.textContent = k === 'maxDuration' ? duration(f[k]) : k === 'minRating' ? String(f[k] || '—') : money(f[k], cur);
    }
    renderList();
  }));
  box.querySelector('[data-f-reset]')!.addEventListener('click', () => {
    state.filters = { stops: new Set(), airlines: new Set(), times: new Set(), stars: new Set(), minRating: 0 };
    renderFilters(all); renderList();
  });
}

function renderList() {
  const all = offersForView();
  const list = sortOffers(applyFilters(all), state.sort);
  const cat = state.resp!.query.category;
  $('[data-result-count]').textContent = t('results.count', { n: list.length });
  const note = document.querySelector('[data-redirect-note]');
  const allTeam = state.resp!.offers.length > 0 && state.resp!.offers.every((o) => o.own_booking && o.own_booking.kind !== 'rule' && !o.alternatives?.length);
  if (note) note.textContent = t(allTeam ? 'results.redirectNoteTeam' : state.resp!.offers.some((o) => o.direct || o.alternatives?.some((a) => a.direct)) ? (cat === 'hotels' ? 'results.redirectNoteDirect.h' : 'results.redirectNoteDirect') : state.resp!.offers.some((o) => o.own_booking) ? 'results.redirectNoteOwn' : 'results.redirectNote');
  // "fastest" only means something where offers have a duration
  $('[data-sort-fastest]').hidden = !(cat === 'flights' || cat === 'transfers' || all.some((o) => o.duration));
  // sort button sub-labels: cheapest price / fastest duration for each sort
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sort]')) {
    b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort));
    const top = sortOffers(applyFilters(all), b.dataset.sort as SortKey)[0];
    const sub = b.querySelector('small');
    if (sub) sub.textContent = top ? money(top.display_price ?? top.price, state.resp!.currency) + (top.duration && cat === 'flights' ? ' · ' + duration(top.duration) : '') : '';
  }
  const box = $('[data-list]');
  const noPartner = !state.resp!.providers.length;
  document.querySelector('.results-layout')?.classList.toggle('no-partner', noPartner);
  if (noPartner) { box.innerHTML = askTeam(); return; }
  if (!all.length) { box.innerHTML = liveLinks() + askTeam('results.empty'); return; } // nothing found, so no filter to loosen
  if (!list.length) { box.innerHTML = `${liveLinks()}<p class="notice">${esc(t('results.none'))}</p>`; return; }
  box.innerHTML = liveLinks() + list.slice(0, 150).map((o) => (o.category === 'flights' ? flightCard(o) : o.category === 'hotels' ? hotelCard(o) : genericCard(o))).join('');
}

/** Partners whose own live results can be opened for this search (e.g. Aviasales, whose stored prices do not cover every date). */
function liveLinks(): string {
  const r = state.resp!;
  const extra = r.query.children || r.query.infants || (r.query.cabin && r.query.cabin !== 'economy');
  return (r.live_links ?? []).map((l) => {
    const partner = l.provider_name.replace(/\s*\(.*\)$/, '');
    return `<div class="notice live-link"><p><strong>${esc(t('results.liveTitle', { partner }))}</strong> ${esc(t('results.liveText'))}${extra ? ' ' + esc(t('results.liveExtra')) : ''}</p>
      <a class="btn btn-gold" href="${api(`/go/${encodeURIComponent(r.search_id)}/${encodeURIComponent(l.offer_id)}`)}" target="_blank" rel="nofollow sponsored noopener">${esc(t('results.liveButton', { partner }))}</a></div>`;
  }).join('');
}

/**
 * No partner is switched on for this category yet (e.g. hotels before a hotel API is connected), or none found anything:
 * offer to send the request to the team on WhatsApp, pre-filled with what the traveller searched.
 */
function askTeam(text = 'results.noPartner'): string {
  const p = new URLSearchParams(location.search);
  const cat = p.get('category') || 'flights';
  const [adults, rooms] = (p.get('guests') || '2:1').split(':');
  const vars = { place: p.get('location') || p.get('dest') || '', in: p.get('checkin') || '', out: p.get('checkout') || '', adults: adults || '2', rooms: rooms || '1' };
  const what = cat === 'hotels' || cat === 'cars' || cat === 'tours'
    ? t(cat === 'hotels' ? 'wa.hotel' : cat === 'cars' ? 'wa.car' : 'wa.tour', vars)
    : [t(`tab.${cat}`), summary(p), p.get('depart') || p.get('checkin') || ''].filter(Boolean).join(', ');
  const base = document.querySelector<HTMLAnchorElement>('a.wa')?.href;
  const link = base ? `<a class="btn btn-wa" href="${esc(base + '?text=' + encodeURIComponent(t('wa.request', { what })))}" target="_blank" rel="noopener">${WA_ICON}<span>${esc(t('results.askTeam'))}</span></a>` : '';
  return `<div class="notice ask-team"><p>${esc(t(text))}</p>${link}</div>`;
}

function renderProviders() {
  const r = state.resp!;
  $('[data-providers]').innerHTML = `<strong>${esc(t('results.providers'))}:</strong> ` + r.providers.map((p) =>
    `<span title="${esc(p.error || '')}">${esc(p.provider_name)} ${p.status !== 'ok' && p.status !== 'cached' ? '—' : p.count || !r.live_links?.some((l) => l.provider_id === p.provider_id) ? '✓ ' + p.count : '✓'}</span>`).join('');
}

function renderLegTabs() {
  const r = state.resp!;
  const box = $('[data-leg-tabs]');
  if (!r.legs?.length) { box.innerHTML = ''; return; }
  box.innerHTML = r.legs.map((l, i) => `<button type="button" class="chip ${i === state.leg ? 'on' : ''}" data-leg="${i}">${esc(t('results.leg', { n: i + 1 }))}: ${esc(l.leg.origin)} → ${esc(l.leg.destination)} · ${esc(dateLabel(l.leg.date, { day: 'numeric', month: 'short' }))}</button>`).join('');
  box.querySelectorAll<HTMLButtonElement>('[data-leg]').forEach((b) => b.addEventListener('click', () => { state.leg = Number(b.dataset.leg); renderLegTabs(); renderFilters(offersForView()); renderList(); }));
}

async function renderCalendar(p: URLSearchParams) {
  const box = $('[data-calendar]');
  const from = p.get('from'), to = p.get('to'), dep = p.get('depart');
  if ((p.get('category') || 'flights') !== 'flights' || !from || !to || !dep || p.get('trip') === 'multi') return;
  const months = [...new Set([addDays(dep, -7).slice(0, 7), dep.slice(0, 7), addDays(dep, 7).slice(0, 7)])];
  const cur = getCurrency();
  try {
    const res = await Promise.all(months.map((m) => getJson<{ days: Record<string, { price: number }> }>(`/calendar?origin=${from}&destination=${to}&month=${m}&currency=${cur}`)));
    const days = Object.assign({}, ...res.map((r) => r.days)) as Record<string, { price: number }>;
    const range = Array.from({ length: p.get('flex') === '1' ? 15 : 9 }, (_, i) => addDays(dep, i - (p.get('flex') === '1' ? 7 : 4))).filter((d) => d >= new Date().toISOString().slice(0, 10));
    const prices = range.map((d) => days[d]?.price).filter((x): x is number => x != null);
    if (!prices.length) return;
    const min = Math.min(...prices);
    box.innerHTML = `<h2 class="sr-only">${esc(t('results.calendar'))}</h2>` + range.map((d) => {
      const q = new URLSearchParams(p);
      const shift = Math.round((Date.parse(d) - Date.parse(dep)) / 86400000);
      q.set('depart', d);
      if (q.get('return')) q.set('return', addDays(q.get('return')!, shift));
      const price = days[d]?.price;
      return `<a href="${localeHref('/search/')}?${q}" class="${d === dep ? 'cur' : ''} ${price === min ? 'low' : ''}">${esc(dateLabel(d))}<strong>${price != null ? esc(money(price, cur)) : '—'}</strong></a>`;
    }).join('');
    box.hidden = false;
  } catch { /* calendar is optional */ }
}

function summary(p: URLSearchParams) {
  const cat = p.get('category') || 'flights';
  if (cat === 'flights') {
    if (p.get('trip') === 'multi') return (p.get('legs') || '').split(',').map((l) => l.split('-').slice(0, 2).join(' → ')).join(' · ');
    return `${p.get('from')} → ${p.get('to')}`;
  }
  return p.get('location') || '';
}

export async function initResults() {
  const p = new URLSearchParams(location.search);
  $('[data-summary]').textContent = summary(p);
  const meta = [p.get('depart') || p.get('checkin'), p.get('return') || p.get('checkout')].filter(Boolean).map((d) => dateLabel(d!)).join(' – ');
  $('[data-summary-meta]').textContent = meta;
  // on phones, results come first; filters stay one tap away
  if (matchMedia('(max-width: 979px)').matches) $('[data-filters-box]').removeAttribute('open');
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sort]')) b.addEventListener('click', () => { state.sort = b.dataset.sort as SortKey; renderList(); });
  let current: AbortController | undefined;
  const show = (r: SearchResponse) => { state.resp = r; renderProviders(); renderLegTabs(); renderFilters(offersForView()); renderList(); };
  const run = async () => {
    current?.abort(); // e.g. the currency was changed while searching
    const mine = (current = new AbortController());
    state.leg = 0;
    $('[data-list]').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    $('[data-status]').textContent = t('results.searching');
    try {
      const all = await searchStream<SearchResponse>(buildQuery(p), (r) => { if (current === mine) { show(r); $('[data-status]').textContent = t('results.more'); } }, mine.signal);
      if (current !== mine) return;
      $('[data-status]').textContent = '';
      show(all);
    } catch (e) {
      if (current !== mine) return;
      const body = (e as any).body;
      $('[data-status]').textContent = '';
      $('[data-list]').innerHTML = `<p class="notice">${esc(body?.issues?.[0]?.message || (e as Error).message || t('results.error'))}</p>`;
    }
  };
  await run();
  renderCalendar(p);
  window.addEventListener('gl:currency', () => { state.filters.maxPrice = undefined; run(); renderCalendar(p); });
}
