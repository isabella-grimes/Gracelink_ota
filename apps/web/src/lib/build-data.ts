/**
 * Build-time data for pre-rendered pages. Reads from the backend when API_BUILD_URL is set
 * (e.g. https://gracelink-api.<account>.workers.dev), otherwise falls back to default content.
 */
import { DEFAULT_CONTENT, type ContentKey } from '@gracelink/core/content-defaults';
import { FALLBACK_PLACES } from '@gracelink/core/places';

const API = (import.meta.env.API_BUILD_URL || process.env.API_BUILD_URL || '').replace(/\/$/, '');

let contentPromise: Promise<Record<ContentKey, any>> | null = null;

async function getJson<T>(path: string): Promise<T | null> {
  if (!API) return null;
  try {
    const r = await fetch(API + path, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch (e) {
    console.warn(`[build-data] ${path} unavailable: ${(e as Error).message}`);
    return null;
  }
}

export function getContent(): Promise<Record<ContentKey, any>> {
  contentPromise ??= getJson<Record<ContentKey, any>>('/api/content').then((c) => ({ ...DEFAULT_CONTENT, ...(c || {}) }));
  return contentPromise;
}

const CITY_CODES: Record<string, string> = { LHR: 'LON', LGW: 'LON', STN: 'LON', SAW: 'IST' };

/** Human name for an IATA code (airport or city). */
export function placeName(code: string, locale: 'en' | 'ar'): string {
  const p = FALLBACK_PLACES.find((x) => x.code === code);
  if (p) return p.city[locale];
  const dest = (DEFAULT_CONTENT.destinations as any[]).find((d) => d.code === code || d.code === CITY_CODES[code]);
  return dest ? dest.name[locale] : code;
}

export async function allRoutes(): Promise<{ origin: string; destination: string; title?: any; description?: any; body?: any }[]> {
  const c = await getContent();
  const map = new Map<string, any>();
  for (const r of c.popular_routes || []) map.set(`${r.origin}-${r.destination}`, r);
  for (const d of c.deals || []) if (d.active !== false) map.set(`${d.origin}-${d.destination}`, { origin: d.origin, destination: d.destination, ...(map.get(`${d.origin}-${d.destination}`) || {}) });
  for (const l of c.landing_pages || []) map.set(`${l.origin}-${l.destination}`, l);
  return [...map.values()];
}

/** True for test-site builds: every page gets noindex and robots.txt disallows everything. */
export const NOINDEX_SITE = (process.env.SITE_NOINDEX || '') === '1';

export const SITE = (import.meta.env.SITE || process.env.SITE_URL || 'https://gracelinktravel.com').replace(/\/$/, '');
