import { neon } from "@neondatabase/serverless";
import { ANSWER_VERSION } from "@/lib/answer-cache";

// What visitors ask and whether the answer helped, for the owner's page /dashboard/log. It is in
// the `question_log` table (see scripts/usage.mjs), one row per row of `usage` that has the cost
// and the speed. It never holds who asked. components/Sidebar.tsx tells visitors about it, so
// change that text together with what is saved here or how long.

const KEEP_DAYS = 90;
const PER_PAGE = 50;

function db() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  return neon(databaseUrl);
}

export type QuestionLog = {
  id: string; // random: the browser sends it back with a rating
  question: string | null; // null: refused before it was looked at, so there is nothing to log
  answer: string | null;
  error: string | null;
};

/** Saves one question and removes those that are too old. Never throws: the visitor should still get their answer. */
export async function saveLog(usageId: string, log: QuestionLog) {
  if (!log.question) return;
  try {
    await db()`
      WITH old AS (
        DELETE FROM question_log WHERE at <= now() - make_interval(days => ${KEEP_DAYS})
      )
      INSERT INTO question_log (id, usage_id, question, answer, error, app_version, answer_model,
                                prompt_version, search_version)
      VALUES (${log.id}, ${usageId}, ${log.question}, ${log.answer}, ${log.error},
              ${process.env.APP_VERSION ?? "unknown"}, ${ANSWER_VERSION.model},
              ${ANSWER_VERSION.prompt}, ${ANSWER_VERSION.search})
    `;
  } catch (error) {
    console.error("Saving the question log failed", error);
  }
}

/** Resolves to false when there is no such answer. A later rating replaces the earlier one. */
export async function rateAnswer(id: string, useful: boolean): Promise<boolean> {
  const rows = await db()`
    UPDATE question_log SET useful = ${useful}
    WHERE id = ${id} AND at > now() - make_interval(days => ${KEEP_DAYS})
    RETURNING id`;
  return rows.length > 0;
}

export const PERIODS = [7, 30, KEEP_DAYS];
export const FILTERS = ["all", "useful", "not_useful", "not_found", "failed"] as const;
export type Filter = (typeof FILTERS)[number];

export type Summary = {
  questions: number;
  cached: number;
  notFound: number;
  failed: number;
  capped: number;
  cost: number; // of the questions
  totalCost: number; // of everything, translations and evaluations included
  costPerQuestion: number | null; // this and the times leave out answers from the cache
  medianMs: number | null;
  slowMs: number | null; // 95% are faster
  useful: number;
  rated: number;
};

export type Version = {
  model: string;
  prompt: string;
  search: string;
  firstAt: string;
  lastAt: string;
  questions: number;
  notFound: number;
  failed: number;
  costPerQuestion: number | null;
  medianMs: number | null;
  useful: number;
  rated: number;
};

export type LogRow = {
  id: string;
  at: string;
  question: string;
  answer: string | null;
  error: string | null;
  tier: string | null;
  outcome: "answered" | "not_found" | "capped" | "error";
  cached: boolean;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  searchMs: number | null;
  answerMs: number | null;
  useful: boolean | null;
  appVersion: string;
  model: string;
  prompt: string;
  search: string;
};

/** Totals of the last days. Most come from `usage`, which also has the questions from before the log existed. */
export async function loadSummary(days: number): Promise<Summary> {
  const [row] = await db()`
    WITH asked AS (
      SELECT u.*, l.useful, NOT u.cached AND u.outcome IN ('answered', 'not_found') AS fresh
      FROM usage u LEFT JOIN question_log l ON l.usage_id = u.id
      WHERE u.kind = 'ask' AND u.outcome IS NOT NULL
        AND u.at > now() - make_interval(days => ${days})
    )
    SELECT count(*)::int AS questions,
           count(*) FILTER (WHERE cached)::int AS cached,
           count(*) FILTER (WHERE outcome = 'not_found')::int AS not_found,
           count(*) FILTER (WHERE outcome = 'error')::int AS failed,
           count(*) FILTER (WHERE outcome = 'capped')::int AS capped,
           coalesce(sum(cost_usd), 0)::float8 AS cost,
           (SELECT coalesce(sum(cost_usd), 0)::float8 FROM usage
            WHERE at > now() - make_interval(days => ${days})) AS total_cost,
           (avg(cost_usd) FILTER (WHERE fresh))::float8 AS cost_per_question,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE fresh) AS median_ms,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE fresh) AS slow_ms,
           count(*) FILTER (WHERE useful)::int AS useful,
           count(useful)::int AS rated
    FROM asked`;
  return {
    questions: row.questions,
    cached: row.cached,
    notFound: row.not_found,
    failed: row.failed,
    capped: row.capped,
    cost: row.cost,
    totalCost: row.total_cost,
    costPerQuestion: row.cost_per_question,
    medianMs: row.median_ms,
    slowMs: row.slow_ms,
    useful: row.useful,
    rated: row.rated,
  };
}

