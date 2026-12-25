import { describe, expect, it } from 'vitest';
import {
  cancellationText, hotelPlace, LiteApiFlightsAdapter, LiteApiHotelsAdapter, LITEAPI_FLIGHTS_DEFAULTS, LITEAPI_HOTELS_DEFAULTS, plainText, priceOffer, SellSetupSchema, splitPhone,
  SupplierRefusedError, UnknownOutcomeError, type AdapterContext, type SearchQuery,
} from '../src';

type Reply = { status?: number; body: unknown } | Error;
function fake(replies: Record<string, Reply>, key = 'prod_x') {
  const calls: { method: string; url: string; body: any; headers: Record<string, string> }[] = [];
  const ctx = {
    secrets: { api_key: key }, now: () => Date.now(),
    fetch: async (r: any) => {
      calls.push({ method: r.method, url: r.url, body: r.body ? JSON.parse(r.body) : undefined, headers: r.headers });
      const k = Object.keys(replies).find((x) => `${r.method} ${r.url}`.includes(x));
      if (!k) throw new Error(`no reply for ${r.method} ${r.url}`);
      const a = replies[k];
      if (a instanceof Error) throw a;
      const text = JSON.stringify(a.body);
      return { status: a.status ?? 200, headers: {}, text, bytes: text.length, truncated: false, ms: 1, finalUrl: r.url };
    },
  } as unknown as AdapterContext;
  return { ctx, calls };
}
const q = (o: object) => ({ category: 'flights', tripType: 'oneway', adults: 1, children: 0, infants: 0, rooms: 1, currency: 'GBP', locale: 'en', ...o }) as unknown as SearchQuery;
const flights = (o: object = {}) => new LiteApiFlightsAdapter('laf', { ...LITEAPI_FLIGHTS_DEFAULTS, ...o });
const hotels = (o: object = {}) => new LiteApiHotelsAdapter('lah', { ...LITEAPI_HOTELS_DEFAULTS, ...o });
const soon = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();

describe('LiteAPI helpers', () => {
  it('splits international numbers into calling code and number', () => {
    expect(splitPhone('+447350490078')).toEqual({ code: '44', number: '7350490078' });
    expect(splitPhone('+966536652276')).toEqual({ code: '966', number: '536652276' });
    expect(splitPhone('+12025550123')).toEqual({ code: '1', number: '2025550123' });
    expect(splitPhone('+971501234567')).toEqual({ code: '971', number: '501234567' });
    expect(splitPhone('+923001234567')).toEqual({ code: '92', number: '3001234567' });
    expect(splitPhone('+353851234567')).toEqual({ code: '353', number: '851234567' });
  });
  it('finds the place to search in', () => {
    expect(hotelPlace({ location: 'Dubai', destination: 'DXB' })).toEqual({ cityName: 'Dubai', countryCode: 'AE' });
    expect(hotelPlace({ location: 'دبي' })).toEqual({ cityName: 'Dubai', countryCode: 'AE' });
    expect(hotelPlace({ destination: 'LON' })).toEqual({ cityName: 'London', countryCode: 'GB' });
    expect(hotelPlace({ destination: 'ZNZ' })).toEqual({ iataCode: 'ZNZ' });
    expect(hotelPlace({ location: 'Lake <b>Bled</b> {x}' })).toEqual({ aiSearch: 'Hotels in Lake b Bled b x' });
    expect(hotelPlace({})).toBeNull();
  });
  it('turns supplier HTML into plain text', () => {
    expect(plainText('<p>Fee &amp; tax<br/>AED&nbsp;20</p><script>x</script>')).toBe('Fee & tax AED 20 x');
    expect(plainText('a'.repeat(50), 10)).toHaveLength(10);
  });
  it('writes cancellation terms as shares of the price', () => {
    const now = Date.parse('2027-01-01T00:00:00Z'), p = [{ at: Date.parse('2027-02-01T10:00:00Z'), minor: 5000 }, { at: Date.parse('2027-02-05T10:00:00Z'), minor: 10000 }];
    expect(cancellationText(p, false, 10000, now)).toEqual(['Free cancellation until 1 Feb 2027, 10:00 GMT', 'From 1 Feb 2027, 10:00 GMT: 50% of the price is not refunded', 'From 5 Feb 2027, 10:00 GMT: 100% of the price is not refunded']);
    expect(cancellationText(p, false, 10000, Date.parse('2027-02-06T00:00:00Z'))).toEqual(['Non-refundable: no money back if you cancel']);
    expect(cancellationText([], true, 10000)[0]).toMatch(/^Non-refundable/);
  });
  it('keeps the selling price at or above the supplier floor, even over a markup cap', () => {
    const setup = SellSetupSchema.parse({ defaultMarkup: { percent: 5, maxMarkup: 10 } });
    const sell = (minSellMinor?: number) => priceOffer(setup, 10000, 'GBP', { supplier: 'liteapi_hotels', passengers: 1, minSellMinor }).sell_minor;
    expect(sell()).toBe(10500);
    expect(sell(15050)).toBe(15100); // rounded up, never down
    expect(sell(9000)).toBe(10500);
  });
});

