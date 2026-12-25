import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LiteApiFlightsAdapter, LiteApiHotelsAdapter, LITEAPI_FLIGHTS_DEFAULTS, LITEAPI_HOTELS_DEFAULTS, safeFetch, sseReader,
  type AdapterContext, type RawResult, type SearchQuery,
} from '../src';

const enc = new TextEncoder();
const resolver = async () => ['93.184.216.34'];

describe('event stream reader', () => {
  const text = ': hello\n\nevent: rates-chunk\ndata: {"a":\ndata: 1}\n\ndata:no space\r\n\r\nid: 7\nretry: 10\nevent: rates-complete\ndata: {}';
  const want = [{ event: 'rates-chunk', data: '{"a":\n1}' }, { event: 'message', data: 'no space' }, { event: 'rates-complete', data: '{}' }];
  const read = (pieces: string[]) => { const got: unknown[] = []; const r = sseReader((m) => got.push(m)); pieces.forEach((p) => r.push(p)); r.end(); return got; };
  it('reads messages wherever the text is cut', () => {
    expect(read([text])).toEqual(want);
    expect(read([...text])).toEqual(want);
    for (let i = 1; i < text.length; i++) expect(read([text.slice(0, i), text.slice(i)]), `cut at ${i}`).toEqual(want);
  });
  it('stays fast when one message is very long', () => {
    const long = 'x'.repeat(6_000_000), t = performance.now();
    const got = read(('data: ' + long + '\n\n').match(/[^]{1,16000}/g)!);
    expect(got).toEqual([{ event: 'message', data: long }]);
    expect(performance.now() - t).toBeLessThan(400);
  });
});

describe('reading an answer while it arrives', () => {
  const answer = (pieces: Uint8Array[], after?: Promise<void>) => async (_u: any, init: any) => new Response(new ReadableStream({
    async start(c) {
      init.signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      for (const p of pieces) c.enqueue(p);
      await after;
      try { c.close(); } catch { /* already over */ }
    },
  }), { headers: { 'content-type': 'text/event-stream' } });
  const get = (over: object, fetchImpl: any, opts: object = {}) => safeFetch({ url: 'https://live.example.net', method: 'GET', headers: {}, ...over }, { fetchImpl, resolver, ...opts });

  it('hands on whole letters, and still returns the full text', async () => {
    const bytes = enc.encode('جدة – London'), got: string[] = [];
    const r = await get({ onText: (s: string) => { got.push(s); } }, answer([...bytes].map((b) => new Uint8Array([b]))));
    expect(got.join('')).toBe('جدة – London');
    expect(got.join('')).not.toContain('\ufffd');
    expect(r.text).toBe('جدة – London');
  });
  it('stops when the caller has all it needs, without waiting for the end', async () => {
    const r = await get({ onText: (s: string) => s.includes('last') }, answer([enc.encode('one '), enc.encode('last '), enc.encode('more')], new Promise(() => {})));
    expect(r.text).toBe('one last ');
  });
  it('keeps the size and time limits, and never asks twice', async () => {
    const got: string[] = [];
    const onText = (s: string) => { got.push(s); };
    await expect(get({ onText }, answer([enc.encode('abc'), enc.encode('defgh')]), { maxBytes: 5 })).rejects.toThrow(/size limit/);
    await expect(get({ onText }, answer([enc.encode('early')], new Promise(() => {})), { timeoutMs: 40 })).rejects.toThrow('Timed out after 40 ms');
    expect(got).toEqual(['abc', 'early']);
    let calls = 0;
    const down = async () => { calls++; return new Response('', { status: 503 }); };
    expect((await get({ onText }, down, { retries: 3 })).status).toBe(503);
    expect(calls).toBe(1);
  });
});

// ---------------- LiteAPI ----------------

