/** Public checkout for directly sold offers, the customer's booking page, and the Stripe webhook. */
import { checkoutAttempt } from './checkout-attempt';
import { Hono } from 'hono';
import { verifyStripeSignature, VIATOR_PAYMENT_TOKEN } from '@gracelink/core';
import * as z from 'zod';
import type { AppContext } from './platform';
import { getAppSecret } from './app-secrets';
import {
  advanceBooking, applyStripeRefund, BookInput, checkAccess, CheckoutError, completeHosted, getBooking, getBookingByRef, hasConfirmation, loadInvoiceDoc, moveBooking, publicBooking, quoteOffer, startCheckout, type BookingRow,
} from './booking';
import { applyStripeDispute } from './disputes';
import { pdfDocs, sendPdf } from './pdf';
import { now } from './repo';
import { rateLimitAllow } from './search';
import { hashIp } from './security';
import { getSellSetup } from './selling';
import { STRIPE_SECRETS } from './stripe';
import { pageOrigin, startTourCheckout, TourAskInput, TourBookInput, tourAvailability, tourPage } from './tours';
import { clientIp, logVisit } from './visitor';

type HEnv = { Variables: { app: AppContext } };
export const checkoutRoutes = new Hono<HEnv>();

async function limit(app: AppContext, c: any, bucket: string, perMinute: number) {
  const ip = clientIp(c);
  if (app.env.RL_PUBLIC && !(await app.env.RL_PUBLIC.limit({ key: `${bucket}:${ip}` })).success) return false;
  return rateLimitAllow(app, `pub:${bucket}:${await hashIp(ip, app.env.IP_HASH_SALT)}`, perMinute, 60);
}

function fail(c: any, e: unknown) {
  if (e instanceof CheckoutError) return c.json({ error: e.message, code: e.code, ...e.extra }, e.status);
  console.error('checkout error', e);
  return c.json({ error: 'Something went wrong. Please try again.' }, 500);
}

const ids = z.object({ s: z.string().regex(/^[a-z0-9]{4,40}$/i), o: z.string().regex(/^[a-z0-9]{4,60}$/i) });

/** Re-check the fare with the airline and price it, before the passenger form. */
checkoutRoutes.get('/checkout/quote', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'quote', 30))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const p = ids.safeParse({ s: c.req.query('s'), o: c.req.query('o') });
  if (!p.success) return c.json({ error: 'Invalid link' }, 400);
  c.header('cache-control', 'no-store');
  try { return c.json({ quote: await quoteOffer(app, p.data.s, p.data.o) }); } catch (e) { return fail(c, e); }
});

/** Passengers + contact → booking + Stripe Checkout URL. */
checkoutRoutes.post('/checkout/book', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'book', 10))) return c.json({ error: 'Too many attempts, please wait a minute.' }, 429);
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
  const p = BookInput.safeParse(body);
  if (!p.success) return c.json({ error: 'Please check the form', code: 'invalid', issues: p.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  c.header('cache-control', 'no-store');
  try {
    const r = await checkoutAttempt(app, c.req.header('idempotency-key'), p.data, () => startCheckout(app, p.data));
    logVisit(app, c, { kind: 'checkout', path: '/checkout/', detail: r.ref, locale: p.data.locale });
    return c.json(r);
  } catch (e) { return fail(c, e); }
});

// ---------------- tours: details, live prices, hold ----------------

checkoutRoutes.get('/checkout/tour', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'quote', 30))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const p = ids.safeParse({ s: c.req.query('s'), o: c.req.query('o') });
  if (!p.success) return c.json({ error: 'Invalid link' }, 400);
  c.header('cache-control', 'no-store');
  try { return c.json(await tourPage(app, p.data.s, p.data.o)); } catch (e) { return fail(c, e); }
});

checkoutRoutes.post('/checkout/tour/availability', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'quote', 30))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const p = TourAskInput.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: 'Please check the date and the travellers', code: 'invalid' }, 400);
  c.header('cache-control', 'no-store');
  try { return c.json(await tourAvailability(app, p.data)); } catch (e) { return fail(c, e); }
});

