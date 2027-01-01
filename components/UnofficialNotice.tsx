"use client";

import { usePathname } from "next/navigation";
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: "Ini bukan aplikasi resmi BPJPH",
  en: "This is not an official BPJPH app",
};

/**
 * On every page. The layout shows it at the top, except on the main page: there components/Chat.tsx
 * shows it at the bottom, next to the sidebar. Its height is --notice-height, which the question box
 * leaves free.
 */
export default function UnofficialNotice({ position }: { position: "top" | "bottom" }) {
  const text = texts[useLanguage()];
  const onMainPage = usePathname() === "/";
  if (position === "top" && onMainPage) return null;

  return (
    <p
      role="note"
      className={`sticky z-20 flex h-(--notice-height) shrink-0 items-center justify-center bg-amber-100 px-4 text-xs font-medium text-amber-950 dark:bg-amber-950 dark:text-amber-100 ${position === "top" ? "top-0" : "bottom-0"}`}
    >
      {text}
    </p>
  );
}
