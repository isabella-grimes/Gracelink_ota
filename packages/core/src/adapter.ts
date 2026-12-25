/**
 * The single internal interface every provider implements: built-in adapters (Duffel, LiteAPI)
 * and admin-created universal connectors alike.
 */
import type { Category, NormalizedOffer, SearchQuery } from './schema';
import type { SafeRequest, SafeResponse } from './http';

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
}

/** What one outbound exchange looked like (secrets already masked) — for logs and the Test view. */
export interface ExchangeLog {
  label: string;
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  requestBody?: string;
  status?: number;
  ms: number;
  /** shown behind the label in the log, e.g. "first results after 2.1 s" */
  note?: string;
  /** still open when the search was over, because its answer was not needed any more: no error */
  unneeded?: boolean;
  bytes?: number;
  responseHeaders?: Record<string, string>;
  responseText?: string;
  error?: string;
}

export interface AdapterContext {
  /** decrypted secret values; never leave the server */
  secrets: Record<string, string>;
  /** SSRF-protected, size/time limited fetch; the orchestrator wraps it with logging + masking */
  fetch(req: SafeRequest, label?: string): Promise<SafeResponse>;
  cache: KvLike;
  /** collected exchanges (masked); each is added when its request starts */
  exchanges: ExchangeLog[];
  signal?: AbortSignal;
}

export interface RawResult<T = unknown> {
  payloads: T[];
  /** the answer broke off: these are the results that had arrived, there may have been more */
  incomplete?: boolean;
}

export interface NormalizeResult {
  offers: NormalizedOffer[];
  warnings: string[];
  providerError?: string;
}

export interface ClickContext {
  subId: string;
  clickId: string;
  query?: SearchQuery;
}

export interface HealthResult {
  ok: boolean;
  ms: number;
  message: string;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly name: string;
  /** what travellers see instead of `name`, for suppliers that do not want to be named; their error texts stay private too */
  readonly publicName?: string;
  readonly category: Category;
  readonly priority: number;
  readonly timeoutMs: number;
  readonly cacheSeconds: number;
  readonly rateLimit: { requests: number; perSeconds: number };
  /** whether this provider serves the traveler's market / currency / trip type */
  supports(q: SearchQuery): boolean;
  /**
   * `onBatch`, when given, may be called with everything found so far while the provider is still
   * sending. Providers that answer in one go ignore it.
   */
  search(q: SearchQuery, ctx: AdapterContext, onBatch?: (soFar: RawResult) => void): Promise<RawResult>;
  normalize(raw: RawResult, q: SearchQuery): NormalizeResult;
  buildDeepLink(offer: NormalizedOffer, click: ClickContext, ctx: AdapterContext): Promise<string>;
  healthCheck(ctx: AdapterContext): Promise<HealthResult>;
  /** hosts the redirect may go to (open-redirect protection) */
  allowedRedirectHosts(): string[];
}

/** Stable short id for an offer. */
export function offerId(providerId: string, parts: unknown[]): string {
  const s = providerId + '|' + parts.map((p) => (p == null ? '' : String(p))).join('|');
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}
