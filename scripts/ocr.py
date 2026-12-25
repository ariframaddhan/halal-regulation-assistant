"""Add scanned regulations (PDFs without text) to the site.

Step 1, OCR (changes nothing the site uses):
    .venv/Scripts/python scripts/ocr.py peraturan-pemerintah-40-2026
  Reads data/incoming/<stem>.pdf and writes data/incoming/<stem>.txt. Compare that draft with
  the PDF and correct it, especially the numbers listed as uncertain. The OCR runs on this
  computer; only the language models are downloaded, once.

Step 2, apply:
    .venv/Scripts/python scripts/ocr.py --apply peraturan-pemerintah-40-2026 --title "Judul ..."
  Copies the reviewed text to data/text/ and the PDF to public/dokumen/ (PUBLIC once deployed)
  and adds the document to data/sources.json. --title is the part after "tentang"; leave it out
  if the document is in the sheet report made by import_sheet.py.
"""

import argparse
import csv
import json
import os
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from difflib import SequenceMatcher
from pathlib import Path

import pymupdf
import requests

from import_sheet import INCOMING, PUBLIC, REPORT, SOURCES, TYPES, metadata

TEXT = Path("data/text")
MODELS = Path("data/tessdata")
MODEL_URL = "https://raw.githubusercontent.com/tesseract-ocr/tessdata_{}/4.1.0/ind.traineddata"
DPI = 300
WORKERS = max(1, min(4, (os.cpu_count() or 2) // 2))

SERIAL = re.compile(r"^SK N\S{0,2} ?\d+ ?[A-Z]{1,2}\b")  # "SK No 312451 A" page footer
CATCHWORD = re.compile(r"^[^.]{1,30}(?:\.[^.]{1,30})? ?(?:\. ?){3}$")  # "2. Undang-Undang . . ."
MARKER = re.compile(r"^(?:\(?\d+[a-z]?[.)]?|[A-Za-z][.)]|[IVX]+\.?|- ?\d+ ?-)$")


def get_model(name):
    path = MODELS / name / "ind.traineddata"
    if not path.exists():
        print(f"Downloading the Indonesian OCR model ({name})")
        r = requests.get(MODEL_URL.format(name), timeout=180)
        r.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        part.write_bytes(r.content)
        part.replace(path)


def ocr_page(job):
    """Return the text of one page, one printed line per line."""
    pdf, index, model = job
    with pymupdf.open(pdf) as doc:
        page = doc[index]
        textpage = page.get_textpage_ocr(
            language="ind", dpi=DPI, full=True, tessdata=str(MODELS / model)
        )
        words = page.get_text("words", textpage=textpage)

    # Justified text comes back in pieces, so rebuild the lines from the word positions.
    lines = []
    for word in sorted(words, key=lambda w: (w[1] + w[3]) / 2):
        middle, height = (word[1] + word[3]) / 2, word[3] - word[1]
        if lines and abs(middle - lines[-1]["middle"]) < 0.5 * min(height, lines[-1]["height"]):
            lines[-1]["words"].append(word)
        else:
            lines.append({"middle": middle, "height": height, "words": [word]})
    return "\n".join(
        " ".join(w[4] for w in sorted(line["words"], key=lambda w: w[0])) for line in lines
    )


def clean(text):
    lines = []
    for line in text.splitlines():
        line = re.sub(r"^[|_~]+ ", "", line.strip())
        line = re.sub(r"\((\d*)l([a-z]?)\)", r"(\g<1>1\2)", line)  # "(la)" is "(1a)"
        line = re.sub(r"^([a-z])- (?=\w)", r"\1. ", line)  # "j- Produk" is "j. Produk"
        # Specks, logos and stamps become short fragments without a real word.
        if SERIAL.match(line) or not (MARKER.match(line) or re.search(r"[^\W\d_]{3}", line)):
            continue
        if len(line) <= 5 and len(lines) < 4 and not re.search(r"[^\W\d_]{3}", line):
            continue  # printed page number, often misread
        lines.append(line)
    # The bottom of a page repeats the first word of the next page.
    if lines and CATCHWORD.match(lines[-1]):
        lines.pop()
    return "\n".join(lines)


def numbers(text):
    return re.findall(r"\w*\d\w*", text)


def uncertain(best, fast):
    """Numbers the two models read differently, with the words before them."""
    a, b = numbers(best), numbers(fast)
    spots = [m for m in re.finditer(r"\w*\d\w*", best)]
    for op, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        at = spots[min(i1, len(spots) - 1)].start() if spots else 0
        before = re.sub(r"\s+", " ", best[max(0, at - 50) : at])
        yield f"...{before}[{' '.join(a[i1:i2]) or '-'}] or [{' '.join(b[j1:j2]) or '-'}]"


def ocr(stem, pool):
    pdf, draft = INCOMING / f"{stem}.pdf", INCOMING / f"{stem}.txt"
    if not pdf.exists():
        return print(f"{stem}: no PDF in {INCOMING}")
    if draft.exists():
        return print(f"{stem}: {draft} exists, delete it to run the OCR again")
    with pymupdf.open(pdf) as doc:
        count = len(doc)
    jobs = [(str(pdf), i, model) for model in ("best", "fast") for i in range(count)]
    pages = [clean(text) for text in pool.map(ocr_page, jobs)]
    best, fast = pages[:count], pages[count:]

    draft.write_text(
        "".join(f"\n[[PAGE {n}]]\n{text}\n" for n, text in enumerate(best, 1)), encoding="utf-8"
    )
    print(f"{stem}: {count} pages, {sum(map(len, best))} characters -> {draft}")
    for n, (a, b) in enumerate(zip(best, fast), 1):
        if len(a) < 200:
            print(f"  page {n}: very little text, check it")
        for item in uncertain(a, b):
            print(f"  page {n}: uncertain number {item}")


def entry_for(stem, title):
    """The data/sources.json entry, or None if there is no title for it."""
    if title:
        kind, number, year = stem.rsplit("-", 2)
        full, short = next(t[1:] for t in TYPES.values() if t[0] == kind)
        return metadata({
            "title": f"{full} Nomor {number} Tahun {year} tentang {title}",
            "short": f"{short} {number}/{year}",
            "status": "",
            "update": "",
        })
    if REPORT.exists():
        with REPORT.open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                if row["stem"] == stem:
                    return metadata(row)
    return None


def apply(stem, title):
    pdf, draft = INCOMING / f"{stem}.pdf", INCOMING / f"{stem}.txt"
    if not (pdf.exists() and draft.exists()):
        return print(f"SKIPPED {stem}: run the OCR step first")
    sources = json.loads(SOURCES.read_text(encoding="utf-8"))
    if stem not in sources:
        entry = entry_for(stem, title)
        if not entry:
            return print(f"SKIPPED {stem}: not in the sheet report, give a --title")
        text = re.sub(r"\s+", "", draft.read_text(encoding="utf-8")[:6000]).upper()
        if not re.search(rf"NOMOR:?{entry['number']}(?:TAHUN|/[A-Z]+\.\d+/){entry['year']}", text):
            return print(f"SKIPPED {stem}: its number is not in the text, check the PDF and draft")
        sources[stem] = entry
        SOURCES.write_text(
            json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    shutil.copyfile(draft, TEXT / draft.name)
    if not (PUBLIC / pdf.name).exists():
        shutil.copyfile(pdf, PUBLIC / pdf.name)
    print(f"Added {sources[stem]['short']}: {sources[stem]['title']} ({sources[stem]['status']})")
    print("If it amends or revokes another document, set that document's status, status_note")
    print("and, for an amendment, \"amended_by\": \"<this stem>\" in data/sources.json.")
    print("Next: chunk.py, check_chunks.py, embed.py")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("stems", nargs="+", metavar="stem", help="PDF file name without .pdf")
    parser.add_argument("--apply", action="store_true", help="add the reviewed text to the site")
    parser.add_argument("--title", help='title after "tentang", for one document')
    args = parser.parse_args()
    if args.title and len(args.stems) > 1:
        parser.error("--title works with one document at a time")
    if args.apply:
        for stem in args.stems:
            apply(stem, args.title)
    else:
        for model in ("best", "fast"):
            get_model(model)
        with ProcessPoolExecutor(WORKERS) as pool:
            for stem in args.stems:
                ocr(stem, pool)
