/**
 * Searches that show results as LiteAPI sends them, and searches that are shared: started by the search form while the
 * results page is still loading, or asked for by several visitors at once. Real app + SQLite, LiteAPI by the in-memory mock.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelink.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const cache = new MemoryCache();
const SAUDI = '198.51.100.251';
const geo = (ip: string) => ({ country: ip === SAUDI ? 'SA' : 'GB', region: '', city: '', lat: 0, lon: 0, timezone: 'UTC' });
const ctx: AppContext = { db, cache, env, defer: (p) => { pending.push(p.catch(() => {})); }, isDev: false, geo, searches: new Map() };
const app = createApp(() => ctx);
const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
const KEY = 'sand_test_key_123456';
const mock = createBookingMock({ base: 'https://mock.test', liteApiKey: KEY });
const lite = mock.liteapi;
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
  if (u.hostname === 'cloudflare-dns.com') return json({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] });
  if (u.hostname === 'saudi-only.example') return json({ items: [{ p: 99 }] });
  if (!u.hostname.endsWith('liteapi.travel')) throw new Error(`unexpected host ${u.hostname}`);
  if (u.pathname.endsWith('/data/hotels')) await namesHeldBack;
  return (await mock.handle(new Request('https://mock.test/liteapi' + u.pathname + u.search, { method: init.method, headers: init.headers, body: init.body })))!;
}) as typeof fetch;

let cookie = '', csrf = '', ip = 1, namesHeldBack: Promise<void> | undefined;
// (with a browser's name: the visitor log leaves robots out)
const visitor = (n = ++ip) => ({ 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(n % 250) + 1}`, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36' });
async function admin(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { ...visitor(7), cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, json: text.startsWith('{') ? JSON.parse(text) : null };
}
const post = (path: string, q: object, headers: Record<string, string> = visitor()) => app.request(path, { method: 'POST', headers, body: JSON.stringify(q) });
const search = async (q: object, headers?: Record<string, string>) => { const r = await post('/api/search', q, headers); return { status: r.status, json: (await r.json()) as any }; };
/** A search like the results page makes it: every update, in order, with the milliseconds until it came. */
async function watch(q: object, onUpdate?: (u: any, nr: number) => unknown, part = '', headers = visitor()) {
  const began = Date.now(), updates: any[] = [];
  const res = await post(`/api/search${part && `?part=${part}`}`, q, { ...headers, accept: 'text/event-stream' });
  expect(res.status).toBe(200);
  let text = '';
  const dec = new TextDecoder();
  for await (const piece of res.body as any) {
    text += dec.decode(piece, { stream: true });
    for (let at; (at = text.indexOf('\n\n')) >= 0; text = text.slice(at + 2)) {
      const u = { ...JSON.parse(text.slice(6, at)), ms: Date.now() - began };
      updates.push(u);
      await onUpdate?.(u, updates.length);
    }
  }
  return updates;
}
const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
let shift = 40;
/** every test searches for other dates, so that no kept result gets in the way */
const flights = (o: object = {}) => ({ category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: future(++shift), returnDate: future(shift + 3), adults: 1, currency: 'GBP', ...o });
const hotels = (o: object = {}) => ({ category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: future(++shift), returnDate: future(shift + 3), adults: 2, rooms: 1, currency: 'GBP', ...o });
const asked = (path: string) => lite.calls.filter((c) => c.path === path).length;
const rows = (sql: string, ...p: unknown[]) => db.all<any>(sql, ...p);
const names = (u: any) => u.result.offers.map((o: any) => o.airline_name ?? o.hotel_name);

