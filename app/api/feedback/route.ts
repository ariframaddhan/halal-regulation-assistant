import { NextResponse } from "next/server";
import { rateAnswer } from "@/lib/question-log";

const LOG_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Saves whether an answer was useful. Only the visitor who got the answer knows its random
 * `logId`, so guests can rate too and nobody can rate the answers of others.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const logId = body?.logId;
  const useful = body?.useful;
  if (typeof logId !== "string" || !LOG_ID.test(logId) || typeof useful !== "boolean") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  try {
    const saved = await rateAnswer(logId, useful);
    return saved
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    console.error("Saving a rating failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
