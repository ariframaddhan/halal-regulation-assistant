"use client";

import { useState } from "react";

type Result = {
  id: string;
  source: string;
  citation: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
};

type Entry = {
  question: string;
  status: "loading" | "done" | "error";
  answer?: string | null;
  results?: Result[];
  message?: string;
};

const t = {
  placeholder: "Tulis pertanyaan tentang sertifikasi halal...",
  send: "Tanya",
  searching: "Mencari dan menyusun jawaban...",
  examples: "Contoh pertanyaan:",
  none: "Tidak ditemukan ketentuan yang relevan di dokumen yang tersedia. Coba ubah kata kunci pertanyaan Anda.",
  noAnswer:
    "Dokumen yang tersedia tidak menjawab pertanyaan ini secara langsung. Kutipan terkait ditampilkan di bawah.",
  answerLabel: "Jawaban",
  aiNote: "Jawaban dibuat otomatis oleh AI dari kutipan di bawah. Periksa sumbernya.",
  sources: "Sumber",
  related: "Kutipan terkait",
  openDocument: "Buka dokumen",
  newTab: "tab baru",
};

const exampleQuestions = [
  "Apa kewajiban pelatihan bagi Penyelia Halal?",
  "Bagaimana monitoring dan evaluasi pedoman SJPH dilakukan?",
];

function preview(text: string) {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > 220 ? `${flat.slice(0, 220)}...` : flat;
}

function documentUrl(r: Result) {
  // PDF viewers jump to the page given in the #page fragment.
  const page = r.pageStart ? `#page=${r.pageStart}` : "";
  return `/dokumen/${encodeURIComponent(r.source)}.pdf${page}`;
}

export default function Chat() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [question, setQuestion] = useState("");
  const busy = entries.some((e) => e.status === "loading");

  function update(index: number, patch: Partial<Entry>) {
    setEntries((prev) => prev.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 3 || busy) return;

    const index = entries.length;
    setQuestion("");
    setEntries((prev) => [...prev, { question: q, status: "loading" }]);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = await response.json();
      if (!response.ok) {
        update(index, { status: "error", message: data.error ?? "Terjadi kesalahan." });
        return;
      }
      update(index, {
        status: "done",
        answer: data.answer,
        results: data.results,
      });
    } catch {
      update(index, { status: "error", message: "Tidak dapat terhubung ke server." });
    }
  }

  return (
    <div className="mt-8">
      <div className="space-y-10" aria-live="polite">
        {entries.map((entry, i) => {
          const results = entry.results ?? [];
          return (
            <section key={i}>
              <p className="rounded-lg bg-blue-600 px-4 py-3 text-white">{entry.question}</p>

              {entry.status === "loading" && (
                <p className="mt-3 text-sm text-zinc-500">{t.searching}</p>
              )}
              {entry.status === "error" && (
                <p className="mt-3 text-sm text-red-600 dark:text-red-400">{entry.message}</p>
              )}

              {entry.status === "done" && results.length === 0 && (
                <div className="mt-3 text-sm text-zinc-700 dark:text-zinc-300">
                  <p>{t.none}</p>
                </div>
              )}

              {entry.status === "done" && results.length > 0 && (
                <>
                  <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950/40">
                    <p className="text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                      {t.answerLabel}
                    </p>
                    <p className="mt-2 whitespace-pre-line">{entry.answer || t.noAnswer}</p>
                    {entry.answer && (
                      <p className="mt-3 text-xs text-zinc-500">{t.aiNote}</p>
                    )}
                  </div>

                  <h3 className="mt-5 text-sm font-semibold">
                    {entry.answer ? t.sources : t.related}
                  </h3>
                  <ul className="mt-2 space-y-3">
                    {results.map((r, n) => (
                      <li
                        key={r.id}
                        className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
                      >
                        <p className="font-semibold">
                          [{n + 1}] {r.citation}
                        </p>
                        {r.heading && (
                          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                            {r.heading}
                          </p>
                        )}
                        <details className="mt-2 text-sm">
                          <summary className="cursor-pointer text-zinc-700 dark:text-zinc-300">
                            {preview(r.content)}
                          </summary>
                          <p className="mt-3 whitespace-pre-line">{r.content}</p>
                        </details>
                        <a
                          href={documentUrl(r)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${t.openDocument}: ${r.citation} (${t.newTab})`}
                          className="mt-3 inline-block text-sm font-medium text-blue-700 hover:underline dark:text-blue-300"
                        >
                          {t.openDocument}
                          {r.pageStart ? ` (hlm. ${r.pageStart})` : ""}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          );
        })}
      </div>

      {entries.length === 0 && (
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          <p>{t.examples}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {exampleQuestions.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  onClick={() => ask(q)}
                  className="rounded-full border border-zinc-300 px-3 py-1 text-left hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="mt-8 flex gap-2"
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t.placeholder}
          maxLength={500}
          aria-label={t.placeholder}
          className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-transparent px-4 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-zinc-700"
        />
        <button
          type="submit"
          disabled={busy || question.trim().length < 3}
          className="rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {busy ? t.searching : t.send}
        </button>
      </form>
    </div>
  );
}