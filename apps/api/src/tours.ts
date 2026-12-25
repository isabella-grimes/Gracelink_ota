/**
 * Tours sold on GraceLink's own page through a tour supplier (Viator). The search only knows a starting
 * price, so the traveller first picks a date and the group on the tour's page:
 *
 *   details ─► live places and prices for that date and group ─► hold (price fixed for some minutes)
 *           ─► the supplier's own card form in the browser ─► POST /checkout/complete with its payment token
 *           ─► booked, or waiting for the operator (up to 72 hours; see resumeOrder in booking.ts)
 *
 * The supplier is the seller: it charges the card, sends the ticket and refunds. Prices always come from
 * the supplier in this request, never from the browser; the browser's figure is only compared with them.
 */
import {
  checkPax, ContactInputSchema, fromMinor, isTourSupplier, paxTotal, publicOffer, sha256Hex, SupplierRefusedError, tourAnswers, TOUR_BANDS, TOUR_NAME,
  type AdapterContext, type AnswerProblem, type BookedTour, type NormalizedOffer, type SellSetup, type TourAdapter, type TourDetails, type TourHold, type TourLanguage, type TourOption, type TourPax, type TourSlot,
} from '@gracelink/core';
import * as z from 'zod';
import { bookingEvent, CheckoutError, insertBooking, newRef, siteUrl, supplierFor } from './booking';
import type { AppContext } from './platform';
import { loadStoredOffer } from './search';
import { randomToken, shortId } from './security';
import { getSellSetup } from './selling';

const ids = { s: z.string().regex(/^[a-z0-9]{4,40}$/i), o: z.string().regex(/^[a-z0-9]{4,60}$/i) };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s, 'Invalid date');
const pax = z.array(z.object({ band: z.enum(TOUR_BANDS), count: z.number().int().min(0).max(50) })).min(1).max(TOUR_BANDS.length);
const answers = z.record(z.string().regex(/^[A-Z0-9_]{2,60}$/), z.object({ answer: z.string().max(1200), unit: z.string().max(30).optional() }));
const name = z.string().trim().regex(TOUR_NAME, 'Use Latin letters, as on your card or passport');

export const TourAskInput = z.object({ ...ids, date: day, pax });
export const TourBookInput = TourAskInput.extend({
  option: z.string().regex(/^[A-Za-z0-9_.-]{0,60}$/),
  start_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  language: z.object({ type: z.enum(['GUIDE', 'AUDIO', 'WRITTEN']), language: z.string().max(10) }).optional(),
  expected: z.object({ amount_minor: z.number().int().positive(), currency: z.string().regex(/^[A-Z]{3}$/) }),
  booker: z.object({ given_name: name, family_name: name }),
  contact: ContactInputSchema,
  answers: z.object({ booking: answers, travellers: z.array(answers).max(50) }),
  accept_terms: z.literal(true),
  locale: z.enum(['en', 'ar']).default('en'),
});
export type TourBookInputT = z.infer<typeof TourBookInput>;

interface OpenTour { setup: SellSetup; offer: NormalizedOffer; date?: string; adults: number; adapter: TourAdapter; code: string; currency: string; details: TourDetails; ctx: AdapterContext; flush: () => void }

/** The tour behind a search result, with everything needed to ask its supplier. Call `flush` when done. */
async function openTour(app: AppContext, s: string, o: string): Promise<OpenTour> {
  const setup = await getSellSetup(app.db);
  if (!setup.enabled) throw new CheckoutError('Online booking is not available right now.', 503, 'selling_off');
  const stored = await loadStoredOffer(app, s, o);
  const sup = stored?.offer._supplier;
  if (!stored || !sup || stored.offer.category !== 'tours') throw new CheckoutError('This page has expired. Please search again.', 404, 'not_found');
  const currency = sup.supplier_currency;
  if (!setup.checkout.chargeCurrencies.includes(currency)) throw new CheckoutError('This tour cannot be paid online.', 409, 'currency');
  let flush = () => {};
  try {
    const x = await supplierFor(app, sup.connector_id, 25_000);
    flush = x.flush;
    if (!isTourSupplier(x.adapter) || x.adapter.isSandbox?.(x.ctx) !== stored.offer.direct?.test_mode) throw new SupplierRefusedError('This tour cannot be booked here.', 'not_bookable');
    const details = await x.adapter.getTour(sup.supplier_offer_id, x.ctx);
    return { setup, offer: stored.offer, date: stored.query.departDate, adults: stored.query.adults, adapter: x.adapter, code: sup.supplier_offer_id, currency, details, ctx: x.ctx, flush };
  } catch (e) { flush(); throw supplierProblem(e); }
}

