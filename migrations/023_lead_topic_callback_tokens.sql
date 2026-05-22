-- One-time tokens for inline button create_topic (maps short token -> lead storage user_id).
CREATE TABLE IF NOT EXISTS lead_topic_callback_tokens (
  token TEXT PRIMARY KEY NOT NULL,
  storage_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_lead_topic_tokens_used
ON lead_topic_callback_tokens(used_at);
