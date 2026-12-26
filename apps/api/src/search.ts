/**
 * Search orchestrator: fan out to every enabled connector for a category in parallel,
 * skip slow/failing/rate-limited providers, merge + de-dupe, cache, and log.
 */
import {
  airlineLooks, applyOwnRules, cityOf, OwnBookingSchema, OwnFaresAdapter, OwnFaresSchema, type OwnBooking, type OwnFare,
  mergeOffers, maskHeaders, maskText, maskUrl, safeFetch, sha256Hex, HttpError, priceDirectOffers, publicOffer, type SellSetup,
  type AdapterContext, type ExchangeLog, type NormalizedOffer, type ProviderAdapter, type ProviderStatus, type RawResult, type SearchQuery, type SearchResponse,
} from '@gracelink/core';
import type { AppContext } from './platform';
import { exchangeStatus } from './exchange';
import { adapterLimits, buildAdapter, getContent, getSettings, listConnectors, loadSecrets, now, type ConnectorRow, type Settings } from './repo';
import { shortId } from './security';
import { getSellSetup, sellVersion } from './selling';
import { stripeStatus } from './stripe';

const SEARCH_RESULT_TTL_MS = 6 * 3600_000;
/** how long a finished search waits for the results page of the visitor who started it */
const SHARED_MS = 30_000;
/** at most this many searches are kept running or waiting before their results page has asked for them */
export const MAX_SHARED = 200;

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

const startedAt = new WeakMap<ExchangeLog, number>();
/** A request that was still open when its search ended is logged as what it is: not answered in time, or not needed any more. */
const closed = (ex: ExchangeLog): ExchangeLog => {
  if (ex.status !== undefined || ex.error) return ex;
  return { ...ex, ms: Date.now() - (startedAt.get(ex) ?? Date.now()), ...(ex.unneeded ? { note: 'not needed any more' } : { error: 'No answer before the search was over' }) };
};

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
      startedAt.set(entry, started);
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
  const { category, tripType, origin, destination, departDate, returnDate, legs, adults, children, infants, childAges, infantAges, roomGuests, rooms, cabin, location, currency, locale } = q;
  // hotel rates can depend on the guest's country
  return JSON.stringify({ category, tripType, origin, destination, departDate, returnDate, legs, adults, children, infants, childAges, infantAges, roomGuests, rooms, cabin, location, currency, locale, country: category === 'hotels' ? q.country : undefined });
}

export function routeOf(q: SearchQuery): string {
  if (q.category === 'flights' && q.origin && q.destination) return `${q.origin}-${q.destination}`;
  return (q.destination || q.location || '').toUpperCase().slice(0, 60);
}

interface ProviderRun {
  status: ProviderStatus;
  offers: NormalizedOffer[];
  exchanges: ExchangeLog[];
  /** its answer broke off: shown, but not kept for the next visitor */
  incomplete?: boolean;
}

