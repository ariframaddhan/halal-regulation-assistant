"use client";

import Image from "next/image";
import { useState } from "react";
import { useLanguage, type Language } from "@/lib/preferences";

export type CitedPassage = {
  source: string;
  title: string;
  statusNote: string | null;
  citation: string;
  pageStart: number | null;
  content: string;
};

const texts = {
  id: { source: "Sumber", newTab: "tab baru" },
  en: { source: "Source", newTab: "new tab" },
};

const CARD_WIDTH = 320;
const EDGE = 16; // space kept between the card and the side of the window

export function preview(text: string, length = 220) {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > length ? `${flat.slice(0, length)}...` : flat;
}

/** The page abbreviation is Indonesian in the database: "PP 42/2024, hlm. 33". */
export function citationText(citation: string, language: Language) {
  return language === "en" ? citation.replace(/\bhlm\./g, "p.") : citation;
}

export function documentUrl(passage: CitedPassage) {
  // PDF viewers jump to the page given in the #page fragment.
  const page = passage.pageStart ? `#page=${passage.pageStart}` : "";
  return `/dokumen/${encodeURIComponent(passage.source)}.pdf${page}`;
}

/** A superscript number that opens the cited page and previews the document on hover or focus. */
export default function Citation({ number, passage }: { number: number; passage: CitedPassage }) {
  const language = useLanguage();
  const t = texts[language];
  // Horizontal shift that keeps the card inside the window; null while the card is closed.
  const [shift, setShift] = useState<number | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  function open(link: HTMLElement) {
    const { left } = link.getBoundingClientRect();
    const windowWidth = document.documentElement.clientWidth;
    const width = Math.min(CARD_WIDTH, windowWidth - 2 * EDGE);
    setShift(Math.min(0, windowWidth - EDGE - width - left));
  }

  return (
    <sup>
      <a
        href={documentUrl(passage)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${t.source} ${number}: ${citationText(passage.citation, language)} (${t.newTab})`}
        className="relative px-0.5 font-semibold text-brand-600 hover:underline dark:text-brand-300"
        onMouseEnter={(e) => open(e.currentTarget)}
        onMouseLeave={() => setShift(null)}
        onFocus={(e) => open(e.currentTarget)}
        onBlur={() => setShift(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setShift(null);
        }}
      >
        {number}
        {shift !== null && (
          // The padding bridges the gap, so the pointer can move from the number to the card.
          <span
            style={{ left: shift, width: CARD_WIDTH }}
            className="absolute top-full z-10 block max-w-[calc(100vw-2rem)] pt-2"
          >
            <span className="block overflow-hidden rounded-xl border border-zinc-200 bg-white text-left text-xs font-normal leading-normal whitespace-normal text-zinc-600 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
              {!imageFailed && (
                <Image
                  src={`/pratinjau/${passage.source}.jpg`}
                  alt=""
                  width={640}
                  height={336}
                  sizes={`${CARD_WIDTH}px`}
                  onError={() => setImageFailed(true)}
                  className="w-full border-b border-zinc-200 dark:border-zinc-700"
                />
              )}
              <span className="block p-3">
                <span className="block">
                  {citationText(passage.citation, language)}
                </span>
                <span className="mt-1 line-clamp-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {passage.title}
                </span>
                {passage.statusNote && (
                  <span className="mt-1 block font-medium text-amber-700 dark:text-amber-400">
                    {language === "en"
                      ? passage.statusNote.replace(/^Diubah dengan/, "Amended by")
                      : passage.statusNote}
                  </span>
                )}
                <span className="mt-1 line-clamp-3">{preview(passage.content, 160)}</span>
              </span>
            </span>
          </span>
        )}
      </a>
    </sup>
  );
}
