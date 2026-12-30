import { neon } from "@neondatabase/serverless";
import { auth } from "@/lib/auth/server";
import type { Entry, Result } from "@/lib/history";

const MAX_HISTORY = 100;

function db() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  return neon(databaseUrl);
}

export type Visitor =
  | { tier: "guest" }
  | { tier: "user" | "employee"; userId: string };

/** Who is asking. Employees are the verified accounts whose email is in `employees`. */
export async function getVisitor(): Promise<Visitor> {
  const { data: session } = await auth.getSession();
  const user = session?.user;
  // An unverified email proves nothing, so it gets no more than a guest.
  if (!user?.emailVerified) return { tier: "guest" };

  const rows = await db()`SELECT 1 FROM employees WHERE email = ${user.email.toLowerCase()}`;
  return { tier: rows.length > 0 ? "employee" : "user", userId: user.id };
}

/** Whether this is the one verified account that may use /dashboard. Nobody is when OWNER_EMAIL is not set. */
export async function isOwner(): Promise<boolean> {
  const { data: session } = await auth.getSession(); // first, so that the page is never prerendered
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const user = session?.user;
  return Boolean(owner && user?.emailVerified && user.email.toLowerCase() === owner);
}

export async function saveHistory(
  userId: string,
  entry: { id: string; chatId: string; question: string; answer: string | null; results: unknown },
) {
  await db()`
    INSERT INTO question_history (user_id, id, chat_id, question, answer, results)
    VALUES (${userId}, ${entry.id}, ${entry.chatId}, ${entry.question}, ${entry.answer},
            ${JSON.stringify(entry.results)}::jsonb)
    ON CONFLICT (user_id, id) DO NOTHING
  `;
}

/** The newest questions of an account, oldest first. */
export async function loadHistory(userId: string): Promise<Entry[]> {
  const rows = await db()`
    SELECT id, chat_id, asked_at, question, answer, results
    FROM question_history
    WHERE user_id = ${userId}
    ORDER BY asked_at DESC
    LIMIT ${MAX_HISTORY}
  `;
  return rows.reverse().map((row) => ({
    id: row.id as string,
    chatId: row.chat_id as string,
    askedAt: new Date(row.asked_at).getTime(),
    question: row.question as string,
    status: "done",
    answer: row.answer as string | null,
    results: row.results as Result[],
  }));
}

/** Deletes one question, or all of them when id is null. */
export async function deleteHistory(userId: string, id: string | null) {
  await db()`
    DELETE FROM question_history
    WHERE user_id = ${userId} AND (${id}::text IS NULL OR id = ${id})
  `;
}
