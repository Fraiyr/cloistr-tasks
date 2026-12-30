-- 031_index_foreign_keys.sql
--
-- Deleting a row makes Postgres look for rows that point at it. Without an index
-- it reads the whole table each time, once per deleted row, on the database
-- every Cloistr app shares.
--
-- The two names ending in _all sit beside older indexes that cover only some of
-- the rows. The tables are small today, so building these takes a moment. Writes
-- to each table wait while its index is built.
--
-- Down: database/migrations/down/031_index_foreign_keys.sql

CREATE INDEX IF NOT EXISTS idx_task_templates_parent_all ON task_templates (parent_template_id);
CREATE INDEX IF NOT EXISTS idx_card_comments_list_all ON card_comments (list_id);
CREATE INDEX IF NOT EXISTS idx_card_comments_reply_to ON card_comments (parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_board_activity_card ON board_activity (card_id);
CREATE INDEX IF NOT EXISTS idx_reset_history_list ON reset_history (list_id);
CREATE INDEX IF NOT EXISTS idx_reset_history_user ON reset_history (user_id);
CREATE INDEX IF NOT EXISTS idx_user_reset_schedules_list ON user_reset_schedules (list_id);
