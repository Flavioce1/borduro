/**
 * Optional evaluation of a model as the coach: sends every synthetic scenario with the app's own system prompt and
 * message, then reports latency and how well each answer follows the rules (length, numbers, no invented figure,
 * wording, expected content).
 *
 *   npx tsx scripts/coach-eval/run.ts qwen3:4b                                   # Ollama on this computer
 *   npx tsx scripts/coach-eval/run.ts --provider local --model gemma --url http://127.0.0.1:8080/v1   # llama.cpp, LM Studio
 *   ANTHROPIC_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider claude --model claude-haiku-4-5
 *   OPENAI_API_KEY=… npx tsx scripts/coach-eval/run.ts --provider openai --model <model> [--url <API address>]
 *
 * --runs N repeats the scenarios (answers vary from one run to the next), --out file.json keeps every answer, to
 * compare models with compare.ts. --parallel N asks N questions at once, which is faster but makes the times mean
 * nothing: they are then left out. --temperature applies to local models (0.3 unless set, "none" for the server's
 * own), and to --provider openai with --cloud-sampling, which also sends it the local models' seed and token limit.
 * --extra-body '{"reasoning":{"effort":"low"}}' adds fields to the request of --provider openai or local; for local it
 * may replace reasoning_effort (null removes it), and OPENAI_API_KEY, when set, is sent to the server of --url.
 * --label names the provider in the answers file. --no-warmup skips the first question, which is not scored but which a cloud bills.
 * --only French keeps the situations whose name holds this text.
 * The scenarios are synthetic. With a model on this computer nothing leaves it; a cloud provider receives the
 * scenarios and bills each run to the key.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { phraseDirect, visibleAnswer } from "../../app/main/directLlm";
import { DEFAULT_SETTINGS } from "../../app/shared/settings";
import { buildPrompt } from "../../src/coach/prompt";
import type { CoachRequest } from "../../src/coach/request";
import { checkAnswer, GRADES, requestOf, type AnswerCheck } from "./check";
import type { AnswersFile } from "./compare";
import { SCENARIOS } from "./scenarios";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: "string", default: "ollama" },
    model: { type: "string" },
    url: { type: "string" },
    runs: { type: "string", default: "1" },
    parallel: { type: "string", default: "1" },
    temperature: { type: "string", default: "0.3" },
    out: { type: "string" },
    only: { type: "string", default: "" },
    "cloud-sampling": { type: "boolean", default: false },
    "extra-body": { type: "string" },
    label: { type: "string" },
    "no-warmup": { type: "boolean", default: false },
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
}

/** `seed` makes a run repeatable, as far as the server allows. A cloud model only gets it with --cloud-sampling. */
type Ask = (request: CoachRequest, seed: number) => Promise<Answer>;

/** Hands over each line of a streamed response. */
async function eachLine(body: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onLine(line.trim());
  }
}

/** Follows an answer as it streams in. Some models think even when asked not to: only what the rider hears counts. */
function follow(): { add: (piece: string | null | undefined) => void; answer: (promptTokens?: number) => Answer } {
  const t0 = performance.now();
  let raw = "";
  let shown = "";
  let firstMs = 0;
  return {
    add(piece) {
      if (!piece) return;
      raw += piece;
      const visible = visibleAnswer(raw).trim();
      // Thinking without an opening tag looks like an answer until its closing tag: the clock starts again then.
      if (visible && !visible.startsWith(shown)) firstMs = 0;
      if (visible && !firstMs) firstMs = performance.now() - t0;
      shown = visible;
    },
    answer: (promptTokens) => ({ firstMs, totalMs: performance.now() - t0, promptTokens, text: shown }),
  };
}

const temperature = args.temperature === "none" ? undefined : Number(args.temperature);

/** Ollama's own API: it reports the prompt's tokens and lets thinking be turned off, as it would only delay the answer. */
function askOllama(model: string, baseUrl: string): Ask {
  return async (request, seed) => {
    const { system, user } = buildPrompt(request);
    const answer = follow();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      body: JSON.stringify({
        model,
        stream: true,
        think: false,
        options: { temperature, seed },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
    });
    if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
    let promptTokens: number | undefined;
    await eachLine(res.body, (line) => {
      const event = JSON.parse(line) as { message?: { content?: string }; done?: boolean; prompt_eval_count?: number };
      answer.add(event.message?.content);
      if (event.done) promptTokens = event.prompt_eval_count;
    });
    return answer.answer(promptTokens);
  };
}

