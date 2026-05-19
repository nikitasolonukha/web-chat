-- Draft anchor/freeze fields for single active draft in supergroup
-- draft_anchor_message_ts: ts of first client message in current batch
-- draft_last_included_ts: ts of last client message in current batch
-- draft_support_message_id: Telegram message_id of the single draft message in supergroup
-- draft_is_frozen: 1 after Edit until Regen/Send

ALTER TABLE conversations ADD COLUMN draft_anchor_message_ts INTEGER;
ALTER TABLE conversations ADD COLUMN draft_last_included_ts INTEGER;
ALTER TABLE conversations ADD COLUMN draft_support_message_id INTEGER;
ALTER TABLE conversations ADD COLUMN draft_is_frozen INTEGER DEFAULT 0;
