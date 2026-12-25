import { describe, expect, it } from 'vitest';
import {
  render, renderJson, validateTemplate, REQUEST_VARS, jsonpath, parseResponse, mapResponse, assertSafeUrl, assertSafeDestination,
  checkDefinition, GenericConnector, checkedBags, mergeOffers, sortOffers, md5Hex, maskText, maskUrl,
  type AdapterContext, type SearchQuery, type SafeRequest, type ExchangeLog,
} from '../src/index';
import { safeFetch } from '../src/http';

const q: SearchQuery = { category: 'flights', tripType: 'round', origin: 'RUH', destination: 'LHR', departDate: '2027-01-15', returnDate: '2027-01-22', adults: 2, children: 0, infants: 0, currency: 'SAR', locale: 'en', country: 'SA' };

function memCache() {
  const m = new Map<string, string>();
  return { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => { m.set(k, v); } };
}

/** context whose fetch is served by a router function (bypasses network) */
function ctxWith(router: (req: SafeRequest) => { status?: number; body: unknown; type?: string }, secrets: Record<string, string> = {}): AdapterContext & { requests: SafeRequest[] } {
  const requests: SafeRequest[] = [];
  return {
    secrets, cache: memCache(), exchanges: [] as ExchangeLog[], requests,
    async fetch(req) {
      requests.push(req);
      const r = router(req);
      const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
      return { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'application/json' }, text, bytes: text.length, truncated: false, ms: 1, finalUrl: req.url };
    },
  };
}

describe('template engine', () => {
  it('renders vars, filters and secrets', () => {
    expect(render('/s/{origin|lower}/{depart_date|date:YYMMDD}?k={secret:key}', { origin: 'RUH', depart_date: '2027-01-15' }, { key: 'abc' })).toBe('/s/ruh/270115?k=abc');
    expect(render('{missing|default:x}', {})).toBe('x');
    expect(render('{q}', { q: 'a b&c' }, {}, 'url')).toBe('a%20b%26c');
  });
  it('renders JSON bodies with correct typing and escaping', () => {
    const out = renderJson('{"o":"{origin}","n":{adults},"x":"{location}","r":{return_date}}', { origin: 'RUH', adults: 2, location: 'He said "hi"' });
    expect(JSON.parse(out)).toEqual({ o: 'RUH', n: 2, x: 'He said "hi"', r: null });
  });
  it('validates unknown vars, filters and undeclared secrets', () => {
    const errs = validateTemplate('{origin}{bogus}{origin|explode}{secret:nope}', { allowedVars: REQUEST_VARS, secrets: ['key'] });
    expect(errs.join('\n')).toMatch(/bogus/);
    expect(errs.join('\n')).toMatch(/explode/);
    expect(errs.join('\n')).toMatch(/nope/);
  });
  it('escapes XML', () => {
    expect(render('<a>{location}</a>', { location: '<x>&' }, {}, 'xml')).toBe('<a>&lt;x&gt;&amp;</a>');
  });
});

describe('jsonpath', () => {
  const data = { data: { LHR: { 0: { price: 10 }, 1: { price: 20 } } }, list: [{ a: 1, t: 'x' }, { a: 2, t: 'y' }], meta: { cur: 'sar' } };
  it('supports child, wildcard over objects, recursive and filters', () => {
    expect(jsonpath.query(data, '$.data.*.*.price')).toEqual([10, 20]);
    expect(jsonpath.query(data, '$..price')).toEqual([10, 20]);
    expect(jsonpath.query(data, "$.list[?(@.t == 'y')].a")).toEqual([2]);
    expect(jsonpath.query(data, '$.list[-1].a')).toEqual([2]);
    expect(jsonpath.items(data, '$.list')).toHaveLength(2);
    expect(jsonpath.first(data, "meta['cur']")).toBe('sar');
  });
  it('rejects code-like expressions', () => {
    expect(() => jsonpath.query(data, '$.list[?(@.a.constructor("x")())]')).toThrow();
  });
});

