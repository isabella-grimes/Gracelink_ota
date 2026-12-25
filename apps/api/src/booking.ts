/**
 * Direct bookings: GraceLink sells the ticket itself.
 *
 *   quote ─► checkout (booking row "awaiting_payment" + Stripe Checkout, card authorised only)
 *         ─► "authorized" (webhook, return page or cron) ─► "booking" (one worker wins a compare-and-set)
 *         ─► supplier order (ticket issued) ─► capture the card ─► "confirmed" ─► invoice, journal, email
 *
 * Supplier has the order but the airline has not confirmed it yet ─► stays "booking" with the order id;
 * the page and the cron job ask again until it is confirmed (then the card is charged) or refused.
 * Supplier refused ─► authorisation released, "failed" (customer never charged).
 * Outcome unknown (timeout) ─► "needs_attention": nothing is released or retried automatically;
 * a person checks the supplier and uses the admin actions. Every step is idempotent, so the
 * webhook, the return page and the cron job can all push a booking forward safely.
 *
 * Bookings with pay_mode "supplier" (LiteAPI's Payment SDK, Viator's card form) take the same steps, but the customer
 * pays the supplier on GraceLink's page: checkout prepares that payment, the browser says when it is
 * done, and the supplier itself checks it when the booking is made. GraceLink never holds the money:
 * no capture, no invoice, no refund of its own; only its commission goes in the books.
 *
 * Tours (tours.ts) start on their own page, where date and travellers are chosen. Their card form
 * hands over a payment token that is passed on once, in memory: a tour booking without it is never sent.
 */
import {
  ageOn, airlineLooks, assertBalanced, canMove, commissionEntry, checkInvoice, checkPassengers, costEntry, exponent, feeEntry, fromMinor, isBookingSupplier, isGuest, isPrepaidSupplier, ContactInputSchema, TravellerInputSchema,
  priceOffer, publicOffer, refundEntry, saleEntry, SupplierRefusedError, supplierRefundEntry, UnknownOutcomeError, sha256Hex,
  type AdapterContext, type AirlineLook, type BookableAdapter, type BookingStatus, type CancelQuote, type HostedPayment, type InvoiceDoc, type InvoiceLine, type JournalEntry, type NormalizedOffer,
  type SellSetup, type SupplierOffer, type SupplierOrder, type SupplierVoucher, type TourAnswer, type TourLanguage, type TourPax, type TravellerInput,
} from '@gracelink/core';
import * as z from 'zod';
import type { AppContext } from './platform';
import { buildAdapter, getConnector, loadSecrets, now } from './repo';
import { loadStoredOffer, makeContext, writeProviderLogs } from './search';
import { decryptSecret, encryptSecret, randomToken, shortId, timingSafeEqual } from './security';
import { getSellSetup } from './selling';
import { stripe, StripeError, stripeFee, stripeStatus, StripeUnknownError, type CheckoutSession, type PaymentIntent } from './stripe';

// ---------------- rows ----------------

export interface BookingRow {
  id: string; ref: string; status: BookingStatus; category: string; connector_id: string; supplier: string; test_mode: number;
  search_id: string | null; offer_id: string | null; supplier_offer_id: string; supplier_order_id: string | null; supplier_ref: string | null;
  offer: string; summary: string; passengers_enc: string | null; passenger_count: number; lead_name: string; email: string; phone: string;
  currency: string; sell_minor: number; supplier_minor: number; supplier_currency: string; markup_minor: number; vat_minor: number; fee_minor: number | null; fee_currency: string | null;
  rule_id: string | null; stripe_session_id: string | null; stripe_payment_intent: string | null; access_hash: string; tickets: string | null;
  conditions: string | null; error: string | null; first_departure: string | null; last_departure: string | null; pii_purged_at: number | null;
  expires_at: number; created_at: number; updated_at: number; confirmed_at: number | null; cancelled_at: number | null;
  /** who takes the customer's card: GraceLink ("own") or the supplier */
  pay_mode: 'own' | 'supplier';
  /** JSON { prebook_id, transaction_id } of a payment to the supplier; never sent to the customer */
  pay_session: string | null; commission_minor: number | null;
  /** JSON SupplierVoucher: where the customer's ticket is */
  voucher: string | null;
  /** do not ask the supplier about this booking before then */
  next_check_at: number | null;
}

type StoredPassenger = TravellerInput & { supplier_passenger_id: string };

/** The people of a tour booking, encrypted in the same column as passengers. */
export interface StoredTour {
  tour: 1;
  booker: { given_name: string; family_name: string };
  pax: TourPax[];
  answers: TourAnswer[];
  language?: TourLanguage;
  /** the pickup place in words */
  pickup?: string;
}

/** Words that differ between a flight, a hotel stay and a tour. */
const who = (category: string) => (category === 'hotels' ? 'hotel' : category === 'tours' ? 'tour operator' : 'airline');
/** The supplier that takes the customer's card, in payment records and in words for staff. */
const payee = (supplier: string) => (supplier === 'viator' ? { id: 'viator', name: 'Viator' } : { id: 'liteapi', name: 'LiteAPI' });
/** The words for "nothing was taken", which differ when the supplier holds the payment. */
const notCharged = (b: Pick<BookingRow, 'pay_mode'>) => (b.pay_mode === 'supplier' ? 'If your bank shows a hold for this payment, it is released automatically within a few days.' : 'Your card was not charged.');
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const issued = (category: string) => (category === 'hotels' ? 'Room booked' : category === 'tours' ? 'Tour booked' : 'Ticket issued');

/** A problem to show the customer (status code + message); anything else is an internal error. */
export class CheckoutError extends Error {
  constructor(message: string, public status: 400 | 404 | 409 | 422 | 503 = 400, public code = 'invalid', public extra: Record<string, unknown> = {}) { super(message); }
}

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Customer reference: "GL" + 8 characters (40 random bits, no 0/O/1/I). */
export function newRef(): string {
  const a = crypto.getRandomValues(new Uint8Array(8));
  return 'GL' + [...a].map((b) => REF_ALPHABET[b % 32]).join('');
}

export async function getBooking(app: AppContext, id: string): Promise<BookingRow | null> {
  return app.db.first<BookingRow>('SELECT * FROM bookings WHERE id=?', id);
}
export async function getBookingByRef(app: AppContext, ref: string): Promise<BookingRow | null> {
  return app.db.first<BookingRow>('SELECT * FROM bookings WHERE ref=?', ref.toUpperCase());
}

export async function bookingEvent(app: AppContext, bookingId: string, actor: string, type: string, message: string, data?: unknown) {
  await app.db.run('INSERT INTO booking_events(booking_id,at,actor,type,message,data) VALUES(?,?,?,?,?,?)', bookingId, now(), actor.slice(0, 120), type, message.slice(0, 1000), data === undefined ? null : JSON.stringify(data).slice(0, 4000));
}

/** Compare-and-set status change; false when another worker already moved the booking. */
export async function moveBooking(app: AppContext, b: BookingRow, to: BookingStatus, set: Record<string, unknown> = {}, actor = 'system', note?: string): Promise<boolean> {
  if (!canMove(b.status, to)) throw new Error(`Booking ${b.ref}: cannot move from ${b.status} to ${to}`);
  const cols = Object.keys(set);
  for (const c of cols) if (!/^[a-z_]+$/.test(c)) throw new Error('bad column');
  const r = await app.db.run(`UPDATE bookings SET status=?, updated_at=?${cols.map((c) => `, ${c}=?`).join('')} WHERE id=? AND status=?`, to, now(), ...cols.map((c) => set[c]), b.id, b.status);
  if (r.changes !== 1) return false;
  await bookingEvent(app, b.id, actor, 'status', `${b.status} → ${to}${note ? `: ${note}` : ''}`);
  Object.assign(b, set, { status: to });
  return true;
}

const aad = (id: string) => `booking:${id}`;
async function readPeople(app: AppContext, b: Pick<BookingRow, 'id' | 'passengers_enc'>): Promise<StoredPassenger[] | StoredTour> {
  if (!b.passengers_enc) throw new Error('Passenger details were erased');
  return JSON.parse(await decryptSecret(b.passengers_enc, app.env.ENCRYPTION_KEY, aad(b.id)));
}
async function readPassengers(app: AppContext, b: BookingRow): Promise<StoredPassenger[]> {
  const p = await readPeople(app, b);
  if (!Array.isArray(p)) throw new Error('This booking is for a tour');
  return p;
}
/** Who booked a tour and what the operator asked. */
export async function readTour(app: AppContext, b: Pick<BookingRow, 'id' | 'passengers_enc'>): Promise<StoredTour> {
  const p = await readPeople(app, b);
  if (Array.isArray(p)) throw new Error('This booking is not for a tour');
  return p;
}

