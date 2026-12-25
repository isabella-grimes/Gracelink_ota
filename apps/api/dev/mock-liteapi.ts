/**
 * In-memory stand-in for LiteAPI (hotels and flights), for tests and local development only.
 * Response shapes follow the published API (https://docs.nuitee.com) for the fields GraceLink reads.
 * Both LiteAPI hosts (api. and book.) are answered under the same prefix.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, code: number, message: string, description = '') => json({ error: { code, message, description } }, status);
let seq = 0;
const token = (n: number) => { let s = (++seq).toString(36).toUpperCase(); while (s.length < n) s += Math.random().toString(36).slice(2).toUpperCase(); return s.slice(0, n); };
const day = (d: string, add: number) => new Date(Date.parse(d) + add * 86400_000).toISOString().slice(0, 10);

const HOTELS = [
  { id: 'lp1001', name: 'Mock Creek Hotel', stars: 4, rating: 8.4, review_count: 1250, address: '12 Creek Road', city_name: 'Dubai', country_code: 'AE', latitude: 25.26, longitude: 55.31, net: 80, ssp: 118, board: ['RO', 'Room Only'], room: 'Deluxe Double Room', tax: 5.5, free: true },
  { id: 'lp1002', name: 'Mock Marina Suites', stars: 5, rating: 9.1, review_count: 640, address: '3 Marina Walk', city_name: 'Dubai', country_code: 'AE', latitude: 25.08, longitude: 55.14, net: 140, ssp: 0, board: ['BB', 'Breakfast Included'], room: 'Marina View Suite', tax: 0, free: false },
];
interface MockFlight { code: string; name: string; net: number; dur: number; stops: number; refundable: boolean; /** minutes after midnight */ dep: number; no: number; /** where to change planes, and for how many minutes */ via?: string; wait?: number }
const FLIGHTS: MockFlight[] = [
  { code: 'BA', name: 'British Airways', net: 310, dur: 410, stops: 0, refundable: false, dep: 555, no: 100 },
  { code: 'EK', name: 'Emirates', net: 365, dur: 415, stops: 0, refundable: true, dep: 1300, no: 110 },
];
const VIA = [['TK', 'Turkish Airlines', 'IST'], ['QR', 'Qatar Airways', 'DOH'], ['MS', 'EgyptAir', 'CAI'], ['LH', 'Lufthansa', 'FRA'], ['SV', 'Saudia', 'RUH'], ['GF', 'Gulf Air', 'BAH'], ['KU', 'Kuwait Airways', 'KWI'], ['RJ', 'Royal Jordanian', 'AMM']];
/** Flights with a change of planes. Each first flight comes with two connections, a quick one and a slow one. */
const connecting = (n: number): MockFlight[] => Array.from({ length: n }, (_, i) => {
  const [code, name, via] = VIA[(i >> 1) % VIA.length], pair = i >> 1, wait = i % 2 ? 75 : 420;
  return { code, name, via, wait, net: 205 + ((pair * 37) % 260) + (i % 2 ? 4 : 0), dur: 450 + wait, stops: 0, refundable: pair % 3 === 0, dep: 300 + ((pair * 95) % 1000), no: 200 + pair * 10 };
});
const moreHotels = (n: number): typeof HOTELS => Array.from({ length: n }, (_, i) => ({ ...HOTELS[i % 2], id: `lp2${String(i).padStart(3, '0')}`, name: `Mock Hotel ${i + 1}`, stars: 3 + (i % 3), rating: 7 + (i % 28) / 10, net: 62 + ((i * 41) % 210), ssp: 0, latitude: 25.05 + (i % 12) / 50, longitude: 55.1 + (i % 9) / 40 }));

export type LiteApiFailure = null | 'timeout' | 'refused' | 'lost' | 'pending';

