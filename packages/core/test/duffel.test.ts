import { describe, expect, it } from 'vitest';
import {
  DuffelAdapter, DUFFEL_DEFAULTS, isBookingSupplier, isoMinutes, priceDirectOffers, publicOffer, SellSetupSchema, SupplierRefusedError, UnknownOutcomeError,
  type AdapterContext, type SafeRequest, type SafeResponse, type SearchQuery,
} from '../src';

/** A Duffel offer in the shape of the v2 API (fields from Duffel's published types). */
export function duffelOffer(over: Record<string, unknown> = {}) {
  return {
    id: 'off_0000AbC', live_mode: false, partial: false, expires_at: new Date(Date.now() + 25 * 60_000).toISOString(),
    total_amount: '412.37', total_currency: 'GBP', base_amount: '300.00', tax_amount: '112.37',
    owner: { iata_code: 'ZZ', name: 'Duffel Airways', logo_symbol_url: null },
    passenger_identity_documents_required: true,
    conditions: { refund_before_departure: { allowed: true, penalty_amount: '50.00', penalty_currency: 'GBP' }, change_before_departure: { allowed: false, penalty_amount: null, penalty_currency: null } },
    passengers: [{ id: 'pas_adult1', type: 'adult', age: null }, { id: 'pas_child1', type: null, age: 7 }],
    slices: [
      { duration: 'PT7H5M', origin: { iata_code: 'LHR' }, destination: { iata_code: 'JED' }, segments: [
        { departing_at: '2027-03-10T09:00:00', arriving_at: '2027-03-10T13:00:00', origin: { iata_code: 'LHR' }, destination: { iata_code: 'IST' }, marketing_carrier: { iata_code: 'ZZ' }, marketing_carrier_flight_number: '0101', stops: [],
          passengers: [{ passenger_id: 'pas_adult1', cabin_class: 'economy', baggages: [{ type: 'checked', quantity: 1 }, { type: 'carry_on', quantity: 1 }] }] },
        { departing_at: '2027-03-10T14:30:00', arriving_at: '2027-03-10T19:05:00', origin: { iata_code: 'IST' }, destination: { iata_code: 'JED' }, marketing_carrier: { iata_code: 'ZZ' }, marketing_carrier_flight_number: '0202', stops: [], passengers: [] },
      ] },
      { duration: 'P1DT1H', origin: { iata_code: 'JED' }, destination: { iata_code: 'LHR' }, segments: [
        { departing_at: '2027-03-17T23:00:00', arriving_at: '2027-03-18T05:00:00', origin: { iata_code: 'JED' }, destination: { iata_code: 'LHR' }, marketing_carrier: { iata_code: 'ZZ' }, marketing_carrier_flight_number: '0303', stops: [], passengers: [] },
      ] },
    ],
    ...over,
  };
}

function fakeCtx(handler: (req: SafeRequest) => { status: number; body: unknown } | Error) {
  const calls: SafeRequest[] = [];
  const ctx: AdapterContext = {
    secrets: { access_token: 'duffel_test_secret' },
    cache: { get: async () => null, put: async () => {} },
    exchanges: [],
    async fetch(req) {
      calls.push(req);
      const r = handler(req);
      if (r instanceof Error) throw r;
      const text = JSON.stringify(r.body);
      return { status: r.status, headers: {}, text, bytes: text.length, truncated: false, ms: 5, finalUrl: req.url } as SafeResponse;
    },
  };
  return { ctx, calls };
}

const q: SearchQuery = { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: '2027-03-10', returnDate: '2027-03-17', adults: 1, children: 1, infants: 0, currency: 'GBP', locale: 'en', cabin: 'economy' };

