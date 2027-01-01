import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import glossary from "@/data/glossary.json";
import restrictedSources from "@/data/restricted_sources.json";
import sources from "@/data/sources.json";
import { isCutOff, nextId } from "@/lib/continuation";
import { rerank } from "@/lib/rerank";
import { meter } from "@/lib/usage";

export type SearchResult = {
  id: string;
  source: string; // PDF filename stem, served at /dokumen/{source}.pdf
  title: string;
  statusNote: string | null; // e.g. "Diubah dengan PP 40/2026"
  citation: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number; // meaning similarity, 0 to 1
  keyword: boolean; // true if a rare question word also matched this passage
  continues?: string; // id of the passage before it, whose list or sentence this one finishes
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

// Documents that only apply in a special context (source -> pattern the question must match).
// Peraturan BPJPH 3/2023 is about foreign halal bodies (LHLN) and must not answer domestic questions.
const RESTRICTED = Object.entries(restrictedSources).map(
  ([source, pattern]) => [source, new RegExp(pattern, "i")] as const,
);

// Regulations no longer in force never appear. Amended ones ("Diubah") still do: the rest of
// their text is in force.
const NOT_IN_FORCE = Object.entries(sources)
  .filter(([, { status }]) => status === "Dicabut" || status === "Tidak Berlaku")
  .map(([source]) => source);

// Amended regulation -> the regulation that amends it, when that one is indexed too.
const AMENDED_BY = new Map(
  Object.entries(sources).flatMap(([source, meta]) =>
    "amended_by" in meta ? [[source, meta.amended_by] as const] : [],
  ),
);
// The old and new version of an article score almost the same (within 0.06 in tests), while an
// amendment that is not about the question scored about 0.2 lower than the old regulation.
const AMENDMENT_MARGIN = 0.1;
const AMENDMENT_LIMIT = 2; // passages added per amendment
const CONTINUATION_LIMIT = 3; // cut-off passages completed per question

// Terms with a legal definition that can decide a case, e.g. an LHLN certifies only "di negara
// setempat". BPJPH and MUI are left out: their definitions only say which institution they are.
// HCB is another name for LHLN, which no regulation defines; data/restricted_sources.json has it too.
const OTHER_NAMES: Record<string, string> = { LHLN: "HCBs?|Halal Certification Bod(?:y|ies)" };
const NO_DEFINITION = ["BPJPH", "MUI", "HCB"];
const DEFINED_TERMS = Object.entries(GLOSSARY)
  .filter(([acronym]) => !NO_DEFINITION.includes(acronym))
  .map(([acronym, meaning]) => ({
    acronym,
    asked: new RegExp(`\\b(?:${[acronym, meaning, OTHER_NAMES[acronym]].filter(Boolean).join("|")})\\b`, "i"),
  }));
const DEFINITION_LIMIT = 2; // definitions added per question

const definitionPattern = (acronym: string) =>
  `selanjutnya\\s+(disingkat|disebut)\\s+${acronym}\\s+adalah`;

// The list of products exempt from halal certification. Its entries look like "Beras/Rice", which
// Postgres full-text search stores as one word, and a long list matches no question well by
// meaning. So a question on whether something must be certified looks its words up here directly.
const EXEMPTION_LIST = "keputusan-kepala-bpjph-301-2026";
// The list of products that must be certified. Its categories, such as "8 Daging dan Produk Daging",
// start in the middle of passages about something else, so they are looked up by their heading.
const MANDATORY_LIST = "keputusan-kepala-bpjph-387-2026";
const MANDATORY_CLAUSE = "Menetapkan Jenis Produk yang Wajib Bersertifikat Halal sebagaimana tercantum";
// The word a category uses for a product that it does not name in its heading.
const CATEGORY_WORDS: Record<string, string> = {
  sapi: "daging", kerbau: "daging", kambing: "daging", domba: "daging",
  ayam: "daging", bebek: "daging", itik: "daging", kalkun: "daging", unggas: "daging",
};
const ASKS_OBLIGATION =
  /(?=[^]*\b(?:wajib|kewajiban|diwajibkan|harus|perlu|memerlukan|butuh|membutuhkan|dikecualikan|pengecualian|bebas|tanpa)\b)(?=[^]*(?:sertifi|halal))/i;
const NOT_A_PRODUCT = new Set([
  "halal", "sertifikat", "bersertifikat", "sertifikasi", "disertifikasi", "produk", "bahan", "jenis",
  "kewajiban", "diwajibkan", "perlu", "memerlukan", "butuh", "membutuhkan", "dikecualikan",
  "pengecualian", "bebas", "tanpa", "memiliki", "punya", "berasal", "bpjph", "indonesia", "termasuk",
  "pelaku", "usaha", "mikro", "kecil", "menengah", "besar", "umk", "importir", "mengajukan", "mengurus",
  "memperbarui", "memperpanjang", "segar", "mentah", "semua", "setiap",
]);

function excludedSources(question: string): string[] {
  const outOfContext = RESTRICTED.filter(([, pattern]) => !pattern.test(question));
  return [...NOT_IN_FORCE, ...outOfContext.map(([source]) => source)];
}

// Question and filler words that say nothing about the topic. Add more as you see them in the logs.
const STOPWORDS = new Set([
  "apakah", "apa", "bagaimana", "berapa", "kapan", "dimana", "di", "mana", "siapa",
  "mengapa", "kenapa", "yang", "dan", "atau", "untuk", "dengan", "dari", "pada",
  "dalam", "adalah", "itu", "ini", "saya", "bisa", "boleh", "diperbolehkan",
  "harus", "wajib", "tentang", "oleh", "akan", "ada", "tidak", "apa saja",
  // English is rare in the documents, so without these every English question matches by keyword.
  "the", "and", "for", "are", "was", "with", "what", "who", "how", "when", "where", "which",
  "why", "can", "does", "did", "has", "have", "must", "should", "will", "that", "this", "these",
  "from", "any", "all", "not", "about", "there", "their", "they", "you", "your", "long", "much",
  "many", "need", "get", "best", "world", "into", "under", "between", "also", "may", "its",
]);

function extractTerms(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [
    ...new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w))),
  ].slice(0, MAX_TERMS);
}

