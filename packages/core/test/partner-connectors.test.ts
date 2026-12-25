/** The ready-made partner connectors, run against answers shaped like the examples in each partner's documentation. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDefinition, GenericConnector, TRANSFORMS, type AdapterContext, type SafeRequest, type SearchQuery } from '../src';
import { applyTransforms, validateTransforms } from '../src/mapping';

const DIR = join(import.meta.dirname, '../../../examples/connectors');
const load = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')).definition;

const query: SearchQuery = {
  category: 'tours', tripType: 'round', destination: 'DXB', location: 'Dubai', departDate: '2027-03-10', returnDate: '2027-03-14',
  adults: 2, children: 0, infants: 0, rooms: 1, currency: 'GBP', locale: 'ar', country: 'GB',
} as SearchQuery;

/** Runs a search with the network replaced by one fixed answer; returns the request and the offers. */
async function run(file: string, secrets: Record<string, string>, answer: unknown) {
  const checked = checkDefinition(load(file));
  if (!checked.ok) throw new Error(checked.errors.join('; '));
  const sent: SafeRequest[] = [];
  const text = JSON.stringify(answer);
  const ctx: AdapterContext = {
    secrets, exchanges: [], cache: { get: async () => null, set: async () => {} } as unknown as AdapterContext['cache'],
    fetch: async (req) => { sent.push(req); return { status: 200, headers: { 'content-type': 'application/json' }, text, bytes: text.length, truncated: false, ms: 1, finalUrl: req.url }; },
  };
  const connector = new GenericConnector({ id: 'c1', definition: checked.definition! });
  const raw = await connector.search(query, ctx);
  const headers = Object.fromEntries(Object.entries(sent[0].headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { url: new URL(sent[0].url), method: sent[0].method, headers, body: sent[0].body ? JSON.parse(sent[0].body) : undefined, connector, ...connector.normalize(raw, query) };
}

describe('hotel connections and children', () => {
  const hotels = (file: string, change: (d: any) => void = () => {}) => { const d = load(file) as any; change(d); const r = checkDefinition(d); if (!r.ok) throw new Error(r.errors.join('; ')); return new GenericConnector({ id: 'c1', definition: r.definition! }); };
  const family = { ...query, category: 'hotels', adults: 2, children: 1, rooms: 1, roomGuests: [{ adults: 2, children: [5] }] } as SearchQuery;
  it('asks only partners whose request mentions the children', () => {
    expect(hotels('liteapi-hotels.json').supports(family)).toBe(true); // {occupancies}
    const adultsOnly = (d: any) => { d.search = { method: 'GET', path: '/search', query: { city: '{location}', adults: '{adults}' } }; };
    expect(hotels('example-hotels-rest.json', adultsOnly).supports(family)).toBe(false);
    expect(hotels('example-hotels-rest.json', adultsOnly).supports({ ...family, children: 0, roomGuests: undefined })).toBe(true);
  });
});

describe('connector files in examples/connectors', () => {
  it.each(readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.dev.json')))('%s is a valid definition', (f) => {
    const r = checkDefinition(load(f));
    expect(r.ok ? [] : r.errors).toEqual([]);
  });
});

const click = { subId: 'gl_sub', clickId: 'click1' };

describe('Viator', () => {
  const link = 'https://www.viator.com/tours/Dubai/Desert-Safari/d828-5010SYD?mcid=42383&pid=P00012345&medium=api&campaign=gracelink';
  const answer = { products: { totalCount: 2, results: [
    { productCode: '5010SYD', title: 'Desert Safari', images: [{ variants: [{ height: 50, width: 75, url: 'https://media.example/s.jpg' }, { height: 267, width: 400, url: 'https://media.example/m.jpg' }, { height: 480, width: 720, url: 'https://media.example/l.jpg' }] }],
      reviews: { totalReviews: 120, combinedAverageRating: 4.5 }, duration: { fixedDurationInMinutes: 360 }, pricing: { summary: { fromPrice: 57.8 }, currency: 'GBP' }, productUrl: link },
    { productCode: 'NOPRICE', title: 'No price', pricing: {}, productUrl: link },
    { productCode: 'VARIES', title: 'City walk', duration: { variableDurationFromMinutes: 120, variableDurationToMinutes: 240 }, pricing: { summary: { fromPrice: 20 }, currency: 'GBP' }, productUrl: link },
    { productCode: 'TEXT', title: 'Boat trip', duration: { unstructuredDuration: 'Half a day' }, pricing: { summary: { fromPrice: 30 }, currency: 'GBP' }, productUrl: link },
  ] } };

  it('searches by place and dates, and maps price, rating and photo', async () => {
    const r = await run('viator-tours.json', { api_key: 'vk' }, answer);
    expect(r.method).toBe('POST');
    expect(r.url.origin + r.url.pathname).toBe('https://api.viator.com/partner/search/freetext');
    expect(r.url.searchParams.get('campaign-value')).toBe('gracelink');
    expect(r.headers).toMatchObject({ 'exp-api-key': 'vk', accept: 'application/json;version=2.0', 'accept-language': 'en-US' });
    expect(r.body).toEqual({ searchTerm: 'Dubai', currency: 'GBP', productFiltering: { dateRange: { from: '2027-03-10', to: '2027-03-14' } }, searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: 50 } }] });
    expect(r.offers).toHaveLength(3);
    // Viator's price is the lowest one for one person, whatever the number of travellers searched
    expect(r.offers.every((o) => o.price_basis === 'from_person')).toBe(true);
    expect(r.offers[0].duration_max).toBeUndefined();
    expect(r.offers[1]).toMatchObject({ provider_offer_id: 'VARIES', duration: 120, duration_max: 240 });
    expect(r.offers[2]).toMatchObject({ provider_offer_id: 'TEXT', duration_text: 'Half a day' });
    expect(r.offers[2].duration).toBeUndefined();
    expect(r.offers[0]).toMatchObject({ title: 'Desert Safari', price: 57.8, currency: 'GBP', rating: 9, reviews: 120, duration: 360, image: 'https://media.example/m.jpg' });
  });

  it("passes the partner's link on unchanged", async () => {
    const r = await run('viator-tours.json', { api_key: 'vk' }, answer);
    expect(await r.connector.buildDeepLink(r.offers[0], click)).toBe(link);
    await expect(r.connector.buildDeepLink({ ...r.offers[0], deeplink: 'https://evil.example/x' }, click)).rejects.toThrow(/allowed/);
  });
});

