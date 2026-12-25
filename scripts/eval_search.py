"""Compare search variants on graded passages.

    eval_search.py                       # search, write the jobs for the next two scripts, report
    node --env-file=.env.local scripts/rerank_claude.mjs    # Claude reranking (fast)
    rerank_voyage.py                     # Voyage reranking (about 1 question a minute on the free tier)
    eval_search.py                       # adds the reranked passages to the grading pool
    node --env-file=.env.local scripts/judge_passages.mjs   # grade passages that have no grade yet
    eval_search.py                       # final report

Paid requests are cached in .eval_cache/ and grades in data/relevance.json, so repeats cost nothing.
"""
import hashlib
import json
import math
import os
import random
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import psycopg
import voyageai
from dotenv import load_dotenv
from pgvector.psycopg import register_vector

load_dotenv(".env.local")

MODEL = "voyage-4"
RERANKERS = ("claude", "voyage")
CANDIDATES = 20  # per search half, like lib/search.ts
RERANK_DEPTH = 20  # candidates sent to a reranker
RRF_K = 60
MAX_DOC_FREQ = 40
MAX_TERMS = 12
K = 6  # passages sent to the answer model by /api/ask
POOL_DEPTH = 6  # passages per variant that get graded
THREADS = 6

CACHE = Path(".eval_cache")
CACHE.mkdir(exist_ok=True)


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


glossary = read_json("data/glossary.json")
sources = read_json("data/sources.json")
ACRONYMS = re.compile(r"\b(" + "|".join(map(re.escape, glossary)) + r")\b", re.IGNORECASE)
RESTRICTED = {
    s: re.compile(p, re.IGNORECASE) for s, p in read_json("data/restricted_sources.json").items()
}
NOT_IN_FORCE = {s for s, m in sources.items() if m["status"] in ("Dicabut", "Tidak Berlaku")}
STOPWORDS = set(
    re.findall(r'"([^"]+)"', re.search(
        r"STOPWORDS = new Set\(\[(.*?)\]\)", Path("lib/search.ts").read_text(encoding="utf-8"), re.S
    ).group(1))
)


def expand(question):
    return ACRONYMS.sub(lambda m: f"{m.group(0)} ({glossary[m.group(0).upper()]})", question)


# ---- metadata filters under test ----
KINDS = [  # how a question writes a regulation type -> filename prefix
    (r"(?:keputusan|kepkaban|kepka)(?:\s+kepala)?(?:\s+(?:bpjph|badan))?", "keputusan-kepala-bpjph"),
    (r"(?:peraturan(?:\s+kepala)?\s+(?:bpjph|badan)|perban)", "peraturan-bpjph"),
    (r"(?:pp|peraturan\s+pemerintah)", "peraturan-pemerintah"),
    (r"(?:pma|peraturan\s+menteri\s+agama)", "peraturan-menteri-agama"),
    (r"(?:pmk|peraturan\s+menteri\s+keuangan)", "peraturan-menteri-keuangan"),
    (r"(?:perpres|peraturan\s+presiden)", "peraturan-presiden"),
    (r"(?:permen\s?panrb|peraturan\s+menteri\s+panrb)", "peraturan-menteri-panrb"),
]
NUMBER = r"\s+(?:nomor\s+|no\.?\s*)?(\d+)\s*(?:/|tahun\s+)\s*(\d{4})\b"


def named_sources(question):
    found = set()
    for kind, prefix in KINDS:
        for number, year in re.findall(r"\b" + kind + NUMBER, question, re.IGNORECASE):
            stem = f"{prefix}-{number}-{year}"
            if stem in sources:
                found.add(stem)
                if "amended_by" in sources[stem]:
                    found.add(sources[stem]["amended_by"])
    return found


# Product category -> its own SJPH guideline. The guidelines repeat each other almost word for word.
G = "keputusan-kepala-bpjph-%s-2026"
CATEGORIES = {
    G % 370: r"kosmetik",
    G % 371: r"obat bahan alam|obat tradisional|obat kuasi|suplemen",
    G % 372: r"rekayasa genetik|\bPRG\b",
    G % 373: r"alat kesehatan|\balkes\b|\bPKRT\b|perbekalan kesehatan",
    G % 374: r"barang gunaan",
    G % 375: r"penyajian|restoran|katering|rumah makan",
    G % 376: r"jasa penjualan|\btoko\b|\britel\b|supermarket",
    G % 381: r"kimiawi",
    G % 382: r"jasa pengolahan",
    G % 406: r"jasa (?:penyimpanan|pengemasan|pendistribusian)|pergudangan",
}


