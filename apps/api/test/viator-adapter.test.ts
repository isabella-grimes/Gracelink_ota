/** The Viator adapter against the in-memory stand-in for Viator's API. */
import { describe, expect, it } from 'vitest';
import { isTourSupplier, tourAnswers, ViatorAdapter, VIATOR_DEFAULTS, VIATOR_LIVE, VIATOR_POLL_MS, VIATOR_SANDBOX, type AdapterContext, type SearchQuery, type SupplierOrderInput, type TourPax } from '@gracelink/core';
import { createViatorMock } from '../dev/mock-viator';

function setup(cfg: object = {}, key = 'viator-mock-key-0001') {
  const mock = createViatorMock();
  const cache = new Map<string, string>();
  const ctx = {
    secrets: { api_key: key }, now: () => Date.now(), cache: { get: async (k: string) => cache.get(k) ?? null, put: async (k: string, v: string) => { cache.set(k, v); } },
    fetch: async (r: any) => {
      const u = new URL(r.url);
      const res = await mock.handle(new Request(r.url, { method: r.method, headers: r.headers, body: r.body }), u.pathname.replace(/^\/partner/, ''));
      const text = await res.text();
      return { status: res.status, headers: {}, text, bytes: text.length, truncated: false, ms: 1, finalUrl: r.url };
    },
  } as unknown as AdapterContext;
  return { a: new ViatorAdapter('v', { ...VIATOR_DEFAULTS, ...cfg } as any), ctx, mock: mock.state, cache };
}
const soon = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
const q = (o: object = {}) => ({ category: 'tours', location: 'London', departDate: soon(20), adults: 2, children: 0, infants: 0, rooms: 1, currency: 'GBP', locale: 'en', ...o }) as unknown as SearchQuery;
const two: TourPax[] = [{ band: 'ADULT', count: 2 }];
const PAY = 'paytok_ABCDEFGHIJKLMNOP';

async function booked(s: ReturnType<typeof setup>, over: Partial<SupplierOrderInput> = {}) {
  const t = await s.a.getTour('1001P1', s.ctx);
  const h = await s.a.holdTour({ code: '1001P1', option: 'TG1', start_time: '09:00', date: soon(20), pax: two, currency: 'GBP', reference: 'GL-AB12CD', origin: 'https://gracelink.example' }, s.ctx);
  const { answers } = tourAnswers(t, 'TG1', two, soon(20), { booking: { PICKUP_POINT: { answer: 'LOC-hotel-1' } }, travellers: [0, 1].map(() => ({ FULL_NAMES_FIRST: { answer: 'Adam' }, FULL_NAMES_LAST: { answer: 'Khan' } })) });
  const input: SupplierOrderInput = {
    supplier_offer_id: '1001P1', amount_minor: h.amount_minor, currency: 'GBP', passengers: [], contact: { email: 'adam@example.com', phone: '+447350490078' }, reference: 'GL-AB12CD',
    paid: { prebook_id: h.cart_ref, transaction_id: h.booking_ref, token: PAY }, tour: { booker: { given_name: 'Adam', family_name: 'Khan' }, answers, language: { type: 'GUIDE', language: 'ar', legacy: 'ar/SERVICE_GUIDE' } }, ...over,
  };
  return { h, input, order: () => s.a.createOrder(input, s.ctx) };
}

