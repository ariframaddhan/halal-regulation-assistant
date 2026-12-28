import { useSyncExternalStore } from "react";
import { LANGUAGE_KEY, THEME_KEY } from "@/lib/preferences-script";

// The visitor's language and theme, saved in this browser. Without a saved theme the site
// follows the device (see globals.css); without a saved language it is in Indonesian.

export type Language = "id" | "en";
type Theme = "light" | "dark";

let language: Language | undefined; // read from storage on first use
let theme: Theme | null | undefined; // null: follow the device
const listeners = new Set<() => void>();

function load(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage is blocked
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is blocked: the choice lasts until the page is reloaded.
  }
}

function getLanguage(): Language {
  language ??= load(LANGUAGE_KEY) === "en" ? "en" : "id";
  return language;
}

function getTheme(): Theme | null {
  if (theme === undefined) {
    const saved = load(THEME_KEY);
    theme = saved === "dark" || saved === "light" ? saved : null;
  }
  return theme;
}

/** Puts the choices on <html>. React's development remount removes what the head script set. */
export function applyPreferences() {
  const root = document.documentElement;
  root.lang = getLanguage();
  const chosen = getTheme();
  if (chosen) root.dataset.theme = chosen;
  else delete root.dataset.theme;
}

function changed() {
  applyPreferences();
  listeners.forEach((listener) => listener());
}

// Another tab changed a preference (key is null when it cleared the storage).
function onStorage({ key }: StorageEvent) {
  if (key !== null && key !== LANGUAGE_KEY && key !== THEME_KEY) return;
  language = undefined;
  theme = undefined;
  changed();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, getLanguage, () => "id");
}

export function setLanguage(next: Language) {
  language = next;
  save(LANGUAGE_KEY, next);
  changed();
}

export function toggleTheme() {
  const device = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  theme = (getTheme() ?? device) === "dark" ? "light" : "dark";
  save(THEME_KEY, theme);
  changed();
}
