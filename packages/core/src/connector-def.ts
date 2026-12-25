/**
 * Connector definition: the JSON document an admin builds in the wizard (and can import/export).
 * It contains NO secret values, only secret *names*; values live encrypted in the database.
 */
import * as z from 'zod';
import { CATEGORIES } from './schema';
import { QUERY_VARIABLES, RUNTIME_VARIABLES, validateTemplate } from './template';
import { validateMapping, type ResponseMapping } from './mapping';
import { assertSafeUrl } from './ssrf';

const secretName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Secret names: lowercase letters, digits, underscore');
const headerName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'Invalid header name');
const tmpl = z.string().max(20000);

export const AuthSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('api_key'), in: z.enum(['header', 'query']), name: z.string().min(1).max(64), secret: secretName, prefix: z.string().max(32).optional() }),
  z.object({ type: z.literal('bearer'), secret: secretName }),
  z.object({ type: z.literal('basic'), usernameSecret: secretName, passwordSecret: secretName }),
  z.object({
    type: z.literal('oauth2_cc'),
    tokenUrl: z.string().url(),
    clientIdSecret: secretName,
    clientSecretSecret: secretName,
    scope: z.string().max(500).optional(),
    audience: z.string().max(500).optional(),
    clientAuth: z.enum(['body', 'basic']).default('body'),
  }),
  z.object({
    type: z.literal('signature'),
    mode: z.enum(['hmac', 'hash']),
    algorithm: z.enum(['sha1', 'sha256', 'sha512', 'md5']),
    keySecret: secretName.optional(), // HMAC key
    stringToSign: tmpl, // template, may include {secret:x}, {timestamp}, {nonce}
    encoding: z.enum(['hex', 'base64']).default('hex'),
    in: z.enum(['header', 'query']),
    name: z.string().min(1).max(64),
  }),
]);
export type AuthDef = z.infer<typeof AuthSchema>;

export const PaginationSchema = z.object({
  type: z.enum(['none', 'page', 'offset', 'cursor']).default('none'),
  pageSize: z.number().int().min(1).max(500).default(50),
  maxPages: z.number().int().min(1).max(10).default(1),
  startPage: z.number().int().min(0).max(1).default(1),
  /** JSONPath to next cursor (cursor pagination) */
  cursorPath: z.string().max(200).optional(),
});

export const PollingSchema = z.object({
  enabled: z.boolean().default(false),
  /** path in the initial response holding the async search id */
  searchIdPath: z.string().max(200).default('$.search_id'),
  method: z.enum(['GET', 'POST']).default('GET'),
  path: z.string().max(2000).default('/results'),
  query: z.record(z.string(), tmpl).default({}),
  body: tmpl.optional(),
  intervalMs: z.number().int().min(250).max(10000).default(1500),
  maxAttempts: z.number().int().min(1).max(20).default(6),
  /** path that signals completion; if completeValue is set, it must equal it */
  completePath: z.string().max(200).optional(),
  completeValue: z.string().max(100).optional(),
  /** accumulate results from every poll (true) or use only the last response (false) */
  accumulate: z.boolean().default(false),
});

export const EndpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT']).default('GET'),
  path: z.string().max(2000).default('/'),
  query: z.record(z.string().max(100), tmpl).default({}),
  headers: z.record(headerName, tmpl).default({}),
  bodyType: z.enum(['none', 'json', 'form', 'xml', 'graphql']).default('none'),
  body: tmpl.optional(),
  graphqlQuery: z.string().max(20000).optional(),
  pagination: PaginationSchema.prefault({}),
  polling: PollingSchema.prefault({}),
});
export type EndpointDef = z.infer<typeof EndpointSchema>;

const FieldMapSchema = z.object({
  path: z.string().max(500).optional(),
  default: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
  template: z.string().max(1000).optional(),
  transforms: z.array(z.string().max(100)).max(10).optional(),
});

