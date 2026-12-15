import os
import sys

import numpy as np
import psycopg
import voyageai
from dotenv import load_dotenv
from pgvector.psycopg import register_vector

load_dotenv(".env.local")

question = " ".join(sys.argv[1:])
if not question:
    sys.exit('Usage: python scripts/search.py "your question"')

vo = voyageai.Client()
vector = np.array(vo.embed([question], model="voyage-4", input_type="query").embeddings[0])

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    register_vector(conn)
    rows = conn.execute(
        """
        SELECT citation, heading, left(content, 300), 1 - (embedding <=> %s) AS score
        FROM chunks
        WHERE kind = 'content'
        ORDER BY embedding <=> %s
        LIMIT 5
        """,
        (vector, vector),
    ).fetchall()

for citation, heading, preview, score in rows:
    print(f"\n[{score:.3f}] {citation}\n  {heading}\n  {preview}...")