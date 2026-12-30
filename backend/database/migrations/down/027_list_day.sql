-- Reverses 027_list_day.sql. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '027_list_day.sql';

DROP FUNCTION IF EXISTS list_day(INTEGER, TIMESTAMPTZ);
UPDATE task_lists SET reset_time = '06:00' WHERE reset_time IS NULL;
ALTER TABLE task_lists ALTER COLUMN reset_time SET DEFAULT '06:00';
