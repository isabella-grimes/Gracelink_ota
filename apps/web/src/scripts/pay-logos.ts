/** Footer: the logos of the payments the site takes right now (Admin → Selling). Nothing is shown while online booking is off. */
import { api } from './common';

const LOGOS: Record<string, [name: string, width: number, height: number]> = {
  visa: ['Visa', 44, 14], mastercard: ['Mastercard', 34, 21], applepay: ['Apple Pay', 36, 23], googlepay: ['Google Pay', 45, 18],
};

export async function showPayLogos(): Promise<void> {
  const row = document.querySelector<HTMLElement>('[data-pay-logos]');
  if (!row) return;
  try {
    const r = await fetch(api('/pay-logos'), { credentials: 'omit' });
    const { logos } = r.ok ? await r.json() as { logos: string[] } : { logos: [] };
    for (const id of logos) {
      const l = Object.hasOwn(LOGOS, id) && LOGOS[id];
      if (l) row.insertAdjacentHTML('beforeend', `<svg role="img" aria-label="${l[0]}" width="${l[1]}" height="${l[2]}"><use href="/brand/pay-logos.svg#${id}"/></svg>`);
    }
    row.hidden = !row.querySelector('svg');
  } catch { /* the footer simply stays without them */ }
}