beforeAll(async () => {
  expect((await admin('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: 'correct horse battery staple' })).status).toBe(200);
  const r = await post('/api/admin/login', { email: 'owner@gracelink.example', password: 'correct horse battery staple' });
  cookie = (r.headers.get('set-cookie') || '').split(';')[0]; csrf = ((await r.json()) as any).csrfToken;
  expect((await admin('PUT', '/api/admin/payments/stripe', { secretKey: 'sk_test_51AbCdEfGhIjKl', webhookSecret: 'whsec_test_0123456789abcdef' })).status).toBe(200);
  const sel = await admin('GET', '/api/admin/selling');
  expect((await admin('PUT', '/api/admin/selling', { ...sel.json.setup, enabled: true, defaultMarkup: { ...sel.json.setup.defaultMarkup, percent: 10, fixed: 0 } })).status).toBe(200);
  for (const id of ['liteapi_flights_main', 'liteapi_hotels_main']) {
    expect((await admin('PUT', `/api/admin/connectors/${id}/secrets/api_key`, { value: KEY })).status).toBe(200);
    expect((await admin('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
  }
  expect((await admin('PUT', '/api/admin/settings', { publicSearchPerMinute: 5 })).status).toBe(200);
  await flush();
});
beforeEach(async () => { await flush(); ctx.searches!.clear(); lite.pace = [0]; lite.more = 0; lite.calls.length = 0; });

describe('results as LiteAPI sends them', () => {
  it('checks the first time that live results work, and then asks only once', async () => {
    const first = await watch(flights());
    expect(first.at(-1).result.offers).toHaveLength(2);
    expect(asked('/flights/rates')).toBe(2);
    lite.calls.length = 0;
    await watch(flights());
    expect(asked('/flights/rates')).toBe(1);
    await watch(hotels());
    expect(asked('/hotels/rates')).toBe(2);
    lite.calls.length = 0;
    await watch(hotels());
    expect(asked('/hotels/rates')).toBe(1);
    expect(asked('/data/hotels')).toBe(0); // the hotels' names are known by now
  });

  it('shows flights with the selling price while LiteAPI is still searching, and their buttons work', async () => {
    lite.pace = [0, 700];
    const q = flights();
    const updates = await watch(q, async (u, nr) => {
      if (nr > 1) return;
      expect(u).toMatchObject({ done: false, result: { providers: [{ provider_id: 'liteapi_flights_main', status: 'searching', count: 1 }], offers: [{ airline: 'BA', price: 682 }] } }); // 2 × 310 + 10%
      expect(JSON.stringify(u)).not.toMatch(/_supplier|"620/);
      const r = await app.request(`/api/checkout/quote?s=${u.result.search_id}&o=${u.result.offers[0].id}`, { headers: visitor() });
      expect(r.status).toBe(200);
    });
    expect(updates[0].ms).toBeLessThan(500);
    const last = updates.at(-1);
    expect(last).toMatchObject({ done: true, result: { search_id: updates[0].result.search_id, cached: false, providers: [{ status: 'ok', count: 2 }] } });
    expect(names(last)).toEqual(['British Airways', 'Emirates']);
    await flush();
    const [log] = await rows("SELECT * FROM provider_logs WHERE connector_id='liteapi_flights_main' ORDER BY id DESC LIMIT 1");
    expect(log.label).toMatch(/^flight_rates \(live, first results after 0\.\d s\)$/);
    expect(log.status).toBe(200);
    // the finished list is kept for the next visitor
    const again = await watch(q);
    expect(again).toHaveLength(1);
    expect(again[0].result).toMatchObject({ cached: true, search_id: last.result.search_id });
    expect(asked('/flights/rates')).toBe(1);
  });

  it('shows hotels early too, although LiteAPI sends their names last', async () => {
    lite.pace = [0, 60, 700]; lite.more = 10;
    const updates = await watch(hotels());
    expect(updates.length).toBeGreaterThan(1);
    expect(updates[0].ms).toBeLessThan(500);
    expect(updates[0].result.offers.length).toBeGreaterThan(0);
    expect(updates[0].result.offers.every((o: any) => o.hotel_name)).toBe(true);
    expect(updates.at(-1).result.offers).toHaveLength(12);
  });

  it('does not log a list of names that came too late to be needed as an error', async () => {
    let release = () => {};
    namesHeldBack = new Promise((done) => { release = done; });
    const last = (await watch(hotels({ location: 'Jeddah', destination: 'JED' }))).at(-1); // a place whose names are not known yet
    expect(last.result.offers).toHaveLength(2);
    await flush();
    const logs = await rows("SELECT label, error FROM provider_logs WHERE connector_id='liteapi_hotels_main' ORDER BY id DESC LIMIT 2");
    expect(logs).toContainEqual({ label: 'hotel_names (not needed any more)', error: null });
    release(); namesHeldBack = undefined;
  });

  it('keeps every offer it has shown, even when a cheaper one takes its place', async () => {
    lite.pace = [0, 1200]; lite.more = 40;
    const updates = await watch(flights());
    const shown = new Set(updates.flatMap((u) => u.result.offers.map((o: any) => o.id)));
    const [{ payload }] = await rows('SELECT payload FROM search_results WHERE search_id=?', updates[0].result.search_id);
    const stored = JSON.parse(payload).offers;
    expect([...shown].filter((id) => !stored[id as string])).toEqual([]);
  });

  it('shows what has come when the answer breaks off, but does not keep it for the next visitor', async () => {
    lite.pace = [0, 50]; lite.breakOff = true;
    const q = flights();
    const last = (await watch(q)).at(-1);
    expect(last).toMatchObject({ done: true, result: { providers: [{ status: 'ok', count: 1 }] } });
    await flush();
    const again = (await watch(q)).at(-1);
    expect(again.result).toMatchObject({ cached: false });
    expect(again.result.offers).toHaveLength(2);
  });

  it('shows what has come when the time is up', async () => {
    const old = (await admin('GET', '/api/admin/settings')).json.settings.globalTimeoutMs;
    expect(old).toBeGreaterThan(10_000);
    expect((await admin('PUT', '/api/admin/settings', { globalTimeoutMs: 1000 })).status).toBe(200);
    lite.pace = [0, 1600];
    const updates = await watch(flights());
    expect(updates.at(-1).ms).toBeLessThan(1500);
    expect(updates.at(-1)).toMatchObject({ done: true, result: { offers: [{ airline: 'BA' }], providers: [{ status: 'ok', count: 1 }] } });
    await flush();
    const [log] = await rows("SELECT * FROM provider_logs WHERE connector_id='liteapi_flights_main' ORDER BY id DESC LIMIT 1");
    expect(log.error).toContain('No answer before the search was over');
    expect((await admin('PUT', '/api/admin/settings', { globalTimeoutMs: old })).status).toBe(200);
  });

  it('shows the first flight of a multi-city trip while the second is still being searched', async () => {
    lite.pace = [0, 700];
    const d = future(++shift);
    const updates = await watch({ category: 'flights', tripType: 'multi', legs: [{ origin: 'LHR', destination: 'JED', date: d }, { origin: 'JED', destination: 'DXB', date: future(shift + 5) }], adults: 1, currency: 'GBP' });
    expect(updates[0].done).toBe(false);
    expect(updates[0].result.legs).toHaveLength(2);
    expect(updates[0].result.legs.some((l: any) => l.offers.length)).toBe(true);
    expect(updates.at(-1).result.legs.map((l: any) => l.offers.length)).toEqual([2, 2]);
  });

  it('goes back to answers in one piece when event streams stop working', async () => {
    lite.streams = false;
    const last = (await watch(flights())).at(-1);
    expect(last.result.offers).toHaveLength(2);
    lite.streams = true;
  });
});

describe('searches that are shared', () => {
  const counted = async (q: any) => rows('SELECT cached, result_count, duration_ms FROM searches WHERE depart_date=? ORDER BY created_at, id', q.departDate);

  it('starts when Search is pressed, and the results page joins it', async () => {
    lite.pace = [0, 600];
    const q = flights(), me = visitor();
    const began = Date.now();
    const started = await post('/api/search/start', q, me);
    expect(started.status).toBe(202);
    expect(await started.text()).toBe('');
    expect(Date.now() - began).toBeLessThan(200); // it does not wait for the search
    await new Promise((r) => { setTimeout(r, 250); }); // the results page is loading
    const updates = await watch(q);
    expect(updates[0].ms).toBeLessThan(150); // the first flights are already there
    expect(updates[0].done).toBe(false);
    expect(updates.at(-1).ms).toBeLessThan(550);
    expect(updates.at(-1).result.offers).toHaveLength(2);
    expect(asked('/flights/rates')).toBe(1);
    await flush();
    const r = await counted(q);
    expect(r).toEqual([{ cached: 0, result_count: 2, duration_ms: expect.any(Number) }]); // one search in the statistics, with its real duration
    expect(r[0].duration_ms).toBeGreaterThanOrEqual(590);
    expect(ctx.searches!.size).toBe(0);
  });

  it('keeps a finished search until its page has asked for it, even with caching off', async () => {
    await admin('PUT', '/api/admin/settings', { searchCacheSeconds: 0 });
    for (const id of ['liteapi_flights_main']) {
      const c = (await admin('GET', '/api/admin/connectors')).json.connectors.find((x: any) => x.id === id);
      expect((await admin('PUT', `/api/admin/connectors/${id}`, { definition: { ...c.definition, cacheSeconds: 0 } })).status).toBe(200);
    }
    const q = flights();
    await post('/api/search/start', q);
    await flush();
    expect(ctx.searches!.size).toBe(1);
    const s = await search(q);
    expect(s.json).toMatchObject({ cached: false, offers: [{ airline: 'BA' }, { airline: 'EK' }] });
    expect(asked('/flights/rates')).toBe(1);
    // the next one is a new search
    await search(q);
    expect(asked('/flights/rates')).toBe(2);
    await flush();
    expect((await counted(q)).map((r) => r.cached)).toEqual([0, 0]);
    await admin('PUT', '/api/admin/settings', { searchCacheSeconds: 600 });
  });

  describe('by two pages: the take-off shows the first results, the results page gets the rest', () => {
    const logged = async () => (await rows("SELECT COUNT(*) AS n FROM visits WHERE kind='search'"))[0].n;
    /** The take-off: watches the search, and leaves with the first update that has offers in it. */
    async function takeOff(q: object, me: Record<string, string>) {
      const gone = new AbortController();
      const res = await app.request('/api/search?part=first', { method: 'POST', headers: { ...me, accept: 'text/event-stream' }, body: JSON.stringify(q), signal: gone.signal });
      const reader = res.body!.getReader(), first = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
      await reader.cancel();
      gone.abort();
      return first;
    }

    it('while partners are still answering', async () => {
      lite.pace = [0, 500];
      const q = flights(), me = visitor(), before = await logged();
      const first = await takeOff(q, me);
      expect(first.done).toBe(false);
      expect(names(first)).toEqual(['British Airways']);
      const rest = await watch(q, undefined, 'rest', me);
      expect(rest.at(-1).result.search_id).toBe(first.result.search_id); // the same search: what was shown can still be booked
      expect(rest.at(-1).result).toMatchObject({ cached: false, offers: [{ airline: 'BA' }, { airline: 'EK' }] });
      expect(asked('/flights/rates')).toBe(1);
      await flush();
      expect(await counted(q)).toEqual([{ cached: 0, result_count: 2, duration_ms: expect.any(Number) }]); // one search in the statistics …
      expect(await logged()).toBe(before + 1); // … and in the visitor log
    });

    it('after the last one has answered, for a moment and only for that page', async () => {
      const q = flights();
      const all = (await watch(q, undefined, 'first')).at(-1);
      expect(all).toMatchObject({ done: true, result: { offers: [{ airline: 'BA' }, { airline: 'EK' }] } });
      await flush();
      for (let i = 0; i < 2; i++) expect((await watch(q, undefined, 'rest')).at(-1).result.search_id).toBe(all.result.search_id); // also when the connection was lost once
      expect(asked('/flights/rates')).toBe(1);
      const other = await search(q); // anyone else: a search of their own (or the kept results)
      expect(other.json.cached || other.json.search_id !== all.result.search_id).toBe(true);
    });

    it('is forgotten after that moment, or at once when many are waiting', async () => {
      const timers = vi.spyOn(globalThis, 'setTimeout');
      try {
        await post('/api/search?part=first', flights());
        await flush();
        expect(ctx.searches!.size).toBe(1);
        const [forget] = timers.mock.calls.find(([, ms]) => ms === 30_000)!;
        (forget as () => void)();
        expect(ctx.searches!.size).toBe(0);
      } finally { timers.mockRestore(); }
      for (let i = 0; i < 200; i++) ctx.searches!.set(`x${i}`, {} as any);
      await post('/api/search?part=first', flights());
      await flush();
      expect(ctx.searches!.size).toBe(200);
    });

    it('counts, and is logged, like any other search when there is nothing to get the rest of', async () => {
      const q = flights(), me = visitor(), before = await logged();
      expect((await watch(q, undefined, 'rest', me)).at(-1).result.offers).toHaveLength(2);
      await flush();
      expect(await counted(q)).toHaveLength(1);
      expect(await logged()).toBe(before + 1);
      const status: number[] = [];
      for (let i = 0; i < 6; i++) status.push((await post('/api/search?part=rest', flights(), me)).status);
      expect(status).toEqual([200, 200, 200, 200, 429, 429]); // (5 searches a minute here)
    });
  });

  it('asks LiteAPI once when several visitors search for the same at the same time', async () => {
    lite.pace = [0, 300];
    const q = flights();
    const all = await Promise.all([watch(q), watch(q), search(q), search({ ...q, adults: 2 })]);
    expect(asked('/flights/rates')).toBe(2); // one for each different search
    expect(new Set([all[0].at(-1).result.search_id, all[1].at(-1).result.search_id, all[2].json.search_id]).size).toBe(1);
    expect(all[3].json.search_id).not.toBe(all[2].json.search_id);
    await flush();
    expect((await counted(q)).map((r) => r.cached).sort()).toEqual([0, 0, 1, 1]);
  });

  it('is only shared, and only kept, for visitors that the same partners serve', async () => {
    const definition = {
      name: 'Saudi only', category: 'flights', protocol: 'rest', environment: 'live', baseUrls: { live: 'https://saudi-only.example' }, auth: [], limits: { countries: ['SA'] },
      search: { method: 'GET', path: '/s' }, mapping: { format: 'json', itemsPath: '$.items[*]', fields: { price: { path: 'p' }, currency: { default: 'GBP' }, airline: { default: 'SV' } } }, deeplink: { template: 'https://saudi-only.example/?s={sub_id}' },
    };
    const made = await admin('POST', '/api/admin/connectors', { definition });
    expect((await admin('POST', `/api/admin/connectors/${made.json.connector.id}/enabled`, { enabled: true })).status).toBe(200);
    const saudi = { ...visitor(), 'cf-connecting-ip': SAUDI }, q = flights(), partners = (r: any) => r.json.offers.map((o: any) => o.provider_name).includes('Saudi only');
    const [a, b] = await Promise.all([search(q), search(q, saudi)]); // at the same time
    expect([partners(a), partners(b)]).toEqual([false, true]);
    await flush();
    const [c, d] = [await search(q), await search(q, saudi)]; // and from the kept results
    expect([partners(c), partners(d), c.json.cached, d.json.cached]).toEqual([false, true, true, true]);
    await admin('POST', `/api/admin/connectors/${made.json.connector.id}/enabled`, { enabled: false });
  });

  it('counts a started search once towards the limit, and has a limit for all requests', async () => {
    const me = visitor();
    const status: number[] = [];
    for (let i = 0; i < 5; i++) { const q = flights(); status.push((await post('/api/search/start', q, me)).status, (await search(q, me)).status); }
    expect(status).toEqual(Array(5).fill([202, 200]).flat());
    expect((await post('/api/search/start', flights(), me)).status).toBe(429);
    expect((await search(flights(), me)).status).toBe(429);
    expect((await search(flights())).status).toBe(200); // another visitor
    // joining costs nothing at the partners, but is not without limit either
    lite.pace = [400];
    const q = flights(), other = visitor();
    await post('/api/search/start', q, other);
    const many = await Promise.all(Array.from({ length: 24 }, () => post('/api/search', q, other)));
    expect(many.filter((r) => r.status === 429)).toHaveLength(5);
    expect(asked('/flights/rates')).toBe(7);
  });

  it('checks the search it is asked to start, and leaves no trace in the statistics or the visitor log', async () => {
    expect((await post('/api/search/start', { category: 'flights', origin: 'LHR' })).status).toBe(400);
    expect((await post('/api/search/start', flights({ departDate: '2020-01-01', returnDate: undefined, tripType: 'oneway' }))).status).toBe(400);
    expect((await app.request('/api/search/start', { headers: visitor() })).status).toBe(404);
    const before = [(await rows('SELECT COUNT(*) AS n FROM searches'))[0].n, (await rows("SELECT COUNT(*) AS n FROM visits WHERE kind='search'"))[0].n];
    expect((await post('/api/search/start', flights())).status).toBe(202);
    await flush();
    expect([(await rows('SELECT COUNT(*) AS n FROM searches'))[0].n, (await rows("SELECT COUNT(*) AS n FROM visits WHERE kind='search'"))[0].n]).toEqual(before);
  });

  it('starts nothing where searches cannot be shared, or when too many are waiting', async () => {
    const keep = ctx.searches;
    for (const s of [undefined, new Map(Array.from({ length: 200 }, (_, i) => [`x${i}`, {} as any]))]) {
      ctx.searches = s;
      expect((await post('/api/search/start', flights())).status).toBe(204);
    }
    await flush();
    expect(asked('/flights/rates')).toBe(0);
    ctx.searches = undefined;
    const q = flights();
    expect((await search(q)).json.offers).toHaveLength(2);
    ctx.searches = keep;
  });

  it('tells everyone when a search fails, and does not hold on to the failure', async () => {
    const real = db.run.bind(db);
    db.run = async (sql: string, ...p: any[]) => { if (sql.startsWith('INSERT INTO search_results')) throw new Error('disk full'); return real(sql, ...p); };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const q = flights();
    try {
      for (const u of (await Promise.all([watch(q), watch(q)])).map((all) => all.at(-1))) {
        expect(u).toMatchObject({ done: true, error: 'Search failed. Please try again.' });
        expect(u.result).toBeUndefined();
      }
      await post('/api/search/start', q);
      await flush();
      expect(ctx.searches!.size).toBe(0); // its page will simply search again
    } finally { db.run = real; quiet.mockRestore(); }
    expect((await watch(q)).at(-1).result.offers).toHaveLength(2);
  });
});
