-- Reverses 036_account_deleted.sql. Calendar addresses that were ended stay so.
-- Roll the server back first. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '036_account_deleted.sql';

ALTER TABLE sign_in_cutoffs DROP COLUMN IF EXISTS account_deleted_at;
