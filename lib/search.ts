import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import glossary from "@/data/glossary.json";

export type SearchResult = {
  id: string;
  source: string; // PDF filename stem, served at /dokumen/{source}.pdf
  citation: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number; // meaning similarity, 0 to 1
  keyword: boolean; // true if a rare question word also matched this passage
};

export class RateLimitError extends Error {}

type Sql = NeonQueryFunction<false, false>;
type Row = Record<string, any>;

const MODEL = "voyage-4";
const RESULT_LIMIT = 5;
const CANDIDATES = 20; // how many passages each search contributes before merging
const RRF_K = 60;
const MAX_DOC_FREQ = 40; // a word in more chunks than this is "common" and ignored
const MAX_TERMS = 12;

// Passages scoring below this are "not found" unless a rare keyword matched.
export const MIN_SCORE = 0.4;
export const WEAK_SCORE = 0.55;

const GLOSSARY: Record<string, string> = glossary;
const ACRONYMS = new RegExp(`\\b(${Object.keys(GLOSSARY).join("|")})\\b`, "gi");

function expandAcronyms(question: string): string {
  return question.replace(
    ACRONYMS,
    (match) => `${match} (${GLOSSARY[match.toUpperCase()]})`,
  );
}

// Question and filler words that say nothing about the topic. Add more as you see them in the logs.
const STOPWORDS = new Set([
  "apakah", "apa", "bagaimana", "berapa", "kapan", "dimana", "di", "mana", "siapa",
  "mengapa", "kenapa", "yang", "dan", "atau", "untuk", "dengan", "dari", "pada",
  "dalam", "adalah", "itu", "ini", "saya", "bisa", "boleh", "diperbolehkan",
  "harus", "wajib", "tentang", "oleh", "akan", "ada", "tidak", "apa saja",
]);

function extractTerms(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [
    ...new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w))),
  ].slice(0, MAX_TERMS);
}

async function embedQuery(question: string): Promise<number[]> {
  const key = process.env.VOYAGE_API_KEY;
  if (!key) throw new Error("VOYAGE_API_KEY is not set");

  const baseUrl = process.env.VOYAGE_BASE_URL ?? "https://ai.mongodb.com/v1";
  const response = await fetch(`${baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      input: [question],
      model: MODEL,
      input_type: "query",
    }),
    cache: "no-store",
  });

  if (response.status === 429) {
    throw new RateLimitError("Embedding service rate limit reached");
  }
  if (!response.ok) {
    throw new Error(`Embedding request failed with status ${response.status}`);
  }

  const json = await response.json();
  return json.data[0].embedding as number[];
}

// Keep only the question words that are rare in the documents.
async function findRareTerms(sql: Sql, terms: string[]): Promise<string[]> {
  const counts = await Promise.all(
    terms.map(async (term) => {
      const rows = await sql`
        SELECT count(*)::int AS df
        FROM chunks
        WHERE kind = 'content' AND tsv @@ plainto_tsquery('simple', ${term})
      `;
      return Number(rows[0].df);
    }),
  );
  return terms.filter((_, i) => counts[i] >= 1 && counts[i] <= MAX_DOC_FREQ);
}

function toResult(row: Row, keyword: boolean): SearchResult {
  return {
    id: row.id as string,
    source: row.source as string,
    citation: row.citation as string,
    heading: (row.heading as string) || null,
    pageStart: row.page_start as number | null,
    pageEnd: row.page_end as number | null,
    content: row.content as string,
    score: Number(row.score),
    keyword,
  };
}

export async function searchChunks(
  question: string,
  limit: number = RESULT_LIMIT,
): Promise<SearchResult[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const sql = neon(databaseUrl);

  // Embedding the question and checking word rarity can happen at the same time.
  const [embedding, rareTerms] = await Promise.all([
    embedQuery(expandAcronyms(question)),
    findRareTerms(sql, extractTerms(question)),
  ]);
  const vector = `[${embedding.join(",")}]`;
  const tsQuery = rareTerms.join(" | ");

  const noRows: Row[] = [];
  const [byMeaning, byKeyword] = await Promise.all([
    sql`
      SELECT id, source, citation, heading, page_start, page_end, content,
             1 - (embedding <=> ${vector}::vector) AS score
      FROM chunks
      WHERE kind = 'content'
      ORDER BY embedding <=> ${vector}::vector
      LIMIT ${CANDIDATES}
    `,
    rareTerms.length > 0
      ? sql`
          SELECT id, source, citation, heading, page_start, page_end, content,
                 1 - (embedding <=> ${vector}::vector) AS score
          FROM chunks, to_tsquery('simple', ${tsQuery}) AS q
          WHERE kind = 'content' AND tsv @@ q
          ORDER BY ts_rank(tsv, q) DESC
          LIMIT ${CANDIDATES}
        `
      : Promise.resolve(noRows),
  ]);

  // Reciprocal rank fusion: merge the two ranked lists.
  const fused = new Map<string, { result: SearchResult; rrf: number }>();

  byMeaning.forEach((row, i) => {
    fused.set(row.id as string, {
      result: toResult(row, false),
      rrf: 1 / (RRF_K + i + 1),
    });
  });
  byKeyword.forEach((row, i) => {
    const id = row.id as string;
    const existing = fused.get(id);
    if (existing) {
      existing.result.keyword = true;
      existing.rrf += 1 / (RRF_K + i + 1);
    } else {
      fused.set(id, { result: toResult(row, true), rrf: 1 / (RRF_K + i + 1) });
    }
  });

  console.log(
    JSON.stringify({
      event: "search",
      rareTerms,
      keywordHits: byKeyword.length,
      bestMeaningScore: byMeaning[0] ? Number(byMeaning[0].score) : null,
    }),
  );

  return [...fused.values()]
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, limit)
    .map((item) => item.result);
}