describe('GetYourGuide', () => {
  const link = 'https://www.getyourguide.com/dubai-l173/tour-t1234/?partner_id=ABC123';
  it('searches in the language of the visitor and maps the tours', async () => {
    const r = await run('getyourguide-tours.json', { access_token: 'gt' }, { data: { tours: [
      { tour_id: 1234, title: 'رحلة سفاري', price: { values: { amount: 41.5 }, description: 'individual' }, overall_rating: 4.6, number_of_ratings: 88, coordinates: { lat: 25.2, long: 55.3 }, url: link },
      { tour_id: 5, title: 'Private boat', price: { values: { amount: 300 }, description: 'per group' }, url: link },
      { tour_id: 6, title: 'Museum', price: { values: { amount: 9 } }, url: link },
    ] } });
    expect(r.offers.map((o) => o.price_basis)).toEqual(['from_person', 'per group', 'from']);
    expect(r.url.origin + r.url.pathname).toBe('https://api.getyourguide.com/1/tours');
    expect(Object.fromEntries(r.url.searchParams)).toEqual({ q: 'Dubai', cnt_language: 'ar', currency: 'GBP', 'date[]': '2027-03-10T00:00:00', limit: '50' });
    expect(r.headers['x-access-token']).toBe('gt');
    expect(r.offers[0]).toMatchObject({ provider_offer_id: '1234', price: 41.5, currency: 'GBP', rating: 9.2, reviews: 88, lat: 25.2, lng: 55.3 });
    expect(await r.connector.buildDeepLink(r.offers[0], click)).toBe(link);
  });
});

describe("partners whose links must not be changed", () => {
  const errorsFor = (deeplink: object) => { const d = load('viator-tours.json'); const r = checkDefinition({ ...d, deeplink: { ...d.deeplink, ...deeplink } }); return r.ok ? [] : r.errors; };
  it('allows no template but {deeplink}, and still asks every other connector for a sub-ID', () => {
    expect(errorsFor({ template: '{deeplink}&x={sub_id}' }).join()).toMatch(/exactly \{deeplink\}/);
    expect(errorsFor({ fixedLinks: false }).join()).toMatch(/sub_id/);
  });
});

describe('replace transform', () => {
  it('swaps text, and is refused without OLD=NEW', () => {
    expect(applyTransforms('https://x/[format_id].jpg', ['replace:[format_id]=21'])).toBe('https://x/21.jpg');
    expect(TRANSFORMS.join()).toContain('replace:OLD=NEW');
    expect(validateTransforms(['replace:abc'])).toHaveLength(1);
    expect(validateTransforms(['replace:a=b'])).toHaveLength(0);
  });
});
