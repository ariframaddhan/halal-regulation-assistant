"""Add regulations from the BPJPH Google Sheet to data/sources.json.

Step 1, preview (changes nothing the site uses):
    .venv/Scripts/python scripts/import_sheet.py
  Downloads the linked PDFs to data/incoming/ and writes data/incoming/report.csv.
  Edit the "add" column (yes/no) there if needed; running the preview again rewrites it.

Step 2, apply:
    .venv/Scripts/python scripts/import_sheet.py --apply
  Copies every "yes" PDF to public/dokumen/ (PUBLIC once deployed) and adds it to
  data/sources.json. Existing entries and PDFs are never changed.
"""

import csv
import io
import json
import re
import shutil
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pymupdf
import requests

SHEET = "https://docs.google.com/spreadsheets/d/1we357zKJ7fSS6scZjZeDpQeyFxo9ay6w/export"
GID = "1089206257"
SOURCES = Path("data/sources.json")
PUBLIC = Path("public/dokumen")
INCOMING = Path("data/incoming")
REPORT = INCOMING / "report.csv"
FIELDS = ["add", "problem", "stem", "short", "title", "status", "update", "pages", "chars", "link"]

# Sheet "Jenis" -> (file name prefix, full name, short name)
TYPES = {
    "UU": ("undang-undang", "Undang-Undang", "UU"),
    "Perppu": ("perppu", "Peraturan Pemerintah Pengganti Undang-Undang", "Perppu"),
    "PP": ("peraturan-pemerintah", "Peraturan Pemerintah", "PP"),
    "Perpres": ("peraturan-presiden", "Peraturan Presiden", "Perpres"),
    "PMA": ("peraturan-menteri-agama", "Peraturan Menteri Agama", "PMA"),
    "PMK": ("peraturan-menteri-keuangan", "Peraturan Menteri Keuangan", "PMK"),
    "PermenPANRB": ("peraturan-menteri-panrb", "Peraturan Menteri PANRB", "PermenPANRB"),
    "KMA": ("keputusan-menteri-agama", "Keputusan Menteri Agama", "KMA"),
    "KMK": ("keputusan-menteri-keuangan", "Keputusan Menteri Keuangan", "KMK"),
    "Perban": ("peraturan-bpjph", "Peraturan BPJPH", "Peraturan BPJPH"),
    "Kepkaban": ("keputusan-kepala-bpjph", "Keputusan Kepala BPJPH", "Keputusan BPJPH"),
}
NOT_IN_FORCE = {"Dicabut", "Tidak Berlaku"}
DOWNLOADS = 6  # parallel downloads; keep it modest so Google Drive does not block us


def fetch(url, **params):
    r = requests.get(url, params=params, timeout=180)
    r.raise_for_status()
    return r.content


def sheet_links(xlsx):
    """Cell -> URL. The CSV export only has the visible text, which is often just a file name."""
    book = zipfile.ZipFile(io.BytesIO(xlsx))
    rels = ET.fromstring(book.read("xl/worksheets/_rels/sheet1.xml.rels"))
    targets = {r.get("Id"): r.get("Target") for r in rels}
    links = {}
    for el in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).iter():
        if el.tag.endswith("}hyperlink"):
            rid = next((v for k, v in el.attrib.items() if k.endswith("}id")), None)
            links[el.get("ref")] = targets.get(rid, "")
    return links


def read_sheet():
    links = sheet_links(fetch(SHEET, format="xlsx"))
    table = csv.reader(io.StringIO(fetch(SHEET, format="csv", gid=GID).decode("utf-8")))
    for number, row in enumerate(table, start=1):
        if not row[0].strip().isdigit():
            continue
        jenis, year, nomor, judul, status, update, link = (
            re.sub(r"\s+", " ", c).strip() for c in row[1:8]
        )
        prefix, full, short = TYPES[jenis]
        slug = re.sub(r"[^a-z0-9]+", "-", nomor.lower()).strip("-")
        yield {
            "stem": f"{prefix}-{slug}-{year}",
            "short": f"{short} {nomor}/{year}",
            "title": f"{full} Nomor {nomor} Tahun {year} tentang {judul}",
            "status": status,
            "update": update,
            "link": links.get(f"H{number}") or (link if link.startswith("http") else ""),
            "nomor": nomor,
            "year": year,
        }


def drive_id(link):
    """File ID from a ".../d/<id>/view" or "...?id=<id>" link."""
    m = re.search(r"(?:/d/|[?&]id=)([\w-]+)", link)
    return m[1] if m else ""


