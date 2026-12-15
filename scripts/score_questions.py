import json
import time
import urllib.error
import urllib.request
from pathlib import Path

URL = "http://localhost:3000/api/search"
PAUSE = 21  # free Voyage limit is 3 requests per minute

lines = Path("data/test_questions.txt").read_text(encoding="utf-8").splitlines()
tests = [l for l in lines if l.strip() and not l.startswith("#")]

for line in tests:
    label, question = (part.strip() for part in line.split("|", 1))
    request = urllib.request.Request(
        URL,
        data=json.dumps({"question": question}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request) as response:
            top = json.load(response)["results"][0]
        print(f"{label:>3} | {top['score']:.3f} | {top['citation']} | {question}")
    except urllib.error.HTTPError as error:
        print(f"{label:>3} | ERROR {error.code} | {question}")
    time.sleep(PAUSE)