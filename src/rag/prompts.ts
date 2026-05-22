import { MessageRecord } from '../domain/types';
import { detectLanguage } from '../utils/detect-lang';
import type { SearchSnippet } from './search';

export interface UnifiedDraftItem {
  original_text: string;
  ru_text: string;
  lang: string;
  attachment_info?: string | null;
}

// Simple check for greeting/short messages that don't need RAG
function isGreetingOrShort(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  const greetings = ['hi', 'hello', 'привет', 'здравствуйте', 'здравствуй', 'ку', '👍', '👋', 'hey', 'hola', 'bonjour'];
  
  // Check if it's a greeting
  if (greetings.some(g => normalized === g || normalized.startsWith(g + ' '))) {
    return true;
  }
  
  // Check if it's very short (less than 10 chars excluding spaces/punctuation)
  const meaningfulChars = normalized.replace(/[\s\.,!?;:]+/g, '').length;
  if (meaningfulChars < 10) {
    return true;
  }
  
  return false;
}

export function buildPrompt({
  clientText,
  dialogMessages,
  ragSnippets,
  conversationSummary,
  intent,
  lastClientText,
  isShortFollowUp = false
}: {
  clientText: string;
  dialogMessages: MessageRecord[];
  ragSnippets: SearchSnippet[];
  conversationSummary?: string | null;
  intent?: string | null;
  lastClientText?: string | null;
  isShortFollowUp?: boolean;
}): string {
  const detectedLang = detectLanguage(clientText);
  const isShort = isGreetingOrShort(clientText);
  
  const history = dialogMessages
    .map(m => {
      let roleLabel = 'Support';
      if (m.role === 'client' || m.role === 'client_edit') {
        roleLabel = 'Client';
      } else if (m.role === 'support') {
        roleLabel = 'Support';
      } else if (m.role === 'system') {
        roleLabel = 'System';
      }
      return `${roleLabel}: ${m.text}`;
    })
    .join('\n');

  // For short messages/greetings WITHOUT active context, skip RAG and use simple greeting response
  // If there's active context (conversation_summary, intent, lastClientText), continue the conversation
  const hasContext = !!(conversationSummary || intent || (isShortFollowUp && lastClientText));
  
  if (isShort && !hasContext) {
    return `<CLIENT_MESSAGE>
${clientText}
</CLIENT_MESSAGE>

This is a greeting or very short message. Respond with a polite, friendly greeting and offer help.

CRITICAL LANGUAGE RULES (NO ENGLISH DEFAULT):
- Detect language ONLY from <CLIENT_MESSAGE> text
- If Cyrillic → lang="ru", client and ru in Russian
- If other language → lang=code (es, fr, de, etc.), "client" in THAT language, "ru" in Russian
- NEVER default to English if client wrote in another language (e.g. "Hola" → Spanish, not English)

EXAMPLES:

Input: "Привет"
Output (JSON only):
{"client": "Здравствуйте! Чем могу помочь?", "ru": "Здравствуйте! Чем могу помочь?", "lang": "ru"}

Input: "Hello"
Output (JSON only):
{"client": "Hello! How can I help you?", "ru": "Здравствуйте! Чем могу помочь?", "lang": "en"}

Input: "Hola"
Output (JSON only):
{"client": "¡Hola! ¿Cómo puedo ayudarle?", "ru": "Здравствуйте! Чем могу помочь?", "lang": "es"}

OUTPUT FORMAT (STRICT JSON, NO OTHER TEXT):
- Output ONLY valid JSON object
- NO &&&, NO &&, NO extra symbols, NO explanations
- NO markdown code blocks
- Just the JSON: {"client":"...","ru":"...","lang":"..."}`;
  }

  // Format QA/Knowledge Base snippets (highest priority)
  const knowledgeBaseText = ragSnippets.length > 0 
    ? ragSnippets.map((s, idx) => {
        const sourceInfo = s.source ? ` (source: ${s.source})` : '';
        const scoreInfo = s.score !== undefined ? ` [score: ${s.score.toFixed(2)}]` : '';
        return `[${idx + 1}] ${s.text}${sourceInfo}${scoreInfo}`;
      }).join('\n\n')
    : "No relevant knowledge found.";

  // Format conversation history (secondary, for context only)
  const historyText = history.length > 0 
    ? history 
    : "No previous conversation history.";

  // Build context section with summary and intent if available
  let contextSection = "";
  if (conversationSummary || intent || (isShortFollowUp && lastClientText)) {
    contextSection = "\n═══════════════════════════════════════\nCONVERSATION CONTEXT\n═══════════════════════════════════════\n";
    
    if (conversationSummary) {
      contextSection += `Summary: ${conversationSummary}\n`;
    }
    if (intent) {
      contextSection += `Current topic/intent: ${intent}\n`;
    }
    if (isShortFollowUp && lastClientText) {
      contextSection += `Previous client message: ${lastClientText}\n`;
      contextSection += `Current follow-up: ${clientText}\n`;
      contextSection += "\nIMPORTANT: The current message is a short follow-up to the previous message. Continue the same topic.\n";
    }
    contextSection += "\n";
  }

  return `<CLIENT_MESSAGE>
${clientText}
</CLIENT_MESSAGE>${contextSection}
═══════════════════════════════════════
KNOWLEDGE BASE (PRIMARY SOURCE - USE THIS FIRST)
═══════════════════════════════════════
${knowledgeBaseText}

═══════════════════════════════════════
CONVERSATION HISTORY (SECONDARY - FOR CONTEXT ONLY)
═══════════════════════════════════════
${historyText}

═══════════════════════════════════════
KNOWLEDGE BASE (PRIMARY SOURCE - USE THIS FIRST)
═══════════════════════════════════════
${knowledgeBaseText}

═══════════════════════════════════════
CONVERSATION HISTORY (SECONDARY - FOR CONTEXT ONLY)
═══════════════════════════════════════
${historyText}

═══════════════════════════════════════
CRITICAL RULES
═══════════════════════════════════════

1. KNOWLEDGE BASE PRIORITY:
   - If question matches Knowledge Base content by ≥70% in meaning → answer DIRECTLY using KB facts
   - Do NOT ask clarifying questions if KB has relevant information
   - NEVER contradict or ignore Knowledge Base
   - History is only for understanding context/tone, NOT for facts

2. LANGUAGE DETECTION (NO ENGLISH DEFAULT):
   - Detect language ONLY from <CLIENT_MESSAGE> text. Profile/country/previous messages IGNORED.
   - Supported: Arabic, Czech, German, English, Spanish, Persian, Finnish, French, Hebrew, Croatian, Hungarian, Indonesian, Italian, Japanese, Kazakh, Korean, Malay, Dutch, Norwegian, Polish, Portuguese, Romanian, Russian, Slovak, Serbian, Swedish, Thai, Turkish, Ukrainian, Uzbek, Vietnamese, Chinese.
   - If Cyrillic → lang="ru", client field in Russian
   - Otherwise → lang = detected code (en, es, fr, de, etc.), client field in THAT language
   - NEVER default to English if client wrote in another language. Field "ru" is ALWAYS Russian.

3. RESPONSE QUALITY:
   - NO "information is being clarified" or "checking with operator"
   - NO abstract/philosophical answers
   - NO redundant questions if KB has answer
   - Be confident and direct when KB provides facts
   - If no KB match → ask ONE specific clarifying question

4. STYLE:
   - Natural, professional, human-like
   - Russian: use "Мы" (not "Нам") as subject
   - No emojis, no markdown, no meta-comments

═══════════════════════════════════════
OUTPUT FORMAT (STRICT - JSON ONLY)
═══════════════════════════════════════

You MUST output ONLY valid JSON, nothing else. No explanations, no markdown, no text before/after.
STRICTLY FORBIDDEN: No &&&, &&, &, ***, ###, or any special character artifacts.
Output clean, valid JSON only.

{
  "client": "Reply in client's exact language",
  "ru": "Russian translation (always in Russian)",
  "lang": "ru" or "latin"
}

EXAMPLES:

Input (RU): "Как поменять номер телефона?"
Output (ONLY JSON):
{
  "client": "Чтобы изменить номер телефона, перейдите в настройки профиля и выберите 'Изменить номер'. Мы отправим код подтверждения на новый номер.",
  "ru": "Чтобы изменить номер телефона, перейдите в настройки профиля и выберите 'Изменить номер'. Мы отправим код подтверждения на новый номер.",
  "lang": "ru"
}

Input (EN): "How do I change my phone number?"
Output (ONLY JSON):
{
  "client": "To change your phone number, go to profile settings and select 'Change phone number'. We will send a verification code to the new number.",
  "ru": "Чтобы изменить номер телефона, перейдите в настройки профиля и выберите 'Изменить номер'. Мы отправим код подтверждения на новый номер.",
  "lang": "latin"
}

Remember: OUTPUT ONLY THE JSON OBJECT, NO OTHER TEXT.`.trim();
}

