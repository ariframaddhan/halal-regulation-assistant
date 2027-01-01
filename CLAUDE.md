# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

A retrieval-augmented Q&A site ("Asisten Regulasi Halal") over BPJPH halal-certification decisions. The site is in Indonesian by default, with an English version; the answer prompt is in Indonesian, and code and comments are in English. Answers must come only from the indexed documents, with citations.

## Commands

```bash
npm run dev        # http://localhost:3000
npm run build
npm run lint
npx tsc --noEmit   # type check (no npm script for it)
```

There is no unit test suite. Quality is checked with the retrieval evals below.

Python scripts use the `.venv` virtualenv (there is no requirements file) and **must be run from the repo root**, since they use relative paths such as `data/...` and `.env.local`:

```bash
# Ingestion pipeline, in order
.venv/Scripts/python scripts/extract.py        # public/dokumen/*.pdf -> data/text/*.txt with [[PAGE n]] markers
.venv/Scripts/python scripts/chunk.py          # data/text + data/sources.json -> data/chunks.json
.venv/Scripts/python scripts/check_chunks.py   # sanity check: tiny chunks, random samples
.venv/Scripts/python scripts/embed.py          # chunks.json -> Postgres `chunks` table (--reset truncates it first)

.venv/Scripts/python scripts/thumbnails.py     # public/dokumen/*.pdf -> public/pratinjau/*.jpg, for the citation preview cards

# Scanned PDFs (no text): put the PDF in data/incoming/<stem>.pdf, then
.venv/Scripts/python scripts/ocr.py <stem>            # -> data/incoming/<stem>.txt, a draft to check against the PDF
.venv/Scripts/python scripts/ocr.py --apply <stem> --title "..."   # adds it to the site's files; then chunk.py, embed.py

# Accounts (Neon Auth must be enabled on the branch first)
node --env-file=.env.local scripts/accounts.mjs setup             # creates `employees` and `question_history`
node --env-file=.env.local scripts/accounts.mjs add <email>       # BPJPH employee, no question limit; also remove, list

# Cost, speed and saved answers
node --env-file=.env.local scripts/usage.mjs setup                # creates `usage`, `question_log`, `answer_cache` and `evaluation_*`; the site needs them
node --env-file=.env.local scripts/usage.mjs report 7             # cost per question, latency and spending per day; also clear-cache

# Retrieval checks
.venv/Scripts/python scripts/search.py "pertanyaan"   # one ad hoc query
.venv/Scripts/python scripts/evaluate.py              # data/eval_questions.txt -> report + data/eval_last.json
.venv/Scripts/python scripts/score_questions.py       # data/test_questions.txt via the running dev server's /api/search
.venv/Scripts/python scripts/sample_chunks.py 25      # random passages to help write new eval questions
node --env-file=.env.local scripts/reference_facts.mjs    # drafts facts for new "in" questions -> data/eval_references.json
```

## Environment

`.env.local` needs `DATABASE_URL` (Neon Postgres with pgvector), `VOYAGE_API_KEY`, `ANTHROPIC_API_KEY`, `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET` (32+ random characters; `next build` fails without it). Optional: `ANSWER_MODEL` (overrides the default in `lib/answer.ts`), `TRANSLATE_MODEL`, `JUDGE_MODEL`, `RERANK_MODEL`, `OWNER_EMAIL` (who may open `/dashboard`; nobody when unset), `VOYAGE_BASE_URL`, `RATE_LIMIT_SALT`, `SPEND_CAP_DAILY_USD` (default 1) and `SPEND_CAP_MONTHLY_USD` (default 10).

## Architecture

**Request flow:** `components/Chat.tsx` → `POST /api/ask` → `getVisitor` → `checkRateLimit` → `findPassages` (`searchChunks`) → `generateAnswer`. `/api/search` is the same flow without the generation step; the UI doesn't use it, but `score_questions.py` does.

**Streaming (`lib/ask-events.ts`):** `/api/ask` sends a new answer as newline-delimited JSON events: the stage it is in (shown by `components/Progress.tsx`), the passages, the text piece by piece, then `done` with the complete answer, or `error`. Refusals and cached answers are ordinary JSON with a status. Once the stream has started the status is always 200, so later errors, the spend cap included, are events. `generateAnswer` holds back the first characters until they can't be `NOT_FOUND`. The work goes on when the visitor leaves, so the answer is still saved.

**Search (`lib/search.ts`)** is hybrid. Vector similarity (Voyage embeddings, acronyms expanded from `data/glossary.json`) and Postgres full-text search are merged with reciprocal rank fusion. Full-text search uses only question words that are rare in the corpus. `score` is always cosine similarity, not the fused rank, so results are not sorted by `score`. For answers, `lib/rerank.ts` then lets a model read the best 20 candidates and keep the 4 to 8 that answer the question, best first; if that fails, the fused order is used. `/api/search` skips this step. Passages added by the rules below are never dropped.

