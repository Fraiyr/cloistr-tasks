-- 033_sign_in_cutoffs.sql
--
-- "Sign out of Tasks on all devices": sign-ins of this person that began before
-- this moment no longer count. One row per person who has used it.
--
-- Down: database/migrations/down/033_sign_in_cutoffs.sql

CREATE TABLE IF NOT EXISTS sign_in_cutoffs (
    pubkey      VARCHAR(64) PRIMARY KEY,
    not_before  TIMESTAMPTZ NOT NULL
);
