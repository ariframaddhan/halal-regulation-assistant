"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import PreferenceButtons from "@/components/PreferenceButtons";
import type { QuestionResult, Run, Scores } from "@/lib/evaluation";
import { useLanguage, type Language } from "@/lib/preferences";

const texts = {
  id: {
    title: "Dashboard evaluasi",
    back: "Kembali ke asisten",
    start: "Mulai evaluasi",
    resume: "Lanjutkan evaluasi",
    stop: "Berhenti",
    stopping: "Menyelesaikan pertanyaan yang sedang berjalan...",
    progress: (done: number, total: number) => `${done} dari ${total} pertanyaan selesai`,
    keepOpen: "Biarkan halaman ini terbuka sampai selesai.",
    none: "Belum ada evaluasi. Mulai evaluasi untuk mengukur mutu jawaban.",
    partial: "Evaluasi ini belum selesai, jadi rata-ratanya hanya dari pertanyaan yang sudah dinilai.",
    run: "Evaluasi",
    runs: "Riwayat evaluasi",
    started: "Waktu",
    questions: "Pertanyaan",
    models: (answer: string, judge: string) => `Model jawaban: ${answer}. Model penilai: ${judge}.`,
    change: (points: string) => `${points} poin dari evaluasi sebelumnya`,
    noChange: "Sama dengan evaluasi sebelumnya",
    worstFirst: "Diurutkan dari nilai terendah. Buka pertanyaan untuk melihat alasannya.",
    yes: "Ya",
    no: "Tidak",
    answer: "Jawaban",
    noAnswer: "Sistem menjawab bahwa ketentuannya tidak ditemukan.",
    statements: "Pernyataan dalam jawaban",
    supported: "Didukung",
    unsupported: "Tidak didukung",
    irrelevant: "Tidak relevan",
    passages: "Regulasi yang ditemukan",
    useful: "Berguna",
    useless: "Tidak berguna",
    facts: "Fakta yang diharapkan",
    found: "Ditemukan",
    missing: "Tidak ditemukan",
    documents: "Dokumen yang diharapkan",
    metrics: {
      faithfulness: ["Faithfulness", "Bagian pernyataan dalam jawaban yang didukung regulasi yang ditemukan"],
      answerRelevance: ["Answer relevance", "Bagian pernyataan dalam jawaban yang menjawab pertanyaan"],
      contextPrecision: ["Context precision", "Seberapa jauh regulasi yang berguna berada di urutan atas"],
      contextRecall: ["Context recall", "Bagian fakta yang diharapkan yang ada di regulasi yang ditemukan"],
      hitRate: ["Retrieval hit rate", "Bagian pertanyaan yang menemukan dokumen yang diharapkan"],
    },
    errors: {
      forbidden: "Anda tidak lagi masuk sebagai pemilik dashboard. Masuk lagi, lalu lanjutkan.",
      capped: "Evaluasi berhenti karena sudah memakai batas biaya untuk evaluasi. Lanjutkan besok, atau bulan depan jika batas bulanan yang tercapai.",
      busy: "Layanan sedang sibuk. Lanjutkan dalam beberapa menit.",
      failed: "Sebagian pertanyaan gagal dinilai. Lanjutkan untuk mencoba lagi.",
    },
  },
  en: {
    title: "Evaluation dashboard",
    back: "Back to the assistant",
    start: "Start an evaluation",
    resume: "Continue the evaluation",
    stop: "Stop",
    stopping: "Finishing the current questions...",
    progress: (done: number, total: number) => `${done} of ${total} questions done`,
    keepOpen: "Keep this page open until it is done.",
    none: "No evaluations yet. Start one to measure the quality of the answers.",
    partial: "This evaluation is not finished, so its averages cover only the questions scored so far.",
    run: "Evaluation",
    runs: "Past evaluations",
    started: "Time",
    questions: "Questions",
    models: (answer: string, judge: string) => `Answer model: ${answer}. Judge model: ${judge}.`,
    change: (points: string) => `${points} points from the previous evaluation`,
    noChange: "Same as the previous evaluation",
    worstFirst: "Lowest scores first. Open a question to see why.",
    yes: "Yes",
    no: "No",
    answer: "Answer",
    noAnswer: "The system answered that no rule was found.",
    statements: "Statements in the answer",
    supported: "Supported",
    unsupported: "Not supported",
    irrelevant: "Not relevant",
    passages: "Regulations found",
    useful: "Useful",
    useless: "Not useful",
    facts: "Expected facts",
    found: "Found",
    missing: "Not found",
    documents: "Expected documents",
    metrics: {
      faithfulness: ["Faithfulness", "Share of the answer's statements supported by the regulations found"],
      answerRelevance: ["Answer relevance", "Share of the answer's statements that answer the question"],
      contextPrecision: ["Context precision", "How far the useful regulations are ranked at the top"],
      contextRecall: ["Context recall", "Share of the expected facts that are in the regulations found"],
      hitRate: ["Retrieval hit rate", "Share of questions that found an expected document"],
    },
    errors: {
      forbidden: "You are no longer logged in as the owner of this dashboard. Log in again, then continue.",
      capped: "The evaluation stopped because it reached the spending limit for evaluations. Continue tomorrow, or next month if the monthly limit was reached.",
      busy: "The service is busy. Continue in a few minutes.",
      failed: "Some questions could not be scored. Continue to try them again.",
    },
  },
};

