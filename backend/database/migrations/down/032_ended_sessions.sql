-- Reverses 032_ended_sessions.sql; signed-out tokens work again until they run
-- out. Roll the server back first. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '032_ended_sessions.sql';

DROP TABLE IF EXISTS ended_sessions;
