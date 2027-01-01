# Halal Regulation Assistant (Asisten Regulasi Halal)

A question-and-answer site about Indonesia's halal certification rules. It answers only from an
indexed set of 50 regulations, most of them BPJPH decisions, and cites the document and page behind
each statement. When the regulations don't cover a question, it says so instead of guessing.

The site is in Indonesian, with an English version.

> Answers are written by an AI model and can be wrong. Check the cited regulation before relying on one.

## Features

- Answers with citations that link to the original PDF
- Questions and answers in Indonesian or English
- Knows which regulations were amended or revoked
- Accounts with question history (email or Google)
- Daily question limits and a spending cap
- An owner-only dashboard that scores the quality of the answers

## How it works

1. An English question is translated into Indonesian, the language of the documents.
2. Passages are searched by meaning (embeddings) and by keyword, and the two results are merged.
3. Rules add passages that a search tends to miss: legal definitions, amendments, and the lists of
   exempt and mandatory products.
4. A model reads the best 20 candidates and keeps the 4 to 8 that answer the question.
5. The model writes the answer from those passages only, with citations.

Answers are reused for 7 days when the same question is asked again.

## Tech stack

| Part | Technology |
|---|---|
| Site and API | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| Database | Neon Postgres with pgvector |
| Accounts | Neon Auth |
| Embeddings | Voyage AI (`voyage-4`) |
| Answers, reranking, translation, evaluation | Claude Haiku 5.5 (Anthropic) |
| Document processing | Python |

## Getting started

You need Node.js 20.9 or newer, Python 3, a Neon project with Neon Auth enabled, and API keys for
Voyage AI and Anthropic. The commands below are for Windows; on macOS and Linux, use
`.venv/bin/python` instead of `.venv/Scripts/python`. Run everything from the repository root.

### 1. Install

```bash
npm install
python -m venv .venv
.venv/Scripts/python -m pip install numpy pgvector "psycopg[binary]" pymupdf python-dotenv requests voyageai
```

### 2. Configure

Create `.env.local`. Git ignores this file; never commit it.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Neon Postgres connection string |
| `VOYAGE_API_KEY` | yes | Embeddings |
| `ANTHROPIC_API_KEY` | yes | Claude |
| `NEON_AUTH_BASE_URL` | yes | Neon Auth server |
| `NEON_AUTH_COOKIE_SECRET` | yes | 32 or more random characters |
| `OWNER_EMAIL` | no | The one account that may open `/dashboard`; nobody can when it is not set |
| `SPEND_CAP_DAILY_USD` | no | Default 1 |
| `SPEND_CAP_MONTHLY_USD` | no | Default 10 |
| `RATE_LIMIT_SALT` | no | Random text used when hashing IP addresses |
| `ANSWER_MODEL`, `RERANK_MODEL`, `TRANSLATE_MODEL`, `JUDGE_MODEL` | no | Use another Claude model |

### 3. Set up a new database

Skip this step if `DATABASE_URL` points to a database that is already in use.

Create the tables for accounts, usage and evaluations:

```bash
node --env-file=.env.local scripts/accounts.mjs setup
node --env-file=.env.local scripts/usage.mjs setup
```

Load the passages. This is slow on purpose, because of Voyage's rate limits:

```bash
.venv/Scripts/python scripts/embed.py
```

Then run this SQL, which no script does yet:

```sql
ALTER TABLE chunks ADD COLUMN tsv tsvector GENERATED ALWAYS AS
  (to_tsvector('simple', coalesce(heading, '') || ' ' || content)) STORED;
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);

CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL,
  PRIMARY KEY (key, window_start)
);
```

### 4. Run

```bash
npm run dev      # http://localhost:3000
```

## Common tasks

**Add a regulation.** PDFs in `public/dokumen/` can be downloaded by anyone, so add only documents
cleared for that. Put the PDF there, describe it in `data/sources.json` under its file name, then run:

```bash
.venv/Scripts/python scripts/extract.py
.venv/Scripts/python scripts/chunk.py
.venv/Scripts/python scripts/check_chunks.py
.venv/Scripts/python scripts/embed.py
.venv/Scripts/python scripts/thumbnails.py
```

Scanned PDFs need `scripts/ocr.py` first, and their text must be checked by hand. See
[CLAUDE.md](CLAUDE.md).

**Lift the question limit for an employee.**

```bash
node --env-file=.env.local scripts/accounts.mjs add name@example.go.id
```

**See what the site costs.**

```bash
node --env-file=.env.local scripts/usage.mjs report 7
```

**Check the code.** There are no unit tests.

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## Measuring quality

Log in as `OWNER_EMAIL` and open `/dashboard`. An evaluation asks the 50 test questions in
`data/eval_references.json` and scores:

| Metric | Question it answers |
|---|---|
| Faithfulness | Do the regulations found support what the answer says? |
| Answer relevance | Does the answer address the question? |
| Context precision | Are useful passages ranked above useless ones? |
| Context recall | Were the expected facts found? |
| Retrieval hit rate | Was an expected document found? |

The Log tab (`/dashboard/log`) shows what visitors really ask, with the cost, speed, errors, version and
the visitor's rating of each answer. Questions are kept for 90 days, without who asked them. A database
from before this page existed needs `scripts/usage.mjs setup` once more.

A run costs roughly $0.30 and stops at half of the spending caps, so visitors can still ask questions.

## Project structure

```
app/          pages and API routes
components/   user interface
lib/          search, reranking, answers, accounts, limits and evaluation
data/         regulation text, passages, metadata and test questions
public/       regulation PDFs and their previews
scripts/      document processing, database setup and search checks
```

[CLAUDE.md](CLAUDE.md) explains the design decisions and what to know before changing the code.

## Deployment

Set the same variables at your hosting provider, and add every address the site runs on as a trusted
domain in Neon Auth (`neon neon-auth domain add`). Without that, people can't log in.
