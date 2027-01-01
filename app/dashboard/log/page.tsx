import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import QuestionLog from "@/components/QuestionLog";
import { isOwner } from "@/lib/account";
import { FILTERS, loadLog, loadSummary, loadVersions, PERIODS } from "@/lib/question-log";

export const metadata: Metadata = {
  title: "Log - Halal Regulation Assistant",
  robots: { index: false },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return (
    <Suspense fallback={null}>
      <Log searchParams={searchParams} />
    </Suspense>
  );
}

async function Log({ searchParams }: Props) {
  // Everyone else gets the same page as for an address that does not exist.
  if (!(await isOwner())) notFound();
  const params = await searchParams;
  const days = PERIODS.find((period) => period === Number(params.days)) ?? 30;
  const filter = FILTERS.find((name) => name === params.show) ?? "all";
  const asked = Number(params.page);
  const page = Number.isInteger(asked) && asked >= 1 && asked <= 10_000 ? asked : 1;
  const [summary, versions, log] = await Promise.all([
    loadSummary(days),
    loadVersions(days),
    loadLog(days, filter, page),
  ]);
  return (
    <QuestionLog
      periods={PERIODS}
      filters={FILTERS}
      days={days}
      filter={filter}
      page={page}
      summary={summary}
      versions={versions}
      rows={log.rows}
      more={log.more}
    />
  );
}