def category_sources(question):
    return {s for s, p in CATEGORIES.items() if re.search(p, question, re.IGNORECASE)}


# ---- questions ----
def load_questions():
    tests = []
    for path in ("data/eval_questions.txt", "data/ranking_questions.txt"):
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            parts = [p.strip() for p in line.split("|")]
            kind = parts[0] if path.endswith("ranking_questions.txt") else "original"
            tests.append({"question": parts[-1], "type": kind})
    for t in tests:
        # The split depends only on the question text, so adding questions never moves old ones.
        digest = hashlib.sha256(t["question"].encode()).digest()
        t["split"] = "dev" if digest[0] % 2 else "test"
    return tests


vo = voyageai.Client(max_retries=0)


def with_retry(call):
    for _ in range(8):
        try:
            return call()
        except voyageai.error.RateLimitError:
            print("  rate limit, waiting 30s")
            time.sleep(30)
    raise SystemExit("Voyage rate limit did not clear")


def embed(questions):
    path = CACHE / "embeddings.json"
    cache = read_json(path) if path.exists() else {}
    missing = [q for q in questions if q not in cache]
    if missing:
        result = with_retry(
            lambda: vo.embed([expand(q) for q in missing], model=MODEL, input_type="query")
        )
        cache.update(zip(missing, result.embeddings))
        path.write_text(json.dumps(cache), encoding="utf-8")
    return cache


def job_key(question, ids):
    return hashlib.sha256("\n".join([question, *ids]).encode()).hexdigest()[:16]


class Reranker:
    """Reads the orders that rerank_claude.mjs and rerank_voyage.py stored."""

    def __init__(self, name):
        path = CACHE / f"rerank_{name}.json"
        self.orders = read_json(path) if path.exists() else {}

    def order(self, question, ids):
        done = self.orders.get(job_key(question, ids))
        if done is None:
            return None
        return done["ids"] + [c for c in ids if c not in done["ids"]]


# ---- search ----
def rrf(lists, weights=None):
    total = {}
    for ranked, weight in zip(lists, weights or [1] * len(lists)):
        for i, chunk_id in enumerate(ranked):
            total[chunk_id] = total.get(chunk_id, 0) + weight / (RRF_K + i + 1)
    return sorted(total, key=lambda c: -total[c])


class Search:
    def __init__(self, conn):
        rows = conn.execute(
            "SELECT id, source, source_title, citation, heading, content, embedding, tsvector_to_array(tsv) "
            "FROM chunks WHERE kind = 'content' ORDER BY id"
        ).fetchall()
        self.local = threading.local()  # one connection per thread
        self.ids = [r[0] for r in rows]
        self.source = np.array([r[1] for r in rows])
        self.chunks = {
            r[0]: {
                "source": r[1], "citation": r[3], "heading": r[4] or "", "content": r[5],
                "title": r[2], "rerank_text": f"{r[2]}\n{r[4] or ''}\n{r[5]}",
            }
            for r in rows
        }
        matrix = np.array([np.asarray(r[6].to_numpy(), dtype=np.float32) for r in rows])
        self.matrix = matrix / np.linalg.norm(matrix, axis=1, keepdims=True)
        self.words = {}  # word -> rows containing it
        for i, r in enumerate(rows):
            for word in r[7]:
                self.words.setdefault(word, []).append(i)
        self.keyword_cache = {}

    def connection(self):
        if not hasattr(self.local, "conn"):
            self.local.conn = psycopg.connect(os.environ["DATABASE_URL"], autocommit=True)
            self.local.conn.read_only = True
        return self.local.conn

    def similarities(self, vector):
        v = np.array(vector)
        return self.matrix @ (v / np.linalg.norm(v))

    def by_meaning(self, sims, allowed, limit):
        mask = np.isin(self.source, list(allowed))
        order = np.argsort(-np.where(mask, sims, -2))[:limit]
        return [self.ids[i] for i in order if mask[i]]

    def by_keyword(self, question, allowed, limit):
        words = dict.fromkeys(re.findall(r"[^\W_]+", question.lower()))
        terms = [w for w in words if len(w) >= 3 and w not in STOPWORDS][:MAX_TERMS]
        inside = np.isin(self.source, list(allowed))
        rare = [w for w in terms if 1 <= inside[self.words.get(w, [])].sum() <= MAX_DOC_FREQ]
        if not rare:
            return []
        key = (question, frozenset(allowed))
        if key not in self.keyword_cache:
            self.keyword_cache[key] = [r[0] for r in self.connection().execute(
                "SELECT id FROM chunks, to_tsquery('simple', %s) q WHERE kind = 'content' "
                "AND source = ANY(%s) AND tsv @@ q ORDER BY ts_rank(tsv, q) DESC, id LIMIT %s",
                (" | ".join(rare), list(allowed), CANDIDATES),
            ).fetchall()]
        return self.keyword_cache[key][:limit]


