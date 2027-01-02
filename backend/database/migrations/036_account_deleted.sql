-- 036_account_deleted.sql
--
-- When our signer said that this person's account was deleted, so that what goes
-- with it (the calendar address) is ended once and not again.
--
-- Down: database/migrations/down/036_account_deleted.sql

ALTER TABLE sign_in_cutoffs ADD COLUMN IF NOT EXISTS account_deleted_at TIMESTAMPTZ;
