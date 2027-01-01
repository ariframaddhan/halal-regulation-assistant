import { createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import glossary from "@/data/glossary.json";
import restrictedSources from "@/data/restricted_sources.json";
import sources from "@/data/sources.json";
import { answerSettings, MODEL } from "@/lib/answer";
import type { Language } from "@/lib/preferences";
import { MODEL as RERANK_MODEL } from "@/lib/rerank";
import type { SearchResult } from "@/lib/search";

// Answers to questions asked before, in the `answer_cache` table (see scripts/usage.mjs).
// An answer is reused for the same question in the same language, until it is a week old, the
// model, the prompt or a file in data/ changes, or embed.py stores new passages.

const VERSION = 8; // raise this after changing how lib/search.ts, passages.ts or rerank.ts finds passages
const MAX_AGE_DAYS = 7;

const DATA = JSON.stringify([sources, restrictedSources, glossary]);

const fingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 8);

/** What an answer is made with, for the question log: a changed fingerprint means a changed prompt or search. */
export const ANSWER_VERSION = {
  model: MODEL,
  prompt: fingerprint([answerSettings("id")[1], answerSettings("en")[1]]),
  search: `${VERSION}-${fingerprint([RERANK_MODEL, DATA])}`,
};

export type CachedAnswer = { answer: string | null; results: SearchResult[] };

function keyOf(question: string, language: Language) {
  const normalized = question.toLowerCase().replace(/\s+/g, " ").replace(/[\s?.!]+$/, "").trim();
  return createHash("sha256")
    .update(JSON.stringify([VERSION, normalized, language, answerSettings(language), DATA]))
    .digest("hex");
}

/** An earlier answer, or null. A cache that doesn't work must not stop the site from answering. */
export async function findAnswer(
  question: string,
  language: Language,
): Promise<CachedAnswer | null> {
  try {
    const rows = await neon(process.env.DATABASE_URL!)`
      SELECT answer, results FROM answer_cache
      WHERE key = ${keyOf(question, language)}
        AND created_at > now() - make_interval(days => ${MAX_AGE_DAYS})
    `;
    return rows.length > 0 ? (rows[0] as CachedAnswer) : null;
  } catch (error) {
    console.error("Reading the answer cache failed", error);
    return null;
  }
}

export async function storeAnswer(question: string, language: Language, found: CachedAnswer) {
  try {
    const sql = neon(process.env.DATABASE_URL!);
    await sql`
      INSERT INTO answer_cache (key, answer, results)
      VALUES (${keyOf(question, language)}, ${found.answer}, ${JSON.stringify(found.results)}::jsonb)
      ON CONFLICT (key) DO UPDATE
      SET answer = excluded.answer, results = excluded.results, created_at = now()
    `;
    // Occasionally delete old rows so the table stays small.
    if (Math.random() < 0.02) {
      await sql`
        DELETE FROM answer_cache
        WHERE created_at <= now() - make_interval(days => ${MAX_AGE_DAYS})`;
    }
  } catch (error) {
    console.error("Writing the answer cache failed", error);
  }
}
