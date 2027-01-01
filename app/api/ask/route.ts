import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { after, NextResponse } from "next/server";
import { getVisitor, saveHistory } from "@/lib/account";
import { generateAnswer } from "@/lib/answer";
import { findAnswer, storeAnswer, type CachedAnswer } from "@/lib/answer-cache";
import { eventStream, type AskEvent } from "@/lib/ask-events";
import type { Language } from "@/lib/preferences";
import { questionLanguage } from "@/lib/language";
import { findPassages } from "@/lib/passages";
import { saveLog, type QuestionLog } from "@/lib/question-log";
import { checkRateLimit, formatResetTime, refundGuest } from "@/lib/rate-limit";
import { MIN_SCORE, RateLimitError, WEAK_SCORE } from "@/lib/search";
import { metered, SpendCapError, type Meter } from "@/lib/usage";

export const maxDuration = 30;

const ID = /^[\w-]{1,40}$/; // ids made by the browser, see lib/history.ts

const messages = {
  id: {
    invalid: "Permintaan tidak valid.",
    length: "Pertanyaan harus 3 sampai 500 karakter.",
    guestLimit: (time: string) =>
      `Tanpa akun, Anda hanya dapat mengajukan 1 pertanyaan per hari. Masuk atau daftar untuk bertanya lagi, atau kembali pada ${time}.`,
    limit: (time: string) => `Terlalu banyak pertanyaan. Coba lagi pada ${time}.`,
    capped: (time: string) =>
      `Batas pemakaian situs ini sudah tercapai. Coba lagi pada ${time}.`,
    busy: "Layanan sedang sibuk. Coba lagi dalam satu menit.",
    failed: "Terjadi kesalahan. Silakan coba lagi.",
  },
  en: {
    invalid: "Invalid request.",
    length: "The question must be 3 to 500 characters long.",
    guestLimit: (time: string) =>
      `Without an account you can ask 1 question a day. Log in or sign up to ask more, or come back on ${time}.`,
    limit: (time: string) => `Too many questions. Try again on ${time}.`,
    capped: (time: string) => `This site has reached its usage limit. Try again on ${time}.`,
    busy: "The service is busy. Try again in a minute.",
    failed: "Something went wrong. Please try again.",
  },
};

/** Searches the documents and lets the model answer from what was found. */
async function findNewAnswer(
  question: string,
  language: Language,
  meter: Meter,
  send: (event: AskEvent) => void,
): Promise<CachedAnswer> {
  send({ type: "stage", stage: "searching" });
  const results = await findPassages(question, language, meter, {
    onRerank: () => send({ type: "stage", stage: "reading" }),
  });

  // Nothing relevant: skip the model entirely (costs nothing).
  if (results.length === 0) return { answer: null, results: [] };

  send({ type: "stage", stage: "writing", passages: results.length });
  let started = false;
  const generated = await meter.time("answerMs", () =>
    generateAnswer(question, results, language, (text) => {
      if (!started) send({ type: "results", results });
      started = true;
      send({ type: "text", text });
    }),
  );
  // Claude judged that the passages don't answer the question: show the
  // plain "not found" message and hide the passages.
  return generated.notFound ? { answer: null, results: [] } : { answer: generated.text, results };
}

/**
 * Answers with ordinary JSON when the reply is known at once (refused, or answered before), and
 * otherwise with a stream of events, see lib/ask-events.ts.
 */
export function POST(request: Request) {
  return new Promise<Response>((resolve, reject) => {
    const events = eventStream();
    const startStream = () => {
      resolve(events.response());
      return events.send;
    };
    const log: QuestionLog = { id: randomUUID(), question: null, answer: null, error: null };
    const work = metered(
      "ask",
      (meter) => handle(request, meter, log, startStream),
      (usageId) => saveLog(usageId, log),
    )
      .then((response) => {
        if (response) resolve(response);
      }, reject)
      .finally(events.close);
    // A visitor who leaves halfway has used a question, so the answer is still finished and saved.
    after(work);
  });
}

