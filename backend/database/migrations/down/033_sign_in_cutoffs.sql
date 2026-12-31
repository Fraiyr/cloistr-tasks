-- Reverses 033_sign_in_cutoffs.sql; sign-ins ended on all devices count again
-- until they run out. Roll the server back first. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '033_sign_in_cutoffs.sql';

DROP TABLE IF EXISTS sign_in_cutoffs;
