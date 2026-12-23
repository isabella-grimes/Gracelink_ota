/** Data access: settings, content, connectors, secrets, audit, logs. */
import {
  checkDefinition, ConnectorDefinitionSchema, DEFAULT_RATES, GenericConnector, maskValue, TravelpayoutsAdapter, TRAVELPAYOUTS_DEFAULTS,
  DuffelAdapter, DUFFEL_API, DUFFEL_DEFAULTS, isBookingSupplier,
  LiteApiFlightsAdapter, LiteApiHotelsAdapter, LITEAPI_API, LITEAPI_BOOK, LITEAPI_FLIGHTS_DEFAULTS, LITEAPI_HOTELS_DEFAULTS, LITEAPI_PAYMENTS, LITEAPI_PUBLISHABLE_KEY,
  PostbackSchema, DEFAULT_CONTENT, CONTENT_KEYS, type ContentKey, type ConnectorDefinition, type ProviderAdapter, type TravelpayoutsConfig,
} from '@gracelink/core';
import { z } from 'zod';
export { CONTENT_KEYS, type ContentKey };
import type { AppContext, Db, Env } from './platform';
import { decryptSecret, encryptSecret, randomToken } from './security';

export const now = () => Date.now();

// ---------------- settings ----------------

export const SettingsSchema = z.object({
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).default('GBP'),
  currencies: z.array(z.string().regex(/^[A-Z]{3}$/)).min(1).default(['GBP', 'USD', 'EUR', 'SAR']),
  /** units per 1 USD. SAR peg is real (3.75); other values are placeholders until set by an admin */
  rates: z.record(z.string(), z.number().positive()).default(DEFAULT_RATES),
  searchCacheSeconds: z.number().int().min(0).max(86400).default(600),
  providerOrdering: z.enum(['price', 'priority']).default('price'),
  maxResults: z.number().int().min(10).max(1000).default(300),
  globalTimeoutMs: z.number().int().min(1000).max(30000).default(26000),
  logRetentionDays: z.number().int().min(1).max(365).default(30),
  logResponseBodies: z.boolean().default(true),
  /** days visitors' IP addresses and locations are kept; 0 = not logged at all */
  visitorLogDays: z.number().int().min(0).max(365).default(30),
  publicSearchPerMinute: z.number().int().min(5).max(1000).default(30),
  defaultOrigin: z.string().regex(/^[A-Z]{3}$/).default('RUH'),
});
export type Settings = z.infer<typeof SettingsSchema>;

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const obj: Record<string, unknown> = {};
  for (const r of rows) { if (!r.key.startsWith('_')) obj[r.key] = JSON.parse(r.value); }
  const parsed = SettingsSchema.safeParse(obj);
  return parsed.success ? parsed.data : SettingsSchema.parse({});
}

export async function saveSettings(db: Db, s: Partial<Settings>): Promise<Settings> {
  const merged = SettingsSchema.parse({ ...(await getSettings(db)), ...s });
  await db.batch(Object.entries(merged).map(([k, v]) => ({ sql: 'INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', params: [k, JSON.stringify(v), now()] })));
  return merged;
}

export async function getPrivateSetting(db: Db, key: string): Promise<string | null> {
  const r = await db.first<{ value: string }>('SELECT value FROM settings WHERE key=?', '_' + key);
  return r ? JSON.parse(r.value) : null;
}
export async function setPrivateSetting(db: Db, key: string, value: string | null) {
  if (value === null) await db.run('DELETE FROM settings WHERE key=?', '_' + key);
  else await db.run('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', '_' + key, JSON.stringify(value), now());
}

// ---------------- content (CMS) ----------------


export async function getContent(db: Db, key: ContentKey): Promise<unknown> {
  const r = await db.first<{ value: string }>("SELECT value FROM content WHERE key=? AND locale='*'", key);
  return r ? JSON.parse(r.value) : DEFAULT_CONTENT[key];
}

export async function getAllContent(db: Db): Promise<Record<ContentKey, unknown>> {
  const rows = await db.all<{ key: ContentKey; value: string }>("SELECT key, value FROM content WHERE locale='*'");
  const out = { ...DEFAULT_CONTENT };
  for (const r of rows) if ((CONTENT_KEYS as readonly string[]).includes(r.key)) out[r.key] = JSON.parse(r.value);
  return out;
}

export async function setContent(db: Db, key: ContentKey, value: unknown, userId: string) {
  await db.run("INSERT INTO content(key,locale,value,updated_by,updated_at) VALUES(?,'*',?,?,?) ON CONFLICT(key,locale) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", key, JSON.stringify(value), userId, now());
}