**"Not found" is decided twice in `/api/ask`:** passages below `MIN_SCORE` without a rare-keyword match are dropped, and if none remain the model is never called. Otherwise the model can reply with the `NOT_FOUND` sentinel defined in `lib/answer.ts`. Both cases return `answer: null, results: []`. Citation numbers `[n]` in answers refer to positions in the returned `results` array, so its order must match what was sent to the model.

**Rate limiting (`lib/rate-limit.ts`)** keeps per-visitor (hashed IP) and global daily counters in Postgres, with separate limits for the `search`, `ask` (logged in, counted per user) and `guest` (1 question a day per IP) scopes. Employees skip the check.

**Cost and spend cap (`lib/usage.ts`):** routes run inside `metered()`, which saves one row per request in `usage` (cost, tokens, latency; never the question or the user). Never send these numbers to the browser, except to the owner on `/dashboard/log`. Every paid call must do `await meter().allowSpending()` before and `meter().add(model, ...)` after; add new models to `PRICES`. The daily and monthly caps (UTC) also apply to employees.

**Evaluation (`lib/evaluation.ts`, page `/dashboard`):** only for the one verified account whose email is `OWNER_EMAIL` (`isOwner` in `lib/account.ts`); everyone else, employees included, gets "not found". Only the owner sees a link to it, in the sidebar: `/api/history` sends its address to that account alone. Nothing else on the site, the browser code of other pages included, may mention it: keep it that way. It runs the "in" questions through `findPassages` and `generateAnswer`, without the answer cache, and a judge model (`JUDGE_MODEL`) scores faithfulness, answer relevance, context precision and context recall; hit rate needs no model. The page sends one request per question, so a run can be stopped and continued. Evaluations stop at half of the spend caps, so visitors still get answers. The questions are embedded together once and kept in `evaluation_embeddings`, because Voyage allows only a few requests a minute. Facts in `data/eval_references.json` are drafts written by a model, to be corrected by hand; `reference_facts.mjs` keeps those already there. Scores of runs with different judge models, judge prompts or facts can't be compared.

**Question log (`lib/question-log.ts`, page `/dashboard/log`):** `/api/ask` also saves each question it handles, with its answer, error and versions, in `question_log`, linked to its row in `usage` and never to who asked. It is for the owner only, under the same rules as `/dashboard`. Rows are deleted after 90 days. `components/Sidebar.tsx` tells visitors what is saved and for how long: keep that text true. Visitors rate answers with `components/Feedback.tsx` → `/api/feedback`, which needs only the random `logId` sent with the answer; it is not in `question_history`, so an account's older answers can't be rated. A version is the answer model, a fingerprint of the prompts, and `VERSION` from `lib/answer-cache.ts` with a fingerprint of the JSON files in `data/` and the rerank model; `APP_VERSION` is the commit, set in `next.config.ts`.

**Answer cache (`lib/answer-cache.ts`):** `/api/ask` reuses the answer to the same question in the same language for 7 days. Changes to the model, the prompt or the JSON files in `data/` make old answers unreachable, and `embed.py` clears them; raise `VERSION` after changing `lib/search.ts`, `lib/passages.ts` or `lib/rerank.ts`.

**Accounts** use managed Neon Auth (`lib/auth/`, users in the `neon_auth` schema). `getVisitor` in `lib/account.ts` decides the tier: guest, user, or employee (verified email listed in `employees`). `/api/ask` saves answers of logged-in visitors to `question_history`; guests keep theirs in localStorage (`lib/history.ts`). The browser auth client throws on refused requests instead of returning `error`; see `call` in `components/AuthForm.tsx`. Google sign-in returns to `/` with a one-time verifier in the URL, which `useSession` exchanges for the session; failures return to `/masuk?error=...`. Every deployed origin must be a trusted domain in Neon Auth (`neon neon-auth domain add`).

**Language and theme** are saved in localStorage (`lib/preferences.ts`) and put on `<html>` before the first paint by the script in `lib/preferences-script.ts`. Each component holds its own `id` and `en` texts, so add both. `/api/ask` takes `language` for its error messages only. The `dark:` variant is redefined in `globals.css`: it follows `data-theme`, or the device when that is not set.

**Answer language** follows the question, not the site: `questionLanguage` in `lib/language.ts` detects it from word lists, and the site's language decides when it can't tell. Changing the site's language also translates the answers asked before that moment (`useAnswerLanguage` in `lib/translations.ts`).

**English content** (`lib/translate.ts`, model override `TRANSLATE_MODEL`): for an English question `/api/ask` translates the question into Indonesian before searching, and `components/Answer.tsx` asks `/api/translate` for the passages and for answers written in the other language. Passages are read from the database by ID and cached with `unstable_cache` until their text changes; raise the version in its key after changing the prompt. Failed passages are shown in Indonesian. The original text always stays available next to a translation.

