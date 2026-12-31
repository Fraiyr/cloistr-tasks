-- Reverses 034_push_sign_in.sql. Roll the server back first. Not run
-- automatically; see down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '034_push_sign_in.sql';

ALTER TABLE push_subscriptions DROP COLUMN IF EXISTS signed_in_at;
ALTER TABLE push_subscriptions DROP COLUMN IF EXISTS session_id;
