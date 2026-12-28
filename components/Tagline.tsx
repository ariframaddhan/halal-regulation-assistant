"use client";

import { useLanguage } from "@/lib/preferences";

const tagline = {
  id: "Cari ketentuan sertifikasi halal lengkap dengan sumber dan halamannya.",
  en: "Find Indonesia's halal certification rules, with their sources and page numbers.",
};

export default function Tagline() {
  return (
    <p className="mt-2 text-center text-zinc-600 dark:text-zinc-400">{tagline[useLanguage()]}</p>
  );
}
