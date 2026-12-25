/**
 * Universal connector: turns an admin-built ConnectorDefinition into a ProviderAdapter.
 * Handles REST / GraphQL / SOAP-XML, auth, pagination, async polling, mapping and deep links.
 */
import type { AdapterContext, ClickContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from './adapter';
import { offerId } from './adapter';
import type { ConnectorDefinition, EndpointDef } from './connector-def';
import { applyAuth, type PendingRequest } from './auth';
import { mapResponse, type ParsedResponse, type ResponseMapping } from './mapping';
import { parseResponse } from './parse-response';
import { queryToVars, render, renderJson, runtimeVars, type TemplateVars } from './template';
import { HttpError } from './http';
import * as jp from './jsonpath';
import { xpathValue } from './xml';
import type { NormalizedOffer, SearchQuery } from './schema';

export interface GenericConnectorConfig {
  id: string;
  definition: ConnectorDefinition;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new HttpError('Aborted')); }, { once: true });
});

export class GenericConnector implements ProviderAdapter {
  readonly id: string;
  readonly name: string;
  readonly category;
  readonly priority: number;
  readonly timeoutMs: number;
  readonly cacheSeconds: number;
  readonly rateLimit;
  readonly def: ConnectorDefinition;

  constructor(cfg: GenericConnectorConfig) {
    this.id = cfg.id;
    this.def = cfg.definition;
    this.name = cfg.definition.name;
    this.category = cfg.definition.category;
    this.priority = cfg.definition.limits.priority;
    this.timeoutMs = cfg.definition.limits.timeoutMs;
    this.cacheSeconds = cfg.definition.limits.cacheSeconds;
    this.rateLimit = cfg.definition.limits.rateLimit;
  }

  get baseUrl(): string {
    const b = this.def.baseUrls[this.def.environment];
    if (!b) throw new HttpError(`No base URL configured for ${this.def.environment}`);
    return b.replace(/\/+$/, '');
  }

