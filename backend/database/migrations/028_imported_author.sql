-- 028_imported_author.sql
--
-- Who opened a card, as claimed by the file it was imported from. Kept apart
-- from author_pubkey, which always means "the signed-in person who did this".
--
-- Down: database/migrations/down/028_imported_author.sql

ALTER TABLE board_cards ADD COLUMN IF NOT EXISTS imported_author_pubkey VARCHAR(64);
