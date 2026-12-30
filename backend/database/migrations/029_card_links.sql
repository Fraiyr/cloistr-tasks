-- 029_card_links.sql
--
-- Links from a card to a Space thread, a Pages document or any web address:
-- see specs/tasks-core/design-card-links.md. Only the address and a title are
-- kept; Tasks never reads what is behind them.
--
-- Down: database/migrations/down/029_card_links.sql

CREATE TABLE IF NOT EXISTS card_links (
    id          SERIAL PRIMARY KEY,
    card_id     INTEGER NOT NULL REFERENCES board_cards(id) ON DELETE CASCADE,
    url         VARCHAR(2048) NOT NULL,
    title       VARCHAR(200),
    added_by    VARCHAR(64) NOT NULL,
    created_at  TIMESTAMP DEFAULT NOW(),
    UNIQUE (card_id, url)
);
