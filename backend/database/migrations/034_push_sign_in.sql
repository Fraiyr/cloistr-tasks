-- 034_push_sign_in.sql
--
-- Which sign-in turned these notifications on, so that they end with it. Empty
-- for older rows, which count from created_at; opening Tasks fills them in.
--
-- Two columns without a default: no rewrite, the lock is momentary.
-- Down: database/migrations/down/034_push_sign_in.sql

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS session_id VARCHAR(64);
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS signed_in_at TIMESTAMPTZ;
