import json, os
import psycopg
from dotenv import load_dotenv

load_dotenv(".env.local"); load_dotenv(".env")
sources = json.load(open("data/sources.json", encoding="utf-8"))

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    for stem, s in sources.items():
        cur = conn.execute(
            """UPDATE chunks SET doc_number=%s, doc_year=%s, status=%s,
                   effective_date=%s, supersedes=%s
               WHERE source=%s""",
            (s.get("number"), s.get("year"), s.get("status", "active"),
             s.get("effective_date"), s.get("supersedes", []), stem),
        )
        print(f"{stem}: {cur.rowcount} chunks updated")