def run_variants(search, rerankers, question, vector):
    everything = set(sources)
    in_context = {s for s in everything if s not in RESTRICTED or RESTRICTED[s].search(question)}
    current = in_context - NOT_IN_FORCE  # the filters lib/search.ts has today
    named = named_sources(question) & current
    category = category_sources(question)
    by_name = named or current
    siblings = set(CATEGORIES) - category if category and not named else set()

    sims = search.similarities(vector)
    out = {}

    def hybrid(allowed):
        meaning = search.by_meaning(sims, allowed, CANDIDATES)
        keyword = search.by_keyword(question, allowed, CANDIDATES)
        return meaning, keyword, rrf([meaning, keyword])

    meaning, keyword, fused = hybrid(current)
    out["vector"] = meaning
    out["keyword"] = keyword
    out["hybrid (today)"] = fused
    out["hybrid, keyword x0.5"] = rrf([meaning, keyword], [1, 0.5])
    out["hybrid, keyword x0.25"] = rrf([meaning, keyword], [1, 0.25])
    out["hybrid, no filters"] = hybrid(everything)[2]
    out["hybrid + named"] = hybrid(by_name)[2]
    out["hybrid + category"] = hybrid(current - siblings)[2]
    out["hybrid + category only"] = hybrid(category or current)[2]
    filtered = by_name - siblings
    f_meaning, _, f_fused = hybrid(filtered)
    out["vector + both filters"] = f_meaning
    out["hybrid + both filters"] = f_fused

    jobs = {"main": f_fused[:RERANK_DEPTH], "extra": fused[:RERANK_DEPTH], "vector": f_meaning}
    for name, reranker in rerankers.items():
        for label, ids in (("hybrid + filters", jobs["main"]), ("hybrid", jobs["extra"]),
                           ("vector + filters", jobs["vector"])):
            ranked = reranker.order(question, ids)
            if ranked:
                out[f"{label} > {name}"] = ranked
    return out, sims, jobs


# ---- metrics ----
def metrics(ranked, grades):
    gains = [grades.get(c, 0) for c in ranked[:K]]
    dcg = sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(gains))
    ideal = sorted(grades.values(), reverse=True)[:K]
    idcg = sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(ideal))
    direct = sum(g == 2 for g in grades.values())
    return {
        "ndcg": dcg / idcg if idcg else 0.0,
        "found": float(2 in gains),
        "first": float(bool(gains) and gains[0] == 2),
        "recall": sum(g == 2 for g in gains) / min(direct, K) if direct else 0.0,
    }