describe('Viator: finding tours', () => {
  it('shows a starting price for one person and never the supplier\'s name', async () => {
    const s = setup();
    expect(isTourSupplier(s.a)).toBe(true);
    const { offers, warnings } = s.a.normalize(await s.a.search(q(), s.ctx), q());
    expect(warnings).toEqual([]);
    expect(offers[0]).toMatchObject({
      category: 'tours', title: 'Mock Old Town Walking Tour with Tasting', price: 42.5, currency: 'GBP', price_basis: 'from_person', rating: 9.4, reviews: 213, duration: 180, image: 'https://images.example.com/old-town-1-480.jpg',
      provider_name: 'GraceLink Travel', direct: { supplier: 'viator', paid_to_supplier: true, test_mode: true, refundable: true }, _supplier: { supplier_offer_id: '1001P1', supplier_amount_minor: 4250, hosted: true },
    });
    expect(offers[1].direct!.refundable).toBeUndefined();
    expect(offers[0].deeplink).toBeUndefined();
    const c = s.mock.calls[0];
    expect(c.headers).toMatchObject({ 'exp-api-key': 'viator-mock-key-0001', accept: 'application/json;version=2.0', 'accept-language': 'en' });
    expect(c.body).toMatchObject({ searchTerm: 'London', currency: 'GBP', productFiltering: { dateRange: { from: soon(20), to: soon(20) } }, searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: 50 } }] });
  });
  it('searches Arabic and airport places by their English name, in a currency that can be charged', async () => {
    const s = setup();
    await s.a.search(q({ location: 'لندن', currency: 'SAR' }), s.ctx);
    await s.a.search(q({ location: undefined, destination: 'DXB' }), s.ctx);
    expect(s.mock.calls.map((c) => [c.body.searchTerm, c.body.currency])).toEqual([['London', 'GBP'], ['Dubai', 'GBP']]);
    expect(s.a.supports(q({ location: '' }))).toBe(false);
  });
  it('talks to the sandbox until it is switched to live, and says so when the key has no booking access', async () => {
    expect((setup().a as any).base).toBe(VIATOR_SANDBOX);
    expect((setup({ environment: 'live' }).a as any).base).toBe(VIATOR_LIVE);
    const s = setup();
    expect(await s.a.healthCheck(s.ctx)).toMatchObject({ ok: true, message: 'OK (sandbox: test bookings)' });
    const bad = setup({}, 'wrong');
    expect((await bad.a.healthCheck(bad.ctx)).message).toMatch(/did not accept the key/);
  });
});

describe('Viator: the tour page', () => {
  it('gathers what a traveller must see before booking', async () => {
    const s = setup();
    const t = await s.a.getTour('1001P1', s.ctx);
    expect(t).toMatchObject({
      description: 'Walk the old town with a local guide.\nTaste three local dishes on the way.', included: ['Local guide', 'Snacks: three tastings'], excluded: ['Tips'], duration: { minutes: 180 }, operator: 'Mock Walks Ltd', per_group: false, needs_adult: true, confirmation: 'INSTANT', rating: 4.7, reviews: 213,
      cancellation: { text: 'For a full refund, cancel at least 24 hours before the scheduled departure time.', weather: true, travellers: true }, ticket: ['Mobile or paper ticket accepted', 'One per booking'], group: { min: 1, max: 8 },
      start: [{ text: 'Meet your guide by the fountain, holding a green umbrella.', name: 'Market Fountain, 1 Market Square, London', map: 'https://www.google.com/maps/search/?api=1&query=51.5,-0.12' }],
    });
    expect(t.images).toHaveLength(5);
    expect(t.images[0]).toContain('old-town-1');
    expect(t.steps).toEqual([{ title: 'Main Square', text: 'Stories of the main square', minutes: 45 }, { title: 'Old Bridge', text: 'Seen from outside', passing: true }]);
    expect(t.bands.map((b) => [b.band, b.from, b.to, b.max])).toEqual([['ADULT', 13, 99, 8], ['CHILD', 4, 12, 6], ['INFANT', 0, 3, 3]]);
    // pickup only in the option that says so; places without a name are not offered
    expect(t.options.map((o) => [o.code, o.pickup.offered])).toEqual([['TG1', true], ['TG2', false]]);
    expect(t.options[0].pickup.places.map((p) => p.ref)).toEqual(['LOC-hotel-1', 'LOC-hotel-2', 'CONTACT_SUPPLIER_LATER']);
    expect(t.options[0].pickup.hidden).toEqual(['LOCATION']);
    // a place from Google: no name, but it can be opened on the map
    const heli = await s.a.getTour('1003P2', s.ctx);
    expect(heli.start[0]).toEqual({ text: 'Heliport gate', map: 'https://www.google.com/maps/search/?api=1&query=Meeting%20point&query_place_id=ChIJmockplace0001' });
    expect(heli.notes).toEqual(['Collect your boarding card at the desk.']);
  });
  it('keeps the questions and place names, and refreshes the tour itself every hour', async () => {
    const s = setup();
    await s.a.getTour('1001P1', s.ctx);
    await s.a.getTour('1001P1', s.ctx);
    expect(s.mock.calls.map((c) => c.path)).toEqual(['/products/1001P1', '/products/booking-questions', '/locations/bulk']);
    s.cache.delete('viator:sandbox:tour:1001P1');
    await s.a.getTour('1001P1', s.ctx);
    expect(s.mock.calls).toHaveLength(4);
  });
  it('says when a tour is gone', async () => {
    const s = setup();
    await expect(s.a.getTour('999P9', s.ctx)).rejects.toMatchObject({ code: 'offer_gone' });
    await expect(s.a.getTour('../x', s.ctx)).rejects.toMatchObject({ code: 'tour' });
  });
  it('gives the live price of each start time, and what is paid on the day', async () => {
    const s = setup();
    const slots = await s.a.checkTour({ code: '1001P1', date: soon(20), pax: [{ band: 'ADULT', count: 2 }, { band: 'CHILD', count: 1 }], currency: 'GBP' }, s.ctx);
    expect(slots.map((x) => [x.option, x.start_time, x.available, x.amount_minor ?? x.reason])).toEqual([['TG1', '09:00', true, 10625], ['TG1', '14:30', true, 10625], ['TG2', '09:00', true, 21250], ['TG2', '14:30', false, 'SOLD_OUT']]);
    const heli = await s.a.checkTour({ code: '1003P2', date: soon(20), pax: two, currency: 'GBP' }, s.ctx);
    expect(heli).toEqual([{ option: '', available: true, start_time: '10:00', left: 9, amount_minor: 30000, extras: [{ name: 'Heliport fee', amount: 70, currency: 'AED' }] }]);
  });
});

