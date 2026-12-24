from pathlib import Path

import pymupdf

RAW = Path("public/dokumen")  # also served by the site at /dokumen/
OUT = Path("data/text")
OUT.mkdir(parents=True, exist_ok=True)

pdfs = sorted(RAW.glob("*.pdf"))
if not pdfs:
    print(f"No PDF files found in {RAW.resolve()}")

for pdf in pdfs:
    doc = pymupdf.open(pdf)
    parts = []
    for number, page in enumerate(doc, start=1):
        parts.append(f"\n[[PAGE {number}]]\n{page.get_text()}")
    text = "".join(parts)
    (OUT / f"{pdf.stem}.txt").write_text(text, encoding="utf-8")

    chars = len(text.strip())
    warn = ""
    if chars < 200 * len(doc):
        warn = "  <-- very little text, probably a scanned PDF (needs OCR)"
    print(f"{pdf.name}: {len(doc)} pages, {chars} characters{warn}")