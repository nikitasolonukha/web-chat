import { Env } from '../../domain/types';
import { parseUpdate } from '../../telegram/parse';
import { TelegramApi, escapeHtml, truncateForTelegram } from '../../telegram/api';
import { logError } from '../../logging';
import { StorageClient } from '../../storage/d1';
import { getOrCreateTopicForUser } from '../../telegram/forum';
import { searchRag, type SearchSnippet } from '../../rag/search';
import { normalizeQaText } from '../../qa/match';
import { getRagSnippetsForDraft } from '../../rag/draft-rag';
import {
  generateDraft,
  type BilingualDraft,
  translateToRussian,
  translateFromRussian,
  generateUnifiedRuDraft,
  MAX_DRAFT_LENGTH,
} from '../../rag/llm';
import { buildPrompt, buildUnifiedDraftPrompt, type UnifiedDraftItem, type ConversationHistoryEntry } from '../../rag/prompts';
import { detectLanguage } from '../../utils/detect-lang';
import { detectClientLang, looksEnglish, stripLanguageNamePrefix } from '../../qa/lang';
import { sendAccountMessage } from '../../external/account-api';
import { formatDraftMessage as formatDraftMessageShared, createDraftKeyboard as createDraftKeyboardShared } from '../../telegram/draft-format';
import { resolveLeadRuDraft } from '../../leads/generateLeadAIReply';
import {
  buildLeadSourceBlock,
  generateLeadIngestDraft,
  getLeadTopicDisplayName,
} from './leads-ingest';

function normalizeLeadUsername(input: unknown): string | undefined {
  if (input == null) return undefined;
  const cleaned = String(input).trim().replace(/^@+/, '');
  if (!cleaned) return undefined;
  if (!/^[A-Za-z0-9_]{5,32}$/.test(cleaned)) return undefined;
  return cleaned;
}

