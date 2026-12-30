import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { RateLimitError } from "@/lib/search";
import { SpendCapError } from "@/lib/usage";

/** Errors are codes; components/Evaluation.tsx has the texts. */
export const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

export function failed(error: unknown) {
  if (error instanceof SpendCapError) return refuse("capped", 503);
  if (
    error instanceof RateLimitError ||
    (error instanceof Anthropic.APIError && error.status === 429)
  ) {
    return refuse("busy", 429);
  }
  console.error(error);
  return refuse("failed", 500);
}
