"use client";

import Link from "next/link";
import DashboardHeader, { cell, formatTime, muted, percent } from "@/components/DashboardHeader";
import { useLanguage } from "@/lib/preferences";
import type { Filter, LogRow, Summary, Version } from "@/lib/question-log";

const texts = {
  id: {
    title: "Log pertanyaan",
    period: "Periode",
    days: (n: number) => `${n} hari`,
    content: "Pertanyaan",
    fromCache: (n: number) => `${n} dijawab dari jawaban tersimpan`,
    notFoundCount: (n: number) => `${n} tidak menemukan ketentuan`,
    cost: "Biaya per pertanyaan",
    questionCost: (usd: string) => `${usd} untuk semua pertanyaan`,
    totalCost: (usd: string) => `${usd} dengan terjemahan dan evaluasi`,
    speed: "Waktu jawab (median)",
    slow: (time: string) => `95% selesai dalam ${time}`,
    fresh: "Tanpa jawaban tersimpan",
    reliability: "Berhasil diproses",
    failedCount: (n: number) => `${n} gagal karena kesalahan`,
    cappedCount: (n: number) => `${n} ditolak karena batas biaya`,
    quality: "Dinilai membantu",
    ratings: (useful: number, rated: number) => `${useful} dari ${rated} penilaian`,
    noRatings: "Belum ada penilaian",
    versions: "Versi",
    versionsNote:
      "Versi baru muncul saat model, prompt, atau pencarian berubah. Bandingkan angkanya untuk melihat pengaruh perubahan itu.",
    noVersions: "Belum ada pertanyaan yang tercatat dengan versinya.",
    model: "Model jawaban",
    prompt: "Prompt",
    search: "Pencarian dan data",
    used: "Terakhir dipakai",
    notFoundShare: "Tidak ditemukan",
    failedShare: "Gagal",
    questions: "Semua pertanyaan",
    show: "Tampilkan",
    filters: {
      all: "Semua",
      useful: "Membantu",
      not_useful: "Tidak membantu",
      not_found: "Tidak ditemukan",
      failed: "Gagal",
    },
    none: "Tidak ada pertanyaan yang cocok pada periode ini.",
    outcomes: { answered: "Dijawab", not_found: "Tidak ditemukan", capped: "Batas biaya", error: "Gagal" },
    tiers: { guest: "Tamu", user: "Pengguna", employee: "Pegawai" } as Record<string, string>,
    unrated: "Belum dinilai",
    cached: "jawaban tersimpan",
    answer: "Jawaban",
    noAnswer: "Sistem menjawab bahwa ketentuannya tidak ditemukan.",
    error: "Kesalahan",
    timing: "Waktu",
    timingDetail: (search: string, answer: string) => `pencarian ${search}, penulisan jawaban ${answer}`,
    tokens: (input: string, output: string) => `${input} token masuk, ${output} token keluar`,
    version: "Versi",
    app: "Aplikasi",
    newer: "Lebih baru",
    older: "Lebih lama",
  },
  en: {
    title: "Question log",
    period: "Period",
    days: (n: number) => `${n} days`,
    content: "Questions",
    fromCache: (n: number) => `${n} answered from saved answers`,
    notFoundCount: (n: number) => `${n} found no rule`,
    cost: "Cost per question",
    questionCost: (usd: string) => `${usd} for all questions`,
    totalCost: (usd: string) => `${usd} with translations and evaluations`,
    speed: "Answer time (median)",
    slow: (time: string) => `95% finish within ${time}`,
    fresh: "Without saved answers",
    reliability: "Handled successfully",
    failedCount: (n: number) => `${n} failed with an error`,
    cappedCount: (n: number) => `${n} refused by the spending limit`,
    quality: "Rated useful",
    ratings: (useful: number, rated: number) => `${useful} of ${rated} ratings`,
    noRatings: "No ratings yet",
    versions: "Versions",
    versionsNote:
      "A new version appears when the model, the prompt or the search changes. Compare the numbers to see what the change did.",
    noVersions: "No questions have been logged with their version yet.",
    model: "Answer model",
    prompt: "Prompt",
    search: "Search and data",
    used: "Last used",
    notFoundShare: "Not found",
    failedShare: "Failed",
    questions: "All questions",
    show: "Show",
    filters: {
      all: "All",
      useful: "Useful",
      not_useful: "Not useful",
      not_found: "Not found",
      failed: "Failed",
    },
    none: "No matching questions in this period.",
    outcomes: { answered: "Answered", not_found: "Not found", capped: "Spending limit", error: "Failed" },
    tiers: { guest: "Guest", user: "User", employee: "Employee" } as Record<string, string>,
    unrated: "Not rated",
    cached: "saved answer",
    answer: "Answer",
    noAnswer: "The system answered that no rule was found.",
    error: "Error",
    timing: "Time",
    timingDetail: (search: string, answer: string) => `search ${search}, writing the answer ${answer}`,
    tokens: (input: string, output: string) => `${input} tokens in, ${output} tokens out`,
    version: "Version",
    app: "App",
    newer: "Newer",
    older: "Older",
  },
};

