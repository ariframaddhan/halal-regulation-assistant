"use client";

import { useState } from "react";
import { updateEntry, type Entry } from "@/lib/history";
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: {
    question: "Apakah jawaban ini membantu?",
    yes: "Ya",
    no: "Tidak",
    thanks: "Terima kasih atas penilaian Anda.",
    failed: "Penilaian gagal disimpan. Silakan coba lagi.",
  },
  en: {
    question: "Was this answer useful?",
    yes: "Yes",
    no: "No",
    thanks: "Thank you for your rating.",
    failed: "Could not save your rating. Please try again.",
  },
};

/** Lets the visitor say whether an answer was useful. They can change their mind. */
export default function Feedback({ entry }: { entry: Entry }) {
  const t = texts[useLanguage()];
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { logId, useful: rated } = entry;
  if (!logId) return null; // answered before ratings existed, or loaded from the account

  async function rate(useful: boolean) {
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logId, useful }),
      });
      if (!response.ok) throw new Error(`Status ${response.status}`);
      updateEntry(entry.id, { status: "done", useful });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span id={`rate-${entry.id}`}>{t.question}</span>
      <span role="group" aria-labelledby={`rate-${entry.id}`} className="flex gap-2">
        {[true, false].map((useful) => (
          <button
            key={String(useful)}
            type="button"
            onClick={() => rate(useful)}
            disabled={saving}
            aria-pressed={rated === useful}
            className={`rounded-lg border px-3 py-1 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 ${
              rated === useful
                ? "border-brand-600 bg-brand-600 text-white"
                : "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            }`}
          >
            {useful ? t.yes : t.no}
          </button>
        ))}
      </span>
      {failed ? (
        <span className="text-red-600 dark:text-red-400">{t.failed}</span>
      ) : (
        rated !== undefined && <span className="text-zinc-600 dark:text-zinc-400">{t.thanks}</span>
      )}
    </div>
  );
}
