/**
 * Travelpayouts (Aviasales) built-in adapter.
 *
 * WORKS FOR A NEW AFFILIATE ACCOUNT (Data API token from the Travelpayouts dashboard):
 *   - cached flight prices:   GET https://api.travelpayouts.com/aviasales/v3/prices_for_dates
 *   - price calendar:         GET https://api.travelpayouts.com/aviasales/v3/grouped_prices (fallback /v1/prices/calendar)
 *   - popular directions:     GET https://api.travelpayouts.com/v1/city-directions
 *   - autocomplete (no token):GET https://autocomplete.travelpayouts.com/places2
 *   - affiliate deep links:   https://www.aviasales.com{link} + marker (SubID appended as "marker.subid")
 *   - optional Partner Links API: POST https://api.travelpayouts.com/links/v1/create
 *
 * NEEDS APPROVAL (disabled by default, switch on in admin once granted):
 *   - real-time Flight Search API (Travelpayouts: projects with >= 50,000 monthly active users).
 *     Implemented per the published "old version" (v1 flight_search + flight_search_results, MD5 signature).
 *     CONFIGURATION POINT: verify endpoint + signature against the docs you receive with access.
 *
 * Cached data is 2-7 days old: results are labelled "recently seen price" in the UI. Many exact dates have
 * none, so every search also gets a link to Aviasales' live results for it (liveLink).
 * Cached prices are for one adult; they are multiplied by the travellers who need a seat.
 */
