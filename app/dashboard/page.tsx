import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Evaluation from "@/components/Evaluation";
import { isOwner } from "@/lib/account";
import { loadResults, loadRuns } from "@/lib/evaluation";

export const metadata: Metadata = {
  title: "Dashboard - Halal Regulation Assistant",
  robots: { index: false },
};

type Props = { searchParams: Promise<{ run?: string | string[] }> };

export default function Page({ searchParams }: Props) {
  return (
    <Suspense fallback={null}>
      <Results searchParams={searchParams} />
    </Suspense>
  );
}

async function Results({ searchParams }: Props) {
  // Everyone else gets the same page as for an address that does not exist.
  if (!(await isOwner())) notFound();
  const runs = await loadRuns();
  const chosen = Number((await searchParams).run);
  const run = runs.find((r) => r.id === chosen) ?? runs[0] ?? null;
  return <Evaluation runs={runs} run={run} results={run ? await loadResults(run.id) : []} />;
}