const METRICS = [
  "faithfulness",
  "answerRelevance",
  "contextPrecision",
  "contextRecall",
  "hitRate",
] as const satisfies (keyof Scores)[];

const AT_ONCE = 3; // stays under the 500K input tokens a minute that the account allows
const BUSY_WAIT_MS = 20_000;
const BUSY_RETRIES = 3;

const button =
  "rounded-lg px-3 py-1.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50";
const outlined = `${button} border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900`;
const filled = `${button} bg-brand-600 text-white hover:bg-brand-700`;
const muted = "text-zinc-600 dark:text-zinc-400";
const cell = "px-3 py-2 text-right tabular-nums";

const percent = (score: number | null) => (score === null ? "–" : `${Math.round(score * 100)}%`);

function formatTime(iso: string, language: Language) {
  // A fixed time zone, so that the server and the browser write the same text.
  const formatted = new Intl.DateTimeFormat(language === "en" ? "en-GB" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(iso));
  return `${formatted} WIB`;
}

type ErrorCode = keyof (typeof texts)["id"]["errors"];
type Progress = { done: number; total: number; stopping: boolean };

async function request(url: string, method: "GET" | "POST", body?: unknown) {
  try {
    const response = await fetch(url, {
      method,
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (response.ok) return { data, error: null };
    const code: ErrorCode = data.error in texts.id.errors ? data.error : "failed";
    return { data: null, error: code };
  } catch {
    return { data: null, error: "failed" as ErrorCode };
  }
}

type Props = { runs: Run[]; run: Run | null; results: QuestionResult[] };

/** The owner's dashboard: scores of one run, past runs, and the reasons per question. */
export default function Evaluation({ runs, run, results }: Props) {
  const language = useLanguage();
  const t = texts[language];
  const router = useRouter();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const stopped = useRef(false);

  // Leaving the page stops after the questions being evaluated; "continue" picks up the rest.
  useEffect(() => {
    stopped.current = false;
    return () => {
      stopped.current = true;
    };
  }, []);

  const unfinished = run !== null && run.done < run.total ? run : null;
  const previous = run && runs.find((r) => r.id < run.id && r.done === r.total);

  async function start(continued: Run | null) {
    stopped.current = false;
    setError(null);
    setProgress({ done: continued?.done ?? 0, total: continued?.total ?? 0, stopping: false });
    const started = continued
      ? await request(`/api/evaluations/${continued.id}`, "GET")
      : await request("/api/evaluations", "POST");
    if (!started.data) {
      setError(started.error);
      setProgress(null);
      return;
    }
    const { id, questions } = started.data as { id: number; questions: string[] };
    const total = continued?.total ?? questions.length;
    let done = total - questions.length;
    setProgress({ done, total, stopping: false });

    const queue = [...questions];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let question = queue.shift(); question && !stopped.current; question = queue.shift()) {
          let result = await request(`/api/evaluations/${id}`, "POST", { question });
          for (let i = 0; i < BUSY_RETRIES && result.error === "busy" && !stopped.current; i++) {
            await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
            result = await request(`/api/evaluations/${id}`, "POST", { question });
          }
          if (result.error) {
            setError(result.error);
            // One failed question should not stop the others; these would fail for all of them.
            if (result.error !== "failed") stopped.current = true;
          } else {
            done++;
            setProgress({ done, total, stopping: stopped.current });
          }
        }
      }),
    );
    setProgress(null);
    router.push(`/dashboard?run=${id}`);
    router.refresh();
  }

  function stop() {
    stopped.current = true;
    setProgress((p) => p && { ...p, stopping: true });
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-16">
      <header className="flex h-14 items-center justify-between gap-2">
        <Link href="/" className={outlined}>
          {t.back}
        </Link>
        <PreferenceButtons />
      </header>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <div className="flex gap-2">
          {progress ? (
            <button type="button" onClick={stop} disabled={progress.stopping} className={outlined}>
              {t.stop}
            </button>
          ) : (
            <>
              {unfinished && (
                <button type="button" onClick={() => start(unfinished)} className={filled}>
                  {t.resume}
                </button>
              )}
              <button
                type="button"
                onClick={() => start(null)}
                className={unfinished ? outlined : filled}
              >
                {t.start}
              </button>
            </>
          )}
        </div>
      </div>

      <div aria-live="polite">
        {progress && (
          <p className={`mt-3 text-sm ${muted}`}>
            {t.progress(progress.done, progress.total)}. {progress.stopping ? t.stopping : t.keepOpen}
          </p>
        )}
        {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{t.errors[error]}</p>}
      </div>

      {!run && !progress && <p className={`mt-8 ${muted}`}>{t.none}</p>}

      {run && (
        <>
          <p className={`mt-3 text-sm ${muted}`}>
            {formatTime(run.startedAt, language)}. {t.progress(run.done, run.total)}.{" "}
            {t.models(run.answerModel, run.judgeModel)}
          </p>
          {unfinished && !progress && <p className={`mt-1 text-sm ${muted}`}>{t.partial}</p>}

          <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {METRICS.map((metric) => (
              <Tile
                key={metric}
                name={t.metrics[metric][0]}
                meaning={t.metrics[metric][1]}
                score={run[metric]}
                previous={unfinished ? null : (previous?.[metric] ?? null)}
              />
            ))}
          </dl>

          <h2 className="mt-10 text-lg font-bold">{t.questions}</h2>
          <p className={`mt-1 text-sm ${muted}`}>{t.worstFirst}</p>
          <div className="mt-3 divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {results.map((result) => (
              <Question key={result.question} result={result} />
            ))}
          </div>

          <h2 className="mt-10 text-lg font-bold">{t.runs}</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-3xl text-sm">
              <thead className={muted}>
                <tr className="border-b border-zinc-200 dark:border-zinc-800">
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t.started}</th>
                  <th scope="col" className={`${cell} font-medium`}>{t.questions}</th>
                  {METRICS.map((metric) => (
                    <th key={metric} scope="col" className={`${cell} font-medium`}>
                      {t.metrics[metric][0]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr
                    key={r.id}
                    className={`border-b border-zinc-200 dark:border-zinc-800 ${r.id === run.id ? "font-semibold" : ""}`}
                  >
                    <td className="py-2 pr-3">
                      <Link
                        href={`/dashboard?run=${r.id}`}
                        aria-current={r.id === run.id ? "page" : undefined}
                        className="underline underline-offset-2"
                      >
                        {formatTime(r.startedAt, language)}
                      </Link>
                    </td>
                    <td className={cell}>
                      {r.done}/{r.total}
                    </td>
                    {METRICS.map((metric) => (
                      <td key={metric} className={cell}>
                        {percent(r[metric])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

type TileProps = { name: string; meaning: string; score: number | null; previous: number | null };

function Tile({ name, meaning, score, previous }: TileProps) {
  const t = texts[useLanguage()];
  // From the rounded values, so that the change matches the percentages shown.
  const points =
    score === null || previous === null ? null : Math.round(score * 100) - Math.round(previous * 100);
  return (
    <div className="flex flex-col rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <dt className="text-sm font-medium">{name}</dt>
      <dd className="mt-1 text-3xl font-semibold">{percent(score)}</dd>
      <dd aria-hidden="true" className="mt-2 h-1.5 rounded-full bg-brand-50 dark:bg-brand-950">
        <div
          className="h-full rounded-full bg-brand-600 dark:bg-brand-300"
          style={{ width: `${(score ?? 0) * 100}%` }}
        />
      </dd>
      <dd className={`mt-3 text-xs ${muted}`}>{meaning}</dd>
      {points !== null && (
        <dd className={`mt-2 text-xs ${muted}`}>
          {points === 0 ? t.noChange : t.change(points > 0 ? `+${points}` : `−${-points}`)}
        </dd>
      )}
    </div>
  );
}

function Question({ result }: { result: QuestionResult }) {
  const t = texts[useLanguage()];
  const { detail } = result;
  return (
    <details className="group">
      <summary className="cursor-pointer py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <span className="font-medium">{result.question}</span>
        <span className={`mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums ${muted}`}>
          {METRICS.map((metric) => (
            <span key={metric}>
              {t.metrics[metric][0]}:{" "}
              <span className="font-semibold text-foreground">
                {metric === "hitRate" ? (result.hit ? t.yes : t.no) : percent(result[metric])}
              </span>
            </span>
          ))}
        </span>
      </summary>
      <div className="space-y-5 pb-6 text-sm">
        <section>
          <h3 className="font-semibold">{t.answer}</h3>
          <p className="mt-1 whitespace-pre-wrap">{detail.answer ?? t.noAnswer}</p>
        </section>
        {detail.statements.length > 0 && (
          <Verdicts
            title={t.statements}
            items={detail.statements.map((s) => ({
              text: s.text,
              ok: s.supported && s.relevant,
              verdict: [
                s.supported ? t.supported : t.unsupported,
                ...(s.relevant ? [] : [t.irrelevant]),
              ].join(", "),
            }))}
          />
        )}
        <Verdicts
          title={t.facts}
          items={detail.facts.map((f) => ({
            text: f.text,
            ok: f.found,
            verdict: f.found ? t.found : t.missing,
          }))}
        />
        {detail.passages.length > 0 && (
          <Verdicts
            title={t.passages}
            items={detail.passages.map((p) => ({
              text: p.citation,
              ok: p.useful,
              verdict: p.useful ? t.useful : t.useless,
            }))}
          />
        )}
        <section>
          <h3 className="font-semibold">{t.documents}</h3>
          <p className={`mt-1 break-words ${muted}`}>{detail.documents.join(", ")}</p>
        </section>
      </div>
    </details>
  );
}

function Verdicts({ title, items }: { title: string; items: { text: string; ok: boolean; verdict: string }[] }) {
  return (
    <section>
      <h3 className="font-semibold">{title}</h3>
      <ol className="mt-1 space-y-1">
        {items.map((item, i) => (
          <li key={i} className="flex gap-3">
            <span
              className={`w-32 shrink-0 text-xs leading-5 font-medium ${item.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
            >
              {item.ok ? "✓" : "✕"} {item.verdict}
            </span>
            <span className="min-w-0">{item.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
