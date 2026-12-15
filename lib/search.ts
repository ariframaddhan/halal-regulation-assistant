import { neon } from "@neondatabase/serverless";

export type SearchResult = {
  id: string;
  citation: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number;
};

export class RateLimitError extends Error {}

const MODEL = "voyage-4";
const RESULT_LIMIT = 5;

// Results scoring below this are treated as "not found".
// Tune it with real questions (see the checks at the end).
export const MIN_SCORE = 0.6;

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


const GLOSSARY: Record<string, string> = {
  SJPH: "Sistem Jaminan Produk Halal",
  JPH: "Jaminan Produk Halal",
  PPH: "Proses Produk Halal",
  LPH: "Lembaga Pemeriksa Halal",
  P3H: "Pendamping Proses Produk Halal",
  BPJPH: "Badan Penyelenggara Jaminan Produk Halal",
  MUI: "Majelis Ulama Indonesia",
};

const ACRONYMS = new RegExp(`\\b(${Object.keys(GLOSSARY).join("|")})\\b`, "gi");

function expandAcronyms(question: string): string {
  return question.replace(
    ACRONYMS,
    (match) => `${match} (${GLOSSARY[match.toUpperCase()]})`,
  );
}

export async function searchChunks(question: string): Promise<SearchResult[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const sql = neon(databaseUrl);
  const embedding = await embedQuery(expandAcronyms(question));
  const vector = `[${embedding.join(",")}]`;

  const rows = await sql`
    SELECT id, citation, heading, page_start, page_end, content,
           1 - (embedding <=> ${vector}::vector) AS score
    FROM chunks
    WHERE kind = 'content'
    ORDER BY embedding <=> ${vector}::vector
    LIMIT ${RESULT_LIMIT}
  `;

  return rows.map((row) => ({
    id: row.id as string,
    citation: row.citation as string,
    heading: (row.heading as string) || null,
    pageStart: row.page_start as number | null,
    pageEnd: row.page_end as number | null,
    content: row.content as string,
    score: Number(row.score),
  }));
}