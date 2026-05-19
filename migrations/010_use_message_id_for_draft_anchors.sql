-- Use messages.id for draft anchors instead of ts (unique, monotonic).
-- Old ts fields kept but no longer used in logic.

ALTER TABLE conversations ADD COLUMN draft_anchor_message_id INTEGER;
ALTER TABLE conversations ADD COLUMN draft_last_included_message_id INTEGER;
