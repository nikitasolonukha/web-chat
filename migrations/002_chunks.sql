CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,
  chat_id_hash TEXT,
  chat_name TEXT,
  type TEXT,
  support_name TEXT,
  chunk_index INTEGER,
  text TEXT,
  created_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_chunks_chat_id_hash ON chunks(chat_id_hash);
CREATE INDEX IF NOT EXISTS idx_chunks_created_at ON chunks(created_at);
