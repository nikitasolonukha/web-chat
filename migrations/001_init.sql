CREATE TABLE IF NOT EXISTS conversations (
  user_id TEXT PRIMARY KEY,
  supergroup_id INTEGER NOT NULL,
  topic_id INTEGER NOT NULL,
  last_activity INTEGER NOT NULL,
  status TEXT DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  tg_message_id INTEGER,
  meta TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_user_ts
ON messages(user_id, ts);

CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  topic_id INTEGER NOT NULL,
  suggestion_text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  state TEXT DEFAULT 'suggested',
  support_message_id INTEGER
);


