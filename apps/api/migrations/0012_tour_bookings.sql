-- Tours booked on GraceLink's own page (Viator): where the customer's ticket is, and when the supplier may be asked again.
ALTER TABLE bookings ADD COLUMN voucher TEXT;          -- JSON { url, format, restricted }
ALTER TABLE bookings ADD COLUMN next_check_at INTEGER; -- not before then (ms)
-- commission now comes from more than one supplier
UPDATE accounts SET name = 'Commission receivable' WHERE code = '1400' AND name = 'Commission receivable (LiteAPI)';