const usd = (amount: number | null, digits = 4) => (amount === null ? "–" : `$${amount.toFixed(digits)}`);
const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

type Props = {
  periods: number[];
  filters: readonly Filter[];
  days: number;
  filter: Filter;
  page: number;
  summary: Summary;
  versions: Version[];
  rows: LogRow[];
  more: boolean;
};

/** The owner's log: what was asked, and the cost, speed, reliability, quality and version of the answers. */
export default function QuestionLog(props: Props) {
  const { periods, filters, days, filter, page, summary: s, versions, rows, more } = props;
  const language = useLanguage();
  const t = texts[language];
  const address = (next: { days?: number; show?: Filter; page?: number }) =>
    `/dashboard/log?${new URLSearchParams({
      days: String(next.days ?? days),
      show: next.show ?? filter,
      page: String(next.page ?? 1),
    })}`;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-16">
      <DashboardHeader page="log" />

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <Choices
          label={t.period}
          items={periods.map((n) => ({ name: t.days(n), href: address({ days: n }), chosen: n === days }))}
        />
      </div>

      <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Tile
          name={t.content}
          value={String(s.questions)}
          notes={[t.fromCache(s.cached), t.notFoundCount(s.notFound)]}
        />
        <Tile
          name={t.cost}
          value={usd(s.costPerQuestion)}
          notes={[t.fresh, t.questionCost(usd(s.cost, 2)), t.totalCost(usd(s.totalCost, 2))]}
        />
        <Tile name={t.speed} value={seconds(s.medianMs)} notes={[t.fresh, t.slow(seconds(s.slowMs))]} />
        <Tile
          name={t.reliability}
          value={percent(share(s.questions - s.failed - s.capped, s.questions))}
          notes={[t.failedCount(s.failed), t.cappedCount(s.capped)]}
        />
        <Tile
          name={t.quality}
          value={percent(share(s.useful, s.rated))}
          notes={[s.rated === 0 ? t.noRatings : t.ratings(s.useful, s.rated)]}
        />
      </dl>

      <h2 className="mt-10 text-lg font-bold">{t.versions}</h2>
      <p className={`mt-1 text-sm ${muted}`}>{versions.length === 0 ? t.noVersions : t.versionsNote}</p>
      {versions.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-4xl text-sm">
            <thead className={muted}>
              <tr className="border-b border-zinc-200 dark:border-zinc-800">
                {[t.model, t.prompt, t.search, t.used].map((name) => (
                  <th key={name} scope="col" className="py-2 pr-3 text-left font-medium">{name}</th>
                ))}
                {[t.content, t.cost, t.speed, t.notFoundShare, t.failedShare, t.quality].map((name) => (
                  <th key={name} scope="col" className={`${cell} font-medium`}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr
                  key={`${v.model} ${v.prompt} ${v.search}`}
                  className="border-b border-zinc-200 dark:border-zinc-800"
                >
                  <td className="py-2 pr-3">{v.model}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{v.prompt}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{v.search}</td>
                  <td className="py-2 pr-3">{formatTime(v.lastAt, language)}</td>
                  <td className={cell}>{v.questions}</td>
                  <td className={cell}>{usd(v.costPerQuestion)}</td>
                  <td className={cell}>{seconds(v.medianMs)}</td>
                  <td className={cell}>{percent(share(v.notFound, v.questions))}</td>
                  <td className={cell}>{percent(share(v.failed, v.questions))}</td>
                  <td className={cell}>
                    {percent(share(v.useful, v.rated))} ({v.useful}/{v.rated})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{t.questions}</h2>
        <Choices
          label={t.show}
          items={filters.map((name) => ({
            name: t.filters[name],
            href: address({ show: name }),
            chosen: name === filter,
          }))}
        />
      </div>
      {rows.length === 0 ? (
        <p className={`mt-3 text-sm ${muted}`}>{t.none}</p>
      ) : (
        <div className="mt-3 divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </div>
      )}
      {(page > 1 || more) && (
        <nav className="mt-4 flex justify-between text-sm font-medium">
          {page > 1 ? (
            <Link href={address({ page: page - 1 })} className="underline underline-offset-2">{t.newer}</Link>
          ) : (
            <span />
          )}
          {more && (
            <Link href={address({ page: page + 1 })} className="underline underline-offset-2">{t.older}</Link>
          )}
        </nav>
      )}
    </main>
  );
}

function Choices({ label, items }: { label: string; items: { name: string; href: string; chosen: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1 text-sm font-medium">
      {items.map((item) => (
        <Link
          key={item.name}
          href={item.href}
          scroll={false}
          aria-current={item.chosen ? "true" : undefined}
          className={`rounded-lg px-3 py-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
            item.chosen ? "bg-brand-600 text-white" : "hover:bg-zinc-100 dark:hover:bg-zinc-900"
          }`}
        >
          {item.name}
        </Link>
      ))}
    </nav>
  );
}

function Tile({ name, value, notes }: { name: string; value: string; notes: string[] }) {
  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <dt className="text-sm font-medium">{name}</dt>
      <dd className="mt-1 text-3xl font-semibold">{value}</dd>
      {notes.map((note) => (
        <dd key={note} className={`mt-1 text-xs ${muted}`}>{note}</dd>
      ))}
    </div>
  );
}

function Row({ row }: { row: LogRow }) {
  const language = useLanguage();
  const t = texts[language];
  const failed = row.outcome === "error" || row.outcome === "capped";
  const number = new Intl.NumberFormat(language === "en" ? "en-GB" : "id-ID");
  const good = "text-green-700 dark:text-green-400";
  const bad = "text-red-700 dark:text-red-400";
  return (
    <details>
      <summary className="cursor-pointer py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <span className="font-medium break-words">{row.question}</span>
        <span className={`mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums ${muted}`}>
          <span>{formatTime(row.at, language)}</span>
          {row.tier && <span>{t.tiers[row.tier] ?? row.tier}</span>}
          <span className={failed ? bad : ""}>
            {t.outcomes[row.outcome]}
            {row.cached && ` (${t.cached})`}
          </span>
          <span>{usd(row.cost)}</span>
          <span>{seconds(row.latencyMs)}</span>
          {!failed && (
            <span className={row.useful === null ? "" : row.useful ? good : bad}>
              {row.useful === null
                ? t.unrated
                : row.useful
                  ? `✓ ${t.filters.useful}`
                  : `✕ ${t.filters.not_useful}`}
            </span>
          )}
        </span>
      </summary>
      <div className="space-y-4 pb-6 text-sm">
        {failed ? (
          <Detail title={t.error}>{row.error ?? t.outcomes[row.outcome]}</Detail>
        ) : (
          <Detail title={t.answer}>{row.answer?.replaceAll("**", "") ?? t.noAnswer}</Detail>
        )}
        <Detail title={t.timing}>
          {seconds(row.latencyMs)}
          {!row.cached && `: ${t.timingDetail(seconds(row.searchMs), seconds(row.answerMs))}`}
          {`. ${t.tokens(number.format(row.inputTokens), number.format(row.outputTokens))}.`}
        </Detail>
        <Detail title={t.version}>
          {`${t.app}: ${row.appVersion}. ${t.model}: ${row.model}. ${t.prompt}: ${row.prompt}. ${t.search}: ${row.search}.`}
        </Detail>
      </div>
    </details>
  );
}

function Detail({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 break-words whitespace-pre-wrap">{children}</p>
    </section>
  );
}