export const MappingSchema = z.object({
  format: z.enum(['json', 'xml', 'auto']).default('auto'),
  itemsPath: z.string().min(1).max(500),
  fields: z.record(z.string(), FieldMapSchema),
  namespaces: z.record(z.string(), z.string().max(300)).optional(),
  errorPath: z.string().max(500).optional(),
});

export const DeeplinkSchema = z.object({
  /** e.g. https://partner.example.com{deeplink}?aid={affiliate_id}&label={sub_id} */
  template: z.string().min(1).max(4000),
  marker: z.string().max(100).optional(),
  affiliateId: z.string().max(100).optional(),
  /** extra non-secret affiliate params usable as {param_name} */
  params: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().max(500)).default({}),
  /** hosts the final redirect may point to (defaults to the template's host) */
  allowedHosts: z.array(z.string().max(255)).max(20).default([]),
  /** the partner forbids changing its links (they already carry the affiliate ID): the template must be exactly
   *  {deeplink}, and no sub-ID is added, so bookings show in the partner's own reports only */
  fixedLinks: z.boolean().default(false),
});

export const LimitsSchema = z.object({
  rateLimit: z.object({ requests: z.number().int().min(1).max(100000), perSeconds: z.number().int().min(1).max(86400) }).default({ requests: 60, perSeconds: 60 }),
  timeoutMs: z.number().int().min(500).max(30000).default(8000),
  retries: z.number().int().min(0).max(3).default(1),
  cacheSeconds: z.number().int().min(0).max(86400).default(600),
  priority: z.number().int().min(0).max(100).default(50),
  maxResponseBytes: z.number().int().min(10_000).max(10_000_000).default(2_000_000),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).default([]), // empty = all
  currencies: z.array(z.string().regex(/^[A-Z]{3}$/)).default([]), // empty = all; otherwise results requested in first listed when traveler's isn't served
});

export const PostbackSchema = z.object({
  enabled: z.boolean().default(false),
  /** names of the query/body params the partner sends */
  params: z.object({
    subId: z.string().max(64).default('sub_id'),
    orderId: z.string().max(64).default('order_id'),
    amount: z.string().max(64).default('amount'),
    commission: z.string().max(64).default('commission'),
    currency: z.string().max(64).default('currency'),
    status: z.string().max(64).default('status'),
  }).prefault({}),
  /** map partner status values onto pending|confirmed|cancelled, e.g. {"paid":"confirmed"} */
  statusMap: z.record(z.string(), z.enum(['pending', 'confirmed', 'cancelled'])).default({}),
});

export const ConnectorDefinitionSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  name: z.string().min(2).max(80),
  description: z.string().max(1000).optional(),
  category: z.enum(CATEGORIES),
  protocol: z.enum(['rest', 'graphql', 'soap']).default('rest'),
  environment: z.enum(['sandbox', 'live']).default('sandbox'),
  baseUrls: z.object({ sandbox: z.string().max(500).optional(), live: z.string().max(500).optional() }),
  secrets: z.array(secretName).max(20).default([]),
  auth: z.array(AuthSchema).max(4).default([]),
  headers: z.record(headerName, tmpl).default({}),
  search: EndpointSchema,
  health: EndpointSchema.optional(),
  mapping: MappingSchema,
  deeplink: DeeplinkSchema,
  limits: LimitsSchema.prefault({}),
  postback: PostbackSchema.prefault({}),
  /** search multi-city by running each leg as a one-way search */
  multiCity: z.enum(['per_leg', 'unsupported']).default('per_leg'),
});
export type ConnectorDefinition = z.infer<typeof ConnectorDefinitionSchema>;

export const REQUEST_VARS = [...QUERY_VARIABLES, ...RUNTIME_VARIABLES] as const;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'x-forwarded-for', 'cf-connecting-ip', 'x-real-ip']);

export interface DefinitionCheck {
  ok: boolean;
  errors: string[];
  definition?: ConnectorDefinition;
}

