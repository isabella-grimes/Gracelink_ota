/**
 * SSRF protection for every outbound provider call.
 *  - only http(s) (https required unless explicitly allowed), default ports only
 *  - no credentials in URL, no IP-literal private/reserved addresses, no internal hostnames
 *  - DNS is resolved (DNS-over-HTTPS) and every A/AAAA answer must be public
 *  - redirects are followed manually and each hop is re-validated
 */

export class SsrfError extends Error {}

export type Resolver = (hostname: string) => Promise<string[]>;

export interface SsrfOptions {
  allowHttp?: boolean;
  /** development only: allow localhost/private targets (e.g. a local mock provider) */
  allowPrivate?: boolean;
  resolver?: Resolver;
}

const BLOCKED_HOST_SUFFIXES = ['.local', '.localhost', '.internal', '.intranet', '.lan', '.home', '.corp', '.arpa'];
const BLOCKED_HOSTS = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data']);

export function parseIPv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

export function isPrivateIPv4(p: number[]): boolean {
  const [a, b, c] = p;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast + reserved + broadcast
  );
}

export function isPrivateIPv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === '::' || h === '::1') return true;
  const v4 = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (v4) { const p = parseIPv4(v4[1]); return !p || isPrivateIPv4(p); }
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(h)) return true; // mapped v4 in hex form: reject
  return /^(fc|fd|fe8|fe9|fea|feb|ff|2001:db8|64:ff9b|100::)/.test(h) || h.startsWith('::');
}

export function isIpLiteral(host: string): boolean {
  return !!parseIPv4(host) || host.includes(':') || /^\[.*\]$/.test(host) || /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host);
}

export function isPrivateAddress(ip: string): boolean {
  const v4 = parseIPv4(ip);
  if (v4) return isPrivateIPv4(v4);
  if (ip.includes(':')) return isPrivateIPv6(ip);
  return true; // unknown format: treat as unsafe
}

/** Synchronous checks on a URL (no DNS). Throws SsrfError. */
export function assertSafeUrl(raw: string, opts: SsrfOptions = {}): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new SsrfError(`Invalid URL: ${raw.slice(0, 100)}`); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (opts.allowHttp || opts.allowPrivate))) {
    throw new SsrfError('Only https:// URLs are allowed');
  }
  if (u.username || u.password) throw new SsrfError('Credentials in URLs are not allowed; use the authentication settings');
  if (u.port && !['443', '80'].includes(u.port) && !opts.allowPrivate) throw new SsrfError('Non-standard ports are not allowed');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (opts.allowPrivate) return u;
  if (BLOCKED_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) throw new SsrfError(`Host "${host}" is an internal name`);
  if (!host.includes('.')) throw new SsrfError(`Host "${host}" must be a fully-qualified public domain`);
  if (isIpLiteral(host)) {
    if (isPrivateAddress(host.replace(/^\[|\]$/g, ''))) throw new SsrfError(`Address ${host} is private or reserved`);
    throw new SsrfError('Raw IP addresses are not allowed; use a domain name');
  }
  return u;
}

/** DNS-over-HTTPS resolver (works in Workers and Node 18+). */
export const dohResolver: Resolver = async (hostname) => {
  const ips: string[] = [];
  await Promise.all(['A', 'AAAA'].map(async (type) => {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`, { headers: { accept: 'application/dns-json' } });
    if (!r.ok) throw new SsrfError(`DNS lookup failed for ${hostname}`);
    const j = (await r.json()) as { Answer?: { type: number; data: string }[] };
    for (const a of j.Answer || []) if (a.type === 1 || a.type === 28) ips.push(a.data);
  }));
  return ips;
};

const dnsCache = new Map<string, { ips: string[]; fresh: number; exp: number }>();
const DNS_FRESH_MS = 60_000;
/** An answer this old is still used while a new one is fetched, so a busy provider never waits for DNS. */
const DNS_KEEP_MS = 10 * 60_000;

export async function assertSafeDestination(raw: string, opts: SsrfOptions = {}): Promise<URL> {
  const u = assertSafeUrl(raw, opts);
  if (opts.allowPrivate) return u;
  const host = u.hostname.toLowerCase();
  const resolver = opts.resolver || dohResolver;
  const look = async () => {
    const ips = await resolver(host);
    if (dnsCache.size > 500) dnsCache.clear();
    const e = { ips, fresh: Date.now() + DNS_FRESH_MS, exp: Date.now() + DNS_KEEP_MS };
    dnsCache.set(host, e);
    return e;
  };
  let entry = dnsCache.get(host);
  if (!entry || entry.exp < Date.now()) entry = await look();
  else if (entry.fresh < Date.now()) { entry.fresh = Date.now() + DNS_FRESH_MS; look().catch(() => { /* the next call tries again */ }); }
  if (entry.ips.length === 0) throw new SsrfError(`Host ${host} does not resolve`);
  const bad = entry.ips.find(isPrivateAddress);
  if (bad) throw new SsrfError(`Host ${host} resolves to a private address (${bad})`);
  return u;
}
