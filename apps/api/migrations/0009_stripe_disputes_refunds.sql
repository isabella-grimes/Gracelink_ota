-- Card disputes (chargebacks) reported by Stripe, and refunds made or failed outside the admin panel.
CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,                 -- Stripe dispute id
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL, -- NULL: a Stripe payment that is not a booking here
  payment_intent TEXT,
  live INTEGER NOT NULL DEFAULT 1,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,                -- Stripe's own words: needs_response, under_review, won, lost, ...
  due_by INTEGER,                      -- last moment to send evidence
  event_at INTEGER NOT NULL,           -- time of the newest event applied (events can arrive out of order)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_disputes_booking ON disputes(booking_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status);

-- a credit note whose refund never reached the customer: the document and its number stay, marked void
ALTER TABLE invoices ADD COLUMN voided_at INTEGER;
-- a failed refund that staff dealt with
ALTER TABLE payments ADD COLUMN handled_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_bookings_intent ON bookings(stripe_payment_intent);
