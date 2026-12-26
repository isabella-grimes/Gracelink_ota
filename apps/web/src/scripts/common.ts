/** Shared client helpers: i18n, currency, formatting, API calls. Kept tiny for Core Web Vitals. */
declare global {
  interface Window { GL: { dict: Record<string, string>; locale: 'en' | 'ar'; apiBase: string } }
}

export const gl = () => window.GL;
export const locale = () => window.GL.locale;
export const api = (path: string) => window.GL.apiBase.replace(/\/$/, '') + path;

export function t(key: string, vars: Record<string, string | number> = {}): string {
  return (window.GL.dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

const CURRENCY_KEY = 'gl_currency';
export const SUPPORTED_CURRENCIES = ['GBP', 'USD', 'EUR', 'SAR'];
export function getCurrency(): string {
  try {
    const c = localStorage.getItem(CURRENCY_KEY);
    if (c && SUPPORTED_CURRENCIES.includes(c)) return c;
  } catch { /* private mode */ }
  // GraceLink operates from the UK: pounds by default; Arabic visitors start in riyals, US English in dollars
  return locale() === 'ar' ? 'SAR' : /-US$/.test(navigator.language || '') ? 'USD' : 'GBP';
}
export function setCurrency(c: string) {
  try { localStorage.setItem(CURRENCY_KEY, c); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('gl:currency', { detail: c }));
}

export function initCurrencySelect() {
  for (const sel of document.querySelectorAll<HTMLSelectElement>('[data-currency-select]')) {
    sel.value = getCurrency();
    sel.addEventListener('change', () => setCurrency(sel.value));
  }
  // keep query string when switching language on the results page
  const sw = document.querySelector<HTMLAnchorElement>('[data-lang-switch]');
  if (sw && location.search) sw.href = sw.getAttribute('href')!.split('?')[0] + location.search;
}

const fmtCache = new Map<string, Intl.NumberFormat>();
export function money(amount: number, currency: string): string {
  const key = locale() + currency;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale() === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { style: 'currency', currency, maximumFractionDigits: 0 });
    fmtCache.set(key, f);
  }
  // Arabic: "UK£" and the like keep their own order beside the amount
  return locale() === 'ar' ? f.formatToParts(Math.round(amount)).map((p) => (p.type === 'currency' ? `\u2068${p.value}\u2069` : p.value)).join('') : f.format(Math.round(amount));
}

export function duration(mins?: number): string {
  if (mins == null || !isFinite(mins)) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  if (!h) return locale() === 'ar' ? `${m}د` : `${m}m`;
  return locale() === 'ar' ? `${h}س ${m}د` : `${h}h ${String(m).padStart(2, '0')}m`;
}

export function timeOf(iso?: string): string {
  const m = iso && /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : '';
}

export function dateLabel(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  const d = new Date(iso.slice(0, 10) + 'T12:00:00Z');
  if (isNaN(+d)) return ''; // no date in there
  return new Intl.DateTimeFormat(locale() === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { ...opts, timeZone: 'UTC' }).format(d);
}

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(api(path), { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j as any).error || `HTTP ${r.status}`), { status: r.status, body: j });
  return j as T;
}

/**
 * Search whose results come in while partners are still answering: `onUpdate` gets what is there so far, the
 * returned promise the complete result. An error without `status` means that the connection was lost.
 * `part`: where two pages share one search, the first of them (takeoff.ts) or the one that gets the rest (results.ts).
 */
export async function searchStream<T>(query: unknown, onUpdate: (r: T) => void, signal?: AbortSignal, part?: 'first' | 'rest'): Promise<T> {
  const r = await fetch(api('/search') + (part ? `?part=${part}` : ''), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(query), signal });
  if (!r.ok || !r.body || !(r.headers.get('content-type') || '').includes('event-stream')) {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error((j as any).error || `HTTP ${r.status}`), { status: r.status, body: j });
    return j as T;
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error(t('results.error')); // cut off before the last update
    text += value;
    let end: number;
    while ((end = text.indexOf('\n\n')) >= 0) {
      const line = text.slice(0, end);
      text = text.slice(end + 2);
      if (!line.startsWith('data: ')) continue;
      const m = JSON.parse(line.slice(6)) as { done: boolean; result?: T; error?: string };
      if (m.error || !m.result) throw Object.assign(new Error(m.error || t('results.error')), { status: 500 });
      if (m.done) return m.result;
      onUpdate(m.result);
    }
  }
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => isoDate(new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000));
export const localeHref = (path: string) => (locale() === 'ar' ? '/ar' + path : path);

// Keep a random key for retries of the same form, without persisting traveller data.
export function checkoutHeaders() {
  let previous = '', key = '';
  return (body: string) => {
    if (body !== previous) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
      previous = body;
    }
    return { 'content-type': 'application/json', 'idempotency-key': key };
  };
}