/** Returns the response, or nothing when `startStream` was used and the events hold the answer. */
async function handle(
  request: Request,
  meter: Meter,
  log: QuestionLog,
  startStream: () => (event: AskEvent) => void,
): Promise<Response | undefined> {
  let question = "";
  let id = "";
  let chatId = "";
  let language: Language = "id";
  try {
    const body = await request.json();
    question = String(body.question ?? "").trim();
    id = String(body.id ?? "");
    chatId = String(body.chatId ?? "");
    if (body.language === "en") language = "en";
  } catch {
    return NextResponse.json({ error: messages[language].invalid }, { status: 400 });
  }

  const t = messages[language];
  if (question.length < 3 || question.length > 500) {
    return NextResponse.json(
      { error: t.length },
      { status: 400 },
    );
  }

  // The answer is in the language of the question. `language` is the site's: it is used for the
  // error messages, and for a question like "SJPH" that could be in either.
  const answerLanguage = questionLanguage(question) ?? language;

  let guestCharged = false;
  let send: ((event: AskEvent) => void) | undefined;
  try {
    const visitor = await getVisitor();
    meter.tier = visitor.tier;
    const userId = visitor.tier === "guest" ? undefined : visitor.userId;
    const limit =
      visitor.tier === "employee"
        ? ({ ok: true } as const)
        : await checkRateLimit(request, userId ? "ask" : "guest", userId);
    if (!limit.ok && visitor.tier === "guest" && !limit.global) {
      return NextResponse.json(
        {
          error: t.guestLimit(formatResetTime(limit.retryAfter, language)),
          needsAccount: true,
        },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }
    if (!limit.ok) {
      return NextResponse.json(
        { error: t.limit(formatResetTime(limit.retryAfter, language)) },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }

    guestCharged = visitor.tier === "guest";
    log.question = question;

    // An earlier answer costs nothing, so it is given even when the spend cap is reached.
    const cached = await findAnswer(question, answerLanguage);
    meter.cached = cached !== null;
    if (!cached) send = startStream();
    const { answer, results } =
      cached ?? (await findNewAnswer(question, answerLanguage, meter, send!));
    if (!cached) await storeAnswer(question, answerLanguage, { answer, results });
    meter.outcome = answer === null ? "not_found" : "answered";
    log.answer = answer;

    // Keep the answer in the account's history. Failing to save must not lose the answer.
    if (userId && ID.test(id) && ID.test(chatId)) {
      try {
        await saveHistory(userId, { id, chatId, question, answer, results });
      } catch (error) {
        console.error("Saving history failed", error);
      }
    }

    if (send) {
      send({ type: "done", answer, results, logId: log.id });
      return;
    }
    return NextResponse.json({
      bestScore: Math.max(0, ...results.map((r) => r.score)),
      minScore: MIN_SCORE,
      weakScore: WEAK_SCORE,
      answer,
      results,
      logId: log.id,
    });
  } catch (error) {
    meter.outcome = error instanceof SpendCapError ? "capped" : "error";
    log.error = String(error).slice(0, 500);
    if (guestCharged) await refundGuest(request).catch(console.error);
    const busy =
      error instanceof RateLimitError ||
      (error instanceof Anthropic.APIError && error.status === 429);
    if (send) {
      // The status was already sent, so the error is an event.
      const capped = error instanceof SpendCapError;
      if (!capped && !busy) console.error(error);
      send({
        type: "error",
        error: capped
          ? t.capped(formatResetTime(error.retryAfter, language))
          : busy
            ? t.busy
            : t.failed,
      });
      return;
    }
    if (error instanceof SpendCapError) {
      return NextResponse.json(
        { error: t.capped(formatResetTime(error.retryAfter, language)) },
        { status: 503, headers: { "Retry-After": String(error.retryAfter) } },
      );
    }
    if (busy) {
      return NextResponse.json(
        { error: t.busy },
        { status: 429 },
      );
    }
    console.error(error);
    return NextResponse.json(
      { error: t.failed },
      { status: 500 },
    );
  }
}
