-- Add bilingual draft fields to suggestions
ALTER TABLE suggestions ADD COLUMN ru_text TEXT;
ALTER TABLE suggestions ADD COLUMN client_text TEXT;
ALTER TABLE suggestions ADD COLUMN lang TEXT DEFAULT 'en';

-- Add editing state to conversations
ALTER TABLE conversations ADD COLUMN is_editing INTEGER DEFAULT 0;
-- status already exists (active/closed), but ensure it supports 'closed'
-- SQLite doesn't support ALTER COLUMN, so we rely on application logic
