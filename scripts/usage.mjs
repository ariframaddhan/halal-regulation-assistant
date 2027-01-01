// What the site costs and how fast it answers, from the `usage` table filled by lib/usage.ts.
//
//   node --env-file=.env.local scripts/usage.mjs setup         creates `usage`, `question_log`, `answer_cache` and the evaluation tables
//   node --env-file=.env.local scripts/usage.mjs report [days] the last days, 7 by default
//   node --env-file=.env.local scripts/usage.mjs clear-cache   forgets the saved answers
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const [command, argument] = process.argv.slice(2);

const usd = (value, digits = 4) => `$${Number(value ?? 0).toFixed(digits)}`;
const seconds = (ms) => (ms === null ? "-" : `${(Number(ms) / 1000).toFixed(1)}s`);

if (command === "setup") {
  await sql`
    CREATE TABLE IF NOT EXISTS usage (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      kind text NOT NULL,
      tier text,
      outcome text,
      cached boolean NOT NULL DEFAULT false,
      input_tokens integer NOT NULL,
      output_tokens integer NOT NULL,
      cost_usd numeric(12, 8) NOT NULL,
      latency_ms integer NOT NULL,
      search_ms integer,
      answer_ms integer
    )`;
  await sql`CREATE INDEX IF NOT EXISTS usage_at ON usage (at)`;
  // Apart from `usage`, because questions are deleted after a while and costs are not.
  await sql`
    CREATE TABLE IF NOT EXISTS question_log (
      id uuid PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      usage_id bigint NOT NULL UNIQUE REFERENCES usage (id) ON DELETE CASCADE,
      question text NOT NULL,
      answer text,
      error text,
      app_version text NOT NULL,
      answer_model text NOT NULL,
      prompt_version text NOT NULL,
      search_version text NOT NULL,
      useful boolean
    )`;
  await sql`CREATE INDEX IF NOT EXISTS question_log_at ON question_log (at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS answer_cache (
      key text PRIMARY KEY,
      answer text,
      results jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS evaluation_runs (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      started_at timestamptz NOT NULL DEFAULT now(),
      answer_model text NOT NULL,
      judge_model text NOT NULL,
      total integer NOT NULL
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS evaluation_embeddings (
      key text PRIMARY KEY,
      embedding jsonb NOT NULL
    )`;
  // A score is null when it does not apply, e.g. faithfulness when there was no answer.
  await sql`
    CREATE TABLE IF NOT EXISTS evaluation_results (
      run_id integer NOT NULL REFERENCES evaluation_runs (id) ON DELETE CASCADE,
      question text NOT NULL,
      faithfulness real,
      answer_relevance real NOT NULL,
      context_precision real NOT NULL,
      context_recall real NOT NULL,
      hit boolean NOT NULL,
      detail jsonb NOT NULL,
      PRIMARY KEY (run_id, question)
    )`;
  console.log("Tables are ready.");
} else if (command === "report") {
  const days = Number(argument ?? 7);
  if (!Number.isInteger(days) || days < 1) throw new Error("days must be a whole number, 1 or more");

  // Cost and latency per question leave out the cached answers, which are almost free and instant.
  const rows = await sql`
    SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
           count(*) FILTER (WHERE kind = 'ask' AND outcome IN ('answered', 'not_found'))::int AS questions,
           count(*) FILTER (WHERE kind = 'ask' AND cached)::int AS cached,
           count(*) FILTER (WHERE outcome = 'error')::int AS errors,
           count(*) FILTER (WHERE outcome = 'capped')::int AS capped,
           avg(cost_usd) FILTER (WHERE kind = 'ask' AND outcome IN ('answered', 'not_found') AND NOT cached) AS per_question,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms)
             FILTER (WHERE kind = 'ask' AND outcome IN ('answered', 'not_found') AND NOT cached) AS p50,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)
             FILTER (WHERE kind = 'ask' AND outcome IN ('answered', 'not_found') AND NOT cached) AS p95,
           coalesce(sum(cost_usd) FILTER (WHERE kind = 'ask'), 0) AS ask_cost,
           coalesce(sum(cost_usd) FILTER (WHERE kind = 'translate'), 0) AS translate_cost,
           coalesce(sum(cost_usd) FILTER (WHERE kind = 'evaluate'), 0) AS evaluate_cost,
           sum(cost_usd) AS total
    FROM usage
    WHERE at >= date_trunc('day', now(), 'UTC') - make_interval(days => ${days - 1})
    GROUP BY 1
    ORDER BY 1`;
  console.table(
    rows.map((r) => ({
      "day (UTC)": r.day,
      questions: r.questions,
      "from cache": r.cached,
      errors: r.errors,
      "refused by cap": r.capped,
      "cost/question": r.per_question === null ? "-" : usd(r.per_question, 5),
      "median time": seconds(r.p50),
      "95% within": seconds(r.p95),
      questions$: usd(r.ask_cost),
      translations$: usd(r.translate_cost),
      evaluations$: usd(r.evaluate_cost),
      total$: usd(r.total),
    })),
  );
  const [spent] = await sql`
    SELECT coalesce(sum(cost_usd), 0) AS month,
           coalesce(sum(cost_usd) FILTER (WHERE at >= date_trunc('day', now(), 'UTC')), 0) AS day
    FROM usage WHERE at >= date_trunc('month', now(), 'UTC')`;
  console.log(`Spent today: ${usd(spent.day)}. This month: ${usd(spent.month)}.`);
} else if (command === "clear-cache") {
  const rows = await sql`DELETE FROM answer_cache RETURNING key`;
  console.log(`${rows.length} saved answers removed.`);
} else {
  console.error("Usage: usage.mjs setup | report [days] | clear-cache");
  process.exit(1);
}
