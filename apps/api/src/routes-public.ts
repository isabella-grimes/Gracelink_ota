/** Public API: search, autocomplete, content, click redirect, postbacks. */
import { Hono, type Context } from 'hono';
import * as z from 'zod';
import { CATEGORIES, GlobalVisaRequestSchema, PRIVATE_CONTENT_KEYS, PURPOSE_NAMES, ServiceRequestSchema, countryName, globalVisaMessage, offeredTo, publicGeneralServices, publicGlobalVisa, reportHelpMessage, serviceMessage, type VisaSetup, leadDetails, leadReference, maskIqama, publicTamreerResult, publicVisaInfo, VisaCheckSchema, VisaRequestSchema, VisaSetupSchema, visaMessage, whatsappMessage, whatsappUrl, type SearchQuery } from '@gracelink/core';
import type { AppContext } from './platform';
import { buildAdapter, getAllContent, getContent, getConnector, getSettings, listConnectors, loadSecrets, now, postbackConfig } from './repo';
import { loadOwnBooking, loadStoredOffer, makeContext, MAX_SHARED, rateLimitAllow, routeOf, runSearch, sharedSearch, startSearch, writeProviderLogs, type SearchPart } from './search';
import { encryptSecret, hashIp, shortId, timingSafeEqual, visaTravellersAad } from './security';
import { hasTamreerCredentials, tamreerCheck, tamreerReady } from './tamreer';
import { makeReport, openReport } from './visa-report';
import { pdfDocs, sendPdf, warmPdf } from './pdf';
import { currentWeather } from './weather';
import { getSellSetup, supplierTakesCards } from './selling';
import { stripeStatus } from './stripe';
import { clickPlace, clientIp, logVisit, placeOf } from './visitor';
import { FALLBACK_PLACES } from '@gracelink/core/places';

type HEnv = { Variables: { app: AppContext } };
export const publicRoutes = new Hono<HEnv>();

const iata = z.string().regex(/^[A-Za-z]{3}$/).transform((s) => s.toUpperCase());
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !isNaN(Date.parse(d)), 'invalid date');

export const SearchInput = z.object({
  category: z.enum(CATEGORIES),
  tripType: z.enum(['oneway', 'round', 'multi']).optional(),
  origin: iata.optional(),
  destination: z.string().min(2).max(80).optional(),
  departDate: date.optional(),
  returnDate: date.optional(),
  legs: z.array(z.object({ origin: iata, destination: iata, date })).max(6).optional(),
  adults: z.coerce.number().int().min(1).max(9).default(1),
  children: z.coerce.number().int().min(0).max(8).default(0),
  infants: z.coerce.number().int().min(0).max(4).default(0),
  childAges: z.array(z.number().int().min(2).max(11)).max(8).optional(),
  infantAges: z.array(z.number().int().min(0).max(1)).max(4).optional(),
  roomGuests: z.array(z.object({
    adults: z.number().int().min(1).max(9),
    children: z.array(z.number().int().min(0).max(17)).max(8),
  })).min(1).max(8).optional(),
  rooms: z.coerce.number().int().min(1).max(8).optional(),
  cabin: z.enum(['economy', 'premium', 'business', 'first']).optional(),
  location: z.string().max(80).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  locale: z.enum(['en', 'ar']).default('en'),
}).superRefine((v, ctx) => {
  const today = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (v.departDate && v.departDate < today) ctx.addIssue({ code: 'custom', message: 'Departure date is in the past', path: ['departDate'] });
  if (v.departDate && v.returnDate && v.returnDate < v.departDate) ctx.addIssue({ code: 'custom', message: 'Return date is before departure', path: ['returnDate'] });
  if (v.category === 'hotels') {
    const rooms = v.roomGuests;
    if (v.infants || (v.rooms ?? 1) > v.adults || (v.children && !rooms) ||
        (rooms && (rooms.length !== (v.rooms ?? 1) ||
          rooms.reduce((n, r) => n + r.adults, 0) !== v.adults ||
          rooms.reduce((n, r) => n + r.children.length, 0) !== v.children))) {
      ctx.addIssue({ code: 'custom', message: 'Check adults and child ages in every room', path: ['roomGuests'] });
    }
  }
  if (v.category === 'flights') {
    if ((v.childAges?.length ?? 0) !== v.children || (v.infantAges?.length ?? 0) !== v.infants || v.adults + v.children + v.infants > 9) {
      ctx.addIssue({ code: 'custom', message: 'Enter every child and infant age for up to nine travellers', path: ['childAges'] });
    }
    if (v.tripType === 'multi') { if (!v.legs || v.legs.length < 2) ctx.addIssue({ code: 'custom', message: 'Multi-city needs at least 2 legs', path: ['legs'] }); }
    else {
      if (!v.origin || !v.destination || !/^[A-Za-z]{3}$/.test(v.destination)) ctx.addIssue({ code: 'custom', message: 'Origin and destination airport/city codes are required', path: ['origin'] });
      if (!v.departDate) ctx.addIssue({ code: 'custom', message: 'Departure date is required', path: ['departDate'] });
    }
    if (v.infants > v.adults) ctx.addIssue({ code: 'custom', message: 'Each infant needs an adult', path: ['infants'] });
  }
  if (v.category === 'hotels' && (!v.departDate || !v.returnDate)) ctx.addIssue({ code: 'custom', message: 'Check-in and check-out dates are required', path: ['departDate'] });
});

