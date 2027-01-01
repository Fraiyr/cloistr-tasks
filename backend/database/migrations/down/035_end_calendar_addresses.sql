-- Reverses 035_end_calendar_addresses.sql, except that ended addresses stay
-- ended: they are not kept anywhere, on purpose. Roll the server back first. Not
-- run automatically; see down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '035_end_calendar_addresses.sql';
-- Running 035 again after this ends every address in force at that moment.

ALTER TABLE user_settings DROP COLUMN IF EXISTS ical_ended_at;
