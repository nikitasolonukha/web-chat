-- Logging infrastructure: log_events for errors/warnings and heartbeat_state for anti-spam

-- A) log_events: structured error/warn events for D1 + optional TG channel
CREATE TABLE IF NOT EXISTS log_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  event TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  message TEXT NOT NULL,
  meta_json TEXT,
  sent_to_tg INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_log_events_fp_time ON log_events(fingerprint, created_at);
CREATE INDEX IF NOT EXISTS idx_log_events_created ON log_events(created_at);
CREATE INDEX IF NOT EXISTS idx_log_events_level ON log_events(level);

-- B) heartbeat_state: track last heartbeat to avoid duplicate sends
CREATE TABLE IF NOT EXISTS heartbeat_state (
  key TEXT PRIMARY KEY,
  last_heartbeat_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO heartbeat_state (key, last_heartbeat_at) VALUES ('global', 0);
