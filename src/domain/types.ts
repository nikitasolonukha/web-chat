export type D1Database = {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<D1ExecResult>;
};

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(colName?: string): Promise<T | null>;
  run<T = unknown>(): Promise<D1Result<T>>;
  all<T = unknown>(): Promise<D1Result<T>>;
}

export interface D1Result<T = unknown> {
  success: boolean;
  meta?: { changes?: number; last_row_id?: number };
  results?: T[];
}

export interface D1ExecResult {
  count: number;
  duration: number;
}

export type Role = 'client' | 'client_edit' | 'support' | 'system';

export type SuggestionState = 'suggested' | 'sent' | 'cancelled';

export interface Conversation {
  user_id: string;
  supergroup_id: number;
  topic_id: number;
  last_activity: number;
  status: string;
  is_editing?: number;
  last_client_text?: string | null;
  last_client_lang?: string | null;
  conversation_summary?: string | null;
  intent?: string | null;
  closed_at?: number | null;
  rating_status?: string | null;
  rating_message_id?: number | null;
  draft_anchor_message_ts?: number | null;
  draft_last_included_ts?: number | null;
  draft_support_message_id?: number | null;
  draft_is_frozen?: number;
  draft_anchor_message_id?: number | null;
  draft_last_included_message_id?: number | null;
  draft_has_pending?: number;
  first_client_question_topic_message_id?: number | null;
  lead_contacted_projects?: string | null;
  lead_supergroup_id?: string | null;
  lead_topic_id?: number | null;
  lead_draft_support_message_id?: number | null;
  lead_anchor_first_id?: number | null;
  lead_anchor_last_id?: number | null;
  lead_status?: string | null;
}

export interface MessageRecord {
  id?: number;
  user_id: string;
  role: Role;
  text: string;
  ts: number;
  tg_message_id?: number;
  meta?: string;
}

export interface Suggestion {
  id?: number;
  user_id: string;
  topic_id: number;
  suggestion_text: string;
  ru_text?: string;
  client_text?: string;
  lang?: string;
  ts: number;
  state: SuggestionState;
  support_message_id: number;
  locked_until?: number | null;
}

export interface Rating {
  id?: number;
  conversation_id: number;
  user_id: string;
  client_chat_id?: string | null;
  score: number;
  rated_by_user_id: string;
  rated_at: number;
  rating_message_id: number;
  status?: string;
  created_at: number;
}

export type ParsedUpdate = {
  kind: string;
  userId?: string;
  clientChatId?: number | string;
  text?: string;
  tgMessageId?: number;
  displayName?: string;
  businessConnectionId?: string;
  hasAttachment?: boolean;
  attachmentType?: string;
  fileId?: string;
  attachmentFileName?: string;
  stickerEmoji?: string;
  isEdited?: boolean;
  callbackQueryId?: string;
  callbackData?: string;
  messageThreadId?: number;
  supergroupId?: number | string;
  fromUserId?: string;
};

export interface QueueMessage {
  send(body: unknown, options?: { contentType?: string; delaySeconds?: number }): Promise<void>;
}

export interface MessageBatch<T = unknown> {
  messages: QueueMessageItem<T>[];
}

export interface QueueMessageItem<T = unknown> {
  id: string;
  body: T;
  ack(): void;
  retry(): void;
}

export interface AnyR2Bucket {
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | string | Blob,
    options?: Record<string, unknown>
  ): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
}

export interface Env {
  DB: D1Database;
  AI: {
    run(model: string, input: unknown): Promise<unknown>;
    autorag(name: string): { search(input: Record<string, unknown>): Promise<unknown> };
  };
  TELEGRAM_BOT_TOKEN: string;
  BUSINESS_CONNECTION_ID?: string;
  SUPERGROUP_ID: string;
  LEADS_SUPERGROUP_ID?: string;
  LEADS_BOT_TOKEN?: string;
  MODEL: string;
  INGEST_TOKEN?: string;
  LEADS_INGEST_TOKEN?: string;
  AUTORAG_NAME?: string;
  AUTORAG_NAME_LEAD?: string;
  LEAD_AI_ENABLED?: string;
  LEAD_AI_KNOWLEDGE?: string;
  LEAD_AI_TIMEOUT_MS?: string;
  WEBHOOK_SECRET?: string;
  RATING_QUEUE?: QueueMessage;
  TG_LOG_CHANNEL_ID?: string;
  TG_LOG_BOT_TOKEN?: string;
  LOG_HEARTBEAT_EVERY_HOURS?: string | number;
  LOG_ERRORS_ENABLED?: string;
  LOG_HEARTBEAT_ENABLED?: string;
  LOG_R2_LEARN_ENABLED?: string;
  LOG_R2_LEARN_TO_TG?: string;
  LOG_MIN_LEVEL?: string;
  WORKER_VERSION?: string;
  INTERNAL_API_TOKEN?: string;
  MTPROTO_SERVICE_URL?: string;
  COLLECTOR_CHAT_IDS?: string;
  WEBCHAT_ALLOWED_ORIGINS?: string;
  WEBCHAT_SIGNING_SECRET?: string;
  WEBCHAT_TG_DRAFT_ENABLED?: string;
  RAG_LEARN_SUPPORT?: AnyR2Bucket;
  RAG_LEARN_LEAD?: AnyR2Bucket;
}