function supplierProblem(e: unknown): CheckoutError {
  if (e instanceof CheckoutError) return e;
  if (e instanceof SupplierRefusedError) return new CheckoutError(e.message, 409, e.code || 'refused');
  console.error('tour supplier failed', (e as Error).message);
  return new CheckoutError('We could not reach the tour operator\'s system. Please try again in a moment.', 503, 'supplier_unavailable');
}

export interface TourPage { tour: TourDetails; currency: string; from: number; date?: string; adults: number; test_mode: boolean; terms_url: string }

/** Everything the tour's page shows before a date is chosen. */
export async function tourPage(app: AppContext, s: string, o: string): Promise<TourPage> {
  const t = await openTour(app, s, o);
  t.flush();
  return { tour: t.details, currency: t.currency, from: t.offer.price, date: t.date, adults: t.adults, test_mode: !!t.offer.direct?.test_mode, terms_url: t.setup.checkout.termsUrl };
}

const inDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

function checkAsk(details: TourDetails, date: string, people: TourPax[]) {
  // yesterday in UTC can still be today where the customer is; the supplier decides about the last hours
  if (date < inDays(-1) || date > inDays(750)) throw new CheckoutError('Choose a date from today.', 422, 'date');
  const problem = checkPax(details, people);
  if (problem) throw new CheckoutError('This tour cannot be booked for these travellers.', 422, 'pax', { pax: problem });
}

export async function tourAvailability(app: AppContext, q: z.infer<typeof TourAskInput>): Promise<{ slots: TourSlot[]; currency: string }> {
  const t = await openTour(app, q.s, q.o);
  try {
    checkAsk(t.details, q.date, q.pax);
    return { slots: known(t.details, await t.adapter.checkTour({ code: t.code, date: q.date, pax: q.pax, currency: t.currency }, t.ctx)), currency: t.currency };
  } catch (e) { throw supplierProblem(e); } finally { t.flush(); }
}

/** Only start times of options the page can describe. */
const known = (d: TourDetails, slots: TourSlot[]) => slots.filter((s) => (d.options.length ? d.options.some((o) => o.code === s.option) : true));

function languageOf(d: TourDetails, option: TourOption | undefined, want: TourBookInputT['language']): TourLanguage | undefined {
  const all = option?.languages.length ? option.languages : d.options.length ? [] : d.languages;
  if (!all.length) return undefined;
  const found = all.find((l) => l.type === want?.type && l.language === want?.language) ?? (all.length === 1 ? all[0] : undefined);
  if (!found) throw new CheckoutError('Choose the language of the tour.', 422, 'language');
  return found;
}

const shortDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export interface TourCheckout { ref: string; token: string; pay: { kind: 'viator'; session_token: string; amount_minor: number; currency: string; valid_until: number } }