async function limitPublic(app: AppContext, c: any, bucket: string, perMinute: number): Promise<boolean> {
  const ip = clientIp(c);
  // edge limiter (fixed 60/min, cheap) first, then the admin-configurable per-minute limit
  if (app.env.RL_PUBLIC && !(await app.env.RL_PUBLIC.limit({ key: `${bucket}:${ip}` })).success) return false;
  return rateLimitAllow(app, `pub:${bucket}:${await hashIp(ip, app.env.IP_HASH_SALT)}`, perMinute, 60);
}

/** ?part=first: this page shows the first results, then the results page comes for the rest (?part=rest). When there is no
 *  search to get the rest of, that is a new search like any other. (Without a memory for searches nobody can tell.) */
function partOf(app: AppContext, c: Context<HEnv>, q: SearchQuery): SearchPart | undefined {
  const p = c.req.query('part');
  return p === 'first' || (p === 'rest' && (!app.searches || sharedSearch(app, q, p))) ? p : undefined;
}

/** The search in a request, or the answer that says why it is not accepted. */
async function readSearch(app: AppContext, c: Context<HEnv>): Promise<SearchQuery | Response> {
  const settings = await getSettings(app.db);
  const tooMany = () => c.json({ error: 'Too many searches, please wait a minute.' }, 429);
  if (!(await limitPublic(app, c, 'search_requests', settings.publicSearchPerMinute * 4))) return tooMany();
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
  const parsed = SearchInput.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid search', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  const v = parsed.data;
  const currency = v.currency && settings.currencies.includes(v.currency) ? v.currency : settings.defaultCurrency;
  const q: SearchQuery = {
    ...v,
    destination: v.category === 'flights' && v.destination ? v.destination.toUpperCase() : v.destination,
    tripType: v.category === 'flights' ? (v.tripType ?? (v.returnDate ? 'round' : 'oneway')) : undefined,
    returnDate: v.tripType === 'oneway' ? undefined : v.returnDate,
    currency,
    country: placeOf(app, c).country ?? undefined,
  };
  // joining a search that is already under way asks no partner anything: only new searches count towards the limit
  if (!sharedSearch(app, q, partOf(app, c, q)) && !(await limitPublic(app, c, 'search', settings.publicSearchPerMinute))) return tooMany();
  return q;
}

/**
 * Sent by the search form the moment Search is pressed: while the results page is still loading, partners are already
 * searching, and that page's own request joins this one.
 */
publicRoutes.post('/search/start', async (c) => {
  const app = c.get('app');
  if (!app.searches || app.searches.size >= MAX_SHARED) return c.body(null, 204); // the results page starts it
  const q = await readSearch(app, c);
  if (q instanceof Response) return q;
  app.defer(startSearch(app, q).result);
  return c.body(null, 202);
});

