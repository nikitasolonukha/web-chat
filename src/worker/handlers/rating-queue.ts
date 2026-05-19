import { Env, MessageBatch } from '../../domain/types';
import { TelegramApi } from '../../telegram/api';
import { StorageClient } from '../../storage/d1';
import { detectLanguage } from '../../utils/detect-lang';

export interface RatingQueueMessage {
  topicId: number;
  userId: string;
  supergroupId: string;
}

/**
 * Handle rating queue message - send rating request after 30 seconds delay
 */
export async function handleRatingQueue(
  batch: MessageBatch,
  env: Env
): Promise<void> {
  console.log(`[RATING_QUEUE] Starting processing, batch size: ${batch.messages.length}`);
  
  const storage = new StorageClient(env.DB);
  const api = new TelegramApi(env.TELEGRAM_BOT_TOKEN);
  const supergroupId = env.SUPERGROUP_ID;

  try {
    await storage.logDebug('rating_queue_batch_received', JSON.stringify({
      batchSize: batch.messages.length,
      messageIds: batch.messages.map(m => m.id)
    }));
  } catch (logErr: any) {
    console.error('[RATING_QUEUE] Failed to log batch_received:', logErr);
    // Continue processing even if logging fails
  }

  for (const message of batch.messages) {
    try {
      const body = message.body as RatingQueueMessage;
      const { topicId, userId, supergroupId: msgSupergroupId } = body;
      
      await storage.logDebug('rating_queue_processing', JSON.stringify({
        messageId: message.id,
        topicId,
        userId,
        supergroupId: msgSupergroupId
      }));

      // Verify supergroup matches
      if (String(msgSupergroupId) !== String(supergroupId)) {
        await storage.logDebug('rating_queue_wrong_group', JSON.stringify({
          expected: supergroupId,
          got: msgSupergroupId,
          topicId
        }));
        message.ack();
        continue;
      }

      // Get conversation to verify it's still closed and not already rated
      const conv = await storage.getConversationByTopic(topicId);
      if (!conv) {
        await storage.logDebug('rating_queue_no_conv', JSON.stringify({ topicId }));
        message.ack();
        continue;
      }

      // Check if already sent or rated
      if (conv.rating_status === 'sent' || conv.rating_status === 'rated') {
        await storage.logDebug('rating_queue_already_handled', JSON.stringify({
          topicId,
          status: conv.rating_status
        }));
        message.ack();
        continue;
      }

      // Check if conversation is still closed
      if (conv.status !== 'closed') {
        await storage.logDebug('rating_queue_not_closed', JSON.stringify({
          topicId,
          status: conv.status
        }));
        message.ack();
        continue;
      }

      // Get client chat ID, business connection ID, and detect language from last messages.
      // Важно: если разговор был в Business-чате (business_connection_id), рейтинг должен уходить ТУДА,
      // а не в личку бота. Ищем connection во ВСЕХ клиентских сообщениях, не только в последнем.
      let clientChatId: string | number = userId;
      let businessConnectionId: string | undefined = undefined;
      let clientLang = 'en'; // default
      
      try {
        const lastMessages = await storage.getLastMessages(userId, 20);
        let lastClientMsg: { text: string } | null = null;
        for (let i = lastMessages.length - 1; i >= 0; i--) {
          const msg = lastMessages[i];
          if (msg.role !== 'client' && msg.role !== 'client_edit') continue;
          if (!lastClientMsg) lastClientMsg = msg;
          if (msg.meta) {
            try {
              const meta = JSON.parse(msg.meta) as { business_connection_id?: string };
              if (meta.business_connection_id) {
                businessConnectionId = meta.business_connection_id;
                clientChatId = userId;
                break;
              }
            } catch { /* ignore */ }
          }
        }
        if (lastClientMsg) clientLang = detectLanguage(lastClientMsg.text);
      } catch (e) {
        console.error('Error extracting client info:', e);
        await storage.logDebug('rating_queue_client_info_error', String(e?.message || e));
      }
      
      // Ensure clientChatId is a number if possible (Telegram API prefers numbers)
      if (typeof clientChatId === 'string' && /^\d+$/.test(clientChatId)) {
        clientChatId = parseInt(clientChatId, 10);
      }
      
      await storage.logDebug('rating_queue_prepare', JSON.stringify({
        topicId,
        userId,
        clientChatId,
        hasBusinessConnection: !!businessConnectionId,
        clientLang
      }));

      // Send rating message to client in their language only
      let ratingText: string;
      if (clientLang === 'ru') {
        ratingText = 'Оцените качество поддержки';
      } else {
        // Default to English for other languages
        ratingText = 'Rate the quality of support';
      }
      
      // Format: rate|convId|topicId|score (conversationId = topicId in our system)
      const keyboard = {
        inline_keyboard: [
          [
            { text: '⭐️1', callback_data: `rate|${topicId}|${topicId}|1` },
            { text: '⭐️2', callback_data: `rate|${topicId}|${topicId}|2` },
            { text: '⭐️3', callback_data: `rate|${topicId}|${topicId}|3` },
            { text: '⭐️4', callback_data: `rate|${topicId}|${topicId}|4` },
            { text: '⭐️5', callback_data: `rate|${topicId}|${topicId}|5` },
          ],
        ],
      };

      // Send rating message to client
      // For business messages, we need to use sendMessage with business_connection_id and reply_markup
      let ratingMsg;
      try {
        // Validate clientChatId before sending
        if (!clientChatId) {
          throw new Error('clientChatId is missing');
        }

        await storage.logDebug('rating_message_sending', JSON.stringify({
          topicId,
          userId,
          clientChatId: String(clientChatId),
          hasBusinessConnection: !!businessConnectionId,
          clientLang,
          ratingText
        }));
        if (!businessConnectionId) {
          await storage.logDebug('rating_no_business_connection', 'Рейтинг уйдёт в личку бота, не в Business-чат. Проверьте, что client_message сохраняет business_connection_id в meta.');
        }

        // Always use sendMessage - it supports both business and regular messages
        // For business messages, don't use HTML parse mode (plain text)
        // For regular messages, use HTML
        ratingMsg = await api.sendMessage(
          clientChatId,
          ratingText,
          {
            businessConnectionId: businessConnectionId,
            replyMarkup: keyboard,
            parseMode: businessConnectionId ? undefined : "HTML", // Plain text for business, HTML for regular
          }
        );

        // Mark as sent
        await storage.markRatingSent(topicId, ratingMsg.message_id);
        await storage.logDebug('rating_message_sent', JSON.stringify({
          topicId,
          userId,
          messageId: ratingMsg.message_id,
          clientChatId: String(clientChatId),
          hasBusinessConnection: !!businessConnectionId,
          clientLang
        }));

        await storage.deleteMessagesForUser(userId);
        message.ack();
      } catch (sendErr: any) {
        console.error('Error sending rating message:', sendErr);
        const errorMessage = sendErr?.message || String(sendErr);
        let errorData = null;
        
        try {
          if (sendErr?.errorData) {
            errorData = sendErr.errorData;
          } else if (sendErr?.response) {
            errorData = await sendErr.response.json().catch(() => null);
          }
        } catch (e) {
          // Ignore
        }
        
        await storage.logDebug('rating_message_send_error', JSON.stringify({
          error: errorMessage,
          topicId,
          userId,
          clientChatId: String(clientChatId),
          hasBusinessConnection: !!businessConnectionId,
          clientLang,
          errorData: errorData || sendErr?.stack?.slice(0, 500),
          errorCode: errorData?.error_code,
          errorDescription: errorData?.description
        }));
        
        // Check if error is permanent (e.g., chat not found, bot blocked)
        // For permanent errors, ack the message to prevent infinite retries
        const isPermanentError = errorData && (
          errorData.error_code === 400 || // Bad Request
          errorData.error_code === 403 || // Forbidden (bot blocked)
          errorData.error_code === 404    // Not Found (chat not found)
        );
        
        if (isPermanentError) {
          await storage.logDebug('rating_message_permanent_error', JSON.stringify({
            topicId,
            errorCode: errorData.error_code,
            errorDescription: errorData.description
          }));
          message.ack(); // Don't retry permanent errors
        } else {
          message.retry(); // Retry on transient errors
        }
      }
    } catch (err: any) {
      console.error('Error processing rating queue message:', err);
      const body = message.body as RatingQueueMessage;
      await storage.logDebug('rating_queue_error', JSON.stringify({
        error: String(err?.message || err),
        topicId: body?.topicId
      }));
      
      // Retry on error (message will be retried automatically by queue)
      message.retry();
    }
  }
}
