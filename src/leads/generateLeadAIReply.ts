import type { Env } from '../domain/types';
import type { StorageClient } from '../storage/d1';
import { buildUnifiedDraftPrompt, type ConversationHistoryEntry, type UnifiedDraftItem } from '../rag/prompts';
import type { SearchSnippet } from '../rag/search';
import {
  LEAD_UNIFIED_SYSTEM,
  MAX_PROMPT_CHARS,
  MAX_DRAFT_LENGTH,
  sanitizeForAiInput,
  stripMetaArtifacts,
  isDeadEndSupportReply,
  generateLeadUnifiedRuDraft,
} from '../rag/llm';

const DEFAULT_LEAD_AI_TIMEOUT_MS = 8000;

function leadAiEnabled(env: Env): boolean {
  return (env.LEAD_AI_ENABLED ?? '1').trim() !== '0';
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('LEAD_AI_TIMEOUT')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

/**
 * Lead draft: one-shot Russian reply via Workers AI (no streaming).
 * «Автообучение»: история диалога и текущая пачка передаются в prompt через buildUnifiedDraftPrompt.
 *
 * @returns null если AI отключён, нет биндинга, таймаут, ошибка или пустой/тупиковый ответ.
 */
export interface GenerateLeadAIReplyParams {
  /** Текущая пачка клиентских сообщений (после границы last support). */
  messages: UnifiedDraftItem[];
  /** Последние N сообщений client+support до anchor (из таблицы messages). */
  history: ConversationHistoryEntry[];
  ragSnippets?: SearchSnippet[];
  /** Доп. текст (например из LEAD_AI_KNOWLEDGE). */
  knowledge?: string;
  tone?: string;
  timeoutMs?: number;
}

export async function generateLeadAIReply(
  env: Env,
  params: GenerateLeadAIReplyParams
): Promise<string | null> {
  if (!leadAiEnabled(env)) return null;
  if (!env.AI) return null;
  if (!params.messages.length) return null;

  const timeoutMs =
    params.timeoutMs ??
    (Number(env.LEAD_AI_TIMEOUT_MS) > 0 ? Number(env.LEAD_AI_TIMEOUT_MS) : DEFAULT_LEAD_AI_TIMEOUT_MS);

  const prompt = buildUnifiedDraftPrompt({
    items: params.messages,
    ragSnippets: params.ragSnippets ?? [],
    conversationHistory: params.history,
    variant: 'lead',
  });

  let userContent = prompt;
  const k = params.knowledge?.trim();
  if (k) {
    userContent = `ДОПОЛНИТЕЛЬНАЯ БАЗА ЗНАНИЙ (LEAD_AI_KNOWLEDGE / внутренняя):\n${k}\n\n---\n\n${prompt}`;
  }

  const truncated =
    userContent.length > MAX_PROMPT_CHARS
      ? userContent.slice(0, MAX_PROMPT_CHARS - 100) + '\n\n[текст обрезан из-за лимита контекста]'
      : userContent;

  const safePrompt = sanitizeForAiInput(truncated);
  let system = sanitizeForAiInput(LEAD_UNIFIED_SYSTEM);
  const tone = params.tone?.trim();
  if (tone) {
    system += `\n\nДополнительный тон: ${tone}`;
  }

  const model = env.MODEL || '@cf/meta/llama-3.1-70b-instruct';

  try {
    const res = await withTimeout(
      env.AI.run(model, {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: safePrompt },
        ],
        max_tokens: 700,
        temperature: 0.25,
      }),
      timeoutMs
    );

    const raw =
      (res as { response?: string })?.response ??
      (res as { result?: string })?.result ??
      (res as { text?: string })?.text ??
      (res as { content?: string })?.content ??
      '';
    let cleaned = stripMetaArtifacts(String(raw).trim());
    cleaned = cleaned.replace(/^\s*Ответ\s*\(\s*RU\s*\)\s*:?\s*/i, '').trim();
    if (!cleaned || cleaned.length < 5) return null;
    if (isDeadEndSupportReply(cleaned)) return null;
    return cleaned.length > MAX_DRAFT_LENGTH
      ? cleaned.slice(0, MAX_DRAFT_LENGTH - 3).trimEnd() + '...'
      : cleaned;
  } catch (e) {
    console.error('generateLeadAIReply error:', (e as { message?: string })?.message ?? e);
    return null;
  }
}

/**
 * Сначала generateLeadAIReply (история + RAG-фрагменты в prompt), при неудаче — прежний generateLeadUnifiedRuDraft с тем же prompt.
 */
export async function resolveLeadRuDraft(
  env: Env,
  storage: StorageClient,
  items: UnifiedDraftItem[],
  history: ConversationHistoryEntry[],
  ragSnippets: SearchSnippet[]
): Promise<string> {
  const knowledge = (env.LEAD_AI_KNOWLEDGE ?? '').trim();

  if (leadAiEnabled(env)) {
    try {
      const ai = await generateLeadAIReply(env, {
        messages: items,
        history,
        ragSnippets,
        knowledge: knowledge || undefined,
      });
      if (ai && ai.trim().length >= 5) {
        try {
          await storage.logDebug('lead_ai_draft_ok', `chars=${ai.length}`);
        } catch {
          /* ignore */
        }
        return ai.trim();
      }
    } catch (e) {
      try {
        await storage.logDebug('lead_ai_draft_error', String((e as { message?: string })?.message ?? e));
      } catch {
        /* ignore */
      }
    }
    try {
      await storage.logDebug('lead_ai_fallback_template', 'using generateLeadUnifiedRuDraft');
    } catch {
      /* ignore */
    }
  }

  const prompt = buildUnifiedDraftPrompt({
    items,
    ragSnippets,
    conversationHistory: history,
    variant: 'lead',
  });
  return generateLeadUnifiedRuDraft(env, prompt);
}
