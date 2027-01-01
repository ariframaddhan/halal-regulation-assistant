"use client";

import { Fragment, type ReactNode } from "react";
import Citation, { citationText, documentUrl, preview } from "@/components/Citation";
import Feedback from "@/components/Feedback";
import type { Entry, Result } from "@/lib/history";
import { useLanguage } from "@/lib/preferences";
import { useAnswerLanguage, useTranslation } from "@/lib/translations";

const texts = {
  id: {
    noAnswer:
      "Dokumen yang tersedia tidak menjawab pertanyaan ini secara langsung. Kutipan terkait ditampilkan di bawah.",
    answerLabel: "Jawaban",
    aiNote: "Jawaban dibuat otomatis oleh AI dari kutipan di bawah. Periksa sumbernya.",
    sources: "Sumber",
    related: "Kutipan terkait",
    openDocument: "Buka dokumen",
    newTab: "tab baru",
    page: "hlm.",
    translating: "Menerjemahkan...",
    translated: "Diterjemahkan oleh AI. Hanya teks asli berbahasa Indonesia yang resmi.",
    translationFailed: "Sebagian teks tidak dapat diterjemahkan dan ditampilkan dalam bahasa aslinya.",
    original: "Teks asli",
  },
  en: {
    noAnswer:
      "The available documents do not answer this question directly. Related passages are shown below.",
    answerLabel: "Answer",
    aiNote: "This answer was written by AI from the passages below. Check the sources.",
    sources: "Sources",
    related: "Related passages",
    openDocument: "Open document (in Indonesian)",
    newTab: "new tab",
    page: "p.",
    translating: "Translating...",
    translated: "Translated by AI. Only the original Indonesian text is official.",
    translationFailed: "Some text could not be translated and is shown in its original language.",
    original: "Original Indonesian text",
  },
};

// The model marks key facts as **text**; show those in bold instead of printing the asterisks.
function formatAnswer(text: string, results: Result[]) {
  // split() with a capture group puts the marked parts at the odd positions.
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => {
    const content = withCitations(part, results);
    return i % 2 === 1 ? <strong key={i}>{content}</strong> : <Fragment key={i}>{content}</Fragment>;
  });
}

// "[1][2]" and "[1, 2]" refer to positions in the results; show them as superscript links.
function withCitations(text: string, results: Result[]) {
  return text.split(/ ?((?:\[\d+(?:, ?\d+)*\])+)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    const numbers = part.match(/\d+/g)!.map(Number);
    // Leave a number without a matching source as the model wrote it.
    if (numbers.some((n) => !results[n - 1])) return ` ${part}`;
    return numbers.map((n, k): ReactNode => (
      <span key={`${i}-${k}`}>
        {k > 0 && <sup>,</sup>}
        <Citation number={n} passage={results[n - 1]} />
      </span>
    ));
  });
}

// An answer that is still being written can stop inside a mark: hide half a citation, and show
// half a bold text in bold.
function closeMarks(text: string) {
  const visible = text.replace(/ ?\[[\d, ]*$/, "").replace(/\*+$/, "");
  return visible.split("**").length % 2 === 0 ? `${visible}**` : visible;
}

/** An answer, also while it is being written, and then the passages it came from, in the language of the question. */
export default function Answer({ entry }: { entry: Entry }) {
  const language = useLanguage();
  const t = texts[language];
  const answerLanguage = useAnswerLanguage(entry);
  const translation = useTranslation(entry, answerLanguage);
  const writing = entry.status === "loading";
  const originals = entry.results ?? [];
  const results = originals.map((r) => ({ ...r, ...translation.passages[r.id] }));
  const note = translation.translating
    ? t.translating
    : translation.failed
      ? t.translationFailed
      : answerLanguage === "en"
        ? t.translated
        : "";

  return (
    <>
      {/* aria-busy: screen readers wait for the whole answer instead of reading every piece. */}
      <div aria-busy={writing} className="mt-3 rounded-xl border border-brand-200 bg-brand-50 p-4 dark:border-brand-900 dark:bg-brand-950/40">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-300">
          {t.answerLabel}
        </p>
        <p className="mt-2 whitespace-pre-line" lang={answerLanguage}>
          {formatAnswer(
            writing
              ? closeMarks(entry.answer ?? "")
              : translation.answer || entry.answer || t.noAnswer,
            results,
          )}
          {writing && (
            <span
              aria-hidden="true"
              className="ml-1 inline-block h-4 w-2 rounded-sm bg-brand-600 align-text-bottom motion-safe:animate-pulse dark:bg-brand-300"
            />
          )}
        </p>
        {entry.answer && !writing && <p className="mt-3 text-xs text-zinc-500">{t.aiNote}</p>}
        {!writing && <Feedback entry={entry} />}
      </div>

      {!writing && (
        <>
          <h3 className="mt-5 text-sm font-semibold">{entry.answer ? t.sources : t.related}</h3>
          {note && <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{note}</p>}
          <ul className="mt-2 space-y-3">
            {results.map((r, n) => {
              const citation = citationText(r.citation, language);
              const translated = r.id in translation.passages;
              return (
                <li key={r.id} className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
                  <p className="font-semibold">
                    <sup className="mr-1">{n + 1}</sup>
                    {citation}
                  </p>
                  {r.heading && (
                    <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{r.heading}</p>
                  )}
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-zinc-700 dark:text-zinc-300">
                      {preview(r.content)}
                    </summary>
                    <p className="mt-3 whitespace-pre-line">{r.content}</p>
                    {translated && (
                      <details className="mt-3 border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
                        <summary className="cursor-pointer font-medium">{t.original}</summary>
                        <p lang="id" className="mt-2 whitespace-pre-line">
                          {originals[n].content}
                        </p>
                      </details>
                    )}
                  </details>
                  <a
                    href={documentUrl(r)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${t.openDocument}: ${citation} (${t.newTab})`}
                    className="mt-3 inline-block text-sm font-medium text-brand-600 hover:underline dark:text-brand-300"
                  >
                    {t.openDocument}
                    {r.pageStart ? ` (${t.page} ${r.pageStart})` : ""}
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
