/**
 * Runtime abstractions so the same app runs on Cloudflare Workers (D1 + Cache API), on a
 * Linux server (server/node.ts: node:sqlite + in-memory cache) and on Node for local
 * development and tests.
 */
import type { KvLike } from '@gracelink/core';

export interface Db {
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | null>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  batch(stmts: { sql: string; params: unknown[] }[]): Promise<void>;
}

export class D1Db implements Db {
  constructor(private d1: D1Database) {}
  async all<T>(sql: string, ...params: unknown[]) { return (await this.d1.prepare(sql).bind(...params).all<T>()).results; }
  async first<T>(sql: string, ...params: unknown[]) { return (await this.d1.prepare(sql).bind(...params).first<T>()) ?? null; }
  async run(sql: string, ...params: unknown[]) { const r = await this.d1.prepare(sql).bind(...params).run(); return { changes: r.meta?.changes ?? 0 }; }
  async batch(stmts: { sql: string; params: unknown[] }[]) { if (stmts.length) await this.d1.batch(stmts.map((s) => this.d1.prepare(s.sql).bind(...s.params))); }
}

/** Workers Cache API backed cache (per data center, free, no write quotas). */
export class WorkersCache implements KvLike {
  async get(key: string) {
    const r = await (caches as any).default.match(this.url(key));
    return r ? r.text() : null;
  }
  async put(key: string, value: string, ttlSeconds: number) {
    if (ttlSeconds <= 0) return;
    await (caches as any).default.put(this.url(key), new Response(value, { headers: { 'cache-control': `max-age=${Math.floor(ttlSeconds)}`, 'content-type': 'text/plain' } }));
  }
  private url(key: string) { return `https://cache.gracelink.internal/${encodeURIComponent(key)}`; }
}

export class MemoryCache implements KvLike {
  private m = new Map<string, { v: string; exp: number }>();
  async get(key: string) {
    const e = this.m.get(key);
    if (!e) return null;
    if (e.exp < Date.now()) { this.m.delete(key); return null; }
    return e.v;
  }
  async put(key: string, value: string, ttlSeconds: number) {
    if (ttlSeconds <= 0) return;
    this.m.set(key, { v: value, exp: Date.now() + ttlSeconds * 1000 });
    if (this.m.size > 5000) for (const k of [...this.m.keys()].slice(0, 1000)) this.m.delete(k);
  }
}

export interface Env {
  DB: D1Database;
  /** optional Workers Rate Limiting binding for public endpoints */
  RL_PUBLIC?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  /** secret: base64 32-byte AES key used to encrypt connector secrets */
  ENCRYPTION_KEY: string;
  /** secret: one-time token required to create the first super admin */
  SETUP_TOKEN?: string;
  /** secret: salt for hashing visitor IPs in click logs */
  IP_HASH_SALT?: string;
  ENVIRONMENT?: string; // production | development
  /** comma separated origins allowed to call the API cross-origin (when not same-origin via Pages proxy) */
  ALLOWED_ORIGINS?: string;
  PUBLIC_SITE_URL?: string;
  DEV_ALLOW_PRIVATE_NETWORK?: string;
  /** local development only: send Tamreer calls to the mock server, e.g. http://localhost:8790 */
  DEV_TAMREER_BASE?: string;
  /** local development only: send Duffel calls to a mock server */
  DEV_DUFFEL_BASE?: string;
  /** local development only: send LiteAPI calls (both hosts) to a mock server */
  DEV_LITEAPI_BASE?: string;
  DEV_VIATOR_BASE?: string;
  /** local development only: send Stripe calls to a mock server */
  DEV_STRIPE_BASE?: string;
  /** optional Cloudflare Email Service binding for booking confirmations (send_email) */
  EMAIL?: { send(message: unknown): Promise<unknown> };
  /** sender address for booking emails, on a domain set up for Cloudflare Email Service */
  EMAIL_FROM?: string;
  OPS_EMAIL?: string;
}

/** Everything a request handler needs, independent of the runtime. */
export interface AppContext {
  db: Db;
  cache: KvLike;
  env: Env;
  /** run work after the response (ctx.waitUntil on Workers) */
  defer(p: Promise<unknown>): void;
  isDev: boolean;
  /**
   * Self-hosted server only: searches under way, so that equal ones are shared (search.ts). Absent on
   * Cloudflare, where one request cannot wait for the work of another.
   */
  searches?: Map<string, import('./search').SharedSearch>;
  /** Self-hosted server only (server/outbound.ts): opens a connection for a request that is about to come. */
  preconnect?: (url: string) => void;
  /**
   * Self-hosted server only (server/geo-ip.ts): approximate place of an IP address, from a database
   * file on this server. Absent on Cloudflare, where the request already carries it.
   */
  geo?: (ip: string) => import('./visitor').Place | null;
  /**
   * Self-hosted server only (server/node.ts): rebuild the public site from the CMS on this server.
   * Resolves when the build has finished. Absent on Cloudflare, where a Pages deploy hook is used.
   */
  rebuildSite?: () => Promise<{ ok: boolean; message: string }>;
}
