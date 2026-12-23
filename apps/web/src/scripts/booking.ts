/** The customer's booking page: status (updates while the ticket is issued), tickets and invoice. */
import { api, esc, t } from './common';
import { moneyExact, tripHtml } from './checkout';
import { tc } from './stay';

interface PublicBooking {
  ref: string; category?: string; status: string; summary: string; offer: any; total: { amount_minor: number; currency: string }; airline_ref: string | null;
  passengers: { name: string; type: string; tickets: string[] }[]; conditions: string[]; test_mode: boolean; created_at: number; invoice: { number: string } | null;
}

const PENDING = new Set(['awaiting_payment', 'authorized', 'booking']);
const REF = /^GL[A-Z0-9]{8}$/;

function storedToken(ref: string): string | null {
  try { return JSON.parse(localStorage.getItem('gl_bookings') || '{}')[ref] || null; } catch { return null; }
}

export function initBooking() {
  const root = document.querySelector<HTMLElement>('[data-booking]')!;
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const params = new URLSearchParams(location.search);
  const findForm = $<HTMLFormElement>('[data-find]');
  const view = $('[data-view]');
  const err = $('[data-find-error]');
  let creds: { ref: string; token?: string; email?: string } | null = null;
  let polls = 0;
  let timer: number | undefined;

  const render = (b: PublicBooking) => {
    const pending = PENDING.has(b.status);
    const tone = b.status === 'confirmed' ? 'ok' : b.status === 'failed' || b.status === 'expired' ? 'err' : 'warn';
    const c = b.category;
    const statusKey = `bk.status.${b.status}`;
    const slow = b.status === 'booking' && Date.now() - b.created_at > 10 * 60_000;
    const explain = b.status === 'confirmed' || b.status === 'failed' || b.status === 'needs_attention' ? tc(c, `bk.explain.${b.status}`) : slow ? tc(c, 'bk.explain.waiting') : pending ? t('bk.explain.pending') : '';
    view.innerHTML = `
      ${b.test_mode ? `<p class="notice warn">${esc(tc(c, 'co.testMode'))}</p>` : ''}
      <div class="bk-head">
        <div><div class="bk-label">${esc(t('bk.ref'))}</div><div class="bk-ref" dir="ltr">${esc(b.ref)}</div></div>
        <span class="bk-status ${tone}" role="status">${pending ? '<span class="spinner" aria-hidden="true"></span>' : ''}${esc(b.status === 'authorized' || b.status === 'booking' ? tc(c, statusKey) : t(statusKey))}</span>
      </div>
      ${explain ? `<p class="bk-explain">${esc(explain)}</p>` : ''}
      ${b.airline_ref ? `<div class="bk-kv"><span>${esc(tc(c, 'bk.airlineRef'))}</span><strong dir="ltr">${esc(b.airline_ref)}</strong></div>` : ''}
      <div class="co-card bk-trip">${tripHtml(b.offer)}</div>
      ${b.passengers.length ? `<div class="bk-pax"><h2>${esc(tc(c, 'co.passengers'))}</h2><ul>${b.passengers.map((p) => `<li><strong dir="ltr">${esc(p.name)}</strong> <span class="muted">${esc(t(`co.type.${p.type}`))}</span>${p.tickets.length ? `<div class="muted">${esc(t('bk.tickets'))}: <span dir="ltr">${p.tickets.map(esc).join(', ')}</span></div>` : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="bk-kv"><span>${esc(t('bk.total'))}</span><strong>${esc(moneyExact(b.total.amount_minor, b.total.currency))}</strong></div>
      ${b.conditions.length ? `<details class="bk-cond"><summary>${esc(tc(c, 'co.conditions'))}</summary><ul>${b.conditions.map((c) => `<li dir="auto">${esc(c)}</li>`).join('')}</ul></details>` : ''}
      ${b.invoice ? `<form method="post" action="${api('/booking/invoice')}" target="_blank" class="bk-invoice">
          <input type="hidden" name="ref" value="${esc(b.ref)}">
          ${creds?.token ? `<input type="hidden" name="token" value="${esc(creds.token)}">` : `<input type="hidden" name="email" value="${esc(creds?.email || '')}">`}
          <span>${esc(t('bk.invoice', { number: b.invoice.number }))}</span>
          <button class="btn btn-ghost" type="submit">${esc(t('bk.downloadInvoice'))}</button>
        </form>` : ''}
      <p class="muted">${esc(t('bk.help'))}</p>`;
    view.hidden = false;
    findForm.hidden = true;
    if (!pending) $('[data-paid]').hidden = true;
    else if (c === 'hotels') $('[data-paid]').textContent = tc(c, 'bk.thanks');
    if (pending && polls < 60) timer = window.setTimeout(load, polls++ < 10 ? 3000 : 6000);
  };

  async function load() {
    if (!creds) return;
    try {
      const r = await fetch(api('/booking/lookup'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds) });
      if (r.status === 404) { view.hidden = true; findForm.hidden = false; err.textContent = t('bk.notFound'); err.hidden = false; return; }
      if (!r.ok) throw new Error(String(r.status));
      render(((await r.json()) as { booking: PublicBooking }).booking);
    } catch {
      if (polls < 60) timer = window.setTimeout(load, 8000);
    }
  }

  const ref = (params.get('ref') || '').trim().toUpperCase();
  if (params.get('paid')) { const n = $('[data-paid]'); n.hidden = false; }
  if (REF.test(ref)) {
    $<HTMLInputElement>('[name="ref"]').value = ref;
    const token = storedToken(ref);
    if (token) { creds = { ref, token }; load(); }
  }
  findForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const f = new FormData(findForm);
    const r = String(f.get('ref') || '').trim().toUpperCase();
    const email = String(f.get('email') || '').trim();
    if (!REF.test(r) || !email) { err.textContent = t('bk.notFound'); err.hidden = false; return; }
    clearTimeout(timer);
    polls = 0;
    creds = { ref: r, token: storedToken(r) || undefined, email };
    if (!creds.token) delete creds.token;
    load();
  });
}
