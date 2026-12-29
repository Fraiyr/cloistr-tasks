-- Reverses 026_preview_settings.sql. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '026_preview_settings.sql';

ALTER TABLE user_settings
    DROP COLUMN IF EXISTS preview_task_count,
    DROP COLUMN IF EXISTS show_completed_in_preview;