const seg = (o: object) => ({ stopCount: 0, originCode: 'LHR', destinationCode: 'IST', departureTime: '2027-03-01T08:00:00', arrivalTime: '2027-03-01T14:00:00', direction: 'OUTBOUND', duration: { minutes: 235 }, flight: { marketingNumber: '1980' }, carrier: { marketingCode: 'TK', marketingName: 'Turkish Airlines' }, ...o });

describe('LiteAPI flights', () => {
  it('asks for net prices and reads connections, technical stops and total times', async () => {
    const { ctx, calls } = fake({ '/flights/rates': { body: { data: [{ journeys: [{
      legDurations: [{ direction: 'OUTBOUND', duration: { minutes: 610 } }], segments: [seg({}), seg({ originCode: 'IST', destinationCode: 'JED', stopCount: 1, departureTime: '2027-03-01T16:00:00', arrivalTime: '2027-03-01T19:10:00' })],
      offers: [{ offerId: 'abc=', pricing: { display: { total: 420.5, currency: 'GBP' } }, terms: { refundable: true, changeable: false }, segmentFares: [{ cabin: 'Premium Economy' }] }],
    }, { segments: [], offers: [{ offerId: 'bad', pricing: { display: { total: 1, currency: 'GBP' } } }] }] }] } } });
    const a = flights(), query = q({ origin: 'LHR', destination: 'JED', departDate: '2027-03-01', children: 1, childAges: [9] });
    const { offers } = a.normalize(await a.search(query, ctx), query);
    expect(calls[0].body).toMatchObject({ margin: { rateSearch: 0 }, childrenAges: [9], legs: [{ origin: 'LHR', destination: 'JED', direction: 'OUTBOUND' }] });
    expect(calls[0].url).toBe('https://api.liteapi.travel/v3.0/flights/rates');
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ price: 420.5, origin: 'LHR', destination: 'JED', stops: 2, duration: 610, cabin: 'premium', direct: { refundable: true, test_mode: false, passenger_types: ['adult', 'child'] }, _supplier: { supplier_amount_minor: 42050 } });
  });

  it('says which airline flies back, the flight numbers and where it stops', async () => {
    const back = { originCode: 'JED', destinationCode: 'DOH', direction: 'INBOUND', departureTime: '2027-03-08T08:00:00', arrivalTime: '2027-03-08T10:00:00', flight: { marketingNumber: '1183' }, carrier: { marketingCode: 'QR', marketingName: 'Qatar Airways' } };
    const read = async (...segments: object[]) => {
      const { ctx } = fake({ '/flights/rates': { body: { data: [{ journeys: [{ segments, offers: [{ offerId: 'abc=', pricing: { display: { total: 420.5, currency: 'GBP' } }, segmentFares: [{ cabin: 'Economy' }] }] }] }] } } });
      const a = flights(), query = q({ tripType: 'round', origin: 'LHR', destination: 'JED', departDate: '2027-03-01', returnDate: '2027-03-08' });
      return a.normalize(await a.search(query, ctx), query).offers[0];
    };
    const out = [seg({}), seg({ originCode: 'IST', destinationCode: 'JED', departureTime: '2027-03-01T16:00:00', arrivalTime: '2027-03-01T19:10:00' })];
    expect(await read(...out, seg(back), seg({ ...back, originCode: 'DOH', destinationCode: 'LHR', departureTime: '2027-03-08T12:00:00', arrivalTime: '2027-03-08T17:00:00' })))
      .toMatchObject({ airline: 'TK', flight_number: 'TK1980', stop_airports: 'IST', return_airline: 'QR', return_airline_name: 'Qatar Airways', return_flight_number: 'QR1183', return_stop_airports: 'DOH' });
    const same = await read(...out, seg({ ...back, destinationCode: 'LHR', carrier: { marketingCode: 'TK', marketingName: 'Turkish Airlines' } }));
    expect(same).toMatchObject({ return_flight_number: 'TK1183', return_stops: 0 });
    expect(same.return_airline ?? same.return_stop_airports ?? same.operated_by ?? same.return_operated_by).toBeUndefined();
    // sold by one airline, flown by another
    const tk = { marketingCode: 'TK', marketingName: 'Turkish Airlines' };
    expect(await read(seg({ destinationCode: 'JED', carrier: { ...tk, operatingCode: 'VF', operatingName: 'AJet' } }), seg({ ...back, destinationCode: 'LHR', carrier: { ...back.carrier, operatingCode: 'QR', operatingName: 'Qatar' } })))
      .toMatchObject({ airline: 'TK', operated_by: 'AJet', return_airline: 'QR', return_operated_by: undefined });
    expect(await read(seg({ destinationCode: 'JED', carrier: { ...tk, operatingName: 'Eastern Airways' } }))).toMatchObject({ operated_by: 'Eastern Airways' });
  });

  it('says a fare is gone for the documented codes, but reports outages as errors', async () => {
    for (const r of [{ status: 404, body: { error: { code: 42004, message: 'x' } } }, { status: 502, body: { error: { code: 52019, message: 'x' } } }]) {
      await expect(flights().getOffer('abc', fake({ '/flights/verify': r }).ctx)).rejects.toMatchObject({ code: 'offer_no_longer_available' });
    }
    const down = await flights().getOffer('abc', fake({ '/flights/verify': { status: 502, body: { error: { code: 52011, message: 'down' } } } }).ctx).catch((e) => e);
    expect(down).not.toBeInstanceOf(SupplierRefusedError);
    await expect(flights().getOffer('../x y', fake({}).ctx)).rejects.toBeInstanceOf(SupplierRefusedError);
  });

  const input = { supplier_offer_id: 'abc', amount_minor: 42050, currency: 'GBP', reference: 'GLTEST', contact: { email: 'a@b.co', phone: '+447350490078' }, passengers: [{ type: 'adult', title: 'dr', given_name: 'A', family_name: 'B', gender: 'f', born_on: '1990-01-01', nationality: 'GB', supplier_passenger_id: '1' }] } as any;
  const pre = (o: object = {}) => ({ data: [{ prebookId: 'pb-1', price: 420.5, currency: 'GBP', paymentTypes: ['ACC_CREDIT_CARD'], ...o }] });
  const ok = { status: 201, body: { data: [{ booking: { bookingId: 'b-1', bookingRef: 'FH-1', status: 'CONFIRMED', airlineLocators: [{ airlinePnr: 'ABC123' }], pricing: { totalAmount: { amount: 420.5, currency: 'GBP' } } } }] } };

  it('books with the saved card or the credit line as configured', async () => {
    const a = fake({ '/flights/prebooks': { body: pre() }, '/flights/bookings': ok });
    expect(await flights().createOrder(input, a.ctx)).toMatchObject({ order_id: 'b-1', booking_reference: 'ABC123', amount_minor: 42050, test_mode: false });
    expect(a.calls[0].body.usePaymentSdk).toBe(true);
    expect(a.calls[0].body.passengers[0]).not.toHaveProperty('title'); // "dr" is not one of LiteAPI's titles
    expect(a.calls[1].body).toEqual({ prebookId: 'pb-1', payment: { method: 'ACC_CREDIT_CARD' }, clientReference: 'GLTEST' });
    const c = fake({ '/flights/prebooks': { body: pre({ paymentTypes: ['CREDIT'] }) }, '/flights/bookings': ok });
    await flights({ paymentMethod: 'CREDIT' }).createOrder(input, c.ctx);
    expect(c.calls[0].body.usePaymentSdk).toBe(false);
    // a sandbox key never uses the real credit line
    const s = fake({ '/flights/prebooks': { body: pre() }, '/flights/bookings': ok }, 'sand_x');
    await flights({ paymentMethod: 'CREDIT' }).createOrder(input, s.ctx);
    expect(s.calls[1].body.payment.method).toBe('ACC_CREDIT_CARD');
  });

  it('stops before booking when the price, currency or payment method does not fit', async () => {
    for (const p of [pre({ price: 421 }), pre({ currency: 'USD' }), pre({ paymentTypes: ['TRANSACTION_ID'] }), { data: [] }]) {
      const f = fake({ '/flights/prebooks': { body: p }, '/flights/bookings': ok });
      await expect(flights().createOrder(input, f.ctx)).rejects.toBeInstanceOf(SupplierRefusedError);
      expect(f.calls).toHaveLength(1);
    }
    await expect(flights().createOrder(input, fake({ '/flights/prebooks': new Error('timeout') }).ctx)).rejects.toBeInstanceOf(SupplierRefusedError);
  });

  it('treats missing or conflicting booking answers as unknown, clear refusals as refused', async () => {
    const run = (r: Reply) => flights().createOrder(input, fake({ '/flights/prebooks': { body: pre() }, '/flights/bookings': r }).ctx).catch((e) => e);
    for (const r of [new Error('Timed out'), { status: 502, body: {} }, { status: 409, body: { error: { code: 45087, message: 'x' } } }, { status: 200, body: {} }]) expect(await run(r)).toBeInstanceOf(UnknownOutcomeError);
    expect(await run({ status: 400, body: { error: { code: 45013, message: 'x' } } })).toBeInstanceOf(SupplierRefusedError);
  });
});