// ---------------- audit ----------------

export async function audit(db: Db, actor: { id?: string; email?: string } | null, action: string, targetType: string | null, targetId: string | null, details: unknown, ip?: string | null) {
  await db.run('INSERT INTO audit_log(user_id,user_email,action,target_type,target_id,details,ip,created_at) VALUES(?,?,?,?,?,?,?,?)',
    actor?.id ?? null, actor?.email ?? null, action, targetType, targetId, details === undefined ? null : JSON.stringify(details).slice(0, 8000), ip ?? null, now());
}

// ---------------- connectors ----------------

export interface ConnectorRow {
  id: string;
  kind: 'generic' | 'builtin';
  builtin: string | null;
  name: string;
  category: string;
  enabled: number;
  definition: string;
  version: number;
  priority: number;
  postback_token: string;
  health_status: string;
  health_message: string | null;
  health_checked_at: number | null;
  created_at: number;
  updated_at: number;
}

export const BuiltinTravelpayoutsSchema = z.object({
  name: z.string().min(2).max(80).default('Aviasales (Travelpayouts)'),
  marker: z.string().regex(/^\d{0,12}$/, 'Partner ID (marker) is numeric').default(''),
  trs: z.string().regex(/^\d{0,12}$/).default(''),
  market: z.string().regex(/^[a-z]{0,3}$/).default(''),
  bookingHost: z.string().url().refine((u) => /^https:\/\/(www\.)?aviasales\.[a-z.]+\/?$/.test(u), 'Must be an aviasales domain').default(TRAVELPAYOUTS_DEFAULTS.bookingHost),
  deeplinkMode: z.enum(['marker', 'partner_links_api']).default('marker'),
  limit: z.number().int().min(1).max(100).default(30),
  liveSearch: z.object({
    enabled: z.boolean().default(false),
    host: z.string().max(200).default(''),
    startUrl: z.string().url().refine((u) => u.startsWith('https://api.travelpayouts.com/'), 'Must be on api.travelpayouts.com').default(TRAVELPAYOUTS_DEFAULTS.liveSearch.startUrl),
    resultsUrl: z.string().url().refine((u) => u.startsWith('https://api.travelpayouts.com/'), 'Must be on api.travelpayouts.com').default(TRAVELPAYOUTS_DEFAULTS.liveSearch.resultsUrl),
    maxPolls: z.number().int().min(1).max(12).default(6),
  }).default({}),
  timeoutMs: z.number().int().min(1000).max(30000).default(8000),
  cacheSeconds: z.number().int().min(0).max(86400).default(1800),
  priority: z.number().int().min(0).max(100).default(60),
  rateLimit: z.object({ requests: z.number().int().min(1).max(100000), perSeconds: z.number().int().min(1).max(86400) }).default({ requests: 50, perSeconds: 60 }),
  secrets: z.array(z.string()).default(['api_token']),
  postback: PostbackSchema.default({ params: { subId: 'sub_id', orderId: 'action_id', amount: 'price', commission: 'profit', currency: 'currency', status: 'state' } }),
});

/**
 * Duffel (direct booking supplier). The API host is fixed (api.duffel.com) so a stored definition
 * can never send the access token anywhere else.
 */
export const BuiltinDuffelSchema = z.object({
  name: z.string().min(2).max(80).default(DUFFEL_DEFAULTS.name),
  sellerName: z.string().min(2).max(60).default(DUFFEL_DEFAULTS.sellerName),
  maxConnections: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(DUFFEL_DEFAULTS.maxConnections),
  supplierTimeoutMs: z.number().int().min(2000).max(60000).default(DUFFEL_DEFAULTS.supplierTimeoutMs),
  offerLimit: z.number().int().min(1).max(200).default(DUFFEL_DEFAULTS.offerLimit),
  timeoutMs: z.number().int().min(3000).max(30000).default(DUFFEL_DEFAULTS.timeoutMs),
  cacheSeconds: z.number().int().min(0).max(1200).default(DUFFEL_DEFAULTS.cacheSeconds),
  priority: z.number().int().min(0).max(100).default(DUFFEL_DEFAULTS.priority),
  rateLimit: z.object({ requests: z.number().int().min(1).max(100000), perSeconds: z.number().int().min(1).max(86400) }).default(DUFFEL_DEFAULTS.rateLimit),
  childAge: z.number().int().min(2).max(11).default(DUFFEL_DEFAULTS.childAge),
  infantAge: z.number().int().min(0).max(1).default(DUFFEL_DEFAULTS.infantAge),
  secrets: z.array(z.string()).default(['access_token']),
});

