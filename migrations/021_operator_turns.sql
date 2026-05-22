-- Append-only operator learning: each row = one reply to a concrete client message batch (by internal message ids).
CREATE TABLE IF NOT EXISTS operator_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  lang TEXT NOT NULL,
  user_id TEXT NOT NULL,
  client_text TEXT NOT NULL,
  client_text_norm TEXT NOT NULL,
  operator_reply TEXT NOT NULL,
  operator_reply_ru TEXT,
  anchor_message_id INTEGER,
  last_message_id INTEGER,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE INDEX IF NOT EXISTS idx_operator_turns_scope_lang_created
  ON operator_turns(scope, lang, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_operator_turns_scope_lang_norm
  ON operator_turns(scope, lang, client_text_norm);
