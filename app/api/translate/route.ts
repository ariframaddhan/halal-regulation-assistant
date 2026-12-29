import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";
import sources from "@/data/sources.json";
import { getVisitor } from "@/lib/account";
import { checkRateLimit } from "@/lib/rate-limit";
import { translateAnswer, translatePassage, type PassageText } from "@/lib/translate";
import { metered, SpendCapError, type Meter } from "@/lib/usage";

export const maxDuration = 60;

const MAX_PASSAGES = 12;
const MAX_ANSWER = 5000;
const TITLES: Record<string, { title: string }> = sources;

/**
 * Translates what a visitor sees after switching language: the passages with these ids into
 * English, and an answer into `language`. Whatever fails is left out of the response.
 */
export async function POST(request: Request) {
  return metered("translate", (meter) => handle(request, meter));
}

async function handle(request: Request, meter: Meter) {
  let ids: string[] = [];
  let answer = "";
  let language: "id" | "en" = "en";
  try {
    const body = await request.json();
    if (Array.isArray(body.ids)) ids = body.ids.slice(0, MAX_PASSAGES).map(String);
    answer = String(body.answer ?? "");
    if (body.language === "id") language = "id";
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if ((ids.length === 0 && !answer) || answer.length > MAX_ANSWER) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  try {
    const visitor = await getVisitor();
    meter.tier = visitor.tier;
    if (visitor.tier !== "employee") {
      const userId = visitor.tier === "user" ? visitor.userId : undefined;
      const limit = await checkRateLimit(request, "translate", userId);
      if (!limit.ok) {
        return NextResponse.json(
          { error: "Too many requests." },
          { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
        );
      }
    }

    // The text comes from the database, not the browser, so only our documents are translated.
    const rows = ids.length
      ? await neon(process.env.DATABASE_URL!)`
          SELECT id, source, citation, heading, content FROM chunks
          WHERE kind = 'content' AND id = ANY(${ids}::text[])`
      : [];

    // Saved translations are free, so they are still given when the spend cap is reached.
    const failed = (error: unknown) => {
      if (error instanceof SpendCapError) meter.outcome = "capped";
      else console.error("Translation failed", error);
      return null;
    };
    const [translatedAnswer, translated] = await Promise.all([
      answer ? translateAnswer(answer, language).catch(failed) : null,
      Promise.all(
        rows.map((row) =>
          translatePassage({
            title: TITLES[row.source]?.title ?? row.citation,
            heading: row.heading,
            content: row.content,
          }).catch(failed),
        ),
      ),
    ]);

    const passages: Record<string, PassageText> = {};
    rows.forEach((row, i) => {
      const text = translated[i];
      if (text) passages[row.id] = text;
    });
    return NextResponse.json({ answer: translatedAnswer, passages });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}
