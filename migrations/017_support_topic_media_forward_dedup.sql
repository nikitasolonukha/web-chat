CREATE TABLE IF NOT EXISTS support_topic_media_forward (
  supergroup_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (supergroup_id, message_id)
);