/** Checks everything again, holds the tour for this customer and prepares the supplier's card form. */
export async function startTourCheckout(app: AppContext, input: TourBookInputT, origin: string): Promise<TourCheckout> {
  const t = await openTour(app, input.s, input.o);
  try {
    const d = t.details;
    const people = input.pax.filter((p) => p.count > 0);
    checkAsk(d, input.date, people);
    const option = d.options.find((o) => o.code === input.option);
    if (d.options.length ? !option : input.option) throw new CheckoutError('Choose one of the options.', 422, 'option');
    const language = languageOf(d, option, input.language);
    const checked = tourAnswers(d, input.option, people, input.date, input.answers);
    if (checked.problems.length) throw new CheckoutError('Please check the details of the travellers.', 422, 'answers', { problems: checked.problems satisfies AnswerProblem[] });

    const slots = known(d, await t.adapter.checkTour({ code: t.code, date: input.date, pax: people, currency: t.currency }, t.ctx));
    const slot = slots.find((x) => x.option === input.option && x.start_time === input.start_time);
    if (!slot?.available || !slot.amount_minor) throw new CheckoutError('This start time has just been taken. Please choose another one.', 409, 'slot_gone', { slots, currency: t.currency });
    const changed = (amount: number) => new CheckoutError('The price has changed. Please check the new price.', 409, 'price_changed', { slots: slots.map((x) => (x === slot ? { ...x, amount_minor: amount } : x)), currency: t.currency });
    if (slot.amount_minor !== input.expected.amount_minor || t.currency !== input.expected.currency) throw changed(slot.amount_minor);

    const id = shortId('bk'), ref = newRef(), token = randomToken(24);
    const { ctx, flush } = await supplierFor(app, t.offer._supplier!.connector_id);
    let hold: TourHold;
    try { hold = await t.adapter.holdTour({ code: t.code, option: input.option, start_time: input.start_time, date: input.date, pax: people, currency: t.currency, reference: ref, origin }, ctx); }
    finally { flush(); }
    if (hold.amount_minor !== slot.amount_minor) throw changed(hold.amount_minor);

    const place = checked.answers.find((a) => a.question === 'PICKUP_POINT');
    const pickup = place && (place.unit === 'FREETEXT' ? place.answer : (option?.pickup ?? d.pickup).places.find((p) => p.ref === place.answer)?.name);
    const count = paxTotal(people);
    const booked: BookedTour = {
      code: d.code, date: input.date, ...(input.start_time ? { start_time: input.start_time } : {}), option: input.option, ...(option ? { option_title: option.title } : {}), pax: people,
      ...(language ? { language: { type: language.type, language: language.language } } : {}), start: d.start, ...(slot.extras ? { extras: slot.extras } : {}), ticket: d.ticket, ...(d.operator ? { operator: d.operator } : {}), confirmation: d.confirmation,
    };
    const { alternatives: _a, display_price: _p, display_currency: _c, price_basis: _b, ...offer } = publicOffer(t.offer);
    const cost = Math.max(0, hold.amount_minor - (hold.commission_minor ?? 0));
    const days = Math.ceil((d.duration.max ?? d.duration.minutes ?? 0) / 1440);
    await insertBooking(app, {
      id, ref, status: 'awaiting_payment', category: 'tours', connector_id: t.adapter.id, supplier: t.adapter.supplier, test_mode: t.offer.direct?.test_mode ? 1 : 0,
      search_id: input.s, offer_id: input.o, supplier_offer_id: t.code, offer: JSON.stringify({ ...offer, price: Number(fromMinor(hold.amount_minor, t.currency)), currency: t.currency, tour: booked }),
      summary: `${d.title.slice(0, 110)} · ${shortDate(input.date)}${input.start_time ? ` ${input.start_time}` : ''} · ${count} traveller${count > 1 ? 's' : ''}`, passenger_count: count,
      lead_name: `${input.booker.given_name} ${input.booker.family_name}`.slice(0, 120), email: input.contact.email, phone: input.contact.phone,
      currency: t.currency, sell_minor: hold.amount_minor, supplier_minor: cost, supplier_currency: t.currency, markup_minor: hold.amount_minor - cost, vat_minor: 0, access_hash: await sha256Hex(token),
      conditions: JSON.stringify([
        d.cancellation.text, ...(d.cancellation.weather ? ['This tour needs good weather. If it is cancelled because of poor weather, you are offered another date or a full refund.'] : []),
        ...(d.cancellation.travellers ? ['This tour needs a minimum number of travellers. If it is cancelled because there are too few, you are offered another date or a full refund.'] : []),
      ].filter(Boolean)),
      first_departure: input.date, last_departure: new Date(Date.parse(input.date) + days * 86400_000).toISOString().slice(0, 10), expires_at: hold.valid_until,
      pay_mode: 'supplier', pay_session: JSON.stringify({ prebook_id: hold.cart_ref, transaction_id: hold.booking_ref, valid_until: hold.valid_until }), commission_minor: hold.commission_minor,
    }, { tour: 1, booker: input.booker, pax: people, answers: checked.answers, ...(language ? { language } : {}), ...(pickup ? { pickup: pickup.slice(0, 300) } : {}) });
    await bookingEvent(app, id, 'customer', 'status', `Checkout started (${fromMinor(hold.amount_minor, t.currency)} ${t.currency}, paid to Viator)`);
    return { ref, token, pay: { kind: 'viator', session_token: hold.session_token, amount_minor: hold.amount_minor, currency: t.currency, valid_until: hold.valid_until } };
  } catch (e) { throw supplierProblem(e); } finally { t.flush(); }
}

/** The page the customer is on, for the supplier's card form: the site itself or one of its configured addresses. */
export function pageOrigin(app: AppContext, header: string | undefined): string {
  const site = new URL(siteUrl(app)).origin;
  const allowed = [site, ...(app.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)];
  return header && allowed.includes(header) ? header : site;
}
