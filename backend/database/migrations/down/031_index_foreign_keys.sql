-- Reverses 031_index_foreign_keys.sql. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '031_index_foreign_keys.sql';

DROP INDEX IF EXISTS idx_task_templates_parent_all;
DROP INDEX IF EXISTS idx_card_comments_list_all;
DROP INDEX IF EXISTS idx_card_comments_reply_to;
DROP INDEX IF EXISTS idx_board_activity_card;
DROP INDEX IF EXISTS idx_reset_history_list;
DROP INDEX IF EXISTS idx_reset_history_user;
DROP INDEX IF EXISTS idx_user_reset_schedules_list;
