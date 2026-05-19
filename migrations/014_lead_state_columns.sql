-- Add lead-specific state columns to conversations table
-- These columns store lead conversation state separately from support state
-- to avoid conflicts when user_id is PRIMARY KEY

ALTER TABLE conversations ADD COLUMN lead_supergroup_id TEXT NULL;
ALTER TABLE conversations ADD COLUMN lead_topic_id INTEGER NULL;
ALTER TABLE conversations ADD COLUMN lead_draft_support_message_id INTEGER NULL;
ALTER TABLE conversations ADD COLUMN lead_anchor_first_id INTEGER NULL;
ALTER TABLE conversations ADD COLUMN lead_anchor_last_id INTEGER NULL;
ALTER TABLE conversations ADD COLUMN lead_status TEXT NULL;

-- Note: lead_contacted_projects already exists in migration 013, skip if exists
-- This migration will fail if 013 was not applied, but that's expected
