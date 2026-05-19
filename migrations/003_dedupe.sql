-- Дедупликация сообщений по user_id + tg_message_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_user_tgmid_unique 
ON messages(user_id, tg_message_id) 
WHERE tg_message_id IS NOT NULL;