export interface ConversationHistoryEntry {
  role: 'client' | 'support';
  text: string;
}

/** Лимиты для удержания промпта в пределах context window (~24k токенов). */
const MAX_ITEMS_IN_PROMPT = 12;
const MAX_ITEM_TEXT_LEN = 220;
const MAX_HISTORY_ENTRY_LEN = 160;
const MAX_RAG_SNIPPET_LEN = 450;

function truncate(s: string, max: number): string {
  if (!s || s.length <= max) return s;
  return s.slice(0, max - 3) + '...';
}

/**
 * Build prompt for unified draft: one cohesive Russian reply to all client messages in batch.
 * LLM outputs plain Russian text only (no JSON). Etalon: Review Apps & Earn Money / Rate2Earn.
 * conversationHistory: prior client + support messages (id < anchor) so the LLM retains full dialog context.
 * Applies truncation to stay within model context limit (~24k tokens).
 */
export function buildUnifiedDraftPrompt({
  items,
  ragSnippets = [],
  conversationHistory = [],
  variant = 'support',
}: {
  items: UnifiedDraftItem[];
  ragSnippets?: SearchSnippet[];
  conversationHistory?: ConversationHistoryEntry[];
  /** support = Rate2Earn; lead = aso.market лиды */
  variant?: 'support' | 'lead';
}): string {
  const limitedItems =
    items.length > MAX_ITEMS_IN_PROMPT ? items.slice(-MAX_ITEMS_IN_PROMPT) : items;

  const clientBlock = limitedItems
    .map((it, i) => {
      const orig = truncate(it.original_text, MAX_ITEM_TEXT_LEN);
      const ru = truncate(it.ru_text, MAX_ITEM_TEXT_LEN);
      let line = `[${i + 1}] original: ${orig}\n    ru: ${ru}`;
      if (it.attachment_info) {
        line += `\n    вложение: ${it.attachment_info}`;
      }
      return line;
    })
    .join('\n\n');

  const kb =
    ragSnippets.length > 0
      ? ragSnippets
          .slice(0, 5)
          .map((s, idx) => {
            const text = truncate(s.text, MAX_RAG_SNIPPET_LEN);
            const src = s.source ? ` (источник: ${s.source})` : '';
            return `[${idx + 1}] ${text}${src}`;
          })
          .join('\n\n')
      : '';

  const historyBlock =
    conversationHistory.length > 0
      ? conversationHistory
          .map((e) => {
            const t = truncate(e.text, MAX_HISTORY_ENTRY_LEN);
            return e.role === 'client' ? `Клиент: ${t}` : `Поддержка: ${t}`;
          })
          .join('\n')
      : '';

  const historySection =
    historyBlock === ''
      ? ''
      : `
═══════════════════════════════════════
ПРЕДЫДУЩИЙ ДИАЛОГ (до текущей пачки). Учитывай при ответе: «на самом деле?», «где написано?» и т.п. отсылают к нему.
═══════════════════════════════════════
${historyBlock}

`;

  return `Ниже — (при наличии) предыдущий диалог, сообщения клиента в пачке и база знаний. Короткие (?, где ты, hello) в ru переданы буквально.
Клиент может писать на любом из 33 поддерживаемых языков. Ответ будет переведён на его язык автоматически. НЕ используй английский «по умолчанию».
${historySection}═══════════════════════════════════════
СООБЩЕНИЯ КЛИЕНТА (текущая пачка)
═══════════════════════════════════════
${clientBlock}

═══════════════════════════════════════
БАЗА ЗНАНИЙ (RU / EN и др.; при конфликте — факт важнее языка)
═══════════════════════════════════════
${kb || '(пусто)'}

${
    variant === 'lead'
      ? `Опирайся на базу знаний и предыдущий диалог. Ты представляешь платформу aso.market (ASO, App Store / Google Play, отзывы, позиции по ключам, API). Не обещай гарантированных позиций в топе или конкретных сроков без данных из базы. Не выдумывай цены и условия. При первом контакте можно кратко обозначить, чем полезен сервис, и задать 1–3 уточняющих вопроса (платформа приложения, регион, цели). Завершай мягко: «Есть ли ещё вопросы?» Уверенный, деловой тон. НЕЛЬЗЯ отвечать тупиком («нет данных», «не можем предоставить», «обратитесь в поддержку»): даже при неполном контексте предложи следующий шаг и запроси конкретику.`
      : `Опирайся на базу и на предыдущий диалог. Если уже отвечали (напр. про мин. вывод 20 USD, /withdraw) — повтори факт коротко, без «На самом деле» / «Это уже было указано ранее». Завершай мягко: «Есть ли у вас еще какие-нибудь вопросы?» Если есть правило — используй его. Если нет — один уточняющий вопрос. Уверенный, но не грубый тон. НЕЛЬЗЯ отвечать тупиком («нет данных», «не можем предоставить», «обратитесь в поддержку»): даже при неполном контексте дай следующий шаг и запроси конкретные данные для проверки.`
  }

ПРОЩАНИЕ: если клиент явно прощается («Нет, до свидания», «До свидания», «Пока», «Все, спасибо», «Ок, bye» и т.п.) — НЕ задавай вопросов. Ответь коротко и тепло: «Хорошо, если что обращайтесь» (или в таком ключе). Никаких «Есть ли у вас еще вопросы?» после прощания.

Выведи ТОЛЬКО текст ответа на русском. Без «Ответ (RU):», без JSON, без пояснений, без markdown — только сам ответ.`.trim();
}
