-- Travelpayouts is no longer searched: its widgets are shown in the partners section of the home page instead
-- (Admin -> Content -> Official partners). The old connection stays in the table, switched off, so that past clicks and
-- commissions keep their name in the reports.
UPDATE connectors SET enabled = 0 WHERE builtin = 'travelpayouts';