describe('Viator: booking', () => {
  it('holds the price, then books with the card the customer gave Viator', async () => {
    const s = setup(), b = await booked(s);
    expect(b.h).toMatchObject({ amount_minor: 8500, currency: 'GBP', commission_minor: 680 });
    expect(b.h.valid_until).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(s.mock.calls.find((c) => c.path === '/bookings/cart/hold')!.body).toMatchObject({ partnerCartRef: 'GL-AB12CD', paymentDataSubmissionMode: 'VIATOR_FORM', hostingUrl: 'https://gracelink.example', items: [{ partnerBookingRef: 'GL-AB12CD', productOptionCode: 'TG1', startTime: '09:00', paxMix: [{ ageBand: 'ADULT', numberOfTravelers: 2 }] }] });
    const o = await b.order();
    expect(o).toMatchObject({ order_id: b.h.booking_ref, amount_minor: 8500, currency: 'GBP', commission_minor: 680, cancelled: false, test_mode: true, voucher: { format: 'HTML', restricted: false } });
    expect(o.pending).toBeUndefined();
    const sent = s.mock.calls.find((c) => c.path === '/bookings/cart/book')!.body;
    expect(sent).toMatchObject({ cartRef: b.h.cart_ref, paymentToken: PAY, bookerInfo: { firstName: 'Adam', lastName: 'Khan' }, communication: { email: 'adam@example.com', phone: '+447350490078' }, items: [{ bookingRef: b.h.booking_ref, languageGuide: { type: 'GUIDE', language: 'ar', legacyGuide: 'ar/SERVICE_GUIDE' } }] });
    expect(sent.items[0].bookingQuestionAnswers).toContainEqual({ question: 'PICKUP_POINT', answer: 'LOC-hotel-1', unit: 'LOCATION_REFERENCE' });
    expect(await s.a.getOrder(o.order_id, s.ctx)).toMatchObject({ amount_minor: 8500, cancelled: false });
    expect((await s.a.findOrder('GL-AB12CD', s.ctx))!.order_id).toBe(o.order_id);
  });
  it('sends nothing without the payment token of the card form', async () => {
    const s = setup(), b = await booked(s);
    b.input.paid!.token = undefined;
    await expect(b.order()).rejects.toMatchObject({ code: 'not_paid' });
    b.input.paid!.token = 'two words are no token';
    await expect(b.order()).rejects.toMatchObject({ code: 'not_paid' });
    expect(s.mock.calls.some((c) => c.path === '/bookings/cart/book')).toBe(false);
  });
  it('explains a refusal in words, without the supplier\'s name', async () => {
    for (const [f, code, text] of [['declined', 'hard_decline', /bank declined/], ['rejected', 'bookable_item_is_no_longer_available', /no longer available/], ['refused', 'refused', /the tour partner could not process/], ['busy', 'busy', /try again/]] as const) {
      const s = setup(), b = await booked(s);
      s.mock.failNext = f;
      const e: any = await b.order().catch((x) => x);
      expect(e.code).toBe(code);
      expect(e.message).toMatch(text);
      expect(e.message).not.toMatch(/viator/i);
    }
  });
  it('never sends a booking twice: without a clear answer it waits and asks', async () => {
    for (const f of ['timeout', 'lost'] as const) {
      const s = setup(), b = await booked(s);
      s.mock.failNext = f;
      const o = await b.order();
      expect(o).toMatchObject({ order_id: b.h.booking_ref, pending: true, cancelled: false });
      expect(o.next_check_at! - Date.now()).toBeGreaterThan(VIATOR_POLL_MS - 2000);
      expect(s.mock.calls.filter((c) => c.path === '/bookings/cart/book')).toHaveLength(1);
      const later = await s.a.getOrder(o.order_id, s.ctx);
      if (f === 'lost') expect(later).toMatchObject({ order_id: b.h.booking_ref, amount_minor: 8500 }); else expect(later).toMatchObject({ pending: true, missing: true });
      expect(!!(await s.a.findOrder('GL-AB12CD', s.ctx))).toBe(f === 'lost');
    }
  });
  it('waits as long as Viator asks for a tour the operator still has to accept', async () => {
    const s = setup(), b = await booked(s);
    s.mock.failNext = 'pending';
    expect((await b.order()).pending).toBe(true);
    const o = await s.a.getOrder(b.h.booking_ref, s.ctx);
    expect(o.pending).toBe(true);
    expect(o.next_check_at! - Date.now()).toBeGreaterThan(4.9 * 60_000);
    expect(o.voucher).toBeUndefined();
  });
  it('shows a ticket only when it is Viator\'s own and may be shown', async () => {
    const read = (voucherInfo: any) => (setup().a as any).toOrder({ bookingRef: 'BR-1', status: 'CONFIRMED', currency: 'GBP', voucherInfo }).voucher;
    expect(read({ url: 'https://www.viator.com/ticket?code=1', format: 'PDF', isVoucherRestrictionRequired: false })).toEqual({ url: 'https://www.viator.com/ticket?code=1', format: 'PDF', restricted: false });
    expect(read({ url: 'https://www.viator.com/ticket?code=1' }).restricted).toBe(true); // not said: treated as restricted
    for (const url of ['http://www.viator.com/t', 'https://viator.com.evil.example/t', 'https://evilviator.com/t', 'javascript:alert(1)', '']) expect(read({ url, isVoucherRestrictionRequired: false })).toBeUndefined();
  });
  it('cancels with the refund the customer was shown', async () => {
    const s = setup(), b = await booked(s), o = await b.order();
    const quote = await s.a.quoteCancel(o.order_id, s.ctx);
    expect(quote).toEqual({ quote_id: `${o.order_id}.8500`, order_id: o.order_id, refund_minor: 8500, currency: 'GBP', refund_to: 'customer' });
    await expect(s.a.confirmCancel(`${o.order_id}.9900`, o.order_id, s.ctx)).rejects.toMatchObject({ code: 'quote_changed' });
    await expect(s.a.confirmCancel('BR-999.8500', o.order_id, s.ctx)).rejects.toMatchObject({ code: 'quote' });
    expect((await s.a.confirmCancel(quote.quote_id, o.order_id, s.ctx)).refund_minor).toBe(8500);
    expect(s.mock.calls.at(-1)!.body).toEqual({ reasonCode: 'Customer_Service.I_canceled_my_entire_trip' });
    expect((await s.a.getOrder(o.order_id, s.ctx)).cancelled).toBe(true);
    await expect(s.a.quoteCancel(o.order_id, s.ctx)).rejects.toMatchObject({ code: 'already_cancelled' });
  });
});