describe('LiteAPI hotels', () => {
  const hq = q({ category: 'hotels', location: 'Dubai', departDate: '2027-03-01', returnDate: '2027-03-03', adults: 2 });
  it('treats "no availability" as an empty result, and a bad key as an error', async () => {
    const a = hotels();
    const empty = await a.search(hq, fake({ '/hotels/rates': { body: { error: { code: 2001, message: 'no availability found' } } } }).ctx);
    expect(a.normalize(empty, hq).offers).toEqual([]);
    await expect(a.search(hq, fake({ '/hotels/rates': { status: 401, body: { error: { code: 401, message: 'Unauthorized' } } } }).ctx)).rejects.toThrow(/API key/);
  });
  it('uses the traveller country as guest nationality when known', async () => {
    for (const [country, want] of [['SA', 'SA'], ['XX', 'GB'], [undefined, 'GB']]) {
      const f = fake({ '/hotels/rates': { body: { data: [] } } });
      await hotels().search({ ...hq, country } as SearchQuery, f.ctx);
      expect(f.calls[0].body).toMatchObject({ guestNationality: want, cityName: 'Dubai', countryCode: 'AE', margin: 0, occupancies: [{ adults: 2 }] });
    }
  });
  it('preserves the chosen room for each child', async () => {
    const f = fake({ '/hotels/rates': { body: { data: [] } } });
    const query = { ...hq, rooms: 2, children: 2, roomGuests: [{ adults: 1, children: [0, 4] }, { adults: 1, children: [] }] };
    expect(hotels().supports(query)).toBe(true);
    await hotels().search(query, f.ctx);
    expect(f.calls[0].body.occupancies).toEqual([{ adults: 1, children: [0, 4] }, { adults: 1 }]);
  });
  it('is skipped for missing ages and for impossible dates', () => {
    expect(hotels().supports(hq)).toBe(true);
    expect(hotels().supports({ ...hq, children: 1 } as SearchQuery)).toBe(false);
    expect(hotels().supports({ ...hq, returnDate: '2027-03-01' } as SearchQuery)).toBe(false);
  });
  const policy = (o: object) => ({ cancellationPolicies: { refundableTag: 'RFN', cancelPolicyInfos: [], ...o } });
  const booking = (o: object) => ({ body: { data: { bookingId: 'B1', status: 'CONFIRMED', price: 200, currency: 'GBP', bookedRooms: [], ...o } } });
  const info = (days: number, amount: number) => ({ cancelTime: soon(days).slice(0, 19).replace('T', ' '), amount, currency: 'GBP' });
  it('works out the refund from the policies', async () => {
    const quote = (o: object) => hotels().quoteCancel('B1', fake({ '/bookings/B1': booking(o) }).ctx).then((r) => r.refund_minor);
    expect(await quote(policy({ cancelPolicyInfos: [info(2, 100), info(4, 200)] }))).toBe(20000);
    expect(await quote(policy({ cancelPolicyInfos: [info(-2, 100), info(4, 200)] }))).toBe(10000);
    expect(await quote(policy({ cancelPolicyInfos: [info(-9, 0), info(-1, 200)] }))).toBe(0);
    expect(await quote(policy({ refundableTag: 'NRFN' }))).toBe(0);
    // two rooms: 50 + 0 kept back so far
    expect(await quote({ bookedRooms: [policy({ cancelPolicyInfos: [info(-1, 50)] }), policy({ cancelPolicyInfos: [info(1, 100)] })] })).toBe(15000);
  });
  it('refuses to cancel when the refund fell since the quote, or the quote is for another booking', async () => {
    const f = fake({ '/bookings/B1': booking(policy({ cancelPolicyInfos: [info(-1, 100)] })) });
    await expect(hotels().confirmCancel('B1.20000', 'B1', f.ctx)).rejects.toMatchObject({ code: 'quote_changed' });
    await expect(hotels().confirmCancel('B2.10000', 'B1', f.ctx)).rejects.toMatchObject({ code: 'quote_order_mismatch' });
    expect(f.calls.every((c) => c.method === 'GET')).toBe(true);
  });
});
