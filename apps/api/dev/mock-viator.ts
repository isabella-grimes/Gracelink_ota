/**
 * In-memory stand-in for Viator's Partner API v2, for tests and local development only.
 * Response shapes follow the published specification (https://docs.viator.com/partner-api/technical/)
 * for the fields GraceLink reads. Nothing here is a real tour.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, code: string, message: string) => json({ code, message, timestamp: new Date().toISOString(), trackingId: 'MOCK:1' }, status);
let seq = 0;
const token = (n: number) => { let s = (++seq).toString(36).toUpperCase(); while (s.length < n) s += Math.random().toString(36).slice(2).toUpperCase(); return s.slice(0, n); };

const Q = (id: string, type: string, group: string, required: string, label: string, extra: object = {}) => ({ legacyBookingQuestionId: 1, id, type, group, label, required, maxLength: 255, ...extra });
export const VIATOR_QUESTIONS = [
  Q('DATE_OF_BIRTH', 'DATE', 'PER_TRAVELER', 'MANDATORY', 'Date of birth'), Q('HEIGHT', 'NUMBER_AND_UNIT', 'PER_TRAVELER', 'MANDATORY', 'Traveler height in feet or centimetres (required for safety reasons)', { units: ['cm', 'ft'] }),
  Q('WEIGHT', 'NUMBER_AND_UNIT', 'PER_TRAVELER', 'MANDATORY', 'Traveler weight in pounds or kilograms (required for safety reasons)', { units: ['kg', 'lbs'] }),
  Q('PASSPORT_EXPIRY', 'DATE', 'PER_TRAVELER', 'MANDATORY', 'Passport expiration date'), Q('PASSPORT_NATIONALITY', 'STRING', 'PER_TRAVELER', 'MANDATORY', 'Passport nationality'), Q('PASSPORT_PASSPORT_NO', 'STRING', 'PER_TRAVELER', 'MANDATORY', 'Passport number'),
  Q('FULL_NAMES_FIRST', 'STRING', 'PER_TRAVELER', 'MANDATORY', 'First name', { maxLength: 50 }), Q('FULL_NAMES_LAST', 'STRING', 'PER_TRAVELER', 'MANDATORY', 'Last name', { maxLength: 50 }),
  Q('AGEBAND', 'STRING', 'PER_TRAVELER', 'MANDATORY', 'Age band', { allowedAnswers: ['ADULT', 'SENIOR', 'YOUTH', 'CHILD', 'INFANT', 'TRAVELER'] }),
  Q('SPECIAL_REQUIREMENTS', 'STRING', 'PER_BOOKING', 'OPTIONAL', 'Special requirements', { maxLength: 1000, hint: 'e.g. dietary requirements' }),
  Q('PICKUP_POINT', 'LOCATION_REF_OR_FREE_TEXT', 'PER_BOOKING', 'CONDITIONAL', 'Pickup location', { units: ['LOCATION_REFERENCE', 'FREETEXT'], maxLength: 1000 }),
  Q('TRANSFER_ARRIVAL_MODE', 'STRING', 'PER_BOOKING', 'MANDATORY', 'Arrival mode', { allowedAnswers: ['AIR', 'RAIL', 'SEA', 'OTHER'] }), Q('TRANSFER_DEPARTURE_MODE', 'STRING', 'PER_BOOKING', 'MANDATORY', 'Departure mode', { allowedAnswers: ['AIR', 'RAIL', 'SEA'] }),
  Q('TRANSFER_AIR_ARRIVAL_AIRLINE', 'STRING', 'PER_BOOKING', 'CONDITIONAL', 'Arrival airline'), Q('TRANSFER_AIR_ARRIVAL_FLIGHT_NO', 'STRING', 'PER_BOOKING', 'CONDITIONAL', 'Arrival flight number'),
  Q('TRANSFER_ARRIVAL_TIME', 'TIME', 'PER_BOOKING', 'CONDITIONAL', 'Arrival time'), Q('TRANSFER_ARRIVAL_DROP_OFF', 'LOCATION_REF_OR_FREE_TEXT', 'PER_BOOKING', 'CONDITIONAL', 'Drop-off location', { units: ['LOCATION_REFERENCE', 'FREETEXT'] }),
  Q('TRANSFER_RAIL_ARRIVAL_LINE', 'TIME', 'PER_BOOKING', 'CONDITIONAL', 'Arrival rail line'), Q('TRANSFER_RAIL_ARRIVAL_STATION', 'STRING', 'PER_BOOKING', 'CONDITIONAL', 'Arrival rail station'),
  Q('TRANSFER_PORT_ARRIVAL_TIME', 'STRING', 'PER_BOOKING', 'CONDITIONAL', 'Cruise ship arrival time'), Q('TRANSFER_PORT_CRUISE_SHIP', 'STRING', 'PER_BOOKING', 'CONDITIONAL', 'Cruise ship name'),
];

const picture = (name: string, w: number, h: number) => ({ width: w, height: h, url: `https://images.example.com/${name}-${w}.jpg` });
const image = (name: string, isCover = false) => ({ imageSource: 'SUPPLIER_PROVIDED', caption: name, isCover, variants: [picture(name, 100, 100), picture(name, 480, 320), picture(name, 720, 480)] });
const free = { type: 'STANDARD', description: 'For a full refund, cancel at least 24 hours before the scheduled departure time.', cancelIfBadWeather: true, cancelIfInsufficientTravelers: true, refundEligibility: [{ dayRangeMin: 1, percentageRefundable: 100 }, { dayRangeMin: 0, dayRangeMax: 1, percentageRefundable: 0 }] };
const band = (ageBand: string, startAge: number, endAge: number, minTravelersPerBooking: number, maxTravelersPerBooking: number) => ({ ageBand, startAge, endAge, minTravelersPerBooking, maxTravelersPerBooking });
const guide = (language: string) => ({ type: 'GUIDE', language, legacyGuide: `${language}/SERVICE_GUIDE` });
const point = (ref: string, description?: string) => ({ location: { ref }, ...(description ? { description } : {}) });

const PRODUCTS: Record<string, any> = {
  '1001P1': {
    status: 'ACTIVE', productCode: '1001P1', language: 'en', title: 'Mock Old Town Walking Tour with Tasting', ticketInfo: { ticketTypes: ['MOBILE_ONLY'], ticketTypeDescription: 'Mobile or paper ticket accepted', ticketsPerBooking: 'ONE_PER_BOOKING', ticketsPerBookingDescription: 'One per booking' },
    pricingInfo: { type: 'PER_PERSON', ageBands: [band('INFANT', 0, 3, 0, 3), band('CHILD', 4, 12, 0, 6), band('ADULT', 13, 99, 0, 8)] },
    images: [image('old-town-2'), image('old-town-1', true), image('old-town-3'), image('old-town-4'), image('old-town-5')],
    logistics: {
      redemption: { redemptionType: 'NONE', specialInstructions: '' }, start: [point('LOC-start', 'Meet your guide by the fountain, holding a green umbrella.')], end: [point('LOC-end')],
      travelerPickup: {
        pickupOptionType: 'PICKUP_AND_MEET_AT_START_POINT', allowCustomTravelerPickup: true, minutesBeforeDepartureTimeForPickup: 30, additionalInfo: 'Pickup is offered from hotels in the centre.',
        locations: [{ location: { ref: 'LOC-hotel-1' }, pickupType: 'HOTEL' }, { location: { ref: 'LOC-hotel-2' }, pickupType: 'HOTEL' }, { location: { ref: 'LOC-google' }, pickupType: 'LOCATION' }, { location: { ref: 'CONTACT_SUPPLIER_LATER' }, pickupType: 'OTHER' }],
      },
    },
    timeZone: 'Europe/London', description: 'Walk the old town with a local guide.\n\nTaste three local dishes on the way.',
    inclusions: [{ otherDescription: 'Local guide' }, { category: 'FOOD', categoryDescription: 'Food & Drink', type: 'SNACKS', typeDescription: 'Snacks', description: 'three tastings' }], exclusions: [{ otherDescription: 'Tips' }],
    additionalInfo: [{ type: 'STROLLER_ACCESSIBLE', description: 'Infants and small children can ride in a pram or stroller' }, { type: 'OTHER', description: 'Wear comfortable shoes' }],
    cancellationPolicy: free, bookingConfirmationSettings: { bookingCutoffType: 'START_TIME', bookingCutoffInMinutes: 60, confirmationType: 'INSTANT' }, bookingRequirements: { minTravelersPerBooking: 1, maxTravelersPerBooking: 8, requiresAdultForBooking: true },
    languageGuides: [guide('en'), guide('ar')], bookingQuestions: ['SPECIAL_REQUIREMENTS', 'PICKUP_POINT', 'FULL_NAMES_FIRST', 'FULL_NAMES_LAST', 'AGEBAND'],
    itinerary: { itineraryType: 'STANDARD', skipTheLine: false, privateTour: false, duration: { fixedDurationInMinutes: 180 }, itineraryItems: [{ pointOfInterestLocation: { location: { ref: 'LOC-square' } }, duration: { fixedDurationInMinutes: 45 }, passByWithoutStopping: false, description: 'Stories of the main square' }, { pointOfInterestLocation: { location: { ref: 'LOC-end' } }, passByWithoutStopping: true, description: 'Seen from outside' }] },
    productOptions: [
      { productOptionCode: 'TG1', title: 'Small group', description: 'Up to 12 people. Pickup included', languageGuides: [guide('en'), guide('ar')] },
      { productOptionCode: 'TG2', title: 'Private tour, meet at the fountain', description: 'Only your group', languageGuides: [guide('en')], logistics: { start: [point('LOC-start')], end: [], travelerPickup: { pickupOptionType: 'MEET_EVERYONE_AT_START_POINT', allowCustomTravelerPickup: false, locations: [] } } },
    ],
    supplier: { name: 'Mock Walks Ltd', reference: 'S1' }, reviews: { totalReviews: 213, combinedAverageRating: 4.7, reviewCountTotals: [], sources: [] },
    _price: 42.5, _child: 0.5, _times: ['09:00', '14:30'],
  },
  '1002P7': {
    status: 'ACTIVE', productCode: '1002P7', language: 'en', title: 'Mock Private Airport and Cruise Port Transfer', ticketInfo: { ticketTypes: ['MOBILE_ONLY'], ticketTypeDescription: 'Mobile or paper ticket accepted', ticketsPerBooking: 'ONE_PER_BOOKING', ticketsPerBookingDescription: 'One per booking' },
    pricingInfo: { type: 'UNIT', unitType: 'VEHICLE', ageBands: [band('TRAVELER', 0, 99, 1, 6)] }, images: [image('transfer', true)],
    logistics: { redemption: { redemptionType: 'NONE', specialInstructions: '' }, start: [], end: [], travelerPickup: { pickupOptionType: 'PICKUP_EVERYONE', allowCustomTravelerPickup: false, locations: [{ location: { ref: 'LOC-airport' }, pickupType: 'AIRPORT' }, { location: { ref: 'LOC-port' }, pickupType: 'PORT' }] } },
    timeZone: 'Europe/London', description: 'A driver meets you with a name sign.', inclusions: [{ otherDescription: 'Private vehicle' }], exclusions: [], additionalInfo: [], cancellationPolicy: { type: 'ALL_SALES_FINAL', description: 'All sales are final and incur 100% cancellation penalties.', cancelIfBadWeather: false, cancelIfInsufficientTravelers: false },
    bookingConfirmationSettings: { bookingCutoffType: 'START_TIME', bookingCutoffInMinutes: 1440, confirmationType: 'MANUAL' }, bookingRequirements: { minTravelersPerBooking: 1, maxTravelersPerBooking: 6, requiresAdultForBooking: false },
    bookingQuestions: ['SPECIAL_REQUIREMENTS', 'PICKUP_POINT', 'TRANSFER_ARRIVAL_MODE', 'TRANSFER_AIR_ARRIVAL_AIRLINE', 'TRANSFER_AIR_ARRIVAL_FLIGHT_NO', 'TRANSFER_ARRIVAL_TIME', 'TRANSFER_ARRIVAL_DROP_OFF', 'TRANSFER_PORT_ARRIVAL_TIME', 'TRANSFER_PORT_CRUISE_SHIP', 'AGEBAND'],
    itinerary: { itineraryType: 'UNSTRUCTURED', skipTheLine: false, privateTour: true, duration: { variableDurationFromMinutes: 45, variableDurationToMinutes: 90 }, unstructuredItinerary: 'Door to door.' },
    supplier: { name: 'Mock Drivers', reference: 'S2' }, reviews: { totalReviews: 0, combinedAverageRating: 0 },
    _price: 88, _unit: true, _times: [undefined],
  },
  '1003P2': {
    status: 'ACTIVE', productCode: '1003P2', language: 'en', title: 'Mock Helicopter Flight over the Bay', ticketInfo: { ticketTypes: ['PAPER_ONLY'], ticketTypeDescription: 'Paper ticket required', ticketsPerBooking: 'ONE_PER_TRAVELER', ticketsPerBookingDescription: 'One per traveler' },
    pricingInfo: { type: 'PER_PERSON', ageBands: [band('ADULT', 18, 64, 0, 4), band('SENIOR', 65, 90, 0, 4)] }, images: [image('helicopter', true)],
    logistics: { redemption: { redemptionType: 'DIFFERENT_LOCATION', locations: [{ ref: 'LOC-desk' }], specialInstructions: 'Collect your boarding card at the desk.' }, start: [point('LOC-google', 'Heliport gate')], end: [], travelerPickup: { pickupOptionType: 'MEET_EVERYONE_AT_START_POINT', allowCustomTravelerPickup: false } },
    timeZone: 'Asia/Dubai', description: 'Twelve minutes in the air.', inclusions: [], exclusions: [], additionalInfo: [], cancellationPolicy: { ...free, type: 'CUSTOM', description: 'If you cancel at least 48 hours before the start time, you get a full refund.' },
    bookingConfirmationSettings: { confirmationType: 'INSTANT_THEN_MANUAL' }, bookingRequirements: { minTravelersPerBooking: 1, maxTravelersPerBooking: 4, requiresAdultForBooking: false },
    bookingQuestions: ['WEIGHT', 'DATE_OF_BIRTH', 'PASSPORT_EXPIRY', 'PASSPORT_NATIONALITY', 'PASSPORT_PASSPORT_NO', 'AGEBAND', 'FULL_NAMES_FIRST', 'FULL_NAMES_LAST', 'PICKUP_POINT', 'TRANSFER_ARRIVAL_MODE'],
    itinerary: { itineraryType: 'ACTIVITY', duration: { fixedDurationInMinutes: 12 }, activityInfo: { location: { ref: 'LOC-desk' }, description: 'One flight over the bay.' } },
    supplier: { name: 'Mock Heli', reference: 'S3' }, reviews: { totalReviews: 18, combinedAverageRating: 4.2 },
    _price: 150, _times: ['10:00'], _extra: true,
  },
};
const PLACES: Record<string, any> = {
  'LOC-start': { provider: 'TRIPADVISOR', name: 'Market Fountain', address: { street: '1 Market Square', administrativeArea: 'London', country: 'United Kingdom', countryCode: 'GB' }, center: { latitude: 51.5, longitude: -0.12 } },
  'LOC-end': { provider: 'TRIPADVISOR', name: 'Old Bridge', address: {}, center: { latitude: 51.51, longitude: -0.11 } }, 'LOC-square': { provider: 'TRIPADVISOR', name: 'Main Square', address: {}, center: { latitude: 51.49, longitude: -0.1 } },
  'LOC-hotel-1': { provider: 'TRIPADVISOR', name: 'Mock Grand Hotel', address: { street: '5 High Street' }, center: { latitude: 51.5, longitude: -0.1 } }, 'LOC-hotel-2': { provider: 'TRIPADVISOR', name: 'Mock City Inn', address: { street: '9 Station Road' }, center: { latitude: 51.5, longitude: -0.1 } },
  'LOC-google': { provider: 'GOOGLE', providerReference: 'ChIJmockplace0001' }, 'LOC-airport': { provider: 'TRIPADVISOR', name: 'Mock International Airport', address: {} }, 'LOC-port': { provider: 'TRIPADVISOR', name: 'Mock Cruise Terminal', address: {} }, 'LOC-desk': { provider: 'TRIPADVISOR', name: 'Heliport Desk', address: {} },
};

export type ViatorFailure = null | 'timeout' | 'lost' | 'rejected' | 'declined' | 'refused' | 'pending' | 'busy';

export function createViatorMock(key = 'viator-mock-key-0001') {
  const state = {
    carts: new Map<string, any>(),
    /** by booking reference, from the moment it is held */
    bookings: new Map<string, any>(),
    /** next booking: no answer (nothing booked), booked but the answer is lost, refused by the operator, card declined, bad request, not confirmed yet, or too many requests */
    failNext: null as ViatorFailure,
    /** added to the price for one person at the next price check */
    priceBump: 0,
    soldOut: false,
    /** how long a price is held */
    holdMs: 15 * 60_000,
    /** the next answers to "status" say the service is down */
    statusDown: false,
    calls: [] as { method: string; path: string; body?: any; headers: Record<string, string> }[],
  };
  const paid = (retail: number) => ({ price: { recommendedRetailPrice: Number(retail.toFixed(2)), partnerNetPrice: Number((retail * 0.92).toFixed(2)), bookingFee: 0, commission: Number((retail * 0.08).toFixed(2)), partnerTotalPrice: Number((retail * 0.92).toFixed(2)) } });
  const priceOf = (p: any, pax: any[], option?: string) => {
    const one = (p._price + state.priceBump) * (option === 'TG2' ? 2 : 1);
    return p._unit ? one : pax.reduce((a, x) => a + x.numberOfTravelers * (x.ageBand === 'INFANT' ? 0 : x.ageBand === 'CHILD' ? one * (p._child ?? 1) : one), 0);
  };
  const extra = (p: any, pax: any[], total: number) => {
    const n = pax.reduce((a, x) => a + x.numberOfTravelers, 0);
    return p._extra ? { extraChargesSummary: { price: { recommendedRetailPrice: total + 7 * n }, mandatory: { totalExtraCharges: 7 * n, items: [{ name: 'Heliport fee', numberOfUnits: n, amountPerUnit: 7, totalAmount: 7 * n, inDestination: { amountPerUnit: 35, totalAmount: 35 * n, currency: 'AED' } }] } } } : {};
  };
  const mismatch = (p: any, pax: any[]) => {
    const total = pax.reduce((a: number, x: any) => a + x.numberOfTravelers, 0);
    return !pax.length || total > p.bookingRequirements.maxTravelersPerBooking || pax.some((x: any) => !p.pricingInfo.ageBands.some((b: any) => b.ageBand === x.ageBand && x.numberOfTravelers <= b.maxTravelersPerBooking));
  };
  const voucher = (ref: string) => ({ url: `https://shop.live.rc.viator.com/ticket?code=mock:${ref}`, format: 'HTML', type: 'STANDARD', isVoucherRestrictionRequired: false });
  const state_ = (b: any) => ({ status: b.status, bookingRef: b.bookingRef, partnerBookingRef: b.partnerBookingRef, currency: b.currency, totalPrice: paid(b.total), cancellationPolicy: free, ...(b.status === 'CONFIRMED' ? { voucherInfo: voucher(b.bookingRef) } : {}), ...(b.status === 'PENDING' ? { nextPollAt: new Date(Date.now() + 5 * 60_000).toISOString() } : {}) });

  async function handle(req: Request, path: string): Promise<Response> {
    const headers = Object.fromEntries(req.headers);
    const body: any = req.method === 'POST' ? await req.json().catch(() => null) : undefined;
    state.calls.push({ method: req.method, path, body, headers });
    if (req.headers.get('exp-api-key') !== key) return fail(401, 'UNAUTHORIZED', 'Invalid API Key');
    if (!/version=2\.0/.test(req.headers.get('accept') || '')) return fail(400, 'INVALID_HEADER_VALUE', 'Missing API version in Accept header');
    if (!req.headers.get('accept-language')) return fail(400, 'BAD_REQUEST', 'Accept-Language header is missing');
    if (/\p{Extended_Pictographic}/u.test(JSON.stringify(body ?? '').replace(/[0-9#*©®™]/g, ''))) return fail(400, 'BAD_REQUEST', 'Emojis are not allowed');

    if (path === '/search/freetext') {
      const n = body.searchTypes?.[0]?.pagination?.count ?? 50;
      const found = /nowhere/i.test(body.searchTerm) ? [] : Object.values(PRODUCTS).slice(0, n);
      return json({ products: { totalCount: found.length, results: found.map((p) => ({ productCode: p.productCode, title: p.title, description: p.description, images: p.images, reviews: p.reviews, duration: p.itinerary.duration, confirmationType: p.bookingConfirmationSettings.confirmationType, itineraryType: p.itinerary.itineraryType, pricing: { summary: { fromPrice: p._price }, currency: body.currency }, productUrl: `https://www.viator.com/tours/mock/${p.productCode}?mcid=1&pid=2&medium=api&api_version=2.0`, flags: p.cancellationPolicy.type === 'ALL_SALES_FINAL' ? [] : ['FREE_CANCELLATION'] })) } });
    }
    if (path === '/products/booking-questions') return json({ bookingQuestions: VIATOR_QUESTIONS });
    if (path === '/locations/bulk') return json({ locations: body.locations.filter((r: string) => PLACES[r]).map((reference: string) => ({ reference, ...PLACES[reference] })) });
    let m = /^\/products\/([^/]+)$/.exec(path);
    if (m) { const p = PRODUCTS[decodeURIComponent(m[1])]; return p ? json(Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('_')))) : fail(404, 'NOT_FOUND', 'Product not found'); }

    if (path === '/availability/check') {
      const p = PRODUCTS[body.productCode];
      if (!p) return fail(404, 'NOT_FOUND', 'Product not found');
      const past = Date.parse(body.travelDate) < Date.now() - 86400_000;
      const why = past ? 'PAST_BOOKING_CUTOFF' : mismatch(p, body.paxMix) ? 'TRAVELER_MISMATCH' : null;
      const items = (p.productOptions ?? [{}]).flatMap((o: any) => p._times.map((startTime: string | undefined, i: number) => {
        const total = priceOf(p, body.paxMix, o.productOptionCode), sold = state.soldOut || (i === 1 && o.productOptionCode === 'TG2');
        const base = { ...(o.productOptionCode ? { productOptionCode: o.productOptionCode } : {}), ...(startTime ? { startTime } : {}) };
        return why || sold ? { ...base, available: false, unavailableReason: why ?? 'SOLD_OUT' } : { ...base, available: true, capacity: { remainingCapacity: 9 }, lineItems: [], totalPrice: paid(total), ...extra(p, body.paxMix, total) };
      }));
      return json({ currency: body.currency, productCode: body.productCode, travelDate: body.travelDate, bookableItems: items });
    }

    if (path === '/bookings/cart/hold') {
      const it = body.items[0], p = PRODUCTS[it.productCode];
      if (!p || body.paymentDataSubmissionMode !== 'VIATOR_FORM' || !/^https?:\/\/[^/]+$/.test(body.hostingUrl || '')) return fail(400, 'BAD_REQUEST', 'Invalid cart');
      if (state.soldOut || mismatch(p, it.paxMix) || (p.productOptions && !p.productOptions.some((o: any) => o.productOptionCode === it.productOptionCode)))
        return json({ cartRef: `CR-${token(12)}`, partnerCartRef: body.partnerCartRef, currency: body.currency, items: [{ partnerBookingRef: it.partnerBookingRef, status: 'REJECTED', rejectionReasonCode: 'BOOKABLE_ITEM_IS_NO_LONGER_AVAILABLE' }] });
      const cartRef = `CR-${token(24).toLowerCase()}`, bookingRef = `BR-${100000000 + ++seq}`, total = priceOf(p, it.paxMix, it.productOptionCode), paymentSessionToken = `eyJ${token(40)}.${token(60)}.${token(30)}`;
      const b = { bookingRef, partnerBookingRef: it.partnerBookingRef, product: p, item: it, total, currency: body.currency, status: 'ON_HOLD', session: paymentSessionToken, until: Date.now() + state.holdMs };
      state.bookings.set(bookingRef, b);
      state.carts.set(cartRef, b);
      return json({
        cartRef, partnerCartRef: body.partnerCartRef, currency: body.currency, paymentSessionToken, totalHeldPrice: paid(total),
        items: [{ partnerBookingRef: it.partnerBookingRef, bookingRef, status: 'BOOKABLE', lineItems: [], itemTotalPrice: paid(total), bookingHoldInfo: { availability: { status: 'HOLD_NOT_PROVIDED' }, pricing: { status: 'HOLDING', validUntil: new Date(b.until).toISOString() } }, ...extra(p, it.paxMix, total) }],
      });
    }

    if (path === '/bookings/cart/book') {
      const b = state.carts.get(body.cartRef), it = body.items?.[0], f = state.failNext;
      state.failNext = null;
      if (f === 'timeout') throw new Error('socket hang up');
      if (f === 'busy') return fail(429, 'TOO_MANY_REQUESTS', 'Too many requests');
      if (f === 'refused') return fail(400, 'BAD_REQUEST', 'Viator could not process the request');
      if (!b || it?.bookingRef !== b.bookingRef) return fail(400, 'BAD_REQUEST', 'Unknown cart');
      if (b.status !== 'ON_HOLD') return fail(400, 'BAD_REQUEST', 'Cart already booked');
      if (!/^paytok_[A-Za-z0-9]{10,}$/.test(body.paymentToken || '')) return fail(400, 'BAD_REQUEST', 'Invalid payment token');
      if (!body.bookerInfo?.firstName || !body.bookerInfo?.lastName || !/^\+\d{8,15}$/.test(body.communication?.phone || '') || !/@/.test(body.communication?.email || '')) return fail(400, 'BAD_REQUEST', 'Missing booker details');
      const answered = new Set((it.bookingQuestionAnswers ?? []).map((a: any) => a.question));
      const need = b.product.bookingQuestions.filter((q: string) => VIATOR_QUESTIONS.find((x) => x.id === q)!.required === 'MANDATORY');
      const lost = need.find((q: string) => !answered.has(q));
      if (lost) return fail(400, 'BAD_REQUEST', `Missing answer for booking question: ${lost}`);
      if (f === 'rejected' || f === 'declined') {
        b.status = 'REJECTED';
        return json({ cartRef: body.cartRef, currency: b.currency, items: [{ partnerBookingRef: b.partnerBookingRef, bookingRef: b.bookingRef, status: 'REJECTED', rejectionReasonCode: f === 'declined' ? 'HARD_DECLINE' : 'BOOKABLE_ITEM_IS_NO_LONGER_AVAILABLE' }] });
      }
      Object.assign(b, { answers: it.bookingQuestionAnswers, language: it.languageGuide, booker: body.bookerInfo, contact: body.communication, status: f === 'pending' || b.product.bookingConfirmationSettings.confirmationType === 'MANUAL' ? 'PENDING' : 'CONFIRMED' });
      if (f === 'lost') return fail(503, 'SERVICE_UNAVAILABLE', 'Please try again');
      const s = state_(b);
      return json({ cartRef: body.cartRef, partnerCartRef: b.partnerBookingRef, currency: b.currency, items: [{ partnerBookingRef: b.partnerBookingRef, bookingRef: b.bookingRef, status: b.status, itemTotalPrice: s.totalPrice, cancellationPolicy: free, ...(s.voucherInfo ? { voucherInfo: s.voucherInfo } : {}) }], ...(b.status === 'CONFIRMED' ? { totalConfirmedPrice: s.totalPrice } : { totalPendingPrice: s.totalPrice }) });
    }

    if (path === '/bookings/status') {
      if (state.statusDown) return fail(503, 'SERVICE_UNAVAILABLE', 'Please try again');
      const b = [...state.bookings.values()].reverse().find((x) => (body.bookingRef ? x.bookingRef === body.bookingRef : x.partnerBookingRef === body.partnerBookingRef) && x.status !== 'ON_HOLD');
      return b ? json(state_(b)) : fail(404, 'NOT_FOUND', 'Booking not found');
    }
    if (path === '/bookings/cancel-reasons') return json({ reasons: [{ cancellationReasonText: 'I canceled my entire trip', cancellationReasonCode: 'Customer_Service.I_canceled_my_entire_trip' }, { cancellationReasonText: 'Other', cancellationReasonCode: 'Customer_Service.Other' }] });
    m = /^\/bookings\/(BR-[^/]+)\/(cancel-quote|cancel)$/.exec(path);
    if (m) {
      const b = state.bookings.get(m[1]);
      if (!b || b.status === 'ON_HOLD') return fail(404, 'NOT_FOUND', 'Booking not found');
      if (m[2] === 'cancel-quote') return json({ bookingId: b.bookingRef, status: b.status === 'CANCELED' ? 'CANCELLED' : b.status === 'REJECTED' ? 'NOT_CANCELLABLE' : 'CANCELLABLE', refundDetails: { itemPrice: b.total, refundAmount: b.product.cancellationPolicy.type === 'ALL_SALES_FINAL' ? 0 : b.total, currencyCode: b.currency, refundPercentage: 100 } });
      if (b.status === 'CANCELED') return json({ bookingId: b.bookingRef, status: 'DECLINED', reason: 'ALREADY_CANCELLED' });
      if (!body?.reasonCode) return fail(400, 'BAD_REQUEST', 'Missing reasonCode');
      b.status = 'CANCELED';
      return json({ bookingId: b.bookingRef, status: 'ACCEPTED' });
    }
    return fail(404, 'NOT_FOUND', `No mock for ${req.method} ${path}`);
  }
  return { state, key, handle };
}