/** Writes a new booking, with everything about the people encrypted. */
export async function insertBooking(app: AppContext, row: Partial<BookingRow> & Pick<BookingRow, 'id' | 'ref' | 'status'>, people: StoredPassenger[] | StoredTour): Promise<void> {
  const t = now();
  const all: Record<string, unknown> = { ...row, passengers_enc: await encryptSecret(JSON.stringify(people), app.env.ENCRYPTION_KEY, aad(row.id)), created_at: t, updated_at: t };
  const cols = Object.keys(all);
  for (const c of cols) if (!/^[a-z_]+$/.test(c)) throw new Error('bad column');
  await app.db.run(`INSERT INTO bookings(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, ...cols.map((c) => all[c] ?? null));
}

// ---------------- suppliers ----------------

/** `timeoutMs`: shorter than the time a booking may take, for questions a customer waits for. */
export async function supplierFor(app: AppContext, connectorId: string, timeoutMs?: number): Promise<{ adapter: BookableAdapter; ctx: AdapterContext; flush: () => void }> {
  const row = await getConnector(app.db, connectorId);
  if (!row || !row.enabled) throw new SupplierRefusedError('This booking connection is switched off right now.', 'supplier_off');
  const adapter = buildAdapter(row, undefined, app.env);
  if (!isBookingSupplier(adapter)) throw new SupplierRefusedError('This connection cannot book.', 'not_bookable');
  const ctx = makeContext(app, adapter, await loadSecrets(app, row.id), { noBodies: true, timeoutMs: timeoutMs ?? adapter.bookingTimeoutMs });
  const flush = () => { if (ctx.exchanges.length) app.defer(writeProviderLogs(app, null, ctx.exchanges.splice(0).map((x) => ({ ...x, connector_id: row.id })), false)); };
  return { adapter, ctx, flush };
}

// ---------------- quote ----------------

export interface Quote {
  search_id: string;
  offer_id: string;
  category: string;
  offer: Omit<NormalizedOffer, '_supplier'>;
  /** flights: how their airlines look */
  airlines?: Record<string, AirlineLook>;
  sell_minor: number;
  currency: string;
  price_changed: boolean;
  passenger_types: string[];
  childAges?: number[];
  infantAges?: number[];
  documents_required: boolean;
  nationality_required: boolean;
  /** the only nationalities the airline accepts on this fare, when it limits them */
  nationalities?: string[];
  conditions: string[];
  expires_at?: string;
  first_departure: string;
  last_departure: string;
  test_mode: boolean;
  terms_url: string;
  /** the card payment is taken by the supplier, on GraceLink's page */
  paid_to_supplier?: boolean;
}

/** The re-checked offer as shown to the customer: a re-check may leave out details the search had. */
function mergeOffer(stored: NormalizedOffer, fresh: NormalizedOffer): NormalizedOffer {
  if (stored.category === 'hotels') {
    const known = Object.fromEntries(Object.entries(fresh).filter(([, v]) => v !== undefined));
    const { alternatives: _a, display_price: _p, display_currency: _c, own_booking: _o, pay_at_hotel: _t, ...rest } = stored;
    return { ...rest, ...known } as NormalizedOffer;
  }
  return { ...fresh, duration: fresh.duration ?? stored.duration, return_duration: fresh.return_duration ?? stored.return_duration };
}

async function quoteInternal(app: AppContext, searchId: string, offerId: string, collect = false): Promise<{ quote: Quote; supplier: SupplierOffer; setup: SellSetup; stored: NormalizedOffer; markup: number; vat: number; rule?: string }> {
  const setup = await getSellSetup(app.db);
  if (!setup.enabled) throw new CheckoutError('Online booking is not available right now.', 503, 'selling_off');
  const stored = await loadStoredOffer(app, searchId, offerId);
  if (!stored?.offer.direct || !stored.offer._supplier) throw new CheckoutError('This fare has expired. Please search again.', 404, 'not_found');
  const sup = stored.offer._supplier;
  const { adapter, ctx, flush } = await supplierFor(app, sup.connector_id);
  let so: SupplierOffer;
  try {
    so = await adapter.getOffer(sup.supplier_offer_id, ctx, { collect });
  } catch (e) {
    if (e instanceof SupplierRefusedError) throw new CheckoutError(e.message, 409, e.code || 'offer_gone');
    throw new CheckoutError(`We could not reach the ${who(stored.offer.category)}. Please try again in a moment.`, 503, 'supplier_unavailable');
  } finally { flush(); }
  if (!setup.checkout.chargeCurrencies.includes(so.currency) || exponent(so.currency) !== 2) throw new CheckoutError('This fare cannot be paid online.', 409, 'currency');
  const offer = stored.offer;
  // A refreshed supplier quote must still cover the family that searched.
  const q = stored.query;
  if (offer.category === 'flights' && (q.children || q.infants)) {
    const count = (type: string) => so.passenger_types.filter(t => t === type).length;
    if (count('adult') !== q.adults || count('child') !== q.children || count('infant_without_seat') !== q.infants ||
        (q.childAges?.length ?? 0) !== q.children || (q.infantAges?.length ?? 0) !== q.infants) {
      throw new CheckoutError('The passenger list has changed. Please search again.', 409, 'offer_gone');
    }
  }
  if (offer.category === 'hotels' && q.roomGuests && (so.passenger_types.length !== q.roomGuests.length ||
      q.roomGuests.some((room, i) => room.adults !== so.room_counts?.[i]?.adults ||
        room.children.length !== so.room_counts?.[i]?.children))) {
    throw new CheckoutError('The room occupancy could not be confirmed. Please search again.', 409, 'offer_gone');
  }
  const p = so.hosted ? { sell_minor: so.amount_minor, currency: so.currency, markup_minor: 0, vat_minor: 0, rule_id: undefined } : priceOffer(setup, so.amount_minor, so.currency, {
    supplier: adapter.supplier, airline: so.offer.airline, origin: so.offer.origin, destination: so.offer.destination, cabin: so.offer.cabin ?? stored.query.cabin, passengers: so.passenger_ids.length, minSellMinor: so.min_sell_minor,
  });
  const shown = Math.round(offer.price * 10 ** exponent(offer.currency));
  const quote: Quote = {
    search_id: searchId, offer_id: offerId, category: offer.category,
    offer: publicOffer({ ...mergeOffer(offer, so.offer), id: offer.id, price: Number(fromMinor(p.sell_minor, p.currency)), currency: p.currency, provider_name: offer.provider_name }),
    ...(offer.category === 'flights' ? { airlines: airlineLooks([offer]) } : {}),
    sell_minor: p.sell_minor, currency: p.currency, price_changed: shown !== p.sell_minor || offer.currency !== p.currency,
    childAges: stored.query.childAges, infantAges: stored.query.infantAges,
    passenger_types: so.passenger_types, documents_required: so.documents_required, nationality_required: !!so.nationality_required, nationalities: so.nationalities, conditions: so.conditions, expires_at: so.expires_at,
    first_departure: so.first_departure, last_departure: so.last_departure, test_mode: so.test_mode, terms_url: setup.checkout.termsUrl,
    ...(so.hosted ? { paid_to_supplier: true } : {}),
  };
  return { quote, supplier: so, setup, stored: offer, markup: p.markup_minor, vat: p.vat_minor, rule: p.rule_id };
}

export async function quoteOffer(app: AppContext, searchId: string, offerId: string): Promise<Quote> {
  return (await quoteInternal(app, searchId, offerId)).quote;
}

// ---------------- checkout ----------------

export const BookInput = z.object({
  s: z.string().regex(/^[a-z0-9]{4,40}$/i),
  o: z.string().regex(/^[a-z0-9]{4,60}$/i),
  expected: z.object({ amount_minor: z.number().int().positive(), currency: z.string().regex(/^[A-Z]{3}$/) }),
  passengers: z.array(TravellerInputSchema).min(1).max(9),
  contact: ContactInputSchema,
  accept_terms: z.literal(true),
  locale: z.enum(['en', 'ar']).default('en'),
});
export type BookInputT = z.infer<typeof BookInput>;

function summaryOf(o: Omit<NormalizedOffer, '_supplier'>, passengers: number): string {
  const d = (iso?: string) => (iso ? new Date(iso.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
  if (o.category === 'hotels') {
    const n = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;
    return `${(o.hotel_name || 'Hotel').slice(0, 90)} · ${d(o.check_in)} – ${d(o.check_out)} · ${n(o.rooms || passengers, 'room')}${o.guests ? `, ${n(o.guests, 'guest')}` : ''}`;
  }
  return `${o.origin} → ${o.destination} · ${d(o.depart_at)}${o.return_depart_at ? ` – ${d(o.return_depart_at)}` : ''} · ${passengers} passenger${passengers > 1 ? 's' : ''}`;
}

export function siteUrl(app: AppContext): string {
  return (app.env.PUBLIC_SITE_URL || 'https://gracelinktravel.com').replace(/\/$/, '');
}

/** Problems with the travellers for this offer, as messages for the customer (empty = fine). */
function checkTravellers(ps: TravellerInput[], quote: Quote, today: string): string[] {
  if (quote.category === 'hotels') return ps.length === quote.passenger_types.length && ps.every(isGuest) ? [] : [`Enter one lead guest for each room (${quote.passenger_types.length})`];
  const flyers = ps.filter((p): p is Exclude<TravellerInput, { type: 'guest' }> => !isGuest(p));
  const problems = checkPassengers(flyers, quote.passenger_types, quote.first_departure, quote.last_departure, quote.documents_required, today);
  let child = 0, infant = 0;
  flyers.forEach((p, i) => {
    const priced = p.type === 'child' ? quote.childAges?.[child++] : p.type === 'infant_without_seat' ? quote.infantAges?.[infant++] : undefined;
    if (priced !== undefined && ageOn(p.born_on, quote.first_departure) !== priced) {
      problems.push(`Passenger ${i + 1}: the date of birth does not match the age priced (${priced} on departure). Check the order of the children, or search again with the right age.`);
    }
    if (quote.nationality_required && !p.nationality) problems.push(`Passenger ${i + 1}: nationality is required for this flight`);
    else if (quote.nationalities?.length && p.nationality && !quote.nationalities.includes(p.nationality)) problems.push(`Passenger ${i + 1}: the airline does not sell this fare to passengers with this nationality`);
  });
  return problems;
}

export type CheckoutStart = { ref: string; token: string } & ({ url: string } | { pay: { client_secret: string; publishable_key: string; amount_minor: number; currency: string; quoted_minor: number } });

/**
 * Creates the booking and its payment: a Stripe Checkout page of GraceLink's own (card authorised
 * only), or a payment to the supplier that the customer completes on GraceLink's page.
 */
export async function startCheckout(app: AppContext, input: BookInputT): Promise<CheckoutStart> {
  const q = await quoteInternal(app, input.s, input.o, true);
  const { quote, supplier } = q;
  if (supplier.test_mode !== q.stored.direct?.test_mode) throw new CheckoutError('This offer has changed. Please search again.', 409, 'offer_gone');
  const payments = supplier.hosted ? null : await stripeStatus(app);
  if (payments && (!payments.ready || payments.mode !== (supplier.test_mode ? 'test' : 'live'))) throw new CheckoutError('Online payment is not available right now.', 503, 'payments_off');
  if (quote.sell_minor !== input.expected.amount_minor || quote.currency !== input.expected.currency) {
    throw new CheckoutError('The price has changed. Please check the new price.', 409, 'price_changed', { quote });
  }
  const today = new Date().toISOString().slice(0, 10);
  const problems = checkTravellers(input.passengers, quote, today);
  if (problems.length) throw new CheckoutError(problems[0], 422, 'passengers', { problems });

  const id = shortId('bk');
  const ref = newRef();
  const token = randomToken(24);
  const stored = input.passengers.map((p, i) => ({ ...p, supplier_passenger_id: supplier.passenger_ids[i] })) as StoredPassenger[];
  const connectorId = q.stored._supplier!.connector_id;
  const pay = supplier.hosted ? await preparePayment(app, connectorId, quote, supplier, stored, input.contact, ref) : null;
  const sell = pay?.amount_minor ?? quote.sell_minor;
  // paid to the supplier: what GraceLink keeps is the commission, so the rest is the cost
  const cost = pay ? Math.max(0, sell - (pay.commission_minor ?? 0)) : supplier.amount_minor;
  const hotel = quote.category === 'hotels';
  const summary = summaryOf(quote.offer, input.passengers.length);
  const people = hotel ? quote.offer.guests || input.passengers.length : input.passengers.length;
  const lead = input.passengers.find((p) => p.type === 'adult') ?? input.passengers[0];
  const expiresAt = now() + 31 * 60_000; // Stripe Checkout lasts at least 30 minutes
  await insertBooking(app, {
    id, ref, status: 'awaiting_payment', category: quote.category, connector_id: connectorId, supplier: supplier.offer.direct!.supplier, test_mode: supplier.test_mode ? 1 : 0,
    search_id: input.s, offer_id: input.o, supplier_offer_id: supplier.supplier_offer_id, offer: JSON.stringify(quote.offer), summary, passenger_count: people,
    lead_name: `${lead.given_name} ${lead.family_name}`.slice(0, 120), email: input.contact.email, phone: input.contact.phone,
    currency: quote.currency, sell_minor: sell, supplier_minor: cost, supplier_currency: supplier.currency, markup_minor: pay ? sell - cost : q.markup, vat_minor: q.vat, rule_id: q.rule ?? null,
    access_hash: await sha256Hex(token), conditions: JSON.stringify(quote.conditions), first_departure: quote.first_departure, last_departure: quote.last_departure, expires_at: expiresAt,
    pay_mode: pay ? 'supplier' : 'own', pay_session: pay ? JSON.stringify({ prebook_id: pay.prebook_id, transaction_id: pay.transaction_id }) : null, commission_minor: pay?.commission_minor ?? null,
  }, stored);
  await bookingEvent(app, id, 'customer', 'status', `Checkout started (${fromMinor(sell, quote.currency)} ${quote.currency}${pay ? `, paid to ${payee(supplier.offer.direct!.supplier).name}` : ''})`);
  if (pay) return { ref, token, pay: { client_secret: pay.client_secret, publishable_key: pay.publishable_key, amount_minor: sell, currency: quote.currency, quoted_minor: quote.sell_minor } };

  const prefix = input.locale === 'ar' ? '/ar' : '';
  let session: CheckoutSession;
  try {
    session = await stripe<CheckoutSession>(app, 'POST', '/v1/checkout/sessions', {
      mode: 'payment',
      client_reference_id: id,
      customer_email: input.contact.email,
      locale: 'auto',
      expires_at: Math.floor(expiresAt / 1000),
      line_items: [{ quantity: 1, price_data: { currency: quote.currency.toLowerCase(), unit_amount: quote.sell_minor, product_data: { name: `${hotel ? 'Hotel' : 'Flight'} ${summary}`.slice(0, 250) } } }],
      payment_intent_data: { capture_method: 'manual', description: `GraceLink booking ${ref}`, metadata: { booking_id: id, ref } },
      metadata: { booking_id: id, ref },
      success_url: `${siteUrl(app)}${prefix}/booking/?ref=${ref}&paid=1`,
      cancel_url: `${siteUrl(app)}${prefix}/checkout/?s=${encodeURIComponent(input.s)}&o=${encodeURIComponent(input.o)}&cancelled=1`,
    }, `cs-${id}`, supplier.test_mode);
  } catch (e) {
    const b = await getBooking(app, id);
    if (b) await moveBooking(app, b, 'failed', { error: `Payment page could not be created: ${(e as Error).message}`.slice(0, 500) });
    throw new CheckoutError('Online payment is not available right now. Please try again.', 503, 'payments_unavailable');
  }
  if (!session.url) throw new CheckoutError('Online payment is not available right now.', 503, 'payments_unavailable');
  await app.db.run('UPDATE bookings SET stripe_session_id=?, updated_at=? WHERE id=?', session.id, now(), id);
  return { ref, token, url: session.url };
}

/** The payment the customer makes to the supplier (hotels: made with the re-check; flights: needs the passengers). */
async function preparePayment(app: AppContext, connectorId: string, quote: Quote, so: SupplierOffer, people: StoredPassenger[], contact: BookInputT['contact'], ref: string): Promise<HostedPayment> {
  if (so.payment) return so.payment;
  const { adapter, ctx, flush } = await supplierFor(app, connectorId);
  let pay: HostedPayment;
  try {
    if (!adapter.preparePayment) throw new Error('this supplier cannot take card payments');
    pay = await adapter.preparePayment({
      supplier_offer_id: so.supplier_offer_id, amount_minor: so.amount_minor, currency: so.currency, session_id: so.session_id,
      passengers: people.filter((p): p is Exclude<StoredPassenger, { type: 'guest' }> => !isGuest(p)), guests: people.filter(isGuest), contact, reference: ref,
    }, ctx);
  } catch (e) {
    if (e instanceof SupplierRefusedError) throw new CheckoutError(e.message, 422, e.code || 'refused');
    console.error('preparing the supplier payment failed', e);
    throw new CheckoutError('Online payment is not available right now. Please try again.', 503, 'payments_unavailable');
  } finally { flush(); }
  if (pay.currency !== quote.currency || pay.amount_minor <= 0) throw new CheckoutError('The price has changed. Please search again.', 409, 'offer_gone');
  return pay;
}

/**
 * The customer's browser says the payment to the supplier went through. That is only a hint: the
 * supplier checks its own payment when the booking is made and refuses an unpaid one, so calling
 * this without paying books nothing. A tour's card form hands over `payToken` instead, which pays when
 * the tour is booked: it goes to the supplier once and is never stored, so without it nothing is done.
 */
export async function completeHosted(app: AppContext, b: BookingRow, actor = 'customer', payToken?: string): Promise<BookingRow> {
  if (b.category === 'tours' && (b.status === 'awaiting_payment' || b.status === 'expired')) {
    if (!payToken) return b;
    const { valid_until } = JSON.parse(b.pay_session || '{}') as { valid_until?: number };
    if (b.status === 'expired' || !valid_until || now() >= valid_until) throw new CheckoutError('The price was held for a limited time, which has passed. You were not charged. Please check the price and pay again.', 409, 'hold_expired');
  }
  if (b.pay_mode === 'supplier' && b.pay_session && (b.status === 'awaiting_payment' || b.status === 'expired') && now() - b.created_at < 24 * 3600_000) {
    if (await moveBooking(app, b, 'authorized', {}, actor, actor !== 'customer' ? `checking the payment with ${payee(b.supplier).name}` : `${b.category === 'tours' ? 'card given' : 'paid'} to ${payee(b.supplier).name}`)) {
      const { transaction_id } = JSON.parse(b.pay_session) as { transaction_id: string };
      await app.db.run('INSERT INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,provider_ref,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        shortId('pay'), b.id, payee(b.supplier).id, 'charge', 'authorized', b.sell_minor, b.currency, transaction_id, now(), now());
    }
  }
  return (await advanceBooking(app, b.id, actor, payToken)) ?? b;
}

// ---------------- moving a booking forward ----------------

/** Push a booking as far as it can go right now. Safe to call any number of times, from anywhere. */
export async function advanceBooking(app: AppContext, bookingId: string, actor = 'system', payToken?: string): Promise<BookingRow | null> {
  let b = await getBooking(app, bookingId);
  if (!b) return null;
  if ((b.status === 'awaiting_payment' || b.status === 'expired') && b.stripe_session_id) {
    const cs = await stripe<CheckoutSession>(app, 'GET', `/v1/checkout/sessions/${b.stripe_session_id}`, {}, undefined, !!b.test_mode);
    if (cs.status === 'expired' && b.status === 'awaiting_payment') { await moveBooking(app, b, 'expired', {}, actor, 'customer did not pay in time'); return b; }
    if (cs.status !== 'complete' || !cs.payment_intent || !STRIPE_ID.test(cs.payment_intent)) return b;
    const pi = await stripe<PaymentIntent>(app, 'GET', `/v1/payment_intents/${cs.payment_intent}`, {}, undefined, !!b.test_mode);
    if (pi.status === 'requires_capture' && pi.amount_capturable === b.sell_minor && pi.currency.toUpperCase() === b.currency) {
      if (await moveBooking(app, b, 'authorized', { stripe_payment_intent: pi.id }, actor, 'card authorised')) {
        await app.db.run('INSERT INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,provider_ref,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
          shortId('pay'), b.id, 'stripe', 'charge', 'authorized', pi.amount_capturable, b.currency, pi.id, now(), now());
      }
    } else if (pi.status === 'requires_capture' || pi.status === 'succeeded') {
      // amount or currency does not match what was booked: never issue a ticket on it
      await bookingEvent(app, b.id, actor, 'payment', `Payment ${pi.id} does not match the booking (${pi.amount_capturable || pi.amount_received} ${pi.currency})`);
      if (b.status === 'awaiting_payment') await moveBooking(app, b, 'failed', { stripe_payment_intent: pi.id, error: 'Payment amount did not match the booking' }, actor);
      return b;
    } else return b;
    b = (await getBooking(app, bookingId))!;
  }
  if (b.status === 'authorized' && b.category === 'tours' && !payToken) {
    // the card is with the request that is booking right now; if that one died, nothing was sent and nothing can be
    if (now() - b.updated_at > 60_000) await releaseAndFail(app, b, 'The booking was interrupted before it reached the tour operator.', actor);
    return getBooking(app, bookingId);
  }
  if (b.status === 'authorized') {
    if (!(await moveBooking(app, b, 'booking', {}, actor, `ordering with the ${who(b.category)}`))) return getBooking(app, bookingId);
    await orderWithSupplier(app, b, actor, payToken);
    b = (await getBooking(app, bookingId))!;
  }
  // ordered, but not confirmed yet (or the worker stopped right after ordering)
  if (b.status === 'booking' && b.supplier_order_id && now() - b.updated_at > 15_000 && now() >= (b.next_check_at ?? 0)) {
    await resumeOrder(app, b, actor);
    b = (await getBooking(app, bookingId))!;
  }
  return b;
}

const STRIPE_ID = /^(pi|cs|re)_[A-Za-z0-9_]{6,200}$/;

async function releaseAndFail(app: AppContext, b: BookingRow, reason: string, actor: string) {
  let released = false;
  if (b.stripe_payment_intent && STRIPE_ID.test(b.stripe_payment_intent)) {
    try {
      await stripe(app, 'POST', `/v1/payment_intents/${b.stripe_payment_intent}/cancel`, {}, `cancel-${b.id}`, !!b.test_mode);
      released = true;
      await app.db.run("UPDATE payments SET status='released', updated_at=? WHERE booking_id=? AND kind='charge'", now(), b.id);
    } catch (e) {
      await bookingEvent(app, b.id, actor, 'payment', `Could not release the card authorisation: ${(e as Error).message}`);
    }
  }
  if (b.pay_mode === 'supplier') await app.db.run("UPDATE payments SET status='released', updated_at=? WHERE booking_id=? AND kind='charge' AND status='authorized'", now(), b.id);
  if (released || !b.stripe_payment_intent) {
    await moveBooking(app, b, 'failed', { error: reason.slice(0, 500) }, actor, reason);
    await sendBookingEmail(app, b, 'failed');
  } else {
    await moveBooking(app, b, 'needs_attention', { error: `Booking failed (${reason}) and the card authorisation could not be released`.slice(0, 500) }, actor);
  }
}

/** Room or ticket on a payment the customer already made to the supplier: price and terms are fixed by its prebook. */
async function orderPaidToSupplier(app: AppContext, b: BookingRow, actor: string, payToken?: string) {
  let sup: Awaited<ReturnType<typeof supplierFor>>;
  let people: StoredPassenger[] = [];
  let tour: StoredTour | undefined;
  let paid: { prebook_id: string; transaction_id: string; token?: string };
  try {
    sup = await supplierFor(app, b.connector_id);
    const test = sup.adapter.isSandbox?.(sup.ctx);
    if (sup.adapter.supplier !== b.supplier || test !== !!b.test_mode) {
      await moveBooking(app, b, 'needs_attention', { error: 'Supplier environment changed during payment. Check supplier before retrying.' }, actor);
      return;
    }
    if (b.category === 'tours') tour = await readTour(app, b); else people = await readPassengers(app, b);
    const { prebook_id, transaction_id } = JSON.parse(b.pay_session!);
    paid = { prebook_id, transaction_id, ...(payToken ? { token: payToken } : {}) };
  } catch (e) { await releaseAndFail(app, b, `The booking could not be made: ${(e as Error).message}`, actor); return; }
  await placeOrder(app, b, actor, sup, people, { amount_minor: b.sell_minor, currency: b.currency, paid, ...(tour ? { tour: { booker: tour.booker, answers: tour.answers, language: tour.language } } : {}) });
}

async function orderWithSupplier(app: AppContext, b: BookingRow, actor: string, payToken?: string) {
  if (b.pay_mode === 'supplier') return orderPaidToSupplier(app, b, actor, payToken);
  let sup: Awaited<ReturnType<typeof supplierFor>> | undefined;
  let passengers: StoredPassenger[];
  let current: SupplierOffer;
  try {
    sup = await supplierFor(app, b.connector_id);
    passengers = await readPassengers(app, b);
    current = await sup.adapter.getOffer(b.supplier_offer_id, sup.ctx);
  } catch (e) {
    sup?.flush();
    // nothing was ordered yet: release the card and tell the customer
    const msg = e instanceof SupplierRefusedError ? e.message : `We could not reach the ${who(b.category)} to confirm this price.`;
    await releaseAndFail(app, b, msg, actor);
    return;
  }
  if (current.test_mode !== !!b.test_mode || current.hosted) {
    sup.flush();
    await releaseAndFail(app, b, 'Supplier payment settings changed. Please search again.', actor);
    return;
  }
  if (current.currency !== b.supplier_currency || current.amount_minor > b.supplier_minor) {
    sup.flush();
    await releaseAndFail(app, b, `The ${who(b.category)} price changed before the booking was made (now ${fromMinor(current.amount_minor, current.currency)} ${current.currency}). Your card was not charged.`, actor);
    return;
  }
  if (b.category === 'hotels') {
    // the room must still be what the customer agreed to
    const seen = JSON.parse(b.offer) as NormalizedOffer;
    const worse = seen.direct?.refundable === true && current.refundable === false ? 'cancellation terms' : (seen.board || '') !== (current.offer.board || '') ? 'meals included' : null;
    if (worse) {
      sup.flush();
      await releaseAndFail(app, b, `The hotel changed the ${worse} before the booking was made. Your card was not charged.`, actor);
      return;
    }
  }
  await placeOrder(app, b, actor, sup, passengers, { amount_minor: current.amount_minor, currency: current.currency, session_id: current.session_id });
}

async function placeOrder(app: AppContext, b: BookingRow, actor: string, sup: Awaited<ReturnType<typeof supplierFor>>, passengers: StoredPassenger[],
  terms: Pick<Parameters<BookableAdapter['createOrder']>[0], 'amount_minor' | 'currency' | 'session_id' | 'paid' | 'tour'>) {
  let order: SupplierOrder;
  try {
    order = await sup.adapter.createOrder({
      supplier_offer_id: b.supplier_offer_id, ...terms,
      passengers: passengers.filter((p): p is Exclude<StoredPassenger, { type: 'guest' }> => !isGuest(p)), guests: passengers.filter(isGuest),
      contact: { email: b.email, phone: b.phone }, reference: b.ref,
    }, sup.ctx);
    await saveOrder(app, b, order, terms.amount_minor);
    await bookingEvent(app, b.id, actor, 'supplier', order.pending ? `Sent to the ${who(b.category)} (${order.order_id}), waiting for its confirmation`
      : `${cap(who(b.category))} booking ${order.booking_reference || order.order_id} created${order.tickets.length ? `, ${order.tickets.length} ticket(s)` : ''}`, { order_id: order.order_id });
  } catch (e) {
    if (e instanceof SupplierRefusedError) { await releaseAndFail(app, b, e.message, actor); return; }
    const unknown = e instanceof UnknownOutcomeError ? e.message : `Unexpected error: ${(e as Error).message}`;
    await moveBooking(app, b, 'needs_attention', { error: `${cap(who(b.category))} booking outcome unknown: ${unknown}. Check the supplier before releasing or capturing the payment.`.slice(0, 500) }, actor);
    return;
  } finally { sup.flush(); }
  if (order.pending) { // the card stays on hold; resumeOrder() takes it from here
    if (b.category === 'tours') await sendBookingEmail(app, b, 'pending');
    return;
  }
  await captureAndConfirm(app, b, actor);
}

/** Record what the supplier says about an order on its booking. */
async function saveOrder(app: AppContext, b: BookingRow, o: SupplierOrder, fallbackMinor = b.supplier_minor) {
  // paid to the supplier: its price is what the customer paid, and the cost is that less the commission
  const cost = b.pay_mode === 'supplier' ? b.supplier_minor : o.amount_minor > 0 && o.currency === b.supplier_currency ? o.amount_minor : fallbackMinor;
  const tickets = JSON.stringify(o.tickets.map((t) => ({ number: t.number, passenger: t.passenger_index })));
  const voucher = o.voucher ? JSON.stringify(o.voucher) : b.voucher;
  await app.db.run('UPDATE bookings SET supplier_order_id=?, supplier_ref=?, tickets=?, supplier_minor=?, voucher=?, next_check_at=?, updated_at=? WHERE id=?', o.order_id, o.booking_reference || null, tickets, cost, voucher, o.next_check_at ?? null, now(), b.id);
  Object.assign(b, { supplier_order_id: o.order_id, supplier_ref: o.booking_reference || null, tickets, supplier_minor: cost, voucher, next_check_at: o.next_check_at ?? null });
  if (b.pay_mode === 'supplier' && b.category === 'tours' && !o.pending && !o.cancelled) await settleTourAmounts(app, b, o);
}

/** What the supplier says it charged and pays GraceLink, when that differs from what it said at the hold. */
async function settleTourAmounts(app: AppContext, b: BookingRow, o: SupplierOrder) {
  if (o.amount_minor > 0 && (o.amount_minor !== b.sell_minor || o.currency !== b.currency)) {
    await bookingEvent(app, b.id, 'system', 'payment', `${payee(b.supplier).name} states a price of ${fromMinor(o.amount_minor, o.currency)} ${o.currency}; the customer agreed to ${fromMinor(b.sell_minor, b.currency)} ${b.currency}. Check this booking with ${payee(b.supplier).name}.`);
  }
  if (o.commission_minor == null || o.commission_minor === b.commission_minor || o.currency !== b.currency || o.commission_minor > b.sell_minor) return;
  const cost = b.sell_minor - o.commission_minor;
  await app.db.run('UPDATE bookings SET commission_minor=?, supplier_minor=?, markup_minor=? WHERE id=?', o.commission_minor, cost, o.commission_minor, b.id);
  Object.assign(b, { commission_minor: o.commission_minor, supplier_minor: cost, markup_minor: o.commission_minor });
}

/** Claims the next question about a booking's order; false when the supplier may not be asked again yet. */
async function mayAsk(app: AppContext, b: BookingRow, adapter: BookableAdapter): Promise<boolean> {
  if (!adapter.statusGapMs) return true;
  const t = now();
  const r = await app.db.run('UPDATE bookings SET next_check_at=? WHERE id=? AND (next_check_at IS NULL OR next_check_at<=?)', t + adapter.statusGapMs, b.id, t);
  if (r.changes === 1) b.next_check_at = t + adapter.statusGapMs;
  return r.changes === 1;
}
const tooSoon = (b: BookingRow) => new CheckoutError(`${payee(b.supplier).name} may only be asked about a booking every few minutes. Try again in 3 minutes.`, 409, 'too_soon');

/** the card hold lasts about 7 days; after a day without an answer a person takes over */
const PENDING_LIMIT_MS = 24 * 3600_000;
/** tour operators have up to 72 hours to accept a booking; the supplier closes it itself after that */
const TOUR_PENDING_LIMIT_MS = 80 * 3600_000;
/** an order that was sent without an answer and that the supplier still does not know after this long */
const MISSING_LIMIT_MS = 60 * 60_000;

/** An order the supplier has, on a booking whose card is not charged yet: finish it, or keep waiting. */
async function resumeOrder(app: AppContext, b: BookingRow, actor: string): Promise<'waiting' | 'done'> {
  // one worker asks at a time
  const t = now();
  const mine = await app.db.run('UPDATE bookings SET updated_at=? WHERE id=? AND status=? AND updated_at=?', t, b.id, b.status, b.updated_at);
  if (mine.changes !== 1) return 'waiting';
  b.updated_at = t;
  let o: SupplierOrder | null = null;
  let why = `the ${who(b.category)} has not confirmed it`;
  try {
    const sup = await supplierFor(app, b.connector_id);
    if (!(await mayAsk(app, b, sup.adapter))) return 'waiting';
    try { o = await sup.adapter.getOrder(b.supplier_order_id!, sup.ctx); } finally { sup.flush(); }
  } catch (e) { why = `the supplier could not be asked (${(e as Error).message})`; }
  if (o?.cancelled) {
    await bookingEvent(app, b.id, actor, 'supplier', `The ${who(b.category)} did not confirm order ${o.order_id}`);
    await releaseAndFail(app, b, `The ${who(b.category)} did not confirm this booking.`, actor);
    return 'done';
  }
  if (o && !o.pending) {
    await saveOrder(app, b, o);
    await bookingEvent(app, b.id, actor, 'supplier', `${cap(who(b.category))} booking ${o.booking_reference || o.order_id} confirmed`);
    await captureAndConfirm(app, b, actor);
    return 'done';
  }
  if (o?.next_check_at) await app.db.run('UPDATE bookings SET next_check_at=? WHERE id=?', o.next_check_at, b.id);
  const age = now() - b.created_at, tour = b.category === 'tours';
  if (o?.missing && age > MISSING_LIMIT_MS) {
    // most likely never made: staff can close it, or look it up again by GraceLink's reference
    const { name } = payee(b.supplier);
    const error = `${name} did not answer when this was booked and does not know the booking (${b.supplier_order_id}). Ask ${name} support whether it exists before closing it.`;
    if (b.status === 'booking') await moveBooking(app, b, 'needs_attention', { error, supplier_order_id: null, supplier_ref: null }, actor);
    else await app.db.run('UPDATE bookings SET supplier_order_id=NULL, supplier_ref=NULL, error=? WHERE id=?', error, b.id);
  } else if (b.status === 'booking' && age > (tour ? TOUR_PENDING_LIMIT_MS : PENDING_LIMIT_MS)) {
    await moveBooking(app, b, 'needs_attention', { error: `Order ${b.supplier_order_id} is still open after ${tour ? 'more than three days' : 'a day'}: ${why}. The card is on hold, not charged.`.slice(0, 500) }, actor);
  }
  return 'waiting';
}

/** Staff: ask the supplier what happened to a booking that needs attention, and finish it if the answer is clear. */
export async function resolveWithSupplier(app: AppContext, b: BookingRow, user: { email: string }): Promise<string> {
  if (b.status !== 'needs_attention') throw new CheckoutError('Only bookings that need attention can be resolved');
  const charge = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id);
  if (!b.supplier_order_id) {
    const sup = await supplierFor(app, b.connector_id);
    let o: SupplierOrder | null;
    try {
      if (!sup.adapter.findOrder) throw new CheckoutError('This supplier cannot be searched by reference. Check its dashboard.', 409, 'supplier');
      if (!(await mayAsk(app, b, sup.adapter))) throw tooSoon(b);
      o = await sup.adapter.findOrder(b.ref, sup.ctx);
    } catch (e) { throw e instanceof CheckoutError ? e : new CheckoutError((e as Error).message, 409, 'supplier'); }
    finally { sup.flush(); }
    if (!o) return `The supplier has no booking with reference ${b.ref}. If that stays so, release the card hold.`;
    await saveOrder(app, b, o);
    await bookingEvent(app, b.id, user.email, 'supplier', `Order ${o.order_id} found at the supplier`);
    if (sup.adapter.statusGapMs && !o.pending) {
      // this answer is enough, and the next question has to wait
      if (charge?.status !== 'authorized') throw new CheckoutError('The payment on this booking is closed. Check it with the supplier.', 409, 'payment');
      if (o.cancelled) { await releaseAndFail(app, b, `The ${who(b.category)} did not confirm this booking.`, user.email); return 'The supplier did not confirm the booking. The customer is not charged.'; }
      return (await captureAndConfirm(app, b, user.email)) ? 'The supplier confirmed the booking.' : 'The supplier answered, but the booking still needs attention. See the history for the reason.';
    }
  } else if (now() < (b.next_check_at ?? 0)) throw tooSoon(b);
  if (charge?.status !== 'authorized') throw new CheckoutError('The card on this booking is not on hold any more. Use the refund and cancel actions.', 409, 'payment');
  const fresh = (await getBooking(app, b.id))!;
  const r = await resumeOrder(app, fresh, user.email);
  if (r === 'waiting') return `The ${who(b.category)} has not confirmed this booking yet. Try again later.`;
  const after = (await getBooking(app, b.id))!.status;
  return after === 'confirmed' ? 'The supplier confirmed the booking and the card was charged.'
    : after === 'failed' ? 'The supplier did not confirm the booking. The card hold was released.'
    : 'The supplier answered, but the booking still needs attention. See the history for the reason.';
}

/** Charge the authorised card (the ticket is issued, or the room booked). */
export async function captureAndConfirm(app: AppContext, b: BookingRow, actor: string): Promise<boolean> {
  if (b.pay_mode === 'supplier') {
    // the supplier took the payment itself when it made the booking
    await app.db.run("UPDATE payments SET status='captured', updated_at=? WHERE booking_id=? AND kind='charge'", now(), b.id);
    const done = await moveBooking(app, b, 'confirmed', { confirmed_at: now(), error: null }, actor, `${issued(b.category).toLowerCase()}, paid to the supplier`);
    if (done) await finalizeConfirmed(app, b);
    return done;
  }
  let pi: PaymentIntent;
  try {
    if (!b.stripe_payment_intent || !STRIPE_ID.test(b.stripe_payment_intent)) throw new StripeError('No card authorisation on this booking', 0);
    pi = await stripe<PaymentIntent>(app, 'POST', `/v1/payment_intents/${b.stripe_payment_intent}/capture`, { expand: ['latest_charge.balance_transaction'] }, `capture-${b.id}`, !!b.test_mode);
  } catch (e) {
    const why = e instanceof StripeError || e instanceof StripeUnknownError ? e.message : String(e);
    if (b.status === 'booking') await moveBooking(app, b, 'needs_attention', { error: `${issued(b.category)} but the card could not be charged: ${why}`.slice(0, 500) }, actor);
    else await bookingEvent(app, b.id, actor, 'payment', `Capture failed: ${why}`);
    return false;
  }
  if (pi.status !== 'succeeded') {
    if (b.status === 'booking') await moveBooking(app, b, 'needs_attention', { error: `${issued(b.category)} but the payment is ${pi.status}` }, actor);
    return false;
  }
  const fee = stripeFee(pi);
  await app.db.run("UPDATE payments SET status='captured', fee_minor=?, updated_at=? WHERE booking_id=? AND kind='charge'", fee?.amount ?? null, now(), b.id);
  const ok = await moveBooking(app, b, 'confirmed', { confirmed_at: now(), fee_minor: fee?.amount ?? null, fee_currency: fee?.currency ?? null, error: null }, actor, `${issued(b.category).toLowerCase()} and payment taken`);
  if (ok) {
    if (fee) await bookingEvent(app, b.id, 'system', 'payment', `Card fee ${fromMinor(fee.amount, fee.currency)} ${fee.currency}`, { fee_currency: fee.currency });
    await finalizeConfirmed(app, b, fee);
  }
  return ok;
}

/** Invoice, journal entries and the confirmation email for a confirmed booking (each done once). */
export async function finalizeConfirmed(app: AppContext, b: BookingRow, fee?: { amount: number; currency: string } | null) {
  if (!fee && b.fee_minor && b.fee_currency) fee = { amount: b.fee_minor, currency: b.fee_currency };
  const date = new Date(b.confirmed_at ?? now()).toISOString().slice(0, 10);
  const emailed = () => app.db.first('SELECT 1 AS x FROM booking_events WHERE booking_id=? AND type=? AND message LIKE ?', b.id, 'email', 'Confirmation sent');
  if (b.pay_mode === 'supplier') {
    // the supplier is the seller on the customer's statement: GraceLink books its commission and issues no invoice
    if (b.commission_minor) await postJournal(app, commissionEntry(date, b.commission_minor, b.currency, { booking_id: b.id, memo: `Commission on booking ${b.ref}` }), `sale:${b.id}`);
    if (!(await emailed())) await sendBookingEmail(app, b, 'confirmed');
    return;
  }
  const setup = await getSellSetup(app.db);
  const margin = b.sell_minor - b.supplier_minor;
  // VAT is recomputed on the actual margin (the supplier price can drop between quote and order)
  const vat = setup.vat.treatment === 'margin_inclusive' && margin > 0 ? Math.round((margin * setup.vat.rate) / (100 + setup.vat.rate)) : 0;
  if (vat !== b.vat_minor) { await app.db.run('UPDATE bookings SET vat_minor=? WHERE id=?', vat, b.id); b.vat_minor = vat; }
  const invoice = await issueInvoice(app, b, setup, date);
  const ref = { booking_id: b.id, memo: `Booking ${b.ref}` };
  await postJournal(app, saleEntry(date, { sell: b.sell_minor, supplier: b.supplier_minor, vat, currency: b.currency }, { ...ref, invoice_id: invoice?.id }), `sale:${b.id}`);
  await postJournal(app, costEntry(date, b.supplier_minor, b.supplier_currency, { ...ref, prepaid: isPrepaidSupplier(b.supplier) }), `cost:${b.id}`);
  if (fee && fee.amount > 0) await postJournal(app, feeEntry(date, fee.amount, fee.currency, ref), `fee:${b.id}`);
  if (!(await emailed())) await sendBookingEmail(app, b, 'confirmed', invoice?.number);
}

// ---------------- journal ----------------

export async function postJournal(app: AppContext, e: JournalEntry, sourceKey: string | null, userId?: string, reverses?: string): Promise<string | null> {
  assertBalanced(e);
  if (sourceKey && (await app.db.first('SELECT id FROM journal_entries WHERE source_key=?', sourceKey))) return null;
  const id = shortId('je');
  try {
    await app.db.batch([
      { sql: 'INSERT INTO journal_entries(id,date,kind,memo,booking_id,invoice_id,source_key,reverses,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', params: [id, e.date, e.kind, e.memo.slice(0, 300), e.booking_id ?? null, e.invoice_id ?? null, sourceKey, reverses ?? null, userId ?? 'system', now()] },
      ...e.lines.map((l, i) => ({ sql: 'INSERT INTO journal_lines(entry_id,line,account,debit,credit,currency,memo,date) VALUES(?,?,?,?,?,?,?,?)', params: [id, i + 1, l.account, l.debit, l.credit, l.currency, l.memo ?? null, e.date] })),
    ]);
  } catch (err) {
    if (sourceKey && /UNIQUE/i.test(String((err as Error).message))) return null; // another worker posted it
    throw err;
  }
  return id;
}

// ---------------- invoices ----------------

function invoiceLines(b: BookingRow, setup: SellSetup, amount: number, vat: number, what: string): InvoiceLine[] {
  if (setup.vat.showOnInvoice && vat > 0) {
    const travel = Math.min(b.supplier_minor, amount);
    return [
      { description: what, quantity: 1, amount: travel, vat: 0 },
      { description: 'Booking service fee', quantity: 1, amount: amount - travel, vat, vat_rate: setup.vat.rate },
    ];
  }
  return [{ description: what, quantity: 1, amount, vat: 0 }];
}

async function nextNumberedInsert(app: AppContext, kind: 'invoice' | 'credit_note', prefix: string, issuedOn: string, row: { id: string; booking_id: string | null; credits_id: string | null; currency: string; total: number; vat: number; name: string; email: string; doc: InvoiceDoc; by: string }): Promise<string> {
  const year = issuedOn.slice(0, 4);
  const counter = `${kind}:${prefix}:${year}`;
  await app.db.batch([
    { sql: 'INSERT OR IGNORE INTO counters(name,value) VALUES(?,0)', params: [counter] },
    { sql: 'UPDATE counters SET value=value+1 WHERE name=?', params: [counter] },
    {
      sql: `INSERT INTO invoices(id,number,kind,booking_id,credits_id,issued_on,currency,total_minor,vat_minor,customer_name,customer_email,doc,created_by,created_at)
            VALUES(?, ? || '-' || ? || '-' || printf('%06d', (SELECT value FROM counters WHERE name=?)), ?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [row.id, prefix, year, counter, kind, row.booking_id, row.credits_id, issuedOn, row.currency, row.total, row.vat, row.name, row.email, JSON.stringify({ ...row.doc, number: '' }), row.by, now()],
    },
  ]);
  return (await app.db.first<{ number: string }>('SELECT number FROM invoices WHERE id=?', row.id))!.number;
}