export function createLiteApiMock(key = 'sand_mock') {
  const state = {
    offers: new Map<string, any>(), prebooks: new Map<string, any>(), hotelBookings: new Map<string, any>(), flightBookings: new Map<string, any>(),
    /** next booking: no answer (nothing booked), refused, booked but the answer is lost, or not confirmed yet */
    failNext: null as LiteApiFailure,
    /** added to the net price at the next re-check */
    priceBump: 0,
    /** the next flight cancellation is only accepted, not done */
    pendingCancel: false,
    /** Payment SDK payments by transaction id; the customer's browser "pays" one with POST /pay/<secret> */
    payments: new Map<string, { secretKey: string; prebookId: string; offerId: string; amount: number; paid: boolean; replaced: boolean }>(),
    /** percent of a price that is LiteAPI's payment fee, added at a flight prebook */
    flightFee: 0,
    /** milliseconds until each part of a search answer is sent; an answer in one piece comes with the last part */
    pace: [0],
    /** how many made-up connecting flights and hotels are added */
    more: 0,
    /** false: event streams are not known, the answer comes in one piece */
    streams: true,
    /** the next event stream breaks off after its first part */
    breakOff: false,
    calls: [] as { method: string; path: string; body?: any }[],
  };

  /** `usePaymentSdk: true`: a payment the customer makes to LiteAPI. A newer prebook of the same offer replaces the older one. */
  function sdkPayment(offerId: string, prebookId: string, amount: number) {
    for (const p of state.payments.values()) if (p.offerId === offerId) p.replaced = true;
    const transactionId = `tr_ct_${token(20)}`, secretKey = `pi_${token(16)}_secret_${token(16)}`;
    state.payments.set(transactionId, { secretKey, prebookId, offerId, amount, paid: false, replaced: false });
    return { transactionId, secretKey };
  }
  /** The booking's payment, or why it is refused. */
  function unpaid(payment: any, prebookId: string): Response | null {
    if (payment?.method === 'ACC_CREDIT_CARD') return null;
    if (payment?.method !== 'TRANSACTION_ID') return fail(400, 4003, 'payment method not allowed in sandbox');
    const p = state.payments.get(payment.transactionId);
    if (!p || p.replaced || p.prebookId !== prebookId) return fail(400, 40042, 'transaction does not match the prebook');
    return p.paid ? null : fail(400, 4003, 'payment not completed');
  }

  function hotelRates(body: any, h: typeof HOTELS[number]) {
    const nights = Math.max(1, Math.round((Date.parse(body.checkout) - Date.parse(body.checkin)) / 86400_000));
    const amt = (n: number) => Number((n * nights).toFixed(2));
    const rooms = body.occupancies.map((o: any, i: number) => {
      const price = amt((h.net + (o.adults - 1) * 10) * (1 + (body.margin || 0) / 100));
      return {
        rateId: token(40), occupancyNumber: i + 1, name: h.room, maxOccupancy: 3, adultCount: o.adults, childCount: o.children?.length ?? 0, boardType: h.board[0], boardName: h.board[1],
        remarks: '<p>Check-in from <b>15:00</b></p>', priceType: 'commission', commission: [{ amount: 0, currency: body.currency }],
        retailRate: {
          total: [{ amount: price, currency: body.currency }], suggestedSellingPrice: h.ssp ? [{ amount: amt(h.ssp), currency: body.currency, source: 'providerDirect' }] : [],
          taxesAndFees: h.tax ? [{ included: false, description: 'Tourism fee', amount: amt(h.tax), currency: 'AED' }, { included: true, description: 'VAT', amount: 4, currency: body.currency }] : null,
        },
        cancellationPolicies: {
          cancelPolicyInfos: h.free ? [{ cancelTime: `${day(body.checkin, -3)} 10:00:00`, amount: Number((price / 2).toFixed(2)), currency: body.currency, type: 'amount', timezone: 'GMT' }, { cancelTime: `${day(body.checkin, -1)} 10:00:00`, amount: price, currency: body.currency, type: 'amount', timezone: 'GMT' }] : [],
          hotelRemarks: null, refundableTag: h.free ? 'RFN' : 'NRFN',
        },
        paymentTypes: ['NUITEE_PAY'],
      };
    });
    const total = Number(rooms.reduce((a: number, r: any) => a + r.retailRate.total[0].amount, 0).toFixed(2));
    return {
      margin: body.margin || 0, roomTypeId: token(40), offerId: `${token(700)}==`, supplier: 'nuitee', rates: rooms, offerRetailRate: { amount: total, currency: body.currency },
      ...(h.ssp ? { suggestedSellingPrice: { amount: amt(h.ssp) * rooms.length, currency: body.currency, source: 'providerDirect' } } : {}),
    };
  }

  const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
  const split = <T>(all: T[]): T[][] => state.pace.map((_, i) => all.filter((_x, n) => n % state.pace.length === i));
  /** One message for each part, at the times in `pace`, and the closing ones straight after the last. */
  function eventStream(parts: string[], closing: string[]): Response {
    const { pace, breakOff } = state, enc = new TextEncoder(), began = Date.now();
    state.breakOff = false;
    return new Response(new ReadableStream({
      async start(c) {
        try {
          for (const [i, part] of parts.entries()) {
            await wait(began + pace[i] - Date.now());
            if (breakOff && i) return c.error(new Error('connection lost'));
            c.enqueue(enc.encode(part));
          }
          for (const part of closing) c.enqueue(enc.encode(part));
          c.close();
        } catch { /* nobody is listening any more */ }
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
  }

  function journey(body: any, f: MockFlight) {
    const seats = body.adults + (body.children || 0);
    const total = Number(((f.net * seats * body.legs.length + 20 * (body.infants || 0)) * (1 + (body.margin?.rateSearch || 0) / 100)).toFixed(2));
    const segments = body.legs.flatMap((l: any, li: number) => {
      const start = Date.parse(`${l.date}T00:00:00Z`) + f.dep * 60_000;
      const t = (min: number) => new Date(start + min * 60_000).toISOString().slice(0, 19);
      const fly = (from: string, to: string, dep: number, arr: number, no: number) => ({
        segmentKey: token(8), stopCount: f.stops, originCode: from, destinationCode: to, departureTime: t(dep), arrivalTime: t(arr), direction: l.direction,
        duration: { minutes: arr - dep }, flight: { marketingNumber: String(no) },
        carrier: { marketingCode: f.code, marketingName: f.name, ...(f.code === 'MS' && from === f.via ? { operatingCode: 'SM', operatingName: 'Air Cairo' } : { operatingCode: f.code }) },
      });
      if (!f.via) return [fly(l.origin, l.destination, 0, f.dur, f.no + li)];
      const change = 240 + f.wait!;
      return [fly(l.origin, f.via, 0, 240, f.no + li), fly(f.via, l.destination, change, f.dur, f.no + 1000 + change + li)];
    });
    const offer = {
      offerId: `${token(120)}=`, expiration: new Date(Date.now() + 25 * 60_000).toISOString(), pricing: { display: { total, currency: body.currency, base: total, fees: 0, taxes: 0 } },
      fare: { family: 'Economy', seatsRemaining: 9 },
      baggage: { hasCarryOnBag: true, hasCheckedBag: true, included: [{ bagType: 'checked', passengerType: 'ADT', pieces: 1, weightKg: 23 }, { bagType: 'cabin', passengerType: 'ADT', pieces: 1, weightKg: 8 }] },
      terms: { changeable: true, refundable: f.refundable, changeFee: { pricing: { display: { amount: 60, currency: body.currency } } }, refundFee: null },
      segmentFares: segments.map((s: any) => ({ segmentKey: s.segmentKey, cabin: 'Economy' })),
    };
    return { journeyKey: token(16), totalDuration: { minutes: f.dur * body.legs.length }, legDurations: body.legs.map((l: any) => ({ direction: l.direction, duration: { minutes: f.dur } })), segments, offers: [offer] };
  }

  const flightView = (b: any) => ({
    bookingId: b.bookingId, bookingRef: b.bookingRef, status: b.status, clientReference: b.clientReference, pricing: { totalAmount: { amount: b.price, currency: b.currency } },
    airlineLocators: b.status === 'CONFIRMED' || b.cancellation ? [{ airlineCode: 'BA', airlinePnr: b.pnr }] : [], ...(b.cancellation ? { cancellation: b.cancellation } : {}),
  });

  async function handle(method: string, fullPath: string, url: URL, req: Request): Promise<Response> {
    const path = fullPath.replace(/^\/v3\.0/, '');
    const paying = path.match(/^\/pay\/(pi_[A-Z0-9]+_secret_[A-Z0-9]+)$/); // the customer's browser, through Stripe.js
    if (method === 'POST' && paying) {
      const p = [...state.payments.values()].find((x) => x.secretKey === paying[1]);
      if (p) p.paid = true;
      return json({ status: p ? 'succeeded' : 'unknown' }, p ? 200 : 404);
    }
    if (req.headers.get('x-api-key') !== key) return fail(401, 401, 'Unauthorized', 'invalid api key');
    const body: any = method === 'POST' ? await req.json().catch(() => null) : undefined;
    state.calls.push({ method, path, body });
    const mode = () => { const f = state.failNext; state.failNext = null; return f; };

    if (method === 'GET' && path === '/data/hotels') {
      const ids = (url.searchParams.get('hotelIds') || '').split(',');
      return json({ data: [...HOTELS, ...moreHotels(state.more)].filter((h) => ids.includes(h.id)).map((h) => ({ id: h.id, name: h.name, hotelDescription: '<p>Mock</p>', country: 'ae', city: h.city_name, latitude: h.latitude, longitude: h.longitude, address: h.address, main_photo: '', thumbnail: '', stars: h.stars, rating: h.rating, reviewCount: h.review_count })) });
    }
    if (method === 'GET' && path.startsWith('/data/')) return json({ data: [{ code: 'GBP' }] });

    // hotels
    if (method === 'POST' && path === '/hotels/rates') {
      if (!body?.occupancies?.length || !body.checkin || !body.guestNationality || !(body.cityName || body.iataCode || body.aiSearch)) return fail(400, 4000, 'bad request');
      if (body.cityName === 'Reykjavik') return json({ error: { code: 2001, message: 'no availability found' } });
      const all = [...HOTELS, ...moreHotels(state.more)].slice(0, body.limit || 200);
      const data = all.map((h) => {
        const rt = hotelRates(body, h);
        state.offers.set(rt.offerId, { kind: 'hotel', rt, hotelId: h.id, name: h.name, checkin: body.checkin, checkout: body.checkout, currency: body.currency });
        return { hotelId: h.id, roomTypes: [rt] };
      });
      const hotels = all.map(({ net: _n, ssp: _s, board: _b, room: _r, tax: _t, free: _f, ...h }) => ({ ...h, main_photo: '' })), sandbox = !key.startsWith('prod_');
      if (body.stream && state.streams) return eventStream(split(data).map((rates) => `data: ${JSON.stringify({ rates, sandbox })}\n\n`), [`data: ${JSON.stringify({ hotels })}\n\n`, 'data: [DONE]\n\n']);
      await wait(state.pace.at(-1)!);
      return json({ data, hotels, sandbox });
    }
    if (method === 'POST' && path === '/rates/prebook') {
      const o = state.offers.get(body?.offerId);
      if (!o || o.kind !== 'hotel') return fail(400, 4002, 'invalid offerId');
      if (state.priceBump) { o.rt.offerRetailRate.amount = Number((o.rt.offerRetailRate.amount + state.priceBump).toFixed(2)); state.priceBump = 0; }
      const p = { ...o, prebookId: token(9), price: o.rt.offerRetailRate.amount };
      state.prebooks.set(p.prebookId, p);
      return json({ data: { prebookId: p.prebookId, offerId: body.offerId, hotelId: o.hotelId, checkin: o.checkin, checkout: o.checkout, currency: o.currency, termsAndConditions: '', roomTypes: [{ rates: o.rt.rates }], suggestedSellingPrice: o.rt.suggestedSellingPrice, commission: Number((p.price - p.price / (1 + o.rt.margin / 100)).toFixed(2)), price: p.price, ...(body.usePaymentSdk ? sdkPayment(body.offerId, p.prebookId, p.price) : {}), priceDifferencePercent: 0, cancellationChanged: false, boardChanged: false, paymentTypes: ['ACC_CREDIT_CARD'] } });
    }
    if (method === 'POST' && path === '/rates/book') {
      const f = mode();
      if (f === 'timeout') return new Response('gateway timeout', { status: 504 });
      if (f === 'refused') return fail(400, 2013, 'hotel rejected the booking');
      const p = state.prebooks.get(body?.prebookId);
      if (!p) return fail(400, 4001, 'invalid prebookId');
      if ([...state.hotelBookings.values()].some((b) => b.clientReference === body.clientReference)) return fail(400, 4005, 'duplicate client reference');
      const no = unpaid(body.payment, body.prebookId);
      if (no) return no;
      if (!body.holder?.email || body.guests?.length !== p.rt.rates.length || body.guests.some((g: any, i: number) => g.occupancyNumber !== i + 1 || !g.firstName)) return fail(400, 4000, 'one guest per room is required');
      const b = {
        bookingId: token(9), clientReference: body.clientReference, supplierBookingId: token(8), status: 'CONFIRMED', hotelConfirmationCode: `HC${token(6)}`, checkin: p.checkin, checkout: p.checkout,
        hotel: { hotelId: p.hotelId, name: p.name }, bookedRooms: p.rt.rates.map((r: any) => ({ cancellationPolicies: r.cancellationPolicies, amount: r.retailRate.total[0].amount })),
        cancellationPolicies: p.rt.rates[0].cancellationPolicies, price: p.price, commission: 0, currency: p.currency, prebookId: p.prebookId,
      };
      state.hotelBookings.set(b.bookingId, b);
      return f === 'lost' ? new Response('gateway timeout', { status: 504 }) : json({ data: b, sandbox: !key.startsWith('prod_') });
    }
    if (method === 'GET' && path === '/bookings') return json({ data: [...state.hotelBookings.values()].filter((b) => b.clientReference === url.searchParams.get('clientReference')) });
    let m = path.match(/^\/bookings\/([A-Za-z0-9]+)$/);
    if (m) {
      const b = state.hotelBookings.get(m[1]);
      if (!b) return fail(404, 4004, 'booking not found');
      if (method === 'GET') return json({ data: b });
      if (method === 'PUT') {
        if (/^CANCEL/.test(b.status)) return fail(409, 40901, 'already cancelled');
        const refundable = b.cancellationPolicies.refundableTag === 'RFN';
        b.status = refundable ? 'CANCELLED' : 'CANCELLED_WITH_CHARGES';
        return json({ data: { bookingId: b.bookingId, status: b.status, cancellation_fee: refundable ? 0 : b.price, refund_amount: refundable ? b.price : 0, currency: b.currency } });
      }
    }

    // flights
    if (method === 'POST' && path === '/flights/rates') {
      if (!body?.legs?.length || !body.adults || !body.currency) return fail(400, 42000, 'bad request');
      const journeys = [...FLIGHTS, ...connecting(state.more)].slice(0, 400).map((f) => {
        const j = journey(body, f);
        state.offers.set(j.offers[0].offerId, { kind: 'flight', j, pax: { adults: body.adults, children: body.children || 0, infants: body.infants || 0 } });
        return j;
      });
      const sorted = (js: typeof journeys) => js.sort((a, b) => a.offers[0].pricing.display.total - b.offers[0].pricing.display.total);
      if (req.headers.get('accept') === 'text/event-stream' && state.streams) return eventStream(split(journeys).map((js) => `event: rates-chunk\ndata: ${JSON.stringify({ data: [{ journeys: sorted(js) }] })}\n\n`), ['event: rates-complete\ndata: {}\n\n']);
      await wait(state.pace.at(-1)!);
      return json({ data: [{ journeys: sorted(journeys) }] });
    }
    if (method === 'POST' && path === '/flights/verify') {
      const o = state.offers.get(body?.offerId);
      if (!o || o.kind !== 'flight') return fail(404, 42004, 'offer not found');
      const of = o.j.offers[0];
      if (state.priceBump) { of.pricing.display.total = Number((of.pricing.display.total + state.priceBump).toFixed(2)); state.priceBump = 0; }
      return json({ data: [{ journey: { ...o.j, offers: undefined, ...of, offerId: undefined, passengers: o.pax, bookingRequirements: { document: 'required', documentTypes: ['passport'], nationality: 'required' } } }] });
    }
    if (method === 'POST' && path === '/flights/prebooks') {
      const o = state.offers.get(body?.offerId);
      if (!o || o.kind !== 'flight') return fail(404, 42004, 'offer not found');
      const n = o.pax.adults + o.pax.children + o.pax.infants;
      if (body.passengers?.length !== n || body.passengers.some((p: any) => !p.nationality || !p.birthday || !p.documentNumber) || !body.contact?.phoneCountryCode) return fail(400, 45001, 'passenger data incomplete');
      const d = o.j.offers[0].pricing.display;
      const p = { prebookId: `${token(8)}-${token(4)}-${token(12)}`.toLowerCase(), price: Number((d.total * (1 + (body.usePaymentSdk ? state.flightFee : 0) / 100)).toFixed(2)), currency: d.currency };
      state.prebooks.set(p.prebookId, p);
      return json({ data: [{ prebookId: p.prebookId, booking: { pricing: { totalAmount: { amount: p.price, currency: p.currency } } }, price: p.price, currency: p.currency, ...(body.usePaymentSdk ? sdkPayment(body.offerId, p.prebookId, p.price) : {}), paymentTypes: ['TRANSACTION_ID', 'CREDIT', 'ACC_CREDIT_CARD'] }] });
    }
    if (method === 'POST' && path === '/flights/bookings') {
      const f = mode();
      if (f === 'timeout' || f === 'lost') return fail(502, 55004, 'provider did not answer');
      if (f === 'refused') return fail(400, 45013, 'fare no longer available');
      const p = state.prebooks.get(body?.prebookId);
      if (!p) return fail(404, 45029, 'prebook not found');
      const no = unpaid(body.payment, body.prebookId);
      if (no) return no;
      const b = { ...p, bookingId: `${token(8)}-${token(4)}-${token(12)}`.toLowerCase(), bookingRef: `FH-${token(6)}`, pnr: token(6), clientReference: body.clientReference, status: f === 'pending' ? 'PENDING_CONFIRMATION' : 'CONFIRMED' };
      state.flightBookings.set(b.bookingId, b);
      return json({ data: [{ booking: flightView(b) }] }, 201);
    }
    m = path.match(/^\/flights\/bookings\/([a-z0-9-]+)(\/cancellations)?$/);
    if (m) {
      const b = state.flightBookings.get(m[1]);
      if (!b) return fail(404, 45029, 'booking not found');
      if (!m[2] && method === 'GET') return json({ data: [{ booking: flightView(b) }] });
      const refund = Number((b.price - 50).toFixed(2));
      if (m[2] && method === 'GET') return json({ data: [{ confidence: 'confirmed', isRefundable: true, refund: { display: { amount: refund, currency: b.currency } }, penalty: { display: { amount: 50, currency: b.currency } }, destination: 'original_payment', expiresAt: new Date(Date.now() + 600_000).toISOString() }] });
      if (m[2] && method === 'POST') {
        b.cancellation = { cancellation_fee: 50, refund_amount: refund, currency: b.currency };
        if (state.pendingCancel) { state.pendingCancel = false; const v = json({ data: { bookingId: b.bookingId, status: 'CONFIRMED', cancellation_fee: 50, refund_amount: 0, currency: b.currency } }, 202); return v; }
        b.status = 'CANCELLED';
        return json({ data: { bookingId: b.bookingId, status: 'CANCELLED', ...b.cancellation, destination: 'original_payment' } });
      }
    }
    return fail(404, 404, `No mock for ${method} ${path}`);
  }
  return { handle, state };
}