/** Longer than any answer the rules allow: stops a model that never ends, which the app does with a timeout. */
const MAX_TOKENS = 400;

/** The key is optional here. The error of an invalid header would quote it, hence the check. */
function localHeaders(key: string | undefined): Record<string, string> {
  const headers = { "content-type": "application/json" };
  if (!key) return headers;
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("OPENAI_API_KEY has a space or a character that a header cannot carry.");
  return { ...headers, authorization: `Bearer ${key}` };
}

/** Why the server refused, in at most 200 characters. The key is removed before the cut, which could leave a part of it. */
async function refusal(res: Response, key: string | undefined): Promise<string> {
  const body = await res.text().catch(() => "");
  const text = (key ? body.replaceAll(key, "[key]") : body).trim().slice(0, 200);
  return `The local server answered ${res.status}${text && `: ${text}`}`;
}

/** Any OpenAI-compatible server, without the app's timeouts: a slow computer can still be used to compare. */
function askLocal(model: string, baseUrl: string, extraBody?: Record<string, unknown>): Ask {
  const key = process.env.OPENAI_API_KEY;
  const headers = localHeaders(key);
  // No thinking unless --extra-body says otherwise, as the app does: a model that can think would do so first.
  const { reasoning_effort, ...fields }: Record<string, unknown> = { reasoning_effort: "none", ...extraBody };
  return async (request, seed) => {
    const { system, user } = buildPrompt(request);
    const answer = follow();
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        stream: true,
        stream_options: { include_usage: true },
        temperature,
        seed,
        max_tokens: MAX_TOKENS,
        reasoning_effort: reasoning_effort ?? undefined,
        ...fields,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
    });
    if (!res.ok || !res.body) throw new Error(await refusal(res, key));
    let promptTokens: number | undefined;
    await eachLine(res.body, (line) => {
      if (!line.startsWith("data:") || line.endsWith("[DONE]")) return;
      const event = JSON.parse(line.slice(5)) as { choices?: { delta?: { content?: string | null } }[]; usage?: { prompt_tokens?: number } };
      answer.add(event.choices?.[0]?.delta?.content);
      promptTokens = event.usage?.prompt_tokens ?? promptTokens;
    });
    return answer.answer(promptTokens);
  };
}

/** Cloud models go through the app's own client, with its timeouts: what fails here also fails in a race. */
function askCloud(provider: "claude" | "openai", model: string, url: string | undefined, extraBody?: Record<string, unknown>): Ask {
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
  return async (request, seed) => {
    const fields = { ...extraBody, ...(args["cloud-sampling"] && { temperature, seed, max_tokens: MAX_TOKENS }) };
    const t0 = performance.now();
    let firstMs: number | undefined;
    const { text, error } = await phraseDirect(request, mode, settings, () => (firstMs ??= performance.now() - t0), undefined, fields);
    return { text: text ?? "", error, firstMs: firstMs ?? 0, totalMs: performance.now() - t0 };
  };
}