export async function issueInvoice(app: AppContext, b: BookingRow, setup: SellSetup, issuedOn: string): Promise<{ id: string; number: string } | null> {
  const existing = await app.db.first<{ id: string; number: string }>("SELECT id, number FROM invoices WHERE booking_id=? AND kind='invoice'", b.id);
  if (existing) return existing;
  const vat = setup.vat.showOnInvoice ? b.vat_minor : 0;
  const doc: InvoiceDoc = {
    kind: 'invoice', number: '', issued_on: issuedOn, currency: b.currency, company: setup.company,
    customer: { name: b.lead_name, email: b.email, phone: b.phone }, booking_ref: b.ref, supplier_ref: b.supplier_ref ?? undefined,
    lines: invoiceLines(b, setup, b.sell_minor, vat, `${b.category === 'hotels' ? 'Hotel stay' : 'Air travel'}: ${b.summary}`),
    total: b.sell_minor, vat_total: vat, paid: { method: 'card', amount: b.sell_minor, on: issuedOn },
    vat_note: setup.vat.note || undefined, footer: setup.invoices.footer || undefined, terms: setup.invoices.terms || undefined,
  };
  checkInvoice(doc);
  const id = shortId('inv');
  try {
    const number = await nextNumberedInsert(app, 'invoice', (b.test_mode ? 'TEST-' : '') + setup.invoices.prefix, issuedOn, { id, booking_id: b.id, credits_id: null, currency: b.currency, total: b.sell_minor, vat, name: b.lead_name, email: b.email, doc, by: 'system' });
    await bookingEvent(app, b.id, 'system', 'invoice', `Invoice ${number} issued`);
    return { id, number };
  } catch (e) {
    if (/UNIQUE/i.test(String((e as Error).message))) return app.db.first("SELECT id, number FROM invoices WHERE booking_id=? AND kind='invoice'", b.id);
    throw e;
  }
}

