-- 032_ended_sessions.sql
--
-- Sign-ins that were ended by signing out, so their tokens stop working at once.
-- A row is only needed until the last token of that sign-in has run out.
--
-- Down: database/migrations/down/032_ended_sessions.sql

CREATE TABLE IF NOT EXISTS ended_sessions (
    session_id  VARCHAR(64) PRIMARY KEY,
    until       TIMESTAMPTZ NOT NULL
);