/** Date, travellers, answers → held for this customer, with the supplier's card form ready. */
checkoutRoutes.post('/checkout/tour/book', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'book', 10))) return c.json({ error: 'Too many attempts, please wait a minute.' }, 429);
  const p = TourBookInput.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: 'Please check the form', code: 'invalid', issues: p.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
  c.header('cache-control', 'no-store');
  try {
    const origin = pageOrigin(app, c.req.header('origin'));
    const r = await checkoutAttempt(app, c.req.header('idempotency-key'), { origin, tour: p.data }, () => startTourCheckout(app, p.data, origin));
    logVisit(app, c, { kind: 'checkout', path: '/tour/', detail: r.ref, locale: p.data.locale });
    return c.json(r);
  } catch (e) { return fail(c, e); }
});

const Lookup = z.object({
  ref: z.string().trim().toUpperCase().regex(/^GL[A-Z0-9]{8}$/),
  token: z.string().max(80).optional(),
  email: z.string().trim().max(200).optional(),
});

/** The customer finished paying the supplier in the browser: make the booking. */
checkoutRoutes.post('/checkout/complete', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'book', 10))) return c.json({ error: 'Too many attempts, please wait a minute.' }, 429);
  c.header('cache-control', 'no-store');
  // payment_token: what a tour's card form hands over. It is passed on to the supplier once and never stored.
  const p = z.object({ ref: Lookup.shape.ref, token: z.string().min(10).max(80), payment_token: z.string().regex(VIATOR_PAYMENT_TOKEN).optional() }).safeParse(await c.req.json().catch(() => null));
  const b = p.success ? await getBookingByRef(app, p.data.ref) : null;
  // the token only: knowing the email address is not enough to act on a booking
  if (!p.success || !b || !(await checkAccess(b, p.data.token))) return c.json({ error: 'We could not find a booking with these details.' }, 404);
  if (b.pay_mode !== 'supplier') return c.json({ error: 'This booking is not paid this way' }, 400);
  if (b.category === 'tours' && b.status === 'awaiting_payment' && !p.data.payment_token) return c.json({ error: 'Please enter your card details again.', code: 'card' }, 400);
  const work = completeHosted(app, b, 'customer', p.data.payment_token);
  app.defer(work.catch(() => undefined)); // goes on when the customer closes the page
  try { return c.json({ booking: await publicBooking(app, await work) }); } catch (e) { return fail(c, e); }
});

async function readLookup(c: any) {
  const ct = c.req.header('content-type') || '';
  const raw = ct.includes('application/json') ? await c.req.json().catch(() => ({})) : await c.req.parseBody().catch(() => ({}));
  return Lookup.safeParse(raw);
}

/** The customer's booking (by the token kept in their browser, or by reference + email). */
checkoutRoutes.post('/booking/lookup', async (c) => {
  const app = c.get('app');
  if (!(await limit(app, c, 'lookup', 20))) return c.json({ error: 'Too many requests, please wait a minute.' }, 429);
  const p = await readLookup(c);
  const notFound = () => c.json({ error: 'We could not find a booking with these details.' }, 404);
  if (!p.success || (!p.data.token && !p.data.email)) return notFound();
  let b = await getBookingByRef(app, p.data.ref);
  if (!b || !(await checkAccess(b, p.data.token, p.data.email))) return notFound();
  // the customer is back from paying: move the booking on now rather than waiting for the webhook
  if (((b.status === 'awaiting_payment' || b.status === 'authorized') && now() - b.updated_at > 10_000) || (b.status === 'booking' && b.supplier_order_id && now() - b.updated_at > 20_000 && now() >= (b.next_check_at ?? 0))) {
    try { b = (await advanceBooking(app, b.id, 'customer')) ?? b; } catch (e) { console.error('advance on lookup failed', e); }
  }
  c.header('cache-control', 'no-store');
  return c.json({ booking: await publicBooking(app, b) });
});

/** Drawing a PDF costs more than a look-up, and a wrong guess here counts like one there. */
const paperLimit = async (app: AppContext, c: any) => (await limit(app, c, 'lookup', 20)) && (await limit(app, c, 'pdf', 10));

