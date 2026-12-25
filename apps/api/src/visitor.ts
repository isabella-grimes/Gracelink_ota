/**
 * Who is on the site: IP address, approximate location and device of a request, and the visitor log.
 *
 * The location comes from Cloudflare (request.cf) or, on GraceLink's own server, from a database file
 * on that server (server/geo-ip.ts): a visitor's address is never sent to anyone to look it up.
 * IP address + location are personal data, so entries are erased after `visitorLogDays` (Admin → Settings)
 * and viewers see shortened addresses.
 */
import type { AppContext } from './platform';
import { getSettings, now } from './repo';

type Ctx = { req: { header(n: string): string | undefined; raw: Request } };

export function clientIp(c: Pick<Ctx, 'req'>): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0].trim() || '0.0.0.0';
}

export interface Place { country: string | null; region: string | null; city: string | null; lat: number | null; lon: number | null; timezone: string | null }
const NOWHERE: Place = { country: null, region: null, city: null, lat: null, lon: null, timezone: null };

const text = (v: unknown, max = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown) => { const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(n) ? n : null; };
/** XX = unknown, T1 = Tor */
const country = (v: unknown) => { const s = String(v ?? '').toUpperCase(); return /^[A-Z]{2}$/.test(s) && s !== 'XX' ? s : null; };

export function placeOf(app: AppContext, c: Ctx): Place {
  const cf = (c.req.raw as Request & { cf?: Record<string, unknown> }).cf;
  if (cf?.country || cf?.latitude) return { country: country(cf.country), region: text(cf.region), city: text(cf.city), lat: num(cf.latitude), lon: num(cf.longitude), timezone: text(cf.timezone) };
  const local = app.geo?.(clientIp(c));
  return local ?? { ...NOWHERE, country: country(c.req.header('cf-ipcountry')) };
}

const BOT = /bot\b|bot[/;]|crawl|spider|slurp|preview|headless|lighthouse|monitor|uptime|curl\/|wget|python|java\/|go-http|okhttp|axios|node-fetch|undici|libwww|facebookexternalhit/i;
export const isBot = (ua: string) => !ua || BOT.test(ua);

/** "Phone · Safari · iPhone": enough to recognise a visitor, without keeping the whole user agent. */
export function deviceOf(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /EdgA?\/|EdgiOS/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  const kind = /iPad|Tablet|Android(?!.*Mobile)/.test(ua) ? 'Tablet' : /Mobi|iPhone/.test(ua) ? 'Phone' : os ? 'Computer' : '';
  return [kind, br, os].filter(Boolean).join(' · ') || 'Unknown';
}

export type VisitKind = 'page' | 'search' | 'click' | 'checkout' | 'request';
export interface Visit { kind: VisitKind; path?: string | null; detail?: string | null; referrer?: string | null; locale?: string | null }

/** Adds a line to the visitor log, after the reply. Never fails the request; bots are left out. */
export function logVisit(app: AppContext, c: Ctx, v: Visit): void {
  const ua = c.req.header('user-agent') || '';
  if (isBot(ua)) return;
  const ip = clientIp(c), p = placeOf(app, c);
  app.defer((async () => {
    if ((await getSettings(app.db)).visitorLogDays < 1) return;
    await app.db.run('INSERT INTO visits(created_at,kind,ip,country,region,city,path,detail,referrer,device,locale) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      now(), v.kind, ip.slice(0, 45), p.country, p.region, p.city, text(v.path, 200), text(v.detail, 160), text(v.referrer, 120), deviceOf(ua), v.locale === 'ar' ? 'ar' : 'en');
  })().catch((e) => console.error('visitor log failed', e)));
}

/** IP and location for a click row: nothing while the visitor log is switched off. */
export async function clickPlace(app: AppContext, c: Ctx): Promise<{ ip: string | null; country: string | null; region: string | null; city: string | null }> {
  const p = placeOf(app, c);
  const on = (await getSettings(app.db)).visitorLogDays > 0;
  return { ip: on ? clientIp(c).slice(0, 45) : null, country: p.country, region: on ? p.region : null, city: on ? p.city : null };
}

/** What viewers see: the last part of the address is hidden. */
export function maskIp(ip: string | null): string | null {
  if (!ip) return ip;
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + ':…';
  return ip.split('.').slice(0, 3).join('.') + '.…';
}

/** Erase visitor data past its time (all of it when the log is switched off). */
export async function pruneVisits(app: AppContext): Promise<void> {
  const cutoff = now() - (await getSettings(app.db)).visitorLogDays * 86400_000;
  await app.db.batch([
    { sql: 'DELETE FROM visits WHERE created_at<?', params: [cutoff] },
    { sql: 'UPDATE clicks SET ip=NULL, region=NULL, city=NULL WHERE created_at<? AND (ip IS NOT NULL OR region IS NOT NULL OR city IS NOT NULL)', params: [cutoff] },
  ]);
}
