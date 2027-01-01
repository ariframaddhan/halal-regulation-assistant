import { useSyncExternalStore } from "react";
import type { CitedPassage } from "@/components/Citation";
import type { Stage } from "@/lib/ask-events";

// Questions and their answers. Guests keep them in this browser only (localStorage);
// for a logged-in visitor the server saves them and they are loaded from the account.

export type Result = CitedPassage & {
  id: string;
  heading: string | null;
  pageEnd: number | null;
};

export type Entry = {
  id: string;
  chatId: string; // questions asked in a row share a chat and are shown together
  askedAt: number;
  question: string;
  status: "loading" | "done" | "error";
  stage?: Stage; // while loading
  passages?: number; // how many the answer is being written from
  answer?: string | null; // while loading: the part written so far
  results?: Result[];
  message?: string;
  needsAccount?: boolean; // the guest limit was reached
  logId?: string; // sent back with the rating; not kept in an account's history
  useful?: boolean; // the visitor's rating
};

const STORAGE_KEY = "riwayat-pertanyaan";
const MAX_ENTRIES = 50;
const NONE: Entry[] = [];

export type Tier = "guest" | "user" | "employee";
export type OwnerLink = { href: string; label: string };
type State = { entries: Entry[]; tier: Tier; ownerLink?: OwnerLink };

let entries: Entry[] = NONE; // oldest first
let state: State = { entries: NONE, tier: "guest" };
const INITIAL = state;
// The user id, null for a guest, undefined until we know which of the two it is.
let account: string | null | undefined;
let tier: Tier = "guest";
let ownerLink: OwnerLink | undefined; // only the site's owner gets one from the server
const listeners = new Set<() => void>();

function read(): Entry[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function notify() {
  state = { entries, tier, ownerLink };
  listeners.forEach((listener) => listener());
}

function save(next: Entry[]) {
  entries = next;
  notify();
  if (account !== null) return; // the server keeps an account's history
  // Only finished answers are worth keeping after a reload.
  let finished = next.filter((e) => e.status === "done");
  while (true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(finished));
      return;
    } catch {
      // Storage is full or blocked: drop the oldest answers until the rest fits.
      if (finished.length === 0) return;
      finished = finished.slice(Math.ceil(finished.length / 4));
    }
  }
}

// Another tab changed the history: take its version, plus what only this tab has.
function onStorage(event: StorageEvent) {
  if (account !== null || (event.key !== STORAGE_KEY && event.key !== null)) return;
  const unsaved = entries.filter((e) => e.status !== "done");
  entries = [...read(), ...unsaved].sort((a, b) => a.askedAt - b.askedAt);
  notify();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useHistory() {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}

/** Switches to the history of an account, or to this browser's own when userId is null. */
export async function setAccount(userId: string | null) {
  if (account === userId) return;
  // Questions asked before we knew who this is belong to them; anyone else's do not.
  if (account !== undefined) entries = NONE;
  account = userId;
  tier = "guest";
  ownerLink = undefined;
  if (userId === null) {
    save([...read(), ...entries]);
    return;
  }
  notify();
  try {
    const response = await fetch("/api/history", { cache: "no-store" });
    if (!response.ok || account !== userId) return;
    const data: State = await response.json();
    const saved = new Set(data.entries.map((e) => e.id));
    entries = [...data.entries, ...entries.filter((e) => !saved.has(e.id))];
    tier = data.tier;
    ownerLink = data.ownerLink;
    notify();
  } catch {
    // Offline: the page still works, only without the older questions.
  }
}

async function deleteFromAccount(query: string) {
  if (!account) return true;
  try {
    return (await fetch(`/api/history?${query}`, { method: "DELETE" })).ok;
  } catch {
    return false;
  }
}

/** Adds a question to a chat, or to a new chat when chatId is null. */
export function addEntry(question: string, chatId: string | null): Entry {
  const askedAt = Date.now();
  const id = `${askedAt}-${Math.random().toString(36).slice(2, 8)}`;
  const entry: Entry = { id, chatId: chatId ?? id, askedAt, question, status: "loading" };
  const next = [...entries, entry];
  save(account === null ? next.slice(-MAX_ENTRIES) : next);
  return entry;
}

export function updateEntry(id: string, patch: Partial<Entry>) {
  const next = entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
  if (patch.status === "done") return save(next);
  // Nothing to keep yet. This runs for every piece of an answer, so it must not write to storage.
  entries = next;
  notify();
}

/** Resolves to false when the account's copy could not be deleted; the list is then unchanged. */
export async function removeEntry(id: string) {
  if (!(await deleteFromAccount(`id=${encodeURIComponent(id)}`))) return false;
  save(entries.filter((e) => e.id !== id));
  return true;
}

export async function clearHistory() {
  if (!(await deleteFromAccount("all=1"))) return false;
  save([]);
  return true;
}
