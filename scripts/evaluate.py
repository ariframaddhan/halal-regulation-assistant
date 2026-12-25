import json
import os
import re
import time
from datetime import datetime
from pathlib import Path

import numpy as np
import psycopg
import voyageai
from dotenv import load_dotenv
from pgvector.psycopg import register_vector

load_dotenv(".env.local")
load_dotenv(".env")

MODEL = "voyage-4"
TOP_K = 10
CUTOFFS = [0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75]

glossary = json.loads(Path("data/glossary.json").read_text(encoding="utf-8"))
ACRONYMS = re.compile(r"\b(" + "|".join(map(re.escape, glossary)) + r")\b", re.IGNORECASE)

# Same rule as lib/search.ts: these documents are searched only if the question matches.
restricted = {
    source: re.compile(pattern, re.IGNORECASE)
    for source, pattern in json.loads(
        Path("data/restricted_sources.json").read_text(encoding="utf-8")
    ).items()
}

# Same rule as lib/search.ts: regulations no longer in force are never searched.
not_in_force = [
    source
    for source, meta in json.loads(Path("data/sources.json").read_text(encoding="utf-8")).items()
    if meta["status"] in ("Dicabut", "Tidak Berlaku")
]


def expand(question):
    return ACRONYMS.sub(lambda m: f"{m.group(0)} ({glossary[m.group(0).upper()]})", question)


# ---- load the test questions ----
tests = []
for number, line in enumerate(
    Path("data/eval_questions.txt").read_text(encoding="utf-8").splitlines(), start=1
):
    if not line.strip() or line.lstrip().startswith("#"):
        continue
    parts = [p.strip() for p in line.split("|", 2)]
    if len(parts) != 3 or parts[0] not in ("in", "out", "hard_out"):
        print(f"Skipping line {number}, expected 'label | documents | question': {line[:60]}")
        continue
    label, expected, question = parts
    tests.append(
        {
            "label": label,
            "expected": set() if expected == "-" else {e.strip() for e in expected.split(",")},
            "question": question,
        }
    )

print(f"{len(tests)} questions: " + ", ".join(
    f"{sum(t['label'] == name for t in tests)} {name}" for name in ("in", "out", "hard_out")
))

# ---- embed all questions in ONE request ----
vo = voyageai.Client()
embeddings = None
for attempt in range(5):
    try:
        embeddings = vo.embed(
            [expand(t["question"]) for t in tests], model=MODEL, input_type="query"
        ).embeddings
        break
    except Exception as error:
        print(f"Embedding error: {str(error)[:120]}\nWaiting 65s...")
        time.sleep(65)
if embeddings is None:
    raise SystemExit("Embedding failed")

# ---- search the database ----
with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    register_vector(conn)
    known = {r[0] for r in conn.execute("SELECT DISTINCT source FROM chunks")}

    for test, embedding in zip(tests, embeddings):
        unknown = test["expected"] - known
        if unknown:
            print(f"WARNING: unknown document name(s) {sorted(unknown)} in: {test['question'][:50]}")
        vector = np.array(embedding)
        excluded = not_in_force + [
            s for s, p in restricted.items() if not p.search(test["question"])
        ]
        rows = conn.execute(
            """
            SELECT source, citation, 1 - (embedding <=> %s) AS score
            FROM chunks
            WHERE kind = 'content' AND source <> ALL(%s::text[])
            ORDER BY (embedding <=> %s) + 0  -- exact search, like lib/search.ts
            LIMIT %s
            """,
            (vector, excluded, vector, TOP_K),
        ).fetchall()
        test["results"] = [
            {"source": s, "citation": c, "score": float(sc)} for s, c, sc in rows
        ]
        test["top_score"] = test["results"][0]["score"]
        test["rank"] = next(
            (i for i, r in enumerate(test["results"], 1) if r["source"] in test["expected"]),
            None,
        )

# ---- report ----
answerable = [t for t in tests if t["label"] == "in"]
easy_out = [t for t in tests if t["label"] == "out"]
hard_out = [t for t in tests if t["label"] == "hard_out"]

print("\n=== Questions the documents answer ===")
if answerable:
    n = len(answerable)
    for k in (1, 3, 5):
        hits = sum(1 for t in answerable if t["rank"] and t["rank"] <= k)
        print(f"Right document in top {k}: {hits}/{n}  ({hits / n:.0%})")
    mrr = sum(1 / t["rank"] for t in answerable if t["rank"]) / n
    print(f"Mean reciprocal rank: {mrr:.2f}  (1.00 = always first)")

    print("\nMisses and not-first results:")
    for t in answerable:
        if t["rank"] == 1:
            continue
        rank = t["rank"] if t["rank"] else f">{TOP_K}"
        print(f"\n- rank {rank} | top score {t['top_score']:.3f} | {t['question']}")
        print(f"  expected: {sorted(t['expected'])}")
        for r in t["results"][:3]:
            print(f"  got: {r['score']:.3f} {r['citation']}")

print("\n=== Questions the documents do NOT answer: best score ===")
for group, name in ((easy_out, "out"), (hard_out, "hard_out")):
    if group:
        scores = sorted((t["top_score"] for t in group), reverse=True)
        print(f"{name}: highest {scores[0]:.3f}, median {scores[len(scores) // 2]:.3f}")
for t in sorted(hard_out, key=lambda x: -x["top_score"])[:5]:
    print(f"  {t['top_score']:.3f} {t['results'][0]['citation']} | {t['question']}")

print("\n=== Score cut-off table ===")
print("cut-off | answerable kept | out accepted | hard_out accepted")
for cut in CUTOFFS:
    kept = sum(t["top_score"] >= cut for t in answerable)
    easy = sum(t["top_score"] >= cut for t in easy_out)
    hard = sum(t["top_score"] >= cut for t in hard_out)
    print(
        f"  {cut:.2f}  | {kept:>3}/{len(answerable):<3}        "
        f"| {easy:>3}/{len(easy_out):<3}     | {hard:>3}/{len(hard_out):<3}"
    )

out = {
    "date": datetime.now().isoformat(timespec="seconds"),
    "model": MODEL,
    "tests": [
        {**t, "expected": sorted(t["expected"]), "results": t["results"][:5]} for t in tests
    ],
}
Path("data/eval_last.json").write_text(
    json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8"
)
print("\nSaved details to data/eval_last.json")