import type { Language } from "@/lib/preferences";

const INDONESIAN = /\b(yang|dan|atau|untuk|dengan|dari|pada|dalam|adalah|tidak|harus|oleh)\b/gi;
const ENGLISH = /\b(the|and|or|for|with|from|of|in|is|are|not|must|by)\b/gi;

/** The language an answer was written in, judged by its most common small words. */
export function languageOf(text: string): Language {
  const count = (words: RegExp) => text.match(words)?.length ?? 0;
  return count(ENGLISH) > count(INDONESIAN) ? "en" : "id";
}
