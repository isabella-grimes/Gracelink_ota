-- The old Travelpayouts search connection is deleted, at the owner's request: its saved token, settings, request logs and
-- clicks. Kept: WhatsApp requests (customers who asked the team for a fare) and commission records.
INSERT INTO audit_log(user_email, action, target_type, target_id, details, created_at)
  SELECT 'site update', 'connector.deleted', 'connector', id, '{"name":"Travelpayouts","reason":"deleted with its token and click history at the owner''s request"}', CAST(strftime('%s','now') AS INTEGER) * 1000
  FROM connectors WHERE builtin = 'travelpayouts';
DELETE FROM clicks WHERE channel = 'partner' AND connector_id IN (SELECT id FROM connectors WHERE builtin = 'travelpayouts');
DELETE FROM provider_logs WHERE connector_id IN (SELECT id FROM connectors WHERE builtin = 'travelpayouts');
DELETE FROM secrets WHERE connector_id IN (SELECT id FROM connectors WHERE builtin = 'travelpayouts');
DELETE FROM connector_versions WHERE connector_id IN (SELECT id FROM connectors WHERE builtin = 'travelpayouts');
DELETE FROM connectors WHERE builtin = 'travelpayouts';
