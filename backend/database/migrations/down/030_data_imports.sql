-- Reverses 030_data_imports.sql. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '030_data_imports.sql';

DROP TABLE IF EXISTS data_imports;
