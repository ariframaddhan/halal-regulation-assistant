import { NextResponse } from "next/server";
import { checkRateLimit, formatResetTime } from "@/lib/rate-limit";
import { MIN_SCORE, RateLimitError, searchChunks } from "@/lib/search";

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
    const limit = await checkRateLimit(request);
    if (!limit.ok) {
      return NextResponse.json(
        { error: `Terlalu banyak pencarian. Coba lagi pada ${formatResetTime(limit.retryAfter)}.` },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
      );
    }

    const results = await searchChunks(question);
    return NextResponse.json({ results, minScore: MIN_SCORE });
  } catch (error) {
    if (error instanceof RateLimitError) {
      return NextResponse.json(
        { error: "Layanan sedang sibuk. Coba lagi dalam satu menit." },
        { status: 429 },
      );
    }
    console.error(error);
    return NextResponse.json(
      { error: "Pencarian gagal. Silakan coba lagi." },
      { status: 500 },
    );
  }
}