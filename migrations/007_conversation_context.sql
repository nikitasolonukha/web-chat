-- Add context tracking fields to conversations
-- These fields help maintain conversation context for short messages
ALTER TABLE conversations ADD COLUMN last_client_text TEXT;
ALTER TABLE conversations ADD COLUMN last_client_lang TEXT;
ALTER TABLE conversations ADD COLUMN conversation_summary TEXT;
ALTER TABLE conversations ADD COLUMN intent TEXT;