describe('Duffel adapter', () => {
  const a = new DuffelAdapter('duffel_main', DUFFEL_DEFAULTS);

  it('is a booking supplier and parses ISO durations', () => {
    expect(isBookingSupplier(a)).toBe(true);
    expect(isoMinutes('PT7H5M')).toBe(425);
    expect(isoMinutes('P1DT1H')).toBe(1500);
    expect(isoMinutes('garbage')).toBeUndefined();
  });

  it('sends the selected child age and preserves infant age zero', async () => {
    const { ctx, calls } = fakeCtx(req => req.method === 'POST' ? { status: 201, body: { data: { id: 'orq_123' } } } : { status: 200, body: { data: [] } });
    await a.search({ ...q, childAges: [10], infants: 1, infantAges: [0] }, ctx);
    expect(JSON.parse(calls[0].body!).data.passengers).toEqual([{ type: 'adult' }, { age: 10 }, { age: 0 }]);
  });

  it('searches with an offer request, then lists the cheapest offers', async () => {
    const { ctx, calls } = fakeCtx((req) => req.method === 'POST' ? { status: 201, body: { data: { id: 'orq_123' } } } : { status: 200, body: { data: [duffelOffer()] } });
    const raw = await a.search(q, ctx);
    expect(calls[0].url).toBe('https://api.duffel.com/air/offer_requests?return_offers=false&supplier_timeout=8000');
    expect(calls[0].headers).toMatchObject({ authorization: 'Bearer duffel_test_secret', 'duffel-version': 'v2' });
    const body = JSON.parse(calls[0].body!);
    expect(body.data.slices).toEqual([{ origin: 'LHR', destination: 'JED', departure_date: '2027-03-10' }, { origin: 'JED', destination: 'LHR', departure_date: '2027-03-17' }]);
    expect(body.data.passengers).toEqual([{ type: 'adult' }, { age: 7 }]);
    expect(body.data.cabin_class).toBe('economy');
    expect(calls[1].url).toContain('/air/offers?offer_request_id=orq_123&sort=total_amount&limit=50');
    const [o] = a.normalize(raw, q).offers;
    expect(o).toMatchObject({
      provider_name: 'GraceLink Travel', price: 412.37, currency: 'GBP', airline: 'ZZ', flight_number: 'ZZ0101', origin: 'LHR', destination: 'JED',
      depart_at: '2027-03-10T09:00:00', arrive_at: '2027-03-10T19:05:00', duration: 425, stops: 1, return_stops: 0, return_duration: 1500, cabin: 'economy',
      baggage: '1 checked bag, 1 carry-on',
    });
    expect(o.direct).toMatchObject({ supplier: 'duffel', documents_required: true, refundable: true, changeable: false, passenger_types: ['adult', 'child'], test_mode: true });
    expect(o._supplier).toMatchObject({ supplier_offer_id: 'off_0000AbC', supplier_amount_minor: 41237, supplier_passenger_ids: ['pas_adult1', 'pas_child1'] });
  });

  it('says which airline flies each way, its flight number and the stops', () => {
    const o = duffelOffer({ owner: { iata_code: 'BA', name: 'British Airways' } }) as any;
    const seg = (s: number, g: number, carrier: object | null, nr: string) => Object.assign(o.slices[s].segments[g], { marketing_carrier: carrier, marketing_carrier_flight_number: nr });
    seg(0, 0, { iata_code: 'TK', name: 'Turkish Airlines' }, '1980'); seg(1, 0, { iata_code: 'BA' }, '132');
    expect(a.toOffer(o)).toMatchObject({ airline: 'TK', airline_name: 'Turkish Airlines', flight_number: 'TK1980', stop_airports: 'IST',
      return_airline: 'BA', return_airline_name: 'British Airways', return_flight_number: 'BA132', return_stop_airports: undefined });
    seg(1, 0, { iata_code: 'TK', name: 'Turkish Airlines' }, '119');
    expect(a.toOffer(o)).not.toHaveProperty('return_airline'); // the same one
    seg(0, 0, null, '7'); // not said: the airline that sells the ticket
    expect(a.toOffer(o)).toMatchObject({ airline: 'BA', airline_name: 'British Airways', flight_number: 'BA7', return_airline: 'TK' });
  });

  it('says when another airline flies than the one on the ticket', () => {
    const o = duffelOffer() as any, by = (s: number, g: number, c: object | null) => { o.slices[s].segments[g].operating_carrier = c; };
    expect(a.toOffer(o)!.operated_by ?? a.toOffer(o)!.return_operated_by).toBeUndefined(); // not said
    by(0, 0, { iata_code: 'ZZ', name: 'Duffel Airways' }); by(0, 1, { iata_code: 'VF', name: 'AJet' }); by(1, 0, { iata_code: null, name: 'Eastern Airways' });
    expect(a.toOffer(o)).toMatchObject({ airline: 'ZZ', operated_by: 'Duffel Airways, AJet', return_operated_by: 'Eastern Airways' });
    by(0, 1, { iata_code: 'ZZ' }); by(1, 0, null);
    expect(a.toOffer(o)!.operated_by ?? a.toOffer(o)!.return_operated_by).toBeUndefined();
  });

  it('skips partial offers', () => {
    expect(a.toOffer(duffelOffer({ partial: true }))).toBeNull();
  });

  it('adds markup, drops offers while selling is off, and never leaks supplier cost', () => {
    const o = a.toOffer(duffelOffer())!;
    expect(priceDirectOffers([o], SellSetupSchema.parse({}), q)).toEqual([]);
    const on = SellSetupSchema.parse({ enabled: true, defaultMarkup: { percent: 2 } });
    const [priced] = priceDirectOffers([o], on, q);
    expect(priced.price).toBe(421); // 412.37 + 2% = 420.62, rounded up to £421
    expect(priced._supplier?.markup_minor).toBe(863);
    const pub = publicOffer(priced);
    expect('_supplier' in pub).toBe(false);
    expect(JSON.stringify(pub)).not.toContain('41237');
    const sar = SellSetupSchema.parse({ enabled: true, checkout: { chargeCurrencies: ['SAR'] } });
    expect(priceDirectOffers([o], sar, q)).toEqual([]);
  });

  it('re-prices an offer and reports a gone offer as refused', async () => {
    const { ctx } = fakeCtx(() => ({ status: 200, body: { data: duffelOffer() } }));
    const s = await a.getOffer('off_0000AbC', ctx);
    expect(s).toMatchObject({ amount_minor: 41237, currency: 'GBP', passenger_types: ['adult', 'child'], first_departure: '2027-03-10', last_departure: '2027-03-17', documents_required: true, test_mode: true });
    const gone = fakeCtx(() => ({ status: 404, body: { errors: [{ title: 'Not found', message: 'Offer not found', code: 'not_found' }] } }));
    await expect(a.getOffer('off_0000AbC', gone.ctx)).rejects.toBeInstanceOf(SupplierRefusedError);
    await expect(a.getOffer('../../etc', gone.ctx)).rejects.toBeInstanceOf(SupplierRefusedError);
  });

  it('creates an instant order paid from the balance, linking infants to adults', async () => {
    const order = { id: 'ord_1', booking_reference: 'RZPVGQ', total_amount: '412.37', total_currency: 'GBP', live_mode: false, passengers: [{ id: 'pas_a' }, { id: 'pas_i' }],
      documents: [{ type: 'electronic_ticket', unique_identifier: '1252111111111', passenger_ids: ['pas_a'] }, { type: 'electronic_ticket', unique_identifier: '1252222222222', passenger_ids: ['pas_i'] }] };
    const { ctx, calls } = fakeCtx(() => ({ status: 201, body: { data: order } }));
    const adult = { type: 'adult' as const, title: 'mr' as const, given_name: 'John', family_name: 'Smith', gender: 'm' as const, born_on: '1990-01-15', supplier_passenger_id: 'pas_a', document: { type: 'passport' as const, number: 'AB12345', issuing_country: 'GB', expires_on: '2030-01-01' } };
    const infant = { type: 'infant_without_seat' as const, title: 'miss' as const, given_name: 'Amy', family_name: 'Smith', gender: 'f' as const, born_on: '2026-06-01', supplier_passenger_id: 'pas_i' };
    const r = await a.createOrder({ supplier_offer_id: 'off_0000AbC', amount_minor: 41237, currency: 'GBP', passengers: [adult, infant], contact: { email: 'j@example.com', phone: '+447350490078' }, reference: 'GLABC123' }, ctx);
    const body = JSON.parse(calls[0].body!).data;
    expect(body.type).toBe('instant');
    expect(body.payments).toEqual([{ type: 'balance', amount: '412.37', currency: 'GBP' }]);
    expect(body.passengers[0]).toMatchObject({ id: 'pas_a', infant_passenger_id: 'pas_i', identity_documents: [{ type: 'passport', unique_identifier: 'AB12345', issuing_country_code: 'GB', expires_on: '2030-01-01' }] });
    expect(body.passengers[1].infant_passenger_id).toBeUndefined();
    expect(body.metadata).toEqual({ gracelink_ref: 'GLABC123' });
    expect(r).toMatchObject({ order_id: 'ord_1', booking_reference: 'RZPVGQ', amount_minor: 41237, tickets: [{ number: '1252111111111', passenger_index: 0 }, { number: '1252222222222', passenger_index: 1 }] });
  });

  it('tells a refusal apart from an unknown outcome', async () => {
    const input = { supplier_offer_id: 'off_1', amount_minor: 100, currency: 'GBP', passengers: [], contact: { email: 'a@b.co', phone: '+447350490078' }, reference: 'GL1' };
    const refused = fakeCtx(() => ({ status: 422, body: { errors: [{ title: 'Offer no longer available', message: 'The offer is no longer available', code: 'offer_no_longer_available' }] } }));
    await expect(a.createOrder(input, refused.ctx)).rejects.toMatchObject({ code: 'offer_no_longer_available' });
    const timeout = fakeCtx(() => new Error('Timed out after 11000 ms'));
    await expect(a.createOrder(input, timeout.ctx)).rejects.toBeInstanceOf(UnknownOutcomeError);
    const down = fakeCtx(() => ({ status: 502, body: {} }));
    await expect(a.createOrder(input, down.ctx)).rejects.toBeInstanceOf(UnknownOutcomeError);
  });

  it('quotes and confirms a cancellation', async () => {
    const { ctx, calls } = fakeCtx((req) => ({ status: req.method === 'POST' && !req.url.endsWith('/confirm') ? 201 : 200, body: { data: { id: 'ore_1', order_id: 'ord_1', refund_amount: '362.37', refund_currency: 'GBP', refund_to: 'balance', expires_at: '2027-01-01T00:00:00Z' } } }));
    expect(await a.quoteCancel('ord_1', ctx)).toMatchObject({ quote_id: 'ore_1', order_id: 'ord_1', refund_minor: 36237, refund_to: 'balance' });
    await a.confirmCancel('ore_1', 'ord_1', ctx);
    expect(calls[1].url).toBe('https://api.duffel.com/air/order_cancellations/ore_1');
    expect(calls[2].url).toBe('https://api.duffel.com/air/order_cancellations/ore_1/actions/confirm');
  });

  it('refuses to confirm a cancellation quote for another order', async () => {
    const { ctx, calls } = fakeCtx(() => ({ status: 200, body: { data: { id: 'ore_2', order_id: 'ord_other', refund_amount: '10.00', refund_currency: 'GBP', refund_to: 'balance' } } }));
    await expect(a.confirmCancel('ore_2', 'ord_1', ctx)).rejects.toMatchObject({ code: 'quote_order_mismatch' });
    expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(false);
  });
});
