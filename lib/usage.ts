import { AsyncLocalStorage } from "node:async_hooks";
import { neon } from "@neondatabase/serverless";

// What each request costs and how long it takes, saved in the `usage` table, and the limit on
// what the site may spend. The tables are created by scripts/usage.mjs.

// US dollars per million tokens. Update these when the prices or models change:
// https://platform.claude.com/docs/en/about-claude/pricing and https://docs.voyageai.com/docs/pricing
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-opus-5-6": { input: 4, output: 20 },
  "voyage-4": { input: 0.06, output: 0 }, // counted from the first token, although 200M are free
};
// A model missing above is counted as an expensive one, so the cap errs on the safe side.
const UNKNOWN_MODEL = { input: 8, output: 40 };

function dollars(value: string | undefined, fallback: number) {
  const amount = Number(value);
  return value?.trim() && Number.isFinite(amount) && amount >= 0 ? amount : fallback;
}

// The most the site may spend, employees included. Days and months are in UTC, like the rate
// limits. Requests already running when the cap is reached still finish, so it can be passed by
// the cost of those.
const DAILY_CAP = dollars(process.env.SPEND_CAP_DAILY_USD, 1);
const MONTHLY_CAP = dollars(process.env.SPEND_CAP_MONTHLY_USD, 10);

export class SpendCapError extends Error {
  constructor(readonly retryAfter: number) {
    super("The spend cap is reached");
  }
}

function db() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  return neon(databaseUrl);
}

// Evaluations stop at this share of the caps, so that visitors still get answers.
const EVALUATION_SHARE = 0.5;

async function checkSpend(share: number) {
  const [row] = await db()`
    SELECT coalesce(sum(cost_usd), 0)::float8 AS month,
           coalesce(sum(cost_usd) FILTER (
             WHERE at >= date_trunc('day', now(), 'UTC')
           ), 0)::float8 AS day
    FROM usage
    WHERE at >= date_trunc('month', now(), 'UTC')
  `;
  const now = new Date();
  const [year, month, day] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  const secondsUntil = (time: number) => Math.ceil((time - now.getTime()) / 1000);
  if (row.month >= MONTHLY_CAP * share) throw new SpendCapError(secondsUntil(Date.UTC(year, month + 1, 1)));
  if (row.day >= DAILY_CAP * share) throw new SpendCapError(secondsUntil(Date.UTC(year, month, day + 1)));
}

type Kind = "ask" | "translate" | "search" | "evaluate";

export class Meter {
  private readonly startedAt = performance.now();
  private spendCheck: Promise<void> | undefined;
  costUsd = 0;
  inputTokens = 0;
  outputTokens = 0;
  searchMs: number | null = null;
  answerMs: number | null = null;
  cached = false;
  tier: string | null = null;
  outcome: "answered" | "not_found" | "capped" | "error" | null = null;

  constructor(private readonly kind: Kind) {}

  get latencyMs() {
    return Math.round(performance.now() - this.startedAt);
  }

  /** Throws SpendCapError when no more may be spent. Asks the database once per request. */
  allowSpending() {
    this.spendCheck ??= checkSpend(this.kind === "evaluate" ? EVALUATION_SHARE : 1);
    return this.spendCheck;
  }

  add(model: string, inputTokens: number, outputTokens = 0) {
    const price = PRICES[model] ?? UNKNOWN_MODEL;
    this.inputTokens += inputTokens;
    this.outputTokens += outputTokens;
    this.costUsd += (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  }

  async time<T>(stage: "searchMs" | "answerMs", action: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await action();
    } finally {
      this[stage] = Math.round(performance.now() - start);
    }
  }

  /** Saves one row, without the question or who asked it. Returns its id, or null when nothing was saved. */
  async save(): Promise<string | null> {
    if (!this.outcome && this.costUsd === 0) return null; // refused before anything was done
    try {
      const [row] = await db()`
        INSERT INTO usage (kind, tier, outcome, cached, input_tokens, output_tokens, cost_usd,
                           latency_ms, search_ms, answer_ms)
        VALUES (${this.kind}, ${this.tier}, ${this.outcome}, ${this.cached}, ${this.inputTokens},
                ${this.outputTokens}, ${this.costUsd}, ${this.latencyMs}, ${this.searchMs},
                ${this.answerMs})
        RETURNING id
      `;
      return String(row.id);
    } catch (error) {
      // The visitor should still get their answer.
      console.error("Saving usage failed", error);
      return null;
    }
  }
}

const current = new AsyncLocalStorage<Meter>();

/** The meter of the request being handled. Everything that costs money must report to it. */
export function meter(): Meter {
  const active = current.getStore();
  if (!active) throw new Error("Paid services may only be used inside metered()");
  return active;
}

/** Handles a request and saves what it cost, also when it fails. `onSaved` then gets the id of the row. */
export async function metered<T>(
  kind: Kind,
  handle: (meter: Meter) => Promise<T>,
  onSaved?: (usageId: string) => Promise<void>,
): Promise<T> {
  const active = new Meter(kind);
  try {
    return await current.run(active, () => handle(active));
  } finally {
    const usageId = await active.save();
    if (usageId) await onSaved?.(usageId);
  }
}
