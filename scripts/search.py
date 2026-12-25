import json
import os
import sys
from pathlib import Path

import numpy as np
import psycopg
import voyageai
from dotenv import load_dotenv
from pgvector.psycopg import register_vector

load_dotenv(".env.local")

question = " ".join(sys.argv[1:])
if not question:
    sys.exit('Usage: python scripts/search.py "your question"')

# Same rule as lib/search.ts: regulations no longer in force are never searched.
not_in_force = [
    source
    for source, meta in json.loads(Path("data/sources.json").read_text(encoding="utf-8")).items()
    if meta["status"] in ("Dicabut", "Tidak Berlaku")
]

vo = voyageai.Client()
vector = np.array(vo.embed([question], model="voyage-4", input_type="query").embeddings[0])

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    register_vector(conn)
    rows = conn.execute(
        """
        SELECT citation, heading, left(content, 300), 1 - (embedding <=> %s) AS score
        FROM chunks
        WHERE kind = 'content' AND source <> ALL(%s::text[])
        ORDER BY embedding <=> %s
        LIMIT 5
        """,
        (vector, not_in_force, vector),
    ).fetchall()

for citation, heading, preview, score in rows:
    print(f"\n[{score:.3f}] {citation}\n  {heading}\n  {preview}...")