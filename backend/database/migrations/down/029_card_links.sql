-- Reverses 029_card_links.sql; every card link is lost. Not run
-- automatically; see down/023_column_is_done.sql for how to roll back.
--   DELETE FROM migrations WHERE filename = '029_card_links.sql';

DROP TABLE IF EXISTS card_links;
