// Long lists are split over passages (see scripts/chunk.py), so a passage can stop in the middle
// of one. These functions tell when the next passage of the document is needed to finish it.

/** The number of a list item and its style: "c. ..." is { style: "a.", number: 3 }. */
function itemOf(line: string) {
  const match = line.match(/^(\(?)(\d+|[A-Za-z])([.)])\s+\S/);
  if (!match) return null;
  const [, open, mark, close] = match;
  const isNumber = /\d/.test(mark);
  const kind = isNumber ? "1" : mark === mark.toLowerCase() ? "a" : "A";
  return {
    style: open + kind + close,
    number: isNumber ? Number(mark) : mark.toLowerCase().charCodeAt(0) - 96,
    isNumber,
  };
}

/** Whether `text` stops in the middle of a list or sentence that `next` goes on with. */
export function isCutOff(text: string, next: string): boolean {
  const end = text.trimEnd();
  const start = next.trimStart();
  const nextItem = itemOf(start);
  const goesOn = nextItem !== null || /^\p{Ll}/u.test(start);

  // "...:", "...;" and "...; dan" announce another item.
  if (/(?:[:;,]|\s(?:dan|atau|dan\/atau))$/.test(end)) return goesOn;
  if (!nextItem) return goesOn && !end.endsWith(".");

  // Items can also end with a full stop. Numbered ones are then mostly separate rules or
  // definitions, which are complete without the next.
  const lastItem = end.split("\n").map(itemOf).findLast((item) => item !== null);
  return (
    !nextItem.isNumber &&
    lastItem?.style === nextItem.style &&
    lastItem.number + 1 === nextItem.number
  );
}

/** The ID of the passage after this one: "x-043" gives "x-044". */
export function nextId(id: string): string {
  return id.replace(/\d+$/, (n) => String(Number(n) + 1).padStart(n.length, "0"));
}
