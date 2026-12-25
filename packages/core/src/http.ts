/** Safe outbound HTTP: SSRF checks per hop, timeout, response-size limit, retries. */
import { assertSafeDestination, SsrfError, type SsrfOptions } from './ssrf';

export interface SafeRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  /**
   * Gets the answer's text piece by piece as it arrives. Return true when nothing more is needed.
   * The response still has the full text, and such a request is never repeated by itself.
   */
  onText?: (piece: string) => boolean | void;
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  bytes: number;
  truncated: boolean;
  ms: number;
  finalUrl: string;
}

export interface SafeFetchOptions extends SsrfOptions {
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
}

export class HttpError extends Error {
  constructor(message: string, public status?: number, public response?: SafeResponse) { super(message); }
}

/** The rest of an answer is not needed: it is read and dropped for a moment, so that the connection can be used again. */
function drain(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const stop = setTimeout(() => { reader.cancel().catch(() => {}); }, 1000);
  (async () => { while (!(await reader.read()).done); })().catch(() => {}).finally(() => clearTimeout(stop));
}

async function readLimited(res: Response, maxBytes: number, onPiece?: (piece: string) => boolean | void): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared && declared > maxBytes) throw new HttpError(`Response too large (${declared} bytes > ${maxBytes})`, res.status);
  if (!res.body) return { text: '', bytes: 0, truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  const live = onPiece ? new TextDecoder() : undefined; // letters cut in two between pieces are kept for the next one
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new HttpError(`Response exceeded size limit of ${maxBytes} bytes`, res.status);
    }
    chunks.push(value);
    if (live && onPiece!(live.decode(value, { stream: true }))) { drain(reader); break; }
  }
  const buf = new Uint8Array(bytes);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return { text: new TextDecoder().decode(buf), bytes, truncated: false };
}

function headersToObject(h: Headers): Record<string, string> {
  const o: Record<string, string> = {};
  h.forEach((v, k) => { o[k] = v; });
  return o;
}

const SAFE_REDIRECT_HEADERS = new Set(['accept', 'accept-encoding', 'accept-language', 'content-type', 'user-agent']);
function keepSafeHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).filter(([k]) => SAFE_REDIRECT_HEADERS.has(k.toLowerCase())));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function safeFetch(req: SafeRequest, opts: SafeFetchOptions = {}): Promise<SafeResponse> {
  const retries = req.onText ? 0 : Math.min(opts.retries ?? 0, 5); // pieces that were handed on cannot be taken back
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(Math.min(200 * 2 ** (attempt - 1), 2000));
    try {
      const res = await fetchOnce(req, opts);
      if ((res.status >= 500 || res.status === 429) && attempt < retries) { lastErr = new HttpError(`HTTP ${res.status}`, res.status, res); continue; }
      return res;
    } catch (e) {
      lastErr = e;
      if (e instanceof SsrfError || (e instanceof HttpError && /size limit|too large/.test(e.message))) throw e;
    }
  }
  throw lastErr;
}

async function fetchOnce(req: SafeRequest, opts: SafeFetchOptions): Promise<SafeResponse> {
  const timeoutMs = Math.min(opts.timeoutMs ?? 8000, 120_000);
  const maxBytes = Math.min(opts.maxBytes ?? 2_000_000, 20_000_000);
  const f = opts.fetchImpl || fetch;
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let url = req.url;
    let method = req.method.toUpperCase();
    let body = req.body;
    let headers = req.headers;
    for (let hop = 0; hop <= (opts.maxRedirects ?? 3); hop++) {
      await assertSafeDestination(url, opts);
      const res = await f(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body, redirect: 'manual', signal: ctrl.signal });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get('location');
        if (!loc) throw new HttpError('Redirect without location', res.status);
        const next = new URL(loc, url);
        // never forward credentials (Authorization, API-key headers, cookies) to another origin
        if (next.origin !== new URL(url).origin) headers = keepSafeHeaders(headers);
        url = next.toString();
        if (res.status === 303) { method = 'GET'; body = undefined; }
        continue;
      }
      const { text, bytes, truncated } = await readLimited(res, maxBytes, req.onText);
      return { status: res.status, headers: headersToObject(res.headers), text, bytes, truncated, ms: Date.now() - started, finalUrl: url };
    }
    throw new HttpError('Too many redirects');
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new HttpError(`Timed out after ${timeoutMs} ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