def compare(a, b, seed=0):
    """Mean difference b - a, its 95% bootstrap interval, and questions better / worse."""
    d = np.array(b) - np.array(a)
    rng = np.random.default_rng(seed)
    means = d[rng.integers(0, len(d), (10000, len(d)))].mean(axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return d.mean(), lo, hi, int((d > 0.01).sum()), int((d < -0.01).sum())


COMPARISONS = [
    ("Hybrid search", "vector", "hybrid (today)"),
    ("Existing filters (in force, LHLN)", "hybrid, no filters", "hybrid (today)"),
    ("Named-regulation filter", "hybrid (today)", "hybrid + named"),
    ("Category filter", "hybrid (today)", "hybrid + category"),
    ("Both new filters", "hybrid (today)", "hybrid + both filters"),
    ("Hybrid, with new filters", "vector + both filters", "hybrid + both filters"),
    ("Claude reranking", "hybrid + both filters", "hybrid + filters > claude"),
    ("Voyage reranking", "hybrid + both filters", "hybrid + filters > voyage"),
    ("Claude instead of Voyage", "hybrid + filters > voyage", "hybrid + filters > claude"),
    ("Hybrid, once reranked", "vector + filters > claude", "hybrid + filters > claude"),
    ("New filters, once reranked", "hybrid > claude", "hybrid + filters > claude"),
    ("Everything", "hybrid (today)", "hybrid + filters > claude"),
]


def write_json(name, value):
    (CACHE / name).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def main():
    tests = load_questions()
    vectors = embed([t["question"] for t in tests])
    grades_path = Path("data/relevance.json")
    grades = read_json(grades_path) if grades_path.exists() else {}

    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.read_only = True
        register_vector(conn)
        search = Search(conn)
    rerankers = {name: Reranker(name) for name in RERANKERS}
    with ThreadPoolExecutor(THREADS) as threads:
        found = list(threads.map(
            lambda t: run_variants(search, rerankers, t["question"], vectors[t["question"]]), tests
        ))
    write_json("chunks.json", search.chunks)
    write_json("rerank_jobs.json", [
        {"key": job_key(t["question"], ids), "question": t["question"], "job": job, "ids": ids}
        for t, (_, _, jobs) in zip(tests, found) for job, ids in jobs.items()
    ])

    row = {c: i for i, c in enumerate(search.ids)}
    pool = []
    for t, (runs, sims, _) in zip(tests, found):
        t["runs"] = runs
        t["cosine"] = float(max(sims[row[c]] for c in runs["hybrid (today)"][:K]))
        t["grades"] = grades.get(t["question"], {})
        top = {c for ranked in runs.values() for c in ranked[:POOL_DEPTH]}
        missing = sorted(top - t["grades"].keys())
        random.Random(t["question"]).shuffle(missing)  # hides which variant found what
        if missing:
            pool.append({"question": t["question"], "passages": [
                {"id": c, **{k: search.chunks[c][k] for k in ("title", "citation", "heading", "content")}}
                for c in missing]})
    write_json("relevance_pool.json", pool)
    if pool:
        print(f"{sum(len(p['passages']) for p in pool)} passages have no grade yet. "
              "Run scripts/judge_passages.mjs, then this script again.")
        if not grades:
            return

    answerable = [t for t in tests if 2 in t["grades"].values()]
    print(f"\n{len(tests)} questions, {len(answerable)} with at least one passage that answers them")
    for split in ("dev", "test", "all"):
        group = [t for t in answerable if split in (t["split"], "all")]
        print(f"\n=== {split}: {len(group)} questions, top {K} ===")
        print(f"{'variant':36}   n  nDCG   found  first  recall")
        for name in dict.fromkeys(n for t in group for n in t["runs"]):
            rows = [metrics(t["runs"][name], t["grades"]) for t in group if name in t["runs"]]
            print(f"{name:36} {len(rows):>3}  " + "  ".join(
                f"{np.mean([r[m] for r in rows]):.3f}" for m in ("ndcg", "found", "first", "recall")))

    def report(group, title):
        print(f"\n=== {title} (n={len(group)}): change in nDCG@{K} [95% interval], better/worse; change in found, first ===")
        for label, before, after in COMPARISONS:
            both = [t for t in group if before in t["runs"] and after in t["runs"]]
            if not both:
                continue
            a = [metrics(t["runs"][before], t["grades"]) for t in both]
            b = [metrics(t["runs"][after], t["grades"]) for t in both]
            d, lo, hi, up, down = compare([x["ndcg"] for x in a], [x["ndcg"] for x in b])
            extra = "  ".join(f"{np.mean([x[m] for x in b]) - np.mean([x[m] for x in a]):+.3f}" for m in ("found", "first"))
            print(f"{label:36} {d:+.3f} [{lo:+.3f}, {hi:+.3f}]  {up:>2}/{down:<2}  {extra}  n={len(both)}")

    report([t for t in answerable if t["split"] == "test"], "test split")
    report(answerable, "all questions")
    for kind in ("original", "general", "named", "category"):
        report([t for t in answerable if t["type"] == kind], f"type: {kind}")

    print("\n=== Telling answerable questions apart from the rest: AUC (0.5 = guessing) ===")
    def auc(score):
        yes = [score(t) for t in tests if 2 in t["grades"].values()]
        no = [score(t) for t in tests if 2 not in t["grades"].values()]
        return np.mean([[(y > n) + 0.5 * (y == n) for n in no] for y in yes])
    print(f"best cosine similarity: {auc(lambda t: t['cosine']):.3f}")


if __name__ == "__main__":
    main()
