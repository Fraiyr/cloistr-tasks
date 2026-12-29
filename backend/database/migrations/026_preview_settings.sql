-- 026_preview_settings.sql
--
-- The Settings form has always sent these two, but there was nowhere to keep
-- them, so they went back to the defaults on every reload.
--
-- Down: database/migrations/down/026_preview_settings.sql

ALTER TABLE user_settings
    ADD COLUMN IF NOT EXISTS preview_task_count SMALLINT NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS show_completed_in_preview BOOLEAN NOT NULL DEFAULT true;
