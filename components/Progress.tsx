"use client";

import type { Stage } from "@/lib/ask-events";
import type { Entry } from "@/lib/history";
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: {
    searching: "Mencari di dokumen regulasi",
    reading: "Membaca dan memilih kutipan yang relevan",
    writing: "Menelaah dan menyusun jawaban",
    from: (n: number) => ` dari ${n} kutipan`,
    done: "selesai",
  },
  en: {
    searching: "Searching the regulations",
    reading: "Reading and choosing the relevant passages",
    writing: "Thinking and writing the answer",
    from: (n: number) => ` from ${n} ${n === 1 ? "passage" : "passages"}`,
    done: "done",
  },
};

const STAGES: Stage[] = ["searching", "reading", "writing"];

/** The steps taken so far for a question, until the first words of its answer arrive. */
export default function Progress({ entry }: { entry: Entry }) {
  const t = texts[useLanguage()];
  const current = STAGES.indexOf(entry.stage ?? "searching");

  return (
    <ol className="mt-3 space-y-2 text-sm">
      {STAGES.slice(0, current + 1).map((stage, i) => {
        const active = i === current;
        return (
          <li
            key={stage}
            className={`flex items-center gap-2 ${active ? "" : "text-zinc-600 dark:text-zinc-400"}`}
          >
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center text-brand-600 dark:text-brand-300">
              {active ? (
                <span className="size-3.5 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
              ) : (
                "✓"
              )}
            </span>
            <span className={active ? "motion-safe:animate-pulse" : ""}>
              {t[stage]}
              {stage === "writing" && entry.passages ? t.from(entry.passages) : ""}
              {active ? "..." : <span className="sr-only"> ({t.done})</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