export async function loadInvoiceDoc(app: AppContext, id: string): Promise<InvoiceDoc | null> {
  const r = await app.db.first<{ number: string; doc: string; voided_at: number | null; test_mode: number | null }>('SELECT i.number, i.doc, i.voided_at, b.test_mode FROM invoices i LEFT JOIN bookings b ON b.id=i.booking_id WHERE i.id=?', id);
  return r ? { ...(JSON.parse(r.doc) as InvoiceDoc), number: r.number, ...(r.test_mode ? { test: true } : {}), ...(r.voided_at ? { voided_on: new Date(r.voided_at).toISOString().slice(0, 10) } : {}) } : null;
}

// ---------------- refunds and cancellations (admin) ----------------

export async function refundedSoFar(app: AppContext, bookingId: string): Promise<number> {
  const r = await app.db.first<{ s: number | null }>("SELECT SUM(amount_minor) AS s FROM payments WHERE booking_id=? AND kind='refund' AND status IN ('succeeded','pending')", bookingId);
  return r?.s ?? 0;
}

/** Refund the customer (part or all of the captured amount), with a credit note and journal entry. `seen`: the refunds the staff member's screen showed. */
export async function refundCustomer(app: AppContext, b: BookingRow, amount: number, reason: string, user: { id: string; email: string }, seen?: number): Promise<{ refund_id: string; credit_note: string }> {
  if (b.pay_mode === 'supplier') { const { name } = payee(b.supplier); throw new CheckoutError(`The customer paid ${name}, not GraceLink: cancelling with the supplier refunds the card. For anything else, contact ${name} support.`); }
  if (b.status !== 'confirmed' && b.status !== 'cancelled' && b.status !== 'needs_attention') throw new CheckoutError('Only paid bookings can be refunded');
  const charge = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id);
  if (charge?.status !== 'captured') throw new CheckoutError('This booking has no captured payment to refund');
  const done = await refundedSoFar(app, b.id);
  if (seen !== undefined && seen !== done) throw new CheckoutError('A refund was recorded on this booking since you opened it. Reload the page before refunding again.', 409, 'stale');
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > b.sell_minor - done) throw new CheckoutError(`Refund must be between 0.01 and ${fromMinor(b.sell_minor - done, b.currency)} ${b.currency}`);
  const n = (await app.db.first<{ c: number }>("SELECT COUNT(*) AS c FROM payments WHERE booking_id=? AND kind='refund'", b.id))!.c + 1;
  let refund: StripeRefund;
  try {
    // the metadata lets the webhook finish the bookkeeping if this request dies half way
    refund = await stripe<StripeRefund>(app, 'POST', '/v1/refunds', { payment_intent: b.stripe_payment_intent, amount, reason: 'requested_by_customer', metadata: { booking_id: b.id, ref: b.ref, note: reason.slice(0, 300), by: user.id } }, `refund-${b.id}-${n}-${amount}`, !!b.test_mode);
  } catch (e) {
    if (e instanceof StripeUnknownError) throw new CheckoutError('Stripe did not answer, so the refund may or may not have been made. Wait a minute and reload this booking before trying again.', 503, 'unknown');
    throw e;
  }
  // a double-click sends the same idempotency key: Stripe returns the same refund, recorded once
  const { credit_note } = await recordRefund(app, b, { ...refund, amount }, reason, user);
  if (!credit_note) throw new CheckoutError('Stripe could not make this refund. Nothing was returned to the customer.', 409, 'refund_failed');
  await app.db.run("UPDATE payments SET handled_at=? WHERE booking_id=? AND kind='refund' AND status='failed' AND handled_at IS NULL", now(), b.id);
  return { refund_id: refund.id, credit_note };
}

