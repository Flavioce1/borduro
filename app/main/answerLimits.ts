/**
 * Limits on what a model or a coach server may send back. The coach is asked for 35 words: an answer that never ends
 * must not fill the memory, freeze the app or be read aloud for minutes. The computed answer is used instead.
 */

/** Longest answer shown and spoken, about ten times what the prompt asks for. */
export const MAX_ANSWER_CHARS = 2000;

export class AnswerTooLong extends Error {
  constructor() {
    super("Answer too long");
  }
}

/** The same body, which fails once more than `maxBytes` came in. */
export function limitBytes(body: ReadableStream<Uint8Array>, maxBytes: number): ReadableStream<Uint8Array> {
  let received = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) controller.error(new AnswerTooLong());
        else controller.enqueue(chunk);
      },
    }),
  );
}

/** `res.json()` with a limit on the size of the body. */
export async function limitedJson(res: Response, maxBytes: number): Promise<unknown> {
  return res.body ? new Response(limitBytes(res.body, maxBytes)).json() : res.json();
}
