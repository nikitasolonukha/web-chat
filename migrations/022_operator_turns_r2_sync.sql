-- Track export of operator_turns to R2 for AI Search re-indexing
ALTER TABLE operator_turns ADD COLUMN r2_synced_at INTEGER;
ALTER TABLE operator_turns ADD COLUMN r2_key TEXT;