export interface StripeRefund { id: string; status: string | null; amount: number; currency?: string; payment_intent?: string | null; metadata?: Record<string, string> }

const STRIPE_REFUND_ID = /^[a-z]{2,6}_[A-Za-z0-9_]{4,80}$/;
const refundState = (s: string | null | undefined) => (s === 'succeeded' ? 'succeeded' : s === 'failed' || s === 'canceled' ? 'failed' : 'pending');

/**
 * Put a Stripe refund in the books: payment row, credit note, journal entry. Every step is keyed on the
 * refund id, so the admin action, the webhook and the scheduled job can all run it, in any order, and it
 * is recorded once. A refund that already failed gets no credit note.
 */
async function recordRefund(app: AppContext, b: BookingRow, r: StripeRefund, reason: string, by: { id: string; email: string }): Promise<{ credit_note: string | null }> {
  if (!(await app.db.first("SELECT id FROM payments WHERE provider_ref=? AND kind='refund'", r.id))) {
    await app.db.run('INSERT OR IGNORE INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,provider_ref,reason,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      `pay_${r.id}`, b.id, 'stripe', 'refund', refundState(r.status), r.amount, b.currency, r.id, reason.slice(0, 300), by.email, now(), now());
  }
  const row = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE provider_ref=? AND kind='refund'", r.id);
  const booked = await app.db.first<{ number: string }>('SELECT i.number FROM journal_entries j JOIN invoices i ON i.id=j.invoice_id WHERE j.source_key=?', `refund:${r.id}`);
  if (booked) return { credit_note: booked.number };
  if (row?.status === 'failed') return { credit_note: null };

  const setup = await getSellSetup(app.db);
  const date = new Date().toISOString().slice(0, 10);
  const vatBack = b.sell_minor > 0 ? Math.round((b.vat_minor * r.amount) / b.sell_minor) : 0;
  const inv = await app.db.first<{ id: string; number: string }>("SELECT id, number FROM invoices WHERE booking_id=? AND kind='invoice'", b.id);
  const shownVat = setup.vat.showOnInvoice ? vatBack : 0;
  const doc: InvoiceDoc = {
    kind: 'credit_note', number: '', issued_on: date, currency: b.currency, company: setup.company,
    customer: { name: b.lead_name, email: b.email, phone: b.phone }, booking_ref: b.ref, supplier_ref: b.supplier_ref ?? undefined, credits: inv?.number,
    lines: [{ description: `Refund: ${reason || b.summary}`, quantity: 1, amount: r.amount, vat: shownVat, ...(shownVat ? { vat_rate: setup.vat.rate } : {}) }],
    total: r.amount, vat_total: shownVat, paid: { method: 'refund to card', amount: r.amount, on: date },
    vat_note: setup.vat.note || undefined, footer: setup.invoices.footer || undefined,
  };
  checkInvoice(doc);
  const cnId = `inv_${r.id}`;
  const existing = () => app.db.first<{ number: string }>('SELECT number FROM invoices WHERE id=?', cnId);
  let number = (await existing())?.number;
  if (!number) {
    try {
      number = await nextNumberedInsert(app, 'credit_note', (b.test_mode ? 'TEST-' : '') + setup.invoices.creditPrefix, date, { id: cnId, booking_id: b.id, credits_id: inv?.id ?? null, currency: b.currency, total: r.amount, vat: shownVat, name: b.lead_name, email: b.email, doc, by: by.email });
    } catch (e) {
      number = (await existing())?.number; // another worker issued it
      if (!number) throw e;
    }
  }
  const posted = await postJournal(app, refundEntry(date, r.amount, vatBack, b.currency, { booking_id: b.id, invoice_id: cnId, memo: `Refund ${b.ref}` }), `refund:${r.id}`, by.id);
  if (posted) await bookingEvent(app, b.id, by.email, 'payment', `Refunded ${fromMinor(r.amount, b.currency)} ${b.currency} (credit note ${number})`, { refund_id: r.id });
  return { credit_note: number };
}

/** The refund did not reach the customer: mark its credit note void and reverse its journal entry (once). */
async function undoRefund(app: AppContext, b: BookingRow, refundId: string) {
  const je = await app.db.first<{ id: string; invoice_id: string | null }>('SELECT id, invoice_id FROM journal_entries WHERE source_key=?', `refund:${refundId}`);
  await app.db.run("UPDATE invoices SET voided_at=? WHERE id IN (?,?) AND kind='credit_note' AND voided_at IS NULL", now(), `inv_${refundId}`, je?.invoice_id ?? '');
  if (!je) return;
  const lines = await app.db.all<{ account: string; debit: number; credit: number; currency: string }>('SELECT account, debit, credit, currency FROM journal_lines WHERE entry_id=? ORDER BY line', je.id);
  await postJournal(app, {
    date: new Date().toISOString().slice(0, 10), kind: 'refund', memo: `Refund failed ${b.ref}`, booking_id: b.id, invoice_id: je.invoice_id ?? undefined,
    lines: lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit, currency: l.currency, memo: 'Refund failed' })),
  }, `refund_failed:${refundId}`, 'system', je.id);
}

