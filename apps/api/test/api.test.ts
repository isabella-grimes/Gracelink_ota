/**
 * End-to-end API test on Node: real Hono app + SQLite, outbound HTTP served by a fake fetch.
 * Covers stage 2 (a flight partner added without code: search → redirect → postback) and stage 3/4 admin flows.
 */
import { readForecast } from '../src/weather';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, scheduled } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { pdfText } from './pdf-text';
import { mockHotels, mockLiteapiRates, mockTamreer, TAMREER_MOCK_CREDS } from '../dev/mock-provider';

const KEY = Buffer.alloc(32, 7).toString('base64');
const env = { ENCRYPTION_KEY: KEY, SETUP_TOKEN: 'setup-123', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const flush = async () => { await Promise.all(pending.splice(0)); };

const outbound: { url: string; headers: Record<string, string> }[] = [];
const liteBodies: any[] = [];
const tamreerCalls: { path: string; body: any; auth?: string }[] = [];
let tamreerRejectNextToken = false;
const realFetch = globalThis.fetch;
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  outbound.push({ url, headers });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const u = new URL(url);
  if (u.hostname === 'cloudflare-dns.com') return json({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] });
  if (u.hostname === 'api.example-flights.com') {
    if (headers['x-access-token'] !== 'fly-secret-token') return json({ error: 'Unauthorized' }, 401);
    const n = Number(u.searchParams.get('adults') || 1), flight = (o: object) => ({ from: 'RUH', currency: u.searchParams.get('currency'), ...o });
    return json({ results: [
      flight({ id: 'f1', to: 'LHR', total: 2450 * n, carrier: 'SV', number: '119', leaves: '2027-03-10T02:10:00+03:00', minutes: 420, stops: 0, back: '2027-03-17T10:00:00+00:00', back_stops: 0 }),
      flight({ id: 'f2', to: 'LGW', total: 1980 * n, carrier: 'TK', number: '145', leaves: '2027-03-10T05:00:00+03:00', minutes: 600, stops: 1, back: '2027-03-17T12:00:00+00:00', back_stops: 1 }),
    ] });
  }
  if (u.hostname === 'vv.muqeem.sa' && init.method === 'POST') {
    const body = JSON.parse(String(init.body || '{}'));
    tamreerCalls.push({ path: u.pathname, body, auth: headers.authorization });
    if (tamreerRejectNextToken && headers.authorization) { tamreerRejectNextToken = false; return json({ title: 'Unauthorized', status: 401 }, 401); }
    const r = mockTamreer(u.pathname, { authorization: headers.authorization }, body);
    return json(r.json, r.status);
  }
  if (u.hostname === 'api.liteapi.travel' && u.pathname === '/v3.0/hotels/rates' && init.method === 'POST') {
    if (headers['x-api-key'] !== 'sand_test_key') return json({ error: { code: 401, message: 'Unauthorized' } }, 401);
    liteBodies.push(JSON.parse(String(init.body)));
    return json(mockLiteapiRates(liteBodies[liteBodies.length - 1]));
  }
  if (u.hostname === 'sandbox.example-hotels.com' && u.pathname === '/v1/hotels/search') {
    if (headers['x-api-key'] !== 'demo-key' || !/^[0-9a-f]{64}$/.test(headers['x-signature'] || '')) return json({ error: { message: 'Invalid API key' } }, 401);
    const p = (k: string) => u.searchParams.get(k) || '';
    return json({ data: { hotels: mockHotels(p('city'), p('checkin'), p('checkout'), p('currency'), Number(p('page') || 1)) } });
  }
  return realFetch(input, init);
}) as typeof fetch;

let cookie = '';
let csrf = '';
async function call(method: string, path: string, body?: unknown, opts: { auth?: boolean; csrf?: string | null; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', ...(opts.headers || {}) };
  if (opts.auth !== false && cookie) headers.cookie = cookie;
  if (method !== 'GET' && opts.csrf !== null && csrf) headers['x-csrf-token'] = opts.csrf ?? csrf;
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  await flush();
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  const r = await call('POST', '/api/admin/setup', { setupToken: 'setup-123', email: 'owner@gracelink.example', password: 'correct horse battery staple' });
  expect(r.status).toBe(200);
  const login = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ email: 'owner@gracelink.example', password: 'correct horse battery staple' }) });
  expect(login.status).toBe(200);
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  csrf = ((await login.json()) as any).csrfToken;
  expect(cookie).toMatch(/^__Host-gl_admin=/);
  expect(login.headers.get('set-cookie')).toMatch(/HttpOnly/i);
  expect(login.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
});

