import type { Result } from "@/lib/history";

// What /api/ask sends while it works on a new answer: one JSON object per line.
// Saved answers and refused questions come as ordinary JSON instead.

/** searching: finding passages. reading: a model picks the best. writing: the answer is on its way. */
export type Stage = "searching" | "reading" | "writing";

export type AskEvent =
  | { type: "stage"; stage: Stage; passages?: number }
  | { type: "results"; results: Result[] } // before the first text, so that its citations work
  | { type: "text"; text: string } // the next piece of the answer
  | { type: "done"; answer: string | null; results: Result[]; logId: string } // replaces everything before it
  | { type: "error"; error: string };

export const EVENT_STREAM = "application/x-ndjson";

/** A response that stays open. Sending to a visitor who has left does nothing. */
export function eventStream() {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      open = false;
    },
  });
  return {
    response: () =>
      new Response(body, {
        headers: {
          "Content-Type": `${EVENT_STREAM}; charset=utf-8`,
          // Keeps servers in between from holding back the pieces.
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      }),
    send(event: AskEvent) {
      if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    },
    close() {
      if (open) controller.close();
      open = false;
    },
  };
}

/** The events of a response, in the groups they arrive in. */
export async function* readEvents(response: Response): AsyncGenerator<AskEvent[]> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = lines.pop()!; // a line that is not complete yet
    if (lines.length > 0) yield lines.map((line) => JSON.parse(line) as AskEvent);
  }
}