/**
 * A refund event from Stripe: made here, or by hand in the Stripe dashboard, or an older one that
 * settled or failed. Events may arrive more than once and out of order.
 */
export async function applyStripeRefund(app: AppContext, r: StripeRefund): Promise<void> {
  if (!STRIPE_REFUND_ID.test(r.id) || !Number.isSafeInteger(r.amount) || r.amount <= 0) return;
  const known = await app.db.first<{ booking_id: string; status: string }>("SELECT booking_id, status FROM payments WHERE provider_ref=? AND kind='refund'", r.id);
  const b = known ? await getBooking(app, known.booking_id)
    : typeof r.payment_intent === 'string' ? await app.db.first<BookingRow>('SELECT * FROM bookings WHERE stripe_payment_intent=?', r.payment_intent) : null;
  if (!b) return; // a Stripe payment that is not a booking here
  if (!known) {
    // Stripe also reports a released card hold as a refund: only money that was really taken can be refunded
    const charge = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id);
    if (charge?.status !== 'captured') return;
    if (String(r.currency).toUpperCase() !== b.currency) {
      await bookingEvent(app, b.id, 'stripe', 'payment', `Refund ${r.id} is in ${String(r.currency).toUpperCase().slice(0, 3)}, not ${b.currency}: record it by hand under Accounting`);
      return;
    }
  }
  const state = refundState(r.status);
  const ours = r.metadata?.booking_id === b.id;
  const staff = ours && r.metadata?.by ? await app.db.first<{ id: string; email: string }>('SELECT id, email FROM users WHERE id=?', r.metadata.by) : null;
  await recordRefund(app, b, r, (ours && r.metadata?.note) || 'Refunded in the Stripe dashboard', staff ?? { id: 'stripe', email: 'stripe' });
  // "failed" is final; a late "pending" never undoes "succeeded"
  const moved = await app.db.run("UPDATE payments SET status=?, updated_at=? WHERE provider_ref=? AND kind='refund' AND status<>? AND status<>'failed' AND NOT (status='succeeded' AND ?='pending')", state, now(), r.id, state, state);
  if (state === 'failed') {
    await undoRefund(app, b, r.id);
    if (moved.changes || !known) await bookingEvent(app, b.id, 'stripe', 'payment', `Refund of ${fromMinor(r.amount, b.currency)} ${b.currency} FAILED: the money did not reach the customer. Its credit note is void.`, { refund_id: r.id });
  } else if (moved.changes) await bookingEvent(app, b.id, 'stripe', 'payment', `Refund ${r.id} is ${state}`);
}

/** A payment the supplier took is refunded by the supplier, straight to the customer's card. */
const refundOwner = (b: BookingRow, q: CancelQuote): CancelQuote => (b.pay_mode === 'supplier' ? { ...q, refund_to: 'customer' } : q);