function normalizeLeadAccessHash(input: unknown): string | undefined {
  if (input == null) return undefined;
  const cleaned = String(input).trim();
  if (!/^-?\d+$/.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * Determine if a callback is from a lead conversation.
 * Primary criterion: chat_id == LEADS_SUPERGROUP_ID
 * Fallback: check project_id in message meta (for edge cases)
 */
function isLeadCallback(env: Env, supergroupId: string | number): boolean {
  if (!env.LEADS_SUPERGROUP_ID) return false;
  return String(supergroupId) === String(env.LEADS_SUPERGROUP_ID);
}

async function isLeadConversationByMeta(
  storage: StorageClient,
  userId: string
): Promise<boolean> {
  const lastMessages = await storage.getLastMessages(userId, 5);
  for (const msg of lastMessages) {
    if ((msg.role === 'client' || msg.role === 'client_edit') && msg.meta) {
      try {
        const meta = JSON.parse(msg.meta);
        if (meta.project_id === 'aso_testers_leads' || meta.project_id === 'reviews_ratings_leads') {
          return true;
        }
      } catch {
        // ignore
      }
    }
  }
  return false;
}

/** Текст не перефразировать: "?", "!", и т.п. оставляем как есть в RU-блоке. */
function shouldPreserveTextAsIs(text: string): boolean {
  const t = text.trim();
  if (t.length === 0) return true;
  if (t.length <= 2 && /^[?!.\s\u003F\u0021\u00BF]+$/u.test(t)) return true;
  if (t === '?' || t === '!') return true;
  return false;
}

type ClientDraftItem =
  | { type: 'text'; text: string }
  | { type: 'media'; mediaType: string; link?: string; caption?: string; stickerEmoji?: string | null };

const recreateDebounceByUser = new Map<string, number>();
const RECREATE_DEBOUNCE_MS = 350;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Маркер вложения в блоке «Клиент (RU)»: photo → 📷 Фото, sticker → 🧷 Стикер 🙂, animation → 🎞 GIF, и т.д. */
function formatAttachmentMarker(
  _N: number,
  type: 'photo' | 'document' | 'video' | 'voice' | 'audio' | 'sticker' | 'animation' | 'video_note' | string | undefined,
  _filename?: string | null,
  stickerEmoji?: string | null
): string {
  const t = (type ?? '').toLowerCase();
  if (t === 'photo') return '📷 Фото';
  if (t === 'document') return '📄 Документ';
  if (t === 'sticker') return stickerEmoji ? `🧷 Стикер ${stickerEmoji}` : '🧷 Стикер';
  if (t === 'animation') return '🎞 GIF';
  if (t === 'video') return '🎥 Видео';
  if (t === 'voice') return '🎤 Голосовое';
  if (t === 'audio') return '🎵 Аудио';
  if (t === 'video_note') return '📹 Видеосообщение';
  return `📎 Вложение: ${t || 'file'}`;
}

function toTgInternalChatId(supergroupId: string | number): string | null {
  const raw = String(supergroupId ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('-100')) return raw.slice(4);
  if (raw.startsWith('-')) return raw.slice(1);
  return raw;
}

function buildTopicMessageLink(supergroupId: string | number, messageId: number): string | null {
  const chatId = toTgInternalChatId(supergroupId);
  if (!chatId || !messageId) return null;
  return `https://t.me/c/${chatId}/${messageId}`;
}

function renderClientDraftItem(item: ClientDraftItem, index: number): string {
  if (item.type === 'text') return item.text;
  const marker = formatAttachmentMarker(index, item.mediaType, undefined, item.stickerEmoji);
  const linkBlock = item.link ? `${marker} -> Открыть\n${item.link}` : `${marker} -> Открыть`;
  const caption = item.caption?.trim();
  return caption ? `${linkBlock}\n↳ Подпись:\n${caption}` : linkBlock;
}

function parseClientDraftItems(rangeMessages: Array<{ text: string; meta?: string }>): ClientDraftItem[] {
  const items: ClientDraftItem[] = [];
  for (const m of rangeMessages) {
    let ru = m.text;
    let hasAttachment = false;
    let attachmentType: string | undefined;
    let stickerEmoji: string | null = null;
    let link: string | undefined;
    if (m.meta) {
      try {
        const o = JSON.parse(m.meta) as Record<string, unknown>;
        if (typeof o.ru_text === 'string' && (o.ru_text as string).trim()) ru = o.ru_text as string;
        if (o.has_attachment && o.attachment_type) {
          hasAttachment = true;
          attachmentType = String(o.attachment_type);
          if (typeof o.sticker_emoji === 'string') stickerEmoji = o.sticker_emoji as string;
          if (typeof o.topic_message_id === 'number' && (typeof o.topic_chat_id === 'string' || typeof o.topic_chat_id === 'number')) {
            const maybeLink = buildTopicMessageLink(o.topic_chat_id as string | number, o.topic_message_id as number);
            if (maybeLink) link = maybeLink;
          }
        }
      } catch { /* ignore */ }
    }
    if (hasAttachment && attachmentType) {
      items.push({
        type: 'media',
        mediaType: attachmentType,
        link,
        caption: ru?.trim() ? ru : undefined,
        stickerEmoji,
      });
    } else if (ru?.trim()) {
      items.push({ type: 'text', text: ru });
    }
  }
  return items;
}

/** Собрать «Клиент (RU)» из сообщений: для вложений — маркер + ссылка + caption; для текста — ru_text. */
function buildClientRuSummaryFromMessages(
  rangeMessages: Array<{ text: string; meta?: string }>
): string {
  const parsed = parseClientDraftItems(rangeMessages);
  const lines: string[] = [];
  let mediaN = 0;
  for (const item of parsed) {
    if (item.type === 'media') mediaN++;
    lines.push(renderClientDraftItem(item, mediaN));
  }
  return lines.join('\n\n');
}

/** Собрать UnifiedDraftItem[] из rangeMessages с маркерами вложений (N) для RAG/промпта. */
function buildUnifiedDraftItemsFromMessages(
  rangeMessages: Array<{ text: string; meta?: string }>
): UnifiedDraftItem[] {
  let attachmentIndex = 0;
  return rangeMessages.map((m) => {
    let ru = m.text;
    let lang = 'en';
    let attachmentInfo: string | null = null;
    let stickerEmoji: string | null = null;
    if (m.meta) {
      try {
        const o = JSON.parse(m.meta) as Record<string, unknown>;
        if (o.has_attachment && o.attachment_type) {
          attachmentIndex++;
          attachmentInfo = String(o.attachment_type);
          if (typeof o.sticker_emoji === 'string') stickerEmoji = o.sticker_emoji as string;
          const topicMessageId = typeof o.topic_message_id === 'number' ? o.topic_message_id : undefined;
          const topicChatId = (typeof o.topic_chat_id === 'string' || typeof o.topic_chat_id === 'number')
            ? (o.topic_chat_id as string | number)
            : undefined;
          const link = topicMessageId != null && topicChatId != null
            ? buildTopicMessageLink(topicChatId, topicMessageId)
            : null;
          const marker = formatAttachmentMarker(attachmentIndex, o.attachment_type as string, undefined, stickerEmoji);
          const caption = m.text ? `\n↳ Подпись:\n${m.text}` : '';
          ru = link ? `${marker} -> Открыть\n${link}${caption}` : `${marker}${caption}`;
        } else if (typeof o.ru_text === 'string') ru = o.ru_text as string;
        if (typeof o.lang === 'string') lang = o.lang;
      } catch { /* ignore */ }
    }
    return { original_text: m.text, ru_text: ru, lang, attachment_info: attachmentInfo };
  });
}

const DRAFT_SEP = '────────────────────';

/** Alias: use shared format for support and leads. */
function formatDraftMessage(clientRuSummary: string, draftRu: string, pendingFlag: 0 | 1, clientUserId?: string): string {
  return formatDraftMessageShared(clientRuSummary, draftRu, pendingFlag, clientUserId);
}

function createDraftKeyboard(topicId: number, isClosed: boolean = false, isAnon?: boolean): any {
  return createDraftKeyboardShared(topicId, isClosed, isAnon ?? false);
}

function isMessageThreadNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /message thread not found/i.test(msg);
}

async function recreateTopicForUser(
  storage: StorageClient,
  api: TelegramApi,
  supergroupId: number | string,
  userId: string,
  displayName?: string
): Promise<number> {
  const name = (displayName || `Client ${userId}`).slice(0, 120);
  const { topicId } = await api.createForumTopic(supergroupId, name);
  await storage.upsertConversation(userId, Number(supergroupId), topicId, Date.now());
  return topicId;
}

/** Отправить вложение в топик отдельным сообщением (Draft всегда последний, replyTo не используем). */
async function forwardAttachmentToTopic(
  env: Env,
  api: TelegramApi,
  supergroupId: number | string,
  topicId: number,
  fileId: string | undefined,
  attachmentType: string | undefined
): Promise<number | null> {
  if (!fileId) return null;
  const type = (attachmentType ?? 'document') as 'photo' | 'document' | 'video' | 'voice' | 'audio' | 'sticker' | 'animation' | 'video_note';
  try {
    const sent = await api.sendAttachment(supergroupId, fileId, type, { threadId: topicId });
    return typeof sent?.message_id === 'number' ? sent.message_id : null;
  } catch (e: any) {
    console.error('forwardAttachmentToTopic error:', e?.message ?? e);
    logError(env, 'telegram', 'TG_SEND_FAILED', e, {
      action: 'sendAttachment',
      topic_id: topicId,
    }).catch(() => {});
    if (isMessageThreadNotFoundError(e)) throw e;
    return null;
  }
}

async function persistAttachmentTopicMeta(
  storage: StorageClient,
  userId: string,
  tgMessageId: number | undefined,
  topicMessageId: number | null,
  supergroupId: number | string
): Promise<void> {
  if (!tgMessageId || !topicMessageId) return;
  try {
    const existing = await storage.getMessageByTgMessageId(userId, tgMessageId);
    if (!existing) return;
    const metaObj = existing.meta ? JSON.parse(existing.meta) as Record<string, unknown> : {};
    metaObj.topic_message_id = topicMessageId;
    metaObj.topic_chat_id = String(supergroupId);
    await storage.updateMessageTextByTgMessageId(userId, tgMessageId, existing.text || '', JSON.stringify(metaObj));
  } catch {
    // best effort only
  }
}

async function recreateDraftAtBottom(
  env: Env,
  api: TelegramApi,
  storage: StorageClient,
  params: {
    userId: string;
    supergroupId: number | string;
    topicId: number;
    draftBody: string;
    keyboard: any;
    currentDraftId?: number | null;
  }
): Promise<number | null> {
  const debounceKey = `${params.userId}:${params.topicId}`;
  const token = Date.now();
  recreateDebounceByUser.set(debounceKey, token);
  await sleep(RECREATE_DEBOUNCE_MS);
  if (recreateDebounceByUser.get(debounceKey) !== token) return null;

  const latestConv = await storage.getConversation(params.userId);
  const latestDraftId = latestConv?.draft_support_message_id ?? null;
  if (params.currentDraftId != null && latestDraftId !== params.currentDraftId) return null;

  if (latestDraftId != null) {
    try {
      await api.deleteMessage(params.supergroupId, latestDraftId);
    } catch (deleteErr: any) {
      await storage.logDebug('draft_delete_failed', JSON.stringify({
        user_id: params.userId,
        topic_id: params.topicId,
        old_draft_id: latestDraftId,
        error: String(deleteErr?.message || deleteErr),
      }));
    }
  }

  let effectiveTopicId = params.topicId;
  let supportMsg: any;
  try {
    supportMsg = await api.sendMessage(params.supergroupId, params.draftBody, {
      threadId: effectiveTopicId,
      replyMarkup: params.keyboard,
    });
  } catch (e) {
    if (isMessageThreadNotFoundError(e)) {
      effectiveTopicId = await recreateTopicForUser(storage, api, params.supergroupId, params.userId, params.userId);
      await storage.moveLastSuggestedToTopic(params.userId, effectiveTopicId);
      supportMsg = await api.sendMessage(params.supergroupId, params.draftBody, {
        threadId: effectiveTopicId,
        replyMarkup: params.keyboard,
      });
    } else {
      throw e;
    }
  }

  await storage.setDraftSupportMessageId(params.userId, supportMsg.message_id);
  await storage.updateLastSuggestedSupportMessageIdByTopic(effectiveTopicId, supportMsg.message_id);
  return supportMsg.message_id;
}

function formatBilingualDraft(ruText: string, clientText: string, lang: string, isClosed: boolean = false): string {
  const safeRu = escapeHtml(truncateForTelegram(ruText, 1000));
  const safeClient = escapeHtml(truncateForTelegram(clientText, 1000));
  return `Draft (RU):\n${safeRu}\n\nDraft (Client):\n${safeClient}`;
}

const HISTORY_TRUNCATE = 160;

/**
 * conversationLanguage = lastTextMessageLanguage ?? previousConversationLanguage
 * Photo/attachment MUST NOT reset language.
 */
function getLangAndClientSample(
  items: UnifiedDraftItem[],
  conv: { last_client_lang?: string | null } | null,
  fallbackClientText?: string
): { lang: string; clientSample?: string } {
  const lastWithText = [...items].reverse().find((i) => i.original_text && i.original_text.trim().length >= 1);
  const lang = lastWithText?.lang ?? (conv?.last_client_lang && conv.last_client_lang !== '' ? conv.last_client_lang : 'en');
  const clientSample = lastWithText?.original_text?.trim() || fallbackClientText?.trim() || undefined;
  return { lang, clientSample };
}

async function getConversationHistory(
  storage: StorageClient,
  userId: string,
  beforeId: number
): Promise<ConversationHistoryEntry[]> {
  const prev = await storage.getMessagesBeforeId(userId, beforeId, 18);
  return prev.map((m) => {
    let text = m.text ?? '';
    if (m.role === 'client' || m.role === 'client_edit') {
      if (m.meta) {
        try {
          const o = JSON.parse(m.meta) as Record<string, unknown>;
          if (typeof o.ru_text === 'string' && (o.ru_text as string).trim()) text = o.ru_text as string;
        } catch { /* ignore */ }
      }
    }
    if (text.length > HISTORY_TRUNCATE) text = text.slice(0, HISTORY_TRUNCATE - 3) + '...';
    return {
      role: m.role === 'support' ? 'support' : 'client',
      text,
    };
  });
}

async function getClientMessagesForActiveDraftRange(
  storage: StorageClient,
  userId: string,
  fromId: number,
  toId: number
): Promise<Array<{ text: string; meta?: string }>> {
  if (toId < fromId) return [];
  const lastSupportReplyId = await storage.getLastRealSupportReplyId(userId);
  const effectiveFrom = lastSupportReplyId != null ? Math.max(fromId, lastSupportReplyId + 1) : fromId;
  if (effectiveFrom > toId) return [];
  return storage.getClientMessagesInIdRange(userId, effectiveFrom, toId);
}

function createRatingKeyboard(topicId: number, conversationId?: number): any {
  // Format: rate|convId|topicId|score (conversationId = topicId in our system)
  const convId = conversationId || topicId;
  return {
    inline_keyboard: [
      [
        { text: '⭐️1', callback_data: `rate|${convId}|${topicId}|1` },
        { text: '⭐️2', callback_data: `rate|${convId}|${topicId}|2` },
        { text: '⭐️3', callback_data: `rate|${convId}|${topicId}|3` },
        { text: '⭐️4', callback_data: `rate|${convId}|${topicId}|4` },
        { text: '⭐️5', callback_data: `rate|${convId}|${topicId}|5` },
      ],
    ],
  };
}

export async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  let storage: StorageClient | null = null;

  try {
    if (!env.DB) {
      console.error('Critical Error: env.DB (D1) binding is missing.');
      return new Response('D1 Missing', { status: 200 });
    }

    storage = new StorageClient(env.DB);
    const supergroupId = env.SUPERGROUP_ID;

    // Читаем body ОДИН раз
    const rawText = await request.text();
    const rawSnippet = rawText.slice(0, 1500);
    await storage.logDebug('webhook_hit', rawSnippet);

    // Проверка webhook secret (если задан)
    if (env.WEBHOOK_SECRET) {
      const secretHeader =
        request.headers.get('x-webhook-secret') ||
        request.headers.get('x-telegram-bot-api-secret-token');
      if (secretHeader !== env.WEBHOOK_SECRET) {
        await storage.logDebug('secret_mismatch', null);
        // Возвращаем 200 OK, чтобы Telegram не ретраил
        return new Response('OK', { status: 200 });
      }
    }

    let update: any;
    try {
      update = rawText ? JSON.parse(rawText) : {};
    } catch (e: any) {
      await storage.logDebug('json_parse_error', String(e?.message ?? e));
      return new Response('OK', { status: 200 });
    }

    // Handle business_connection updates (Telegram Business API).
    // These updates don't contain a message, only connection info for the business account.
    const bc = update?.business_connection;
    if (bc && bc.id) {
      const connectionId = String(bc.id);
      const accountId =
        (bc.user && (bc.user.id != null ? String(bc.user.id) : bc.user.username)) ||
        (bc.user_id != null ? String(bc.user_id) : 'unknown');
      try {
        await storage.upsertBusinessConnection(accountId || 'unknown', connectionId);
        await storage.logDebug(
          'business_connection_saved',
          JSON.stringify({ account_id: accountId || 'unknown', connection_id: connectionId })
        );
      } catch (err: any) {
        console.error('Failed to persist business_connection', err?.message ?? err);
        await storage.logDebug(
          'business_connection_save_error',
          String(err?.message ?? err)
        );
      }
      // Nothing else to do for this update; acknowledge OK so Telegram doesn't retry.
      return new Response('OK', { status: 200 });
    }

    const parsed = parseUpdate(update);
    await storage.logDebug('parsed', JSON.stringify(parsed).slice(0, 1500));
    
    // Debug: log if edited_message detected
    if (update.edited_message || update.edited_business_message) {
      await storage.logDebug('edited_update_detected', JSON.stringify({
        has_edited_message: !!update.edited_message,
        has_edited_business_message: !!update.edited_business_message,
        parsed_kind: parsed.kind,
        user_id: parsed.userId,
        msg_id: parsed.tgMessageId,
      }));
    }

    const isLeadChat = env.LEADS_SUPERGROUP_ID && parsed.supergroupId != null && String(parsed.supergroupId) === String(env.LEADS_SUPERGROUP_ID);
    const telegramToken = (isLeadChat && env.LEADS_BOT_TOKEN) ? env.LEADS_BOT_TOKEN : env.TELEGRAM_BOT_TOKEN;
    const api = new TelegramApi(telegramToken);

    if (parsed.kind === 'ignore') {
      await storage.logDebug('ignored', null);
      return new Response('OK');
    }

    // Handle edited messages (client_edit)
    if (parsed.kind === 'client_edit' && parsed.userId && parsed.tgMessageId) {
      try {
        await storage.logDebug('edited_message_start', `user=${parsed.userId}, msg_id=${parsed.tgMessageId}, text=${parsed.text?.slice(0, 50)}`);
        
        const newText = parsed.text || '';
        
        // Get conversation first to get topic_id
        const conv = await storage.getConversation(parsed.userId);
        if (!conv) {
          await storage.logDebug('edited_message_no_conv', JSON.stringify({
            user_id: parsed.userId,
            msg_id: parsed.tgMessageId,
            text_preview: newText.slice(0, 50),
          }));
          // No conversation - maybe it's a new user, just update message in D1 if exists
          const updated = await storage.updateMessageTextByTgMessageId(parsed.userId, parsed.tgMessageId, newText);
          await storage.logDebug('edited_message_no_conv_d1_update', JSON.stringify({
            user_id: parsed.userId,
            msg_id: parsed.tgMessageId,
            updated,
          }));
          return new Response('OK');
        }
        
        await storage.logDebug('edited_message_conv_found', JSON.stringify({
          user_id: parsed.userId,
          topic_id: conv.topic_id,
          msg_id: parsed.tgMessageId,
        }));
        
        const lang = (conv.last_client_lang != null && conv.last_client_lang !== '') ? conv.last_client_lang : (detectClientLang(newText) === 'ru' ? 'ru' : 'en');
        const ruText = shouldPreserveTextAsIs(newText) ? newText : (lang === 'ru' ? newText : await translateToRussian(env, newText));
        const metaObj: Record<string, unknown> = { ru_text: ruText, lang };
        if (parsed.hasAttachment) {
          metaObj.has_attachment = 1;
          if (parsed.attachmentType) metaObj.attachment_type = parsed.attachmentType;
          if (parsed.fileId) metaObj.file_id = parsed.fileId;
          if (parsed.attachmentFileName) metaObj.attachment_file_name = parsed.attachmentFileName;
          if (parsed.stickerEmoji) metaObj.sticker_emoji = parsed.stickerEmoji;
        }
        const newMeta = JSON.stringify(metaObj);

        const updated = await storage.updateMessageTextByTgMessageId(parsed.userId, parsed.tgMessageId, newText, newMeta);
        if (!updated) {
          await storage.logDebug('edited_message_not_found_fallback', `user=${parsed.userId}, msg_id=${parsed.tgMessageId}`);
          await storage.appendMessage(parsed.userId, 'client_edit', newText, Date.now(), parsed.tgMessageId, newMeta);
        }

        const lastSuggested = await storage.getLastSuggestedSuggestion(parsed.userId);
        if (!lastSuggested || !lastSuggested.support_message_id) {
          await storage.updateConversationContext(parsed.userId, newText, lang, conv.conversation_summary || null, conv.intent || null);
          return new Response('OK');
        }

        if ((conv.draft_is_frozen ?? 0) === 1) {
          await storage.logDebug('edited_message_frozen', `user=${parsed.userId}, topic=${conv.topic_id}`);
          return new Response('OK');
        }

        const anchorId = conv.draft_anchor_message_id ?? null;
        const lastId = conv.draft_last_included_message_id ?? null;
        if (anchorId == null || lastId == null) {
          await storage.updateConversationContext(parsed.userId, newText, lang, conv.conversation_summary || null, conv.intent || null);
          return new Response('OK');
        }

        const rangeMessages = await getClientMessagesForActiveDraftRange(storage, parsed.userId, anchorId, lastId);
        const items = buildUnifiedDraftItemsFromMessages(rangeMessages);
        const aggregatedRu = items.map((i) => i.ru_text).join('\n\n');
        const lastLang = items.length ? items[items.length - 1].lang : 'en';
        const isLeadChatEdit =
          env.LEADS_SUPERGROUP_ID != null &&
          String(conv.supergroup_id) === String(env.LEADS_SUPERGROUP_ID);
        const qaScopeEdit = isLeadChatEdit ? 'lead' : 'support';
        let ragSnips: SearchSnippet[] = [];
        try {
          ragSnips = await getRagSnippetsForDraft(env, storage, items, lastLang, qaScopeEdit);
        } catch (e) {
          await storage.logDebug('edited_rag_error', String((e as any)?.message || e));
        }
        const conversationHistory = await getConversationHistory(storage, parsed.userId, anchorId);
        const ruDraft = isLeadChatEdit
          ? await resolveLeadRuDraft(env, storage, items, conversationHistory, ragSnips)
          : await generateUnifiedRuDraft(
              env,
              buildUnifiedDraftPrompt({
                items,
                ragSnippets: ragSnips,
                conversationHistory,
                variant: 'support',
              })
            );
        const { lang: transLang, clientSample: transSample } = getLangAndClientSample(items, conv, newText);
        const suggestionText = await translateFromRussian(
          env,
          ruDraft,
          transLang,
          transSample,
          isLeadChatEdit ? 'lead' : 'support'
        );
        const draftBody = formatDraftMessage(aggregatedRu, ruDraft, 0, parsed.userId);
        const keyboard = createDraftKeyboard(conv.topic_id, conv.status === 'closed');

        try {
          await recreateDraftAtBottom(env, api, storage, {
            userId: parsed.userId,
            supergroupId: String(conv.supergroup_id),
            topicId: conv.topic_id,
            draftBody,
            keyboard,
            currentDraftId: conv.draft_support_message_id ?? lastSuggested.support_message_id ?? null,
          });
        } catch (recreateErr: any) {
          await storage.logDebug('edited_draft_update_error', JSON.stringify({ error: String(recreateErr?.message || recreateErr), user_id: parsed.userId, topic_id: conv.topic_id }));
          logError(env, 'telegram', 'TG_SEND_FAILED', recreateErr, {
            user_id: parsed.userId,
            topic_id: conv.topic_id,
            action: 'recreateDraftAtBottom',
          }).catch(() => {});
        }
        await storage.updateUnifiedDraftByTopic(conv.topic_id, ruDraft, suggestionText, aggregatedRu, transLang, Date.now());
        await storage.updateConversationContext(parsed.userId, newText, transLang, conv.conversation_summary || null, conv.intent || null);
        await storage.logDebug('edited_message_handled', JSON.stringify({ user_id: parsed.userId, msg_id: parsed.tgMessageId, topic_id: conv.topic_id, draft_updated: true }));
        
      } catch (err: any) {
        console.error('Error handling edited message:', err);
        await storage.logDebug('edited_message_error', JSON.stringify({
          error: String(err?.message || err),
          stack: err?.stack?.slice(0, 300),
          user_id: parsed.userId,
          msg_id: parsed.tgMessageId,
        }));
        logError(env, 'callback', 'EDITED_MESSAGE_ERROR', err, {
          user_id: parsed.userId,
          msg_id: parsed.tgMessageId,
        }).catch(() => {});
      } finally {
        await storage.setDraftPending(parsed.userId, 0);
      }
      
      return new Response('OK');
    }

    // Handle attachments without text
    if (parsed.kind === 'client_attachment_without_text' && parsed.userId) {
      try {
        await storage.logDebug('attachment_without_text', JSON.stringify({
          user_id: parsed.userId,
          attachment_type: parsed.attachmentType,
          file_id: parsed.fileId,
        }));
        
        const convForLang = await storage.getConversation(parsed.userId);
        const lang = (convForLang?.last_client_lang != null && convForLang.last_client_lang !== '')
          ? convForLang.last_client_lang
          : 'en';
        const activeSupergroupIdAtt =
          isLeadChat && env.LEADS_SUPERGROUP_ID ? String(env.LEADS_SUPERGROUP_ID) : String(supergroupId);

        let topicId = await getOrCreateTopicForUser(
          storage,
          api,
          activeSupergroupIdAtt,
          parsed.userId,
          parsed.displayName || parsed.userId
        );
        
        const ts = Date.now();
        const caption = parsed.text || '';
        const metaObj: Record<string, unknown> = {
          has_attachment: 1,
          ru_text: caption,
          lang,
          attachment_type: parsed.attachmentType,
          file_id: parsed.fileId,
        };
        if (parsed.attachmentFileName) metaObj.attachment_file_name = parsed.attachmentFileName;
        if (parsed.stickerEmoji) metaObj.sticker_emoji = parsed.stickerEmoji;
        if (parsed.businessConnectionId) metaObj.business_connection_id = parsed.businessConnectionId;
        const meta = JSON.stringify(metaObj);

        const msgId = await storage.appendMessage(parsed.userId, 'client', caption, ts, parsed.tgMessageId, meta);
        if (msgId === false) {
          await storage.logDebug('attachment_dedupe', `user=${parsed.userId}, tg_message_id=${parsed.tgMessageId}`);
          return new Response('OK');
        }

        if (/^lead_[unf]:/.test(parsed.userId)) {
          const convLeadAtt = await storage.getConversation(parsed.userId);
          if (!convLeadAtt?.topic_id) {
            await storage.logDebug('lead_attachment_no_topic_skip_draft', String(parsed.userId));
            return new Response('OK');
          }
        }

        const conv = await storage.getConversation(parsed.userId);
        if (conv && conv.status === 'closed') {
          await storage.reopenConversation(topicId);
        }
        const currentConv = await storage.getConversation(parsed.userId);
        const clientId = currentConv?.user_id ?? parsed.userId;
        const draftSupportId = currentConv?.draft_support_message_id ?? null;
        const hasDraft = draftSupportId != null;

        if (hasDraft) {
          await storage.updateDraftLastIncludedId(parsed.userId, msgId);
          const anchorId = currentConv?.draft_anchor_message_id ?? msgId;
          const fromId = anchorId;
          const toId = msgId;
          const frozen = (currentConv?.draft_is_frozen ?? 0) === 1;
          const isEditingAtt = await storage.isInEditMode(topicId);
          const skipRebuildAtt = frozen || isEditingAtt;

          let topicAttachmentMessageId: number | null = null;
          try {
            topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupIdAtt, topicId, parsed.fileId, parsed.attachmentType);
          } catch (e) {
            if (isMessageThreadNotFoundError(e)) {
              topicId = await recreateTopicForUser(storage, api, activeSupergroupIdAtt, parsed.userId, parsed.displayName || parsed.userId);
              topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupIdAtt, topicId, parsed.fileId, parsed.attachmentType);
            }
          }
          await persistAttachmentTopicMeta(storage, parsed.userId, parsed.tgMessageId, topicAttachmentMessageId, activeSupergroupIdAtt);

          if (skipRebuildAtt) {
            const rangeMessages = await getClientMessagesForActiveDraftRange(storage, parsed.userId, fromId, toId);
            const clientRuSummary = buildClientRuSummaryFromMessages(rangeMessages);
            const lastSuggested = await storage.getLastSuggestedSuggestion(parsed.userId);
            if (lastSuggested?.ru_text != null) {
              await storage.updateSuggestionClientTextByTopic(topicId, clientRuSummary);
              await storage.setDraftPending(clientId, 1);
              const draftBody = formatDraftMessage(clientRuSummary, lastSuggested.ru_text, 1, clientId);
              const keyboard = createDraftKeyboard(topicId, currentConv?.status === 'closed');
              await recreateDraftAtBottom(env, api, storage, {
                userId: clientId,
                supergroupId: activeSupergroupIdAtt,
                topicId,
                draftBody,
                keyboard,
                currentDraftId: draftSupportId,
              });
            }
          } else {
            try {
              await storage.setDraftPending(clientId, 0);
              const rangeMessages = await getClientMessagesForActiveDraftRange(storage, parsed.userId, fromId, toId);
              const items = buildUnifiedDraftItemsFromMessages(rangeMessages);
              const aggregatedRu = items.map((i) => i.ru_text).join('\n\n');
              const { lang: transLangAtt, clientSample: transSampleAtt } = getLangAndClientSample(items, currentConv, undefined);
              const isLeadAtt =
                env.LEADS_SUPERGROUP_ID != null &&
                currentConv != null &&
                String(currentConv.supergroup_id) === String(env.LEADS_SUPERGROUP_ID);
              const qaScopeAtt = isLeadAtt ? 'lead' : 'support';
              let ragSnips: SearchSnippet[] = [];
              try {
                ragSnips = await getRagSnippetsForDraft(env, storage, items, transLangAtt, qaScopeAtt);
              } catch (e) {
                await storage.logDebug('attachment_rag_error', String((e as any)?.message || e));
              }
              const conversationHistoryAtt = await getConversationHistory(storage, parsed.userId, fromId);
              let ruDraft = isLeadAtt
                ? await resolveLeadRuDraft(env, storage, items, conversationHistoryAtt, ragSnips)
                : await generateUnifiedRuDraft(
                    env,
                    buildUnifiedDraftPrompt({
                      items,
                      ragSnippets: ragSnips,
                      conversationHistory: conversationHistoryAtt,
                      variant: 'support',
                    })
                  );
              if (!ruDraft || ruDraft.length < 10) {
                ruDraft = 'Я пока не читаю скрины. Напишите, пожалуйста, текстом, что на изображении и что нужно проверить.';
              }
              const suggestionText = await translateFromRussian(
                env,
                ruDraft,
                transLangAtt,
                transSampleAtt,
                isLeadAtt ? 'lead' : 'support'
              );
              const draftBody = formatDraftMessage(aggregatedRu, ruDraft, 0, clientId);
              const keyboard = createDraftKeyboard(topicId, false);
              await recreateDraftAtBottom(env, api, storage, {
                userId: clientId,
                supergroupId: activeSupergroupIdAtt,
                topicId,
                draftBody,
                keyboard,
                currentDraftId: draftSupportId,
              });
              await storage.updateUnifiedDraftByTopic(topicId, ruDraft, suggestionText, aggregatedRu, transLangAtt, Date.now());
            } finally {
              await storage.setDraftPending(clientId, 0);
            }
          }
        } else {
          await storage.setDraftAnchorsById(parsed.userId, msgId, msgId);
          let topicAttachmentMessageId: number | null = null;
          try {
            topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupIdAtt, topicId, parsed.fileId, parsed.attachmentType);
          } catch (e) {
            if (isMessageThreadNotFoundError(e)) {
              topicId = await recreateTopicForUser(storage, api, activeSupergroupIdAtt, parsed.userId, parsed.displayName || parsed.userId);
              topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupIdAtt, topicId, parsed.fileId, parsed.attachmentType);
            }
          }
          await persistAttachmentTopicMeta(storage, parsed.userId, parsed.tgMessageId, topicAttachmentMessageId, activeSupergroupIdAtt);
          const link = topicAttachmentMessageId ? buildTopicMessageLink(activeSupergroupIdAtt, topicAttachmentMessageId) : null;
          const marker = formatAttachmentMarker(1, parsed.attachmentType ?? 'file', undefined, parsed.stickerEmoji ?? undefined);
          const clientBlockFirst = link
            ? `${marker} -> Открыть\n${link}${caption ? `\n↳ Подпись:\n${caption}` : ''}`
            : `${marker}${caption ? `\n↳ Подпись:\n${caption}` : ''}`;
          const items: UnifiedDraftItem[] = [{ original_text: caption, ru_text: clientBlockFirst, lang, attachment_info: parsed.attachmentType ?? 'file' }];
          const conversationHistoryNew = await getConversationHistory(storage, parsed.userId, msgId);
          const isLeadFirstAtt =
            isLeadChat ||
            (env.LEADS_SUPERGROUP_ID != null &&
              currentConv != null &&
              String(currentConv.supergroup_id) === String(env.LEADS_SUPERGROUP_ID));
          let ruDraft = isLeadFirstAtt
            ? await resolveLeadRuDraft(env, storage, items, conversationHistoryNew, [])
            : await generateUnifiedRuDraft(
                env,
                buildUnifiedDraftPrompt({
                  items,
                  ragSnippets: [],
                  conversationHistory: conversationHistoryNew,
                  variant: 'support',
                })
              );
          if (!ruDraft || ruDraft.length < 10) {
            ruDraft = 'Я пока не читаю скрины. Напишите, пожалуйста, текстом, что на изображении и что нужно проверить.';
          }
          const suggestionText = await translateFromRussian(
            env,
            ruDraft,
            lang,
            caption || undefined,
            isLeadFirstAtt ? 'lead' : 'support'
          );
          await storage.setDraftPending(clientId, 0);
          const draftBody = formatDraftMessage(clientBlockFirst, ruDraft, 0, clientId);
          const keyboard = createDraftKeyboard(topicId, false);
          const supportMsgId = await recreateDraftAtBottom(env, api, storage, {
            userId: parsed.userId,
            supergroupId: activeSupergroupIdAtt,
            topicId,
            draftBody,
            keyboard,
            currentDraftId: null,
          });
          if (supportMsgId == null) return new Response('OK');
          await storage.saveUnifiedDraftSuggestion(
            parsed.userId,
            topicId,
            ruDraft,
            suggestionText,
            clientBlockFirst,
            lang,
            Date.now(),
            supportMsgId
          );
        }

        await storage.logDebug('attachment_handled', JSON.stringify({
          user_id: parsed.userId,
          attachment_type: parsed.attachmentType,
          lang: lang,
          hasDraft,
        }));
        
      } catch (err: any) {
        console.error('Error handling attachment without text:', err);
        await storage.logDebug('attachment_error', JSON.stringify({
          error: String(err?.message || err),
          user_id: parsed.userId,
        }));
        logError(env, 'callback', 'ATTACHMENT_HANDLER_ERROR', err, {
          user_id: parsed.userId,
        }).catch(() => {});
      }
      
      return new Response('OK');
    }

    if (parsed.kind === 'client_message' && parsed.userId) {
      const clientText = parsed.text || '';
      const activeSupergroupId =
        isLeadChat && env.LEADS_SUPERGROUP_ID ? String(env.LEADS_SUPERGROUP_ID) : String(supergroupId);

      if (clientText.startsWith('/')) {
        await storage.logDebug('client_command_ignored', `user=${parsed.userId}, text=${clientText.slice(0, 100)}`);
        return new Response('OK');
      }

      const ts = Date.now();
      const conv0 = await storage.getConversation(parsed.userId);
      const lang = (conv0?.last_client_lang != null && conv0.last_client_lang !== '') ? conv0.last_client_lang : (detectClientLang(clientText) === 'ru' ? 'ru' : 'en');
      const ruText = shouldPreserveTextAsIs(clientText) ? clientText : (lang === 'ru' ? clientText : await translateToRussian(env, clientText));

      const metaObj: Record<string, unknown> = { ru_text: ruText, lang };
      if (parsed.businessConnectionId) metaObj.business_connection_id = parsed.businessConnectionId;
      if (parsed.hasAttachment) {
        metaObj.has_attachment = 1;
        if (parsed.attachmentType) metaObj.attachment_type = parsed.attachmentType;
        if (parsed.fileId) metaObj.file_id = parsed.fileId;
        if (parsed.attachmentFileName) metaObj.attachment_file_name = parsed.attachmentFileName;
        if (parsed.stickerEmoji) metaObj.sticker_emoji = parsed.stickerEmoji;
      }
      const meta = JSON.stringify(metaObj);

      const msgId = await storage.appendMessage(parsed.userId, 'client', clientText, ts, parsed.tgMessageId ?? undefined, meta);
      if (msgId === false) {
        await storage.logDebug('dedupe_client', `user=${parsed.userId}, tg_message_id=${parsed.tgMessageId}`);
        return new Response('OK');
      }

      if (/^lead_[unf]:/.test(parsed.userId)) {
        const convLead = await storage.getConversation(parsed.userId);
        if (!convLead?.topic_id) {
          await storage.logDebug('lead_client_message_no_topic_skip_draft', String(parsed.userId));
          return new Response('OK');
        }
      }

      let topicId = await getOrCreateTopicForUser(storage, api, activeSupergroupId, parsed.userId, parsed.displayName || parsed.userId);
      const conv = await storage.getConversation(parsed.userId);
      if (conv && conv.status === 'closed') {
        await storage.reopenConversation(topicId);
      }
      const currentConv = await storage.getConversation(parsed.userId);

      const anchorId = currentConv?.draft_anchor_message_id ?? null;
      if (anchorId == null) {
        await storage.setDraftAnchorsById(parsed.userId, msgId, msgId);
      } else {
        await storage.updateDraftLastIncludedId(parsed.userId, msgId);
      }
      const fromId = anchorId ?? msgId;
      const toId = msgId;

      const draftSupportId = currentConv?.draft_support_message_id ?? null;
      const hasDraft = draftSupportId != null;

      const frozen = (currentConv?.draft_is_frozen ?? 0) === 1;
      const isEditing = await storage.isInEditMode(topicId);
      const skipRebuild = frozen || isEditing;
      const clientId = currentConv?.user_id ?? parsed.userId;
      let topicAttachmentMessageId: number | null = null;
      try {
        topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupId, topicId, parsed.fileId, parsed.attachmentType);
      } catch (e) {
        if (isMessageThreadNotFoundError(e)) {
          topicId = await recreateTopicForUser(storage, api, activeSupergroupId, parsed.userId, parsed.displayName || parsed.userId);
          topicAttachmentMessageId = await forwardAttachmentToTopic(env, api, activeSupergroupId, topicId, parsed.fileId, parsed.attachmentType);
        }
      }
      await persistAttachmentTopicMeta(storage, parsed.userId, parsed.tgMessageId, topicAttachmentMessageId, activeSupergroupId);
      if (skipRebuild) {
        await storage.logDebug('draft_frozen_or_editing_new_msg', `user=${parsed.userId}, topic=${topicId}`);
        await storage.updateConversationContext(parsed.userId, clientText, lang, currentConv?.conversation_summary ?? null, currentConv?.intent ?? null);
        if (draftSupportId != null) {
          const rangeMessages = await getClientMessagesForActiveDraftRange(storage, parsed.userId, fromId, toId);
          const clientRuSummary = buildClientRuSummaryFromMessages(rangeMessages);
          const lastSuggested = await storage.getLastSuggestedSuggestion(parsed.userId);
          if (lastSuggested?.ru_text != null) {
            await storage.updateSuggestionClientTextByTopic(topicId, clientRuSummary);
            await storage.setDraftPending(clientId, 1);
            const draftBody = formatDraftMessage(clientRuSummary, lastSuggested.ru_text, 1, clientId);
            const keyboard = createDraftKeyboard(topicId, currentConv?.status === 'closed');
            await recreateDraftAtBottom(env, api, storage, {
              userId: clientId,
              supergroupId: activeSupergroupId,
              topicId,
              draftBody,
              keyboard,
              currentDraftId: draftSupportId,
            });
          }
        }
        return new Response('OK');
      }

      try {
        const rangeMessages = await getClientMessagesForActiveDraftRange(storage, parsed.userId, fromId, toId);
        const items = buildUnifiedDraftItemsFromMessages(rangeMessages);
        const aggregatedRu = items.map((i) => i.ru_text).join('\n\n');
        const { lang: transLangMsg, clientSample: transSampleMsg } = getLangAndClientSample(items, currentConv ?? null, clientText);
        const qaScope = isLeadChat ? 'lead' : 'support';
        let ragSnips: SearchSnippet[] = [];
        try {
          ragSnips = await getRagSnippetsForDraft(env, storage, items, transLangMsg, qaScope);
        } catch (e) {
          await storage.logDebug('unified_draft_rag_error', String((e as any)?.message || e));
        }
        const conversationHistory = await getConversationHistory(storage, parsed.userId, fromId);
        const ruDraft = isLeadChat
          ? await resolveLeadRuDraft(env, storage, items, conversationHistory, ragSnips)
          : await generateUnifiedRuDraft(
              env,
              buildUnifiedDraftPrompt({
                items,
                ragSnippets: ragSnips,
                conversationHistory,
                variant: 'support',
              })
            );
        const suggestionText = await translateFromRussian(
          env,
          ruDraft,
          transLangMsg,
          transSampleMsg,
          isLeadChat ? 'lead' : 'support'
        );
        const clientRuSummary = aggregatedRu;

        const draftBody = formatDraftMessage(clientRuSummary, ruDraft, 0, parsed.userId);
        const keyboard = createDraftKeyboard(topicId, false);

        if (draftSupportId == null) {
          const supportMsg = await recreateDraftAtBottom(env, api, storage, {
            userId: parsed.userId,
            supergroupId: activeSupergroupId,
            topicId,
            draftBody,
            keyboard,
            currentDraftId: null,
          });
          if (supportMsg == null) return new Response('OK');
          await storage.saveUnifiedDraftSuggestion(
            parsed.userId,
            topicId,
            ruDraft,
            suggestionText,
            clientRuSummary,
            transLangMsg,
            Date.now(),
            supportMsg
          );
          await storage.logDebug('draft_created', `user=${parsed.userId}, topic=${topicId}, msg_id=${supportMsg}`);
        } else {
          await recreateDraftAtBottom(env, api, storage, {
            userId: parsed.userId,
            supergroupId: activeSupergroupId,
            topicId,
            draftBody,
            keyboard,
            currentDraftId: draftSupportId,
          });
          await storage.updateUnifiedDraftByTopic(topicId, ruDraft, suggestionText, clientRuSummary, transLangMsg, Date.now());
          await storage.logDebug('draft_updated', `user=${parsed.userId}, topic=${topicId}, msg_id=${draftSupportId}`);
        }

        const clientLower = clientText.toLowerCase();
        let intent: string | null = null;
        if (/withdraw|вывод|вывести/i.test(clientLower)) intent = 'withdrawal';
        else if (/payout|выплат|когда выплат/i.test(clientLower)) intent = 'payout_date';
        else if (/task|задач|правил/i.test(clientLower)) intent = 'task_rules';
        else if (/start|начать|заработать/i.test(clientLower)) intent = 'getting_started';
        const summary = currentConv?.conversation_summary && clientText.length < 50
          ? currentConv.conversation_summary
          : (!/^(hi|hello|привет|здравствуй)/i.test(clientText.trim()) ? `Last: ${clientText.slice(0, 100)}${intent ? `. Topic: ${intent}` : ''}` : null);
        await storage.updateConversationContext(
          parsed.userId,
          clientText,
          transLangMsg,
          summary,
          intent ?? currentConv?.intent ?? null
        );
      } catch (draftErr: any) {
        console.error('Error creating draft:', draftErr);
        await storage.logDebug('draft_creation_error', JSON.stringify({ message: String(draftErr?.message || draftErr), user: parsed.userId }));
        logError(env, 'webhook', 'DRAFT_CREATION_ERROR', draftErr, {
          user_id: parsed.userId,
          topic_id: topicId,
        }).catch(() => {});
      } finally {
        await storage.setDraftPending(clientId, 0);
      }
    }


    // Note: client_edit is now handled above (line 111) with full draft update logic
    // This old handler is removed to avoid conflicts

    // Handle callback_query (button clicks)
    if (parsed.kind === 'callback_query') {
      try {
        await storage.logDebug('callback_query_received', JSON.stringify({
          callbackQueryId: parsed.callbackQueryId,
          callbackData: parsed.callbackData,
          messageThreadId: parsed.messageThreadId,
          supergroupId: parsed.supergroupId,
        }));

        if (!parsed.callbackQueryId || !parsed.callbackData) {
          await storage.logDebug('callback_query_incomplete', JSON.stringify(parsed));
          if (parsed.callbackQueryId) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка: неполные данные', true);
          }
          return new Response('OK');
        }

        const callbackDataStr = parsed.callbackData;

        /** Inline "Создать топик" from collector chat — no message_thread_id. */
        if (callbackDataStr.startsWith('create_topic:')) {
          const topicToken = callbackDataStr.slice('create_topic:'.length);
          if (!topicToken) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка: неполные данные', true);
            return new Response('OK');
          }

          if (env.COLLECTOR_CHAT_IDS && env.COLLECTOR_CHAT_IDS.trim()) {
            try {
              const allowed = JSON.parse(env.COLLECTOR_CHAT_IDS) as unknown;
              if (Array.isArray(allowed) && allowed.length > 0 && parsed.supergroupId != null) {
                const sid = String(parsed.supergroupId);
                if (!allowed.some((a) => String(a) === sid)) {
                  await storage.logDebug('create_topic_wrong_collector', JSON.stringify({ sid, allowed }));
                  await api.answerCallbackQuery(parsed.callbackQueryId, 'Неверный чат', true);
                  return new Response('OK');
                }
              }
            } catch {
              /* ignore invalid JSON */
            }
          }

          const pending = await storage.getPendingLeadTopicToken(topicToken);
          if (!pending) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Кнопка устарела', false);
            return new Response('OK');
          }

          const storageUserId = pending.storage_user_id;
          const convExisting = await storage.getConversation(storageUserId);

          if (convExisting?.topic_id != null) {
            await api.answerCallbackQuery(parsed.callbackQueryId);
            try {
              if (parsed.supergroupId != null && parsed.tgMessageId != null) {
                await api.editMessageReplyMarkup(String(parsed.supergroupId), parsed.tgMessageId, {
                  inline_keyboard: [],
                });
                await api.editMessageText(String(parsed.supergroupId), parsed.tgMessageId, '✅ Топик создан', {
                  parseMode: '',
                });
              }
            } catch {
              /* best effort */
            }
            const usedAt = Date.now();
            await storage.markLeadTopicCallbackTokenUsed(topicToken, usedAt);
            return new Response('OK');
          }

          const lastClient = await storage.getLastClientMessageForUser(storageUserId);
          if (!lastClient?.meta) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет данных лида', true);
            return new Response('OK');
          }

          let metaObj: Record<string, unknown>;
          try {
            metaObj = JSON.parse(lastClient.meta) as Record<string, unknown>;
          } catch {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет данных лида', true);
            return new Response('OK');
          }

          const projectId = metaObj.project_id != null ? String(metaObj.project_id).trim() : '';
          const sourceMetaRaw =
            metaObj.source_meta && typeof metaObj.source_meta === 'object'
              ? (metaObj.source_meta as Record<string, unknown>)
              : {};
          const leadText = lastClient.text || '';
          const leadLang = typeof metaObj.lang === 'string' ? metaObj.lang.trim() : '';
          const sourceMetaUsername = normalizeLeadUsername(
            sourceMetaRaw.username ?? sourceMetaRaw.author_username
          );
          const draftClientIdLabel = sourceMetaUsername
            ? `@${sourceMetaUsername}`
            : projectId || storageUserId;

          const targetLang = leadLang || 'ru';

          if (!env.LEADS_SUPERGROUP_ID || env.LEADS_SUPERGROUP_ID.trim() === '') {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Супергруппа лидов не настроена', true);
            return new Response('OK');
          }

          await api.answerCallbackQuery(parsed.callbackQueryId);

          try {
            const topicDisplayName = getLeadTopicDisplayName(projectId, storageUserId, sourceMetaUsername);
            const leadsSg = env.LEADS_SUPERGROUP_ID;
            const topicId = await getOrCreateTopicForUser(
              storage,
              api,
              leadsSg,
              storageUserId,
              topicDisplayName
            );

            const clientBlock = `${leadText}\n\n${buildLeadSourceBlock(sourceMetaRaw)}`;
            const { ru: leadReplyRu, client: clientReplyText } = await generateLeadIngestDraft(
              env,
              storage,
              leadText,
              targetLang
            );
            const draftBody = formatDraftMessage(clientBlock, leadReplyRu, 0, draftClientIdLabel);
            const keyboard = createDraftKeyboardShared(topicId, false, false);

            const supportMsg = await api.sendMessage(leadsSg, draftBody, {
              threadId: topicId,
              replyMarkup: keyboard,
            });

            const ts = Date.now();
            await storage.saveBilingualSuggestion(
              storageUserId,
              topicId,
              leadReplyRu,
              clientReplyText,
              targetLang,
              ts,
              supportMsg.message_id
            );
            await storage.setDraftSupportMessageId(storageUserId, supportMsg.message_id);
            const anchorId = typeof lastClient.id === 'number' ? lastClient.id : 1;
            await storage.setDraftAnchorsById(storageUserId, anchorId, anchorId);
            await storage.updateConversationContext(storageUserId, leadText, targetLang, null, null);
            if (projectId) {
              await storage.setLeadContacted(storageUserId, projectId);
            }
            await storage.markLeadTopicCallbackTokenUsed(topicToken, ts);

            try {
              if (parsed.supergroupId != null && parsed.tgMessageId != null) {
                await api.editMessageReplyMarkup(String(parsed.supergroupId), parsed.tgMessageId, {
                  inline_keyboard: [],
                });
                await api.editMessageText(String(parsed.supergroupId), parsed.tgMessageId, '✅ Топик создан', {
                  parseMode: '',
                });
              }
            } catch {
              /* best effort */
            }

            await storage.logDebug(
              'lead_create_topic_done',
              JSON.stringify({
                storage_user_id: storageUserId,
                topic_id: topicId,
                draft_message_id: supportMsg.message_id,
              })
            );
          } catch (ctErr: unknown) {
            const msg = ctErr instanceof Error ? ctErr.message : String(ctErr);
            await storage.logDebug('lead_create_topic_error', msg);
            logError(env, 'callback', 'LEAD_CREATE_TOPIC_ERROR', ctErr, { storage_user_id: storageUserId }).catch(
              () => {}
            );
          }

          return new Response('OK');
        }

        // Handle rating callbacks from client chat (no messageThreadId) - skip supergroup validation
        // For regular callbacks from supergroup, validate messageThreadId and supergroup
        if (!callbackDataStr.startsWith('rate|')) {
          // Regular callback from supergroup (requires messageThreadId)
          if (!parsed.messageThreadId) {
            await storage.logDebug('callback_query_no_thread', JSON.stringify(parsed));
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка: неполные данные', true);
            return new Response('OK');
          }

          const topicId = parsed.messageThreadId;
          const conv = await storage.getConversationByTopic(topicId);
          if (!conv) {
            await storage.logDebug('callback_query_no_conv', `topicId=${topicId}`);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Диалог не найден', true);
            return new Response('OK');
          }

          // Validate supergroup for non-rating callbacks (accept both SUPERGROUP_ID and LEADS_SUPERGROUP_ID)
          const leadsSupergroupId = env.LEADS_SUPERGROUP_ID ? String(env.LEADS_SUPERGROUP_ID) : null;
          const isValidSupergroup = String(parsed.supergroupId) === String(supergroupId) || 
            (leadsSupergroupId && String(parsed.supergroupId) === leadsSupergroupId);
          if (!isValidSupergroup) {
            await storage.logDebug('callback_query_wrong_group', `expected=${supergroupId} or ${leadsSupergroupId}, got=${parsed.supergroupId}`);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Неверная группа', true);
            return new Response('OK');
          }
        }

        // Get conversation and lastSuggested (for non-rating callbacks or rating from supergroup)
        let conv: any = null;
        let topicId: number | undefined = undefined;
        
        if (parsed.messageThreadId) {
          topicId = parsed.messageThreadId;
          conv = await storage.getConversationByTopic(topicId);
          if (!conv) {
            await storage.logDebug('callback_query_no_conv', `topicId=${topicId}`);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Диалог не найден', true);
            return new Response('OK');
          }
        }
        
        const data = parsed.callbackData;
        const lastSuggested = conv ? await storage.getLastSuggestedSuggestion(conv.user_id) : null;
        
        const isLead = isLeadCallback(env, parsed.supergroupId!);
        const isAnonLead = isLead && conv.user_id.startsWith('anon:');

        if (data.startsWith('send_anon_')) {
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нельзя отправить: у автора скрыт user_id', true);
          return new Response('OK');
        }

      if (data.startsWith('edit_')) {
        const draftMsgId = conv.draft_support_message_id ?? lastSuggested?.support_message_id ?? null;
        
        if (!draftMsgId) {
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет draft для редактирования', true);
          return new Response('OK');
        }

        try {
          const targetSupergroupId = String(conv.supergroup_id);
          const targetTopicId = topicId!;
          await storage.setDraftPending(conv.user_id, 0);
          await storage.setEditingState(targetTopicId, true);
          const clientRu = lastSuggested?.client_text || '';
          const draftRu = lastSuggested?.ru_text || lastSuggested?.suggestion_text || '';
          const draftBody = formatDraftMessage(clientRu, draftRu, 0, isAnonLead ? undefined : conv.user_id);
          const keyboard = createDraftKeyboard(targetTopicId, conv.status === 'closed', isAnonLead);
          await api.editMessageText(targetSupergroupId, draftMsgId, draftBody, { threadId: targetTopicId, replyMarkup: keyboard });
          await api.answerCallbackQuery(
            parsed.callbackQueryId,
            'Отправьте новый текст ответа на русском. Клиенту уйдёт перевод.',
            true
          );
        } catch (err: any) {
          console.error('Edit button error:', err);
          await storage.logDebug('edit_button_error', JSON.stringify({
            error: String(err?.message || err),
            topicId,
            stack: err?.stack?.slice(0, 300)
          }));
          logError(env, 'callback', 'EDIT_BUTTON_ERROR', err, { topic_id: topicId }).catch(() => {});
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка при включении режима редактирования', true);
        }
        return new Response('OK');

      } else if (data.startsWith('send_')) {
        if (isAnonLead) {
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нельзя отправить: у автора скрыт user_id', true);
          return new Response('OK');
        }
        if (!lastSuggested) {
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет draft для отправки', true);
          return new Response('OK');
        }
        let toClient = lastSuggested.suggestion_text || lastSuggested.client_text || '';
        let connectionId: string | undefined;
        let clientSampleText: string | undefined;
        let leadUsername: string | undefined;
        let leadAccessHash: string | undefined;
        /** Numeric Telegram peer id (stored in lead message meta when conversation key is username-based). */
        let leadTelegramUserId: string | undefined;
        let leadHintSourceMsg: { tgMessageId?: number; text?: string; meta?: string } | null = null;
        try {
          const lastMessages = await storage.getLastMessages(conv.user_id, 20);
          for (let i = lastMessages.length - 1; i >= 0; i--) {
            const msg = lastMessages[i];
            if (msg.role === 'client' || msg.role === 'client_edit') {
              if (!leadHintSourceMsg) {
                leadHintSourceMsg = {
                  tgMessageId: msg.tg_message_id,
                  text: msg.text,
                  meta: msg.meta,
                };
              }
              if (!clientSampleText && msg.text) {
                clientSampleText = msg.text;
              }
              if (msg.meta) {
                try {
                  const meta = JSON.parse(msg.meta) as {
                    business_connection_id?: string;
                    telegram_user_id?: string | number;
                    username?: string;
                    telegram_username?: string;
                    user_username?: string;
                    access_hash?: string | number;
                    telegram_access_hash?: string | number;
                    user_access_hash?: string | number;
                    source_meta?: {
                      username?: string;
                      telegram_username?: string;
                      user_username?: string;
                      telegram_user_id?: string | number;
                      access_hash?: string | number;
                      telegram_access_hash?: string | number;
                      user_access_hash?: string | number;
                    };
                  };
                  if (meta.business_connection_id && !connectionId) {
                    connectionId = meta.business_connection_id;
                  }
                  if (!leadTelegramUserId) {
                    const tid =
                      meta.telegram_user_id ?? meta.source_meta?.telegram_user_id;
                    if (tid != null && String(tid).trim()) {
                      leadTelegramUserId = String(tid).trim();
                    }
                  }
                  if (!leadUsername) {
                    const candidateUsername =
                      meta.source_meta?.username ??
                      meta.source_meta?.user_username ??
                      meta.source_meta?.telegram_username ??
                      meta.username ??
                      meta.user_username ??
                      meta.telegram_username;
                    const normalized = normalizeLeadUsername(candidateUsername);
                    if (normalized) {
                      leadUsername = normalized;
                    }
                  }
                  if (!leadAccessHash) {
                    const candidateAccessHash =
                      meta.source_meta?.access_hash ??
                      meta.source_meta?.user_access_hash ??
                      meta.source_meta?.telegram_access_hash ??
                      meta.access_hash ??
                      meta.user_access_hash ??
                      meta.telegram_access_hash;
                    const normalizedAccessHash = normalizeLeadAccessHash(candidateAccessHash);
                    if (normalizedAccessHash) {
                      leadAccessHash = normalizedAccessHash;
                    }
                  }
                } catch { /* ignore */ }
              }
              if (connectionId && clientSampleText && leadUsername && leadAccessHash) {
                break;
              }
            } else if (msg.meta && !connectionId) {
              try {
                const meta = JSON.parse(msg.meta) as { business_connection_id?: string };
                if (meta.business_connection_id) {
                  connectionId = meta.business_connection_id;
                }
              } catch { /* ignore */ }
            }
          }
        } catch (e) {
          console.error('Error extracting business_connection_id:', e);
        }

        let clientQuestionForQa = '';
        const anchorQa = conv.draft_anchor_message_id ?? null;
        const lastQa = conv.draft_last_included_message_id ?? null;
        if (anchorQa != null && lastQa != null) {
          try {
            const rangeForQa = await getClientMessagesForActiveDraftRange(storage, conv.user_id, anchorQa, lastQa);
            const itemsForQa = buildUnifiedDraftItemsFromMessages(rangeForQa);
            clientQuestionForQa = itemsForQa.map((i) => i.original_text).join('\n\n').trim();
          } catch {
            /* ignore */
          }
        }
        if (!clientQuestionForQa && clientSampleText) {
          clientQuestionForQa = clientSampleText.trim();
        }

        // Language hygiene before sending to client:
        // 1) Strip language-name prefixes like "Spanish: ..." if они вдруг появились.
        toClient = stripLanguageNamePrefix(toClient);

        // 2) Если клиент писал НЕ на английском, а ответ выглядит как английский,
        //    принудительно перегоняем ru_text ещё раз через translateFromRussian с clientSampleText.
        if (clientSampleText && !looksEnglish(clientSampleText) && looksEnglish(toClient)) {
          const ruSource = (lastSuggested.ru_text || lastSuggested.suggestion_text || '').trim();
          if (ruSource.length >= 2) {
            try {
              const fixed = await translateFromRussian(
                env,
                ruSource,
                'en',
                clientSampleText,
                isLead ? 'lead' : 'support'
              );
              if (fixed && fixed.trim()) {
                toClient = stripLanguageNamePrefix(fixed.trim());
              }
            } catch (retranslateErr: any) {
              console.warn('retranslate on send failed (non-fatal):', retranslateErr?.message || retranslateErr);
            }
          }
        }

        if (isLead) {
          try {
            let peerChatId = leadTelegramUserId || conv.user_id;
            if (!leadTelegramUserId && leadUsername && /^lead_[unf]:/.test(String(conv.user_id))) {
              peerChatId = leadUsername;
            }
            const sendResult = await sendAccountMessage(env, peerChatId, toClient, {
              username: leadUsername,
              accessHash: leadAccessHash,
            });
            if (sendResult?.resolvedAccessHash && !leadAccessHash && leadHintSourceMsg?.tgMessageId != null) {
              try {
                const sourceMetaRaw = leadHintSourceMsg.meta ? JSON.parse(leadHintSourceMsg.meta) : {};
                const sourceMetaObj =
                  sourceMetaRaw && typeof sourceMetaRaw === 'object'
                    ? (sourceMetaRaw as Record<string, unknown>)
                    : {};
                const nestedSourceMetaRaw = sourceMetaObj.source_meta;
                const nestedSourceMeta =
                  nestedSourceMetaRaw && typeof nestedSourceMetaRaw === 'object'
                    ? (nestedSourceMetaRaw as Record<string, unknown>)
                    : {};
                const mergedMeta: Record<string, unknown> = {
                  ...sourceMetaObj,
                  ...(leadUsername ? { username: leadUsername } : {}),
                  access_hash: sendResult.resolvedAccessHash,
                  source_meta: {
                    ...nestedSourceMeta,
                    ...(leadUsername ? { username: leadUsername } : {}),
                    access_hash: sendResult.resolvedAccessHash,
                  },
                };
                await storage.updateMessageTextByTgMessageId(
                  conv.user_id,
                  leadHintSourceMsg.tgMessageId,
                  leadHintSourceMsg.text || '',
                  JSON.stringify(mergedMeta)
                );
              } catch (persistHintErr: unknown) {
                const persistErrMsg =
                  persistHintErr instanceof Error ? persistHintErr.message : String(persistHintErr);
                await storage.logDebug(
                  'lead_peer_hint_persist_error',
                  JSON.stringify({ user_id: conv.user_id, error: persistErrMsg })
                );
              }
            }
            await storage.appendMessage(conv.user_id, 'support', toClient, Date.now());
            await storage.markSuggestionSent(lastSuggested.id!, 'sent');
            if (clientQuestionForQa.length >= 3 && toClient.trim().length >= 2) {
              try {
                const leadLangForQa =
                  conv.last_client_lang && String(conv.last_client_lang).trim()
                    ? String(conv.last_client_lang).trim()
                    : detectClientLang(clientQuestionForQa);
                const ruForTurn = (lastSuggested.ru_text || lastSuggested.suggestion_text || '').trim();
                await storage.insertOperatorTurn(
                  'lead',
                  leadLangForQa,
                  conv.user_id,
                  clientQuestionForQa.slice(0, 2000),
                  normalizeQaText(clientQuestionForQa),
                  toClient.slice(0, MAX_DRAFT_LENGTH),
                  ruForTurn ? ruForTurn.slice(0, MAX_DRAFT_LENGTH) : null,
                  anchorQa,
                  lastQa
                );
                await storage.logDebug(
                  'lead_operator_turn',
                  JSON.stringify({
                    user_id: conv.user_id,
                    lang: leadLangForQa,
                    anchor: anchorQa,
                    last: lastQa,
                  })
                );
              } catch (qaErr: unknown) {
                await storage.logDebug(
                  'lead_operator_turn_error',
                  String(qaErr instanceof Error ? qaErr.message : qaErr)
                );
              }
            }
            await storage.clearDraftAfterSend(conv.user_id);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Отправлено клиенту');
          } catch (sendErr: unknown) {
            const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
            await storage.logDebug('send_lead_error', JSON.stringify({
              user_id: conv.user_id,
              topic_id: topicId,
              error: errMsg,
            }));
            logError(env, 'callback', 'SEND_LEAD_ERROR', sendErr, {
              user_id: conv.user_id,
              topic_id: topicId,
            }).catch(() => {});
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Не удалось отправить: ' + (errMsg?.slice(0, 80) || 'ошибка'), true);
          }
        } else {
          await api.sendBusinessReply(conv.user_id, toClient, connectionId);
          await storage.appendMessage(conv.user_id, 'support', toClient, Date.now());
          await storage.markSuggestionSent(lastSuggested.id!, 'sent');
          if (clientQuestionForQa.length >= 3 && toClient.trim().length >= 2) {
            try {
              const supportLangForQa =
                conv.last_client_lang && String(conv.last_client_lang).trim()
                  ? String(conv.last_client_lang).trim()
                  : detectClientLang(clientQuestionForQa);
              const ruForTurn = (lastSuggested.ru_text || lastSuggested.suggestion_text || '').trim();
              await storage.insertOperatorTurn(
                'support',
                supportLangForQa,
                conv.user_id,
                clientQuestionForQa.slice(0, 2000),
                normalizeQaText(clientQuestionForQa),
                toClient.slice(0, MAX_DRAFT_LENGTH),
                ruForTurn ? ruForTurn.slice(0, MAX_DRAFT_LENGTH) : null,
                anchorQa,
                lastQa
              );
              await storage.logDebug(
                'support_operator_turn',
                JSON.stringify({ user_id: conv.user_id, lang: supportLangForQa, anchor: anchorQa, last: lastQa })
              );
            } catch (qaErr: unknown) {
              await storage.logDebug(
                'support_operator_turn_error',
                String(qaErr instanceof Error ? qaErr.message : qaErr)
              );
            }
          }
          // Clear support draft state
          await storage.clearDraftAfterSend(conv.user_id);
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Отправлено клиенту');
        }
        /* Кнопки не трогаем: Edit / Regen / Send / Close остаются. Убираем только при нажатии Close. */

      } else if (data.startsWith('regen_')) {
        if (isAnonLead) {
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет RAG для анонимного лида. Редактируйте вручную.', true);
          return new Response('OK');
        }
        const anchorId = conv.draft_anchor_message_id ?? null;
        const lastId = conv.draft_last_included_message_id ?? null;
        
        if (anchorId == null || lastId == null) {
          await storage.logDebug('regen_no_anchor', `user=${conv.user_id}, topic=${topicId}, isLead=${isLead}`);
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет якорей. Невозможно пересоздать.');
          return new Response('OK');
        }
        let suggestionId: number | null = null;
        if (lastSuggested?.id) {
          suggestionId = lastSuggested.id;
          const isLocked = await storage.isSuggestionLocked(suggestionId);
          if (isLocked) {
            await storage.logDebug('regen_already_locked', `user=${conv.user_id}, suggestion_id=${suggestionId}`);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Драфт занят. Попробуйте через 10 с.');
            return new Response('OK');
          }
          const lockAcquired = await storage.tryLockSuggestion(suggestionId, 10);
          if (!lockAcquired) {
            await storage.logDebug('regen_lock_failed', `user=${conv.user_id}, suggestion_id=${suggestionId}`);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Драфт занят. Попробуйте через 10 с.');
            return new Response('OK');
          }
        }
        try {
          const targetSupergroupId = String(conv.supergroup_id);
          const targetTopicId = topicId!;
          
          const rangeMessages = await getClientMessagesForActiveDraftRange(storage, conv.user_id, anchorId, lastId);
          const items = buildUnifiedDraftItemsFromMessages(rangeMessages);
          if (!items.length) {
            await storage.logDebug('regen_no_messages', `user=${conv.user_id}`);
            if (suggestionId) await storage.unlockSuggestion(suggestionId);
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Нет сообщений в пачке.');
            return new Response('OK');
          }
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Регенерация драфта...');
          await storage.setDraftFrozen(conv.user_id, 0);
          await storage.setDraftPending(conv.user_id, 0);
          await storage.setEditingState(topicId, false);
          const aggregatedRu = items.map((i) => i.ru_text).join('\n\n');
          let sourceLink = '—';
          if (isLead) {
            const lastMsg = rangeMessages[rangeMessages.length - 1];
            if (lastMsg?.meta) {
              try {
                const meta = JSON.parse(lastMsg.meta) as { source_meta?: { source_link?: string } };
                if (meta.source_meta?.source_link) sourceLink = String(meta.source_meta.source_link);
              } catch {
                /* ignore */
              }
            }
          }
          const clientRuSummary = isLead ? `${aggregatedRu}\nИсточник: ${sourceLink}` : aggregatedRu;
          const { lang: transLangRegen, clientSample: transSampleRegen } = getLangAndClientSample(items, conv, undefined);
          const qaScopeRegen = isLead ? 'lead' : 'support';
          let ragSnips: SearchSnippet[] = [];
          try {
            ragSnips = await getRagSnippetsForDraft(env, storage, items, transLangRegen, qaScopeRegen);
          } catch (e) {
            await storage.logDebug('regen_rag_error', String((e as any)?.message || e));
          }
          const conversationHistoryRegen = await getConversationHistory(storage, conv.user_id, anchorId);
          const ruDraft = isLead
            ? await resolveLeadRuDraft(env, storage, items, conversationHistoryRegen, ragSnips)
            : await generateUnifiedRuDraft(
                env,
                buildUnifiedDraftPrompt({
                  items,
                  ragSnippets: ragSnips,
                  conversationHistory: conversationHistoryRegen,
                  variant: 'support',
                })
              );
          const suggestionText = await translateFromRussian(
            env,
            ruDraft,
            transLangRegen,
            transSampleRegen,
            isLead ? 'lead' : 'support'
          );
          let draftBody = formatDraftMessage(clientRuSummary, ruDraft, 0, conv.user_id);
          const freshConvForRegen = await storage.getConversationByTopic(topicId);
          const regenDraftId = freshConvForRegen?.draft_support_message_id ?? null;
          const regenSupergroupId = String(freshConvForRegen?.supergroup_id ?? conv.supergroup_id);
          const keyboard = createDraftKeyboard(topicId, (freshConvForRegen?.status ?? conv.status) === 'closed', false);
          const draftMsgId = regenDraftId;
          if (draftMsgId != null) {
            const prevRu = lastSuggested?.ru_text ?? '';
            const sameAsBefore = prevRu.length > 0 && ruDraft.trim() === prevRu.trim();
            draftBody += sameAsBefore ? '\u200B\u200C' : '\u200B';
            await recreateDraftAtBottom(env, api, storage, {
              userId: conv.user_id,
              supergroupId: regenSupergroupId,
              topicId,
              draftBody,
              keyboard,
              currentDraftId: draftMsgId,
            });
            await storage.updateUnifiedDraftByTopic(topicId, ruDraft, suggestionText, clientRuSummary, transLangRegen, Date.now());
            await storage.logDebug(isLead ? 'regen_lead_done' : 'regen_done', `user=${conv.user_id}, topic=${topicId}`);
          } else {
            const supportMsgId = await recreateDraftAtBottom(env, api, storage, {
              userId: conv.user_id,
              supergroupId: regenSupergroupId,
              topicId,
              draftBody,
              keyboard,
              currentDraftId: null,
            });
            if (supportMsgId != null) {
              await storage.saveUnifiedDraftSuggestion(
                conv.user_id,
                topicId,
                ruDraft,
                suggestionText,
                clientRuSummary,
                transLangRegen,
                Date.now(),
                supportMsgId
              );
              await storage.logDebug(
                isLead ? 'regen_lead_created_draft' : 'regen_created_draft',
                `user=${conv.user_id}, topic=${topicId}, msg_id=${supportMsgId}`
              );
            }
          }
        } catch (err: any) {
          console.error('Regen button error:', err);
          await storage.logDebug('regen_button_error', JSON.stringify({
            error: String(err?.message || err),
            topicId,
            user_id: conv.user_id,
          }));
          logError(env, 'callback', 'REGEN_BUTTON_ERROR', err, {
            topic_id: topicId,
            user_id: conv.user_id,
          }).catch(() => {});
          try {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка регенерации. Попробуйте снова.');
          } catch { /* ignore */ }
        } finally {
          if (suggestionId) {
            try { await storage.unlockSuggestion(suggestionId); } catch { /* ignore */ }
          }
        }
        return new Response('OK');

      } else if (data.startsWith('close_')) {
        try {
          const targetSupergroupId = String(conv.supergroup_id);
          const targetTopicId = topicId!;
          
          const closeResult = await storage.closeConversation(targetTopicId);
          const toEdit = await storage.getLastSuggestionByTopic(targetTopicId);
          if (toEdit?.support_message_id) {
            try {
              await api.editMessageText(targetSupergroupId, toEdit.support_message_id, 'Диалог закрыт', {
                threadId: targetTopicId,
                replyMarkup: { inline_keyboard: [] },
              });
            } catch (_) { /* best-effort */ }
          }
          await storage.clearDraftAfterSend(conv.user_id);

          let ratingWillRun = false;
          // Rating queue only for support conversations, not leads
          if (!isLead && !closeResult.alreadyScheduled && env.RATING_QUEUE) {
            try {
              const queuePayload = {
                topicId: targetTopicId,
                userId: conv.user_id,
                supergroupId: String(targetSupergroupId),
              };
              await env.RATING_QUEUE.send(queuePayload, { delaySeconds: 30 });
              await storage.logDebug('rating_scheduled', JSON.stringify({
                topicId: targetTopicId,
                userId: conv.user_id,
                payload: queuePayload
              }));
              ratingWillRun = true;
            } catch (queueErr: any) {
              console.error('Error scheduling rating via queue:', queueErr);
              await storage.logDebug('rating_queue_send_error', JSON.stringify({
                error: String(queueErr?.message || queueErr),
                topicId,
                userId: conv.user_id,
                stack: queueErr?.stack?.slice(0, 500)
              }));
              logError(env, 'queue', 'RATING_QUEUE_SEND_ERROR', queueErr, {
                topic_id: topicId,
                user_id: conv.user_id,
              }).catch(() => {});
            }
          } else if (!env.RATING_QUEUE) {
            await storage.logDebug('rating_queue_missing', 'RATING_QUEUE binding not available');
          } else {
            await storage.logDebug('rating_already_scheduled', JSON.stringify({
              topicId,
              userId: conv.user_id
            }));
          }
          if (!ratingWillRun) {
            await storage.deleteMessagesForUser(conv.user_id);
          }

          await api.answerCallbackQuery(parsed.callbackQueryId, 'Диалог закрыт');
        } catch (err: any) {
          console.error('Close button error:', err);
          await storage.logDebug('close_button_error', String(err?.message || err));
          logError(env, 'callback', 'CLOSE_BUTTON_ERROR', err, { topic_id: topicId }).catch(() => {});
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка при закрытии диалога', true);
        }
        return new Response('OK');

      } else if (data.startsWith('reopen_')) {
        try {
          await storage.reopenConversation(topicId);
          if (lastSuggested && lastSuggested.support_message_id) {
            const summary = lastSuggested.client_text || '';
            const draftRu = lastSuggested.ru_text || lastSuggested.suggestion_text || '';
            const draftText = formatDraftMessage(summary, draftRu, 0, isAnonLead ? undefined : conv.user_id);
            const keyboard = createDraftKeyboard(topicId, false, isAnonLead);
            await api.editMessageText(String(conv.supergroup_id), lastSuggested.support_message_id, draftText, { threadId: topicId, replyMarkup: keyboard });
          }
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Диалог открыт');
        } catch (err: any) {
          console.error('Reopen button error:', err);
          await storage.logDebug('reopen_button_error', String(err?.message || err));
          logError(env, 'callback', 'REOPEN_BUTTON_ERROR', err, { topic_id: topicId }).catch(() => {});
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка при открытии диалога', true);
        }
        return new Response('OK');

      } else if (data.startsWith('rate|')) {
        // Handle rating callback: rate|topicId|score or rate|convId|topicId|score
        // Can come from client's personal chat (no messageThreadId) or from supergroup
        try {
          const parts = data.split('|');
          let ratingTopicId: number;
          let score: number;
          
          if (parts.length === 3) {
            // Format: rate|topicId|score
            ratingTopicId = parseInt(parts[1], 10);
            score = parseInt(parts[2], 10);
          } else if (parts.length === 4) {
            // Format: rate|convId|topicId|score (for compatibility)
            ratingTopicId = parseInt(parts[2], 10);
            score = parseInt(parts[3], 10);
          } else {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Неверный формат оценки', true);
            return new Response('OK');
          }

          if (isNaN(ratingTopicId) || isNaN(score) || score < 1 || score > 5) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Неверная оценка', true);
            return new Response('OK');
          }

          // Get conversation by topicId
          const ratingConv = await storage.getConversationByTopic(ratingTopicId);
          if (!ratingConv) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Диалог не найден', true);
            return new Response('OK');
          }

          // Verify topicId matches if callback came from supergroup
          if (parsed.messageThreadId && ratingTopicId !== parsed.messageThreadId) {
            await storage.logDebug('rating_topic_mismatch', JSON.stringify({ expected: parsed.messageThreadId, got: ratingTopicId }));
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка: неверный диалог', true);
            return new Response('OK');
          }

          // Check if already rated (by message_id)
          const existingRating = await storage.getRatingByMessageId(parsed.tgMessageId!);
          if (existingRating) {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Оценка уже принята', true);
            return new Response('OK');
          }

          // Get client_chat_id and business_connection_id from last client message
          let clientChatId: string | number | null = null;
          let businessConnectionId: string | undefined = undefined;
          
          try {
            const lastMessages = await storage.getLastMessages(ratingConv.user_id, 20);
            for (let i = lastMessages.length - 1; i >= 0; i--) {
              const msg = lastMessages[i];
              if ((msg.role === 'client' || msg.role === 'client_edit') && msg.meta) {
                try {
                  const meta = JSON.parse(msg.meta);
                  if (meta.business_connection_id) {
                    businessConnectionId = meta.business_connection_id;
                    clientChatId = ratingConv.user_id;
                    break;
                  }
                } catch (e) {
                  // Ignore parse errors
                }
              }
            }
          } catch (e) {
            console.error('Error extracting client info:', e);
          }

          // Fallback: use userId as clientChatId
          if (!clientChatId) {
            clientChatId = ratingConv.user_id;
          }

          // Detect client language from LAST client message (most recent)
          let clientLang = 'en'; // default
          try {
            const lastMessages = await storage.getLastMessages(ratingConv.user_id, 20);
            // Find the LAST client message (most recent) for language detection
            for (let i = lastMessages.length - 1; i >= 0; i--) {
              const msg = lastMessages[i];
              if (msg.role === 'client' || msg.role === 'client_edit') {
                clientLang = detectLanguage(msg.text);
                break; // Use the LAST (most recent) client message
              }
            }
          } catch (e) {
            console.error('Error detecting client language:', e);
          }

          // Save rating
          await storage.saveRating(
            ratingTopicId,
            ratingConv.user_id,
            clientChatId ? String(clientChatId) : null,
            score,
            parsed.fromUserId || 'unknown',
            parsed.tgMessageId!
          );

          // Update message: remove buttons and show rating result in client's language only
          const stars = '⭐️'.repeat(score);
          let ratingText: string;
          if (clientLang === 'ru') {
            ratingText = `Оценка принята: ${stars} (${score}/5)`;
          } else {
            // Default to English for other languages
            ratingText = `Rating accepted: ${stars} (${score}/5)`;
          }
          
          // Determine where to update message: 
          // - If messageThreadId exists, callback came from supergroup
          // - Otherwise, callback came from client's personal chat
          const isFromClientChat = !parsed.messageThreadId;
          const updateChatId = isFromClientChat ? clientChatId : parsed.supergroupId;
          
          await api.editMessageText(
            updateChatId!,
            parsed.tgMessageId!,
            ratingText,
            { 
              businessConnectionId: isFromClientChat ? businessConnectionId : undefined,
              replyMarkup: { inline_keyboard: [] } 
            }
          );

          await api.answerCallbackQuery(parsed.callbackQueryId, 'Спасибо, оценка принята');
          await storage.logDebug('rating_saved', JSON.stringify({ 
            topicId: ratingTopicId, 
            score, 
            ratedBy: parsed.fromUserId,
            fromClientChat: !parsed.messageThreadId
          }));
        } catch (err: any) {
          console.error('Rating callback error:', err);
          await storage.logDebug('rating_callback_error', String(err?.message || err));
          logError(env, 'callback', 'RATING_CALLBACK_ERROR', err, null).catch(() => {});
          await api.answerCallbackQuery(parsed.callbackQueryId, 'Ошибка при сохранении оценки', true);
        }
        return new Response('OK');

      } else {
        // Unknown callback_data
        await storage.logDebug('callback_query_unknown', `data=${data}`);
        await api.answerCallbackQuery(parsed.callbackQueryId, 'Неизвестная команда', true);
      }

      return new Response('OK');
      } catch (err: any) {
        console.error('Callback query error:', err);
        await storage.logDebug('callback_query_error', String(err?.message || err));
        logError(env, 'callback', 'CALLBACK_QUERY_ERROR', err, {
          callback_data: parsed.callbackData?.slice(0, 50),
        }).catch(() => {});
        if (parsed.callbackQueryId) {
          try {
            await api.answerCallbackQuery(parsed.callbackQueryId, 'Произошла ошибка', true);
          } catch (e) {
            console.error('Failed to answer callback query:', e);
          }
        }
        return new Response('OK');
      }
    }

    if (
      parsed.kind === 'support_message' &&
      parsed.messageThreadId &&
      parsed.hasAttachment &&
      parsed.fileId &&
      parsed.attachmentType
    ) {
      const topicId = parsed.messageThreadId;
      const sg = String(parsed.supergroupId ?? supergroupId);
      const conv = await storage.getConversationByTopic(topicId);
      if (!conv) return new Response('OK');
      if (parsed.supergroupId != null && isLeadCallback(env, parsed.supergroupId)) {
        return new Response('OK');
      }

      const notifyFail = async () => {
        try {
          await api.sendMessage(sg, '❌ Не удалось отправить клиенту', { threadId: topicId });
        } catch {}
      };

      try {
        const uid = String(conv.user_id || '').trim();
        if (!uid) {
          await notifyFail();
          return new Response('OK');
        }

        let businessConnectionId: string | undefined;
        try {
          const lastMessages = await storage.getLastMessages(uid, 30);
          for (let i = lastMessages.length - 1; i >= 0; i--) {
            const m = lastMessages[i];
            if ((m.role === 'client' || m.role === 'client_edit') && m.meta) {
              try {
                const meta = JSON.parse(m.meta) as { business_connection_id?: string };
                if (meta.business_connection_id) {
                  businessConnectionId = meta.business_connection_id;
                  break;
                }
              } catch {}
            }
          }
        } catch {}
        if (!businessConnectionId) {
          const envBc = env.BUSINESS_CONNECTION_ID?.trim();
          if (envBc) businessConnectionId = envBc;
        }
        if (!businessConnectionId) {
          const anyBc = await storage.getAnyBusinessConnection();
          if (anyBc) businessConnectionId = anyBc;
        }

        if (!businessConnectionId) {
          await notifyFail();
          await storage.logDebug('support_media_no_business_connection', JSON.stringify({ topic_id: topicId, user_id: uid }));
          return new Response('OK');
        }

        const opMsgId = parsed.tgMessageId;
        if (opMsgId == null) {
          await storage.logDebug('support_media_no_operator_msg_id', JSON.stringify({ topic_id: topicId }));
          return new Response('OK');
        }

        const claimedTopic = await storage.claimSupportTopicMediaForward(sg, opMsgId);
        if (!claimedTopic) {
          await storage.logDebug(
            'support_media_forward_dedupe',
            JSON.stringify({ supergroup_id: sg, message_id: opMsgId, topic_id: topicId })
          );
          return new Response('OK');
        }

        const captionRaw = (parsed.text || '').trim();
        const cap =
          captionRaw && parsed.attachmentType !== 'sticker' && parsed.attachmentType !== 'video_note'
            ? captionRaw
            : undefined;

        try {
          await api.sendBusinessMedia(
            uid,
            parsed.fileId,
            parsed.attachmentType as
              | 'photo'
              | 'document'
              | 'video'
              | 'voice'
              | 'audio'
              | 'sticker'
              | 'animation'
              | 'video_note',
            {
            businessConnectionId,
            caption: cap,
            fileName: parsed.attachmentFileName,
            }
          );
        } catch (sendErr: any) {
          await storage.releaseSupportTopicMediaForward(sg, opMsgId);
          throw sendErr;
        }
      } catch (e: any) {
        await storage.logDebug('support_media_to_client_error', String(e?.message ?? e));
        await notifyFail();
      }
      return new Response('OK');
    }

    if (parsed.kind === 'support_message' && parsed.messageThreadId && parsed.text && !parsed.text.startsWith('/')) {
      const topicId = parsed.messageThreadId;
      const conv = await storage.getConversationByTopic(topicId);
      
      if (!conv) {
        await storage.logDebug('support_message_no_conv', `topicId=${topicId}`);
        return new Response('OK');
      }
      
      const isEditingValue = (conv as any).is_editing;
      const isEditingDirect = isEditingValue === 1 || isEditingValue === true;
      let isEditing = isEditingDirect;
      if (!isEditingDirect) {
        isEditing = await storage.isInEditMode(topicId);
      }

      if (isEditing) {
        await storage.logDebug('edit_mode_active', `topicId=${topicId}, processing edit`);
        const lastSuggested = await storage.getLastSuggestedSuggestion(conv.user_id);
        
        if (!lastSuggested) {
          await storage.logDebug('edit_no_suggestion', `topicId=${topicId}, user_id=${conv.user_id}`);
          await storage.setEditingState(topicId, false);
          return new Response('OK');
        }
        // Тот же message_id, что и у Edit / Regen: conv.draft может быть источником истины, если разошёлся с suggestions.support_message_id
        const draftMsgId = conv.draft_support_message_id ?? lastSuggested.support_message_id ?? null;
        if (!draftMsgId || !lastSuggested.id) {
          await storage.logDebug('edit_missing_data', JSON.stringify({ topicId, has_draft_msg_id: !!draftMsgId, has_support_message_id: !!lastSuggested.support_message_id, has_id: !!lastSuggested.id }));
          await storage.setEditingState(topicId, false);
          return new Response('OK');
        }
        const newText = parsed.text.trim();
        if (!newText) {
          await storage.setEditingState(topicId, false);
          return new Response('OK');
        }

        const ruText = newText;
        const clientLang = lastSuggested.lang || 'en';

        // Попробуем взять последний текст клиента как sample для устойчивого языка.
        let clientSampleForEdit: string | undefined;
        try {
          const lastMessages = await storage.getLastMessages(conv.user_id, 20);
          for (let i = lastMessages.length - 1; i >= 0; i--) {
            const msg = lastMessages[i];
            if ((msg.role === 'client' || msg.role === 'client_edit') && msg.text) {
              clientSampleForEdit = msg.text;
              break;
            }
          }
        } catch { /* ignore, fallback ниже */ }

        const suggestionText = await translateFromRussian(env, ruText, clientLang, clientSampleForEdit);
        const ts = Date.now();
        await storage.setDraftFrozen(conv.user_id, 1);
        await storage.setDraftPending(conv.user_id, 0);
        const clientRuSummary = lastSuggested.client_text || '';
        const isLeadEdit = parsed.supergroupId != null && isLeadCallback(env, parsed.supergroupId);
        const isAnonLeadEdit = isLeadEdit && conv.user_id.startsWith('anon:');
        const draftText = formatDraftMessage(clientRuSummary, ruText, 0, isAnonLeadEdit ? undefined : conv.user_id);
        const keyboard = createDraftKeyboard(topicId, conv.status === 'closed', isAnonLeadEdit);

        try {
          if (isLeadEdit) {
            await api.editMessageText(String(conv.supergroup_id), draftMsgId, draftText, { threadId: topicId, replyMarkup: keyboard });
          } else {
            await recreateDraftAtBottom(env, api, storage, {
              userId: conv.user_id,
              supergroupId: String(conv.supergroup_id),
              topicId,
              draftBody: draftText,
              keyboard,
              currentDraftId: draftMsgId,
            });
          }
        } catch (editMsgErr: any) {
          console.error('Error editing message:', editMsgErr);
          await storage.logDebug('edit_message_error', JSON.stringify({
            error: String(editMsgErr?.message || editMsgErr),
            topicId,
            message_id: draftMsgId
          }));
          logError(env, 'telegram', 'TG_SEND_FAILED', editMsgErr, {
            topic_id: topicId,
            action: 'edit_or_recreate_draft',
          }).catch(() => {});
          await storage.setEditingState(topicId, false);
          return new Response('OK');
        }
        try {
          await storage.updateSuggestionForEdit(lastSuggested.id!, ruText, suggestionText, ts);
          await storage.setEditingState(topicId, false);
        } catch (editErr: any) {
          console.error('Error updating draft in DB:', editErr);
          await storage.logDebug('edit_db_error', JSON.stringify({
            error: String(editErr?.message || editErr),
            topicId,
            suggestion_id: lastSuggested.id,
          }));
          logError(env, 'd1', 'D1_QUERY_FAILED', editErr, {
            topic_id: topicId,
            action: 'updateSuggestionForEdit',
          }).catch(() => {});
          await storage.setEditingState(topicId, false);
          return new Response('OK');
        }
        try {
          await api.deleteMessage(parsed.supergroupId!, parsed.tgMessageId!);
        } catch (delErr: any) {
          await storage.logDebug('edit_delete_msg_failed', JSON.stringify({
            error: String(delErr?.message || delErr),
            topicId,
            msgId: parsed.tgMessageId,
          }));
        }
        return new Response('OK');
      }

      // Manual support reply in topic (outside Edit mode) closes current draft cycle for both support and leads.
      const isLeadManualSupport = parsed.supergroupId != null && isLeadCallback(env, parsed.supergroupId);
      const manualText = (parsed.text || '').trim();
      if (manualText) {
        await storage.appendMessage(conv.user_id, 'support', manualText, Date.now(), parsed.tgMessageId ?? undefined);

        const activeSuggested = await storage.getLastSuggestedSuggestion(conv.user_id);
        if (activeSuggested?.id) {
          await storage.markSuggestionSent(activeSuggested.id, 'cancelled');
        }

        const oldDraftId =
          (isLeadManualSupport
            ? (conv.lead_draft_support_message_id ?? conv.draft_support_message_id)
            : conv.draft_support_message_id) ??
          activeSuggested?.support_message_id ??
          null;
        if (oldDraftId != null) {
          try {
            await api.editMessageReplyMarkup(String(conv.supergroup_id), oldDraftId, { inline_keyboard: [] });
          } catch {
            // best effort
          }
        }

        if (isLeadManualSupport) {
          await storage.clearLeadDraftAfterSend(conv.user_id);
        }
        await storage.clearDraftAfterSend(conv.user_id);

        await storage.logDebug('manual_support_reply_handled', JSON.stringify({
          user_id: conv.user_id,
          topic_id: topicId,
          tg_message_id: parsed.tgMessageId,
          old_draft_id: oldDraftId,
          lead_flow: isLeadManualSupport ? 1 : 0,
        }));
      }
      return new Response('OK');
    }

    // Handle support commands (fallback, for compatibility)
    if (parsed.kind === 'support_command' && parsed.messageThreadId) {
      const conv = await storage.getConversationByTopic(parsed.messageThreadId);
      if (!conv) return new Response('OK');
      const isLeadSupportCommand = parsed.supergroupId != null && isLeadCallback(env, parsed.supergroupId);

      const cmdText = parsed.text || '';
      const lastSuggested = await storage.getLastSuggestedSuggestion(conv.user_id);

      // Handle /edit command (fallback)
      if (cmdText.startsWith('/edit ')) {
        if (!lastSuggested || !lastSuggested.support_message_id) return new Response('OK');
        const newText = cmdText.replace('/edit ', '').trim();
        if (!newText) return new Response('OK');

        const lastMessages = await storage.getLastMessages(conv.user_id, 20);
        let lastClientMsg = undefined as any;
        for (let i = lastMessages.length - 1; i >= 0; i--) {
          const m = lastMessages[i];
          if (m.role === 'client' || m.role === 'client_edit') {
            lastClientMsg = m;
            break;
          }
        }

        const clientLang = lastClientMsg ? detectLanguage(lastClientMsg.text) : 'en';
        const isRussian = /[\u0400-\u04FF]/.test(newText);
        const ruText = isRussian ? newText : newText;
        const clientText = isRussian ? newText : newText;
        
        const draftText = formatBilingualDraft(ruText, clientText, clientLang, conv.status === 'closed');
        const keyboard = createDraftKeyboard(parsed.messageThreadId, conv.status === 'closed');
        
        if (isLeadSupportCommand) {
          await api.editMessageText(
            supergroupId,
            lastSuggested.support_message_id,
            draftText,
            { threadId: parsed.messageThreadId, replyMarkup: keyboard }
          );
        } else {
          await recreateDraftAtBottom(env, api, storage, {
            userId: conv.user_id,
            supergroupId,
            topicId: parsed.messageThreadId,
            draftBody: draftText,
            keyboard,
            currentDraftId: conv.draft_support_message_id ?? lastSuggested.support_message_id,
          });
        }

        await storage.updateBilingualSuggestion(
          lastSuggested.id!,
          ruText,
          clientText,
          clientLang,
          Date.now()
        );
        return new Response('OK');
      }

      // Handle /regen command (fallback)
      if (cmdText === '/regen') {
        const lastMessages = await storage.getLastMessages(conv.user_id, 20);
        let lastClientMsg = undefined as any;
        for (let i = lastMessages.length - 1; i >= 0; i--) {
          const m = lastMessages[i];
          if (m.role === 'client' || m.role === 'client_edit') {
            lastClientMsg = m;
            break;
          }
        }
        
        if (!lastClientMsg) return new Response('OK');

        // Use context if available
        const hasActiveContext = !!(conv.last_client_text || conv.conversation_summary || conv.intent);
        let effectiveQuery = lastClientMsg.text;
        if (conv.last_client_text && lastClientMsg.text.length < 20 && hasActiveContext) {
          effectiveQuery = `Previous context: ${conv.last_client_text}. User follow-up: ${lastClientMsg.text}`;
        }

        const ragSnips = await searchRag(env, effectiveQuery, 5, isLeadSupportCommand ? 'lead' : 'support');
        const prompt = buildPrompt({ 
          clientText: effectiveQuery, 
          dialogMessages: lastMessages, 
          ragSnippets: ragSnips,
          conversationSummary: conv.conversation_summary || null,
          intent: conv.intent || null,
          lastClientText: conv.last_client_text || null,
          isShortFollowUp: lastClientMsg.text.length < 20 && hasActiveContext
        });
        const draft = await generateDraft(env, prompt);

        if (lastSuggested && lastSuggested.support_message_id) {
          const draftText = formatBilingualDraft(draft.ru, draft.client, draft.lang, conv.status === 'closed');
          const keyboard = createDraftKeyboard(parsed.messageThreadId, conv.status === 'closed');
          
          if (isLeadSupportCommand) {
            await api.editMessageText(
              supergroupId,
              lastSuggested.support_message_id,
              draftText,
              { threadId: parsed.messageThreadId, replyMarkup: keyboard }
            );
          } else {
            const freshConvForRegenCmd = await storage.getConversationByTopic(parsed.messageThreadId);
            await recreateDraftAtBottom(env, api, storage, {
              userId: conv.user_id,
              supergroupId,
              topicId: parsed.messageThreadId,
              draftBody: draftText,
              keyboard,
              currentDraftId: freshConvForRegenCmd?.draft_support_message_id ?? lastSuggested.support_message_id,
            });
          }

          await storage.updateBilingualSuggestion(
            lastSuggested.id!,
            draft.ru,
            draft.client,
            draft.lang,
            Date.now()
          );
          
          // Update context after regeneration
          if (lastClientMsg) {
            await storage.updateConversationContext(
              conv.user_id,
              lastClientMsg.text,
              draft.lang,
              conv.conversation_summary || null,
              conv.intent || null
            );
          }
        } else {
          const draftText = formatBilingualDraft(draft.ru, draft.client, draft.lang, conv.status === 'closed');
          const keyboard = createDraftKeyboard(parsed.messageThreadId, conv.status === 'closed');
          
          let supportMsgId: number | null = null;
          if (isLeadSupportCommand) {
            const supportMsg = await api.sendMessage(
              supergroupId,
              draftText,
              { threadId: parsed.messageThreadId, replyMarkup: keyboard }
            );
            supportMsgId = supportMsg.message_id;
          } else {
            supportMsgId = await recreateDraftAtBottom(env, api, storage, {
              userId: conv.user_id,
              supergroupId,
              topicId: parsed.messageThreadId,
              draftBody: draftText,
              keyboard,
              currentDraftId: null,
            });
            if (supportMsgId == null) return new Response('OK');
          }

          await storage.saveBilingualSuggestion(
            conv.user_id,
            parsed.messageThreadId,
            draft.ru,
            draft.client,
            draft.lang,
            Date.now(),
            supportMsgId
          );
          
          // Update context after regeneration
          if (lastClientMsg) {
            await storage.updateConversationContext(
              conv.user_id,
              lastClientMsg.text,
              draft.lang,
              conv.conversation_summary || null,
              conv.intent || null
            );
          }
        }
        return new Response('OK');
      }

      // Handle /send command (fallback)
      if (cmdText === '/send') {
        if (!lastSuggested) return new Response('OK');

        let connectionId = undefined;
        try {
          const lastMessages = await storage.getLastMessages(conv.user_id, 20);
          for (let i = lastMessages.length - 1; i >= 0; i--) {
            const msg = lastMessages[i];
            if ((msg.role === 'client' || msg.role === 'client_edit') && msg.meta) {
              const meta = JSON.parse(msg.meta);
              if (meta.business_connection_id) {
                connectionId = meta.business_connection_id;
                break;
              }
            }
          }
        } catch (e) {
          console.error('Error extracting business_connection_id:', e);
        }

        const toClient = lastSuggested.suggestion_text || lastSuggested.client_text || '';
        await api.sendBusinessReply(conv.user_id, toClient, connectionId);
        await storage.appendMessage(conv.user_id, 'support', toClient, Date.now());
        await storage.markSuggestionSent(lastSuggested.id!, 'sent');
        await storage.clearDraftAfterSend(conv.user_id);
      }
    }

    return new Response('OK');
  } catch (err: any) {
    console.error('Webhook Error Trace:', err);
    try {
      await logError(env, 'webhook', 'UNHANDLED_EXCEPTION', err, null);
    } catch {
      // ignore
    }
    return new Response('OK', { status: 200 });
  }
}
