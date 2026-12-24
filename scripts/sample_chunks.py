import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

load_dotenv(".env.local")
load_dotenv(".env")

count = int(sys.argv[1]) if len(sys.argv) > 1 else 25
lines = []

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    chunks = conn.execute(
        """
        SELECT id, source, citation, left(content, 450)
        FROM chunks WHERE kind = 'content'
        ORDER BY random() LIMIT %s
        """,
        (count,),
    ).fetchall()

    for chunk_id, source, citation, preview in chunks:
        lines.append("=" * 72)
        lines.append(f"{citation}  [{source}]")
        lines.append(preview.replace("\n", " "))

        similar = conn.execute(
            """
            SELECT n.source, n.citation, 1 - (n.embedding <=> c.embedding) AS sim
            FROM chunks n, chunks c
            WHERE c.id = %s AND n.kind = 'content' AND n.source <> c.source
            ORDER BY n.embedding <=> c.embedding
            LIMIT 3
            """,
            (chunk_id,),
        ).fetchall()
        for other_source, other_citation, sim in similar:
            if sim >= 0.85:
                lines.append(f"   also similar ({sim:.2f}): {other_citation} [{other_source}]")

        lines.append(f"in | {source} | WRITE A QUESTION HERE")
        lines.append("")

Path("data/sample_chunks.txt").write_text("\n".join(lines), encoding="utf-8")
print(f"Wrote {len(chunks)} passages to data/sample_chunks.txt")