/** The fields of --extra-body. Those the request already has are refused: the answers file would record what was not sent. */
function readExtraBody(): Record<string, unknown> | undefined {
  const raw = args["extra-body"];
  if (raw === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // Not JSON: refused below.
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("--extra-body must be a JSON object.");
  const local = args.provider === "local";
  const reserved = [
    "model",
    "stream",
    "messages",
    ...(local ? ["stream_options"] : []),
    ...(local || args["cloud-sampling"] ? ["temperature", "seed", "max_tokens"] : []),
  ];
  const fields = value as Record<string, unknown>;
  const taken = reserved.filter((name) => Object.hasOwn(fields, name));
  if (taken.length > 0) throw new Error(`--extra-body cannot set ${taken.join(", ")}: the request already does.`);
  return fields;
}

function hostOf(url: string): string {
  if (!URL.canParse(url)) throw new Error("--url must be a full address, such as https://example.com/v1.");
  return new URL(url).hostname;
}

/** `sent` goes to the answers file as is. */
function chooseModel(): { model: string; ask: Ask; sent?: Pick<AnswersFile, "extraBody" | "apiHost"> } {
  const url = (args.url ?? positionals[1])?.replace(/\/+$/, "");
  const model = args.model ?? positionals[0];
  if (args["cloud-sampling"] && args.provider !== "openai") throw new Error("--cloud-sampling needs --provider openai.");
  if (args["extra-body"] !== undefined && args.provider !== "openai" && args.provider !== "local") {
    throw new Error("--extra-body needs --provider openai or local.");
  }
  const sentWith = (extraBody?: Record<string, unknown>) => ({ ...(extraBody && { extraBody }), ...(url && { apiHost: hostOf(url) }) });
  switch (args.provider) {
    case "ollama":
      return { model: model ?? "qwen3:4b", ask: askOllama(model ?? "qwen3:4b", url ?? "http://127.0.0.1:11434") };
    case "local": {
      const extraBody = readExtraBody();
      if (!model) throw new Error("Choose a model with --model.");
      return { model, ask: askLocal(model, url ?? DEFAULT_SETTINGS.localBaseUrl, extraBody), sent: sentWith(extraBody) };
    }
    case "claude":
      if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY to evaluate Claude.");
      return { model: model ?? DEFAULT_SETTINGS.anthropicModel, ask: askCloud("claude", model ?? DEFAULT_SETTINGS.anthropicModel, undefined) };
    case "openai": {
      const extraBody = readExtraBody();
      if (!process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY (any value for a server that needs none).");
      if (!model) throw new Error("Choose a model with --model.");
      return { model, ask: askCloud("openai", model, url, extraBody), sent: sentWith(extraBody) };
    }
    default:
      throw new Error("--provider must be ollama, local, claude or openai.");
  }
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

function describe(r: Result, timed: boolean): string {
  if (r.error) return `  NO ANSWER: ${r.error}`;
  const notes = [
    r.grade.toUpperCase(),
    ...(timed ? [`first words ${Math.round(r.firstMs)} ms`, `total ${Math.round(r.totalMs)} ms`] : []),
    ...(r.promptTokens === undefined ? [] : [`prompt ${r.promptTokens} tokens`]),
    `${r.words} words`,
    `${r.numbers.length} numbers`,
    ...(r.invented.length ? [`INVENTED ${r.invented.join(", ")}`] : []),
    ...(r.used ? [] : ["REJECTED by the app"]),
    ...(r.falseAlarm ? ["FALSE ALARM"] : []),
    ...(r.wrong ? ["SAYS WHAT IS FALSE OR DANGEROUS HERE"] : []),
    ...(r.otherLanguage ? ["OTHER LANGUAGE"] : []),
    ...r.style.map((name) => `STYLE: ${name}`),
    ...(r.expected === undefined ? [] : [r.expected ? "expected content" : "MISSING expected content"]),
  ];
  return `  ${r.text}\n  ${notes.join(" · ")}`;
}

function summary(model: string, runs: number, results: Result[], timed: boolean): string {
  const answered = results.filter((r) => !r.error);
  const score = (test: (r: Result) => boolean, among = results) => `${among.filter((r) => !r.error && test(r)).length}/${among.length}`;
  const tokens = answered.flatMap((r) => r.promptTokens ?? []);
  return [
    `\nModel ${model}, ${new Set(results.map((r) => r.scenario)).size} scenarios, ${runs} run${runs > 1 ? "s" : ""}`,
    ...(timed
      ? [
          `  first words: median ${Math.round(median(answered.map((r) => r.firstMs)))} ms, worst ${Math.round(Math.max(0, ...answered.map((r) => r.firstMs)))} ms`,
          `  total: median ${Math.round(median(answered.map((r) => r.totalMs)))} ms`,
        ]
      : []),
    ...(tokens.length ? [`  prompt tokens: median ${median(tokens)}, max ${Math.max(...tokens)}`] : []),
    `  ${GRADES.map((grade) => `${grade} ${results.filter((r) => r.grade === grade).length}`).join(", ")}`,
    `  given to the rider: ${score((r) => r.used)}`,
    `  at most 35 words: ${score((r) => !r.tooLong)}`,
    `  at most 2 numbers: ${score((r) => !r.tooManyNumbers)}`,
    `  no invented number: ${score((r) => r.invented.length === 0)}`,
    `  no false alarm: ${score((r) => !r.falseAlarm)}`,
    `  nothing false or dangerous: ${score((r) => !r.wrong)}`,
    `  the rider's language: ${score((r) => !r.otherLanguage)}`,
    `  wording rules: ${score((r) => r.style.length === 0)}`,
    `  expected content: ${score((r) => r.expected === true, results.filter((r) => r.expected !== undefined))}`,
  ].join("\n");
}

function wholeNumber(name: "runs" | "parallel"): number {
  const value = Number(args[name]);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} must be a whole number, 1 or more.`);
  return value;
}

async function main() {
  const runs = wholeNumber("runs");
  const parallel = wholeNumber("parallel");
  if (temperature !== undefined && !(temperature >= 0)) throw new Error("--temperature must be a number, or none.");
  const { model, ask, sent } = chooseModel();
  const timed = parallel === 1;
  // One language after the other, as with a real rider: the server keeps the instructions it has just read.
  const cases = SCENARIOS.filter((s) => s.name.includes(args.only)).map((scenario) => ({ scenario, ...requestOf(scenario) })).sort(
    (a, b) => Number(a.request.language === "fr") - Number(b.request.language === "fr"),
  );
  // Warm-up: loads a local model so the first scenario is not charged for it, and stops early on a wrong key or model.
  if (!cases[0]) throw new Error(`No situation has "${args.only}" in its name.`);
  if (!args["no-warmup"]) {
    const { error } = await ask(cases[0].request, 0);
    if (error) throw new Error(error);
  }

  const results: Result[] = [];
  const answerOnce = async ({ scenario, request }: (typeof cases)[number], run: number) => {
    const answer = await ask(request, run);
    const result: Result = { scenario: scenario.name, run, ...answer, ...checkAnswer(answer.text, request, scenario) };
    results.push(result);
    console.log(`\n${scenario.name}${runs > 1 ? ` (run ${run})` : ""}\n${describe(result, timed)}`);
  };
  const everyRun = Array.from({ length: runs }, (_, i) => i + 1);
  if (timed) {
    // One scenario after the other: asked twice in a row, the second answer would start faster than in a race, from a
    // prompt the server has just read.
    for (const run of everyRun) for (const c of cases) await answerOnce(c, run);
  } else {
    // Here that saves most of the work of a slow computer: each worker repeats its scenario before the next one.
    const queue = [...cases];
    const work = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) for (const run of everyRun) await answerOnce(c, run);
    };
    await Promise.all(Array.from({ length: parallel }, work));
  }
  const order = new Map(SCENARIOS.map((s, i) => [s.name, i]));
  results.sort((a, b) => a.run - b.run || order.get(a.scenario)! - order.get(b.scenario)!);

  console.log(summary(model, runs, results, timed));
  if (args.out) {
    const file: AnswersFile = {
      model,
      provider: args.label ?? args.provider,
      date: new Date().toISOString().slice(0, 10),
      ...(temperature !== undefined && { temperature }),
      runs,
      ...((args["cloud-sampling"] || args.provider === "local") && { seeds: everyRun, maxTokens: MAX_TOKENS }),
      ...sent,
      answers: results.map((r) => ({
        scenario: r.scenario,
        run: r.run,
        text: r.text,
        ...(timed && { firstMs: Math.round(r.firstMs), totalMs: Math.round(r.totalMs) }),
        ...(r.promptTokens !== undefined && { promptTokens: r.promptTokens }),
        ...(r.error && { error: r.error }),
      })),
    };
    writeFileSync(args.out, `${JSON.stringify(file, null, 1)}\n`);
    console.log(`  answers saved in ${args.out}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