  supports(q: SearchQuery): boolean {
    const { countries } = this.def.limits;
    if (q.category !== this.category) return false;
    if (countries.length && q.country && !countries.includes(q.country)) return false;
    if (q.tripType === 'multi' && this.def.multiCity === 'unsupported') return false;
    // a hotel price without the children would be too low: only ask partners whose request mentions them
    if (q.category === 'hotels' && q.children && !/\{(occupancies|children|passengers)\b/.test(JSON.stringify(this.def.search))) return false;
    return true;
  }

  /** currency to request from the provider */
  requestCurrency(q: SearchQuery): string {
    const { currencies } = this.def.limits;
    return currencies.length && !currencies.includes(q.currency) ? currencies[0] : q.currency;
  }

  private baseVars(q: SearchQuery): TemplateVars {
    return {
      ...queryToVars(q),
      currency: this.requestCurrency(q),
      ...runtimeVars(),
      marker: this.def.deeplink.marker,
      affiliate_id: this.def.deeplink.affiliateId,
    };
  }

  async buildRequest(ep: Pick<EndpointDef, 'method' | 'path' | 'query' | 'headers' | 'bodyType' | 'body' | 'graphqlQuery'>, vars: TemplateVars, ctx: AdapterContext): Promise<PendingRequest> {
    const base = this.baseUrl;
    const path = render(ep.path, vars, ctx.secrets, 'url');
    const url = new URL(base + path);
    const baseOrigin = new URL(base).origin;
    if (url.origin !== baseOrigin) throw new HttpError('Rendered URL left the connector base URL host');
    for (const [k, t] of Object.entries(ep.query)) {
      const v = render(t, vars, ctx.secrets);
      if (v !== '') url.searchParams.set(k, v);
    }
    // lower-case names, so that a connector's own "Accept" or "Content-Type" replaces the default instead of being sent beside it
    const headers: Record<string, string> = {};
    for (const [k, t] of Object.entries(this.def.headers)) headers[k.toLowerCase()] = render(t, vars, ctx.secrets);
    for (const [k, t] of Object.entries(ep.headers)) headers[k.toLowerCase()] = render(t, vars, ctx.secrets);
    let body: string | undefined;
    switch (ep.bodyType) {
      case 'json':
        body = renderJson(ep.body || '{}', vars, ctx.secrets);
        headers['content-type'] ??= 'application/json';
        break;
      case 'graphql':
        body = JSON.stringify({ query: ep.graphqlQuery, variables: ep.body ? JSON.parse(renderJson(ep.body, vars, ctx.secrets)) : {} });
        headers['content-type'] ??= 'application/json';
        break;
      case 'form': {
        // body template is "a={origin}&b={adults}" – values URL-encoded
        body = render(ep.body || '', vars, ctx.secrets, 'url');
        headers['content-type'] ??= 'application/x-www-form-urlencoded';
        break;
      }
      case 'xml':
        body = render(ep.body || '', vars, ctx.secrets, 'xml');
        headers['content-type'] ??= this.def.protocol === 'soap' ? 'text/xml; charset=utf-8' : 'application/xml';
        break;
    }
    headers.accept ??= this.def.mapping.format === 'xml' || this.def.protocol === 'soap' ? 'application/xml, text/xml' : 'application/json';
    return { url, method: ep.method, headers, body };
  }

  private async send(ep: EndpointDef | Parameters<GenericConnector['buildRequest']>[0], vars: TemplateVars, ctx: AdapterContext, label: string): Promise<ParsedResponse> {
    let req = await this.buildRequest(ep, vars, ctx);
    await applyAuth(req, this.def.auth, vars, ctx, this.id);
    let res = await ctx.fetch({ url: req.url.toString(), method: req.method, headers: req.headers, body: req.body }, label);
    if (res.status === 401 && this.def.auth.some((a) => a.type === 'oauth2_cc')) {
      // token expired early: refresh once and retry
      req = await this.buildRequest(ep, vars, ctx);
      await applyAuth(req, this.def.auth, vars, ctx, this.id, true);
      res = await ctx.fetch({ url: req.url.toString(), method: req.method, headers: req.headers, body: req.body }, label + ' (token refreshed)');
    }
    if (res.status < 200 || res.status >= 300) throw new HttpError(`${label}: provider returned HTTP ${res.status}`, res.status, res);
    try {
      return parseResponse(res.text, this.def.mapping.format, res.headers['content-type']);
    } catch (e) {
      throw new HttpError(`${label}: could not parse response (${(e as Error).message})`, res.status, res);
    }
  }

  private readPath(parsed: ParsedResponse, path: string): unknown {
    return parsed.format === 'xml' ? xpathValue(parsed.root as Node, path, this.def.mapping.namespaces) : jp.first(parsed.root, path);
  }

  private async searchOne(q: SearchQuery, ctx: AdapterContext): Promise<ParsedResponse[]> {
    const ep = this.def.search;
    const vars = this.baseVars(q);
    const pages: ParsedResponse[] = [];
    const pg = ep.pagination;
    const maxPages = pg.type === 'none' ? 1 : pg.maxPages;
    let cursor: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const pv: TemplateVars = { ...vars, page: pg.startPage + i, page_size: pg.pageSize, offset: i * pg.pageSize, cursor };
      const first = await this.send(ep, pv, ctx, i === 0 ? 'search' : `search page ${i + 1}`);
      if (ep.polling.enabled) pages.push(...(await this.poll(first, pv, ctx)));
      else pages.push(first);
      if (pg.type === 'cursor') {
        const next = this.readPath(first, pg.cursorPath!);
        if (!next) break;
        cursor = String(next);
      } else if (pg.type !== 'none') {
        const count = mapResponse(first, this.def.mapping as ResponseMapping).offers.length;
        if (count < pg.pageSize) break;
      }
    }
    return pages;
  }

  private async poll(initial: ParsedResponse, vars: TemplateVars, ctx: AdapterContext): Promise<ParsedResponse[]> {
    const p = this.def.search.polling;
    const searchId = this.readPath(initial, p.searchIdPath);
    if (searchId === undefined || searchId === null || searchId === '') throw new HttpError(`Polling: no search id at ${p.searchIdPath}`);
    const pv = { ...vars, search_id: String(searchId) };
    const collected: ParsedResponse[] = [];
    let last: ParsedResponse | undefined;
    const deadline = Date.now() + this.timeoutMs * 3;
    for (let attempt = 0; attempt < p.maxAttempts && Date.now() < deadline; attempt++) {
      await sleep(p.intervalMs, ctx.signal);
      last = await this.send({ method: p.method, path: p.path, query: p.query, headers: {}, bodyType: p.body ? (this.def.protocol === 'soap' ? 'xml' : 'json') : 'none', body: p.body }, pv, ctx, `poll ${attempt + 1}`);
      if (p.accumulate) collected.push(last);
      if (p.completePath) {
        const v = this.readPath(last, p.completePath);
        const done = p.completeValue !== undefined ? String(v) === p.completeValue : v !== undefined && v !== null && v !== false && v !== '';
        if (done) break;
      }
    }
    if (p.accumulate) return collected;
    return last ? [last] : [];
  }

