-- Store topic message_id of the first "Вопрос клиента" message for reply_to on attachment messages.
-- Cleared together with draft anchors on Send/Close.

ALTER TABLE conversations ADD COLUMN first_client_question_topic_message_id INTEGER;
