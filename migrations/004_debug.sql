CREATE TABLE IF NOT EXISTS debug_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  event TEXT NOT NULL,
  data TEXT
);

CREATE INDEX IF NOT EXISTS idx_debug_events_ts ON debug_events(ts);