  async search(q: SearchQuery, ctx: AdapterContext): Promise<RawResult<ParsedResponse>> {
    return { payloads: await this.searchOne(q, ctx) };
  }

  normalize(raw: RawResult, q: SearchQuery): NormalizeResult {
    const warnings: string[] = [];
    let providerError: string | undefined;
    const offers: NormalizedOffer[] = [];
    const seen = new Set<string>();
    for (const page of raw.payloads as ParsedResponse[]) {
      const r = mapResponse(page, this.def.mapping as ResponseMapping);
      warnings.push(...r.warnings);
      providerError ??= r.providerError;
      for (const o of r.offers) {
        const full = this.finish(o, q);
        if (seen.has(full.id)) continue;
        seen.add(full.id);
        offers.push(full);
      }
    }
    return { offers, warnings: [...new Set(warnings)].slice(0, 50), providerError };
  }

  private finish(o: Partial<NormalizedOffer>, q: SearchQuery): NormalizedOffer {
    const currency = (o.currency || this.requestCurrency(q)).toUpperCase();
    const keyParts = o.provider_offer_id ? [o.provider_offer_id] : [o.deeplink, o.price, o.airline, o.flight_number, o.depart_at, o.return_depart_at, o.hotel_name, o.title];
    const offer: NormalizedOffer = {
      ...o,
      id: offerId(this.id, keyParts),
      category: this.category,
      provider_id: this.id,
      provider_name: this.name,
      price: o.price!,
      currency,
    };
    if (this.category === 'hotels') {
      offer.check_in ??= q.departDate;
      offer.check_out ??= q.returnDate;
      offer.title ??= offer.hotel_name;
    }
    if (this.category === 'flights') {
      offer.origin ??= q.origin;
      offer.destination ??= q.destination;
    }
    return offer;
  }

  async buildDeepLink(offer: NormalizedOffer, click: ClickContext, _ctx?: AdapterContext): Promise<string> {
    const d = this.def.deeplink;
    const vars: TemplateVars = {
      ...(click.query ? queryToVars(click.query) : {}),
      ...d.params,
      deeplink: offer.deeplink,
      provider_offer_id: offer.provider_offer_id,
      price: offer.price,
      currency: offer.currency,
      airline: offer.airline,
      flight_number: offer.flight_number,
      depart_at: offer.depart_at,
      hotel_name: offer.hotel_name,
      title: offer.title,
      marker: d.marker,
      affiliate_id: d.affiliateId,
      sub_id: click.subId,
      click_id: click.clickId,
    };
    // {deeplink} at the very start = absolute URL from the provider: insert raw; elsewhere URL-safe as given
    const url = render(d.template, vars);
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new HttpError('Deep link must be https');
    const allowed = this.allowedRedirectHosts();
    if (allowed.length && !allowed.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) throw new HttpError(`Deep link host ${u.hostname} is not in the allowed list`);
    return u.toString();
  }

  allowedRedirectHosts(): string[] {
    const d = this.def.deeplink;
    if (d.allowedHosts.length) return d.allowedHosts;
    try {
      if (d.template.startsWith('https://')) return [new URL(d.template.replace(/\{[^}]+\}/g, 'x')).hostname];
    } catch { /* ignore */ }
    return [];
  }

  async healthCheck(ctx: AdapterContext): Promise<HealthResult> {
    const started = Date.now();
    try {
      if (this.def.health) {
        await this.send(this.def.health, { ...runtimeVars(), currency: 'USD', locale: 'en' }, ctx, 'health');
        return { ok: true, ms: Date.now() - started, message: 'Health endpoint OK' };
      }
      // no health endpoint: run a tiny sample search
      const sample = sampleQuery(this.category);
      const raw = await this.search(sample, ctx);
      const n = this.normalize(raw, sample);
      if (n.providerError) return { ok: false, ms: Date.now() - started, message: `Provider error: ${n.providerError}` };
      return { ok: true, ms: Date.now() - started, message: `Sample search returned ${n.offers.length} offers` };
    } catch (e) {
      return { ok: false, ms: Date.now() - started, message: (e as Error).message };
    }
  }
}

export function sampleQuery(category: SearchQuery['category']): SearchQuery {
  const d = new Date(Date.now() + 30 * 86400000);
  const r = new Date(Date.now() + 37 * 86400000);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  return {
    category,
    tripType: 'round',
    origin: 'RUH',
    destination: 'LON',
    location: 'London',
    departDate: iso(d),
    returnDate: iso(r),
    adults: 1, children: 0, infants: 0, rooms: 1,
    currency: 'GBP', locale: 'en', country: 'GB',
  };
}
