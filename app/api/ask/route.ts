import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { getVisitor, saveHistory } from "@/lib/account";
import { generateAnswer } from "@/lib/answer";
import { checkRateLimit, formatResetTime, refundGuest } from "@/lib/rate-limit";
import { MIN_SCORE, RateLimitError, searchChunks, WEAK_SCORE } from "@/lib/search";

export const maxDuration = 30;

const PASSAGES_FOR_ANSWER = 6;
const ID = /^[\w-]{1,40}$/; // ids made by the browser, see lib/history.ts

export async function POST(request: Request) {
  let question = "";
  let id = "";
  let chatId = "";
  try {
    const body = await request.json();
    question = String(body.question ?? "").trim();
    id = String(body.id ?? "");
    chatId = String(body.chatId ?? "");
  } catch {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }

  if (question.length < 3 || question.length > 500) {
    return NextResponse.json(
      { error: "Pertanyaan harus 3 sampai 500 karakter." },
      { status: 400 },
    );
  }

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
          error: `Tanpa akun, Anda hanya dapat mengajukan 1 pertanyaan per hari. Masuk atau daftar untuk bertanya lagi, atau kembali pada ${formatResetTime(limit.retryAfter)}.`,
          needsAccount: true,
        },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }
    if (!limit.ok) {
      return NextResponse.json(
        { error: `Terlalu banyak pertanyaan. Coba lagi pada ${formatResetTime(limit.retryAfter)}.` },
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

    const found = await searchChunks(question, PASSAGES_FOR_ANSWER);
    const bestScore = Math.max(0, ...found.map((r) => r.score));
    const results = found.filter((r) => r.score >= MIN_SCORE || r.keyword);
    const base = { bestScore, minScore: MIN_SCORE, weakScore: WEAK_SCORE };

    // Nothing relevant: skip the model entirely (costs nothing).
    if (results.length === 0) {
      await remember(null, []);
      return NextResponse.json({ ...base, answer: null, results: [] });
    }

    const generated = await generateAnswer(question, results);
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
        { error: "Layanan sedang sibuk. Coba lagi dalam satu menit." },
        { status: 429 },
      );
    }
    console.error(error);
    return NextResponse.json(
      { error: "Terjadi kesalahan. Silakan coba lagi." },
      { status: 500 },
    );
  }
}