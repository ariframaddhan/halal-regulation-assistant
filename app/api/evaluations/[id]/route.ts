import { NextResponse } from "next/server";
import { isOwner } from "@/lib/account";
import { evaluate, findReference, questionsLeft, saveResult } from "@/lib/evaluation";
import { metered, SpendCapError } from "@/lib/usage";
import { failed, refuse } from "../errors";

export const maxDuration = 60;

type Context = { params: Promise<{ id: string }> };

/** The questions this run still has to evaluate, to continue one that was interrupted. */
export async function GET(_request: Request, { params }: Context) {
  try {
    if (!(await isOwner())) return refuse("forbidden", 403);
    const id = Number((await params).id);
    const questions = Number.isInteger(id) ? await questionsLeft(id) : null;
    return questions ? NextResponse.json({ id, questions }) : refuse("invalid", 404);
  } catch (error) {
    return failed(error);
  }
}

/** Evaluates one question of the run and saves its scores. */
export async function POST(request: Request, { params }: Context) {
  try {
    if (!(await isOwner())) return refuse("forbidden", 403);
    const id = Number((await params).id);
    const body = await request.json().catch(() => null);
    const reference = findReference(String(body?.question ?? ""));
    if (!Number.isInteger(id) || !reference) return refuse("invalid", 400);
    // A question that already has a result is not paid for again.
    const left = await questionsLeft(id);
    if (!left) return refuse("invalid", 404);
    if (!left.includes(reference.question)) return NextResponse.json({ ok: true });

    await metered("evaluate", async (meter) => {
      try {
        const result = await evaluate(reference, meter);
        await saveResult(id, result);
        meter.outcome = result.detail.answer === null ? "not_found" : "answered";
      } catch (error) {
        meter.outcome = error instanceof SpendCapError ? "capped" : "error";
        throw error;
      }
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failed(error);
  }
}