/** Books for a cancelled booking that was paid to the supplier: its refund to the customer, and the lost commission. */
async function recordSupplierRefund(app: AppContext, b: BookingRow, refundMinor: number, currency: string, by: string) {
  const date = new Date().toISOString().slice(0, 10);
  const key = `supplier-refund-${b.id}`;
  if (refundMinor > 0 && currency === b.currency && !(await app.db.first('SELECT 1 AS x FROM payments WHERE provider_ref=?', key))) {
    await app.db.run('INSERT INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,provider_ref,reason,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      shortId('pay'), b.id, payee(b.supplier).id, 'refund', 'succeeded', Math.min(refundMinor, b.sell_minor), b.currency, key, `Refunded to the customer by ${payee(b.supplier).name}`, by, now(), now());
  }
  if (b.commission_minor && (await app.db.first('SELECT 1 AS x FROM journal_entries WHERE source_key=?', `sale:${b.id}`))) {
    await postJournal(app, commissionEntry(date, b.commission_minor, b.currency, { booking_id: b.id, memo: `Commission cancelled ${b.ref}` }, true), `commission_back:${b.id}`);
    await bookingEvent(app, b.id, 'system', 'supplier', `Commission taken out of the books. If ${payee(b.supplier).name} still pays part of it, add that under Accounting.`);
  }
}

export async function quoteSupplierCancel(app: AppContext, b: BookingRow): Promise<CancelQuote> {
  if (!b.supplier_order_id) throw new CheckoutError('There is no supplier booking to cancel');
  const sup = await supplierFor(app, b.connector_id);
  try { return refundOwner(b, await sup.adapter.quoteCancel(b.supplier_order_id, sup.ctx)); }
  catch (e) { throw new CheckoutError((e as Error).message, 409, 'supplier'); }
  finally { sup.flush(); }
}

export async function confirmSupplierCancel(app: AppContext, b: BookingRow, quoteId: string, user: { id: string; email: string }): Promise<CancelQuote> {
  if (!b.supplier_order_id) throw new CheckoutError('There is no supplier booking to cancel');
  const sup = await supplierFor(app, b.connector_id);
  let q: CancelQuote;
  try { q = refundOwner(b, await sup.adapter.confirmCancel(quoteId, b.supplier_order_id, sup.ctx)); }
  catch (e) {
    if (e instanceof UnknownOutcomeError) await bookingEvent(app, b.id, user.email, 'supplier', `Cancellation outcome unknown: ${e.message}`);
    throw new CheckoutError((e as Error).message, 409, 'supplier');
  } finally { sup.flush(); }
  const date = new Date().toISOString().slice(0, 10);
  if (q.pending) {
    await bookingEvent(app, b.id, user.email, 'supplier', `Cancellation requested; the ${who(b.category)} has not confirmed it yet. Refresh the booking later to see the result.`);
    return q;
  }
  const charge = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id);
  if (charge?.status === 'authorized') {
    // the customer was never charged and no cost was posted: free the card instead of leaving it on hold
    const lost = b.supplier_minor - q.refund_minor;
    await bookingEvent(app, b.id, user.email, 'supplier', `${cap(who(b.category))} booking cancelled before the customer was charged${lost > 0 && b.pay_mode === 'own' ? `; the supplier keeps ${fromMinor(lost, b.supplier_currency)} ${b.supplier_currency}: record this cost under Accounting` : ''}`);
    await releaseAndFail(app, b, 'Cancelled with the supplier before payment was taken', user.email);
    return q;
  }
  if (b.pay_mode === 'supplier') await recordSupplierRefund(app, b, q.refund_minor, q.currency || b.currency, user.email);
  if (q.refund_minor > 0 && (q.refund_to === 'balance' || q.refund_to === 'account')) {
    await postJournal(app, supplierRefundEntry(date, q.refund_minor, q.currency, { booking_id: b.id, memo: `Supplier refund ${b.ref}`, prepaid: q.refund_to === 'balance' }), `supplier_refund:${b.supplier_order_id}`, user.id);
  }
  await bookingEvent(app, b.id, user.email, 'supplier', `${cap(who(b.category))} booking cancelled; supplier refund ${fromMinor(q.refund_minor, q.currency || b.supplier_currency)} ${q.currency} to ${q.refund_to || 'n/a'}`);
  if (b.status === 'confirmed' || b.status === 'needs_attention') await moveBooking(app, b, 'cancelled', { cancelled_at: now() }, user.email);
  return q;
}

/** Re-read the supplier's order (tickets, cancellation) after a change made outside GraceLink. */
export async function syncSupplierOrder(app: AppContext, b: BookingRow, user: { id: string; email: string }) {
  if (!b.supplier_order_id) throw new CheckoutError('There is no supplier booking to sync');
  const sup = await supplierFor(app, b.connector_id);
  try {
    if (!(await mayAsk(app, b, sup.adapter))) throw tooSoon(b);
    const o = await sup.adapter.getOrder(b.supplier_order_id, sup.ctx);
    await app.db.run('UPDATE bookings SET supplier_ref=?, tickets=?, voucher=COALESCE(?,voucher), updated_at=? WHERE id=?', o.booking_reference || b.supplier_ref, JSON.stringify(o.tickets.map((t) => ({ number: t.number, passenger: t.passenger_index }))), o.voucher ? JSON.stringify(o.voucher) : null, now(), b.id);
    await bookingEvent(app, b.id, user.email, 'supplier', `Synced with the ${who(b.category)}: ${o.cancelled ? 'cancelled' : o.pending ? 'not confirmed yet' : 'confirmed'}${o.tickets.length ? `, ${o.tickets.length} ticket(s)` : ''}`);
    if (o.cancelled && b.status === 'confirmed') {
      // cancelled at the supplier (a request that was still open, or done outside GraceLink)
      if (b.pay_mode === 'supplier') {
        await recordSupplierRefund(app, b, o.refund_minor ?? 0, o.refund_currency || b.currency, user.email);
        if (o.refund_minor == null) await bookingEvent(app, b.id, user.email, 'supplier', `${payee(b.supplier).name} did not report the refund amount. ${b.category === 'tours' ? 'Its customer service can tell you.' : `See the booking in the ${payee(b.supplier).name} dashboard.`}`);
      } else if (o.refund_minor && o.refund_currency) {
        await postJournal(app, supplierRefundEntry(new Date().toISOString().slice(0, 10), o.refund_minor, o.refund_currency, { booking_id: b.id, memo: `Supplier refund ${b.ref}`, prepaid: isPrepaidSupplier(b.supplier) }), `supplier_refund:${b.supplier_order_id}`, user.id);
        await bookingEvent(app, b.id, user.email, 'supplier', `Supplier refund ${fromMinor(o.refund_minor, o.refund_currency)} ${o.refund_currency} recorded. Check that it came back as money and not as an airline voucher.`);
      } else await bookingEvent(app, b.id, user.email, 'supplier', 'The supplier did not report a refund amount. If money comes back, record it under Accounting.');
      await moveBooking(app, b, 'cancelled', { cancelled_at: now() }, user.email, 'cancelled at the supplier');
    }
    return o;
  } catch (e) { throw e instanceof CheckoutError ? e : new CheckoutError((e as Error).message, 409, 'supplier'); }
  finally { sup.flush(); }
}

/** needs_attention resolved by a person who found the order at the supplier: record it, then capture. */
export async function attachOrderAndCapture(app: AppContext, b: BookingRow, orderId: string, user: { email: string }) {
  if (b.status !== 'needs_attention') throw new CheckoutError('Only bookings that need attention can be completed this way');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(orderId)) throw new CheckoutError('Invalid order id');
  const sup = await supplierFor(app, b.connector_id);
  let o;
  if (!(await mayAsk(app, b, sup.adapter))) throw tooSoon(b);
  try { o = await sup.adapter.getOrder(orderId, sup.ctx); }
  catch (e) { throw new CheckoutError(`The supplier does not know this order: ${(e as Error).message}`, 409, 'supplier'); }
  finally { sup.flush(); }
  if (o.cancelled) throw new CheckoutError('That order is cancelled at the supplier', 409, 'supplier');
  if (o.pending) throw new CheckoutError(`The ${who(b.category)} has not confirmed that order yet`, 409, 'supplier');
  await saveOrder(app, b, o);
  await bookingEvent(app, b.id, user.email, 'supplier', `Supplier order ${o.order_id} attached by staff`);
  const charge = await app.db.first<{ status: string }>("SELECT status FROM payments WHERE booking_id=? AND kind='charge'", b.id);
  if (charge?.status === 'captured') return moveBooking(app, b, 'confirmed', { confirmed_at: now(), error: null }, user.email).then(async (ok) => { if (ok) await finalizeConfirmed(app, b); return ok; });
  return captureAndConfirm(app, b, user.email);
}

/** needs_attention with no ticket: release the card authorisation and close the booking. */
export async function releaseAuthorization(app: AppContext, b: BookingRow, user: { email: string }) {
  if (b.status !== 'needs_attention') throw new CheckoutError('Only bookings that need attention can be released');
  if (b.supplier_order_id) throw new CheckoutError('This booking has a supplier order: cancel it with the supplier first');
  await releaseAndFail(app, b, `Released by staff: ${b.category === 'hotels' ? 'no room was booked' : b.category === 'tours' ? 'no tour was booked' : 'no ticket was issued'}`, user.email);
}

// ---------------- customer view ----------------

export async function checkAccess(b: BookingRow, token?: string | null, email?: string | null): Promise<boolean> {
  if (token && timingSafeEqual(await sha256Hex(token), b.access_hash)) return true;
  return !!email && timingSafeEqual(email.trim().toLowerCase(), b.email);
}

const OTHER_STATUS_TEXT: Record<string, Partial<Record<BookingStatus, string>>> = {
  hotels: { authorized: 'Payment received, booking your room', booking: 'Booking your room' },
  tours: { authorized: 'Card received, booking your tour', booking: 'Waiting for the tour operator to confirm' },
};
const STATUS_TEXT: Record<BookingStatus, string> = {
  awaiting_payment: 'Waiting for payment',
  authorized: 'Payment received, issuing your ticket',
  booking: 'Issuing your ticket',
  confirmed: 'Confirmed',
  failed: 'Not booked',
  expired: 'Payment time ran out',
  cancelled: 'Cancelled',
  needs_attention: 'Our team is checking your booking',
};

/** Only a booking that was made has a confirmation to download; a cancelled one says so on the paper. */
export const hasConfirmation = (b: Pick<BookingRow, 'status' | 'confirmed_at'>) => !!b.confirmed_at && (b.status === 'confirmed' || b.status === 'cancelled');

export async function publicBooking(app: AppContext, b: BookingRow) {
  const tickets: { number: string; passenger: number }[] = b.tickets ? JSON.parse(b.tickets) : [];
  let passengers: { name: string; type: string; tickets: string[] }[] = [];
  let pickup: string | undefined;
  try {
    const people = await readPeople(app, b);
    if (!Array.isArray(people)) { passengers = [{ name: `${people.booker.given_name} ${people.booker.family_name}`, type: 'booker', tickets: [] }]; pickup = people.pickup; }
    else passengers = people.map((p, i) => ({ name: `${p.title.toUpperCase()} ${p.given_name} ${p.family_name}`, type: p.type, tickets: tickets.filter((t) => t.passenger === i).map((t) => t.number) }));
  } catch { /* erased after the retention period */ }
  const invoice = b.status === 'confirmed' || b.status === 'cancelled' ? await app.db.first<{ id: string; number: string }>("SELECT id, number FROM invoices WHERE booking_id=? AND kind='invoice'", b.id) : null;
  // a restricted ticket only goes to the customer's email address, sent by the supplier
  const voucher = b.voucher && b.status === 'confirmed' ? (JSON.parse(b.voucher) as SupplierVoucher) : null;
  const offer = JSON.parse(b.offer);
  return {
    ref: b.ref, category: b.category, status: b.status, status_text: OTHER_STATUS_TEXT[b.category]?.[b.status] || STATUS_TEXT[b.status], summary: b.summary, offer, ...(b.category === 'flights' ? { airlines: airlineLooks([offer]) } : {}),
    total: { amount_minor: b.sell_minor, currency: b.currency }, airline_ref: b.status === 'confirmed' ? b.supplier_ref : null,
    passengers, conditions: b.conditions ? JSON.parse(b.conditions) : [], test_mode: !!b.test_mode, created_at: b.created_at,
    invoice: invoice ? { number: invoice.number } : null, has_pdf: hasConfirmation(b), ...(b.pay_mode === 'supplier' ? { paid_to_supplier: true } : {}),
    ...(voucher ? { voucher: voucher.restricted ? { by_email: true } : { url: voucher.url, format: voucher.format } } : {}), ...(pickup ? { pickup } : {}),
    ...(b.status === 'failed' && b.category === 'tours' && publicReason(b) ? { reason: publicReason(b) } : {}),
  };
}

// ---------------- email ----------------

const escHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const EMAIL_NAME = { confirmed: 'Confirmation', failed: 'Failure notice', pending: 'Waiting notice' };

/** Why a tour was not booked, unless that is about GraceLink's own set-up. Viator does not allow its name on partner pages. */
export const publicReason = (b: Pick<BookingRow, 'error'>) => (b.error && !/viator|admin|staff/i.test(b.error) ? b.error : '');

