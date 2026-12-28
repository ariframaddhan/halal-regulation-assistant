"use client";

import { useLayoutEffect } from "react";
import { applyPreferences, setLanguage, toggleTheme, useLanguage } from "@/lib/preferences";

const themeLabel = { id: "Ganti mode terang/gelap", en: "Switch light/dark mode" };

const button =
  "flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-medium hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:hover:bg-zinc-900";

function Icon({ path, className }: { path: string; className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`size-5 ${className}`}
    >
      <path d={path} />
    </svg>
  );
}

/** Switches the language (Indonesian or English) and the theme (light or dark). */
export default function PreferenceButtons() {
  const language = useLanguage();
  const other = language === "id" ? "en" : "id";
  const languageLabel = other === "en" ? "Switch to English" : "Ganti ke bahasa Indonesia";

  useLayoutEffect(applyPreferences, []);

  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        lang={other}
        onClick={() => setLanguage(other)}
        aria-label={languageLabel}
        title={languageLabel}
        className={button}
      >
        {other.toUpperCase()}
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={themeLabel[language]}
        title={themeLabel[language]}
        className={button}
      >
        {/* CSS picks the icon, so it is right before React has loaded. */}
        <Icon className="dark:hidden" path="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        <Icon
          className="hidden dark:block"
          path="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
        />
      </button>
    </div>
  );
}
