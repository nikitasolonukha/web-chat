CREATE TABLE IF NOT EXISTS telegram_webhook_dedup (
  update_id INTEGER NOT NULL PRIMARY KEY,
  created_at INTEGER NOT NULL
);
