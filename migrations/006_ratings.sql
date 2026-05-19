-- Add rating fields to conversations
-- Note: SQLite doesn't support IF NOT EXISTS for ALTER TABLE
-- If columns already exist, these commands will fail - that's OK, just skip them
-- For remote DB, run these separately:
-- wrangler d1 execute tg_business_rag_db --remote --command="ALTER TABLE conversations ADD COLUMN closed_at INTEGER;"
-- wrangler d1 execute tg_business_rag_db --remote --command="ALTER TABLE conversations ADD COLUMN rating_status TEXT DEFAULT NULL;"
-- wrangler d1 execute tg_business_rag_db --remote --command="ALTER TABLE conversations ADD COLUMN rating_message_id INTEGER;"

-- Uncomment these if columns don't exist yet:
-- ALTER TABLE conversations ADD COLUMN closed_at INTEGER;
-- ALTER TABLE conversations ADD COLUMN rating_status TEXT DEFAULT NULL; -- 'scheduled', 'sent', 'rated', 'skipped'
-- ALTER TABLE conversations ADD COLUMN rating_message_id INTEGER;

-- Create ratings table to store rating results
CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL, -- topic_id from conversations
  user_id TEXT NOT NULL,
  client_chat_id TEXT,
  score INTEGER NOT NULL CHECK(score >= 1 AND score <= 5),
  rated_by_user_id TEXT NOT NULL,
  rated_at INTEGER NOT NULL,
  rating_message_id INTEGER NOT NULL,
  status TEXT DEFAULT 'rated', -- 'rated', 'cancelled'
  created_at INTEGER NOT NULL
);

-- Index for quick lookups
CREATE INDEX IF NOT EXISTS idx_ratings_conversation ON ratings(conversation_id);
CREATE INDEX IF NOT EXISTS idx_ratings_user ON ratings(user_id);
CREATE INDEX IF NOT EXISTS idx_ratings_message ON ratings(rating_message_id);
