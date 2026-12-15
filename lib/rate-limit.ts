import { createHash } from "node:crypto";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

type Limit = { name: string; windowSeconds: number; max: number };

// Edit these numbers to taste.
const PER_VISITOR: Limit[] = [
  { name: "minute", windowSeconds: 60, max: 5 },
  { name: "day", windowSeconds: 86400, max: 60 },
];
const GLOBAL_PER_DAY = 1000; // circuit breaker for the whole site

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

export async function checkRateLimit(
  request: Request,
): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const sql = neon(databaseUrl);
  const visitor = hashIp(getIp(request));

  for (const limit of PER_VISITOR) {
    const allowed = await hit(sql, `ip:${visitor}:${limit.name}`, limit.windowSeconds, limit.max);
    if (!allowed) return { ok: false, retryAfter: secondsLeft(limit.windowSeconds) };
  }

  if (!(await hit(sql, "global:day", 86400, GLOBAL_PER_DAY))) {
    return { ok: false, retryAfter: secondsLeft(86400) };
  }

  // Occasionally delete old rows so the table stays small.
  if (Math.random() < 0.02) {
    await sql`DELETE FROM rate_limits WHERE window_start < now() - interval '2 days'`;
  }

  return { ok: true };
}