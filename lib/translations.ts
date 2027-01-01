import { useEffect, useState } from "react";
import type { Entry } from "@/lib/history";
import { languageOf, questionLanguage } from "@/lib/language";
import { useLanguage, useSwitchedAt, type Language } from "@/lib/preferences";

type PassageText = { title: string; heading: string | null; content: string };
type Translation = { answer: string | null; passages: Record<string, PassageText> };

const NONE: Translation = { answer: null, passages: {} };
const requests = new Map<string, Promise<Translation>>(); // shared, so switching back is instant

async function request(body: object): Promise<Translation> {
  const response = await fetch("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Translation failed with status ${response.status}`);
  return response.json();
}

/**
 * The language to show an answer and its passages in: that of the answer, which follows the
 * question. Changing the site's language also changes the answers that were already there.
 */
export function useAnswerLanguage(entry: Entry): Language {
  const language = useLanguage();
  const switchedAt = useSwitchedAt();
  // The first words of an answer don't tell its language yet, but the question does.
  if (entry.status === "loading") return questionLanguage(entry.question) ?? language;
  if (!entry.answer || entry.askedAt < switchedAt) return language;
  return languageOf(entry.answer);
}

/** The parts of a finished answer that are not in `language`, translated. */
export function useTranslation(entry: Entry, language: Language) {
  const answer = entry.answer && languageOf(entry.answer) !== language ? entry.answer : null;
  const ids = language === "en" ? (entry.results ?? []).map((r) => r.id) : [];
  const needed = entry.status === "done" && (answer !== null || ids.length > 0);
  const key = needed ? JSON.stringify({ language, answer, ids }) : null;
  const [loaded, setLoaded] = useState<{ key: string; result: Translation; failed: boolean }>();

  useEffect(() => {
    if (!key) return;
    let current = true;
    let pending = requests.get(key);
    if (!pending) {
      pending = request(JSON.parse(key));
      requests.set(key, pending);
    }
    pending.then(
      (result) => {
        const { answer, ids } = JSON.parse(key);
        const failed =
          (answer && !result.answer) || ids.some((id: string) => !result.passages[id]);
        if (failed) requests.delete(key); // try again the next time it is shown
        if (current) setLoaded({ key, result, failed });
      },
      () => {
        requests.delete(key);
        if (current) setLoaded({ key, result: NONE, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [key]);

  const done = loaded && loaded.key === key ? loaded : null;
  return {
    ...(done?.result ?? NONE),
    translating: key !== null && !done,
    failed: done?.failed ?? false,
  };
}