interface Reply { status?: number; json?: unknown; /** event stream, one entry for each piece */ stream?: Iterable<string> | AsyncIterable<string>; /** how a stream ends: in the normal way, with an error, or never */ end?: Error | 'never'; after?: Promise<void> }
/** A pretend LiteAPI. `reply` gets each request and says what comes back. */
function lite(reply: (r: { path: string; live: boolean; body: any; nr: number }) => Reply, key = 'prod_x') {
  const store = new Map<string, string>(), calls: { path: string; live: boolean; accept: string; body: any }[] = [];
  const ctx = {
    secrets: { api_key: key }, exchanges: [] as any[],
    cache: { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => { store.set(k, v); } },
    async fetch(r: any, label: string) {
      ctx.exchanges.push({ label });
      const call = { path: r.url.replace('https://api.liteapi.travel/v3.0', ''), live: !!r.onText, accept: r.headers.accept, body: r.body && JSON.parse(r.body) };
      calls.push(call);
      const a = reply({ ...call, nr: calls.length });
      await a.after;
      let text = a.stream ? '' : JSON.stringify(a.json ?? {});
      if (!a.stream) r.onText?.(text);
      for await (const piece of a.stream ?? []) {
        text += piece;
        if (r.onText?.(piece)) return { status: 200, headers: {}, text };
      }
      if (a.end === 'never') await new Promise(() => {});
      if (a.end) throw a.end;
      return { status: a.status ?? 200, headers: {}, text };
    },
  };
  return { ctx: ctx as unknown as AdapterContext, calls, store, notes: () => ctx.exchanges.map((e) => `${e.label}: ${e.note ?? ''}`) };
}

const base = { adults: 1, children: 0, infants: 0, currency: 'GBP', locale: 'en' };
const flights = new LiteApiFlightsAdapter('laf', { ...LITEAPI_FLIGHTS_DEFAULTS, offerLimit: 3 });
const fq = { ...base, category: 'flights', tripType: 'oneway', origin: 'LHR', destination: 'IST', departDate: '2027-03-01' } as unknown as SearchQuery;
const journey = (key: string, price: number, offer = `${key}-${price}`) => ({
  journeyKey: key, legDurations: [{ direction: 'OUTBOUND', duration: { minutes: 235 } }],
  segments: [{ originCode: 'LHR', destinationCode: 'IST', departureTime: '2027-03-01T08:00:00', arrivalTime: '2027-03-01T14:00:00', direction: 'OUTBOUND', flight: { marketingNumber: key }, carrier: { marketingCode: 'TK' } }],
  offers: [{ offerId: offer, pricing: { display: { total: price, currency: 'GBP' } } }],
});
const chunk = (...js: object[]) => `event: rates-chunk\ndata: ${JSON.stringify({ data: [{ journeys: js }] })}\n\n`;
const DONE = 'event: rates-complete\ndata: {}\n\n';
const whole = (...js: object[]) => ({ json: { data: [{ journeys: js }] } });
/** One search; returns the prices of each early list and of the final one. */
async function search(a: LiteApiFlightsAdapter | LiteApiHotelsAdapter, q: SearchQuery, ctx: AdapterContext) {
  const early: (number | string)[][] = [];
  const show = (raw: RawResult) => a.normalize(raw, q).offers.map((o) => o.hotel_name ?? o.price);
  const raw = await a.search(q, ctx, (r) => { early.push(show(r)); });
  return { early, last: show(raw), raw };
}
const trusted = (l: ReturnType<typeof lite>, id = 'laf') => { l.store.set(`live:${id}`, '0'); return l; };