/** `onBatch` is called each time the provider has sent more, with a function that works out what is there so far. */
async function runProvider(app: AppContext, row: ConnectorRow, adapter: ProviderAdapter, q: SearchQuery, settings: Settings, onBatch?: (soFar: () => ProviderRun) => void): Promise<ProviderRun> {
  const started = Date.now();
  const base = { provider_id: adapter.id, provider_name: adapter.publicName ?? adapter.name };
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
  let got: RawResult | undefined, over = false;
  const soFar = (status: 'searching' | 'ok' = 'searching'): ProviderRun => {
    const offers = got ? adapter.normalize(got, q).offers : [];
    return { status: { ...base, status, ms: Date.now() - started, count: offers.length }, offers, exchanges: ctx?.exchanges ?? [], incomplete: true };
  };
  try {
    const secrets = await loadSecrets(app, adapter.id);
    ctx = makeContext(app, adapter, secrets, { signal: ctrl.signal });
    const work = (async () => {
      const raw = await adapter.search(q, ctx!, onBatch && ((r) => { if (!over) { got = r; onBatch(() => soFar()); } }));
      return { ...adapter.normalize(raw, q), incomplete: raw.incomplete };
    })();
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => { ctrl.abort(); rej(new HttpError(`Provider exceeded ${budget} ms`)); }, budget); });
    const n = await Promise.race([work, timeout]);
    if (n.providerError && n.offers.length === 0) throw new HttpError(`Provider error: ${n.providerError}`);
    if (ttl > 0 && n.offers.length && !n.incomplete) app.defer(app.cache.put(pKey, JSON.stringify(n.offers), ttl));
    return { status: { ...base, status: 'ok', ms: Date.now() - started, count: n.offers.length }, offers: n.offers, exchanges: ctx.exchanges, incomplete: n.incomplete };
  } catch (e) {
    try {
      const early = soFar('ok');
      if (early.offers.length) return early; // out of time, but some results had come
    } catch { /* what had come cannot be read */ }
    const msg = maskText((e as Error).message, ctx?.secrets ?? {});
    return { status: { ...base, status: /exceeded|Timed out/.test(msg) ? 'timeout' : 'error', ms: Date.now() - started, count: 0, error: adapter.publicName ? 'Not available right now' : msg.slice(0, 300) }, offers: [], exchanges: ctx?.exchanges ?? [] };
  } finally {
    over = true;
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

interface Merged { offers: NormalizedOffer[]; all: NormalizedOffer[]; providers: ProviderStatus[]; incomplete: boolean }
interface SearchSetup { settings: Settings; adapters: Awaited<ReturnType<typeof enabledAdapters>>; own: OwnSetup; sell: SellSetup; /** GraceLink's own Stripe account is ready */ ownPayments: false | 'test' | 'live' }

/** `onChange` is called each time there is something new while providers are still busy, with a function that merges what is there now. */
async function searchOnce(app: AppContext, q: SearchQuery, searchId: string, { settings, adapters, own, sell, ownPayments }: SearchSetup, onChange?: (now: () => Merged) => void): Promise<Merged> {
  const skipped: ProviderStatus[] = [];
  const jobs: { adapter: Pick<ProviderAdapter, 'id' | 'name' | 'publicName' | 'priority'>; run: (onBatch?: (soFar: () => ProviderRun) => void) => Promise<ProviderRun> }[] = [];
  for (const { row, adapter } of adapters) {
    if (!adapter.supports(q)) { skipped.push({ provider_id: adapter.id, provider_name: adapter.publicName ?? adapter.name, status: 'skipped', ms: 0, count: 0, error: 'Does not serve this search/market' }); continue; }
    jobs.push({ adapter, run: (onBatch) => runProvider(app, row, adapter, q, settings, onBatch) });
  }
  if (own.cfg.enabled && q.category === 'flights' && own.fares.some((f) => f.active)) {
    const adapter = new OwnFaresAdapter(own.fares);
    jobs.push({ adapter, run: () => runOwnFares(adapter, q) });
  }
  const priority = Object.fromEntries(jobs.map(({ adapter }) => [adapter.id, adapter.priority]));
  const merge = (rs: ProviderRun[]): Merged => ({
    offers: mergeOffers(rs.map((r) => r.offers), { displayCurrency: q.currency, rates: settings.rates, priority, ordering: settings.providerOrdering }).slice(0, settings.maxResults),
    all: rs.flatMap((r) => r.offers), providers: [...skipped, ...rs.map((r) => r.status)], incomplete: rs.some((r) => r.incomplete),
  });
  const sellable = (raw: ProviderRun): ProviderRun => {
    // directly bookable offers get GraceLink's selling price; what cannot be paid on the site is booked on WhatsApp
    const offers = priceDirectOffers(raw.offers, sell, q, ownPayments, !!own.whatsapp);
    // the count next to a partner's name is what the traveller can see, not what was found and then left out
    return { ...raw, status: { ...raw.status, count: raw.status.count - (raw.offers.length - offers.length) }, offers: applyOwnRules(offers, q, own.cfg) };
  };
  // the newest state of each provider, worked out only when it is about to be shown
  const state: (() => ProviderRun)[] = jobs.map(({ adapter }) => () => ({ status: { provider_id: adapter.id, provider_name: adapter.publicName ?? adapter.name, status: 'searching', ms: 0, count: 0 }, offers: [], exchanges: [] }));
  const now = () => merge(state.map((get) => get()));
  let busy = jobs.length;
  const settled = await Promise.all(jobs.map(async ({ run }, i) => {
    const r = sellable(await run(onChange && ((soFar) => {
      let done: ProviderRun | undefined;
      state[i] = () => (done ??= sellable(soFar()));
      onChange(now);
    })));
    state[i] = () => r;
    if (--busy && r.offers.length) onChange?.(now);
    return r;
  }));
  const logs = settled.flatMap((r) => r.exchanges.map((ex) => ({ ...closed(ex), connector_id: r.status.provider_id })));
  if (logs.length) app.defer(writeProviderLogs(app, searchId, logs, settings.logResponseBodies));
  return merge(settled);
}

export async function writeProviderLogs(app: AppContext, searchId: string | null, logs: (ExchangeLog & { connector_id: string })[], bodies = true) {
  await app.db.batch(logs.map((l) => ({
    sql: 'INSERT INTO provider_logs(connector_id,search_id,label,method,url,request_headers,request_body,status,duration_ms,response_bytes,response_snippet,error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    params: [l.connector_id, searchId, l.note ? `${l.label} (${l.note})` : l.label, l.method, l.url, JSON.stringify(l.requestHeaders), bodies ? (l.requestBody ?? null) : null, l.status ?? null, l.ms, l.bytes ?? null, bodies ? (l.responseText ?? '').slice(0, 4000) : null, l.error ?? null, now()],
  })));
}

/** What leaves the server (and the shared cache) never carries supplier cost or supplier ids. */
function publicResponse(r: SearchResponse): SearchResponse {
  const out = { ...r, offers: r.offers.map(publicOffer), legs: r.legs?.map((l) => ({ ...l, offers: l.offers.map(publicOffer) })) };
  if (!out.legs) delete out.legs;
  return r.query.category === 'flights' ? { ...out, ...ticketDetails(out.offers, r.query.locale === 'ar' ? 'ar' : 'en') } : out;
}

/** For the boarding passes: the colours of the airlines in these offers, and the cities of their airports. */
function ticketDetails(offers: NormalizedOffer[], locale: 'en' | 'ar') {
  const cities: Record<string, string> = {};
  for (const o of offers) {
    for (const code of [o.origin, o.destination, ...`${o.stop_airports ?? ''},${o.return_stop_airports ?? ''}`.split(',').map((x) => x.trim())]) {
      const city = code && !cities[code] && cityOf(code, locale);
      if (city) cities[code] = city;
    }
  }
  return { airlines: airlineLooks(offers), cities };
}

/** Offers kept server-side for click redirects and checkout (deep links are built only on click). */
async function storeOffers(app: AppContext, searchId: string, q: SearchQuery, offers: Record<string, NormalizedOffer>) {
  await app.db.run('INSERT INTO search_results(search_id,payload,expires_at) VALUES(?,?,?) ON CONFLICT(search_id) DO UPDATE SET payload=excluded.payload, expires_at=excluded.expires_at',
    searchId, JSON.stringify({ query: q, offers }), now() + SEARCH_RESULT_TTL_MS);
}

/**
 * Runs `job` for the newest state: at once, then after a pause that grows each time, as every update makes the page
 * draw its list again. `job` says whether it had something to show. Nothing runs any more once `stop` has resolved.
 */
function paced(job: () => Promise<boolean>): { changed(): void; stop(): Promise<void> } {
  let pause = 500, waiting = false, stopped = false;
  let running: Promise<void> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => { running = undefined; if (waiting && !stopped) run(); };
  const run = () => {
    waiting = false;
    running = job().catch((e) => { console.error('early results failed', e); return false; }).then((shown) => {
      if (stopped) return;
      if (!shown) return next();
      timer = setTimeout(next, pause);
      pause = Math.min(pause * 1.5, 2500);
    });
  };
  return {
    changed() { waiting = true; if (!running && !stopped) run(); },
    async stop() { stopped = true; if (timer) clearTimeout(timer); await running; },
  };
}

/** Asks all partners, or takes the result from the cache. `onPartial` gets what is there so far while partners are still searching. */
async function findOffers(app: AppContext, q: SearchQuery, onPartial?: (r: SearchResponse) => void): Promise<SearchResponse> {
  const [settings, own, sell, stripe, adapters] = await Promise.all([getSettings(app.db), loadOwnBooking(app), getSellSetup(app.db), stripeStatus(app), enabledAdapters(app, q.category)]);
  if (settings.autoRates) settings.rates = (await exchangeStatus(app.db, settings)).rates;
  const setup: SearchSetup = { settings, adapters, own, sell, ownPayments: stripe.ready && stripe.mode || false };
  // a multi-city trip is one search for each flight
  const legs = q.tripType === 'multi' && q.legs?.length ? q.legs : undefined;
  const queries: SearchQuery[] = legs ? legs.map((leg) => ({ ...q, tripType: 'oneway', origin: leg.origin, destination: leg.destination, departDate: leg.date, returnDate: undefined, legs: undefined })) : [q];
  // the partners that serve this visitor (some only sell in certain countries), own fares/rules, pricing and connector
  // versions are part of the key, so admin edits show without waiting for the cache
  const live = adapters.filter(({ adapter }) => queries.some((lq) => adapter.supports(lq))).map(({ row }) => `${row.id}:${row.version}`).sort().join(',');
  const cacheKey = `s:${await sha256Hex(queryKey(q) + '|fx:' + JSON.stringify(settings.rates) + '|own:' + own.version + '|sell:' + (await sellVersion(sell)) + '|pay:v2:' + setup.ownPayments + '|wa:' + !!own.whatsapp + '|with:' + live)}`;
  const hit = settings.searchCacheSeconds > 0 ? await app.cache.get(cacheKey) : null;
  if (hit) {
    const kept = JSON.parse(hit) as SearchResponse;
    // without the stored offers its buttons would not work any more: then search again
    if (await app.db.first('SELECT search_id FROM search_results WHERE search_id=? AND expires_at>?', kept.search_id, now())) return { ...kept, cached: true };
  }
  const searchId = shortId('s');
  const responseOf = (parts: Merged[]): SearchResponse => {
    const providers = new Map<string, ProviderStatus>();
    for (const p of parts.flatMap((x) => x.providers)) {
      const e = providers.get(p.provider_id);
      providers.set(p.provider_id, e ? { ...e, count: e.count + p.count, ms: Math.max(e.ms, p.ms), status: e.status === 'ok' || e.status === 'cached' ? e.status : p.status } : p);
    }
    return {
      search_id: searchId, query: q, offers: parts.flatMap((p) => p.offers), ...(legs ? { legs: legs.map((leg, i) => ({ leg, offers: parts[i].offers })) } : {}),
      providers: [...providers.values()], currency: q.currency, cached: false,
    };
  };
  // everything that was ever shown stays stored, so no button stops working when a later list leaves its offer out
  const stored: Record<string, NormalizedOffer> = {};
  const store = (parts: Merged[]) => {
    for (const o of parts.flatMap((p) => [...p.all, ...p.offers])) stored[o.id] = o;
    return storeOffers(app, searchId, q, stored);
  };
  const states: (() => Merged)[] = queries.map(() => () => ({ offers: [], all: [], providers: [], incomplete: true }));
  const early = onPartial && paced(async () => {
    const parts = states.map((get) => get());
    if (!parts.some((p) => p.offers.length)) return false;
    await store(parts); // before they are shown, so that their buttons work at once
    onPartial(publicResponse(responseOf(parts)));
    return true;
  });
  let busy = queries.length;
  const parts = await Promise.all(queries.map(async (lq, i) => {
    const r = await searchOnce(app, lq, searchId, setup, early && ((get) => { states[i] = get; early.changed(); }));
    states[i] = () => r;
    if (--busy) early?.changed();
    return r;
  })).finally(() => early?.stop());
  await store(parts);
  const resp = publicResponse(responseOf(parts));
  const good = !parts.some((p) => p.incomplete) && resp.providers.some((p) => p.status === 'ok' || p.status === 'cached');
  if (settings.searchCacheSeconds > 0 && good) app.defer(app.cache.put(cacheKey, JSON.stringify(resp), Math.min(settings.searchCacheSeconds, SEARCH_RESULT_TTL_MS / 1000 - 600)));
  return resp;
}

/** A search that is under way or has just finished. Everyone who asks for the same shares it, so partners are asked once. */
export interface SharedSearch {
  started: number;
  /** newest early results */
  last?: SearchResponse;
  listeners: Set<(r: SearchResponse) => void>;
  result: Promise<SearchResponse>;
  done: boolean;
  /** a visitor has asked for its results */
  seen: boolean;
  /** two pages share it, so it stays for a moment after it has finished */
  kept: boolean;
  /** the next one who asks starts a new search */
  forget(): void;
}

/** Not every partner serves every country, so only visitors from the same one share a search. */
const shareKey = (q: SearchQuery) => `${queryKey(q)}|${q.country ?? ''}`;

/** A search that two pages of a visitor share: the first shows what comes early (the site's take-off), the second gets the rest. */
export type SearchPart = 'first' | 'rest';

/** The same search, if it is under way, or if it has finished and the visitor who started it has not seen it yet. */
export function sharedSearch(app: AppContext, q: SearchQuery, part?: SearchPart): SharedSearch | undefined {
  const s = app.searches?.get(shareKey(q));
  return s && (part === 'rest' || !(s.done && s.seen)) ? s : undefined;
}

/** Starts a search, or joins the same one that is under way. */
export function startSearch(app: AppContext, q: SearchQuery, early = true, part?: SearchPart): SharedSearch {
  const same = sharedSearch(app, q, part);
  if (same) return same;
  const key = shareKey(q);
  const s: SharedSearch = {
    started: Date.now(), listeners: new Set(), done: false, seen: false, kept: false,
    result: findOffers(app, q, early ? (r) => { s.last = r; for (const tell of s.listeners) tell(r); } : undefined),
    forget() { if (app.searches?.get(key) === s) app.searches.delete(key); },
  };
  app.searches?.set(key, s);
  s.result.then(() => {
    s.done = true;
    if (!app.searches || (s.seen && (!s.kept || app.searches.size > MAX_SHARED))) return s.forget();
    const timer = setTimeout(() => s.forget(), SHARED_MS) as { unref?(): void } | number;
    if (typeof timer === 'object') timer.unref?.(); // must not hold up a server that is being stopped
  }, () => s.forget());
  return s;
}

/** `onPartial` receives results early, while slower providers are still answering (never after the final result). */
export async function runSearch(app: AppContext, q: SearchQuery, onPartial?: (r: SearchResponse) => void, part?: SearchPart): Promise<SearchResponse> {
  const s = startSearch(app, q, !!onPartial, part);
  const again = s.seen && part !== 'rest'; // another visitor's search, or this one's page opened twice
  s.seen = true;
  if (part) s.kept = true;
  if (s.done && !s.kept) s.forget();
  if (onPartial) {
    if (s.last && !s.done) onPartial(s.last);
    s.listeners.add(onPartial);
  }
  const found = await s.result.finally(() => { if (onPartial) s.listeners.delete(onPartial); });
  const final = again ? { ...found, cached: true } : found;
  if (part === 'rest') return final; // counted with its first part
  app.defer(app.db.run('INSERT INTO searches(id,category,route,depart_date,params,result_count,providers,duration_ms,cached,currency,locale,country,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    shortId('q'), q.category, routeOf(q), q.departDate ?? null, queryKey(q), final.offers.length, JSON.stringify(final.providers), Date.now() - s.started, final.cached ? 1 : 0, q.currency, q.locale, q.country ?? null, now()));
  return final;
}

export async function loadStoredOffer(app: AppContext, searchId: string, offerId: string): Promise<{ query: SearchQuery; offer: NormalizedOffer } | null> {
  const r = await app.db.first<{ payload: string }>('SELECT payload FROM search_results WHERE search_id=? AND expires_at>?', searchId, now());
  if (!r) return null;
  const p = JSON.parse(r.payload) as { query: SearchQuery; offers: Record<string, NormalizedOffer> };
  const offer = p.offers[offerId];
  return offer ? { query: p.query, offer } : null;
}