def download(row):
    """Save the PDF to data/incoming/ unless it is already there; return a problem or ''."""
    file_id = drive_id(row["link"])
    if not file_id:
        return "no link in sheet"
    path = INCOMING / f"{row['stem']}.pdf"
    if path.exists():
        return ""
    try:
        data = fetch(
            "https://drive.usercontent.google.com/download",
            id=file_id, export="download", confirm="t",
        )
    except requests.HTTPError as e:
        return f"download failed (HTTP {e.response.status_code})"
    except requests.RequestException as e:
        return f"download failed ({type(e).__name__})"
    if b"%PDF" not in data[:1024]:
        return "not a downloadable PDF (private, deleted or another format)"
    part = path.with_suffix(".part")
    part.write_bytes(data)
    part.replace(path)  # an interrupted run never leaves half a PDF behind
    return ""


def check_pdf(row):
    """Fill in pages/chars and return a problem or ''."""
    path = INCOMING / f"{row['stem']}.pdf"
    with pymupdf.open(path) as doc:
        texts = [page.get_text() for page in doc]
    row["pages"], row["chars"] = len(texts), sum(len(t.strip()) for t in texts)
    if row["chars"] < 200 * len(texts):
        return "scanned, needs OCR"
    # Catch links that point to a different regulation. Ministry of Finance numbers look
    # like "57/PMK.05/2021" instead of "57 TAHUN 2021".
    head = re.sub(r"\s+", "", "".join(texts[:3])).upper()
    number = re.escape(re.sub(r"\s+", "", row["nomor"]).upper())
    if not re.search(rf"NOMOR:?{number}(?:TAHUN|/[A-Z]+\.\d+/){row['year']}", head):
        return "number not found in PDF, check the link"
    return ""


def preview():
    INCOMING.mkdir(parents=True, exist_ok=True)
    known = json.loads(SOURCES.read_text(encoding="utf-8"))
    report, seen = list(read_sheet()), set()
    for row in report:
        if row["stem"] in known:
            row["problem"] = "already in sources.json"
        elif row["stem"] in seen:
            row["problem"] = "duplicate row"
        elif row["status"] in NOT_IN_FORCE:
            row["problem"] = "not in force"
        else:
            row["problem"] = ""
        seen.add(row["stem"])

    wanted = [row for row in report if not row["problem"]]
    with ThreadPoolExecutor(DOWNLOADS) as pool:
        # PyMuPDF is not thread-safe, so only the downloads run in parallel.
        for row, problem in zip(wanted, pool.map(download, wanted)):
            row["problem"] = problem or check_pdf(row)
            print(f"{row['short']}: {row['problem'] or 'ok'}", flush=True)
    # Two rows can pass with the same file (a Perppu and the UU that enacted it): keep the last.
    passed = {drive_id(row["link"]): row for row in report if not row["problem"]}
    for row in report:
        if not row["problem"] and passed[drive_id(row["link"])] is not row:
            row["problem"] = "same file as a later row"
        row["add"] = "no" if row["problem"] else "yes"

    # utf-8-sig so Excel shows the text correctly
    with REPORT.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, FIELDS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(report)
    print()
    for problem, n in Counter(r["problem"] or "ready to add" for r in report).most_common():
        print(f"{n:4} {problem}")
    print(f"\nReview {REPORT}, then run again with --apply")


def metadata(row):
    """The data/sources.json entry for a report row."""
    number, year = re.search(r" Nomor (.+?) Tahun (\d{4}) tentang ", row["title"]).groups()
    # The sheet leaves the status empty, or says "Mencabut", for regulations in force.
    status = row["status"] if row["status"] in {"Diubah"} | NOT_IN_FORCE else "Berlaku"
    entry = {
        "title": row["title"],
        "short": row["short"],
        "number": number,
        "year": int(year),
        "status": status,
    }
    if status in {"Diubah", "Dicabut"} and row["update"]:
        entry["status_note"] = f"{status} dengan {row['update']}"
    return entry


def apply():
    sources = json.loads(SOURCES.read_text(encoding="utf-8"))
    added = 0
    with REPORT.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        stem = row["stem"]
        if row["add"].strip().lower() != "yes" or stem in sources:
            continue
        pdf = INCOMING / f"{stem}.pdf"
        if not pdf.exists():
            print(f"SKIPPED {row['short']}: no PDF in {INCOMING}")
            continue
        if not (PUBLIC / pdf.name).exists():
            shutil.copyfile(pdf, PUBLIC / pdf.name)
        sources[stem] = metadata(row)
        added += 1
    SOURCES.write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Added {added} documents. Next: extract.py, chunk.py, check_chunks.py, embed.py")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    apply() if "--apply" in sys.argv[1:] else preview()
