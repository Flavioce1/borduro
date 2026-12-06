/**
 * Optional evaluation against a local model served by Ollama: sends every synthetic scenario with the app's own
 * system prompt and message, then reports latency (time to first words, total), prompt size in tokens, and how
 * well each answer follows the rules (length, numbers, no invented figure, expected content).
 *
 * Usage: npx tsx scripts/coach-eval/run.ts [model] [ollama URL]
 *   e.g. npx tsx scripts/coach-eval/run.ts qwen3:4b http://127.0.0.1:11434
 * Nothing leaves the computer: the scenarios are synthetic and the model runs locally.
 */
import { prepareAnswer } from "../../src/coach/answer";
import { buildMessage, systemPrompt } from "../../src/coach/prompt";
import { checkAnswer, SCENARIOS } from "./scenarios";

const model = process.argv[2] ?? "qwen3:4b";
const baseUrl = (process.argv[3] ?? "http://127.0.0.1:11434").replace(/\/+$/, "");

interface Result {
  name: string;
  firstMs: number;
  totalMs: number;
  promptTokens?: number;
  text: string;
  words: number;
  numbers: number;
  invented: number[];
  expected?: boolean;
}

/** Streams one chat completion; thinking is turned off, as it would only delay the first words. */
async function ask(system: string, user: string): Promise<Omit<Result, "name" | "words" | "numbers" | "invented" | "expected">> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model,
      stream: true,
      think: false,
      options: { temperature: 0.3 },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  /** When each piece arrived, and the length of the text once it had. */
  const arrivals: [number, number][] = [];
  let promptTokens: number | undefined;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
      if (!line) continue;
      const event = JSON.parse(line) as { message?: { content?: string }; done?: boolean; prompt_eval_count?: number };
      const piece = event.message?.content ?? "";
      text += piece;
      if (piece) arrivals.push([performance.now() - t0, text.length]);
      if (event.done) promptTokens = event.prompt_eval_count;
    }
  }
  // Some models think even when asked not to, sometimes without an opening tag: the answer is what follows the
  // last closing tag, and its first words arrive when the text first goes past that point.
  const close = text.lastIndexOf("</think>");
  const start = close === -1 ? 0 : close + "</think>".length;
  const lead = start + (text.slice(start).length - text.slice(start).trimStart().length);
  const firstMs = arrivals.find(([, length]) => length > lead)?.[0] ?? 0;
  return { firstMs, totalMs: performance.now() - t0, promptTokens, text: text.slice(start).trim() };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

async function main() {
  // Warm-up: loads the model so the first scenario is not charged for it.
  await ask("Answer in one word.", "Ready?");
  const results: Result[] = [];
  for (const scenario of SCENARIOS) {
    const prepared = prepareAnswer(scenario.question, { ...scenario.context, nowMs: Date.now() });
    if (prepared.kind !== "ready") throw new Error(`${scenario.name}: refused`);
    const { request } = prepared;
    const answer = await ask(systemPrompt(request.language), buildMessage(request));
    const check = checkAnswer(answer.text, request);
    const result: Result = {
      name: scenario.name,
      ...answer,
      words: check.words,
      numbers: check.numbers.length,
      invented: check.invented,
      ...(scenario.answer && { expected: scenario.answer.test(answer.text) }),
    };
    results.push(result);
    console.log(`\n${scenario.name}\n  ${answer.text}`);
    console.log(
      `  first words ${Math.round(answer.firstMs)} ms · total ${Math.round(answer.totalMs)} ms · prompt ${answer.promptTokens ?? "?"} tokens · ` +
        `${check.words} words · ${check.numbers.length} numbers${check.invented.length ? ` · INVENTED ${check.invented.join(", ")}` : ""}` +
        `${result.expected === undefined ? "" : result.expected ? " · expected content" : " · MISSING expected content"}`,
    );
  }
  const n = results.length;
  const count = (test: (r: Result) => boolean) => results.filter(test).length;
  const withExpectation = results.filter((r) => r.expected !== undefined);
  console.log(`\nModel ${model}, ${n} scenarios`);
  console.log(`  first words: median ${Math.round(median(results.map((r) => r.firstMs)))} ms, worst ${Math.round(Math.max(...results.map((r) => r.firstMs)))} ms`);
  console.log(`  total: median ${Math.round(median(results.map((r) => r.totalMs)))} ms`);
  console.log(`  prompt tokens: median ${median(results.map((r) => r.promptTokens ?? 0))}, max ${Math.max(...results.map((r) => r.promptTokens ?? 0))}`);
  console.log(`  at most 35 words: ${count((r) => r.words <= 35)}/${n}`);
  console.log(`  at most 2 numbers: ${count((r) => r.numbers <= 2)}/${n}`);
  console.log(`  no invented number: ${count((r) => r.invented.length === 0)}/${n}`);
  console.log(`  expected content: ${withExpectation.filter((r) => r.expected).length}/${withExpectation.length}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
