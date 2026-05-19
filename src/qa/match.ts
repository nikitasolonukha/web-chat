import type { D1Database } from '../domain/types';
import { StorageClient } from '../storage/d1';

export type QaScope = 'support' | 'lead';

/**
 * Normalize text for matching:
 * - lowercase
 * - remove punctuation
 * - replace multiple spaces with single space
 * - trim
 */
export function normalizeQaText(text: string): string {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // remove punctuation, keep letters/numbers/spaces
    .replace(/\s+/g, ' ') // multiple spaces -> single space
    .trim();
}

function normalize(text: string): string {
  return normalizeQaText(text);
}

/**
 * Tokenize text into words
 */
function tokenize(text: string): Set<string> {
  const normalized = normalize(text);
  const words = normalized.split(/\s+/).filter(w => w.length > 0);
  return new Set(words);
}

/**
 * Calculate Jaccard similarity between two sets
 */
function jaccardSimilarity(set1: Set<string>, set2: Set<string>): number {
  if (set1.size === 0 && set2.size === 0) return 1.0;
  if (set1.size === 0 || set2.size === 0) return 0.0;

  const intersection = new Set([...set1].filter(x => set2.has(x)));
  const union = new Set([...set1, ...set2]);

  return intersection.size / union.size;
}

/**
 * Calculate similarity score between message and QA question
 */
function calculateScore(messageNorm: string, questionNorm: string): number {
  // For very short messages (<= 2 words), return 0 to avoid matching greetings
  const messageWords = messageNorm.split(/\s+/).filter(w => w.length > 0);
  if (messageWords.length <= 2) {
    return 0;
  }

  // Token-based Jaccard similarity
  const messageTokens = tokenize(messageNorm);
  const questionTokens = tokenize(questionNorm);
  let score = jaccardSimilarity(messageTokens, questionTokens);

  // Bonus if question_norm contains message_norm or vice versa (substring match)
  if (questionNorm.includes(messageNorm) || messageNorm.includes(questionNorm)) {
    score = Math.max(score, 0.85); // Boost score for substring matches
  }

  return score;
}

export interface QaMatchResult {
  matched: true;
  question: string;
  answer: string;
  score: number;
  id: number;
  lang: string;
  question_norm: string;
}

export interface QaNoMatchResult {
  matched: false;
}

export type QaMatchResponse = QaMatchResult | QaNoMatchResult;

/**
 * Match client message against QA database.
 * Returns matched QA answer if similarity >= threshold, otherwise returns { matched: false }.
 * @param scope 'support' = Rate2Earn / ask; 'lead' = aso.market leads only.
 * Candidates = qa_items ∪ последние operator_turns (D1).
 */
export async function matchQa(
  db: D1Database,
  message: string,
  clientLang: string,
  threshold: number = 0.70,
  scope: QaScope = 'support'
): Promise<QaMatchResponse> {
  try {
    const storage = new StorageClient(db);
    const messageNorm = normalize(message);

    // Skip if message is too short after normalization
    if (messageNorm.length < 3) {
      return { matched: false };
    }

    // Get QA candidates (with fallback to 'en' if no items for requested language)
    const candidates = await storage.getQaCandidates(clientLang, scope);

    if (candidates.length === 0) {
      return { matched: false };
    }

    // Calculate scores for all candidates
    const scored = candidates.map(candidate => ({
      ...candidate,
      score: calculateScore(messageNorm, candidate.question_norm),
    }));

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Get top match
    const topMatch = scored[0];

    // Check if score meets threshold
    if (topMatch.score >= threshold) {
      return {
        matched: true,
        question: topMatch.question,
        answer: topMatch.answer,
        score: topMatch.score,
        id: topMatch.id,
        lang: topMatch.lang,
        question_norm: topMatch.question_norm,
      };
    }

    return { matched: false };
  } catch (err: any) {
    // If table doesn't exist or other error, silently return no match
    // This allows the system to work even if QA migration is not applied
    console.warn('QA matching error (non-fatal):', err?.message || err);
    return { matched: false };
  }
}
