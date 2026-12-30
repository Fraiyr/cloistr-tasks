-- Reverses 028_imported_author.sql. Not run automatically; see
-- down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '028_imported_author.sql';

ALTER TABLE board_cards DROP COLUMN IF EXISTS imported_author_pubkey;
