"use client";

import { useState } from "react";

type Result = {
  id: string;
  citation: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number;
};

type Entry = {
  question: string;
  status: "loading" | "done" | "error";
  results?: Result[];
  minScore?: number;
  message?: string;
};

const t = {
  placeholder: "Tulis pertanyaan tentang sertifikasi halal...",
  send: "Cari",
  searching: "Mencari...",
  examples: "Contoh pertanyaan:",
  none: "Tidak ditemukan ketentuan yang relevan di dokumen yang tersedia. Coba ubah kata kunci pertanyaan Anda.",
  relevance: "Relevansi",
};

const exampleQuestions = [
  "Apa kewajiban pelatihan bagi Penyelia Halal?",
  "Bagaimana monitoring dan evaluasi pedoman SJPH dilakukan?",
];

function preview(text: string) {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > 220 ? `${flat.slice(0, 220)}...` : flat;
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
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = await response.json();
      if (!response.ok) {
        update(index, { status: "error", message: data.error ?? "Terjadi kesalahan." });
        return;
      }
      update(index, { status: "done", results: data.results, minScore: data.minScore });
    } catch {
      update(index, { status: "error", message: "Tidak dapat terhubung ke server." });
    }
  }

  return (
    <div className="mt-8">
      <div className="space-y-8" aria-live="polite">
        {entries.map((entry, i) => {
          const relevant = (entry.results ?? []).filter(
            (r) => r.score >= (entry.minScore ?? 0),
          );
          const best = entry.results?.[0]?.score;

          return (
            <section key={i}>
              <p className="rounded-lg bg-blue-600 px-4 py-3 text-white">{entry.question}</p>

              {entry.status === "loading" && (
                <p className="mt-3 text-sm text-zinc-500">{t.searching}</p>
              )}
              {entry.status === "error" && (
                <p className="mt-3 text-sm text-red-600 dark:text-red-400">{entry.message}</p>
              )}
              {entry.status === "done" && relevant.length === 0 && (
                <div className="mt-3 text-sm text-zinc-700 dark:text-zinc-300">
                  <p>{t.none}</p>
                  {best !== undefined && (
                    <p className="mt-1 text-xs text-zinc-500">
                      (skor tertinggi: {best.toFixed(3)})
                    </p>
                  )}
                </div>
              )}
              {entry.status === "done" && relevant.length > 0 && (
                <ul className="mt-3 space-y-3">
                  {relevant.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <p className="font-semibold">{r.citation}</p>
                        <p className="shrink-0 text-xs text-zinc-500">
                          {t.relevance} {r.score.toFixed(2)}
                        </p>
                      </div>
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
                    </li>
                  ))}
                </ul>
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