describe('admin security', () => {
  it('answers the location question without a location where Cloudflare gives none', async () => {
    const r = await app.request('/api/geo');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(await r.json()).toEqual({ lat: null, lon: null, timezone: null });
  });

  it('gives the weather near a place, cached, and null when the service fails', async () => {
    const real = globalThis.fetch; const urls: string[] = []; let status = 200;
    globalThis.fetch = (async (u: any) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ properties: { timeseries: [
        { time: new Date(Date.now() - 60_000).toISOString(), data: { instant: { details: { cloud_area_fraction: 100, wind_speed: 7 } }, next_1_hours: { summary: { symbol_code: 'heavyrain' } } } },
        { time: new Date(Date.now() + 3600_000).toISOString(), data: { instant: { details: { cloud_area_fraction: 0, wind_speed: 1 } }, next_1_hours: { summary: { symbol_code: 'clearsky_day' } } } }] } }), { status });
    }) as typeof fetch;
    try {
      const get = async (q: string) => { const r = await app.request('/api/weather?' + q); return { status: r.status, body: (await r.json()) as any }; };
      expect((await get('lat=51.5&lon=-0.1')).body).toEqual({ weather: { kind: 'rain', intensity: 1, clouds: 1, wind: 7 } });
      expect((await get('lat=51.6&lon=-0.2')).status).toBe(200); // the same half degree: from the cache
      expect(urls).toEqual(['https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=51.5&lon=0']);
      for (const bad of ['', 'lat=91&lon=0', 'lat=1&lon=', 'lat=1&lon=0%26x']) expect((await get(bad)).status).toBe(400);
      status = 503;
      expect((await get('lat=10&lon=10')).body).toEqual({ weather: null });
      expect(urls).toHaveLength(2);
    } finally { globalThis.fetch = real; }
  });

  it('reads thunder, snow, fog and plain skies', () => {
    const at = (symbol: string, clouds: number) => readForecast({ properties: { timeseries: [{ time: '2026-01-01T00:00:00Z', data: { instant: { details: { cloud_area_fraction: clouds } }, next_1_hours: { summary: { symbol_code: symbol } } } }] } }, Date.parse('2026-01-01T00:30:00Z'))?.kind;
    expect(['rainandthunder', 'lightsnowshowers_day', 'fog', 'clearsky_night', 'partlycloudy_day', 'cloudy'].map((s, i) => at(s, [90, 60, 100, 5, 50, 100][i]))).toEqual(['storm', 'snow', 'fog', 'clear', 'cloudy', 'overcast']);
    expect(readForecast({}, 0)).toBeNull();
  });

  it('rejects setup twice, bad logins and missing CSRF', async () => {
    expect((await call('POST', '/api/admin/setup', { setupToken: 'setup-123', email: 'x@y.z', password: 'another long password' })).status).toBe(409);
    expect((await call('POST', '/api/admin/login', { email: 'owner@gracelink.example', password: 'wrong' }, { auth: false })).status).toBe(401);
    expect((await call('PUT', '/api/admin/settings', { searchCacheSeconds: 60 }, { csrf: null })).status).toBe(403);
    expect((await call('GET', '/api/admin/connectors', undefined, { auth: false })).status).toBe(401);
    expect((await call('PUT', '/api/admin/settings', { searchCacheSeconds: 60 }, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('enforces roles', async () => {
    expect((await call('POST', '/api/admin/users', { email: 'viewer@gracelink.example', role: 'viewer', password: 'viewer password 123' })).status).toBe(201);
    const login = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' }, body: JSON.stringify({ email: 'viewer@gracelink.example', password: 'viewer password 123' }) });
    const vCookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const vCsrf = ((await login.json()) as any).csrfToken;
    const r = await app.request('/api/admin/connectors/import', { method: 'POST', headers: { cookie: vCookie, 'x-csrf-token': vCsrf, 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(403);
    const ok = await app.request('/api/admin/connectors', { headers: { cookie: vCookie } });
    expect(ok.status).toBe(200);
  });

  it('blocks SSRF targets and bad templates when saving connectors', async () => {
    const ex = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/connectors/example-hotels-rest.json'), 'utf8'));
    ex.definition.baseUrls.sandbox = 'https://169.254.169.254';
    ex.definition.search.query.x = '{secret:not_declared}';
    const r = await call('POST', '/api/admin/connectors/import', ex);
    expect(r.status).toBe(400);
    expect(r.json.issues.join('\n')).toMatch(/private|reserved|IP/);
    expect(r.json.issues.join('\n')).toMatch(/not_declared/);
  });

  it('offers a valid hotel starter template, and hotel API templates import and save', async () => {
    const meta = await call('GET', '/api/admin/meta');
    expect(meta.json.blankHotels.category).toBe('hotels');
    expect(Object.keys(meta.json.blankHotels.mapping.fields)).toEqual(expect.arrayContaining(['hotel_name', 'price', 'currency', 'stars', 'image', 'deeplink']));
    const created = await call('POST', '/api/admin/connectors', { kind: 'generic', definition: meta.json.blankHotels, note: 'created' });
    expect(created.status).toBe(201);
    expect(created.json.connector.category).toBe('hotels');
    for (const f of readdirSync(join(import.meta.dirname, '../../../examples/connectors')).filter((n) => n.endsWith('.json') && !n.endsWith('.dev.json'))) {
      const file = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/connectors', f), 'utf8'));
      const r = await call('POST', '/api/admin/connectors/import', file);
      expect(r.status, f).toBe(201);
      expect(r.json.connector.enabled, f).toBe(false);
      await call('DELETE', `/api/admin/connectors/${r.json.connector.id}`);
    }
    await call('DELETE', `/api/admin/connectors/${created.json.connector.id}`);
  });

  it('tells the panel which keys are saved, masked and never in full', async () => {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/connectors/viator-tours.json'), 'utf8'));
    const { id } = (await call('POST', '/api/admin/connectors/import', file)).json.connector;
    const of = async () => { const r = await call('GET', '/api/admin/connectors'); return { text: r.text, conn: r.json.connectors.find((x: any) => x.id === id) }; };
    expect((await of()).conn.secrets).toEqual([]);
    expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(400);
    await call('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: 'viator-very-secret-key-1234' });
    const after = await of();
    expect(after.conn.secrets.map((x: any) => x.name)).toEqual(['api_key']);
    expect(after.text).not.toContain('viator-very-secret-key-1234');
    await call('DELETE', `/api/admin/connectors/${id}`);
  });
});

/** A flight partner as an admin would add it: the universal connector, no code. */
const FLIGHT_PARTNER = {
  name: 'Example Flights', category: 'flights', protocol: 'rest', environment: 'live', baseUrls: { live: 'https://api.example-flights.com' },
  secrets: ['api_token'], auth: [{ type: 'api_key', in: 'header', name: 'X-Access-Token', secret: 'api_token' }],
  search: { method: 'GET', path: '/v1/search', query: { from: '{origin}', to: '{destination}', out: '{depart_date}', back: '{return_date}', adults: '{adults}', currency: '{currency}' } },
  mapping: { format: 'json', itemsPath: '$.results', errorPath: '$.error', fields: {
    provider_offer_id: { path: 'id' }, price: { path: 'total' }, currency: { path: 'currency' }, airline: { path: 'carrier' }, flight_number: { template: '{carrier}{number}' }, origin: { path: 'from' }, destination: { path: 'to' },
    depart_at: { path: 'leaves' }, duration: { path: 'minutes' }, stops: { path: 'stops' }, return_depart_at: { path: 'back' }, return_stops: { path: 'back_stops' }, deeplink: { path: 'id' },
  } },
  deeplink: { template: 'https://www.example-flights.com/book/{deeplink}?marker={affiliate_id}.{sub_id}', affiliateId: '123456', allowedHosts: ['example-flights.com'] },
  postback: { enabled: true, params: { subId: 'sub_id', orderId: 'action_id', amount: 'price', commission: 'profit', currency: 'currency', status: 'state' }, statusMap: { paid: 'confirmed' } },
};
let flightPartner = '';

describe('stage 2: a flight partner end to end', () => {
  let searchId = '';
  let offerId = '';

  it('starts with the booking suppliers only, and leaves an old Travelpayouts connection out of everything', async () => {
    const list = await call('GET', '/api/admin/connectors');
    expect(list.json.connectors.map((c: any) => c.id).sort()).toEqual(['duffel_main', 'liteapi_flights_main', 'liteapi_hotels_main', 'viator_main']);
    // as a site that used the old built-in connection has it in its database
    await db.run("INSERT INTO connectors(id,kind,builtin,name,category,enabled,priority,definition,version,postback_token,created_at,updated_at) VALUES('tp_main','builtin','travelpayouts','Aviasales','flights',1,60,'{}',1,'tok',1,1)");
    await db.run("INSERT INTO clicks(id,connector_id,category,sub_id,status,created_at) VALUES('old1','tp_main','flights','glold','redirected',?)", Date.now());
    const migration = readFileSync(join(import.meta.dirname, '../migrations/0010_retire_travelpayouts.sql'), 'utf8');
    await db.run(migration.replace(/^--.*$/gm, ''));
    expect(await db.first("SELECT enabled FROM connectors WHERE id='tp_main'")).toEqual({ enabled: 0 });
    await db.run("UPDATE connectors SET enabled=1 WHERE id='tp_main'"); // even switched on by hand it must not break a search
    expect((await call('GET', '/api/admin/connectors')).json.connectors.some((c: any) => c.id === 'tp_main')).toBe(false);
    expect((await call('GET', '/api/admin/connectors/tp_main')).status).toBe(404);
    expect((await call('POST', '/api/admin/connectors/tp_main/enabled', { enabled: true })).status).toBe(404);
    const r = await call('POST', '/api/search', { category: 'flights', tripType: 'oneway', origin: 'RUH', destination: 'LHR', departDate: future(50), adults: 1, currency: 'SAR' }, { auth: false });
    expect(r.status).toBe(200);
    expect(r.json.providers).toEqual([]);
    // past clicks keep the partner's name in the report
    expect((await call('GET', '/api/admin/analytics')).json.connectors.find((c: any) => c.id === 'tp_main')).toMatchObject({ name: 'Aviasales', clicks: 1 });
    // the next update deletes it, with its token, logs and clicks; customers' WhatsApp requests and commissions stay
    await db.run("INSERT INTO clicks(id,connector_id,category,sub_id,status,channel,created_at) VALUES('old2','tp_main','flights','glold2','redirected','whatsapp',1), ('old3','liteapi_flights_main','flights','glold3','redirected','partner',1)");
    await db.run("INSERT INTO secrets(connector_id,name,ciphertext,hint,updated_at) VALUES('tp_main','token','x','••••1234',1), ('duffel_main','kept','x','••••1234',1)");
    await db.run("INSERT INTO provider_logs(connector_id,label,created_at) VALUES('tp_main','search',1)");
    await db.run("INSERT INTO conversions(id,connector_id,external_id,commission,created_at,updated_at) VALUES('conv-old','tp_main','e1',5,1,1)");
    const remove = readFileSync(join(import.meta.dirname, '../migrations/0011_delete_travelpayouts.sql'), 'utf8').replace(/^--.*$/gm, '').split(/;\s*$/m).filter((x) => x.trim());
    for (let twice = 0; twice < 2; twice++) for (const statement of remove) await db.run(statement);
    const left = async (table: string) => (await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'connectors' ? 'id' : 'connector_id'}='tp_main'`))!.n;
    expect([await left('connectors'), await left('secrets'), await left('provider_logs'), await left('clicks'), await left('conversions')]).toEqual([0, 0, 0, 1, 1]);
    expect((await db.all<{ id: string }>("SELECT id FROM clicks WHERE id LIKE 'old%' ORDER BY id")).map((x) => x.id)).toEqual(['old2', 'old3']);
    expect(await db.first("SELECT COUNT(*) AS n FROM secrets WHERE name='kept'")).toEqual({ n: 1 });
    expect(await db.all("SELECT user_email, action FROM audit_log WHERE target_id='tp_main'")).toEqual([{ user_email: 'site update', action: 'connector.deleted' }]);
    for (const sql of ["DELETE FROM clicks WHERE id LIKE 'old%'", "DELETE FROM secrets WHERE name='kept'", "DELETE FROM conversions WHERE id='conv-old'"]) await db.run(sql);
  });

  it('adds the partner, stores its token encrypted and masked', async () => {
    const made = await call('POST', '/api/admin/connectors', { kind: 'generic', definition: { ...FLIGHT_PARTNER, postback: { ...FLIGHT_PARTNER.postback, enabled: false } } });
    expect(made.status).toBe(201);
    flightPartner = made.json.connector.id;
    expect(made.json.connector.enabled).toBe(false);
    // cannot enable without the token
    expect((await call('POST', `/api/admin/connectors/${flightPartner}/enabled`, { enabled: true })).status).toBe(400);
    expect((await call('PUT', `/api/admin/connectors/${flightPartner}`, { definition: FLIGHT_PARTNER, note: 'postbacks on' })).status).toBe(200);
    const s = await call('PUT', `/api/admin/connectors/${flightPartner}/secrets/api_token`, { value: 'fly-secret-token' });
    expect(s.status).toBe(200);
    expect(s.json.secrets[0].hint).toBe('••••oken');
    const stored = await db.first<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE name=?', 'api_token');
    expect(stored!.ciphertext).toMatch(/^v1:/);
    expect(stored!.ciphertext).not.toContain('fly-secret-token');
    expect((await call('POST', `/api/admin/connectors/${flightPartner}/enabled`, { enabled: true })).status).toBe(200);
    const detail = await call('GET', `/api/admin/connectors/${flightPartner}`);
    expect(detail.text).not.toContain('fly-secret-token');
    expect(detail.json.connector.version).toBe(2);
  });

  it('searches, merges and returns offers without deep links or secrets', async () => {
    const r = await call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'RUH', destination: 'LHR', departDate: future(60), returnDate: future(67), adults: 1, currency: 'SAR' }, { auth: false });
    expect(r.status).toBe(200);
    expect(r.json.offers).toHaveLength(2);
    expect(r.json.offers[0].price).toBe(1980); // cheapest first
    expect(r.json.providers[0]).toMatchObject({ status: 'ok', count: 2 });
    // for the boarding passes: the colours of these airlines and the cities of these airports, nothing more
    expect(Object.fromEntries(Object.entries(r.json.airlines).map(([code, look]: any) => [code, look.name]))).toEqual({ SV: 'Saudia', TK: 'Turkish Airlines' });
    expect(r.json.cities).toEqual({ RUH: 'Riyadh', LHR: 'London', LGW: 'London' });
    expect(r.text).not.toContain('fly-secret-token');
    expect(outbound.some((o) => o.url.includes('example-flights.com/v1/search') && o.url.includes('currency=SAR'))).toBe(true);
    searchId = r.json.search_id;
    offerId = r.json.offers[0].id;
    const logs = await call('GET', '/api/admin/logs');
    expect(logs.json.logs.length).toBeGreaterThan(0);
    expect(logs.text).not.toContain('fly-secret-token');
  });

  it('serves repeated searches from cache', async () => {
    const before = outbound.filter((o) => o.url.includes('example-flights.com/v1/search')).length;
    const r = await call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'RUH', destination: 'LHR', departDate: future(60), returnDate: future(67), adults: 1, currency: 'SAR' }, { auth: false });
    expect(r.json.cached).toBe(true);
    expect(outbound.filter((o) => o.url.includes('example-flights.com/v1/search')).length).toBe(before);
  });

  it('validates public input', async () => {
    const r = await call('POST', '/api/search', { category: 'flights', origin: 'RUH', destination: 'LHR', departDate: '2001-01-01' }, { auth: false });
    expect(r.status).toBe(400);
  });

  it('redirects through /api/go with an affiliate marker + sub-id and logs the click', async () => {
    const r = await call('GET', `/api/go/${searchId}/${offerId}`, undefined, { auth: false });
    expect(r.status).toBe(302);
    const loc = r.headers.get('location')!;
    expect(loc).toMatch(/^https:\/\/www\.example-flights\.com\/book\/f2\?marker=123456\.gl[a-z0-9]+$/);
    const subId = loc.split('marker=123456.')[1];
    const click = await db.first<{ sub_id: string; status: string; connector_id: string }>('SELECT * FROM clicks WHERE sub_id=?', subId);
    expect(click).toMatchObject({ status: 'redirected', connector_id: flightPartner });

    // conversion postback matched by sub-id ("marker.subid" form accepted)
    const partner = (await call('GET', `/api/admin/connectors/${flightPartner}`)).json.connector;
    const pbPath = new URL(partner.postbackUrl).pathname;
    const pb = await call('GET', `${pbPath}?sub_id=123456.${subId}&action_id=A1&price=2000&profit=40&currency=sar&state=paid`, undefined, { auth: false });
    expect(pb.json).toEqual({ ok: true, matched_click: true });
    expect((await call('GET', `${pbPath.replace(/[^/]+$/, 'wrong-token')}?sub_id=x`, undefined, { auth: false })).status).toBe(404);

    const a = await call('GET', '/api/admin/analytics');
    expect(a.json.totals).toMatchObject({ clicks: 1, conversions: 1, commission: 40 });
    expect(a.json.totals.searches).toBeGreaterThanOrEqual(2);
    expect(a.json.connectors[0]).toMatchObject({ id: flightPartner, clicks: 1, conversions: 1 });
  });

  it('logs failed redirects for expired/unknown offers', async () => {
    const r = await call('GET', `/api/go/${searchId}/doesnotexist`, undefined, { auth: false });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toMatch(/redirect-error/);
    expect((await call('GET', '/api/admin/clicks?status=failed')).json.clicks.length).toBe(1);
  });
});

describe('stage 3: universal connector via import + test + versions', () => {
  let id = '';
  it('imports the example connector disabled, tests it with saved secrets, enables it, searches hotels', async () => {
    const ex = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/connectors/example-hotels-rest.json'), 'utf8'));
    const imp = await call('POST', '/api/admin/connectors/import', ex);
    expect(imp.status).toBe(201);
    id = imp.json.connector.id;
    expect(imp.json.connector.enabled).toBe(false);
    await call('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: 'demo-key' });
    await call('PUT', `/api/admin/connectors/${id}/secrets/api_secret`, { value: 'demo-secret-xyz' });
    // draft with a smaller page size to exercise pagination (page 1 full → fetch page 2)
    const draft = { ...ex.definition, search: { ...ex.definition.search, pagination: { ...ex.definition.search.pagination, pageSize: 8 } } };
    const t = await call('POST', '/api/admin/connectors/test', { connectorId: id, kind: 'generic', definition: draft, query: { location: 'London', destination: 'London', departDate: future(30), returnDate: future(33), adults: 2 } });
    expect(t.status).toBe(200);
    expect(t.json.ok).toBe(true);
    expect(t.json.offerCount).toBe(11); // 8 on page 1 + 3 on page 2
    expect(t.json.offers[0]).toMatchObject({ category: 'hotels', currency: 'GBP' });
    expect(t.json.previews[0].data.data.hotels.length).toBe(8);
    expect(t.json.sampleDeepLink).toMatch(/^https:\/\/www\.example-hotels\.com\/book\/tok_1_0\?aid=YOUR_AFFILIATE_ID&label=gl_test_subid/);
    expect(JSON.stringify(t.json.exchanges)).not.toContain('demo-key');
    expect(t.json.exchanges[0].requestHeaders['X-Api-Key']).toBe('***');
    expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
    const cats = await call('GET', '/api/categories', undefined, { auth: false });
    expect(cats.json.categories).toEqual(['flights', 'hotels']);
    const s = await call('POST', '/api/search', { category: 'hotels', destination: 'London', location: 'London', departDate: future(30), returnDate: future(33), adults: 2, currency: 'GBP' }, { auth: false });
    expect(s.json.offers.length).toBe(8); // saved definition: pageSize 50, page 1 returned 8 → no page 2
    expect(s.json.offers[0].display_currency).toBe('GBP');
  });

  it('keeps version history, rolls back, exports without secrets', async () => {
    const cur = (await call('GET', `/api/admin/connectors/${id}`)).json.connector;
    const def = { ...cur.definition, limits: { ...cur.definition.limits, priority: 80 } };
    expect((await call('PUT', `/api/admin/connectors/${id}`, { definition: def, baseVersion: cur.version })).status).toBe(200);
    expect((await call('PUT', `/api/admin/connectors/${id}`, { definition: def, baseVersion: cur.version })).status).toBe(409);
    const vs = await call('GET', `/api/admin/connectors/${id}/versions`);
    expect(vs.json.versions.map((v: any) => v.version)).toEqual([2, 1]);
    const rb = await call('POST', `/api/admin/connectors/${id}/rollback`, { version: 1 });
    expect(rb.json.connector.version).toBe(3);
    expect(rb.json.connector.priority).toBe(50);
    const exp = await call('GET', `/api/admin/connectors/${id}/export`);
    expect(exp.json.format).toBe('gracelink-connector');
    expect(exp.text).not.toContain('demo-key');
    const auditRows = await call('GET', '/api/admin/audit');
    const actions = auditRows.json.audit.map((a: any) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['connector.imported', 'secret.set', 'connector.rolled_back', 'connector.exported']));
    expect(auditRows.text).not.toContain('demo-secret-xyz');
  });
});

describe('LiteAPI hotels connector (example file)', () => {
  it('imports, tests, searches with the white-label deep link carrying the click reference', async () => {
    const ex = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/connectors/liteapi-hotels.json'), 'utf8'));
    const imp = await call('POST', '/api/admin/connectors/import', ex);
    expect(imp.status).toBe(201);
    const id = imp.json.connector.id;
    await call('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: 'sand_test_key' });
    const t = await call('POST', '/api/admin/connectors/test', { connectorId: id, kind: 'generic', definition: ex.definition, query: { location: 'Riyadh', destination: 'RUH', departDate: future(40), returnDate: future(42), adults: 3, rooms: 2, currency: 'SAR' } });
    expect(t.status).toBe(200);
    expect(t.json.ok).toBe(true);
    expect(liteBodies.at(-1)).toMatchObject({ iataCode: 'RUH', checkin: future(40), checkout: future(42), currency: 'SAR', occupancies: [{ adults: 2 }, { adults: 1 }], includeHotelData: true });
    expect(t.json.offerCount).toBe(3);
    const first = t.json.offers.find((o: any) => o.provider_offer_id === 'lp1a2b3');
    // cheapest room of the hotel, and hotel details joined from hotels[] by id
    expect(first).toMatchObject({ price: 300 * 2 * 2, currency: 'SAR', hotel_name: 'Corniche Grand', stars: 3, rating: 8.1, reviews: 210, city: 'Riyadh', image: 'https://picsum.photos/seed/lite0/480/320' });
    expect(t.json.offers.find((o: any) => o.provider_offer_id === 'lp4c5d6').hotel_name).toBe('Al Olaya Residence');
    expect(JSON.stringify(t.json.exchanges)).not.toContain('sand_test_key');

    expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
    const s = await call('POST', '/api/search', { category: 'hotels', destination: 'RUH', location: 'Riyadh', departDate: future(40), returnDate: future(42), adults: 2, rooms: 1, currency: 'SAR', locale: 'ar' }, { auth: false });
    const lite = s.json.offers.find((o: any) => o.provider_id === id);
    expect(lite).toMatchObject({ hotel_name: 'Corniche Grand', price: 600 });
    const go = await call('GET', `/api/go/${s.json.search_id}/${lite.id}`, undefined, { auth: false });
    expect(go.status).toBe(302);
    const loc = new URL(go.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://whitelabel.example.com/hotels/lp1a2b3');
    const sub = loc.searchParams.get('clientReference')!;
    expect(sub).toMatch(/^gl[a-z0-9]+$/);
    expect(JSON.parse(loc.searchParams.get('customTags')!)).toEqual({ CLICK_ID: sub });
    expect(JSON.parse(atob(loc.searchParams.get('occupancies')!))).toEqual([{ adults: 2 }]);
    expect(loc.searchParams.get('language')).toBe('ar');
    expect(await db.first('SELECT connector_id FROM clicks WHERE sub_id=?', sub)).toEqual({ connector_id: id });
    // switch it off again so later tests see the same partners as before
    await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: false });
  });
});

describe('stage 4: CMS + settings', () => {
  it('validates and saves content, exposes it publicly', async () => {
    const save = (w: object) => call('PUT', '/api/admin/content/widgets', { value: [{ id: 'w', title: 'Partner', ...w }] });
    expect((await save({ code: '<script async src="https://evil.example/x.js"></script>' })).status).toBe(400);
    expect((await save({ code: 'hello' })).json.issues?.join() ?? '').toContain('Travelpayouts');
    const w = await save({ code: '<script async src="https://tpwgt.com/content?trs=1&shmarker=2&promo_id=3" charset="utf-8"></script>', width: 'large' });
    expect(w.status).toBe(200);
    // an entry saved before the partners section existed (only the script's address) still works
    expect((await save({ placement: 'home', scriptUrl: 'https://tp.media/content?promo_id=1' })).json.value[0]).toMatchObject({ code: 'https://tp.media/content?promo_id=1', width: 'medium', active: true });
    const ok = await call('PUT', '/api/admin/content/popular_routes', { value: [{ origin: 'RUH', destination: 'LHR' }] });
    expect(ok.status).toBe(200);
    // the home page's heading with the flashing titles above the Search button; one saved before they existed still works
    const text = (en: string) => ({ en, ar: '' }), banner = { id: 'hero', title: text('The world'), subtitle: text('Compare') };
    expect((await call('PUT', '/api/admin/content/banners', { value: [banner] })).json.value[0]).toEqual({ ...banner, active: true });
    const flash = text('Are you ready to take off?\nFollow the sun');
    expect((await call('PUT', '/api/admin/content/banners', { value: [{ ...banner, flash }] })).status).toBe(200);
    const pub = await call('GET', '/api/content', undefined, { auth: false });
    expect(pub.json.banners[0].flash).toEqual(flash);
    expect(pub.json.popular_routes).toEqual([{ origin: 'RUH', destination: 'LHR' }]);
    expect(pub.json.contacts.offices.find((o: any) => o.id === 'sa').phones).toContain('+966 53 665 2276');
  });
  it('updates settings with validation', async () => {
    expect((await call('PUT', '/api/admin/settings', { currencies: ['SAR', 'XYZ'], rates: { SAR: 3.75 } })).status).toBe(400);
    expect((await call('PUT', '/api/admin/settings', { maxResults: 120, publicSearchPerMinute: 44 })).status).toBe(200);
    const r = await call('PUT', '/api/admin/settings', { defaultCurrency: 'GBP', searchCacheSeconds: 300 });
    // only what was sent changes: the others keep their value, not the default
    expect(r.json.settings).toMatchObject({ searchCacheSeconds: 300, maxResults: 120, publicSearchPerMinute: 44 });
    await call('PUT', '/api/admin/settings', { maxResults: 300, publicSearchPerMinute: 30 });
    expect(r.json.settings).toMatchObject({ defaultCurrency: 'GBP', searchCacheSeconds: 300 });
  });
});

describe('GraceLink own bookings via WhatsApp', () => {
  const search = (extra: Record<string, unknown> = {}) => call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'RUH', destination: 'LON', departDate: future(60), returnDate: future(67), adults: 2, currency: 'SAR', ...extra }, { auth: false });
  const fare = { id: 'ruh-lhr-sv', airline: 'SV', airline_name: 'Saudia', flight_number: '119', origin: 'RUH', destination: 'LHR', trip: 'round', from: future(1), to: future(90), depart_time: '02:10', arrive_time: '06:40', return_depart_time: '22:00', price_adult: 2100, currency: 'SAR', baggage: '2 × 23 kg' };

  it('validates and saves fares and rules, and keeps them out of the public content', async () => {
    expect((await call('PUT', '/api/admin/content/own_fares', { value: [{ ...fare, airline: 'Saudia' }] })).status).toBe(400);
    expect((await call('PUT', '/api/admin/content/own_booking', { value: { enabled: true, whatsapp: 'call me' } })).status).toBe(400);
    expect((await call('PUT', '/api/admin/content/own_fares', { value: [fare] })).status).toBe(200);
    // switched off: nothing shows yet
    expect((await search()).json.offers.some((o: any) => o.own_booking)).toBe(false);
    const r = await call('PUT', '/api/admin/content/own_booking', { value: { enabled: true, whatsapp: '+966 55 043 0050', rules: [{ id: 'sv', airlines: ['SV'], origins: ['RUH'], destinations: [] }] } });
    expect(r.status).toBe(200);
    const pub = await call('GET', '/api/content', undefined, { auth: false });
    expect(pub.json.own_booking).toBeUndefined();
    expect(pub.json.own_fares).toBeUndefined();
    expect(pub.text).not.toContain('550430050');
  });

  it('shows own fares and flags partner flights matched by a rule', async () => {
    const r = await search();
    expect(r.status).toBe(200);
    const own = r.json.offers.find((o: any) => o.provider_id === 'gracelink');
    expect(own).toMatchObject({ price: 4200, flight_number: 'SV119', baggage: '2 × 23 kg', own_booking: { kind: 'own_fare' } });
    const sv = r.json.offers.find((o: any) => o.provider_id === flightPartner && o.airline === 'SV');
    const tk = r.json.offers.find((o: any) => o.airline === 'TK');
    expect(sv.own_booking).toEqual({ kind: 'rule' });
    expect(tk.own_booking).toBeUndefined();
    expect(r.json.providers.find((p: any) => p.provider_id === 'gracelink')).toMatchObject({ status: 'ok', count: 1 });
  });

  it('hands the choice to WhatsApp with a reference, logs the request, and keeps partner links working', async () => {
    const r = await search();
    const sid = r.json.search_id;
    const own = r.json.offers.find((o: any) => o.provider_id === 'gracelink');
    const sv = r.json.offers.find((o: any) => o.provider_id === flightPartner && o.airline === 'SV');
    const tk = r.json.offers.find((o: any) => o.airline === 'TK');

    const g = await call('GET', `/api/go/${sid}/${own.id}`, undefined, { auth: false });
    expect(g.status).toBe(302);
    const loc = new URL(g.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://wa.me/966550430050');
    const text = loc.searchParams.get('text')!;
    expect(text).toContain('RUH → LHR · Saudia SV119');
    expect(text).toContain('Travellers: 2 adult(s)');
    const ref = text.match(/Reference: (GL[A-Z0-9]+)/)![1];
    const row = await db.first<any>('SELECT * FROM clicks WHERE sub_id=?', ref.toLowerCase());
    expect(row).toMatchObject({ channel: 'whatsapp', connector_id: 'gracelink', target_host: 'wa.me', lead_status: 'new', status: 'redirected' });
    expect(JSON.parse(row.details)).toMatchObject({ kind: 'own_fare', fare_id: 'ruh-lhr-sv', adults: 2, origin: 'RUH', destination: 'LHR' });

    // rule-matched partner flight: partner button by default, WhatsApp only when chosen
    expect(new URL((await call('GET', `/api/go/${sid}/${sv.id}`, undefined, { auth: false })).headers.get('location')!).hostname).toBe('www.example-flights.com');
    const w = await call('GET', `/api/go/${sid}/${sv.id}?via=whatsapp`, undefined, { auth: false });
    expect(new URL(w.headers.get('location')!).hostname).toBe('wa.me');
    expect(new URL(w.headers.get('location')!).searchParams.get('text')).toContain('Seen on: Example Flights');
    // a flight no rule matches cannot be sent to WhatsApp
    expect(new URL((await call('GET', `/api/go/${sid}/${tk.id}?via=whatsapp`, undefined, { auth: false })).headers.get('location')!).hostname).toBe('www.example-flights.com');

    const a = await call('GET', '/api/admin/analytics');
    expect(a.json.totals.whatsappRequests).toBe(2);
    expect(a.json.connectors.find((c: any) => c.id === 'gracelink')).toMatchObject({ name: 'GraceLink Travel (own fares)', deleted: false, whatsapp: 1, clicks: 0 });
    expect(a.json.connectors.find((c: any) => c.id === flightPartner).whatsapp).toBe(1);
  });

  it('lets the team track each request', async () => {
    const list = await call('GET', '/api/admin/clicks?channel=whatsapp');
    expect(list.json.clicks).toHaveLength(2);
    const c = list.json.clicks[0];
    expect(c.reference).toBe(c.sub_id.toUpperCase());
    expect(c.details.origin).toBe('RUH');
    expect((await call('PUT', `/api/admin/clicks/${c.id}/lead`, { status: 'booked' })).status).toBe(400);
    expect((await call('PUT', `/api/admin/clicks/${c.id}/lead`, { status: 'issued', note: 'PNR ABC123' })).status).toBe(200);
    const partnerClick = await db.first<{ id: string }>("SELECT id FROM clicks WHERE channel='partner' LIMIT 1");
    expect((await call('PUT', `/api/admin/clicks/${partnerClick!.id}/lead`, { status: 'issued' })).status).toBe(404);
    const issued = await call('GET', '/api/admin/clicks?channel=whatsapp&lead=issued');
    expect(issued.json.clicks).toHaveLength(1);
    expect(issued.json.clicks[0]).toMatchObject({ lead_status: 'issued', lead_note: 'PNR ABC123' });
    expect((await call('GET', '/api/admin/analytics')).json.totals.whatsappIssued).toBe(1);
    expect((await call('GET', '/api/admin/audit')).json.audit.some((x: any) => x.action === 'lead.updated' && x.target_id === c.id)).toBe(true);
  });

  it('stops WhatsApp hand-offs when switched off', async () => {
    const r = await search();
    const own = r.json.offers.find((o: any) => o.provider_id === 'gracelink');
    await call('PUT', '/api/admin/content/own_booking', { value: { enabled: false, whatsapp: '+966 55 043 0050', rules: [] } });
    const g = await call('GET', `/api/go/${r.json.search_id}/${own.id}`, undefined, { auth: false });
    expect(g.headers.get('location')).toMatch(/redirect-error/);
    expect((await search()).json.offers.some((o: any) => o.own_booking)).toBe(false);
  });
});

describe('KSA visa services via WhatsApp', () => {
  const form = { service: 'exit_reentry_multiple', name: 'Ahmed Khan', phone: '+966 55 111 2222', iqama: '2123456789', nationality: 'Pakistan', duration_months: 3, travel_date: future(20), notes: 'Family trip', locale: 'en', consent: true };

  it('is off by default and hides its setup from the public content', async () => {
    expect((await call('GET', '/api/visa', undefined, { auth: false })).json).toMatchObject({ enabled: false, services: [] });
    expect((await call('POST', '/api/visa/request', form, { auth: false })).status).toBe(404);
    expect((await call('GET', '/api/content', undefined, { auth: false })).json.visa_setup).toBeUndefined();
  });

  it('validates and saves the setup, and lists active services publicly without the number', async () => {
    const def = (await call('GET', '/api/admin/content')).json.visa_setup;
    expect(def.services.map((s: any) => s.id)).toContain('exit_reentry_single');
    expect((await call('PUT', '/api/admin/content/visa_setup', { value: { ...def, enabled: true, services: [...def.services, def.services[0]] } })).status).toBe(400);
    expect((await call('PUT', '/api/admin/content/visa_setup', { value: { ...def, enabled: true, officialCheckUrl: 'http://insecure.example' } })).status).toBe(400);
    const services = def.services.map((s: any) => (s.id === 'final_exit' ? { ...s, active: false } : s));
    expect((await call('PUT', '/api/admin/content/visa_setup', { value: { ...def, enabled: true, whatsapp: '+966 55 563 0681', services } })).status).toBe(200);
    const pub = await call('GET', '/api/visa', undefined, { auth: false });
    expect(pub.json.enabled).toBe(true);
    expect(pub.json.officialCheckUrl).toBe('https://vv.muqeem.sa/');
    expect(pub.json.services.map((s: any) => s.id)).not.toContain('final_exit');
    expect(pub.text).not.toContain('5630681');
  });

  it('sends the request to WhatsApp, keeps only the last 4 iqama digits, and checks the form', async () => {
    expect((await call('POST', '/api/visa/request', { ...form, iqama: '123' }, { auth: false })).status).toBe(400);
    expect((await call('POST', '/api/visa/request', { ...form, consent: false }, { auth: false })).status).toBe(400);
    expect((await call('POST', '/api/visa/request', { ...form, website: 'spam' }, { auth: false })).status).toBe(400);
    expect((await call('POST', '/api/visa/request', { ...form, service: 'final_exit' }, { auth: false })).status).toBe(404);
    const r = await call('POST', '/api/visa/request', form, { auth: false });
    expect(r.status).toBe(200);
    expect(r.json.reference).toMatch(/^VS[A-Z0-9]{10}$/);
    const u = new URL(r.json.whatsappUrl);
    expect(u.origin + u.pathname).toBe('https://wa.me/966555630681');
    const text = u.searchParams.get('text')!;
    expect(text).toContain('Service: Exit/re-entry visa (multiple)');
    expect(text).toContain('Iqama: 2123456789');
    expect(text).toContain('Duration: 3 month(s)');
    expect(text).toContain(`Reference: ${r.json.reference}`);
    const row = await db.first<any>('SELECT * FROM visa_requests WHERE reference=?', r.json.reference);
    expect(row).toMatchObject({ service_id: 'exit_reentry_multiple', name: 'Ahmed Khan', iqama_masked: '••••••6789', duration_months: 3, status: 'new' });
    expect(JSON.stringify(row)).not.toContain('2123456789');
    const ar = await call('POST', '/api/visa/request', { ...form, service: 'visa_status', iqama: '', locale: 'ar', duration_months: 6 }, { auth: false });
    const arText = new URL(ar.json.whatsappUrl).searchParams.get('text')!;
    expect(arText).toContain('الخدمة: الاستعلام عن حالة التأشيرة');
    expect(arText).not.toContain('المدة'); // this service does not ask for a duration
  });

  it('lets the team track and delete requests', async () => {
    const list = await call('GET', '/api/admin/visa-requests');
    expect(list.json.requests).toHaveLength(2);
    const id = list.json.requests.find((x: any) => x.service_id === 'exit_reentry_multiple').id;
    expect((await call('PUT', `/api/admin/visa-requests/${id}`, { status: 'issued' })).status).toBe(400);
    expect((await call('PUT', `/api/admin/visa-requests/${id}`, { status: 'done', note: 'Issued via Absher' })).status).toBe(200);
    expect((await call('GET', '/api/admin/visa-requests?status=done')).json.requests[0]).toMatchObject({ id, team_note: 'Issued via Absher' });
    expect((await call('GET', '/api/admin/analytics')).json.totals.visaRequests).toBe(2);
    expect((await call('DELETE', `/api/admin/visa-requests/${id}`)).status).toBe(200);
    expect((await call('GET', '/api/admin/visa-requests')).json.requests).toHaveLength(1);
    const actions = (await call('GET', '/api/admin/audit')).json.audit.map((a: any) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['visa_request.updated', 'visa_request.deleted']));
  });

  it('rate-limits requests per visitor', async () => {
    let last = 200;
    for (let i = 0; i < 11; i++) last = (await call('POST', '/api/visa/request', form, { auth: false, headers: { 'cf-connecting-ip': '198.51.100.7' } })).status;
    expect(last).toBe(429);
  });
});

describe('global visas and general services', () => {
  const person = { given_name: 'Sara', family_name: 'Malik', born_on: '1990-05-06', passport_expiry: future(900) };
  const form = { passport: 'PK', destination: 'FR', purpose: 'tourist', product: '', arrival: future(40), departure: future(50), travellers: [person], name: 'Sara Malik', phone: '+44 7700 900123', email: 'sara@example.com', notes: '', locale: 'en', consent: true };
  const ip = (n: number) => ({ auth: false as const, headers: { 'cf-connecting-ip': `203.0.113.${n}` } });
  const setup = async () => (await call('GET', '/api/admin/content')).json.visa_setup;
  const save = async (change: (v: any) => any) => call('PUT', '/api/admin/content/visa_setup', { value: change(await setup()) });

  it('adds the new settings to a setup saved before they existed', async () => {
    const { global: _g, general: _n, ...old } = await setup();
    await db.run("UPDATE content SET value=? WHERE key='visa_setup'", JSON.stringify(old));
    expect((await setup()).general.map((s: any) => s.id)).toEqual(['ksa_residents']);
    const pub = (await call('GET', '/api/visa', undefined, { auth: false })).json;
    expect(pub.global).toEqual({ enabled: true, products: [] });
    expect(pub.general[0]).toMatchObject({ opens: 'ksa_residents', name: { en: 'Services for KSA residents' } });
  });

  it('checks visas and services in the admin, and shows the active ones on the site', async () => {
    const visa = { id: 'france_tourist', destination: 'fr', nationalities: ['pk', 'IN'], purpose: 'tourist', name: { en: 'Short stay, France', ar: 'إقامة قصيرة، فرنسا' }, price_note: { en: 'Confirmed by our team', ar: '' } };
    const own = { id: 'attestation', name: { en: 'Document attestation', ar: 'تصديق المستندات' }, opens: 'request' };
    expect((await save((v) => ({ ...v, global: { ...v.global, products: [{ ...visa, destination: 'XX' }] } }))).status).toBe(400);
    expect((await save((v) => ({ ...v, global: { ...v.global, products: [visa, visa] } }))).status).toBe(400);
    expect((await save((v) => ({ ...v, global: { ...v.global, products: [{ ...visa, name: { en: ' ', ar: '' } }] } }))).status).toBe(400);
    for (const link of ['javascript:alert(1)', 'http://insecure.example', '//evil.example', '/\\evil.example', '']) expect((await save((v) => ({ ...v, general: [{ ...own, opens: 'link', link }] }))).status, link).toBe(400);
    expect((await save((v) => ({ ...v, global: { ...v.global, products: [visa, { ...visa, id: 'hidden', active: false }] }, general: [...v.general, own, { ...own, id: 'site', opens: 'link', link: '/visa/apply/' }] }))).status).toBe(200);
    const pub = (await call('GET', '/api/visa', undefined, { auth: false })).json;
    expect(pub.global.products).toHaveLength(1);
    expect(pub.global.products[0]).toMatchObject({ destination: 'FR', nationalities: ['PK', 'IN'] });
    expect(pub.general.map((s: any) => s.id)).toEqual(['ksa_residents', 'attestation', 'site']);
  });

  it('refuses applications that cannot be right', async () => {
    const bad: Record<string, unknown>[] = [{ destination: 'PK' }, { destination: 'ZZ' }, { arrival: '2020-01-01' }, { arrival: '2027-02-31' }, { departure: future(10) }, { consent: false }, { website: 'spam' }, { travellers: [] }, { travellers: Array(10).fill(person) },
      { travellers: [{ ...person, passport_expiry: future(5) }] }, { travellers: [{ ...person, born_on: future(60) }] }, { email: 'nope' }];
    for (const [i, change] of bad.entries()) expect((await call('POST', '/api/visa/apply', { ...form, ...change }, ip(10 + i))).status, JSON.stringify(change).slice(0, 80)).toBe(400);
    expect((await call('POST', '/api/visa/apply', { ...form, product: 'hidden' }, ip(30))).status).toBe(404);
    expect((await call('POST', '/api/visa/apply', { ...form, product: 'france_tourist', passport: 'BD' }, ip(30))).status).toBe(404); // not offered to this passport
  });

  it('stores an application with the travellers encrypted, and hands a summary to WhatsApp', async () => {
    const r = await call('POST', '/api/visa/apply', { ...form, product: 'france_tourist' }, ip(31));
    expect(r.status).toBe(200);
    expect(r.json.reference).toMatch(/^GV[A-Z0-9]{10}$/);
    const text = new URL(r.json.whatsappUrl).searchParams.get('text')!;
    for (const part of ['Destination: France', 'Passport: Pakistan', 'Visa: Short stay, France', 'Travellers (1): Sara Malik', r.json.reference]) expect(text).toContain(part);
    expect(text).not.toContain('1990-05-06');
    const row = await db.first<any>('SELECT * FROM visa_requests WHERE reference=?', r.json.reference);
    expect(row).toMatchObject({ kind: 'global', destination: 'FR', nationality: 'Pakistan', service_name: 'France: Short stay, France', travellers_count: 1, status: 'new' });
    expect(JSON.stringify(row)).not.toContain('1990-05-06');
    const listed = (await call('GET', '/api/admin/visa-requests')).json.requests.find((x: any) => x.id === row.id);
    expect(listed).toMatchObject({ kind: 'global', has_travellers: 1, email: 'sara@example.com' });
    expect(listed.travellers_enc).toBeUndefined();
    expect((await call('GET', `/api/admin/visa-requests/${row.id}/travellers`, undefined, { auth: false })).status).toBe(401);
    expect((await call('GET', `/api/admin/visa-requests/${row.id}/travellers`)).json.travellers).toEqual([person]);
    expect((await call('GET', '/api/admin/audit')).json.audit.map((a: any) => a.action)).toContain('visa_request.travellers_viewed');
    // nothing is erased before the trip; afterwards the travellers' details go and the request stays
    await scheduled(ctx);
    expect((await db.first<any>('SELECT travellers_enc FROM visa_requests WHERE id=?', row.id))!.travellers_enc).toBeTruthy();
    await db.run('UPDATE visa_requests SET travel_date=?, departure_date=? WHERE id=?', '2025-01-01', '2025-01-09', row.id);
    await scheduled(ctx);
    expect((await db.first<any>('SELECT travellers_enc, name FROM visa_requests WHERE id=?', row.id))).toEqual({ travellers_enc: null, name: 'Sara Malik' });
    expect((await call('GET', `/api/admin/visa-requests/${row.id}/travellers`)).status).toBe(404);
  });

  it('works in Arabic without a listed visa, and takes general service requests', async () => {
    const r = await call('POST', '/api/visa/apply', { ...form, destination: 'TR', locale: 'ar', departure: '' }, ip(32));
    expect(new URL(r.json.whatsappUrl).searchParams.get('text')).toContain('التأشيرة: سياحة');
    const ask = { service: 'attestation', name: 'Omar Ali', phone: '+966 55 111 2222', notes: 'Two certificates', locale: 'en', consent: true };
    const s = await call('POST', '/api/services/request', ask, ip(33));
    expect(new URL(s.json.whatsappUrl).searchParams.get('text')).toContain('Service: Document attestation');
    expect(await db.first<any>('SELECT * FROM visa_requests WHERE reference=?', s.json.reference)).toMatchObject({ kind: 'general', service_id: 'attestation' });
    for (const service of ['ksa_residents', 'site', 'none']) expect((await call('POST', '/api/services/request', { ...ask, service }, ip(34))).status).toBe(404);
  });

  it('can be switched off', async () => {
    await save((v) => ({ ...v, global: { ...v.global, enabled: false } }));
    expect((await call('GET', '/api/visa', undefined, { auth: false })).json.global).toEqual({ enabled: false, products: [] });
    expect((await call('POST', '/api/visa/apply', form, ip(35))).status).toBe(503);
    await save((v) => ({ ...v, global: { ...v.global, enabled: true } }));
  });
});

describe('Tamreer visa checks (Muqeem Visa Validity Portal)', () => {
  const ip = (n: number) => ({ headers: { 'cf-connecting-ip': `198.51.100.${n}` } });
  const visa = async () => (await call('GET', '/api/admin/content')).json.visa_setup;
  const setTamreer = async (t: Record<string, unknown>) => {
    const v = await visa();
    expect((await call('PUT', '/api/admin/content/visa_setup', { value: { ...v, enabled: true, tamreer: { ...v.tamreer, ...t } } })).status).toBe(200);
  };
  const erCheck = { kind: 'er', base: 'iqamaNumber', number: '2000000000', crossCheckBy: 'passportNumber', crossValue: 'aa1234567' };

  it('is off by default, with no keys', async () => {
    const r = await call('GET', '/api/admin/tamreer');
    expect(r.json.settings).toMatchObject({ enabled: false, environment: 'test', publicCheck: false, dailyLimit: 200 });
    expect(r.json.secrets).toEqual({ appId: null, appKey: null });
    expect(r.json.urls.er).toBe('https://vv.muqeem.sa/api/test/v1/integration/er/check');
    expect((await call('GET', '/api/visa', undefined, { auth: false })).json.check).toBeNull();
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true }, { auth: false })).status).toBe(404);
    expect((await call('POST', '/api/admin/tamreer/check', erCheck)).status).toBe(400);
  });

  it('stores the App ID and Key encrypted and write-only, and tests the sign-in', async () => {
    expect((await call('PUT', '/api/admin/tamreer/secrets', { appId: TAMREER_MOCK_CREDS.appId, appKey: 'wrong-key-000' })).status).toBe(200);
    const bad = await call('POST', '/api/admin/tamreer/test');
    expect(bad.json).toMatchObject({ ok: false, http: 401 });
    expect(bad.json.error).toContain('did not accept');
    const saved = await call('PUT', '/api/admin/tamreer/secrets', { appKey: TAMREER_MOCK_CREDS.appKey });
    expect(saved.json.secrets.appKey).toMatch(/^•+/);
    expect(saved.text).not.toContain(TAMREER_MOCK_CREDS.appKey);
    expect((await call('GET', '/api/admin/tamreer')).text).not.toContain(TAMREER_MOCK_CREDS.appKey);
    const rows = await db.all<any>('SELECT * FROM app_secrets');
    expect(JSON.stringify(rows)).not.toContain(TAMREER_MOCK_CREDS.appKey);
    const ok = await call('POST', '/api/admin/tamreer/test');
    expect(ok.json).toMatchObject({ ok: true, environment: 'test', tokenValidHours: 24 });
    // test checks sign in on the production host (see tamreer.ts)
    expect(tamreerCalls.at(-1)).toMatchObject({ path: '/api/v1/integration/authenticate', body: TAMREER_MOCK_CREDS });
    const audit = (await call('GET', '/api/admin/audit')).json.audit;
    expect(audit.find((a: any) => a.action === 'secret.set' && a.target_type === 'tamreer')).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain(TAMREER_MOCK_CREDS.appKey);
  });

  it('runs a staff check with the full answer, reusing the token', async () => {
    await setTamreer({ enabled: true });
    tamreerCalls.length = 0;
    const r = await call('POST', '/api/admin/tamreer/check', erCheck);
    expect(r.status).toBe(200);
    expect(r.json.result).toMatchObject({ kind: 'er', found: true, permittedToEnter: false, fullName: 'AHMED OMAR', passportNumber: 'AA1234567', status: { en: 'Expired', code: '1' }, type: { en: 'SINGLE' }, returnBefore: '2024-07-21', durationDays: 60 });
    const check = tamreerCalls.find((x) => x.path.endsWith('/er/check'))!;
    expect(check.path).toBe('/api/test/v1/integration/er/check');
    expect(check.body).toEqual({ crossCheckBy: 'passportNumber', iqamaNumber: '2000000000', passportNumber: 'AA1234567' });
    expect(check.auth).toBe('Bearer mock-tamreer-token');
    tamreerCalls.length = 0;
    const r2 = await call('POST', '/api/admin/tamreer/check', { kind: 'er', base: 'visaNumber', number: '10002', crossCheckBy: 'birthDate', crossValue: '1999-01-02' });
    expect(r2.json.result).toMatchObject({ found: true, permittedToEnter: true, status: { en: 'Active' } });
    expect(tamreerCalls.map((x) => x.path)).toEqual(['/api/test/v1/integration/er/check']); // no new sign-in
  });

  it('signs in again when Tamreer refuses a cached token', async () => {
    tamreerCalls.length = 0;
    tamreerRejectNextToken = true;
    const r = await call('POST', '/api/admin/tamreer/check', { kind: 'visit', base: 'visaNumber', number: '20002', birthDate: '1980-01-01' });
    expect(r.json.result).toMatchObject({ kind: 'visit', found: true, permittedToEnter: true, remainingDays: 90 });
    expect(tamreerCalls.map((x) => x.path)).toEqual(['/api/test/v1/integration/visit/check', '/api/v1/integration/authenticate', '/api/test/v1/integration/visit/check']);
  });

  it('rejects bad details before calling Tamreer', async () => {
    tamreerCalls.length = 0;
    expect((await call('POST', '/api/admin/tamreer/check', { ...erCheck, number: '1234' })).status).toBe(400);
    expect((await call('POST', '/api/admin/tamreer/check', { ...erCheck, crossCheckBy: 'iqamaNumber', crossValue: '2000000000' })).status).toBe(400);
    expect((await call('POST', '/api/admin/tamreer/check', { kind: 'visit', base: 'borderID', number: '2000000000', birthDate: '1980-01-01' })).status).toBe(400);
    expect((await call('POST', '/api/admin/tamreer/check', { ...erCheck, crossValue: '1999/01/01', crossCheckBy: 'birthDate' })).status).toBe(400);
    expect(tamreerCalls).toHaveLength(0);
  });

  it('signs in ahead while somebody fills in the form, at most once a minute, and sends nothing about them', async () => {
    const ready = (n: number) => call('POST', '/api/visa/check/ready', undefined, { auth: false, ...ip(n) });
    const paths = () => tamreerCalls.map((x) => x.path);
    tamreerCalls.length = 0;
    expect((await ready(44)).status).toBe(204); // checks are not offered on the site yet
    expect(paths()).toEqual([]);
    expect((await call('POST', '/api/admin/tamreer/ready', undefined, { auth: false })).status).toBe(401);

    const kept = ctx.cache, opened: string[] = [];
    try {
      ctx.cache = new MemoryCache(); // as after a restart: no token
      ctx.preconnect = (url) => { opened.push(url); };
      expect((await call('POST', '/api/admin/tamreer/ready')).status).toBe(204);
      expect(tamreerCalls).toEqual([{ path: '/api/v1/integration/authenticate', body: TAMREER_MOCK_CREDS, auth: undefined }]);
      expect(opened).toEqual([]); // the sign-in left a connection open
      // with a token there is no sign-in, only a connection
      expect((await call('POST', '/api/admin/tamreer/ready')).status).toBe(204);
      expect([paths().length, opened]).toEqual([1, ['https://vv.muqeem.sa/api/test/v1/integration/er/check']]);
      tamreerCalls.length = 0;
      expect((await call('POST', '/api/admin/tamreer/check', erCheck)).json.result.found).toBe(true);
      expect(paths()).toEqual(['/api/test/v1/integration/er/check']); // the check only had to ask
      // the token is gone again within the same minute: the form does not sign in a second time, the check does
      ctx.cache = new MemoryCache();
      tamreerCalls.length = 0;
      await call('POST', '/api/admin/tamreer/ready');
      expect(paths()).toEqual([]);
      expect((await call('POST', '/api/admin/tamreer/check', erCheck)).json.result.found).toBe(true);
      expect(paths()).toEqual(['/api/v1/integration/authenticate', '/api/test/v1/integration/er/check']);
    } finally { ctx.cache = kept; delete ctx.preconnect; }
  });

  it('gives the answer of a check that was paid for, even when the log cannot be written', async () => {
    const run = db.run.bind(db);
    const broken = vi.spyOn(db, 'run').mockImplementation((sql, ...p) => (sql.includes('INTO visa_checks') ? Promise.reject(new Error('disk full')) : run(sql, ...p)));
    const defer = ctx.defer, failed: string[] = [];
    ctx.defer = (p) => { pending.push(p.catch((e) => { failed.push(e.message); })); };
    try {
      expect((await call('POST', '/api/admin/tamreer/check', erCheck)).json.result.found).toBe(true);
      expect(failed).toEqual(['disk full']);
    } finally { broken.mockRestore(); ctx.defer = defer; }
  });

  it('offers a limited public check that hides personal details when the full report is off', async () => {
    expect((await call('GET', '/api/visa', undefined, { auth: false })).json.check).toBeNull();
    await setTamreer({ publicCheck: true, publicReport: false, perVisitorPerHour: 3 });
    expect((await call('GET', '/api/visa', undefined, { auth: false })).json.check).toEqual({ followUpService: 'extend_exit_reentry' });
    // the form's first touch: once from every visitor is plenty, and more than a few a minute do nothing
    let opened = 0;
    ctx.preconnect = () => { opened++; };
    for (let i = 0; i < 9; i++) expect((await call('POST', '/api/visa/check/ready', undefined, { auth: false, ...ip(45) })).status).toBe(204);
    delete ctx.preconnect;
    expect(opened).toBe(6);
    expect((await call('POST', '/api/visa/check', erCheck, { auth: false, ...ip(40) })).status).toBe(400); // no consent
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true, website: 'x' }, { auth: false, ...ip(40) })).status).toBe(400);
    const r = await call('POST', '/api/visa/check', { kind: 'visit', base: 'borderID', number: '3000000001', birthDate: '1980-01-01', consent: true }, { auth: false, ...ip(40) });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.json.result).toMatchObject({ found: true, permittedToEnter: true, status: { en: 'Issued' }, expiryDate: '2030-04-01', remainingDays: 90 });
    expect(r.text).not.toContain('Mohammed');
    expect(r.text).not.toContain('CC1234567');
    expect(r.text).not.toContain('1980-01-01');
    expect(r.json.code).toBeUndefined();
    const miss = await call('POST', '/api/visa/check', { ...erCheck, crossValue: 'ZZ9999999', consent: true }, { auth: false, ...ip(40) });
    expect(miss.json.result).toMatchObject({ found: false, permittedToEnter: false });
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true }, { auth: false, ...ip(40) })).status).toBe(200); // 3rd this hour
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true }, { auth: false, ...ip(40) })).status).toBe(429); // 4th
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true }, { auth: false, ...ip(41) })).status).toBe(200);
  });

  it('gives a visitor the full report and its PDF, made only from what Tamreer answered', async () => {
    await setTamreer({ publicReport: true, perVisitorPerHour: 5 });
    const mine = { kind: 'er', base: 'iqamaNumber', number: '2000000001', crossCheckBy: 'passportNumber', crossValue: 'AA1234561', consent: true };
    const r = await call('POST', '/api/visa/check', mine, { auth: false, ...ip(43) });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.json.report).toMatchObject({ permitted: true, reference: expect.stringMatching(/^VC[0-9A-Z]{10}$/), test: { en: 'TEST DATA: not a real visa' } });
    expect(r.json.report.rows.slice(0, 4).map((x: any) => x.value.en)).toEqual(['2000000001', '10002', 'AHMED OMAR', 'AA1234561']);
    expect(r.json.report.offices.map((o: any) => o.name.en)).toEqual(['United Kingdom', 'Saudi Arabia']);
    expect(r.json.code).not.toContain('AHMED');
    expect(r.json.report.advice[0].text.en).toBe('This visa is active.');
    // the WhatsApp link carries the reference, no personal detail
    const help = decodeURIComponent(r.json.help);
    expect(help).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    expect(help).toContain(r.json.report.reference);
    for (const x of ['AHMED', 'AA1234561', '2000000001', '10002']) expect(help).not.toContain(x);
    expect(await db.first('SELECT id FROM visa_checks WHERE id=?', r.json.report.reference.toLowerCase())).toBeTruthy();

    const pdf = (code: unknown) => app.request('/api/visa/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.43' }, body: JSON.stringify({ code }) });
    const ok = await pdf(r.json.code);
    expect([ok.status, ok.headers.get('content-type'), ok.headers.get('cache-control')]).toEqual([200, 'application/pdf', 'no-store']);
    expect(ok.headers.get('content-disposition')).toBe(`attachment; filename="GraceLink-visa-report-${r.json.report.reference}.pdf"`);
    const read = await pdfText(await ok.arrayBuffer());
    expect(read.pages).toHaveLength(1);
    for (const t of ['Permitted to Enter', 'This visa is active.', 'days left until the return-before date', 'AHMED OMAR', 'AA1234561', '1452-03-01', 'not a government document']) expect(read.text.replace(/\s+/g, ' ')).toContain(t);

    // changed, made up or too old
    const changed = r.json.code.slice(0, -6) + (r.json.code.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
    for (const bad of [changed, 'v1:x:y', '', JSON.stringify({ until: 9e15, report: r.json.report }), { a: 1 }]) expect((await pdf(bad)).status).toBe(410);
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
    try { expect((await pdf(r.json.code)).status).toBe(410); } finally { later.mockRestore(); }

    // nothing found: no report
    const miss = await call('POST', '/api/visa/check', { ...mine, crossValue: 'ZZ9999999' }, { auth: false, ...ip(43) });
    expect([miss.json.result.found, miss.json.report, miss.json.code]).toEqual([false, undefined, undefined]);
    // the team gets the same report
    const staff = await call('POST', '/api/admin/tamreer/check', erCheck);
    expect(staff.json.report).toMatchObject({ permitted: false, verdict: { en: 'Not Permitted to Enter' } });
    expect((await pdf(staff.json.code)).status).toBe(200);
  });

  it('stops guessing the second detail of one number, from any address', async () => {
    const guess = (n: number, value: string) => call('POST', '/api/visa/check', { kind: 'er', base: 'visaNumber', number: '10002', crossCheckBy: 'iqamaExpiryDate', crossValue: value, consent: true }, { auth: false, ...ip(n) });
    for (let i = 0; i < 6; i++) expect((await guess(50 + i, `2030-12-0${i + 1}`)).json.result.found).toBe(false);
    tamreerCalls.length = 0;
    const last = await guess(60, '2030-12-28'); // the right one, too late
    expect(last.status).toBe(429);
    expect(last.text).not.toContain('AHMED');
    expect(tamreerCalls).toHaveLength(0);
    expect(JSON.stringify(await db.all('SELECT key FROM rate_counters'))).not.toContain('10002');
  });

  it('logs checks with only the last 4 digits, and stops at the daily limit', async () => {
    const log = (await call('GET', '/api/admin/tamreer/checks')).json.checks;
    expect(log.length).toBeGreaterThanOrEqual(6);
    expect(log.map((x: any) => x.source)).toEqual(expect.arrayContaining(['site', 'staff']));
    const rows = JSON.stringify(await db.all('SELECT * FROM visa_checks'));
    for (const secret of ['2000000000', '3000000001', 'AHMED', 'AA1234567', 'Mohammed']) expect(rows).not.toContain(secret);
    expect(rows).toContain('••••0000');
    expect((await call('GET', '/api/admin/analytics')).json.totals.visaChecks).toBeGreaterThanOrEqual(6);
    await setTamreer({ dailyLimit: 1 });
    const r = await call('POST', '/api/admin/tamreer/check', erCheck);
    expect(r.status).toBe(429);
    expect(r.json.error).toContain('daily limit');
    expect((await call('POST', '/api/visa/check', { ...erCheck, consent: true }, { auth: false, ...ip(42) })).status).toBe(503);
    await setTamreer({ dailyLimit: 200 });
  });
});
