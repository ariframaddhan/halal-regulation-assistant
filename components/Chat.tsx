"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import AccountNav from "@/components/AccountNav";
import Citation, { documentUrl, preview } from "@/components/Citation";
import Sidebar from "@/components/Sidebar";
import { authClient } from "@/lib/auth/client";
import {
  addEntry,
  setAccount,
  updateEntry,
  useHistory,
  type Entry,
  type Result,
} from "@/lib/history";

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
  login: "Masuk",
  register: "Daftar",
};

const exampleQuestions = [
  "Apa Sanksi bagi pelaku usaha yang tidak memiliki sertifikat halal?",
  "Apa saja persyaratan untuk mendapatkan sertifikat halal?",
];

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

/** The whole page: recent questions on the left, the open chat on the right. */
export default function Chat({ children }: { children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user ?? null;
  const userId = user?.id ?? null;
  const { entries: history, tier } = useHistory();
  const [chatId, setChatId] = useState<string | null>(null); // null: a new, empty chat
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jump, setJump] = useState<{ id: string } | null>(null); // a new object on every click
  const [question, setQuestion] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);

  const entries = history.filter((e) => e.chatId === chatId);
  const busy = history.some((e) => e.status === "loading");

  useEffect(() => {
    if (!isPending) setAccount(userId);
  }, [isPending, userId]);

  useEffect(() => {
    if (jump) document.getElementById(`q-${jump.id}`)?.scrollIntoView({ block: "start" });
  }, [jump]);

  function select(entry: Entry) {
    setChatId(entry.chatId);
    setSelectedId(entry.id);
    setJump({ id: entry.id });
  }

  function startNew() {
    setChatId(null);
    setSelectedId(null);
    setQuestion("");
    input.current?.focus();
  }

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 3 || busy) return;

    const entry = addEntry(q, chatId);
    setChatId(entry.chatId);
    setSelectedId(entry.id);
    setQuestion("");

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, id: entry.id, chatId: entry.chatId }),
      });
      const data = await response.json();
      if (!response.ok) {
        updateEntry(entry.id, {
          status: "error",
          message: data.error ?? "Terjadi kesalahan.",
          needsAccount: data.needsAccount,
        });
        return;
      }
      updateEntry(entry.id, {
        status: "done",
        answer: data.answer,
        results: data.results,
      });
    } catch {
      updateEntry(entry.id, { status: "error", message: "Tidak dapat terhubung ke server." });
    }
  }

  return (
    <div className="flex w-full flex-1">
      <Sidebar
        entries={history}
        loggedIn={userId !== null}
        selectedId={selectedId}
        onSelect={select}
        onNew={startNew}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <AccountNav user={user} isPending={isPending} isEmployee={tier === "employee"} />
        <main className="m-auto w-full max-w-3xl min-w-0 px-4 py-10">
          {children}
          <div className="mt-8">
            <div className="space-y-10" aria-live="polite">
              {entries.map((entry) => {
                const results = entry.results ?? [];
                return (
                  <section key={entry.id} id={`q-${entry.id}`} className="scroll-mt-20">
                    <p className="rounded-lg bg-blue-600 px-4 py-3 text-white">{entry.question}</p>

                    {entry.status === "loading" && (
                      <p className="mt-3 text-sm text-zinc-500">{t.searching}</p>
                    )}
                    {entry.status === "error" && (
                      <p className="mt-3 text-sm text-red-600 dark:text-red-400">{entry.message}</p>
                    )}
                    {entry.needsAccount && (
                      <p className="mt-3 flex gap-2 text-sm font-medium">
                        <Link href="/masuk" className="rounded-lg border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900">
                          {t.login}
                        </Link>
                        <Link href="/daftar" className="rounded-lg bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-700">
                          {t.register}
                        </Link>
                      </p>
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
                          <p className="mt-2 whitespace-pre-line">{formatAnswer(entry.answer || t.noAnswer, results)}</p>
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
                                <sup className="mr-1">{n + 1}</sup>
                                {r.citation}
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
              <div className="text-center text-sm text-zinc-600 dark:text-zinc-400">
                <p>{t.examples}</p>
                <ul className="mt-2 flex flex-wrap justify-center gap-2">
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
              className="relative mt-8"
            >
              <textarea
                ref={input}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends the question, Shift+Enter starts a new line.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    ask(question);
                  }
                }}
                rows={4}
                placeholder={t.placeholder}
                maxLength={500}
                aria-label={t.placeholder}
                className="block w-full resize-none rounded-2xl border border-zinc-300 bg-transparent py-3 pr-16 pl-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-zinc-700"
              />
              <button
                type="submit"
                disabled={busy || question.trim().length < 3}
                aria-label={busy ? t.searching : t.send}
                title={busy ? t.searching : t.send}
                className="absolute right-3 bottom-3 flex size-10 items-center justify-center rounded-full bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-5"
                >
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}