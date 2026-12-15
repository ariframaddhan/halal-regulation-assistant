import json
import random
from pathlib import Path

chunks = json.loads(Path("data/chunks.json").read_text(encoding="utf-8"))
print(f"{len(chunks)} chunks in total\n")

tiny = [c for c in chunks if len(c["text"]) < 150]
print(f"Chunks under 150 characters: {len(tiny)}")
for c in tiny[:10]:
    print(f"  {c['id']}: {c['text']!r}")

print("\n--- 3 random chunks ---")
for c in random.sample(chunks, 3):
    print(f"\n[{c['citation']}] heading: {c['heading']!r}")
    print(c["text"])