/** Settings the two LiteAPI adapters share. The API hosts are fixed, so the key can never be sent anywhere else. */
const liteApiCommon = (d: typeof LITEAPI_FLIGHTS_DEFAULTS | typeof LITEAPI_HOTELS_DEFAULTS) => ({
  name: z.string().min(2).max(80).default(d.name),
  sellerName: z.string().min(2).max(60).default(d.sellerName),
  paymentMethod: z.enum(LITEAPI_PAYMENTS).default(d.paymentMethod),
  publishableKey: z.string().trim().refine((s) => !s || LITEAPI_PUBLISHABLE_KEY.test(s), 'Copy the Payment SDK key as shown: it starts with pk_live_ or pk_test_').default(d.publishableKey),
  marginPercent: z.number().min(0).max(100).nullable().default(d.marginPercent),
  fallbackCurrency: z.enum(['GBP', 'USD', 'EUR', 'SAR']).default('GBP'),
  timeoutMs: z.number().int().min(3000).max(30000).default(d.timeoutMs),
  cacheSeconds: z.number().int().min(0).max(1200).default(d.cacheSeconds),
  priority: z.number().int().min(0).max(100).default(d.priority),
  rateLimit: z.object({ requests: z.number().int().min(1).max(100000), perSeconds: z.number().int().min(1).max(86400) }).default(d.rateLimit),
  secrets: z.array(z.string()).default(['api_key']),
});
const country2 = z.string().regex(/^[A-Z]{2}$/, 'Two-letter country code');

export const BuiltinLiteApiFlightsSchema = z.object({
  ...liteApiCommon(LITEAPI_FLIGHTS_DEFAULTS),
  maxStops: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(LITEAPI_FLIGHTS_DEFAULTS.maxStops),
  offerLimit: z.number().int().min(1).max(200).default(LITEAPI_FLIGHTS_DEFAULTS.offerLimit),
  pointOfSale: country2.default(LITEAPI_FLIGHTS_DEFAULTS.pointOfSale),
  childAge: z.number().int().min(2).max(11).default(LITEAPI_FLIGHTS_DEFAULTS.childAge),
  infantAge: z.number().int().min(0).max(1).default(LITEAPI_FLIGHTS_DEFAULTS.infantAge),
  prebookMode: z.enum(['auto', 'sdk', 'bypass']).default(LITEAPI_FLIGHTS_DEFAULTS.prebookMode),
});

export const BuiltinLiteApiHotelsSchema = z.object({
  ...liteApiCommon(LITEAPI_HOTELS_DEFAULTS),
  hotelLimit: z.number().int().min(1).max(300).default(LITEAPI_HOTELS_DEFAULTS.hotelLimit),
  supplierTimeoutSec: z.number().int().min(2).max(25).default(LITEAPI_HOTELS_DEFAULTS.supplierTimeoutSec),
  guestNationality: country2.default(LITEAPI_HOTELS_DEFAULTS.guestNationality),
  respectSuggestedPrice: z.boolean().default(LITEAPI_HOTELS_DEFAULTS.respectSuggestedPrice),
});

/** Built-in adapters an admin can add. Amadeus and Sabre join this list once their contracts and API access exist. */
export const BUILTINS = ['travelpayouts', 'duffel', 'liteapi_flights', 'liteapi_hotels'] as const;
export type BuiltinKind = (typeof BUILTINS)[number];
/** Category and id prefix of each built-in adapter. */
export const BUILTIN_INFO: Record<BuiltinKind, { category: 'flights' | 'hotels'; prefix: string }> = {
  travelpayouts: { category: 'flights', prefix: 'tp' }, duffel: { category: 'flights', prefix: 'df' },
  liteapi_flights: { category: 'flights', prefix: 'laf' }, liteapi_hotels: { category: 'hotels', prefix: 'lah' },
};
export const builtinCategory = (builtin: string | null) => BUILTIN_INFO[builtin as BuiltinKind]?.category ?? 'flights';

export function parseConnectorDefinition(row: Pick<ConnectorRow, 'kind' | 'builtin' | 'definition'>): any {
  const raw = JSON.parse(row.definition);
  if (row.kind === 'builtin' && row.builtin === 'travelpayouts') return BuiltinTravelpayoutsSchema.parse(raw);
  if (row.kind === 'builtin' && row.builtin === 'duffel') return BuiltinDuffelSchema.parse(raw);
  if (row.kind === 'builtin' && row.builtin === 'liteapi_flights') return BuiltinLiteApiFlightsSchema.parse(raw);
  if (row.kind === 'builtin' && row.builtin === 'liteapi_hotels') return BuiltinLiteApiHotelsSchema.parse(raw);
  if (row.kind === 'builtin') throw new Error(`Unknown built-in adapter ${row.builtin}`);
  return ConnectorDefinitionSchema.parse(raw) as ConnectorDefinition;
}

