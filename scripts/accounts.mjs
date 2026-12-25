// Account tables and the list of BPJPH employees (no question limit).
//
//   node --env-file=.env.local scripts/accounts.mjs setup
//   node --env-file=.env.local scripts/accounts.mjs add nama@example.go.id
//   node --env-file=.env.local scripts/accounts.mjs remove nama@example.go.id
//   node --env-file=.env.local scripts/accounts.mjs list
//
// "setup" needs Neon Auth to be enabled first, because history refers to its users.
// An email can be added before that person registers.
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const [command, argument] = process.argv.slice(2);
const email = argument?.trim().toLowerCase();

if (command === "setup") {
  await sql`
    CREATE TABLE IF NOT EXISTS employees (
      email text PRIMARY KEY CHECK (email = lower(email)),
      added_at timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS question_history (
      user_id uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
      id text NOT NULL,
      chat_id text NOT NULL,
      asked_at timestamptz NOT NULL DEFAULT now(),
      question text NOT NULL,
      answer text,
      results jsonb NOT NULL,
      PRIMARY KEY (user_id, id)
    )`;
  await sql`
    CREATE INDEX IF NOT EXISTS question_history_recent
    ON question_history (user_id, asked_at DESC)`;
  console.log("Tables are ready.");
} else if (command === "add" && email?.includes("@")) {
  await sql`INSERT INTO employees (email) VALUES (${email}) ON CONFLICT DO NOTHING`;
  console.log(`${email} is an employee.`);
} else if (command === "remove" && email) {
  const rows = await sql`DELETE FROM employees WHERE email = ${email} RETURNING email`;
  console.log(rows.length ? `${email} removed.` : `${email} was not in the list.`);
} else if (command === "list") {
  for (const row of await sql`SELECT email FROM employees ORDER BY email`) console.log(row.email);
} else {
  console.error("Usage: accounts.mjs setup | add <email> | remove <email> | list");
  process.exit(1);
}
