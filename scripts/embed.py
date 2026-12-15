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
BATCH = 10  # chunks per request, small enough to stay under 10K tokens
PAUSE = 30  # seconds between requests, about 2 per minute (limit is 3)
RESET = "--reset" in sys.argv

chunks = json.loads(Path("data/chunks.json").read_text(encoding="utf-8"))
vo = voyageai.Client()  # reads VOYAGE_API_KEY from the environment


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
    for start in range(0, len(todo), BATCH):
        batch = todo[start : start + BATCH]
        texts = [f"{c['source_title']}\n{c['heading']}\n{c['text']}" for c in batch]
        vectors, tokens = embed_batch(texts)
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
        stored = len(done) + start + len(batch)
        print(f"  stored {stored}/{len(chunks)} (tokens used so far: {total_tokens})")

        if start + BATCH < len(todo):
            time.sleep(PAUSE)

    rows = conn.execute("SELECT kind, count(*) FROM chunks GROUP BY kind").fetchall()
    print("Done:", dict(rows))