/** The same numbers per version of what shapes an answer, newest first. */
export async function loadVersions(days: number): Promise<Version[]> {
  const rows = await db()`
    WITH asked AS (
      SELECT l.*, u.cost_usd, u.latency_ms, u.outcome,
             NOT u.cached AND u.outcome IN ('answered', 'not_found') AS fresh
      FROM question_log l JOIN usage u ON u.id = l.usage_id
      WHERE l.at > now() - make_interval(days => ${days})
    )
    SELECT answer_model, prompt_version, search_version, min(at) AS first_at, max(at) AS last_at,
           count(*)::int AS questions,
           count(*) FILTER (WHERE outcome = 'not_found')::int AS not_found,
           count(*) FILTER (WHERE outcome = 'error')::int AS failed,
           (avg(cost_usd) FILTER (WHERE fresh))::float8 AS cost_per_question,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE fresh) AS median_ms,
           count(*) FILTER (WHERE useful)::int AS useful,
           count(useful)::int AS rated
    FROM asked
    GROUP BY answer_model, prompt_version, search_version
    ORDER BY last_at DESC`;
  return rows.map((row) => ({
    model: row.answer_model,
    prompt: row.prompt_version,
    search: row.search_version,
    firstAt: new Date(row.first_at).toISOString(),
    lastAt: new Date(row.last_at).toISOString(),
    questions: row.questions,
    notFound: row.not_found,
    failed: row.failed,
    costPerQuestion: row.cost_per_question,
    medianMs: row.median_ms,
    useful: row.useful,
    rated: row.rated,
  }));
}

/** One page of questions, newest first, and whether there are older ones. */
export async function loadLog(
  days: number,
  filter: Filter,
  page: number,
): Promise<{ rows: LogRow[]; more: boolean }> {
  const rows = await db()`
    SELECT l.id, l.at, l.question, l.answer, l.error, l.useful, l.app_version, l.answer_model,
           l.prompt_version, l.search_version, u.tier, u.outcome, u.cached,
           u.cost_usd::float8 AS cost, u.input_tokens, u.output_tokens, u.latency_ms,
           u.search_ms, u.answer_ms
    FROM question_log l JOIN usage u ON u.id = l.usage_id
    WHERE l.at > now() - make_interval(days => ${days})
      AND CASE ${filter}::text
            WHEN 'useful' THEN l.useful IS TRUE
            WHEN 'not_useful' THEN l.useful IS FALSE
            WHEN 'not_found' THEN u.outcome = 'not_found'
            WHEN 'failed' THEN u.outcome IN ('error', 'capped')
            ELSE true
          END
    ORDER BY l.at DESC, l.id
    LIMIT ${PER_PAGE + 1} OFFSET ${(page - 1) * PER_PAGE}`;
  return {
    more: rows.length > PER_PAGE,
    rows: rows.slice(0, PER_PAGE).map((row) => ({
      id: row.id,
      at: new Date(row.at).toISOString(),
      question: row.question,
      answer: row.answer,
      error: row.error,
      tier: row.tier,
      outcome: row.outcome,
      cached: row.cached,
      cost: row.cost,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      latencyMs: row.latency_ms,
      searchMs: row.search_ms,
      answerMs: row.answer_ms,
      useful: row.useful,
      appVersion: row.app_version,
      model: row.answer_model,
      prompt: row.prompt_version,
      search: row.search_version,
    })),
  };
}
