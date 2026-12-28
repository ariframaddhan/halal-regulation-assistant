import { createHash } from "node:crypto";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { Language } from "@/lib/preferences";

type Limit = { name: string; windowSeconds: number; max: number };
type Scope = "search" | "ask" | "guest" | "translate";

// Edit these numbers to taste. "guest" is asking without an account, "ask" is asking with one.
// BPJPH employees are not limited: /api/ask doesn't check them at all.
// Scopes with the same globalKey share one daily total.
const LIMITS: Record<Scope, { perVisitor: Limit[]; globalPerDay: number; globalKey: string }> = {
  search: {
    perVisitor: [
      { name: "minute", windowSeconds: 60, max: 5 },
      { name: "day", windowSeconds: 86400, max: 60 },
    ],
    globalPerDay: 1000,
    globalKey: "search",
  },
  guest: {
    perVisitor: [{ name: "day", windowSeconds: 86400, max: 1 }],
    globalPerDay: 300,
    globalKey: "ask",
  },
  ask: {
    perVisitor: [
      { name: "minute", windowSeconds: 60, max: 3 },
      { name: "day", windowSeconds: 86400, max: 20 },
    ],
    globalPerDay: 300,
    globalKey: "ask",
  },
  // One request translates everything under one question.
  translate: {
    perVisitor: [
      { name: "minute", windowSeconds: 60, max: 20 },
      { name: "day", windowSeconds: 86400, max: 100 },
    ],
    globalPerDay: 1000,
    globalKey: "translate",
  },
};

type Sql = NeonQueryFunction<false, false>;

function getIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

// Store a hash instead of the raw IP address.
function hashIp(ip: string): string {
  const salt = process.env.RATE_LIMIT_SALT ?? "";
  return createHash("sha256").update(salt + ip).digest("hex").slice(0, 16);
}

// Adds one request to the counter for this key and window.
// Returns true while the visitor is still within the limit.
async function hit(sql: Sql, key: string, windowSeconds: number, max: number) {
  const rows = await sql`
    INSERT INTO rate_limits (key, window_start, count)
    VALUES (
      ${key},
      to_timestamp(floor(extract(epoch from now()) / ${windowSeconds}::int) * ${windowSeconds}::int),
      1
    )
    ON CONFLICT (key, window_start)
    DO UPDATE SET count = rate_limits.count + 1
    RETURNING count
  `;
  return Number(rows[0].count) <= max;
}

function secondsLeft(windowSeconds: number) {
  return Math.ceil(windowSeconds - ((Date.now() / 1000) % windowSeconds));
}

// The moment the limit resets, in Jakarta time whatever the server's time zone,
// e.g. "26 Desember 2026 pukul 07.00 WIB".
export function formatResetTime(retryAfter: number, language: Language = "id"): string {
  const formatted = new Intl.DateTimeFormat(language === "en" ? "en-GB" : "id-ID", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(Date.now() + retryAfter * 1000));
  return `${formatted} WIB`;
}

// Accounts are counted by user, everyone else by IP address.
function visitorKey(request: Request, scope: Scope, userId?: string) {
  return userId ? `user:${scope}:${userId}` : `ip:${scope}:${hashIp(getIp(request))}`;
}

/** Gives a guest their question back when the site failed to answer it. */
export async function refundGuest(request: Request) {
  const sql = neon(process.env.DATABASE_URL!);
  await sql`
    UPDATE rate_limits SET count = greatest(count - 1, 0)
    WHERE key = ${`${visitorKey(request, "guest")}:day`}
      AND window_start = to_timestamp(floor(extract(epoch from now()) / 86400) * 86400)
  `;
}

export async function checkRateLimit(
  request: Request,
  scope: Scope = "search",
  userId?: string,
): Promise<{ ok: true } | { ok: false; retryAfter: number; global?: true }> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const sql = neon(databaseUrl);
  const visitor = visitorKey(request, scope, userId);
  const config = LIMITS[scope];

  for (const limit of config.perVisitor) {
    const allowed = await hit(
      sql,
      `${visitor}:${limit.name}`,
      limit.windowSeconds,
      limit.max,
    );
    if (!allowed) return { ok: false, retryAfter: secondsLeft(limit.windowSeconds) };
  }

  if (!(await hit(sql, `global:${config.globalKey}:day`, 86400, config.globalPerDay))) {
    return { ok: false, retryAfter: secondsLeft(86400), global: true };
  }

  // Occasionally delete old rows so the table stays small.
  if (Math.random() < 0.02) {
    await sql`DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'`;
  }

  return { ok: true };
}