import type { AdapterContext, ClickContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from '../adapter';
import { offerId } from '../adapter';
import { HttpError } from '../http';
import { md5Hex } from '../hash';
import type { NormalizedOffer, SearchQuery } from '../schema';

export interface TravelpayoutsConfig {
  /** Partner ID (formerly "marker") — public, appears in affiliate links */
  marker: string;
  /** Project ID ("trs") — needed only for the Partner Links API */
  trs?: string;
  /** market code for the Data API (e.g. "sa", "gb"); empty = Travelpayouts default */
  market?: string;
  bookingHost: string; // https://www.aviasales.com
  deeplinkMode: 'marker' | 'partner_links_api';
  limit: number;
  /** only show direct flights from the cache when the user filters "direct" — the cache is queried with direct=false by default */
  liveSearch: {
    enabled: boolean;
    /** host value registered with Travelpayouts for the search API (your site domain) */
    host: string;
    startUrl: string;
    resultsUrl: string;
    maxPolls: number;
  };
  timeoutMs: number;
  cacheSeconds: number;
  priority: number;
  rateLimit: { requests: number; perSeconds: number };
}

export const TRAVELPAYOUTS_DEFAULTS: TravelpayoutsConfig = {
  marker: '',
  trs: '',
  market: '',
  bookingHost: 'https://www.aviasales.com',
  deeplinkMode: 'marker',
  limit: 30,
  liveSearch: {
    enabled: false,
    host: '',
    startUrl: 'https://api.travelpayouts.com/v1/flight_search',
    resultsUrl: 'https://api.travelpayouts.com/v1/flight_search_results',
    maxPolls: 6,
  },
  timeoutMs: 8000,
  cacheSeconds: 1800,
  priority: 60,
  rateLimit: { requests: 50, perSeconds: 60 },
};

export const TP_API = 'https://api.travelpayouts.com';
export const TP_SECRETS = ['api_token'] as const;

interface TpPrice {
  origin?: string;
  destination?: string;
  origin_airport?: string;
  destination_airport?: string;
  price?: number;
  value?: number;
  airline?: string;
  flight_number?: string | number;
  departure_at?: string;
  return_at?: string;
  transfers?: number;
  return_transfers?: number;
  number_of_changes?: number;
  duration?: number;
  duration_to?: number;
  duration_back?: number;
  link?: string;
}

type TpPayload =
  | { kind: 'cached'; data: TpPrice[]; currency: string }
  | { kind: 'live'; proposals: LiveProposal[]; currency: string };

interface LiveProposal {
  price: number;
  currency: string;
  airline?: string;
  flight_number?: string;
  depart_at?: string;
  arrive_at?: string;
  duration?: number;
  stops?: number;
  return_depart_at?: string;
  return_arrive_at?: string;
  return_duration?: number;
  return_stops?: number;
  search_id: string;
  terms_url: string;
  gate?: string;
}

const iata = (s?: string) => (s && /^[A-Z]{3}$/.test(s) ? s : undefined);

export class TravelpayoutsAdapter implements ProviderAdapter {
  readonly category = 'flights' as const;
  readonly name: string;
  readonly priority: number;
  readonly timeoutMs: number;
  readonly cacheSeconds: number;
  readonly rateLimit: { requests: number; perSeconds: number };

  constructor(readonly id: string, readonly cfg: TravelpayoutsConfig, name = 'Aviasales (Travelpayouts)') {
    this.name = name;
    this.priority = cfg.priority;
    this.timeoutMs = cfg.timeoutMs;
    this.cacheSeconds = cfg.cacheSeconds;
    this.rateLimit = cfg.rateLimit;
  }

  supports(q: SearchQuery): boolean {
    return q.category === 'flights' && !!iata(q.origin) && !!iata(q.destination) && !!q.departDate;
  }

  liveLink(q: SearchQuery): NormalizedOffer | null {
    if (this.cfg.liveSearch.enabled || !this.cfg.marker || !this.supports(q)) return null;
    return { id: offerId(this.id, ['live', TravelpayoutsAdapter.searchPath(q)]), category: 'flights', provider_id: this.id, provider_name: this.name, price: 0, currency: q.currency, origin: q.origin, destination: q.destination };
  }

  private token(ctx: AdapterContext): string {
    const t = ctx.secrets.api_token;
    if (!t) throw new HttpError('Travelpayouts API token is not set (Admin → Connectors → Travelpayouts → Secrets)');
    return t;
  }

  private async getJson(ctx: AdapterContext, url: URL, label: string): Promise<any> {
    const res = await ctx.fetch({ url: url.toString(), method: 'GET', headers: { 'x-access-token': this.token(ctx), accept: 'application/json', 'accept-encoding': 'gzip, deflate' } }, label);
    if (res.status === 401 || res.status === 403) throw new HttpError(`Travelpayouts rejected the token (HTTP ${res.status})`, res.status, res);
    if (res.status !== 200) throw new HttpError(`Travelpayouts HTTP ${res.status}`, res.status, res);
    const j = JSON.parse(res.text);
    if (j && j.success === false) throw new HttpError(`Travelpayouts error: ${j.error || 'unknown'}`);
    return j;
  }

  async search(q: SearchQuery, ctx: AdapterContext): Promise<RawResult<TpPayload>> {
    if (this.cfg.liveSearch.enabled) return { payloads: [await this.liveSearch(q, ctx)] };
    const u = new URL(TP_API + '/aviasales/v3/prices_for_dates');
    u.searchParams.set('origin', q.origin!);
    u.searchParams.set('destination', q.destination!);
    u.searchParams.set('departure_at', q.departDate!);
    if (q.returnDate) u.searchParams.set('return_at', q.returnDate);
    u.searchParams.set('one_way', q.returnDate ? 'false' : 'true');
    u.searchParams.set('direct', 'false');
    u.searchParams.set('sorting', 'price');
    u.searchParams.set('unique', 'false');
    u.searchParams.set('limit', String(this.cfg.limit));
    u.searchParams.set('page', '1');
    u.searchParams.set('currency', q.currency.toLowerCase());
    if (this.cfg.market) u.searchParams.set('market', this.cfg.market);
    const j = await this.getJson(ctx, u, 'prices_for_dates');
    return { payloads: [{ kind: 'cached', data: Array.isArray(j.data) ? j.data : [], currency: (j.currency || q.currency).toUpperCase() }] };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    const seats = Math.max(1, q.adults + q.children);
    for (const p of raw.payloads as TpPayload[]) {
      if (p.kind === 'live') {
        for (const lp of p.proposals) offers.push({
          id: offerId(this.id, [lp.search_id, lp.terms_url]),
          category: 'flights', provider_id: this.id, provider_name: lp.gate ? `${lp.gate} via Aviasales` : this.name,
          price: lp.price, currency: lp.currency.toUpperCase(),
          airline: lp.airline, flight_number: lp.flight_number, origin: q.origin, destination: q.destination,
          depart_at: lp.depart_at, arrive_at: lp.arrive_at, duration: lp.duration, stops: lp.stops,
          return_depart_at: lp.return_depart_at, return_arrive_at: lp.return_arrive_at, return_duration: lp.return_duration, return_stops: lp.return_stops,
          deeplink: `live:${lp.search_id}:${lp.terms_url}`,
        });
        continue;
      }
      for (const d of p.data) {
        const price = d.price ?? d.value;
        if (typeof price !== 'number' || price <= 0) continue;
        const outDur = d.duration_to ?? (d.return_at ? undefined : d.duration);
        offers.push({
          id: offerId(this.id, [d.link, d.departure_at, d.return_at, d.airline, d.flight_number, price]),
          category: 'flights',
          provider_id: this.id,
          provider_name: this.name,
          price: Math.round(price * seats * 100) / 100, // a child is counted at the adult price
          currency: p.currency,
          airline: d.airline,
          flight_number: d.flight_number != null ? `${d.airline || ''}${d.flight_number}` : undefined,
          origin: d.origin_airport || d.origin || q.origin,
          destination: d.destination_airport || d.destination || q.destination,
          depart_at: d.departure_at,
          // arrival time is not in the cache response; it is not derived from duration because time zones differ
          duration: outDur,
          stops: d.transfers ?? d.number_of_changes,
          return_depart_at: d.return_at,
          return_duration: d.duration_back,
          return_stops: d.return_transfers,
          // the cached link is for one adult at that price; for more travellers buildDeepLink opens the search itself
          deeplink: q.adults > 1 ? undefined : d.link,
          subtitle: 'cached',
        });
      }
    }
    if (offers.length === 0) warnings.push('No cached prices for this route/date. Cached data only covers searches Aviasales users made in the last days.');
    return { offers, warnings };
  }

  /** Aviasales search path, e.g. /search/RUH1501LON22011 (fallback when the cache gave no link). */
  static searchPath(q: Pick<SearchQuery, 'origin' | 'destination' | 'departDate' | 'returnDate' | 'adults'>): string {
    const dm = (d?: string) => (d ? d.slice(8, 10) + d.slice(5, 7) : '');
    return `/search/${q.origin}${dm(q.departDate)}${q.destination}${dm(q.returnDate)}${Math.max(1, q.adults || 1)}`;
  }

  markerWithSub(subId: string): string {
    if (!this.cfg.marker) throw new HttpError('Travelpayouts marker (Partner ID) is not configured');
    // Travelpayouts SubID convention: append to the marker after a dot (letters, digits, _ and - only)
    const clean = subId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    return clean ? `${this.cfg.marker}.${clean}` : this.cfg.marker;
  }

  async buildDeepLink(offer: NormalizedOffer, click: ClickContext, ctx: AdapterContext): Promise<string> {
    if (offer.deeplink?.startsWith('live:')) return this.liveClick(offer.deeplink, click, ctx);
    const host = this.cfg.bookingHost.replace(/\/+$/, '');
    let path = offer.deeplink && offer.deeplink.startsWith('/') ? offer.deeplink : click.query ? TravelpayoutsAdapter.searchPath(click.query) : '/';
    const u = new URL(host + path);
    u.searchParams.set('marker', this.markerWithSub(click.subId));
    const direct = u.toString();
    if (this.cfg.deeplinkMode !== 'partner_links_api') return direct;
    // Partner Links API (documented: POST /links/v1/create, X-Access-Token, <=10 links, 100 req/min per marker).
    // CONFIGURATION POINT: the response shape is not fully documented publicly; we read result.links[0].partner_url
    // and fall back to the direct marker link on any problem so a click is never lost.
    try {
      const base = new URL(host + path);
      const res = await ctx.fetch({
        url: TP_API + '/links/v1/create', method: 'POST',
        headers: { 'x-access-token': this.token(ctx), 'content-type': 'application/json' },
        body: JSON.stringify({ trs: Number(this.cfg.trs) || this.cfg.trs, marker: Number(this.cfg.marker) || this.cfg.marker, shorten: false, links: [{ url: base.toString(), sub_id: click.subId }] }),
      }, 'partner links');
      const j = JSON.parse(res.text);
      const link = j?.result?.links?.[0]?.partner_url;
      if (typeof link === 'string' && link.startsWith('https://')) return link;
    } catch { /* fall through */ }
    return direct;
  }

  allowedRedirectHosts(): string[] {
    return [new URL(this.cfg.bookingHost).hostname.replace(/^www\./, ''), 'aviasales.com', 'tp.media', 'tp.st', 'travelpayouts.com'];
  }

  async healthCheck(ctx: AdapterContext): Promise<HealthResult> {
    const started = Date.now();
    try {
      const u = new URL(TP_API + '/v1/city-directions');
      u.searchParams.set('origin', 'RUH');
      u.searchParams.set('currency', 'usd');
      const j = await this.getJson(ctx, u, 'health: city-directions');
      const n = j?.data ? Object.keys(j.data).length : 0;
      return { ok: true, ms: Date.now() - started, message: `Data API OK (${n} popular directions from RUH)` };
    } catch (e) {
      return { ok: false, ms: Date.now() - started, message: (e as Error).message };
    }
  }

  // ---------- extra Data API features used by the site ----------

  /** Cheapest price per departure day for a month: { 'YYYY-MM-DD': {price, ...} } */
  async calendar(ctx: AdapterContext, origin: string, destination: string, month: string, currency: string): Promise<Record<string, { price: number; airline?: string; transfers?: number; link?: string }>> {
    const out: Record<string, { price: number; airline?: string; transfers?: number; link?: string }> = {};
    try {
      const u = new URL(TP_API + '/aviasales/v3/grouped_prices');
      u.searchParams.set('origin', origin);
      u.searchParams.set('destination', destination);
      u.searchParams.set('departure_at', month);
      u.searchParams.set('group_by', 'departure_at');
      u.searchParams.set('currency', currency.toLowerCase());
      if (this.cfg.market) u.searchParams.set('market', this.cfg.market);
      const j = await this.getJson(ctx, u, 'grouped_prices');
      for (const [day, v] of Object.entries<any>(j.data || {})) if (v && typeof v.price === 'number') out[day.slice(0, 10)] = { price: v.price, airline: v.airline, transfers: v.transfers, link: v.link };
      if (Object.keys(out).length) return out;
    } catch { /* fall back */ }
    const u = new URL(TP_API + '/v1/prices/calendar');
    u.searchParams.set('origin', origin);
    u.searchParams.set('destination', destination);
    u.searchParams.set('depart_date', month);
    u.searchParams.set('calendar_type', 'departure_date');
    u.searchParams.set('currency', currency.toLowerCase());
    const j = await this.getJson(ctx, u, 'prices/calendar');
    for (const [day, v] of Object.entries<any>(j.data || {})) if (v && typeof v.price === 'number') out[day.slice(0, 10)] = { price: v.price, airline: v.airline, transfers: v.transfers };
    return out;
  }

  /** Popular directions from an origin with their cheapest cached price. */
  async popularDirections(ctx: AdapterContext, origin: string, currency: string): Promise<{ destination: string; price: number; airline?: string; departure_at?: string; return_at?: string; transfers?: number }[]> {
    const u = new URL(TP_API + '/v1/city-directions');
    u.searchParams.set('origin', origin);
    u.searchParams.set('currency', currency.toLowerCase());
    const j = await this.getJson(ctx, u, 'city-directions');
    return Object.values<any>(j.data || {})
      .filter((v) => v && typeof v.price === 'number')
      .map((v) => ({ destination: v.destination, price: v.price, airline: v.airline, departure_at: v.departure_at, return_at: v.return_at, transfers: v.transfers }))
      .sort((a, b) => a.price - b.price);
  }

  // ---------- real-time search (needs approval) ----------

  /** Signature per the published v1 docs: md5 of token + ":" + all param values sorted by key (recursively), joined by ":". */
  static signature(token: string, params: Record<string, unknown>): string {
    const flat = (v: unknown): string[] => {
      if (Array.isArray(v)) return v.flatMap(flat);
      if (v && typeof v === 'object') return Object.keys(v as object).sort().flatMap((k) => flat((v as Record<string, unknown>)[k]));
      return [String(v)];
    };
    return md5Hex([token, ...flat(params)].join(':'));
  }

  private async liveSearch(q: SearchQuery, ctx: AdapterContext): Promise<TpPayload> {
    const token = this.token(ctx);
    const segments = [{ origin: q.origin, destination: q.destination, date: q.departDate }];
    if (q.returnDate) segments.push({ origin: q.destination, destination: q.origin, date: q.returnDate });
    const params: Record<string, unknown> = {
      marker: this.cfg.marker,
      host: this.cfg.liveSearch.host,
      user_ip: (q as SearchQuery & { userIp?: string }).userIp || '0.0.0.0',
      locale: q.locale === 'ar' ? 'en' : q.locale,
      trip_class: q.cabin === 'business' || q.cabin === 'first' ? 'C' : 'Y',
      passengers: { adults: q.adults, children: q.children, infants: q.infants },
      segments,
    };
    const body = { signature: TravelpayoutsAdapter.signature(token, params), ...params };
    const start = await ctx.fetch({ url: this.cfg.liveSearch.startUrl, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 'live search start');
    if (start.status !== 200) throw new HttpError(`Live search start failed (HTTP ${start.status})`, start.status, start);
    const searchId = JSON.parse(start.text).search_id;
    if (!searchId) throw new HttpError('Live search returned no search_id');
    const proposals: LiveProposal[] = [];
    for (let i = 0; i < this.cfg.liveSearch.maxPolls; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await ctx.fetch({ url: `${this.cfg.liveSearch.resultsUrl}?uuid=${encodeURIComponent(searchId)}`, method: 'GET', headers: { accept: 'application/json' } }, `live poll ${i + 1}`);
      const chunks = JSON.parse(res.text);
      let done = false;
      for (const chunk of Array.isArray(chunks) ? chunks : [chunks]) {
        if (chunk && Object.keys(chunk).length === 1 && chunk.search_id) { done = true; continue; }
        for (const p of chunk?.proposals || []) {
          const termKey = Object.keys(p.terms || {})[0];
          const term = termKey ? p.terms[termKey] : undefined;
          if (!term) continue;
          const seg = p.segment || [];
          const fl = (s: any) => s?.flight || [];
          const out = fl(seg[0]);
          const back = fl(seg[1]);
          const dt = (f: any, k: 'departure' | 'arrival') => (f ? `${f[`${k}_date`]}T${f[`${k}_time`]}` : undefined);
          proposals.push({
            price: term.unified_price ?? term.price, currency: (term.currency || chunk.currency || 'rub'),
            airline: out[0]?.operating_carrier || out[0]?.marketing_carrier,
            flight_number: out.map((f: any) => `${f.marketing_carrier}${f.number}`).join(','),
            depart_at: dt(out[0], 'departure'), arrive_at: dt(out[out.length - 1], 'arrival'),
            duration: seg[0]?.duration ?? undefined, stops: Math.max(0, out.length - 1),
            return_depart_at: dt(back[0], 'departure'), return_arrive_at: dt(back[back.length - 1], 'arrival'),
            return_stops: back.length ? back.length - 1 : undefined,
            search_id: searchId, terms_url: String(term.url), gate: chunk.gates_info?.[termKey]?.label,
          });
        }
      }
      if (done) break;
    }
    return { kind: 'live', proposals, currency: q.currency };
  }

  private async liveClick(deeplink: string, click: ClickContext, ctx: AdapterContext): Promise<string> {
    const [, searchId, termsUrl] = deeplink.split(':');
    const res = await ctx.fetch({ url: `${TP_API}/v1/flight_searches/${encodeURIComponent(searchId)}/clicks/${encodeURIComponent(termsUrl)}.json?marker=${encodeURIComponent(this.markerWithSub(click.subId))}`, method: 'GET', headers: { accept: 'application/json' } }, 'live click');
    const j = JSON.parse(res.text);
    if (!j.url) throw new HttpError('Live search click returned no URL (results expire after 15 minutes)');
    return j.url;
  }
}
