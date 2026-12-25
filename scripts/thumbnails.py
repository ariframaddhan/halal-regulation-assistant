"""Make the preview images shown when hovering a citation.

    .venv/Scripts/python scripts/thumbnails.py
  Saves the top of the first page of each public/dokumen/*.pdf to public/pratinjau/<stem>.jpg.
  Existing images are kept; delete one to make it again.
"""

from pathlib import Path

import pymupdf

PDFS = Path("public/dokumen")
OUT = Path("public/pratinjau")
WIDTH = 640
HEIGHT = 336  # 1.91:1, the usual Open Graph shape

OUT.mkdir(parents=True, exist_ok=True)
made = 0
for pdf in sorted(PDFS.glob("*.pdf")):
    out = OUT / f"{pdf.stem}.jpg"
    if out.exists():
        continue
    with pymupdf.open(pdf) as doc:
        page = doc[0]
        zoom = WIDTH / page.rect.width
        # The letterhead takes up the very top, so start a little lower to show the title.
        top = page.rect.y0 + page.rect.height * 0.08
        clip = pymupdf.Rect(page.rect.x0, top, page.rect.x1, top + HEIGHT / zoom)
        page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip).save(out, jpg_quality=75)
    made += 1
print(f"Made {made} preview images in {OUT}")
