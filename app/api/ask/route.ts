import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { generateAnswer } from "@/lib/answer";
import { checkRateLimit } from "@/lib/rate-limit";
import { MIN_SCORE, RateLimitError, searchChunks, WEAK_SCORE } from "@/lib/search";

export const maxDuration = 30;

const PASSAGES_FOR_ANSWER = 6;

export async function POST(request: Request) {
  let question = "";
  try {
    const body = await request.json();
    question = String(body.question ?? "").trim();
  } catch {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }

  if (question.length < 3 || question.length > 500) {
    return NextResponse.json(
      { error: "Pertanyaan harus 3 sampai 500 karakter." },
      { status: 400 },
    );
  }

  try {
    const limit = await checkRateLimit(request, "ask");
    if (!limit.ok) {
      return NextResponse.json(
        { error: `Terlalu banyak pertanyaan. Coba lagi dalam ${limit.retryAfter} detik.` },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }

    const found = await searchChunks(question, PASSAGES_FOR_ANSWER);
    const bestScore = Math.max(0, ...found.map((r) => r.score));
    const results = found.filter((r) => r.score >= MIN_SCORE || r.keyword);
    const base = { bestScore, minScore: MIN_SCORE, weakScore: WEAK_SCORE };

    // Nothing relevant: skip the model entirely (costs nothing).
    if (results.length === 0) {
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
        return NextResponse.json({ ...base, answer: null, results: [] });
      }

      return NextResponse.json({ ...base, answer: generated.text, results });
  } catch (error) {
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