export function validateConnectorInput(kind: "generic" | "builtin", builtin: string | null, input: unknown, allowPrivate: boolean): { ok: boolean; errors: string[]; definition?: any } {
  if (kind === 'builtin' && builtin === 'duffel') {
    const r = BuiltinDuffelSchema.safeParse(input);
    if (!r.success) return { ok: false, errors: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
    const errs: string[] = [];
    if (r.data.supplierTimeoutMs >= r.data.timeoutMs) errs.push('supplierTimeoutMs must be lower than timeoutMs, so Duffel answers with the offers it has before GraceLink gives up');
    return { ok: errs.length === 0, errors: errs, definition: r.data };
  }
  if (kind === 'builtin' && (builtin === 'liteapi_flights' || builtin === 'liteapi_hotels')) {
    const r = (builtin === 'liteapi_flights' ? BuiltinLiteApiFlightsSchema : BuiltinLiteApiHotelsSchema).safeParse(input);
    if (!r.success) return { ok: false, errors: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
    const errs: string[] = [];
    if (r.data.paymentMethod === 'TRANSACTION_ID' && !r.data.publishableKey) errs.push('publishableKey: add the Payment SDK key from your LiteAPI dashboard (pk_live_… or pk_test_…), so customers can pay LiteAPI');
    if ('supplierTimeoutSec' in r.data && Number(r.data.supplierTimeoutSec) * 1000 >= r.data.timeoutMs) errs.push('supplierTimeoutSec must be lower than timeoutMs, so LiteAPI answers with the hotels it has before GraceLink gives up');
    return { ok: errs.length === 0, errors: errs, definition: r.data };
  }
  if (kind === 'builtin') {
    if (builtin !== 'travelpayouts') return { ok: false, errors: ['Unknown built-in adapter'] };
    const r = BuiltinTravelpayoutsSchema.safeParse(input);
    if (!r.success) return { ok: false, errors: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
    const errs: string[] = [];
    if (r.data.liveSearch.enabled && !r.data.liveSearch.host) errs.push('liveSearch.host is required when real-time search is enabled');
    if (r.data.deeplinkMode === 'partner_links_api' && !r.data.trs) errs.push('trs (project ID) is required for the Partner Links API');
    return { ok: errs.length === 0, errors: errs, definition: r.data };
  }
  const c = checkDefinition(input, { allowPrivate });
  return { ok: c.ok, errors: c.errors, definition: c.definition };
}

export function definitionSecrets(def: any): string[] {
  return Array.isArray(def?.secrets) ? def.secrets : [];
}

export async function listConnectors(db: Db): Promise<ConnectorRow[]> {
  return db.all<ConnectorRow>('SELECT * FROM connectors ORDER BY priority DESC, name');
}

export async function getConnector(db: Db, id: string): Promise<ConnectorRow | null> {
  return db.first<ConnectorRow>('SELECT * FROM connectors WHERE id=?', id);
}

export async function createConnector(db: Db, args: { id: string; kind: 'generic' | 'builtin'; builtin: string | null; definition: any; enabled?: boolean; userId?: string; note?: string }): Promise<ConnectorRow> {
  const t = now();
  const def = args.definition;
  const category = args.kind === 'builtin' ? builtinCategory(args.builtin) : def.category;
  const priority = args.kind === 'builtin' ? def.priority : def.limits.priority;
  await db.batch([
    { sql: 'INSERT INTO connectors(id,kind,builtin,name,category,enabled,definition,version,priority,postback_token,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)', params: [args.id, args.kind, args.builtin, def.name, category, args.enabled ? 1 : 0, JSON.stringify(def), priority, randomToken(24), t, t] },
    { sql: 'INSERT INTO connector_versions(connector_id,version,definition,note,created_by,created_at) VALUES(?,1,?,?,?,?)', params: [args.id, JSON.stringify(def), args.note ?? 'created', args.userId ?? null, t] },
  ]);
  return (await getConnector(db, args.id))!;
}

export async function updateConnectorDefinition(db: Db, row: ConnectorRow, def: any, userId: string, note?: string): Promise<ConnectorRow> {
  const t = now();
  const v = row.version + 1;
  const priority = row.kind === 'builtin' ? def.priority : def.limits.priority;
  const category = row.kind === 'builtin' ? builtinCategory(row.builtin) : def.category;
  await db.batch([
    { sql: 'UPDATE connectors SET definition=?, name=?, category=?, priority=?, version=?, updated_at=? WHERE id=?', params: [JSON.stringify(def), def.name, category, priority, v, t, row.id] },
    { sql: 'INSERT INTO connector_versions(connector_id,version,definition,note,created_by,created_at) VALUES(?,?,?,?,?,?)', params: [row.id, v, JSON.stringify(def), note ?? null, userId, t] },
  ]);
  return (await getConnector(db, row.id))!;
}

// ---------------- secrets ----------------

const aad = (connectorId: string, name: string) => `${connectorId}:${name}`;

export async function setSecret(app: AppContext, connectorId: string, name: string, value: string, userId: string) {
  const ct = await encryptSecret(value, app.env.ENCRYPTION_KEY, aad(connectorId, name));
  await app.db.run('INSERT INTO secrets(connector_id,name,ciphertext,hint,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(connector_id,name) DO UPDATE SET ciphertext=excluded.ciphertext, hint=excluded.hint, updated_by=excluded.updated_by, updated_at=excluded.updated_at',
    connectorId, name, ct, maskValue(value), userId, now());
}

export async function listSecretHints(db: Db, connectorId: string): Promise<{ name: string; hint: string; updated_at: number }[]> {
  return db.all('SELECT name, hint, updated_at FROM secrets WHERE connector_id=? ORDER BY name', connectorId);
}

export async function loadSecrets(app: AppContext, connectorId: string): Promise<Record<string, string>> {
  const rows = await app.db.all<{ name: string; ciphertext: string }>('SELECT name, ciphertext FROM secrets WHERE connector_id=?', connectorId);
  const out: Record<string, string> = {};
  for (const r of rows) out[r.name] = await decryptSecret(r.ciphertext, app.env.ENCRYPTION_KEY, aad(connectorId, r.name));
  return out;
}

// ---------------- adapter registry ----------------

/** Duffel's API host; local development only may point it at a mock (DEV_DUFFEL_BASE). */
export function duffelBase(env?: Env): string {
  return env?.ENVIRONMENT === 'development' && env.DEV_DUFFEL_BASE ? env.DEV_DUFFEL_BASE.replace(/\/$/, '') : DUFFEL_API;
}

/** LiteAPI's hosts; local development only may point them at a mock (DEV_LITEAPI_BASE). */
export function liteApiBases(env?: Env): [api: string, book: string] {
  const dev = env?.ENVIRONMENT === 'development' && env.DEV_LITEAPI_BASE ? env.DEV_LITEAPI_BASE.replace(/\/$/, '') : '';
  return dev ? [dev, dev] : [LITEAPI_API, LITEAPI_BOOK];
}

export function buildAdapter(row: Pick<ConnectorRow, 'id' | 'kind' | 'builtin' | 'definition'>, definitionOverride?: any, env?: Env): ProviderAdapter {
  const def = definitionOverride ?? parseConnectorDefinition(row);
  if (row.kind === 'builtin' && row.builtin === 'duffel') return new DuffelAdapter(row.id, { ...DUFFEL_DEFAULTS, ...def }, duffelBase(env));
  if (row.kind === 'builtin' && row.builtin === 'liteapi_flights') return new LiteApiFlightsAdapter(row.id, { ...LITEAPI_FLIGHTS_DEFAULTS, ...def }, ...liteApiBases(env));
  if (row.kind === 'builtin' && row.builtin === 'liteapi_hotels') return new LiteApiHotelsAdapter(row.id, { ...LITEAPI_HOTELS_DEFAULTS, ...def }, ...liteApiBases(env));
  if (row.kind === 'builtin' && row.builtin === 'travelpayouts') {
    const cfg: TravelpayoutsConfig = { ...TRAVELPAYOUTS_DEFAULTS, ...def, liveSearch: { ...TRAVELPAYOUTS_DEFAULTS.liveSearch, ...def.liveSearch } };
    return new TravelpayoutsAdapter(row.id, cfg, def.name);
  }
  return new GenericConnector({ id: row.id, definition: def });
}

export function postbackConfig(row: ConnectorRow) {
  const def: any = parseConnectorDefinition(row);
  return PostbackSchema.parse(def.postback ?? {});
}

export function adapterLimits(adapter: ProviderAdapter): { maxBytes: number; retries: number } {
  if (adapter instanceof GenericConnector) return { maxBytes: adapter.def.limits.maxResponseBytes, retries: adapter.def.limits.retries };
  // booking suppliers: never retry (an order or cancellation must not be sent twice); offer lists can be large
  if (isBookingSupplier(adapter)) return { maxBytes: 20_000_000, retries: 0 };
  return { maxBytes: 3_000_000, retries: 1 };
}