describe('LiteAPI flights as they come in', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('adds each airline system to the list: cheapest first, each journey once, at its lowest price', async () => {
    const l = trusted(lite(() => ({ stream: [chunk(journey('A', 300), journey('B', 200)), chunk(journey('A', 250), journey('C', 400)), chunk(journey('B', 210), journey('D', 100)), DONE] })));
    const r = await search(flights, fq, l.ctx);
    expect(r.early).toEqual([[200, 300], [200, 250, 400], [100, 200, 250]]); // three at most in this test
    expect(r.last).toEqual([100, 200, 250]);
    expect(r.raw.incomplete).toBeUndefined();
    expect(l.calls).toHaveLength(1);
    expect(l.calls[0]).toMatchObject({ path: '/flights/rates', accept: 'text/event-stream', body: { filters: { showCheapestOfferOnly: true } } });
    expect(l.notes()[0]).toMatch(/^flight_rates: live, first results after \d+\.\d s$/);
  });

  it('takes a full list at the end as the final word, and an empty one not', async () => {
    const full = `event: rates-complete\ndata: ${JSON.stringify({ data: [{ journeys: [journey('B', 190)] }] })}\n\n`;
    expect((await search(flights, fq, trusted(lite(() => ({ stream: [chunk(journey('A', 300)), full], end: 'never' }))).ctx)).last).toEqual([190]);
    const none = 'event: rates-complete\ndata: {"data":[{"journeys":[]}]}\n\n';
    expect((await search(flights, fq, trusted(lite(() => ({ stream: [chunk(journey('A', 300)), none] }))).ctx)).last).toEqual([300]);
  });

  it('keeps what had come when the answer breaks off, and says it may be incomplete', async () => {
    const r = await search(flights, fq, trusted(lite(() => ({ stream: [chunk(journey('A', 300))], end: new Error('Timed out after 25000 ms') }))).ctx);
    expect(r.last).toEqual([300]);
    expect(r.raw.incomplete).toBe(true);
  });

  it('asks the first time both ways, and after that only once', async () => {
    const l = lite((c) => (c.live ? { stream: [chunk(journey('A', 300)), chunk(journey('B', 200)), DONE] } : whole(journey('B', 200, 'w1'), journey('A', 300, 'w2'))));
    expect((await search(flights, fq, l.ctx)).last).toEqual([200, 300]);
    expect(l.calls.map((c) => c.live)).toEqual([true, false]);
    expect(l.store.get('live:laf')).toBe('0');
    expect((await search(flights, fq, l.ctx)).last).toEqual([200, 300]);
    expect(l.calls.map((c) => c.live)).toEqual([true, false, true]);
  });

  it.each<[string, Reply]>([
    ['is empty', { stream: [DONE] }], ['has a different shape', { stream: ['data: {"flights":[1]}\n\n', DONE] }], ['cannot be read', { stream: ['data: {oops\n\n'] }],
    ['is refused', { status: 406, json: { error: { code: 406, message: 'Not acceptable' } } }], ['breaks off', { stream: [], end: new Error('socket hang up') }],
  ])('uses the answer in one piece when the live one %s, and leaves live results out for a while', async (_what, live) => {
    const l = lite((c) => (c.live ? live : whole(journey('A', 300))));
    const r = await search(flights, fq, l.ctx);
    expect(r).toMatchObject({ early: [[300]], last: [300] });
    expect(l.store.get('live:laf')).toBe('off');
    expect((await search(flights, fq, l.ctx)).last).toEqual([300]);
    expect(l.calls.map((c) => c.live)).toEqual([true, false, false]);
    expect(l.notes()[2]).toContain('live results are off for now');
  });

  it('does not wait for a live answer that never comes', async () => {
    vi.useFakeTimers();
    const l = lite((c) => (c.live ? { stream: [': hello\n\n'], end: 'never' } : whole(journey('A', 300))));
    const early: RawResult[] = [];
    const done = flights.search(fq, l.ctx, (r) => { early.push(r); });
    await vi.advanceTimersByTimeAsync(10);
    expect(early).toHaveLength(1); // shown at once
    await vi.advanceTimersByTimeAsync(3000);
    expect(flights.normalize(await done, fq).offers.map((o) => o.price)).toEqual([300]);
    expect(l.store.get('live:laf')).toBe('off');
  });

  it('keeps the complete list on screen when the live one starts later, and still notes that live results work', async () => {
    let go!: () => void;
    const l = lite((c) => (c.live ? { after: new Promise((r) => { go = r; }), stream: [chunk(journey('A', 300)), chunk(journey('B', 200)), DONE] } : whole(journey('B', 200), journey('A', 300))));
    const early: number[] = [];
    const done = flights.search(fq, l.ctx, (r) => { early.push(flights.normalize(r, fq).offers.length); if (early.length === 1) go(); });
    expect(flights.normalize(await done, fq).offers).toHaveLength(2);
    expect(early).toEqual([2]);
    expect(l.store.get('live:laf')).toBe('0');
  });

  it('reads an answer in one piece even when a live one was asked for', async () => {
    const l = trusted(lite(() => whole(journey('A', 300))));
    expect(await search(flights, fq, l.ctx)).toMatchObject({ early: [], last: [300] });
    expect(l.calls).toHaveLength(1);
  });

  it('asks again in one piece when live results fail later on, but not after a clear no', async () => {
    const l = trusted(lite((c) => (c.live ? { stream: [], end: new Error('socket hang up') } : whole(journey('A', 300)))));
    expect((await search(flights, fq, l.ctx)).last).toEqual([300]);
    expect(l.store.get('live:laf')).toBe('off');
    const no = trusted(lite(() => ({ status: 401, json: { error: { code: 401, message: 'Unauthorized' } } })));
    await expect(search(flights, fq, no.ctx)).rejects.toThrow(/HTTP 401.*API key/);
    expect(no.calls).toHaveLength(1);
    const both = lite(() => ({ status: 401, json: { error: { code: 401, message: 'Unauthorized' } } }));
    await expect(search(flights, fq, both.ctx)).rejects.toThrow(/HTTP 401.*API key/);
  });

  it('believes empty answers, but checks after three in a row', async () => {
    let found = false;
    const l = trusted(lite((c) => (c.live ? { stream: [DONE] } : whole(...(found ? [journey('A', 300)] : [])))));
    for (let i = 0; i < 3; i++) expect((await search(flights, fq, l.ctx)).last).toEqual([]);
    expect(l.calls.map((c) => c.live)).toEqual([true, true, true]);
    await search(flights, fq, l.ctx); // the fourth is asked both ways: really nothing
    expect(l.calls).toHaveLength(5);
    expect(l.store.get('live:laf')).toBe('0');
    for (let i = 0; i < 3; i++) await search(flights, fq, l.ctx);
    found = true;
    expect((await search(flights, fq, l.ctx)).last).toEqual([300]);
    expect(l.store.get('live:laf')).toBe('off');
  });

  it('works when only the live answer comes through', async () => {
    const l = lite((c) => (c.live ? { stream: [chunk(journey('A', 300)), DONE] } : { status: 502, json: { error: { code: 51099, message: 'unable to process search request' } } }));
    expect((await search(flights, fq, l.ctx)).last).toEqual([300]);
    expect(l.store.get('live:laf')).toBe('0');
  });

  it('is asked in one piece where nobody waits for early results', async () => {
    const l = lite(() => whole(journey('A', 300)));
    await flights.search(fq, l.ctx);
    expect(l.calls).toMatchObject([{ live: false, accept: 'application/json' }]);
  });
});

