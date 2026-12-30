"use client";

import { useLanguage } from "@/lib/preferences";

const texts = {
  id: "Ini bukan aplikasi resmi BPJPH",
  en: "This is not an official BPJPH app",
};

/** Stays at the top of every page. Its height is --notice-height, which other fixed parts leave free. */
export default function UnofficialNotice() {
  return (
    <p
      role="note"
      className="sticky top-0 z-20 flex h-(--notice-height) shrink-0 items-center justify-center bg-amber-100 px-4 text-xs font-medium text-amber-950 dark:bg-amber-950 dark:text-amber-100"
    >
      {texts[useLanguage()]}
    </p>
  );
}
