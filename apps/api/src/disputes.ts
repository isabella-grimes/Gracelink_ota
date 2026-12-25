/**
 * Card disputes (chargebacks) and failed refunds: money events that need a person.
 * Stripe reports disputes by webhook; the reply (evidence) is sent in the Stripe dashboard, before the
 * deadline. The books are not touched automatically: how a lost dispute is booked is the accountant's call.
 */
import { fromMinor } from '@gracelink/core';
import { bookingEvent } from './booking';
import type { AppContext } from './platform';
import { now } from './repo';

/** Stripe is waiting for an answer from GraceLink. */
export const DISPUTE_NEEDS_REPLY = ['needs_response', 'warning_needs_response', 'appeal_needs_response'];
const WORDS: Record<string, string> = {
  needs_response: 'needs a reply', warning_needs_response: 'the bank is asking about it: reply needed', appeal_needs_response: 'the bank appealed: reply needed',
  under_review: 'reply sent, the bank is deciding', warning_under_review: 'reply sent, the bank is deciding', appeal_under_review: 'reply sent, the bank is deciding',
  won: 'won: the money stays with GraceLink', lost: 'lost: the money went back to the customer', warning_closed: 'closed without a chargeback', prevented: 'prevented',
};

const word = (v: unknown, fallback: string) => (typeof v === 'string' && /^[a-z_]{1,60}$/.test(v) ? v : fallback);

/** Store the newest state of a dispute. `eventAt` (seconds) keeps a late, older event from overwriting it. */
export async function applyStripeDispute(app: AppContext, d: any, eventAt: number, live: boolean): Promise<void> {
  if (typeof d?.id !== 'string' || !/^[a-z]{2,6}_[A-Za-z0-9_]{4,80}$/.test(d.id) || !Number.isSafeInteger(d.amount)) return;
  const pi = typeof d.payment_intent === 'string' ? d.payment_intent.slice(0, 100) : null;
  const currency = /^[a-z]{3}$/i.test(d.currency) ? String(d.currency).toUpperCase() : 'GBP';
  const status = word(d.status, 'needs_response'), reason = word(d.reason, 'general');
  const due = Number.isSafeInteger(d.evidence_details?.due_by) && d.evidence_details.due_by > 0 ? d.evidence_details.due_by * 1000 : null;
  const b = pi ? await app.db.first<{ id: string }>('SELECT id FROM bookings WHERE stripe_payment_intent=?', pi) : null;
  const before = await app.db.first<{ status: string }>('SELECT status FROM disputes WHERE id=?', d.id);
  const r = await app.db.run(`INSERT INTO disputes(id,booking_id,payment_intent,live,amount_minor,currency,reason,status,due_by,event_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET booking_id=COALESCE(excluded.booking_id, booking_id), amount_minor=excluded.amount_minor, currency=excluded.currency, reason=excluded.reason, status=excluded.status, due_by=excluded.due_by, event_at=excluded.event_at, updated_at=excluded.updated_at
    WHERE excluded.event_at>=disputes.event_at`, d.id, b?.id ?? null, pi, live ? 1 : 0, d.amount, currency, reason, status, due, eventAt, now(), now());
  if (b && r.changes && before?.status !== status) {
    const by = DISPUTE_NEEDS_REPLY.includes(status) && due ? `, reply in Stripe before ${new Date(due).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
    await bookingEvent(app, b.id, 'stripe', 'payment', `${before ? 'Card dispute' : 'The customer disputed the card payment'} (${fromMinor(d.amount, currency)} ${currency}, ${reason.replace(/_/g, ' ')}): ${WORDS[status] ?? status.replace(/_/g, ' ')}${by}`, { dispute_id: d.id });
  }
}

/** Open disputes and failed refunds, most urgent first (for the sales pages). */
export async function moneyAlerts(app: AppContext, mode = 0) {
  const [disputes, refunds] = await Promise.all([
    app.db.all(`SELECT d.id, d.booking_id, b.ref, d.payment_intent, d.live, d.amount_minor, d.currency, d.reason, d.status, d.due_by FROM disputes d LEFT JOIN bookings b ON b.id=d.booking_id
      WHERE d.live=? AND d.status IN (${DISPUTE_NEEDS_REPLY.map(() => '?').join(',')}) ORDER BY d.due_by IS NULL, d.due_by LIMIT 50`, 1-mode, ...DISPUTE_NEEDS_REPLY),
    app.db.all("SELECT p.id, p.booking_id, b.ref, p.amount_minor, p.currency FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE b.test_mode=? AND p.kind='refund' AND p.status='failed' AND p.handled_at IS NULL ORDER BY p.updated_at DESC LIMIT 50", mode),
  ]);
  return { disputes, refunds };
}

export const bookingDisputes = (app: AppContext, bookingId: string) =>
  app.db.all('SELECT id, payment_intent, live, amount_minor, currency, reason, status, due_by, created_at FROM disputes WHERE booking_id=? ORDER BY created_at DESC', bookingId);