/** What is embedded for a question: a stored embedding is only valid for this model and text. */
export const embeddingKey = (question: string) => `${MODEL}: ${expandAcronyms(question)}`;

/** Embeds questions in a single request, because the embedding service allows only a few a minute. */
export async function embedQuestions(questions: string[]): Promise<number[][]> {
  const key = process.env.VOYAGE_API_KEY;
  if (!key) throw new Error("VOYAGE_API_KEY is not set");
  await meter().allowSpending();

  const baseUrl = process.env.VOYAGE_BASE_URL ?? "https://ai.mongodb.com/v1";
  const response = await fetch(`${baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      input: questions.map(expandAcronyms),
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
  meter().add(MODEL, json.usage?.total_tokens ?? 0);
  const embeddings: number[][] = [];
  for (const { index, embedding } of json.data) embeddings[index] = embedding;
  return embeddings;
}

// Keep only the question words that are rare in the documents.
async function findRareTerms(sql: Sql, terms: string[], excluded: string[]): Promise<string[]> {
  const counts = await Promise.all(
    terms.map(async (term) => {
      const rows = await sql`
        SELECT count(*)::int AS df
        FROM chunks
        WHERE kind = 'content' AND source <> ALL(${excluded}::text[])
          AND tsv @@ plainto_tsquery('simple', ${term})
      `;
      return Number(rows[0].df);
    }),
  );
  return terms.filter((_, i) => counts[i] >= 1 && counts[i] <= MAX_DOC_FREQ);
}

const SOURCES: Record<string, { title: string; status_note?: string }> = sources;

function toResult(row: Row, keyword: boolean): SearchResult {
  const meta = SOURCES[row.source as string];
  return {
    id: row.id as string,
    source: row.source as string,
    title: meta?.title ?? (row.citation as string),
    statusNote: meta?.status_note ?? null,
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
  options: {
    storedEmbedding?: number[]; // of this question, from embedQuestions
    rerank?: boolean; // let a model choose the passages; costs money and about 2 seconds
    onRerank?: () => void; // called when that starts
  } = {},
): Promise<SearchResult[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const sql = neon(databaseUrl);

  const excluded = excludedSources(question);

  // Embedding the question and checking word rarity can happen at the same time.
  const [embedding, rareTerms] = await Promise.all([
    options.storedEmbedding ?? embedQuestions([question]).then(([first]) => first),
    findRareTerms(sql, extractTerms(question), excluded),
  ]);
  const vector = `[${embedding.join(",")}]`;
  const tsQuery = rareTerms.join(" | ");

  const noRows: Row[] = [];
  // "+ 0" keeps Postgres from using the approximate HNSW index, which missed the best passage
  // for some short questions and applies the WHERE filters only after picking its candidates.
  // An exact scan is fast enough for a few thousand passages.
  const [byMeaning, byKeyword] = await Promise.all([
    sql`
      SELECT id, source, citation, heading, page_start, page_end, content,
             1 - (embedding <=> ${vector}::vector) AS score
      FROM chunks
      WHERE kind = 'content' AND source <> ALL(${excluded}::text[])
      ORDER BY (embedding <=> ${vector}::vector) + 0
      LIMIT ${CANDIDATES}
    `,
    rareTerms.length > 0
      ? sql`
          SELECT id, source, citation, heading, page_start, page_end, content,
                 1 - (embedding <=> ${vector}::vector) AS score
          FROM chunks, to_tsquery('simple', ${tsQuery}) AS q
          WHERE kind = 'content' AND source <> ALL(${excluded}::text[]) AND tsv @@ q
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
      excluded,
      rareTerms,
      keywordHits: byKeyword.length,
      bestMeaningScore: byMeaning[0] ? Number(byMeaning[0].score) : null,
    }),
  );

  const products = ASKS_OBLIGATION.test(question)
    ? extractTerms(question).filter((term) => !NOT_A_PRODUCT.has(term))
    : [];
  const exemptions =
    products.length > 0 && !excluded.includes(EXEMPTION_LIST)
      ? await sql`
          SELECT id, source, citation, heading, page_start, page_end, content,
                 1 - (embedding <=> ${vector}::vector) AS score
          FROM chunks, LATERAL (
            SELECT count(*) AS n FROM unnest(${products}::text[]) AS term
            WHERE content ~* ('\\m' || term || '\\M')
          ) AS matched
          WHERE kind = 'content' AND source = ${EXEMPTION_LIST} AND matched.n > 0
          ORDER BY matched.n DESC, (embedding <=> ${vector}::vector) + 0
          LIMIT 1
        `
      : noRows;

  // Headings are in title case: "8 Daging dan ..." is a category and "8.1 Daging, ..." a part of it.
  const headingWords = [...new Set(products.flatMap((p) => [p, CATEGORY_WORDS[p] ?? p]))].map(
    (word) => word[0].toUpperCase() + word.slice(1),
  );
  const heading = (number: string) =>
    `(^|\\s)${number}\\s([A-Z][^.\\n]{0,60}\\W)?(${headingWords.join("|")})\\M`;
  const isCategory = heading("\\d{1,2}");
  const isPart = heading("\\d{1,2}\\.\\d{1,2}\\.?");
  const [clauses, categories] =
    products.length > 0 && !excluded.includes(MANDATORY_LIST)
      ? await Promise.all([
          sql`
            SELECT id, source, citation, heading, page_start, page_end, content,
                   1 - (embedding <=> ${vector}::vector) AS score
            FROM chunks
            WHERE kind = 'content' AND source = ${MANDATORY_LIST}
              AND strpos(content, ${MANDATORY_CLAUSE}) > 0
            LIMIT 1
          `,
          sql`
            SELECT id, source, citation, heading, page_start, page_end, content,
                   1 - (embedding <=> ${vector}::vector) AS score
            FROM chunks
            WHERE kind = 'content' AND source = ${MANDATORY_LIST}
              AND (content ~ ${isCategory} OR content ~ ${isPart})
            ORDER BY (content ~ ${isCategory}) DESC, (embedding <=> ${vector}::vector) + 0
            LIMIT 1
          `,
        ])
      : [noRows, noRows];
  const mandatory = [...clauses, ...categories].map((row) => toResult(row, true));
  const lookups = [...exemptions.map((row) => toResult(row, true)), ...mandatory];

  const candidates = [...fused.values()].sort((a, b) => b.rrf - a.rrf).map((item) => item.result);
  if (options.rerank) options.onRerank?.();
  const reranked = options.rerank
    ? await rerank(
        question,
        [
          ...candidates.slice(0, CANDIDATES).filter((c) => !lookups.some((l) => l.id === c.id)),
          ...lookups,
        ],
        limit,
      )
    : null;
  const results = reranked ?? candidates.slice(0, limit);

  // An old article must not be shown without the version that replaced it, so results from an
  // amended regulation bring the matching passages of its amendment (beyond `limit`).
  const amendments = new Map<string, number>(); // amendment -> lowest score to accept
  for (const { source, score } of results) {
    const amendment = AMENDED_BY.get(source);
    if (!amendment || excluded.includes(amendment)) continue;
    const minimum = score - AMENDMENT_MARGIN;
    amendments.set(amendment, Math.max(minimum, amendments.get(amendment) ?? 0));
  }
  const added = await Promise.all(
    [...amendments].map(async ([source, minimum]) => {
      const rows = await sql`
        SELECT id, source, citation, heading, page_start, page_end, content,
               1 - (embedding <=> ${vector}::vector) AS score
        FROM chunks
        WHERE kind = 'content' AND source = ${source}
        ORDER BY (embedding <=> ${vector}::vector) + 0
        LIMIT ${AMENDMENT_LIMIT}
      `;
      return rows.map((row) => toResult(row, false)).filter((r) => r.score >= minimum);
    }),
  );

  // The definition of a term in the question often scores too low to be found by the search, but
  // the answer may depend on it. Many regulations repeat it: take the one closest to the question.
  const definitions = await Promise.all(
    DEFINED_TERMS.filter(({ asked }) => asked.test(question))
      .map(({ acronym }) => definitionPattern(acronym))
      .filter((pattern) => !results.some((r) => new RegExp(pattern, "i").test(r.content)))
      .slice(0, DEFINITION_LIMIT)
      .map(async (pattern) => {
        const rows = await sql`
          SELECT id, source, citation, heading, page_start, page_end, content,
                 1 - (embedding <=> ${vector}::vector) AS score
          FROM chunks
          WHERE kind = 'content' AND source <> ALL(${excluded}::text[]) AND content ~* ${pattern}
          ORDER BY (embedding <=> ${vector}::vector) + 0
          LIMIT 1
        `;
        return rows.map((row) => toResult(row, false));
      }),
  );

  const unique = new Map<string, SearchResult>();
  for (const r of [
    ...results,
    ...added.flat(),
    ...definitions.flat(),
    ...lookups, // also when the model did not choose them
  ]) {
    if (!unique.has(r.id)) unique.set(r.id, r);
  }

  // A list that stops halfway would give an incomplete answer: put the next passage after it.
  const nextIds = [...results, ...added.flat(), ...mandatory]
    .filter((r) => r.score >= MIN_SCORE || r.keyword)
    .map((r) => nextId(r.id))
    .filter((id) => !unique.has(id));
  const following = new Map<string, SearchResult>();
  if (nextIds.length > 0) {
    const rows = await sql`
      SELECT id, source, citation, heading, page_start, page_end, content,
             1 - (embedding <=> ${vector}::vector) AS score
      FROM chunks
      WHERE kind = 'content' AND id = ANY(${nextIds}::text[])
    `;
    for (const row of rows) following.set(row.id as string, toResult(row, false));
  }
  const isMandatory = (r: SearchResult) => mandatory.some((m) => m.id === r.id);
  const continuations = new Map(
    [...unique.values()]
      .flatMap((r) => {
        const next = following.get(nextId(r.id));
        return next && isCutOff(r.content, next.content) ? [{ ...next, continues: r.id, of: r }] : [];
      })
      // A category heading says what the whole category covers, so finish that one first.
      .sort((a, b) => Number(isMandatory(b.of)) - Number(isMandatory(a.of)) || b.of.score - a.of.score)
      .slice(0, CONTINUATION_LIMIT)
      .map(({ of, ...next }) => [of.id, next] as const),
  );
  return [...unique.values()].flatMap((r) => {
    const next = continuations.get(r.id);
    return next ? [r, next] : [r];
  });
}