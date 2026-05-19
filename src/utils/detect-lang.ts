/**
 * Detect language from text.
 * Returns 'ru' if Cyrillic characters detected, 'latin' otherwise (en/es/pt/etc).
 * Does not guess specific country, only script-based detection.
 */
export function detectLanguage(text: string): string {
  if (!text || text.trim().length === 0) {
    return 'latin';
  }

  // Check for Cyrillic characters (Russian, Ukrainian, etc.)
  const cyrillicRegex = /[\u0400-\u04FF]/;
  if (cyrillicRegex.test(text)) {
    return 'ru';
  }

  // For all other cases (Latin-based: en, es, pt, fr, de, etc.)
  // Return 'latin' to indicate non-Cyrillic script
  // The LLM will handle the specific language based on context
  return 'latin';
}
