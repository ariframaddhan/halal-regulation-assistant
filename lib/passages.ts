import type { Language } from "@/lib/preferences";
import { MIN_SCORE, searchChunks, type SearchResult } from "@/lib/search";
import { translateQuestion } from "@/lib/translate";
import type { Meter } from "@/lib/usage";

// The most that lib/rerank.ts may keep. With 6, the passage that states the answer was sometimes missed.
const PASSAGES_FOR_ANSWER = 8;

/** The passages an answer is written from, in the order the model gets them. Empty: nothing relevant. */
export async function findPassages(
  question: string,
  language: Language,
  meter: Meter,
  options: { storedEmbedding?: number[]; onRerank?: () => void } = {},
): Promise<SearchResult[]> {
  const found = await meter.time("searchMs", async () => {
    // The documents are in Indonesian, and so is the best question to search them with.
    if (language === "en") {
      return searchChunks(await translateQuestion(question), PASSAGES_FOR_ANSWER, {
        rerank: true,
        onRerank: options.onRerank,
      });
    }
    return searchChunks(question, PASSAGES_FOR_ANSWER, { ...options, rerank: true });
  });
  return found.filter((r) => r.score >= MIN_SCORE || r.keyword || r.continues);
}
