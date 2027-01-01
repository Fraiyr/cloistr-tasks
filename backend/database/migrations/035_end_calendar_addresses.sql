-- 035_end_calendar_addresses.sql
--
-- Ends every calendar address in force when this runs, once. Until 2027-01-01
-- the full address was written to our logs, and it is the only key to the
-- calendar. ical_ended_at says whom to tell; making a new address clears it.
--
-- Adding the column and ending the addresses are one step, and only when the
-- column is new: a second run never ends an address that was made later.
-- Column without a default: no rewrite, the lock is momentary.
-- Down: database/migrations/down/035_end_calendar_addresses.sql

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'user_settings'::regclass AND attname = 'ical_ended_at' AND NOT attisdropped
  ) THEN
    ALTER TABLE user_settings ADD COLUMN ical_ended_at TIMESTAMPTZ;
    UPDATE user_settings SET ical_token = NULL, ical_ended_at = NOW() WHERE ical_token IS NOT NULL;
  END IF;
END $$;
