/**
 * Search orchestrator: fan out to every enabled connector for a category in parallel,
 * skip slow/failing/rate-limited providers, merge + de-dupe, cache, and log.
 */
import {
  applyOwnRules, OwnBookingSchema, OwnFaresAdapter, OwnFaresSchema, type OwnBooking, type OwnFare,
  mergeOffers, maskHeaders, maskText, maskUrl, safeFetch, sha256Hex, HttpError, priceDirectOffers, publicOffer, type SellSetup,
  type AdapterContext, type ExchangeLog, type NormalizedOffer, type ProviderAdapter, type ProviderStatus, type SearchQuery, type SearchResponse,
} from '@gracelink/core';
import type { AppContext } from './platform';
import { adapterLimits, buildAdapter, getContent, getSettings, listConnectors, loadSecrets, now, type ConnectorRow, type Settings } from './repo';
import { shortId } from './security';
import { getSellSetup, sellVersion } from './selling';
import { stripeStatus } from './stripe';

const SEARCH_RESULT_TTL_MS = 6 * 3600_000;

export interface OwnSetup { cfg: OwnBooking; /** the number requests go to; empty = none is set */ whatsapp: string; fares: OwnFare[]; version: number }

/** GraceLink's own fares and WhatsApp rules (Admin → GraceLink fares). Invalid stored data = off. */
export async function loadOwnBooking(app: AppContext): Promise<OwnSetup> {
  const [cfgRaw, faresRaw, contacts, ver] = await Promise.all([
    getContent(app.db, 'own_booking'), getContent(app.db, 'own_fares'), getContent(app.db, 'contacts') as Promise<{ whatsapp?: string } | null>,
    app.db.first<{ v: number | null }>("SELECT MAX(updated_at) AS v FROM content WHERE key IN ('own_booking','own_fares')"),
  ]);
  const cfg = OwnBookingSchema.safeParse(cfgRaw);
  const fares = OwnFaresSchema.safeParse(faresRaw);
  const own = cfg.success ? cfg.data : OwnBookingSchema.parse({});
  const number = own.whatsapp || contacts?.whatsapp || '';
  return { cfg: own, whatsapp: number.replace(/\D/g, '').length >= 6 ? number : '', fares: fares.success ? fares.data : [], version: ver?.v ?? 0 };
}

export function allowPrivate(app: AppContext): boolean {
  return app.isDev && app.env.DEV_ALLOW_PRIVATE_NETWORK === 'true';
}

/** Build an AdapterContext whose fetch is SSRF-safe, limited, and records masked exchanges. */
export function makeContext(app: AppContext, adapter: ProviderAdapter, secrets: Record<string, string>, opts: { captureBodies?: boolean; signal?: AbortSignal; noBodies?: boolean; timeoutMs?: number } = {}): AdapterContext {
  const { maxBytes, retries } = adapterLimits(adapter);
  const exchanges: ExchangeLog[] = [];
  const ctx: AdapterContext = {
    secrets,
    cache: app.cache,
    exchanges,
    signal: opts.signal,
    async fetch(req, label = 'request') {
      const started = Date.now();
      const entry: ExchangeLog = {
        label, method: req.method, url: maskUrl(req.url, ctx.secrets),
        requestHeaders: maskHeaders(req.headers, ctx.secrets),
        // booking calls carry names and passport numbers: their bodies are never recorded
        requestBody: req.body && !opts.noBodies ? maskText(req.body, ctx.secrets).slice(0, 4000) : undefined,
        ms: 0,
      };
      exchanges.push(entry);
      try {
        const res = await safeFetch(req, { timeoutMs: opts.timeoutMs ?? adapter.timeoutMs, maxBytes, retries, allowPrivate: allowPrivate(app) });
        entry.status = res.status;
        entry.ms = res.ms;
        entry.bytes = res.bytes;
        entry.responseHeaders = maskHeaders(res.headers, ctx.secrets);
        entry.responseText = opts.noBodies ? undefined : maskText(opts.captureBodies ? res.text.slice(0, 300_000) : res.text.slice(0, 4000), ctx.secrets);
        return res;
      } catch (e) {
        entry.ms = Date.now() - started;
        entry.error = maskText((e as Error).message, ctx.secrets);
        throw e;
      }
    },
  };
  return ctx;
}

/** Fixed-window counter in D1; returns true when the call is allowed. */
export async function rateLimitAllow(app: AppContext, key: string, limit: number, perSeconds: number): Promise<boolean> {
  const window = Math.floor(Date.now() / (perSeconds * 1000));
  const k = `${key}:${window}`;
  const r = await app.db.first<{ count: number }>(
    'INSERT INTO rate_counters(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
    k, (window + 1) * perSeconds * 1000 + 60_000,
  );
  return (r?.count ?? 1) <= limit;
}

