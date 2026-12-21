import fs from "node:fs";
import type { Llm } from "../src/coach/coach";
import { AnthropicLlm } from "./anthropicLlm";
import { createCoachServer } from "./app";
import { DEV_TOKEN, readConfig } from "./config";

// Secrets live in server/.env (never committed). See server/.env.example.
if (fs.existsSync("server/.env")) process.loadEnvFile("server/.env");

// --fake: simulated model (no paid calls), to test the app without a key.
const fake = process.argv.includes("--fake");
const { apiKey, tokens, host, port, model, perHour } = (() => {
  try {
    return readConfig(process.env, fake);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
})();

if (!fake && tokens.has(DEV_TOKEN)) {
  console.warn(`Warning: COACH_TOKENS holds "${DEV_TOKEN}", which is public. Do not put this server behind a public address.`);
}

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
