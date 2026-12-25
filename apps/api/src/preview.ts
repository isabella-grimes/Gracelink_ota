/** A provider's answer, small enough to look at in the admin's test page. */

function shorten(v: unknown, items: number, chars: number): unknown {
  if (typeof v === 'string') return v.length > chars ? v.slice(0, chars) + '…' : v;
  if (Array.isArray(v)) return v.slice(0, items).map((x) => shorten(x, items, chars));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorten(x, items, chars)]));
  return v;
}

/**
 * Leaves an answer within `max` characters as it is; in a longer one, lists are cut (the same number of
 * entries everywhere) until it fits. The result is always valid data, never text cut off in the middle.
 */
export function fitPreview<T>(data: T, max: number): { data: T | null; cut: boolean } {
  const size = (x: unknown) => (JSON.stringify(x) ?? '').length;
  if (size(data) <= max) return { data, cut: false };
  for (const [items, chars] of [[50, 5000], [20, 5000], [8, 2000], [3, 1000], [1, 300], [1, 60]]) {
    const small = shorten(data, items, chars) as T;
    if (size(small) <= max) return { data: small, cut: true };
  }
  return { data: null, cut: true };
}
