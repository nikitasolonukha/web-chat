-- Add index for tg_message_id lookups
CREATE INDEX IF NOT EXISTS idx_messages_user_tg_msg_id ON messages(user_id, tg_message_id);

-- Add lock fields to suggestions table for preventing concurrent regen
ALTER TABLE suggestions ADD COLUMN locked_until INTEGER DEFAULT NULL;

-- Create index for lock queries
CREATE INDEX IF NOT EXISTS idx_suggestions_lock ON suggestions(locked_until) WHERE locked_until IS NOT NULL;
