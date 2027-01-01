"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import SiteLogo from "@/components/SiteLogo";
import { clearHistory, removeEntry, type Entry, type OwnerLink } from "@/lib/history";
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: {
    label: "Riwayat pertanyaan",
    open: "Buka riwayat pertanyaan",
    close: "Tutup riwayat pertanyaan",
    newQuestion: "Pertanyaan baru",
    recent: "Pertanyaan terbaru",
    empty: "Belum ada pertanyaan.",
    remove: "Hapus pertanyaan",
    clear: "Hapus semua",
    confirmClear: "Hapus semua riwayat pertanyaan?",
    deleteFailed: "Riwayat gagal dihapus. Silakan coba lagi.",
    guestNote: "Riwayat tersimpan di browser ini.",
    accountNote: "Riwayat tersimpan di akun Anda.",
    logNote:
      "Untuk memperbaiki layanan ini, pertanyaan, jawaban, dan penilaian juga dicatat tanpa nama Anda selama 90 hari, termasuk yang Anda hapus dari riwayat.",
  },
  en: {
    label: "Question history",
    open: "Open question history",
    close: "Close question history",
    newQuestion: "New question",
    recent: "Recent questions",
    empty: "No questions yet.",
    remove: "Delete question",
    clear: "Delete all",
    confirmClear: "Delete all your question history?",
    deleteFailed: "Could not delete the history. Please try again.",
    guestNote: "History is saved in this browser.",
    accountNote: "History is saved in your account.",
    logNote:
      "To improve this service, questions, answers and ratings are also recorded without your name for 90 days, including those you delete from your history.",
  },
};

const focusRing =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-focus";

function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5 shrink-0"
    >
      <path d={path} />
    </svg>
  );
}

type Props = {
  entries: Entry[];
  loggedIn: boolean;
  ownerLink?: OwnerLink;
  selectedId: string | null;
  onSelect: (entry: Entry) => void;
  onNew: () => void;
};

/** Recent questions: a fixed column on wide screens, a drawer behind a menu button on phones. */
export default function Sidebar({ entries, loggedIn, ownerLink, selectedId, onSelect, onNew }: Props) {
  const t = texts[useLanguage()];
  const [open, setOpen] = useState(false);

  async function orWarn(deleted: Promise<boolean>) {
    if (!(await deleted)) window.alert(t.deleteFailed);
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t.open}
        aria-expanded={open}
        className={`fixed top-3 left-3 z-20 rounded-lg border border-zinc-200 bg-background p-2 md:hidden dark:border-zinc-800 ${focusRing}`}
      >
        <Icon path="M4 6h16M4 12h16M4 18h16" />
      </button>

      {open && (
        <div
          aria-hidden="true"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
        />
      )}

      <aside
        aria-label={t.label}
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-72 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 p-3 transition-[translate,visibility] md:visible md:sticky md:top-0 md:z-auto md:w-64 md:translate-x-0 dark:border-zinc-800 dark:bg-zinc-900 ${
          open ? "visible translate-x-0" : "invisible -translate-x-full"
        }`}
      >
        <div className="flex items-center gap-3 px-1 pt-1">
          <div className="flex-1">
            {/* Already on the main page: also leave the open question. */}
            <SiteLogo
              onClick={() => {
                setOpen(false);
                onNew();
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t.close}
            className={`self-start rounded-lg p-2 hover:bg-zinc-200 md:hidden dark:hover:bg-zinc-800 ${focusRing}`}
          >
            <Icon path="M6 6l12 12M18 6L6 18" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onNew();
          }}
          className={`mt-4 flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-200 dark:border-zinc-700 dark:hover:bg-zinc-800 ${focusRing}`}
        >
          <Icon path="M12 5v14M5 12h14" />
          {t.newQuestion}
        </button>

        {ownerLink && (
          <Link
            href={ownerLink.href}
            className={`mt-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-zinc-200 dark:hover:bg-zinc-800 ${focusRing}`}
          >
            <Icon path="M4 20h16M7 16v-5M12 16V5M17 16v-8" />
            {ownerLink.label}
          </Link>
        )}

        <h2 className="mt-5 px-3 text-xs font-semibold text-zinc-600 dark:text-zinc-400">
          {t.recent}
        </h2>
        <nav aria-label={t.recent} className="mt-2 min-h-0 flex-1 overflow-y-auto p-0.5">
          {entries.length === 0 && (
            <p className="px-3 text-sm text-zinc-600 dark:text-zinc-400">{t.empty}</p>
          )}
          <ul className="space-y-0.5">
            {entries.toReversed().map((entry) => (
              <li
                key={entry.id}
                className={`group flex items-center rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                  entry.id === selectedId ? "bg-zinc-200 dark:bg-zinc-800" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelect(entry);
                  }}
                  title={entry.question}
                  aria-current={entry.id === selectedId ? "true" : undefined}
                  className={`min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-left text-sm ${focusRing}`}
                >
                  {entry.question}
                </button>
                <button
                  type="button"
                  onClick={() => orWarn(removeEntry(entry.id))}
                  aria-label={`${t.remove}: ${entry.question}`}
                  title={t.remove}
                  className={`rounded-lg p-2 text-zinc-500 hover:text-red-600 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 dark:hover:text-red-400 ${focusRing}`}
                >
                  <Icon path="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-3 px-3 text-xs text-zinc-600 dark:text-zinc-400">
          <p>{loggedIn ? t.accountNote : t.guestNote}</p>
          <p className="mt-1">{t.logNote}</p>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(t.confirmClear)) orWarn(clearHistory());
              }}
              className={`mt-1 rounded font-medium hover:underline ${focusRing}`}
            >
              {t.clear}
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
