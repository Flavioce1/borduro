/**
 * Optional evaluation of a model as the coach: sends every synthetic scenario with the app's own system prompt and
 * message, then reports latency and how well each answer follows the rules (length, numbers, no invented figure,
 * wording, expected content).
 *
 *   npx tsx scripts/coach-eval/run.ts qwen3:4b                                   # Ollama on this computer
 *   ANTHROPIC_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider claude --model claude-haiku-4-5
 *   OPENAI_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider openai --model <model> [--url <API address>]
 *
 * --runs N repeats the scenarios (answers vary from one run to the next), --out file.json keeps every answer.
 * The scenarios are synthetic. With Ollama nothing leaves the computer; a cloud provider receives the scenarios and
 * bills each run to the key.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { phraseDirect } from "../../app/main/directLlm";
import { DEFAULT_SETTINGS } from "../../app/shared/settings";
import { prepareAnswer } from "../../src/coach/answer";
import { buildPrompt } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import { checkAnswer, type AnswerCheck } from "./check";
import { SCENARIOS } from "./scenarios";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: "string", default: "ollama" },
    model: { type: "string" },
    url: { type: "string" },
    runs: { type: "string", default: "1" },
    out: { type: "string" },
  },
});

interface Answer {
  text: string;
  firstMs: number;
  totalMs: number;
  promptTokens?: number;
  /** The model gave no answer: the app would use the computed one. */
  error?: string;
}

interface Result extends Answer, AnswerCheck {
  scenario: string;
  run: number;
  /** Whether the answer holds what the scenario expects, when it expects something. */
  expected?: boolean;
}

type Ask = (request: CoachRequest) => Promise<Answer>;

/** Ollama's own API: it reports the prompt's tokens and lets thinking be turned off, as it would only delay the answer. */
function askOllama(model: string, baseUrl: string): Ask {
  return async (request) => {
    const { system, user } = buildPrompt(request);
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
  };
}

/** Cloud models go through the app's own client, with its timeouts: what fails here also fails in a race. */
function askCloud(provider: "claude" | "openai", model: string, url: string | undefined): Ask {
  const mode = provider === "claude" ? "anthropic" : "openai";
  const settings = {
    ...DEFAULT_SETTINGS,
    aiMode: mode,
    anthropicKey: process.env.ANTHROPIC_API_KEY ?? "",
    anthropicModel: model,
    openaiKey: process.env.OPENAI_API_KEY ?? "",
    openaiModel: model,
    ...(url && { openaiBaseUrl: url }),
  } as const;
  return async (request) => {
    const t0 = performance.now();
    let firstMs: number | undefined;
    const { text, error } = await phraseDirect(request, mode, settings, () => (firstMs ??= performance.now() - t0));
    return { text: text ?? "", error, firstMs: firstMs ?? 0, totalMs: performance.now() - t0 };
  };
}

function chooseModel(): { model: string; ask: Ask } {
  const url = (args.url ?? positionals[1])?.replace(/\/+$/, "");
  const model = args.model ?? positionals[0];
  switch (args.provider) {
    case "ollama":
      return { model: model ?? "qwen3:4b", ask: askOllama(model ?? "qwen3:4b", url ?? "http://127.0.0.1:11434") };
    case "claude":
      if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY to evaluate Claude.");
      return { model: model ?? DEFAULT_SETTINGS.anthropicModel, ask: askCloud("claude", model ?? DEFAULT_SETTINGS.anthropicModel, undefined) };
    case "openai":
      if (!process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY (any value for a server that needs none).");
      if (!model) throw new Error("Choose a model with --model.");
      return { model, ask: askCloud("openai", model, url) };
    default:
      throw new Error("--provider must be ollama, claude or openai.");
  }
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

function describe(r: Result): string {
  if (r.error) return `  NO ANSWER: ${r.error}`;
  const notes = [
    `first words ${Math.round(r.firstMs)} ms`,
    `total ${Math.round(r.totalMs)} ms`,
    ...(r.promptTokens === undefined ? [] : [`prompt ${r.promptTokens} tokens`]),
    `${r.words} words`,
    `${r.numbers.length} numbers`,
    ...(r.invented.length ? [`INVENTED ${r.invented.join(", ")}`] : []),
    ...(r.used ? [] : ["REJECTED by the app"]),
    ...(r.falseAlarm ? ["FALSE ALARM"] : []),
    ...r.style.map((name) => `STYLE: ${name}`),
    ...(r.expected === undefined ? [] : [r.expected ? "expected content" : "MISSING expected content"]),
  ];
  return `  ${r.text}\n  ${notes.join(" · ")}`;
}

function summary(model: string, runs: number, results: Result[]): string {
  const answered = results.filter((r) => !r.error);
  const score = (test: (r: Result) => boolean, among = results) => `${among.filter((r) => !r.error && test(r)).length}/${among.length}`;
  const tokens = answered.flatMap((r) => r.promptTokens ?? []);
  return [
    `\nModel ${model}, ${SCENARIOS.length} scenarios, ${runs} run${runs > 1 ? "s" : ""}`,
    `  first words: median ${Math.round(median(answered.map((r) => r.firstMs)))} ms, worst ${Math.round(Math.max(0, ...answered.map((r) => r.firstMs)))} ms`,
    `  total: median ${Math.round(median(answered.map((r) => r.totalMs)))} ms`,
    ...(tokens.length ? [`  prompt tokens: median ${median(tokens)}, max ${Math.max(...tokens)}`] : []),
    `  given to the rider: ${score((r) => r.used)}`,
    `  at most 35 words: ${score((r) => !r.tooLong)}`,
    `  at most 2 numbers: ${score((r) => !r.tooManyNumbers)}`,
    `  no invented number: ${score((r) => r.invented.length === 0)}`,
    `  no false alarm: ${score((r) => !r.falseAlarm)}`,
    `  wording rules: ${score((r) => r.style.length === 0)}`,
    `  expected content: ${score((r) => r.expected === true, results.filter((r) => r.expected !== undefined))}`,
  ].join("\n");
}

async function main() {
  const runs = Number(args.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs must be a whole number, 1 or more.");
  const { model, ask } = chooseModel();
  const cases = SCENARIOS.map((scenario) => {
    const prepared = prepareAnswer(scenario.question, { ...scenario.context, nowMs: Date.now() });
    if (prepared.kind !== "ready") throw new Error(`${scenario.name}: refused`);
    return { scenario, request: prepared.request };
  });
  // Warm-up: loads a local model so the first scenario is not charged for it, and stops early on a wrong key or model.
  const { error } = await ask(cases[0]!.request);
  if (error) throw new Error(error);

  const results: Result[] = [];
  for (let run = 1; run <= runs; run++) {
    for (const { scenario, request } of cases) {
      const answer = await ask(request);
      // The expectation is judged even without an answer: the model then missed it.
      const expected = scenario.answer?.test(answer.text);
      const result: Result = {
        scenario: scenario.name,
        run,
        ...answer,
        ...checkAnswer(answer.text, request),
        ...(expected !== undefined && { expected }),
      };
      results.push(result);
      console.log(`\n${scenario.name}${runs > 1 ? ` (run ${run})` : ""}\n${describe(result)}`);
    }
  }
  console.log(summary(model, runs, results));
  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify({ model, provider: args.provider, date: new Date().toISOString(), runs, results }, null, 2)}\n`);
    console.log(`  answers saved in ${args.out}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