/** The booking a form asks a paper for, if the sender may see it. */
async function lookupForDownload(app: AppContext, c: any): Promise<BookingRow | null> {
  const p = await readLookup(c);
  const b = p.success ? await getBookingByRef(app, p.data.ref) : null;
  return p.success && b && (await checkAccess(b, p.data.token, p.data.email)) ? b : null;
}

/** Booking confirmation as a PDF (form POST, so the access token never sits in a URL). */
checkoutRoutes.post('/booking/pdf', async (c) => {
  const app = c.get('app');
  if (!(await paperLimit(app, c))) return c.text('Too many requests, please wait a minute.', 429);
  const b = await lookupForDownload(app, c);
  if (!b || !hasConfirmation(b)) return c.text('Not found', 404);
  const lang = c.req.query('lang') === 'ar' ? 'ar' : 'en';
  return sendPdf(c, await (await pdfDocs()).bookingPdf(await publicBooking(app, b), (await getSellSetup(app.db)).company, lang), `GraceLink-booking-${b.ref}${lang === 'ar' ? '-ar' : ''}`);
});

/** Invoice as a PDF. */
checkoutRoutes.post('/booking/invoice', async (c) => {
  const app = c.get('app');
  if (!(await paperLimit(app, c))) return c.text('Too many requests, please wait a minute.', 429);
  const b = await lookupForDownload(app, c);
  if (!b) return c.text('Not found', 404);
  const inv = await app.db.first<{ id: string }>("SELECT id FROM invoices WHERE booking_id=? AND kind='invoice'", b.id);
  const doc = inv ? await loadInvoiceDoc(app, inv.id) : null;
  if (!doc) return c.text('No invoice yet', 404);
  return sendPdf(c, await (await pdfDocs()).invoicePdf(doc), doc.number);
});

/**
 * Stripe webhook (Admin → Payments shows the URL to register). Verified with the endpoint's
 * signing secret; each event is handled once. Heavy work (ordering the ticket) runs after the reply.
 */
checkoutRoutes.post('/payments/stripe/webhook', async (c) => {
  const app = c.get('app');
  const secret = await getAppSecret(app, STRIPE_SECRETS.webhookSecret);
  if (!secret) return c.json({ error: 'Webhook not configured' }, 503);
  const raw = await c.req.text();
  if (!(await verifyStripeSignature(raw, c.req.header('stripe-signature'), secret))) return c.json({ error: 'Invalid signature' }, 400);
  let evt: any;
  try { evt = JSON.parse(raw); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
  if (typeof evt?.id !== 'string' || typeof evt?.type !== 'string') return c.json({ error: 'Invalid event' }, 400);
  const first = await app.db.run('INSERT OR IGNORE INTO webhook_events(id,type,received_at) VALUES(?,?,?)', `stripe:${evt.id}`.slice(0, 120), evt.type.slice(0, 80), now());
  if (first.changes === 0) return c.json({ ok: true, duplicate: true });
  const obj = evt.data?.object ?? {};
  const bookingId = typeof obj.metadata?.booking_id === 'string' ? obj.metadata.booking_id : typeof obj.client_reference_id === 'string' ? obj.client_reference_id : null;
  switch (evt.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      if (bookingId) app.defer(advanceBooking(app, bookingId, 'stripe'));
      break;
    case 'checkout.session.expired': {
      const b = bookingId ? await getBooking(app, bookingId) : null;
      if (b && b.status === 'awaiting_payment' && b.stripe_session_id === obj.id) await moveBooking(app, b, 'expired', {}, 'stripe', 'payment page expired');
      break;
    }
    default:
      try {
        // refunds made here or in the Stripe dashboard, settled or failed; and card disputes
        if (obj.object === 'refund' && typeof obj.id === 'string') await applyStripeRefund(app, obj);
        else if (obj.object === 'dispute') await applyStripeDispute(app, obj, Number.isSafeInteger(evt.created) ? evt.created : Math.floor(now() / 1000), evt.livemode !== false);
      } catch (e) {
        // not recorded: forget the event, so Stripe's retry is handled again
        console.error('stripe event failed', evt.type, e);
        await app.db.run('DELETE FROM webhook_events WHERE id=?', `stripe:${evt.id}`.slice(0, 120));
        return c.json({ error: 'Try again' }, 500);
      }
  }
  return c.json({ ok: true });
});
