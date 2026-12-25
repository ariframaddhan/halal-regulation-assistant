"""Rerank the main candidates of every test question with Voyage, for eval_search.py.

Without a payment method the account allows 10K tokens a minute, about one question, so a full run
takes around two hours. Every result is saved at once; stop and restart it at any time.
"""
import json
import time
from pathlib import Path

import voyageai
from dotenv import load_dotenv

load_dotenv(".env.local")
MODEL = "rerank-2.5"
OUT = Path(".eval_cache/rerank_voyage.json")

chunks = json.loads(Path(".eval_cache/chunks.json").read_text(encoding="utf-8"))
jobs = json.loads(Path(".eval_cache/rerank_jobs.json").read_text(encoding="utf-8"))
done = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
jobs = [j for j in jobs if j["job"] == "main" and j["key"] not in done]
# Test questions in hash order: a partial run is then a random sample.
jobs.sort(key=lambda j: j["key"])
vo = voyageai.Client(max_retries=0)

for n, job in enumerate(jobs, 1):
    texts = [chunks[i]["rerank_text"] for i in job["ids"]]
    while True:
        start = time.time()
        try:
            result = vo.rerank(job["question"], texts, model=MODEL)
            break
        except voyageai.error.RateLimitError:
            time.sleep(15)
    done[job["key"]] = {
        "ids": [job["ids"][r.index] for r in result.results],
        "scores": [r.relevance_score for r in result.results],
        "seconds": time.time() - start,
        "tokens": result.total_tokens,
    }
    OUT.write_text(json.dumps(done), encoding="utf-8")
    print(f"{n}/{len(jobs)}", flush=True)
