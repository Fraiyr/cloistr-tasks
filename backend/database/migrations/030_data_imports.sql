-- 030_data_imports.sql
--
-- Which files a person has imported, so that trying again after a lost answer
-- does not quietly add everything a second time. Only a hash of the file is
-- kept, never its contents. (029 is card_links, on its own branch.)
--
-- Down: database/migrations/down/030_data_imports.sql

CREATE TABLE IF NOT EXISTS data_imports (
    id         SERIAL PRIMARY KEY,
    user_id    VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_hash  CHAR(64) NOT NULL,
    list_ids   INTEGER[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_data_imports_user_file ON data_imports (user_id, file_hash);