/** Full validation: schema + template variables + secrets + URLs + mapping. */
export function checkDefinition(input: unknown, opts: { allowHttp?: boolean; allowPrivate?: boolean } = {}): DefinitionCheck {
  const parsed = ConnectorDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'definition'}: ${i.message}`) };
  }
  const d = parsed.data;
  const errors: string[] = [];
  const secrets = d.secrets;
  const vOpts = { allowedVars: REQUEST_VARS, secrets };
  const check = (where: string, t?: string) => { if (t) for (const e of validateTemplate(t, vOpts)) errors.push(`${where}: ${e}`); };

  const active = d.baseUrls[d.environment];
  if (!active) errors.push(`baseUrls.${d.environment}: a base URL for the ${d.environment} environment is required`);
  for (const [env, url] of Object.entries(d.baseUrls)) {
    if (!url) continue;
    try { const u = assertSafeUrl(url, opts); if (u.search || u.hash) errors.push(`baseUrls.${env}: must not contain a query string or fragment`); } catch (e) { errors.push(`baseUrls.${env}: ${(e as Error).message}`); }
    if (/\{/.test(url)) errors.push(`baseUrls.${env}: variables are not allowed in the base URL`);
  }
  for (const [k, v] of Object.entries(d.headers)) { if (FORBIDDEN_HEADERS.has(k.toLowerCase())) errors.push(`headers.${k}: header not allowed`); check(`headers.${k}`, v); }
  const checkEndpoint = (name: string, ep: EndpointDef) => {
    if (!ep.path.startsWith('/')) errors.push(`${name}.path must start with "/"`);
    if (/^\/\//.test(ep.path) || /:\/\//.test(ep.path)) errors.push(`${name}.path must be a path, not a URL`);
    check(`${name}.path`, ep.path);
    for (const [k, v] of Object.entries(ep.query)) check(`${name}.query.${k}`, v);
    for (const [k, v] of Object.entries(ep.headers)) { if (FORBIDDEN_HEADERS.has(k.toLowerCase())) errors.push(`${name}.headers.${k}: header not allowed`); check(`${name}.headers.${k}`, v); }
    check(`${name}.body`, ep.body);
    if (ep.bodyType === 'graphql' && !ep.graphqlQuery) errors.push(`${name}: GraphQL query document is required`);
    if (ep.bodyType !== 'none' && ep.bodyType !== 'graphql' && !ep.body) errors.push(`${name}: body template is required for body type ${ep.bodyType}`);
    if (ep.method === 'GET' && ep.bodyType !== 'none') errors.push(`${name}: GET requests cannot have a body`);
    if (ep.polling.enabled) {
      if (!ep.polling.path.startsWith('/')) errors.push(`${name}.polling.path must start with "/"`);
      check(`${name}.polling.path`, ep.polling.path);
      for (const [k, v] of Object.entries(ep.polling.query)) check(`${name}.polling.query.${k}`, v);
      check(`${name}.polling.body`, ep.polling.body);
    }
    if (ep.pagination.type === 'cursor' && !ep.pagination.cursorPath) errors.push(`${name}.pagination: cursorPath is required for cursor pagination`);
  };
  checkEndpoint('search', d.search);
  if (d.health) checkEndpoint('health', d.health);
  if (d.protocol === 'graphql' && d.search.bodyType !== 'graphql') errors.push('GraphQL connectors must use body type "graphql"');
  if (d.protocol === 'soap' && d.search.bodyType !== 'xml') errors.push('SOAP connectors must use body type "xml" (the SOAP envelope)');
  for (const a of d.auth) {
    if (a.type === 'signature') check('auth.signature.stringToSign', a.stringToSign);
    if (a.type === 'oauth2_cc') { try { assertSafeUrl(a.tokenUrl, opts); } catch (e) { errors.push(`auth.oauth2.tokenUrl: ${(e as Error).message}`); } }
    for (const key of ['secret', 'usernameSecret', 'passwordSecret', 'clientIdSecret', 'clientSecretSecret', 'keySecret'] as const) {
      const s = (a as Record<string, unknown>)[key];
      if (typeof s === 'string' && !secrets.includes(s)) errors.push(`auth.${a.type}.${key}: secret "${s}" is not declared`);
    }
    if (a.type === 'signature' && a.mode === 'hmac' && !a.keySecret) errors.push('auth.signature: HMAC mode needs a key secret');
    if (a.type === 'signature' && a.mode === 'hmac' && a.algorithm === 'md5') errors.push('auth.signature: HMAC-MD5 is not supported; use hash mode or SHA-256');
  }
  errors.push(...validateMapping(d.mapping as ResponseMapping, d.category).map((e) => `mapping: ${e}`));
  // deep link template: may use offer fields, affiliate fields and query vars; never secrets
  const dlVars = [...QUERY_VARIABLES, 'sub_id', 'marker', 'affiliate_id', 'click_id', 'deeplink', 'provider_offer_id', 'price', 'currency', 'airline', 'flight_number', 'depart_at', 'hotel_name', 'title', ...Object.keys(d.deeplink.params)];
  for (const e of validateTemplate(d.deeplink.template, { allowedVars: dlVars })) errors.push(`deeplink.template: ${e}`);
  if (!/^https:\/\//.test(d.deeplink.template) && !d.deeplink.template.startsWith('{deeplink')) errors.push('deeplink.template must start with https:// (or with {deeplink} when the provider returns absolute URLs)');
  if (d.deeplink.template.startsWith('{deeplink') && d.deeplink.allowedHosts.length === 0) errors.push('deeplink.allowedHosts is required when the provider supplies absolute URLs (open-redirect protection)');
  if (d.deeplink.fixedLinks) { if (d.deeplink.template !== '{deeplink}') errors.push('deeplink.template must be exactly {deeplink} when the partner\'s links may not be changed'); }
  else if (!d.deeplink.template.includes('{sub_id') && !d.deeplink.template.includes('{click_id')) errors.push('deeplink.template should include {sub_id} so conversions can be matched to clicks');
  return { ok: errors.length === 0, errors, definition: d };
}

/** A starter definition for the wizard. */
export function blankDefinition(category: z.infer<typeof ConnectorDefinitionSchema>['category'] = 'flights'): ConnectorDefinition {
  if (category === 'hotels') return blankHotelDefinition();
  return ConnectorDefinitionSchema.parse({
    name: 'New connector',
    category,
    baseUrls: { sandbox: 'https://api.example.com' },
    search: { method: 'GET', path: '/search', query: {} },
    mapping: { itemsPath: '$.results', fields: { price: { path: '$.price' } } },
    deeplink: { template: 'https://partner.example.com/{deeplink}?sub_id={sub_id}' },
  });
}

/**
 * Starting point for a hotel API: the usual hotel search parameters and every hotel field the
 * results page shows, with placeholder paths. The admin replaces URLs, parameter names and
 * paths with the partner's own (Test request + click-to-map), so nothing here is a real endpoint.
 */
export function blankHotelDefinition(): ConnectorDefinition {
  return ConnectorDefinitionSchema.parse({
    name: 'New hotel API',
    description: 'Hotel partner. Replace the base URL, search path, parameter names and field paths with the values from the partner\'s documentation.',
    category: 'hotels',
    baseUrls: { sandbox: 'https://api.example.com' },
    search: {
      method: 'GET',
      path: '/hotels/search',
      query: { city: '{location}', checkin: '{check_in}', checkout: '{check_out}', adults: '{adults}', rooms: '{rooms}', currency: '{currency}', lang: '{locale}' },
    },
    mapping: {
      itemsPath: '$.hotels',
      fields: {
        provider_offer_id: { path: 'id' },
        hotel_name: { path: 'name' },
        price: { path: 'price.total' },
        currency: { path: 'price.currency', transforms: ['upper'] },
        price_per_night: { path: 'price.per_night' },
        stars: { path: 'stars', transforms: ['number'] },
        rating: { path: 'review_score' },
        reviews: { path: 'review_count' },
        address: { path: 'address' },
        city: { path: 'city' },
        image: { path: 'photos[0]' },
        deeplink: { path: 'url' },
      },
    },
    deeplink: { template: 'https://partner.example.com/{deeplink}?aid={affiliate_id}&sub_id={sub_id}' },
  });
}