publicRoutes.post('/search', async (c) => {
  const app = c.get('app');
  const q = await readSearch(app, c);
  if (q instanceof Response) return q;
  const part = partOf(app, c, q);
  if (part !== 'rest') logVisit(app, c, { kind: 'search', path: '/search/', detail: `${q.category}: ${q.category === 'flights' && q.tripType === 'multi' ? (q.legs ?? []).map((l) => `${l.origin}-${l.destination}`).join(', ') : q.location || routeOf(q)}`, locale: q.locale });
  c.header('cache-control', 'no-store');
  if (!(c.req.header('accept') || '').includes('text/event-stream')) return c.json(await runSearch(app, q, undefined, part));
  // results as they come in: one "data:" line per update, the last one marked `done`
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const out = writable.getWriter(), enc = new TextEncoder();
  // a visitor who left must not stop the search: its results are still cached
  const send = (x: unknown) => { out.write(enc.encode(`data: ${JSON.stringify(x)}\n\n`)).catch(() => {}); };
  app.defer((async () => {
    try { send({ done: true, result: await runSearch(app, q, (r) => send({ done: false, result: r }), part) }); }
    catch (e) { console.error('search failed', e); send({ done: true, error: 'Search failed. Please try again.' }); }
    finally { out.close().catch(() => {}); }
  })());
  c.header('content-type', 'text/event-stream; charset=utf-8');
  c.header('x-accel-buffering', 'no');
  return c.body(readable);
});

