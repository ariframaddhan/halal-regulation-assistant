import json
import re
from pathlib import Path

TEXT = Path("data/text")
sources = json.loads(Path("data/sources.json").read_text(encoding="utf-8"))

TARGET = 1200  # start looking for a good break point after this many characters
MAX = 2000  # always break at this size
MIN_BEFORE_HEADING = 300  # don't start a new chunk at a heading if the current one is tiny

PAGE_MARK = re.compile(r"^\[\[PAGE (\d+)\]\]$")
PAGE_NUMBER = re.compile(r"^-\s*\d+\s*-$")
BAB_ONLY = re.compile(r"^BAB\s+[IVXLC\d]+$")
HEADING = re.compile(
    r"^(?:BAB\s+[IVXLC\d]+.*|LAMPIRAN\b.*|KESATU\b.*|KEDUA\b.*|KETIGA\b.*|KEEMPAT\b.*"
    r"|KELIMA\b.*|KEENAM\b.*|KETUJUH\b.*|KEDELAPAN\b.*|KESEMBILAN\b.*|KESEPULUH\b.*)$"
)
ALL_CAPS = re.compile(r"^[A-Z][A-Z\s,&/()\-]{7,}$")
ITEM_START = re.compile(r"^(?:\d+(?:\.\d+)*\.|[A-Za-z]\.|\(\d+\))\s+\S")
LONE_MARKER = re.compile(r"^(?:\d+(?:\.\d+)*\.|[A-Za-z]\.|\(\d+\))$")
SHORT_WORD = re.compile(r"^[A-Za-z][A-Za-z ]*$")


def is_caps_heading(line):
    # Title-block lines such as "REPUBLIK INDONESIA," end with a comma; real headings don't.
    return bool(ALL_CAPS.match(line)) and not line.endswith(",")


def load_lines(path):
    """Return a list of (page, line) tuples; page is None if there are no page markers."""
    page = None
    out = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if not line:
            continue
        m = PAGE_MARK.match(line)
        if m:
            page = int(m.group(1))
            continue
        if PAGE_NUMBER.match(line):
            continue
        out.append((page, line))
    return out


def drop_repeated(lines):
    """Remove running headers/footers and stray words that repeat across many pages."""
    pages = {p for p, _ in lines if p is not None}
    if len(pages) < 4:
        return lines
    seen = {}
    for p, line in lines:
        seen.setdefault(line, set()).add(p)
    long_limit = max(3, int(0.4 * len(pages)))
    short_limit = max(3, int(0.25 * len(pages)))
    noisy = set()
    for line, ps in seen.items():
        if 8 <= len(line) < 100 and len(ps) >= long_limit:
            noisy.add(line)
        elif len(line) < 13 and SHORT_WORD.match(line) and len(ps) >= short_limit:
            noisy.add(line)
    if noisy:
        print(f"  removed repeated lines: {sorted(noisy)}")
    return [(p, l) for p, l in lines if l not in noisy]


def chunk_lines(lines):
    chunks = []
    buf, size = [], 0
    start_page = None
    prev_page = None
    heading = ""
    chunk_heading = ""
    pending_bab = False

    def flush():
        nonlocal buf, size, start_page
        text = "\n".join(buf).strip()
        if text:
            chunks.append(
                {
                    "text": text,
                    "heading": chunk_heading,
                    "page_start": start_page,
                    "page_end": prev_page,
                }
            )
        buf, size, start_page = [], 0, None

    for page, line in lines:
        if pending_bab and is_caps_heading(line):
            # "BAB I" is usually followed by its title on the next line
            heading = f"{heading} {line}"
            pending_bab = False
            if len(buf) <= 1:
                chunk_heading = heading
        elif HEADING.match(line) or is_caps_heading(line):
            if size >= MIN_BEFORE_HEADING:
                flush()
            heading = line[:100]
            pending_bab = bool(BAB_ONLY.match(line))
        elif size >= TARGET and ITEM_START.match(line):
            flush()

        if size + len(line) > MAX:
            flush()

        if not buf:
            start_page = page
            chunk_heading = heading
        buf.append(line)
        size += len(line) + 1
        prev_page = page

    flush()
    return chunks


def merge_small(pieces, minimum=150):
    merged = []
    carry = None
    for c in pieces:
        if carry:
            c = {
                **c,
                "text": carry["text"] + "\n" + c["text"],
                "heading": carry["heading"] or c["heading"],
                "page_start": carry["page_start"] or c["page_start"],
            }
            carry = None
        if len(c["text"]) < minimum:
            carry = c
        else:
            merged.append(c)
    if carry:
        if merged:
            merged[-1] = {
                **merged[-1],
                "text": merged[-1]["text"] + "\n" + carry["text"],
                "page_end": carry["page_end"],
            }
        else:
            merged.append(carry)
    return merged


def unwrap(text):
    """Join hard-wrapped lines back into paragraphs."""
    paragraphs = []
    for line in text.split("\n"):
        if paragraphs and LONE_MARKER.match(paragraphs[-1]):
            paragraphs[-1] += " " + line  # "6." followed by its text on the next line
            continue
        starts_new = (
            not paragraphs
            or ITEM_START.match(line)
            or HEADING.match(line)
            or is_caps_heading(line)
            or paragraphs[-1].endswith((".", ";", ":"))
        )
        if starts_new:
            paragraphs.append(line)
        else:
            paragraphs[-1] += " " + line
    return "\n".join(paragraphs)


def kind_of(text):
    # Lists of other regulations ("Mengingat ...") don't state rules themselves.
    if text.count("Lembaran Negara") + text.count("Berita Negara") >= 2:
        return "legal_basis"
    return "content"


all_chunks = []

for stem, meta in sources.items():
    path = TEXT / f"{stem}.txt"
    if not path.exists():
        print(f"MISSING: {path}")
        continue

    print(meta["short"])
    pieces = merge_small(chunk_lines(drop_repeated(load_lines(path))))

    for n, c in enumerate(pieces, start=1):
        text = unwrap(c["text"])
        page = c["page_start"]
        citation = meta["short"] + (f", hlm. {page}" if page else "")
        all_chunks.append(
            {
                "id": f"{stem}-{n:03d}",
                "source": stem,
                "source_title": meta["title"],
                "citation": citation,
                "heading": c["heading"],
                "kind": kind_of(text),
                "page_start": c["page_start"],
                "page_end": c["page_end"],
                "text": text,
            }
        )

    sizes = [len(c["text"]) for c in pieces]
    if sizes:
        print(
            f"  {len(sizes)} chunks, average {sum(sizes) // len(sizes)} chars, "
            f"smallest {min(sizes)}, largest {max(sizes)}"
        )
    else:
        print("  WARNING: 0 chunks, check the text file")

Path("data/chunks.json").write_text(
    json.dumps(all_chunks, ensure_ascii=False, indent=2), encoding="utf-8"
)
legal = sum(1 for c in all_chunks if c["kind"] == "legal_basis")
print(f"\nSaved {len(all_chunks)} chunks to data/chunks.json ({legal} labeled legal_basis)")