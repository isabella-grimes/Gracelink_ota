/** Small pieces of a tour shown on both its page and the booking page. */
import type { BookedTour, TourDuration, TourPax, TourPoint } from '@gracelink/core/tour';
import { dateLabel, esc, locale, t } from './common';

const lang = () => (document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB');

/** The operator writes in English, also on the Arabic page. */
export const en = (text: string, tag = 'span', cls = '') => `<${tag} lang="en" dir="auto"${cls ? ` class="${cls}"` : ''}>${esc(text)}</${tag}>`;

export function languageName(l: { type: string; language: string }): string {
  let name = l.language;
  try { name = new Intl.DisplayNames([locale()], { type: 'language' }).of(l.language) || l.language; } catch { /* unknown code: shown as it is */ }
  return `${name} (${t(`tp.lang.${l.type}`)})`;
}

export const paxText = (pax: TourPax[]) => pax.filter((p) => p.count > 0).map((p) => `${p.count} × ${t(`tp.one.${p.band}`)}`).join(' · ');

export function extrasText(extras: { name: string; amount: number; currency: string }[] | undefined): string {
  if (!extras?.length) return '';
  const one = (x: { name: string; amount: number; currency: string }) => {
    try { return `${new Intl.NumberFormat(lang(), { style: 'currency', currency: x.currency }).format(x.amount)} (${x.name})`; } catch { return `${x.amount} ${x.currency} (${x.name})`; }
  };
  return t('tp.extras', { amounts: extras.map(one).join(', ') });
}

export function durationText(d: TourDuration): string {
  const one = (m: number) => {
    const parts: string[] = [];
    for (const [unit, size] of [['day', 1440], ['hour', 60], ['minute', 1]] as const) {
      const n = Math.floor(m / size);
      if (n) parts.push(new Intl.NumberFormat(lang(), { style: 'unit', unit, unitDisplay: unit === 'day' ? 'long' : 'short' }).format(n));
      m -= n * size;
    }
    return parts.join(' ');
  };
  if (d.minutes) return d.max && d.max > d.minutes ? `${one(d.minutes)} – ${one(d.max)}` : one(d.minutes);
  return d.text || '';
}

export function pointsHtml(points: TourPoint[] | undefined): string {
  return (points || []).map((p) => `<p class="co-stay-p">${p.name ? en(p.name, 'strong') : ''}${p.name && p.text ? '<br>' : ''}${p.text ? en(p.text, 'span', 'tp-text') : ''}${p.map && /^https:\/\//.test(p.map) ? ` <a href="${esc(p.map)}" target="_blank" rel="noopener noreferrer">${esc(t('tp.map'))}</a>` : ''}</p>`).join('');
}

/** What was chosen: date, time, option, people, language. */
export function choiceHtml(c: { date?: string; start_time?: string; option_title?: string; pax?: TourPax[]; language?: { type: string; language: string } }): string {
  const rows = [
    c.date ? `<strong>${esc(dateLabel(c.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}${c.start_time ? ` · <span dir="ltr">${esc(c.start_time)}</span>` : ''}</strong>` : '',
    c.option_title ? en(c.option_title) : '',
    c.pax?.length ? esc(paxText(c.pax)) : '',
    c.language ? esc(languageName(c.language)) : '',
  ].filter(Boolean);
  return rows.map((r) => `<p class="co-stay-p">${r}</p>`).join('');
}

/** A booked tour on the booking page. */
export function bookedTourHtml(o: { title?: string; image?: string; tour?: BookedTour }): string {
  const b = o.tour;
  return `${o.image ? `<img class="co-hotel-img" src="${esc(o.image)}" alt="" width="640" height="300" loading="lazy" onerror="this.remove()">` : ''}
    <div class="airline">${en(o.title || '')}</div>
    ${b ? choiceHtml(b) : ''}
    ${b?.start?.length ? `<div class="co-leg"><div class="co-leg-h">${esc(t('bk.meet'))}</div>${pointsHtml(b.start)}</div>` : ''}
    ${b?.ticket?.length ? `<div class="co-leg">${b.ticket.map((x) => en(x, 'p', 'co-stay-p muted')).join('')}</div>` : ''}
    ${b?.extras?.length ? `<p class="muted co-stay-p">${esc(extrasText(b.extras))}</p>` : ''}`;
}
