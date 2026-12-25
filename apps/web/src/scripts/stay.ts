/** Hotel stays GraceLink sells itself: wording and small pieces shared by results, checkout and booking pages. */
import type { NormalizedOffer } from '@gracelink/core/schema';
import { esc, t } from './common';

/** Text for a flight, or its hotel ("….h") or tour ("….t") wording where there is one. */
export const tc = (category: string | undefined, key: string, vars?: Record<string, string | number>) => {
  const own = category === 'hotels' ? `${key}.h` : category === 'tours' ? `${key}.t` : key;
  return t(own in window.GL.dict ? own : key, vars);
};

/** Taxes and fees the hotel collects itself, e.g. "AED 16.50 (Tourism fee)". */
export function payAtHotel(o: NormalizedOffer): string {
  if (!o.pay_at_hotel?.length) return '';
  const lang = document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB';
  return t('results.payAtHotel', { amounts: o.pay_at_hotel.slice(0, 4).map((x) => `${new Intl.NumberFormat(lang, { style: 'currency', currency: x.currency }).format(x.amount)} (${x.description})`).join(', ') });
}

/** "Free cancellation until …" / "Non-refundable" for a hotel stay GraceLink sells itself, on the site or through the team. */
export function cancelBadge(o: NormalizedOffer): string {
  const terms = o.direct ?? (o.own_booking?.kind === 'team' ? o.own_booking : undefined);
  if (terms?.refundable === false) return `<span class="badge">${esc(t('results.nonRefundable'))}</span>`;
  const until = terms?.free_cancel_until;
  if (!until || Date.parse(until) <= Date.now()) return '';
  const date = new Date(until).toLocaleDateString(document.documentElement.lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `<span class="badge ok">${esc(t('results.freeCancel', { date }))}</span>`;
}
