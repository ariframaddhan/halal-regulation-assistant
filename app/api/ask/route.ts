import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { getVisitor, saveHistory } from "@/lib/account";
import { generateAnswer } from "@/lib/answer";
import type { Language } from "@/lib/preferences";
import { questionLanguage } from "@/lib/language";
import { checkRateLimit, formatResetTime, refundGuest } from "@/lib/rate-limit";
import { MIN_SCORE, RateLimitError, searchChunks, WEAK_SCORE } from "@/lib/search";
import { translateQuestion } from "@/lib/translate";

export const maxDuration = 30;

const PASSAGES_FOR_ANSWER = 6;
const ID = /^[\w-]{1,40}$/; // ids made by the browser, see lib/history.ts

const messages = {
  id: {
    invalid: "Permintaan tidak valid.",
    length: "Pertanyaan harus 3 sampai 500 karakter.",
    guestLimit: (time: string) =>
      `Tanpa akun, Anda hanya dapat mengajukan 1 pertanyaan per hari. Masuk atau daftar untuk bertanya lagi, atau kembali pada ${time}.`,
    limit: (time: string) => `Terlalu banyak pertanyaan. Coba lagi pada ${time}.`,
    busy: "Layanan sedang sibuk. Coba lagi dalam satu menit.",
    failed: "Terjadi kesalahan. Silakan coba lagi.",
  },
  en: {
    invalid: "Invalid request.",
    length: "The question must be 3 to 500 characters long.",
    guestLimit: (time: string) =>
      `Without an account you can ask 1 question a day. Log in or sign up to ask more, or come back on ${time}.`,
    limit: (time: string) => `Too many questions. Try again on ${time}.`,
    busy: "The service is busy. Try again in a minute.",
    failed: "Something went wrong. Please try again.",
  },
};

export async function POST(request: Request) {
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
  try {
    const visitor = await getVisitor();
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

    // Keep the answer in the account's history. Failing to save must not lose the answer.
    const remember = async (answer: string | null, results: unknown[]) => {
      if (!userId || !ID.test(id) || !ID.test(chatId)) return;
      try {
        await saveHistory(userId, { id, chatId, question, answer, results });
      } catch (error) {
        console.error("Saving history failed", error);
      }
    };

    // The documents are in Indonesian, and so is the best question to search them with.
    const query = answerLanguage === "en" ? await translateQuestion(question) : question;
    const found = await searchChunks(query, PASSAGES_FOR_ANSWER);
    const bestScore = Math.max(0, ...found.map((r) => r.score));
    const results = found.filter((r) => r.score >= MIN_SCORE || r.keyword);
    const base = { bestScore, minScore: MIN_SCORE, weakScore: WEAK_SCORE };

    // Nothing relevant: skip the model entirely (costs nothing).
    if (results.length === 0) {
      await remember(null, []);
      return NextResponse.json({ ...base, answer: null, results: [] });
    }

    const generated = await generateAnswer(question, results, answerLanguage);
    console.log(
      JSON.stringify({
        event: "answer",
        inputTokens: generated.inputTokens,
        outputTokens: generated.outputTokens,
        passages: results.length,
        notFound: generated.notFound,
      }),
    );

    // Claude judged that the passages don't answer the question: show the
    // plain "not found" message and hide the passages.
    if (generated.notFound) {
      await remember(null, []);
      return NextResponse.json({ ...base, answer: null, results: [] });
    }

    await remember(generated.text, results);
    return NextResponse.json({ ...base, answer: generated.text, results });
  } catch (error) {
    if (guestCharged) await refundGuest(request).catch(console.error);
    const busy =
      error instanceof RateLimitError ||
      (error instanceof Anthropic.APIError && error.status === 429);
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