export function queryKey(q: SearchQuery): string {
  const { category, tripType, origin, destination, departDate, returnDate, legs, adults, children, infants, rooms, cabin, location, currency, locale } = q;
  // hotel rates can depend on the guest's country
  return JSON.stringify({ category, tripType, origin, destination, departDate, returnDate, legs, adults, children, infants, rooms, cabin, location, currency, locale, country: category === 'hotels' ? q.country : undefined });
}

export function routeOf(q: SearchQuery): string {
  if (q.category === 'flights' && q.origin && q.destination) return `${q.origin}-${q.destination}`;
  return (q.destination || q.location || '').toUpperCase().slice(0, 60);
}

interface ProviderRun {
  status: ProviderStatus;
  offers: NormalizedOffer[];
  exchanges: ExchangeLog[];
}

async function runProvider(app: AppContext, row: ConnectorRow, adapter: ProviderAdapter, q: SearchQuery, settings: Settings): Promise<ProviderRun> {
  const started = Date.now();
  const base = { provider_id: adapter.id, provider_name: adapter.name };
  const pKey = `p:${adapter.id}:v${row.version}:${await sha256Hex(queryKey(q))}`;
  const ttl = Math.min(adapter.cacheSeconds, 86400);
  if (ttl > 0) {
    const hit = await app.cache.get(pKey);
    if (hit) {
      const offers = JSON.parse(hit) as NormalizedOffer[];
      return { status: { ...base, status: 'cached', ms: Date.now() - started, count: offers.length }, offers, exchanges: [] };
    }
  }
  if (!(await rateLimitAllow(app, `out:${adapter.id}`, adapter.rateLimit.requests, adapter.rateLimit.perSeconds))) {
    return { status: { ...base, status: 'rate_limited', ms: 0, count: 0, error: 'Outbound rate limit reached' }, offers: [], exchanges: [] };
  }
  const ctrl = new AbortController();
  let ctx: AdapterContext | undefined;
  const budget = Math.min(settings.globalTimeoutMs, adapter.timeoutMs * 3 + 1000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const secrets = await loadSecrets(app, adapter.id);
    ctx = makeContext(app, adapter, secrets, { signal: ctrl.signal });
    const work = (async () => adapter.normalize(await adapter.search(q, ctx!), q))();
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => { ctrl.abort(); rej(new HttpError(`Provider exceeded ${budget} ms`)); }, budget); });
    const n = await Promise.race([work, timeout]);
    if (n.providerError && n.offers.length === 0) throw new HttpError(`Provider error: ${n.providerError}`);
    if (ttl > 0 && n.offers.length) app.defer(app.cache.put(pKey, JSON.stringify(n.offers), ttl));
    return { status: { ...base, status: 'ok', ms: Date.now() - started, count: n.offers.length }, offers: n.offers, exchanges: ctx.exchanges };
  } catch (e) {
    const msg = maskText((e as Error).message, ctx?.secrets ?? {});
    return { status: { ...base, status: /exceeded|Timed out/.test(msg) ? 'timeout' : 'error', ms: Date.now() - started, count: 0, error: msg.slice(0, 300) }, offers: [], exchanges: ctx?.exchanges ?? [] };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function enabledAdapters(app: AppContext, category: string): Promise<{ row: ConnectorRow; adapter: ProviderAdapter }[]> {
  const rows = (await listConnectors(app.db)).filter((r) => r.enabled && r.category === category);
  const out: { row: ConnectorRow; adapter: ProviderAdapter }[] = [];
  for (const row of rows) {
    try { out.push({ row, adapter: buildAdapter(row, undefined, app.env) }); } catch { /* invalid stored definition: skip */ }
  }
  return out;
}

/** GraceLink's own fares: local data, no network, no cache (edits show at once). */
async function runOwnFares(adapter: OwnFaresAdapter, q: SearchQuery): Promise<ProviderRun> {
  const started = Date.now();
  const n = adapter.normalize(await adapter.search(), q);
  return { status: { provider_id: adapter.id, provider_name: adapter.name, status: 'ok', ms: Date.now() - started, count: n.offers.length }, offers: n.offers, exchanges: [] };
}

interface Merged { offers: NormalizedOffer[]; all: NormalizedOffer[]; providers: ProviderStatus[]; /** partners' own live results for this search */ links: NormalizedOffer[] }
interface SearchSetup { settings: Settings; own: OwnSetup; sell: SellSetup; /** GraceLink's own Stripe account is ready */ ownPayments: boolean }

/** `onPartial` is called with what is there so far each time a provider answers while others are still busy. */
async function searchOnce(app: AppContext, q: SearchQuery, searchId: string, { settings, own, sell, ownPayments }: SearchSetup, onPartial?: (m: Merged) => void): Promise<Merged> {
  const adapters = await enabledAdapters(app, q.category);
  const providers: ProviderStatus[] = [];
  const runs: Promise<ProviderRun>[] = [];
  const links: NormalizedOffer[] = [];
  for (const { row, adapter } of adapters) {
    if (!adapter.supports(q)) { providers.push({ provider_id: adapter.id, provider_name: adapter.name, status: 'skipped', ms: 0, count: 0, error: 'Does not serve this search/market' }); continue; }
    const link = adapter.liveLink?.(q);
    if (link) links.push(link);
    runs.push(runProvider(app, row, adapter, q, settings));
  }
  const ownAdapter = own.cfg.enabled && q.category === 'flights' && own.fares.some((f) => f.active) ? new OwnFaresAdapter(own.fares) : null;
  if (ownAdapter) runs.push(runOwnFares(ownAdapter, q));
  const priority = Object.fromEntries([...adapters.map(({ adapter }) => [adapter.id, adapter.priority]), ...(ownAdapter ? [[ownAdapter.id, ownAdapter.priority]] : [])]);
  const merge = (rs: ProviderRun[]): Merged => ({
    offers: mergeOffers(rs.map((r) => r.offers), { displayCurrency: q.currency, rates: settings.rates, priority, ordering: settings.providerOrdering }).slice(0, settings.maxResults),
    all: [...rs.flatMap((r) => r.offers), ...links], providers: [...providers, ...rs.map((r) => r.status)], links,
  });
  const done: ProviderRun[] = [];
  const settled = await Promise.all(runs.map(async (run) => {
    const raw = await run;
    // directly bookable offers get GraceLink's selling price; what cannot be paid on the site is booked on WhatsApp
    const sellable = priceDirectOffers(raw.offers, sell, q, ownPayments, !!own.whatsapp);
    // the count next to a partner's name is what the traveller can see, not what was found and then left out
    const r = { ...raw, status: { ...raw.status, count: raw.status.count - (raw.offers.length - sellable.length) }, offers: applyOwnRules(sellable, q, own.cfg) };
    done.push(r);
    if (onPartial && r.offers.length && done.length < runs.length) onPartial(merge(done));
    return r;
  }));
  const logs = settled.flatMap((r) => r.exchanges.map((ex) => ({ ...ex, connector_id: r.status.provider_id })));
  if (logs.length) app.defer(writeProviderLogs(app, searchId, logs, settings.logResponseBodies));
  return merge(settled);
}

export async function writeProviderLogs(app: AppContext, searchId: string | null, logs: (ExchangeLog & { connector_id: string })[], bodies = true) {
  await app.db.batch(logs.map((l) => ({
    sql: 'INSERT INTO provider_logs(connector_id,search_id,label,method,url,request_headers,request_body,status,duration_ms,response_bytes,response_snippet,error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    params: [l.connector_id, searchId, l.label, l.method, l.url, JSON.stringify(l.requestHeaders), bodies ? (l.requestBody ?? null) : null, l.status ?? null, l.ms, l.bytes ?? null, bodies ? (l.responseText ?? '').slice(0, 4000) : null, l.error ?? null, now()],
  })));
}

/** What leaves the server (and the shared cache) never carries supplier cost or supplier ids. */
function publicResponse(r: SearchResponse): SearchResponse {
  const out = { ...r, offers: r.offers.map(publicOffer), legs: r.legs?.map((l) => ({ ...l, offers: l.offers.map(publicOffer) })) };
  if (!out.legs) delete out.legs;
  return out;
}

/** Offers kept server-side for click redirects and checkout (deep links are built only on click). */
async function storeOffers(app: AppContext, searchId: string, q: SearchQuery, all: NormalizedOffer[], shown: NormalizedOffer[]) {
  const byId: Record<string, NormalizedOffer> = {};
  for (const o of [...all, ...shown]) byId[o.id] = o;
  await app.db.run('INSERT INTO search_results(search_id,payload,expires_at) VALUES(?,?,?) ON CONFLICT(search_id) DO UPDATE SET payload=excluded.payload, expires_at=excluded.expires_at',
    searchId, JSON.stringify({ query: q, offers: byId }), now() + SEARCH_RESULT_TTL_MS);
}

/** `onPartial` receives results early, while slower providers are still answering (never after the final result). */
export async function runSearch(app: AppContext, q: SearchQuery, onPartial?: (r: SearchResponse) => void): Promise<SearchResponse> {
  const [settings, own, sell, stripe, connectors] = await Promise.all([getSettings(app.db), loadOwnBooking(app), getSellSetup(app.db), stripeStatus(app), listConnectors(app.db)]);
  const setup: SearchSetup = { settings, own, sell, ownPayments: stripe.ready };
  const live = connectors.filter((r) => r.enabled && r.category === q.category).map((r) => `${r.id}:${r.version}`).sort().join(',');
  const started = Date.now();
  // own fares/rules, pricing and connector versions are part of the key, so admin edits show without waiting for the cache
  const cacheKey = `s:${await sha256Hex(queryKey(q) + '|own:' + own.version + '|sell:' + (await sellVersion(sell)) + '|pay:' + stripe.ready + '|wa:' + !!own.whatsapp + '|with:' + live)}`;
  const hit = settings.searchCacheSeconds > 0 ? await app.cache.get(cacheKey) : null;
  let resp: SearchResponse | undefined;
  let all: NormalizedOffer[] = [];
  if (hit) {
    resp = { ...(JSON.parse(hit) as SearchResponse), cached: true };
    const stored = await app.db.first<{ search_id: string }>('SELECT search_id FROM search_results WHERE search_id=? AND expires_at>?', resp.search_id, now());
    if (!stored) resp = undefined; // results for redirects expired; search again
  }
  if (!resp) {
    const searchId = shortId('s');
    if (q.tripType === 'multi' && q.legs?.length) {
      const legs = await Promise.all(q.legs.map(async (leg) => {
        const lq: SearchQuery = { ...q, tripType: 'oneway', origin: leg.origin, destination: leg.destination, departDate: leg.date, returnDate: undefined, legs: undefined };
        return { leg, r: await searchOnce(app, lq, searchId, setup) };
      }));
      const providers = new Map<string, ProviderStatus>();
      for (const l of legs) for (const p of l.r.providers) {
        const e = providers.get(p.provider_id);
        providers.set(p.provider_id, e ? { ...e, count: e.count + p.count, ms: Math.max(e.ms, p.ms), status: e.status === 'ok' || e.status === 'cached' ? e.status : p.status } : p);
      }
      all = legs.flatMap((l) => l.r.all);
      resp = { search_id: searchId, query: q, offers: legs.flatMap((l) => l.r.offers), legs: legs.map((l) => ({ leg: l.leg, offers: l.r.offers })), providers: [...providers.values()], currency: q.currency, cached: false };
    } else {
      const respOf = (m: Merged): SearchResponse => ({ search_id: searchId, query: q, offers: m.offers, providers: m.providers, currency: q.currency, cached: false, ...(m.links.length ? { live_links: m.links.map((l) => ({ provider_id: l.provider_id, provider_name: l.provider_name, offer_id: l.id })) } : {}) });
      // early results are stored before they are shown, so their buttons work at once; one at a time, newest last
      let early: Promise<void> = Promise.resolve();
      const r = await searchOnce(app, q, searchId, setup, onPartial && ((m) => {
        early = early.then(async () => { await storeOffers(app, searchId, q, m.all, m.offers); onPartial(publicResponse(respOf(m))); }).catch((e) => console.error('early results failed', e));
      }));
      await early;
      all = r.all;
      resp = respOf(r);
    }
    await storeOffers(app, searchId, q, all, resp.offers);
    resp = publicResponse(resp);
    const anyOk = resp.providers.some((p) => p.status === 'ok' || p.status === 'cached');
    if (settings.searchCacheSeconds > 0 && anyOk) app.defer(app.cache.put(cacheKey, JSON.stringify(resp), Math.min(settings.searchCacheSeconds, SEARCH_RESULT_TTL_MS / 1000 - 600)));
  }
  const final = resp;
  const searchRowId = shortId('q');
  app.defer(app.db.run('INSERT INTO searches(id,category,route,depart_date,params,result_count,providers,duration_ms,cached,currency,locale,country,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    searchRowId, q.category, routeOf(q), q.departDate ?? null, queryKey(q), final.offers.length, JSON.stringify(final.providers), Date.now() - started, final.cached ? 1 : 0, q.currency, q.locale, q.country ?? null, now()));
  return final;
}

export async function loadStoredOffer(app: AppContext, searchId: string, offerId: string): Promise<{ query: SearchQuery; offer: NormalizedOffer } | null> {
  const r = await app.db.first<{ payload: string }>('SELECT payload FROM search_results WHERE search_id=? AND expires_at>?', searchId, now());
  if (!r) return null;
  const p = JSON.parse(r.payload) as { query: SearchQuery; offers: Record<string, NormalizedOffer> };
  const offer = p.offers[offerId];
  return offer ? { query: p.query, offer } : null;
}
