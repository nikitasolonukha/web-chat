/**
 * Detect client language heuristically by script (without AI).
 * Returns BCP-47 code. Used when clientSampleText is not available for translation.
 * Script-based: Arabic→ar, Hebrew→he, Thai→th, CJK→zh, Cyrillic→ru/uk, else 'en'.
 */
export function detectClientLang(text: string): string {
  if (!text || text.trim().length === 0) {
    return 'en';
  }

  const t = text.trim();

  // Arabic (includes Persian/Farsi script)
  if (/[\u0600-\u06FF]/.test(t)) return 'ar';

  // Hebrew
  if (/[\u0590-\u05FF]/.test(t)) return 'he';

  // Thai
  if (/[\u0E00-\u0E7F]/.test(t)) return 'th';

  // CJK — Chinese/Japanese/Korean (simplified: zh)
  if (/[\u4E00-\u9FFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/.test(t)) return 'zh';

  // Cyrillic — distinguish Ukrainian (і, ї, є, ґ) from Russian
  if (/[\u0400-\u04FF]/.test(t)) {
    if (/[іїєґІЇЄҐ]/.test(t)) return 'uk';
    return 'ru';
  }

  // Latin-based: can't reliably distinguish en/es/fr/de etc. without ML
  // Use 'en' as fallback; translateFromRussian with clientSampleText overrides when available
  return 'en';
}

/**
 * Allowlist of supported client languages (BCP-47 codes).
 * Mirrors LANG_CODE_TO_LABEL in rag/llm.ts.
 */
export const SUPPORTED_LANG_CODES = [
  'ar', 'cs', 'de', 'en', 'es',
  'fa', 'fi', 'fr', 'he',
  'hr', 'hu', 'id', 'it',
  'ja', 'kk', 'ko', 'ms',
  'nl', 'no', 'pl', 'pt',
  'ro', 'ru', 'sk', 'sr',
  'sv', 'th', 'tr', 'uk',
  'uz', 'vi', 'zh',
] as const;

export type SupportedLangCode = (typeof SUPPORTED_LANG_CODES)[number];

/**
 * Simple heuristic to detect if a text "looks like English".
 * - Uses common English function words.
 * - Ignores texts with non-Latin scripts.
 */
export function looksEnglish(text: string | undefined | null): boolean {
  if (!text) return false;
  const t = text.toLowerCase();

  // If contains Cyrillic or other non‑Latin scripts — точно не английский
  if (/[\u0400-\u04FF]/.test(t)) return false; // Cyrillic
  if (/[\u0600-\u06FF]/.test(t)) return false; // Arabic
  if (/[\u0590-\u05FF]/.test(t)) return false; // Hebrew
  if (/[\u0E00-\u0E7F]/.test(t)) return false; // Thai
  if (/[\u4E00-\u9FFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/.test(t)) return false; // CJK

  const sample = t.slice(0, 300);
  const englishMarkers = [
    ' the ', ' and ', ' you ', ' your ', ' we ',
    ' will ', ' can ', ' please ', ' to ', ' for ',
    ' on ', ' in ', ' with ', ' our ', ' from ',
  ];

  let hits = 0;
  for (const marker of englishMarkers) {
    if (sample.includes(marker)) hits++;
    if (hits >= 2) return true;
  }
  return false;
}

/**
 * Strip language-name prefixes like "Spanish:", "Vietnamese -", etc.
 */
export function stripLanguageNamePrefix(text: string): string {
  if (!text) return text;
  const prefixRe = /^\s*(Arabic|Czech|German|English|Spanish|Persian|Finnish|French|Hebrew|Croatian|Hungarian|Indonesian|Italian|Japanese|Kazakh|Korean|Malay|Dutch|Norwegian|Polish|Portuguese|Romanian|Russian|Slovak|Serbian|Swedish|Thai|Turkish|Ukrainian|Uzbek|Vietnamese|Chinese)\s*[:\-–]\s*/i;
  return text.replace(prefixRe, '');
}