/** Page views for the visitor log, sent by the site when a page opens. */
publicRoutes.post('/visit', async (c) => {
  const app = c.get('app');
  if (!(await limitPublic(app, c, 'visit', 60))) return c.body(null, 204);
  const p = z.object({ path: z.string().max(300).regex(/^\/[^?#]*$/), referrer: z.string().max(253).regex(/^[a-z0-9.-]*$/i).default(''), locale: z.enum(['en', 'ar']).default('en') }).safeParse(await c.req.json().catch(() => null));
  if (p.success) logVisit(app, c, { kind: 'page', ...p.data });
  return c.body(null, 204);
});

/** Categories that currently have at least one enabled connector (drives the search tabs). */
// ---- KSA visa services: requests handed to the team on WhatsApp ----

async function loadVisaSetup(app: AppContext) {
  const p = VisaSetupSchema.safeParse(await getContent(app.db, 'visa_setup'));
  return p.success ? p.data : VisaSetupSchema.parse({});
}

/** The WhatsApp number that receives requests, or '' when none is set. */
async function requestNumber(app: AppContext, cfg: VisaSetup): Promise<string> {
  const n = cfg.whatsapp || ((await getContent(app.db, 'contacts')) as { whatsapp?: string } | null)?.whatsapp || '';
  try { whatsappUrl(n, 'x'); return n; } catch { return ''; }
}

/** Reads and checks a request form; answers with the first problems when something is wrong. */
async function readForm<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<{ data: z.infer<T> } | { bad: Response }> {
  let body: unknown;
  try { body = await c.req.json(); } catch { return { bad: c.json({ error: 'Invalid JSON' }, 400) }; }
  const p = schema.safeParse(body);
  return p.success ? { data: p.data } : { bad: c.json({ error: 'Please check the form', issues: p.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400) };
}

/**
 * The visitor's approximate location, so the site can tell whether the Sun is up where they are
 * (day or night theme). Unknown when there is no location source; the site then uses the visitor's
 * time zone. Rounded to about 10 km.
 */
publicRoutes.get('/geo', (c) => {
  const p = placeOf(c.get('app'), c);
  const round = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
  c.header('cache-control', 'private, no-store');
  return c.json({ lat: round(p.lat), lon: round(p.lon), timezone: p.timezone });
});

/** The weather now near a place, for the site's sky and colours. `weather` is null when it is not known. */
publicRoutes.get('/weather', async (c) => {
  const app = c.get('app');
  if (!(await limitPublic(app, c, 'weather', 20))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const num = (max: number) => z.string().regex(/^-?\d{1,3}(\.\d{1,6})?$/).transform(Number).refine((n) => Math.abs(n) <= max);
  const p = z.object({ lat: num(90), lon: num(180) }).safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid location' }, 400);
  const weather = await currentWeather(app, p.data.lat, p.data.lon);
  c.header('cache-control', 'private, max-age=300');
  return c.json({ weather });
});

publicRoutes.get('/visa', async (c) => {
  const app = c.get('app');
  const cfg = await loadVisaSetup(app);
  const checkReady = cfg.enabled && cfg.tamreer.enabled && cfg.tamreer.publicCheck && (await hasTamreerCredentials(app.db));
  c.header('cache-control', 'public, max-age=60');
  const canSend = !!(await requestNumber(app, cfg));
  return c.json({ ...publicVisaInfo(cfg, checkReady), global: publicGlobalVisa(cfg.global, canSend), general: publicGeneralServices(cfg.general, canSend) });
});

/** Instant visa check through Tamreer (Muqeem). Each check is billed, so it is tightly limited. */
const SAME_NUMBER_PER_DAY = 6;
const CheckExtras = z.object({
  consent: z.literal(true, 'Please confirm you may check this visa'),
  website: z.string().max(0).optional(),
  locale: z.enum(['en', 'ar']).default('en'),
});

/** Sent when somebody starts on the check form: signs in to Tamreer and loads the report's fonts while they type. */
publicRoutes.post('/visa/check/ready', async (c) => {
  const app = c.get('app');
  const { enabled, tamreer: t } = await loadVisaSetup(app);
  if (enabled && t.enabled && t.publicCheck && (await limitPublic(app, c, 'visa-ready', 6))) {
    app.defer(tamreerReady(app, t));
    if (t.publicReport) app.defer(warmPdf());
  }
  return c.body(null, 204);
});

publicRoutes.post('/visa/check', async (c) => {
  const app = c.get('app');
  c.header('cache-control', 'no-store');
  const cfg = await loadVisaSetup(app);
  const t = cfg.tamreer;
  if (!cfg.enabled || !t.enabled || !t.publicCheck) return c.json({ error: 'Visa checks are not available on the site' }, 404);
  if (!(await limitPublic(app, c, 'visa-check', 6))) return c.json({ error: 'Too many checks, please wait a minute.' }, 429);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
  const extras = CheckExtras.safeParse(body);
  const p = VisaCheckSchema.safeParse(body);
  if (!extras.success || !p.success) {
    const all = [...(extras.success ? [] : extras.error.issues), ...(p.success ? [] : p.error.issues)];
    return c.json({ error: 'Please check the form', issues: all.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  }
  const ipHash = await hashIp(clientIp(c), app.env.IP_HASH_SALT);
  if (!(await rateLimitAllow(app, `pub:visa-check-h:${ipHash}`, t.perVisitorPerHour, 3600))) return c.json({ error: 'You have reached the number of checks allowed per hour. Please try again later or ask our team.' }, 429);
  // the answer holds personal details: nobody gets to guess the second detail of a number, from however many addresses
  const numberHash = await hashIp(`${p.data.kind}|${p.data.base}|${p.data.number}`, app.env.IP_HASH_SALT);
  if (!(await rateLimitAllow(app, `pub:visa-check-n:${numberHash}`, SAME_NUMBER_PER_DAY, 86400))) return c.json({ error: 'This number has been checked too many times today. Please try again tomorrow or ask our team.' }, 429);
  const out = await tamreerCheck(app, t, p.data, { source: 'site', ipHash });
  if (!out.ok) {
    if (out.error.kind === 'invalid') return c.json({ error: 'The details were not accepted. Please check them and try again.' }, 400);
    return c.json({ error: 'Visa checks are not available right now. Please try again later or ask our team.' }, 503);
  }
  const full = t.publicReport ? await makeReport(app, out, t.environment) : null;
  const number = full ? await requestNumber(app, cfg) : '';
  return c.json({ ok: true, result: publicTamreerResult(out.result), ...full, ...(full && number ? { help: whatsappUrl(number, reportHelpMessage(full.report, extras.data.locale)) } : null) });
});

/** The PDF of a report. The sealed copy comes in the body, so no personal detail ends up in an address or a log. */
publicRoutes.post('/visa/report', async (c) => {
  const app = c.get('app');
  c.header('cache-control', 'no-store');
  if (!(await limitPublic(app, c, 'visa-report', 10))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const p = z.object({ code: z.string().min(1).max(40_000) }).safeParse(await c.req.json().catch(() => undefined));
  const report = p.success ? await openReport(app, p.data.code) : null;
  if (!report) return c.json({ error: 'This report has expired. Please check the visa again.' }, 410);
  return sendPdf(c, await (await pdfDocs()).visaReportPdf(report), `GraceLink-visa-report-${report.reference}`);
});

publicRoutes.post('/visa/request', async (c) => {
  const app = c.get('app');
  if (!(await limitPublic(app, c, 'visa', 10))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
  const p = VisaRequestSchema.safeParse(body);
  if (!p.success) return c.json({ error: 'Please check the form', issues: p.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  const r = p.data;
  const cfg = await loadVisaSetup(app);
  const service = cfg.enabled ? cfg.services.find((s) => s.active && s.id === r.service) : undefined;
  if (!service) return c.json({ error: 'This service is not available right now' }, 404);
  const contacts = (await getContent(app.db, 'contacts')) as { whatsapp?: string };
  const reference = 'VS' + shortId('').toUpperCase();
  let url: string;
  try { url = whatsappUrl(cfg.whatsapp || contacts.whatsapp || '', visaMessage(service, r, reference)); }
  catch { return c.json({ error: 'Visa requests are not available right now' }, 503); }
  await app.db.run('INSERT INTO visa_requests(id,reference,service_id,service_name,name,phone,iqama_masked,nationality,duration_months,travel_date,notes,locale,status,ip_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    shortId('v'), reference, service.id, service.name.en || service.id, r.name, r.phone, maskIqama(r.iqama) || null, r.nationality || null,
    service.ask_duration ? r.duration_months : null, r.travel_date || null, r.notes || null, r.locale, 'new', await hashIp(clientIp(c), app.env.IP_HASH_SALT), now());
  logVisit(app, c, { kind: 'request', path: '/services/', detail: reference, locale: r.locale });
  c.header('cache-control', 'no-store');
  return c.json({ ok: true, reference, whatsappUrl: url });
});

/** An application for a visa to any country: stored, then handed to the team on WhatsApp. */
publicRoutes.post('/visa/apply', async (c) => {
  const app = c.get('app');
  c.header('cache-control', 'no-store');
  if (!(await limitPublic(app, c, 'visa', 10))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const f = await readForm(c, GlobalVisaRequestSchema);
  if ('bad' in f) return f.bad;
  const r = f.data;
  // a day's grace for time zones
  if (r.arrival < new Date(now() - 86400_000).toISOString().slice(0, 10)) return c.json({ error: 'Please check the form', issues: [{ path: 'arrival', message: 'The arrival date is in the past' }] }, 400);
  const cfg = await loadVisaSetup(app);
  const number = await requestNumber(app, cfg);
  if (!cfg.global.enabled || !number) return c.json({ error: 'Visa applications are not available right now' }, 503);
  const product = r.product ? cfg.global.products.find((p) => p.active && p.id === r.product && offeredTo(p, r.passport, r.destination)) : undefined;
  if (r.product && !product) return c.json({ error: 'This visa is not available any more. Please choose again.' }, 404);
  const id = shortId('v'), reference = 'GV' + shortId('').toUpperCase();
  const what = `${countryName(r.destination, 'en')}: ${product ? product.name.en || product.id : PURPOSE_NAMES[r.purpose].en}`;
  await app.db.run('INSERT INTO visa_requests(id,reference,service_id,service_name,name,phone,nationality,travel_date,notes,locale,status,ip_hash,created_at,kind,destination,departure_date,email,travellers_count,travellers_enc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, reference, product?.id ?? r.purpose, what, r.name, r.phone, countryName(r.passport, 'en'), r.arrival, r.notes || null, r.locale, 'new', await hashIp(clientIp(c), app.env.IP_HASH_SALT), now(),
    'global', r.destination, r.departure || null, r.email || null, r.travellers.length, await encryptSecret(JSON.stringify(r.travellers), app.env.ENCRYPTION_KEY, visaTravellersAad(id)));
  logVisit(app, c, { kind: 'request', path: '/visa/', detail: reference, locale: r.locale });
  return c.json({ ok: true, reference, whatsappUrl: whatsappUrl(number, globalVisaMessage(r, product, reference)) });
});

/** A request for one of the team's general services. */
publicRoutes.post('/services/request', async (c) => {
  const app = c.get('app');
  c.header('cache-control', 'no-store');
  if (!(await limitPublic(app, c, 'visa', 10))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const f = await readForm(c, ServiceRequestSchema);
  if ('bad' in f) return f.bad;
  const r = f.data;
  const cfg = await loadVisaSetup(app);
  const service = cfg.general.find((s) => s.active && s.opens === 'request' && s.id === r.service);
  if (!service) return c.json({ error: 'This service is not available right now' }, 404);
  const number = await requestNumber(app, cfg);
  if (!number) return c.json({ error: 'Requests are not available right now' }, 503);
  const reference = 'SR' + shortId('').toUpperCase();
  await app.db.run('INSERT INTO visa_requests(id,reference,service_id,service_name,name,phone,notes,locale,status,ip_hash,created_at,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    shortId('v'), reference, service.id, service.name.en || service.id, r.name, r.phone, r.notes || null, r.locale, 'new', await hashIp(clientIp(c), app.env.IP_HASH_SALT), now(), 'general');
  logVisit(app, c, { kind: 'request', path: '/services/', detail: reference, locale: r.locale });
  return c.json({ ok: true, reference, whatsappUrl: whatsappUrl(number, serviceMessage(service, r, reference)) });
});

publicRoutes.get('/categories', async (c) => {
  const app = c.get('app');
  const rows = await listConnectors(app.db);
  const cats = [...new Set(rows.filter((r) => r.enabled).map((r) => r.category))];
  const s = await getSettings(app.db);
  c.header('cache-control', 'public, max-age=60');
  return c.json({ categories: CATEGORIES.filter((x) => cats.includes(x)), currencies: s.currencies, defaultCurrency: s.defaultCurrency, defaultOrigin: s.defaultOrigin });
});

/**
 * The payment logos the footer may show: only what a customer can really pay with, so none while online booking is off.
 * Stripe's payment page offers cards, Apple Pay and Google Pay; on LiteAPI's own payment form only cards are certain.
 */
publicRoutes.get('/pay-logos', async (c) => {
  const app = c.get('app');
  let logos: string[] = [];
  if ((await getSellSetup(app.db)).enabled) {
    if ((await stripeStatus(app)).ready) logos = ['visa', 'mastercard', 'applepay', 'googlepay'];
    else if (await supplierTakesCards(app)) logos = ['visa', 'mastercard'];
  }
  c.header('cache-control', 'public, max-age=120');
  return c.json({ logos });
});

/** Airport / city autocomplete: names from an open online list (English and Arabic, no account), with a local fallback. */
publicRoutes.get('/places', async (c) => {
  const app = c.get('app');
  if (!(await limitPublic(app, c, 'places', 120))) return c.json({ error: 'Too many requests' }, 429);
  const term = (c.req.query('q') || '').trim().slice(0, 50);
  const locale = c.req.query('locale') === 'ar' ? 'ar' : 'en';
  const types = c.req.query('types') === 'city' ? ['city'] : ['city', 'airport'];
  if (term.length < 2) return c.json({ places: [] });
  const key = `places:${locale}:${types.join(',')}:${term.toLowerCase()}`;
  const cached = await app.cache.get(key);
  if (cached) { c.header('cache-control', 'public, max-age=86400'); return c.json({ places: JSON.parse(cached) }); }
  let places: { code: string; name: string; city?: string; country?: string; type: string }[] = [];
  try {
    const u = new URL('https://autocomplete.travelpayouts.com/places2');
    u.searchParams.set('term', term);
    u.searchParams.set('locale', locale);
    for (const t of types) u.searchParams.append('types[]', t);
    const res = await fetch(u.toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const arr = (await res.json()) as any[];
      places = arr.slice(0, 10).map((p) => ({ code: p.code, name: p.name, city: p.city_name || p.name, country: p.country_name, type: p.type }));
    }
  } catch { /* fallback below */ }
  if (!places.length) {
    const t = term.toLowerCase();
    places = FALLBACK_PLACES.filter((p) => p.code.toLowerCase() === t || p.name.en.toLowerCase().includes(t) || p.name.ar.includes(term) || p.city.en.toLowerCase().includes(t))
      .slice(0, 10).map((p) => ({ code: p.code, name: p.name[locale], city: p.city[locale], country: p.country, type: p.type }));
  } else {
    app.defer(app.cache.put(key, JSON.stringify(places), 86400));
  }
  return c.json({ places });
});

/** Public CMS content (banners, routes, contacts, translations, widgets, seo). */
publicRoutes.get('/content', async (c) => {
  const app = c.get('app');
  const all: Record<string, unknown> = await getAllContent(app.db);
  for (const k of PRIVATE_CONTENT_KEYS) delete all[k];
  c.header('cache-control', 'public, max-age=120');
  return c.json(all);
});

/**
 * Outbound click: build the affiliate deep link server-side, log the click with a unique sub-ID, redirect.
 * GET /api/go/:searchId/:offerId
 */
publicRoutes.get('/go/:searchId/:offerId', async (c) => {
  const app = c.get('app');
  const site = app.env.PUBLIC_SITE_URL || '/';
  const at = await clickPlace(app, c);
  const fail = async (connectorId: string, error: string) => {
    await app.db.run('INSERT INTO clicks(id,sub_id,search_id,connector_id,offer_id,status,error,ip_hash,user_agent,created_at,country,ip,region,city) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      shortId('c'), shortId('gl'), c.req.param('searchId').slice(0, 40), connectorId, c.req.param('offerId').slice(0, 60), 'failed', error.slice(0, 500), await hashIp(clientIp(c), app.env.IP_HASH_SALT), (c.req.header('user-agent') || '').slice(0, 200), now(), at.country, at.ip, at.region, at.city);
    return c.redirect(`${site.replace(/\/$/, '')}/redirect-error/?reason=${encodeURIComponent(error.slice(0, 80))}`, 302);
  };
  if (!(await limitPublic(app, c, 'go', 60))) return c.text('Too many requests', 429);
  const searchId = c.req.param('searchId');
  const offerId = c.req.param('offerId');
  if (!/^[a-z0-9]{4,40}$/i.test(searchId) || !/^[a-z0-9]{4,60}$/i.test(offerId)) return fail('unknown', 'Invalid link');
  const stored = await loadStoredOffer(app, searchId, offerId);
  if (!stored) return fail('unknown', 'This price has expired, please search again');
  // sold by GraceLink itself: go to GraceLink's checkout (tours: the tour's own page), not to a partner
  if (stored.offer.direct) {
    const path = `${stored.query.locale === 'ar' ? '/ar' : ''}/${stored.offer.category === 'tours' ? 'tour' : 'checkout'}/`;
    c.header('cache-control', 'no-store');
    return c.redirect(`${site.replace(/\/$/, '')}${path}?s=${encodeURIComponent(searchId)}&o=${encodeURIComponent(offerId)}`, 302);
  }
  // GraceLink's own bookings: hand the choice to the team on WhatsApp (own fares and supplier offers
  // always; partner flights matched by a rule only when the traveller picked the WhatsApp option)
  const own = stored.offer.own_booking;
  if (own && (own.kind !== 'rule' || c.req.query('via') === 'whatsapp')) {
    const setup = await loadOwnBooking(app);
    if (own.kind !== 'team' && !setup.cfg.enabled) return fail(stored.offer.provider_id, 'Booking with the GraceLink team is not available right now');
    const clickId = shortId('c');
    const subId = shortId('gl');
    let url: string;
    try { url = whatsappUrl(setup.whatsapp, whatsappMessage(stored.offer, stored.query, leadReference(subId))); }
    catch (e) { return fail(stored.offer.provider_id, (e as Error).message); }
    const o = stored.offer;
    const q = stored.query;
    await app.db.run('INSERT INTO clicks(id,sub_id,search_id,connector_id,offer_id,category,route,price,currency,display_price,display_currency,target_host,status,ip_hash,user_agent,country,locale,created_at,channel,details,lead_status,ip,region,city) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      clickId, subId, searchId, o.provider_id, offerId, o.category, q.category === 'flights' ? `${q.origin}-${q.destination}` : (q.destination || q.location || null), o.price, o.currency, o.display_price ?? null, o.display_currency ?? null,
      'wa.me', 'redirected', await hashIp(clientIp(c), app.env.IP_HASH_SALT), (c.req.header('user-agent') || '').slice(0, 200), at.country, q.locale, now(),
      'whatsapp', JSON.stringify(leadDetails(o, q)), 'new', at.ip, at.region, at.city);
    logVisit(app, c, { kind: 'click', path: '/search/', detail: `WhatsApp ${leadReference(subId)}`, locale: q.locale });
    c.header('cache-control', 'no-store');
    c.header('referrer-policy', 'no-referrer');
    return c.redirect(url, 302);
  }
  const row = await getConnector(app.db, stored.offer.provider_id);
  if (!row || !row.enabled) return fail(stored.offer.provider_id, 'Partner is no longer available');
  const adapter = buildAdapter(row, undefined, app.env);
  const secrets = await loadSecrets(app, row.id);
  const ctx = makeContext(app, adapter, secrets);
  const clickId = shortId('c');
  const subId = shortId('gl');
  let url: string;
  try {
    url = await adapter.buildDeepLink(stored.offer, { subId, clickId, query: stored.query }, ctx);
    const host = new URL(url).hostname;
    const allowed = adapter.allowedRedirectHosts();
    if (new URL(url).protocol !== 'https:' || (allowed.length && !allowed.some((h) => host === h || host.endsWith('.' + h)))) throw new Error(`Redirect host ${host} not allowed`);
  } catch (e) {
    if (ctx.exchanges.length) app.defer(writeProviderLogs(app, searchId, ctx.exchanges.map((x) => ({ ...x, connector_id: row.id }))));
    return fail(row.id, (e as Error).message);
  }
  const o = stored.offer;
  const q = stored.query;
  await app.db.run('INSERT INTO clicks(id,sub_id,search_id,connector_id,offer_id,category,route,price,currency,display_price,display_currency,target_host,status,ip_hash,user_agent,country,locale,created_at,ip,region,city) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    clickId, subId, searchId, row.id, offerId, o.category, q.category === 'flights' ? `${q.origin}-${q.destination}` : (q.destination || q.location || null), o.price, o.currency, o.display_price ?? null, o.display_currency ?? null,
    new URL(url).hostname, 'redirected', await hashIp(clientIp(c), app.env.IP_HASH_SALT), (c.req.header('user-agent') || '').slice(0, 200), at.country, q.locale, now(), at.ip, at.region, at.city);
  logVisit(app, c, { kind: 'click', path: '/search/', detail: `${row.name}: ${q.category === 'flights' ? `${q.origin}-${q.destination}` : q.location || q.destination || ''}`, locale: q.locale });
  if (ctx.exchanges.length) app.defer(writeProviderLogs(app, searchId, ctx.exchanges.map((x) => ({ ...x, connector_id: row.id }))));
  c.header('cache-control', 'no-store');
  c.header('referrer-policy', 'no-referrer-when-downgrade');
  return c.redirect(url, 302);
});

/**
 * Conversion / commission postback: GET or POST /api/postback/:connectorId/:token
 * Parameter names are configured per connector (Admin → Connector → Postback).
 */
async function handlePostback(c: any) {
  const app: AppContext = c.get('app');
  const row = await getConnector(app.db, c.req.param('connectorId'));
  if (!row || !timingSafeEqual(row.postback_token, c.req.param('token') || '')) return c.json({ error: 'Not found' }, 404);
  const cfg = postbackConfig(row);
  if (!cfg.enabled) return c.json({ error: 'Postbacks are disabled for this connector' }, 403);
  if (!(await rateLimitAllow(app, `pb:${row.id}`, 600, 60))) return c.json({ error: 'Too many requests' }, 429);
  const params: Record<string, string> = { ...c.req.query() };
  if (c.req.method === 'POST') {
    const ct = c.req.header('content-type') || '';
    try {
      if (ct.includes('json')) Object.assign(params, Object.fromEntries(Object.entries(await c.req.json()).map(([k, v]) => [k, String(v)])));
      else Object.assign(params, Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)])));
    } catch { return c.json({ error: 'Invalid body' }, 400); }
  }
  const pick = (name: string) => (params[name] ?? '').toString().slice(0, 200);
  let subId = pick(cfg.params.subId);
  if (subId.includes('.')) subId = subId.split('.').pop()!; // "marker.subid" convention
  const externalId = pick(cfg.params.orderId) || `${subId}:${Date.now()}`;
  const num = (s: string) => { const n = Number(s.replace(/[^0-9.\-]/g, '')); return s && isFinite(n) ? n : null; };
  const rawStatus = pick(cfg.params.status).toLowerCase();
  const status = cfg.statusMap[rawStatus] ?? (['paid', 'confirmed', 'approved', 'success'].includes(rawStatus) ? 'confirmed' : ['cancelled', 'canceled', 'rejected', 'declined'].includes(rawStatus) ? 'cancelled' : 'pending');
  const click = subId ? await app.db.first<{ id: string }>('SELECT id FROM clicks WHERE sub_id=?', subId) : null;
  const t = now();
  await app.db.run(`INSERT INTO conversions(id,connector_id,click_id,sub_id,external_id,amount,commission,currency,status,raw,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(connector_id,external_id) DO UPDATE SET status=excluded.status, amount=COALESCE(excluded.amount,amount), commission=COALESCE(excluded.commission,commission), raw=excluded.raw, updated_at=excluded.updated_at`,
    shortId('v'), row.id, click?.id ?? null, subId || null, externalId, num(pick(cfg.params.amount)), num(pick(cfg.params.commission)), (pick(cfg.params.currency) || '').toUpperCase().slice(0, 3) || null, status, JSON.stringify(params).slice(0, 4000), t, t);
  return c.json({ ok: true, matched_click: !!click });
}
publicRoutes.get('/postback/:connectorId/:token', handlePostback);
publicRoutes.post('/postback/:connectorId/:token', handlePostback);