describe('mapping', () => {
  it('maps JSON with transforms, root paths and templates', () => {
    const parsed = parseResponse(JSON.stringify({ currency: 'usd', results: [{ amt: '12,500', dur: 'PT7H30M', segs: [1, 2, 3], id: 'A1', img: 'p1' }, { amt: 'n/a' }] }), 'auto');
    const r = mapResponse(parsed, {
      format: 'json', itemsPath: '$.results',
      fields: {
        price: { path: 'amt', transforms: ['number', 'divide:100'] },
        currency: { path: '$$.currency', transforms: ['upper'] },
        duration: { path: 'dur', transforms: ['iso_duration_to_minutes'] },
        stops: { path: 'segs', transforms: ['count', 'add:-1'] },
        image: { template: 'https://img.example.com/{{$.img}}.jpg' },
        provider_offer_id: { path: 'id' },
      },
    });
    expect(r.offers).toHaveLength(1);
    expect(r.offers[0]).toMatchObject({ price: 125, currency: 'USD', duration: 450, stops: 2, image: 'https://img.example.com/p1.jpg', provider_offer_id: 'A1' });
    expect(r.warnings.join()).toMatch(/no valid price/);
  });
  it('maps XML / SOAP with XPath and namespaces', () => {
    const xml = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><Res Currency="GBP"><Hotel code="H1"><Name>Grace Inn</Name><Price>99.5</Price><Stars>4</Stars></Hotel><Hotel code="H2"><Name>Two</Name><Price>120</Price></Hotel></Res></s:Body></s:Envelope>`;
    const parsed = parseResponse(xml, 'auto');
    const r = mapResponse(parsed, {
      format: 'xml', itemsPath: '//s:Body/Res/Hotel', namespaces: { s: 'http://schemas.xmlsoap.org/soap/envelope/' },
      fields: { price: { path: 'Price' }, hotel_name: { path: 'Name' }, stars: { path: 'Stars' }, provider_offer_id: { path: '@code' }, currency: { path: '//Res/@Currency' } },
    });
    expect(r.offers).toEqual([
      { price: 99.5, hotel_name: 'Grace Inn', stars: 4, provider_offer_id: 'H1', currency: 'GBP' },
      { price: 120, hotel_name: 'Two', provider_offer_id: 'H2', currency: 'GBP' },
    ]);
  });
  it('refuses XML with DOCTYPE (XXE)', () => {
    expect(() => parseResponse('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><a>&e;</a>', 'xml')).toThrow(/DOCTYPE/);
  });
});

describe('SSRF protection', () => {
  it('blocks private, internal and non-https targets', () => {
    for (const u of ['http://example.com', 'https://localhost/x', 'https://127.0.0.1', 'https://10.0.0.5', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://foo.internal', 'https://user:pw@example.com', 'https://example.com:8443', 'https://2130706433', 'https://intranet']) {
      expect(() => assertSafeUrl(u), u).toThrow();
    }
    expect(assertSafeUrl('https://api.example.com/v1').hostname).toBe('api.example.com');
  });
  it('blocks hostnames resolving to private IPs (DNS rebinding)', async () => {
    await expect(assertSafeDestination('https://evil.example.com', { resolver: async () => ['93.184.216.34', '10.1.2.3'] })).rejects.toThrow(/private/);
    await expect(assertSafeDestination('https://ok.example.org', { resolver: async () => ['93.184.216.34'] })).resolves.toBeTruthy();
  });
  it('re-validates redirects', async () => {
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/meta' } })) as unknown as typeof fetch;
    await expect(safeFetch({ url: 'https://redir.example.net', method: 'GET', headers: {} }, { fetchImpl, resolver: async () => ['93.184.216.34'] })).rejects.toThrow(/private|reserved|Raw IP/);
  });
  it('does not forward credentials to another origin on redirect', async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return url.startsWith('https://a.example.net') ? new Response(null, { status: 302, headers: { location: 'https://b.example.org/x' } }) : new Response('ok');
    }) as unknown as typeof fetch;
    await safeFetch({ url: 'https://a.example.net/start', method: 'GET', headers: { authorization: 'Bearer s3cret', 'x-api-key': 'k', accept: 'application/json' } }, { fetchImpl, resolver: async () => ['93.184.216.34'] });
    expect(seen[0]).toMatchObject({ authorization: 'Bearer s3cret', 'x-api-key': 'k' });
    expect(seen[1]).toEqual({ accept: 'application/json' });
  });
  it('enforces response size limits', async () => {
    const fetchImpl = (async () => new Response('x'.repeat(50_000))) as unknown as typeof fetch;
    await expect(safeFetch({ url: 'https://big.example.net', method: 'GET', headers: {} }, { fetchImpl, maxBytes: 10_000, resolver: async () => ['93.184.216.34'] })).rejects.toThrow(/size limit/);
  });
});

const exampleDef = {
  name: 'Example Flights',
  category: 'flights',
  protocol: 'rest',
  environment: 'sandbox',
  baseUrls: { sandbox: 'https://sandbox.example-flights.com' },
  secrets: ['client_id', 'client_secret'],
  auth: [{ type: 'oauth2_cc', tokenUrl: 'https://sandbox.example-flights.com/oauth/token', clientIdSecret: 'client_id', clientSecretSecret: 'client_secret' }],
  search: {
    method: 'POST', path: '/v1/search', bodyType: 'json',
    body: '{"from":"{origin}","to":"{destination}","date":"{depart_date}","pax":{adults},"cur":"{currency}"}',
    polling: { enabled: true, searchIdPath: '$.id', path: '/v1/search/{search_id}', intervalMs: 250, maxAttempts: 3, completePath: '$.status', completeValue: 'done' },
  },
  mapping: {
    format: 'json', itemsPath: '$.offers',
    fields: { price: { path: 'total' }, currency: { path: 'cur' }, airline: { path: 'carrier' }, flight_number: { path: 'fn' }, depart_at: { path: 'dep' }, duration: { path: 'mins' }, stops: { path: 'stops' }, deeplink: { path: 'token' } },
  },
  deeplink: { template: 'https://book.example-flights.com/r/{deeplink}?aid={affiliate_id}&label={sub_id}', affiliateId: 'GL123' },
};

describe('universal connector', () => {
  it('validates a good definition and rejects bad ones', () => {
    expect(checkDefinition(exampleDef).errors).toEqual([]);
    const bad = checkDefinition({ ...exampleDef, baseUrls: { sandbox: 'http://192.168.0.1' }, search: { ...exampleDef.search, path: '/x/{hack}' } });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toMatch(/https|private|IP/);
    expect(bad.errors.join('\n')).toMatch(/hack/);
  });

  it('runs oauth2 + async polling + mapping + deep link', async () => {
    const def = checkDefinition(exampleDef).definition!;
    const c = new GenericConnector({ id: 'ex1', definition: def });
    let polls = 0;
    const ctx = ctxWith((req) => {
      if (req.url.endsWith('/oauth/token')) return { body: { access_token: 'tok-123', expires_in: 3600 } };
      if (req.url.endsWith('/v1/search')) { expect(req.headers.authorization).toBe('Bearer tok-123'); expect(JSON.parse(req.body!)).toMatchObject({ from: 'RUH', pax: 2 }); return { body: { id: 'S9' } }; }
      if (req.url.endsWith('/v1/search/S9')) { polls++; return { body: polls < 2 ? { status: 'pending', offers: [] } : { status: 'done', offers: [{ total: 1500, cur: 'SAR', carrier: 'SV', fn: 'SV119', dep: '2027-01-15T02:00', mins: 420, stops: 0, token: 'abc' }] } }; }
      return { status: 404, body: {} };
    }, { client_id: 'cid', client_secret: 'csecret' });
    const raw = await c.search(q, ctx);
    const n = c.normalize(raw, q);
    expect(polls).toBe(2);
    expect(n.offers).toHaveLength(1);
    expect(n.offers[0]).toMatchObject({ price: 1500, currency: 'SAR', airline: 'SV', provider_id: 'ex1' });
    const link = await c.buildDeepLink(n.offers[0], { subId: 'gl_sub1', clickId: 'c1', query: q }, ctx);
    expect(link).toBe('https://book.example-flights.com/r/abc?aid=GL123&label=gl_sub1');
    // token cached: second search does not request a new one
    await c.search(q, ctx);
    expect(ctx.requests.filter((r) => r.url.endsWith('/oauth/token'))).toHaveLength(1);
  });

  it('signs requests with HMAC and api keys', async () => {
    const def = checkDefinition({
      ...exampleDef,
      secrets: ['api_key', 'api_secret'],
      auth: [
        { type: 'api_key', in: 'header', name: 'Api-key', secret: 'api_key' },
        { type: 'signature', mode: 'hash', algorithm: 'sha256', stringToSign: '{secret:api_key}{secret:api_secret}{timestamp}', in: 'header', name: 'X-Signature' },
      ],
      search: { method: 'GET', path: '/v1/search', query: { from: '{origin}', d: '{depart_date|date:YYYYMMDD}' } },
    }).definition!;
    const c = new GenericConnector({ id: 'ex2', definition: def });
    const ctx = ctxWith(() => ({ body: { offers: [] } }), { api_key: 'KEY1', api_secret: 'SEC1' });
    await c.search(q, ctx);
    const r = ctx.requests[0];
    expect(r.url).toBe('https://sandbox.example-flights.com/v1/search?from=RUH&d=20270115');
    expect(r.headers['Api-key']).toBe('KEY1');
    expect(r.headers['X-Signature']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('blocks deep links to hosts outside the allow list', async () => {
    const def = checkDefinition({ ...exampleDef, deeplink: { template: '{deeplink}&sub={sub_id}', allowedHosts: ['example-flights.com'] } }).definition!;
    const c = new GenericConnector({ id: 'ex3', definition: def });
    const ctx = ctxWith(() => ({ body: {} }));
    await expect(c.buildDeepLink({ id: 'x', category: 'flights', provider_id: 'ex3', provider_name: 'x', price: 1, currency: 'SAR', deeplink: 'https://evil.com/?a=1' }, { subId: 's', clickId: 'c' }, ctx)).rejects.toThrow(/allowed/);
    await expect(c.buildDeepLink({ id: 'x', category: 'flights', provider_id: 'ex3', provider_name: 'x', price: 1, currency: 'SAR', deeplink: 'https://www.example-flights.com/b?a=1' }, { subId: 's', clickId: 'c' }, ctx)).resolves.toBe('https://www.example-flights.com/b?a=1&sub=s');
  });
});

describe('merge & sort', () => {
  const base = { category: 'flights' as const, airline: 'SV', flight_number: 'SV119', depart_at: '2027-01-15T02:10', origin: 'RUH', destination: 'LHR' };
  it('de-duplicates across providers keeping the cheapest and listing alternatives', () => {
    const merged = mergeOffers([
      [{ ...base, id: 'a', provider_id: 'p1', provider_name: 'P1', price: 100, currency: 'USD', duration: 400 }],
      [{ ...base, id: 'b', provider_id: 'p2', provider_name: 'P2', price: 360, currency: 'SAR', duration: 400 }],
      [{ ...base, id: 'c', flight_number: 'SV121', provider_id: 'p2', provider_name: 'P2', price: 300, currency: 'SAR', duration: 300 }],
    ], { displayCurrency: 'SAR', rates: { USD: 1, SAR: 3.75 }, priority: {} });
    expect(merged).toHaveLength(2);
    expect(merged[0].id).toBe('c');
    const sv119 = merged.find((o) => o.flight_number === 'SV119')!;
    expect(sv119.provider_id).toBe('p2');
    expect(sv119.alternatives?.[0]).toMatchObject({ provider_id: 'p1', price: 375 });
    expect(sortOffers(merged, 'fastest')[0].id).toBe('c');
  });

  it('shows every connection of the same first flight, and still finds the same trip at two partners', () => {
    const tk = { category: 'flights' as const, airline: 'TK', flight_number: 'TK1980', depart_at: '2027-01-15T16:40:00', origin: 'LON', destination: 'JED', currency: 'GBP', provider_id: 'p1', provider_name: 'P1' };
    const via = (id: string, price: number, arrive_at: string, o: object = {}) => ({ ...tk, id, price, stops: 1, arrive_at, ...o });
    const merge = (...lists: any[][]) => mergeOffers(lists, { displayCurrency: 'GBP', rates: {}, priority: {} });
    // the quick connection costs 5 pounds more than the slow one: both are choices
    expect(merge([via('slow', 400, '2027-01-16T14:20:00'), via('quick', 405, '2027-01-16T03:50:00')]).map((o) => o.id)).toEqual(['slow', 'quick']);
    // the same trip from two partners is one card with an alternative, whatever way they write the time
    const [one, ...rest] = merge([via('a', 400, '2027-01-16T03:50:00')], [via('b', 390, '2027-01-16T03:50:00+03:00', { provider_id: 'p2', provider_name: 'P2' })]);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ id: 'b', alternatives: [{ provider_id: 'p1', offer_id: 'a' }] });
    // on the way back as well
    const back = { stops: 0, return_depart_at: '2027-01-22T09:00:00', return_stops: 1 };
    expect(merge([via('x', 500, '2027-01-15T22:35:00', { ...back, return_arrive_at: '2027-01-22T18:00:00' }), via('y', 510, '2027-01-15T22:35:00', { ...back, return_arrive_at: '2027-01-23T07:00:00' })])).toHaveLength(2);
    // a non-stop flight is known by its number and time; not every partner sends when it lands
    expect(merge([via('n', 300, '2027-01-15T22:35:00', { stops: 0 })], [{ ...tk, id: 'm', price: 310, provider_id: 'p2' }])).toHaveLength(1);
  });
});

describe('hash + masking', () => {
  it('md5 matches known vectors', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('The quick brown fox jumps over the lazy dog')).toBe('9e107d9d372bb6826bd81d3542a419d6');
  });
  it('masks secrets in text and URLs', () => {
    expect(maskText('Bearer supersecret1', { a: 'supersecret1' })).toBe('Bearer ***');
    expect(maskUrl('https://x.com/a?token=abc&q=1', {})).toBe('https://x.com/a?token=***&q=1');
  });
});

describe('commercially different offers', () => {
  const opts = { displayCurrency: 'SAR', rates: {}, priority: {} };
  const base = { id: 'a', provider_id: 'one', provider_name: 'One', price: 1000, currency: 'SAR' };
  it('preserves baggage choices on the same flight while removing equivalent offers', () => {
    const flight = { ...base, category: 'flights' as const, origin: 'JED', destination: 'DAC', flight_number: '123', baggage: 'none' };
    const bag = { ...flight, id: 'b', price: 1100, baggage: '30kg' };
    expect(mergeOffers([[flight, bag, { ...bag, id: 'c', price: 1200 }]], opts).map(o => o.id)).toEqual(['a', 'b']);
  });
  it('preserves different hotel meal plans', () => {
    const room = { ...base, category: 'hotels' as const, hotel_name: 'Demo', board: 'Room only' };
    expect(mergeOffers([[room, { ...room, id: 'b', board: 'Breakfast' }]], opts)).toHaveLength(2);
  });
  it('compares the same fare across suppliers that word it differently or leave parts out', () => {
    const f = { ...base, category: 'flights' as const, origin: 'LHR', destination: 'JED', airline: 'BA', flight_number: 'BA133', depart_at: '2027-03-10T08:00:00', return_depart_at: '2027-03-17T08:00:00' };
    const duffel = { ...f, id: 'd', cabin: 'economy', baggage: '1 checked bag, 1 carry-on', return_flight_number: 'BA0132', direct: { supplier: 'duffel', documents_required: true, passenger_types: [], test_mode: false, refundable: false, changeable: true } };
    const lite = { ...duffel, id: 'l', provider_id: 'two', provider_name: 'Two', price: 990, baggage: '1 checked bag (23 kg), 1 carry-on (8 kg)', return_flight_number: 'BA132' };
    const partner = { ...f, id: 'p', provider_id: 'three', provider_name: 'Three', price: 1010 };
    const [one, ...rest] = mergeOffers([[duffel], [lite], [partner]], opts);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ id: 'l', alternatives: [{ provider_name: 'One', price: 1000 }, { provider_name: 'Three', price: 1010 }] });
    const other = (over: object) => mergeOffers([[duffel], [{ ...lite, ...over }]], opts).length;
    expect([other({ baggage: 'No checked bag, 1 carry-on' }), other({ cabin: 'business' }), other({ return_flight_number: 'BA134' }), other({ direct: { ...lite.direct, refundable: true } }), other({ direct: { ...lite.direct, test_mode: true } })]).toEqual([2, 2, 2, 2, 2]);
  });
  it('compares one hotel at a supplier and a partner that says nothing about the room', () => {
    const room = { ...base, category: 'hotels' as const, hotel_name: 'Demo', check_in: '2027-03-10', check_out: '2027-03-12' };
    expect(mergeOffers([[{ ...room, room_name: 'Double', board: 'Room Only', rooms: 1, guests: 2 }], [{ ...room, id: 'b', provider_id: 'two', price: 900 }]], opts)).toHaveLength(1);
  });
  it('reads checked baggage however it is written', () => {
    expect(['1 checked bag (23 kg), 1 carry-on (8 kg)', '30kg', 'none', '1 carry-on', 'No checked bag', 'checked bag included', '0 kg', undefined, 'ask the airline'].map(checkedBags))
      .toEqual([{ has: true, pieces: 1, kg: 23 }, { has: true, kg: 30 }, { has: false }, { has: false }, { has: false }, { has: true }, { has: false }, {}, {}]);
  });
});
