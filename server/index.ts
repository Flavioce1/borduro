import fs from "node:fs";
import type { Llm } from "../src/coach/coach";
import { AnthropicLlm } from "./anthropicLlm";
import { createCoachServer } from "./app";

// Secrets live in server/.env (never committed). See server/.env.example.
if (fs.existsSync("server/.env")) process.loadEnvFile("server/.env");

// --fake: simulated model (no paid calls), to test the app without a key.
const fake = process.argv.includes("--fake");
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey && !fake) {
  console.error("ANTHROPIC_API_KEY is missing: copy server/.env.example to server/.env and fill it in.");
  process.exit(1);
}
const tokens = new Set((process.env.COACH_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean));
if (fake && tokens.size === 0) tokens.add("dev-token");
if (tokens.size === 0) {
  console.error("COACH_TOKENS is empty: add at least one access token to server/.env.");
  process.exit(1);
}
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);
const model = process.env.COACH_MODEL ?? "claude-haiku-4-5-20251001";
const perHour = Number(process.env.COACH_PER_HOUR ?? 120);

const fakeLlm: Llm = {
  async complete({ user }) {
    await new Promise((r) => setTimeout(r, 350));
    return `[simulation] ${user.split("\n")[1] ?? ""}`;
  },
  async completeStream({ user }, onDelta) {
    const text = `[simulation] ${user.split("\n")[1] ?? ""}`;
    for (const part of text.split(" ")) {
      await new Promise((r) => setTimeout(r, 40));
      onDelta(`${part} `);
    }
    return text;
  },
};
const llm = fake || !apiKey ? fakeLlm : new AnthropicLlm(apiKey, model);

createCoachServer({
  llm,
  tokens,
  perHour,
  log: (l) => console.log(new Date().toISOString(), l),
}).listen(port, host, () =>
  console.log(`Coach server on http://${host}:${port} (model: ${fake ? "simulated" : model})`),
);
