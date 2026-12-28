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
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: {
    placeholder: "Tulis pertanyaan tentang sertifikasi halal...",
    send: "Tanya",
    searching: "Mencari dan menyusun jawaban...",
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
    page: "hlm.",
    failed: "Terjadi kesalahan.",
    offline: "Tidak dapat terhubung ke server.",
  },
  en: {
    placeholder: "Ask a question about halal certification...",
    send: "Ask",
    searching: "Searching and writing an answer...",
    none: "No relevant rules were found in the available documents. Try different keywords.",
    noAnswer: "The available documents do not answer this question directly. Related passages are shown below.",
    answerLabel: "Answer",
    aiNote: "This answer was written by AI from the passages below, which are in Indonesian. Check the sources.",
    sources: "Sources",
    related: "Related passages",
    openDocument: "Open document",
    newTab: "new tab",
    login: "Log in",
    register: "Sign up",
    page: "p.",
    failed: "Something went wrong.",
    offline: "Could not reach the server.",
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

/** The whole page: recent questions on the left, the open chat on the right. */
export default function Chat({ children }: { children: ReactNode }) {
  const language = useLanguage();
  const t = texts[language];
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
  const empty = entries.length === 0;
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
    setJump({ id: entry.id }); // its answer then appears in view
    setQuestion("");

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, id: entry.id, chatId: entry.chatId, language }),
      });
      const data = await response.json();
      if (!response.ok) {
        updateEntry(entry.id, {
          status: "error",
          message: data.error ?? t.failed,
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
      updateEntry(entry.id, { status: "error", message: t.offline });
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
        <main
          className={`mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col px-4 ${empty ? "justify-center" : ""}`}
        >
          <div className={empty ? "pt-10" : "pt-6 pb-10"}>
            {/* The logo and heading make room for the answers; screen readers keep the heading. */}
            <div className={empty ? "" : "sr-only"}>{children}</div>
            <div className={empty ? "mt-8" : ""}>
              <div className="space-y-10" aria-live="polite">
                {entries.map((entry) => {
                  const results = entry.results ?? [];
                  return (
                    <section key={entry.id} id={`q-${entry.id}`} className="scroll-mt-20 last:min-h-[calc(100dvh-13.5rem)]">
                      <p className="rounded-lg bg-brand-600 px-4 py-3 text-white">{entry.question}</p>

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
                          <Link href="/daftar" className="rounded-lg bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700">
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
                          <div className="mt-3 rounded-xl border border-brand-200 bg-brand-50 p-4 dark:border-brand-900 dark:bg-brand-950/40">
                            <p className="text-xs font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-300">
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
                                  className="mt-3 inline-block text-sm font-medium text-brand-600 hover:underline dark:text-brand-300"
                                >
                                  {t.openDocument}
                                  {r.pageStart ? ` (${t.page} ${r.pageStart})` : ""}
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
            </div>
          </div>

          {/* Below the heading at first; once there is a question, it stays at the bottom of the
              window while the answers scroll behind it. */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(question);
            }}
            className={`pb-4 ${empty ? "relative" : "sticky bottom-0 mt-auto bg-background pt-2"}`}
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
              rows={2}
              placeholder={t.placeholder}
              maxLength={500}
              aria-label={t.placeholder}
              className="block field-sizing-content max-h-40 min-h-18 w-full resize-none rounded-2xl border border-zinc-300 bg-transparent py-3 pr-16 pl-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:border-zinc-700"
            />
            <button
              type="submit"
              disabled={busy || question.trim().length < 3}
              aria-label={busy ? t.searching : t.send}
              title={busy ? t.searching : t.send}
              className="absolute right-3 bottom-7 flex size-10 items-center justify-center rounded-full bg-brand-600 text-white hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50"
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
        </main>
      </div>
    </div>
  );
}