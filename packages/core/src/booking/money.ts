/**
 * Money as integer minor units (pence, cents, halalas). Every sale, invoice and journal amount is
 * stored and added up in minor units, so totals never drift through floating point.
 */

/** ISO 4217 minor-unit exponents that are not 2. */
const EXPONENT: Record<string, number> = {
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
};

export function exponent(currency: string): number {
  return EXPONENT[currency.toUpperCase()] ?? 2;
}

/**
 * Parse a decimal string as a supplier sends it ("1234.50") into minor units, exactly
 * (no floating point). Throws on anything that is not a plain non-negative decimal.
 */
export function toMinor(amount: string | number, currency: string): number {
  const e = exponent(currency);
  const s = typeof amount === 'number' ? amount.toFixed(e) : amount.trim();
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) throw new Error(`Invalid amount "${s}"`);
  const frac = (m[2] || '').padEnd(e + 1, '0');
  let minor = Number(m[1]) * 10 ** e + Number(frac.slice(0, e) || '0');
  if (Number(frac[e] || '0') >= 5) minor += 1; // round half up on a longer fraction
  if (!Number.isSafeInteger(minor)) throw new Error('Amount too large');
  return minor;
}

/** Minor units back to a plain decimal string, as suppliers and payment APIs expect. */
export function fromMinor(minor: number, currency: string): string {
  const e = exponent(currency);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.round(minor));
  if (e === 0) return sign + String(abs);
  const s = String(abs).padStart(e + 1, '0');
  return `${sign}${s.slice(0, -e)}.${s.slice(-e)}`;
}

/** Minor units as a number of major units (for display only). */
const toMajor = (minor: number, currency: string) => minor / 10 ** exponent(currency);

/** Display a minor-unit amount, e.g. "£1,234.50". */
export function formatMoney(minor: number, currency: string, locale = 'en-GB'): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: exponent(currency), maximumFractionDigits: exponent(currency) }).format(toMajor(minor, currency));
  } catch {
    return `${fromMinor(minor, currency)} ${currency}`;
  }
}

/** Split `total` into parts proportional to `weights`, with the rounding remainder on the largest part. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  const rest = total - parts.reduce((a, b) => a + b, 0);
  const iMax = weights.indexOf(Math.max(...weights));
  parts[iMax] += rest;
  return parts;
}
