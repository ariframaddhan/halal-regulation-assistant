import { NextResponse } from "next/server";
import { isOwner } from "@/lib/account";
import { questionsLeft, startRun } from "@/lib/evaluation";
import { metered } from "@/lib/usage";
import { failed, refuse } from "./errors";

/** Starts a run. The page then evaluates its questions one by one, see [id]/route.ts. */
export async function POST() {
  try {
    if (!(await isOwner())) return refuse("forbidden", 403);
    const id = await metered("evaluate", startRun);
    return NextResponse.json({ id, questions: await questionsLeft(id) });
  } catch (error) {
    return failed(error);
  }
}
