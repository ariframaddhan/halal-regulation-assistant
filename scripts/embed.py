import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import psycopg
import voyageai
from dotenv import load_dotenv
from pgvector.psycopg import register_vector

load_dotenv(".env.local")  # keep your current load_dotenv line(s) here

MODEL = "voyage-4"
TOKENS_PER_MINUTE = 9500  # Voyage limit is 10K
MAX_BATCH_TOKENS = 9000  # tables are token-heavy, so batches are sized by tokens, not chunks
MIN_PAUSE = 21  # seconds between requests (limit is 3 per minute)
RESET = "--reset" in sys.argv

chunks = json.loads(Path("data/chunks.json").read_text(encoding="utf-8"))
vo = voyageai.Client()  # reads VOYAGE_API_KEY from the environment


def text_of(c):
    return f"{c['source_title']}\n{c['heading']}\n{c['text']}"


def make_batches(items):
    batches, size = [], 0
    for c in items:
        n = vo.count_tokens([text_of(c)], model=MODEL)
        if not batches or size + n > MAX_BATCH_TOKENS:
            batches.append([])
            size = 0
        batches[-1].append(c)
        size += n
    return batches


def embed_batch(texts):
    for attempt in range(6):
        try:
            result = vo.embed(texts, model=MODEL, input_type="document")
            return result.embeddings, result.total_tokens
        except Exception as error:
            print(f"  embedding error: {str(error)[:150]}")
            print("  waiting 65s for the rate-limit window, then retrying")
            time.sleep(65)
    raise RuntimeError("Embedding failed after several attempts")


with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS chunks (
          id           text PRIMARY KEY,
          source       text NOT NULL,
          source_title text NOT NULL,
          citation     text NOT NULL,
          heading      text,
          kind         text NOT NULL,
          page_start   integer,
          page_end     integer,
          content      text NOT NULL,
          embedding    vector(1024) NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS chunks_embedding_idx "
        "ON chunks USING hnsw (embedding vector_cosine_ops)"
    )
    conn.commit()
    register_vector(conn)

    if RESET:
        conn.execute("TRUNCATE chunks")
        conn.commit()

    done = {row[0] for row in conn.execute("SELECT id FROM chunks")}
    todo = [c for c in chunks if c["id"] not in done]
    print(f"{len(chunks)} chunks total, {len(done)} already stored, {len(todo)} to embed")

    total_tokens = 0
    stored = len(done)
    batches = make_batches(todo)
    print(f"{len(batches)} requests to send")
    for number, batch in enumerate(batches, start=1):
        vectors, tokens = embed_batch([text_of(c) for c in batch])
        total_tokens += tokens

        for c, vector in zip(batch, vectors):
            conn.execute(
                """
                INSERT INTO chunks
                  (id, source, source_title, citation, heading, kind,
                   page_start, page_end, content, embedding)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                (
                    c["id"],
                    c["source"],
                    c["source_title"],
                    c["citation"],
                    c["heading"],
                    c["kind"],
                    c["page_start"],
                    c["page_end"],
                    c["text"],
                    np.array(vector),
                ),
            )
        conn.commit()
        stored += len(batch)
        print(f"  stored {stored}/{len(chunks)} (tokens used so far: {total_tokens})")

        if number < len(batches):
            time.sleep(max(MIN_PAUSE, 60 * tokens / TOKENS_PER_MINUTE))

    # Saved answers were made without the new passages (table from scripts/usage.mjs).
    if todo or RESET:
        if conn.execute("SELECT to_regclass('answer_cache')").fetchone()[0]:
            conn.execute("DELETE FROM answer_cache")
            conn.commit()

    rows = conn.execute("SELECT kind, count(*) FROM chunks GROUP BY kind").fetchall()
    print("Done:", dict(rows))