-- Keep the original settlement fee for the journal. Never add unlike currencies.
ALTER TABLE bookings ADD COLUMN fee_currency TEXT;
UPDATE bookings SET fee_currency=(
  SELECT l.currency FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id
  WHERE e.source_key='fee:'||bookings.id LIMIT 1
) WHERE fee_minor>0;
CREATE TABLE checkout_attempts (
  key_hash TEXT PRIMARY KEY, request_hash TEXT NOT NULL,
  response_enc TEXT, expires_at INTEGER NOT NULL
);
CREATE INDEX checkout_expiry ON checkout_attempts(expires_at);
CREATE TABLE mail_retries (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL,
  PRIMARY KEY(booking_id,kind)
);