## Things to know before changing code

- **Some of the database schema is not in the repo.** `embed.py` creates `chunks` without the `tsv` column that `lib/search.ts` queries, and nothing creates the `rate_limits` table (it needs a unique constraint on `(key, window_start)`). A fresh database needs both added by hand. `embed.py` doesn't write `tsv`, so it has to be populated by the database.
- **Adding a document:** PDFs go in `public/dokumen/`, which the site serves publicly at `/dokumen/<stem>.pdf` (source cards link there), so only add documents cleared for public download. The PDF's filename stem must be a key in `data/sources.json` (`title`, `short`, `number`, `year`, `status` = `Berlaku`/`Diubah`/`Dicabut`/`Tidak Berlaku`, and `status_note` naming the regulation that changed it); `chunk.py` only processes documents listed there. The stem also becomes the chunk ID prefix and the document name used in `data/eval_questions.txt`.
- **Text of scanned PDFs is reviewed by hand.** `data/text/<stem>.txt` for a scan comes from `ocr.py` and may hold manual corrections, so `extract.py` keeps it. Always check dates and numbers against the PDF: `ocr.py` lists only those its two models read differently.
- **Amending regulations:** set the old document's `status` to `Diubah` with a `status_note`, plus `amended_by` (the stem of the amending document) once that one is indexed. `lib/search.ts` then adds the matching passages of the amendment to any result from the old document, so `searchChunks` can return more than `limit`. `lib/answer.ts` passes the note to the model, which must then prefer the amending regulation.
- **Small amendments:** when an amendment that is not indexed changes only a few parts, list them with their new wording in `amended_parts`. The model then answers firmly about everything else instead of telling people to check the amendment. Read the amendment itself before writing this.
- **Exempt products are looked up by word.** Full-text search stores "Beras/Rice" as one word, so for questions on whether something must be certified `lib/search.ts` matches the question's words against Keputusan 301/2026 (`EXEMPTION_LIST`) and adds the best passage. It also adds the clause of Keputusan 387/2026 that makes its whole annex mandatory and the category heading that names the product (`MANDATORY_LIST`); `CATEGORY_WORDS` maps words such as "ayam" to the category's own word.
- **Definitions come first.** When a question uses a glossary term (acronym or full name, except BPJPH and MUI), `lib/search.ts` adds the passage that defines it ("yang selanjutnya disingkat X adalah"), so `searchChunks` can return more than `limit`. Rule 9 of the prompt in `lib/answer.ts` applies the definition to the case, e.g. an LHLN certifies only "di negara setempat". To cover another term, add it to `data/glossary.json`. HCB counts as LHLN, both here (`OTHER_NAMES`) and in `data/restricted_sources.json`.
- **Cut-off lists are completed.** Chunking splits long lists, so when a found passage stops halfway (`isCutOff` in `lib/continuation.ts`), `lib/search.ts` puts the next passage right after it, for up to 3 passages per question. It has `continues` set to the ID of the passage before it, and is kept whatever its score. This relies on chunk IDs being sequential per document.
- **`embed.py` skips chunk IDs already stored.** IDs are sequential per document, so after changing chunking or text, run it with `--reset` or old content stays in the database. It is deliberately slow because of Voyage rate limits.
- **The embedding model must match everywhere:** `voyage-4` is hardcoded in `lib/search.ts`, `embed.py`, `evaluate.py` and `search.py`, and the column is `vector(1024)`. Documents are embedded with `input_type="document"`, questions with `"query"`.
- **`evaluate.py` measures vector search only,** not the keyword half or the fusion. Use its cut-off table to tune `MIN_SCORE`, but check fusion changes through the running app.
- **Some documents are searched only in context.** `data/restricted_sources.json` maps a document stem to a regex the question must match; otherwise `lib/search.ts` and `evaluate.py` exclude it. Peraturan BPJPH 3/2023 is limited this way to questions about foreign halal bodies (LHLN). `search.py` does not apply this.
- **Regulations no longer in force are never searched.** `lib/search.ts`, `evaluate.py` and `search.py` exclude documents whose `status` in `data/sources.json` is `Dicabut` or `Tidak Berlaku`. `Diubah` documents stay searchable. This is read from the file, not the database, so a status change needs no re-embedding.
- **Vector search is exact on purpose:** `ORDER BY (embedding <=> ...) + 0` bypasses the HNSW index, which missed best matches.
- **Chunks of kind `legal_basis`** (the "Mengingat" lists of other regulations) are stored but excluded from every search with `kind = 'content'`.
- `eval_questions.txt` lines are `label | documents | question`, where label is `in`, `out` or `hard_out` and documents is `-` when there are none. `test_questions.txt` uses the simpler `label | question`.