describe('LiteAPI hotels as they come in', () => {
  const hotels = new LiteApiHotelsAdapter('lah', LITEAPI_HOTELS_DEFAULTS);
  const hq = { ...base, category: 'hotels', location: 'Dubai', departDate: '2027-03-01', returnDate: '2027-03-03', adults: 2 } as unknown as SearchQuery;
  const rate = (hotelId: string, amount: number) => ({ hotelId, roomTypes: [{ offerId: `${hotelId}-${amount}`, offerRetailRate: { amount, currency: 'GBP' }, rates: [{ name: 'Double', adultCount: 2, cancellationPolicies: { refundableTag: 'RFN' } }] }] });
  const rates = (...hs: object[]) => `data: ${JSON.stringify({ rates: hs })} \n\n`;
  const names = (...ids: string[]) => ids.map((id) => ({ id, name: `Hotel ${id}`, stars: 4, city_name: 'Dubai', main_photo: `https://img.example/${id}.jpg`, review_count: 9 }));
  const LAST = 'data: [DONE] \n\n';
  /** the hotel list spells some fields differently */
  const listed = (path: string) => ({ json: { data: path.match(/hotelIds=([^&]*)/)![1].split(',').map((id) => ({ id, name: `Hotel ${id}`, stars: 4, city: 'Dubai', thumbnail: `https://img.example/${id}.jpg`, reviewCount: 9, hotelDescription: 'x'.repeat(3000) })) } });

  it('shows hotels before LiteAPI has sent their names, and asks for each name once', async () => {
    async function* slowly() {
      yield rates(rate('lp1', 90), rate('lp2', 80));
      yield rates(rate('lp3', 70), rate('lp1', 85));
      await new Promise((done) => { setTimeout(done, 20); }); // LiteAPI is still searching
      yield `data: ${JSON.stringify({ hotels: names('lp1', 'lp2', 'lp3') })}\n\n`;
      yield LAST;
    }
    const l = trusted(lite((c) => (c.live ? { stream: slowly() } : listed(c.path))), 'lah');
    const r = await search(hotels, hq, l.ctx);
    expect(r.early[0]).toEqual([]); // prices without names are not shown
    expect(r.early.at(-2)).toEqual(['Hotel lp1', 'Hotel lp2', 'Hotel lp3']); // all shown before LiteAPI's own names came
    expect(r.last).toEqual(['Hotel lp1', 'Hotel lp2', 'Hotel lp3']);
    const o = hotels.normalize(r.raw, hq).offers.find((x) => x.hotel_name === 'Hotel lp1')!;
    expect(o).toMatchObject({ price: 85, image: 'https://img.example/lp1.jpg', stars: 4, city: 'Dubai', reviews: 9, _supplier: { supplier_offer_id: 'lp1-85' } });
    expect(l.calls[0]).toMatchObject({ path: '/hotels/rates', body: { stream: true, cityName: 'Dubai', includeHotelData: true } });
    const asked = l.calls.slice(1).flatMap((c) => c.path.match(/hotelIds=([^&]*)/)![1].split(','));
    expect(new Set(asked).size).toBe(asked.length);
    // long descriptions are not kept
    expect(l.store.get('hotels:{"cityName":"Dubai","countryCode":"AE"}')!.length).toBeLessThan(1500);
  });

  it('knows the names the next time, so prices are shown at once and nothing more is asked', async () => {
    const l = trusted(lite(() => ({ stream: [rates(rate('lp1', 90)), rates(rate('lp2', 80)), `data: ${JSON.stringify({ hotels: names('lp1', 'lp2') })}\n\n`, LAST] })), 'lah');
    l.store.set('hotels:{"cityName":"Dubai","countryCode":"AE"}', JSON.stringify(Object.fromEntries(names('lp1', 'lp2').map((h) => [h.id, h]))));
    const r = await search(hotels, hq, l.ctx);
    expect(r.early[0]).toEqual(['Hotel lp1']);
    expect(r.last).toEqual(['Hotel lp1', 'Hotel lp2']);
    expect(l.calls).toHaveLength(1);
  });

  it('finds the names by itself when the answer breaks off before them', async () => {
    const l = trusted(lite((c) => (c.live ? { stream: [rates(rate('lp1', 90))], end: new Error('Timed out after 11000 ms') } : listed(c.path))), 'lah');
    const r = await search(hotels, hq, l.ctx);
    expect(r.last).toEqual(['Hotel lp1']);
    expect(r.raw.incomplete).toBe(true);
    // also when there are more than fit into one request
    const many = Array.from({ length: 450 }, (_, i) => `lp${i}`);
    const m = trusted(lite((c) => (c.live ? { stream: [rates(...many.map((id, i) => rate(id, 50 + i)))], end: new Error('Timed out after 11000 ms') } : listed(c.path))), 'lah');
    expect((await search(hotels, hq, m.ctx)).last).toHaveLength(450);
    expect(m.calls).toHaveLength(4);
  });

  it('does not wait for a list of names it no longer needs, and does not call that a failure', async () => {
    const l = trusted(lite((c) => (c.live ? { stream: [rates(rate('lp1', 90)), `data: ${JSON.stringify({ hotels: names('lp1') })}\n\n`, LAST] } : { stream: [], end: 'never' })), 'lah');
    expect((await search(hotels, hq, l.ctx)).last).toEqual(['Hotel lp1']);
    expect(l.ctx.exchanges.map((e) => [e.label, !!e.unneeded])).toEqual([['hotel_rates', false], ['hotel_names', true]]);
  });

  it('falls back to the answer in one piece when anything goes wrong on the way to live results', async () => {
    for (const known of [undefined, '0']) {
      const l = lite(() => ({ json: { data: [rate('lp1', 90)], hotels: names('lp1') } }));
      if (known) l.store.set('live:lah', known);
      l.store.set('hotels:{"cityName":"Dubai","countryCode":"AE"}', '{broken');
      expect((await search(hotels, hq, l.ctx)).last).toEqual(['Hotel lp1']);
    }
  });

  it('treats "no availability" as an empty result, however it is said', async () => {
    for (const a of [{ json: { error: { code: 2001, message: 'no availability found' } } }, { stream: ['data: {"error":{"code":2001,"message":"no availability found"}}\n\n', LAST] }, { status: 204, stream: [] }] as Reply[]) {
      const l = trusted(lite(() => a), 'lah');
      expect((await search(hotels, hq, l.ctx)).last).toEqual([]);
      expect(l.calls).toHaveLength(1);
      expect(l.store.get('live:lah')).toBe('1');
    }
  });

  it('never shows less than the answer in one piece when names cannot be found', async () => {
    const l = lite((c) => (c.live ? { stream: [rates(rate('lp1', 90)), LAST] } : c.path.startsWith('/data') ? { status: 429, json: { error: { code: 429, message: 'Too many requests' } } } : { json: { data: [rate('lp1', 90)], hotels: names('lp1') } }));
    const r = await search(hotels, hq, l.ctx);
    expect(r.last).toEqual(['Hotel lp1']);
    expect(l.store.get('live:lah')).toBe('off');
  });
});