/** Tours: the tour partner is the seller, sends the ticket and may write to the customer itself. */
function tourEmail(b: BookingRow, kind: 'confirmed' | 'failed' | 'pending', total: string, link: string): string[] {
  const see = `View your booking: ${link} (use the email address you booked with).`;
  if (kind === 'failed') return [`We could not complete your booking ${b.summary}.`, publicReason(b) ? `Reason: ${publicReason(b)}` : '', notCharged(b), 'If you need help, reply to this email or contact us on WhatsApp.'];
  if (kind === 'pending') return [`We sent your booking to the tour operator: ${b.summary}.`, 'It still has to be confirmed. That usually takes a few hours and can take up to 72 hours. Please do not book again in the meantime.', `Your card is charged ${total} only when the tour is confirmed.`, see];
  return [`Your tour is booked: ${b.summary}.`, `Booking reference: ${b.supplier_ref || b.ref}.`, `Total paid: ${total} (the card payment was taken by our tour partner, which sells this tour).`, 'Your ticket comes in a separate email from the tour partner. The tour operator may contact you about your booking.', see];
}

export async function sendBookingEmail(app: AppContext, b: BookingRow, kind: 'confirmed' | 'failed' | 'pending', invoiceNumber?: string) {
  const binding = app.env.EMAIL;
  const from = app.env.EMAIL_FROM;
  if (!binding || !from) { await bookingEvent(app, b.id, 'system', 'email', `${EMAIL_NAME[kind]} not sent: email sending is not set up or its settings are incomplete`); return; }
  const link = `${siteUrl(app)}/booking/?ref=${b.ref}`;
  const total = `${fromMinor(b.sell_minor, b.currency)} ${b.currency}`;
  const subject = kind === 'pending' ? `Your booking ${b.ref} is waiting for confirmation` : kind === 'confirmed' ? `Your booking ${b.ref} is confirmed` : `Your booking ${b.ref} could not be completed`;
  const lines = b.category === 'tours' ? tourEmail(b, kind, total, link) : kind === 'confirmed'
    ? [`Your ${b.category === 'hotels' ? 'hotel' : 'flight'} is booked: ${b.summary}.`, `${b.category === 'hotels' ? 'Hotel confirmation number' : 'Airline booking reference'}: ${b.supplier_ref || 'see your booking page'}.`, `Total paid: ${total}${b.pay_mode === 'supplier' ? ' (the card payment was taken by our booking partner LiteAPI)' : ''}.${invoiceNumber ? ` Invoice ${invoiceNumber}.` : ''}`, `View your booking: ${link} (use the email address you booked with).`]
    : [`We could not complete your booking ${b.summary}.`, b.pay_mode === 'supplier' ? notCharged(b) : `Your card was not charged; the hold on your card has been released.`, b.error ? `Reason: ${b.error}` : '', `If you need help, reply to this email or contact us on WhatsApp.`];
  const text = ['GraceLink Travel', '', ...lines.filter(Boolean), '', 'GraceLink Travel & Tourism'].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;color:#141a2e"><h2 style="color:#0e1735">GraceLink Travel</h2>${lines.filter(Boolean).map((l) => `<p>${escHtml(l)}</p>`).join('')}<p style="color:#5d6578;font-size:12px">GraceLink Travel &amp; Tourism</p></div>`;
  // Persist before delivery so a process restart does not lose the notice.
  await app.db.run('INSERT OR IGNORE INTO mail_retries(booking_id,kind,due_at) VALUES(?,?,?)', b.id, kind, now() + 900_000);
  try {
    await binding.send({ from: { email: from, name: 'GraceLink Travel' }, to: b.email, subject, text, html });
  } catch (e) {
    const why = String((e as Error)?.message || e).replace(/\s+/g, ' ').slice(0, 200);
    await bookingEvent(app, b.id, 'system', 'email', `${EMAIL_NAME[kind]} could not be delivered to ${b.email}: ${why}`);
    return;
  }
  await app.db.run('DELETE FROM mail_retries WHERE booking_id=? AND kind=?', b.id, kind);
  await bookingEvent(app, b.id, 'system', 'email', `${EMAIL_NAME[kind]} sent`);
}

// ---------------- scheduled work ----------------

export async function retryMail(app: AppContext) {
  if (!app.env.EMAIL || !app.env.EMAIL_FROM) return;
  const t = now();
  const rows = await app.db.all<{ booking_id: string; kind: keyof typeof EMAIL_NAME }>(
    'SELECT booking_id,kind FROM mail_retries WHERE due_at<=? AND attempts<4 ORDER BY due_at LIMIT 10', t);
  for (const { booking_id: id, kind } of rows) {
    const claim = await app.db.run('UPDATE mail_retries SET attempts=attempts+1,due_at=? WHERE booking_id=? AND kind=? AND due_at<=? AND attempts<4', t + 900_000, id, kind, t);
    if (!claim.changes) continue;
    const b = await getBooking(app, id);
    if (!b || b.status !== (kind === 'pending' ? 'booking' : kind)) {
      await app.db.run('DELETE FROM mail_retries WHERE booking_id=? AND kind=?', id, kind);
      continue;
    }
    const invoice = await app.db.first<{ number: string }>("SELECT number FROM invoices WHERE booking_id=? AND kind='invoice'", id);
    await sendBookingEmail(app, b, kind, invoice?.number);
  }
}

export async function bookingHousekeeping(app: AppContext) {
  const t = now();
  const runEach = async (rows: { id: string }[]) => {
    for (const r of rows) { try { await advanceBooking(app, r.id, 'cron'); } catch (e) { console.error('advanceBooking failed', r.id, e); } }
  };
  // unpaid checkouts past their time, and payments whose webhook never arrived
  await runEach(await app.db.all<{ id: string }>("SELECT id FROM bookings WHERE status='awaiting_payment' AND stripe_session_id IS NOT NULL AND (expires_at<? OR updated_at<?) LIMIT 25", t, t - 3 * 60_000));
  await runEach(await app.db.all<{ id: string }>("SELECT id FROM bookings WHERE status='authorized' AND updated_at<? LIMIT 10", t - 2 * 60_000));
  await app.db.run("UPDATE bookings SET status='failed', updated_at=?, error='Payment page was never opened' WHERE status='awaiting_payment' AND pay_mode='own' AND stripe_session_id IS NULL AND created_at<?", t, t - 60 * 60_000);
  // payments to the supplier that were never finished (any card hold there is released by the supplier)
  await app.db.run("UPDATE bookings SET status='expired', updated_at=? WHERE status='awaiting_payment' AND pay_mode='supplier' AND expires_at<?", t, t);
  // orders the airline or hotel has not confirmed yet
  await runEach(await app.db.all<{ id: string }>("SELECT id FROM bookings WHERE status='booking' AND supplier_order_id IS NOT NULL AND updated_at<? AND (next_check_at IS NULL OR next_check_at<=?) ORDER BY updated_at LIMIT 25", t - 45_000, t));
  // a worker that died mid-order: a person must check the supplier
  for (const b of await app.db.all<BookingRow>("SELECT * FROM bookings WHERE status='booking' AND supplier_order_id IS NULL AND updated_at<? LIMIT 10", t - 15 * 60_000)) {
    // the supplier may have the order although the answer never arrived
    try {
      const sup = await supplierFor(app, b.connector_id);
      let o: SupplierOrder | null = null;
      try { o = sup.adapter.findOrder ? await sup.adapter.findOrder(b.ref, sup.ctx) : null; } finally { sup.flush(); }
      if (o) { await saveOrder(app, b, o); await bookingEvent(app, b.id, 'cron', 'supplier', `Order ${o.order_id} found at the supplier`); continue; }
    } catch (e) { console.error('looking up the order failed', b.id, e); }
    await moveBooking(app, b, 'needs_attention', { error: `Ordering with the ${who(b.category)} did not finish. Check the supplier for an order with this reference.` }, 'cron');
  }
  // confirmed bookings missing their invoice or journal (e.g. a crash after capture)
  for (const b of await app.db.all<BookingRow>("SELECT * FROM bookings WHERE status='confirmed' AND pay_mode='own' AND (NOT EXISTS (SELECT 1 FROM invoices i WHERE i.booking_id=bookings.id AND i.kind='invoice') OR NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='sale:'||bookings.id) OR NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='cost:'||bookings.id) OR (fee_minor>0 AND fee_currency IS NOT NULL AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='fee:'||bookings.id))) LIMIT 10")) {
    try { await finalizeConfirmed(app, b); } catch (e) { console.error('finalize failed', b.id, e); }
  }
  for (const b of await app.db.all<BookingRow>("SELECT * FROM bookings WHERE status='confirmed' AND pay_mode='supplier' AND commission_minor>0 AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='sale:'||bookings.id) LIMIT 10")) {
    try { await finalizeConfirmed(app, b); } catch (e) { console.error('finalize failed', b.id, e); }
  }
  // refunds whose credit note, or whose reversal after a failure, was cut off half way
  for (const r of await app.db.all<{ id: string; status: string; amount: number; booking_id: string; reason: string | null; created_by: string | null }>(`SELECT p.provider_ref AS id, p.status, p.amount_minor AS amount, p.booking_id, p.reason, p.created_by FROM payments p
    WHERE p.kind='refund' AND p.provider='stripe' AND p.updated_at<? AND (
      (p.status<>'failed' AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='refund:'||p.provider_ref))
      OR (p.status='failed' AND EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='refund:'||p.provider_ref) AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_key='refund_failed:'||p.provider_ref))
    ) LIMIT 10`, t - 60_000)) {
    try {
      const b = await getBooking(app, r.booking_id);
      if (b && r.status === 'failed') await undoRefund(app, b, r.id);
      else if (b) await recordRefund(app, b, r, r.reason ?? '', { id: 'system', email: r.created_by ?? 'system' });
    } catch (e) { console.error('refund bookkeeping failed', r.id, e); }
  }
  // personal data retention: passports and birth dates after the trip; everything for bookings that never happened
  const setup = await getSellSetup(app.db);
  const cutoff = new Date(t - setup.checkout.passportRetentionDays * 86400_000).toISOString().slice(0, 10);
  for (const b of await app.db.all<BookingRow>('SELECT * FROM bookings WHERE pii_purged_at IS NULL AND passengers_enc IS NOT NULL AND last_departure IS NOT NULL AND last_departure<? AND status IN (\'confirmed\',\'cancelled\') LIMIT 50', cutoff)) {
    try {
      const people = await readPeople(app, b);
      const names = !Array.isArray(people) ? { tour: 1, booker: people.booker, pax: people.pax, answers: [] } satisfies StoredTour : people.map((p) => ({ type: p.type, title: p.title, given_name: p.given_name, family_name: p.family_name, ...(isGuest(p) ? {} : { gender: p.gender, born_on: '' }), supplier_passenger_id: '' }));
      await app.db.run('UPDATE bookings SET passengers_enc=?, pii_purged_at=? WHERE id=?', await encryptSecret(JSON.stringify(names), app.env.ENCRYPTION_KEY, aad(b.id)), t, b.id);
    } catch (e) { console.error('purge failed', b.id, e); }
  }
  await app.db.run("UPDATE bookings SET passengers_enc=NULL, pii_purged_at=? WHERE pii_purged_at IS NULL AND status IN ('failed','expired') AND updated_at<?", t, t - 30 * 86400_000);
  await app.db.run('DELETE FROM webhook_events WHERE received_at<?', t - 30 * 86400_000);
}
