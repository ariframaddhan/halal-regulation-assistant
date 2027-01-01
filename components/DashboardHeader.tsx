"use client";

import Link from "next/link";
import PreferenceButtons from "@/components/PreferenceButtons";
import { useLanguage, type Language } from "@/lib/preferences";

// The top of the owner's pages, and what those pages share. Only use this under /dashboard:
// the code of other pages may not mention it.

const texts = {
  id: { back: "Kembali ke asisten", label: "Dashboard", evaluation: "Evaluasi", log: "Log" },
  en: { back: "Back to the assistant", label: "Dashboard", evaluation: "Evaluation", log: "Log" },
};

export const muted = "text-zinc-600 dark:text-zinc-400";
export const cell = "px-3 py-2 text-right tabular-nums";

export const percent = (score: number | null) =>
  score === null ? "–" : `${Math.round(score * 100)}%`;

export function formatTime(iso: string, language: Language) {
  // A fixed time zone, so that the server and the browser write the same text.
  const formatted = new Intl.DateTimeFormat(language === "en" ? "en-GB" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(iso));
  return `${formatted} WIB`;
}

export default function DashboardHeader({ page }: { page: "evaluation" | "log" }) {
  const t = texts[useLanguage()];
  return (
    <>
      <header className="flex h-14 items-center justify-between gap-2">
        <Link
          href="/"
          className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          {t.back}
        </Link>
        <PreferenceButtons />
      </header>
      <nav aria-label={t.label} className="mt-2 flex gap-5 border-b border-zinc-200 text-sm font-medium dark:border-zinc-800">
        {(["evaluation", "log"] as const).map((name) => (
          <Link
            key={name}
            href={name === "log" ? "/dashboard/log" : "/dashboard"}
            aria-current={name === page ? "page" : undefined}
            className={`-mb-px border-b-2 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              name === page
                ? "border-brand-600 dark:border-brand-300"
                : `border-transparent hover:text-foreground ${muted}`
            }`}
          >
            {t[name]}
          </Link>
        ))}
      </nav>
    </>
  );
}
