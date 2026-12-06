import fs from "node:fs";
import type { Llm } from "../src/coach/coach";
import { AnthropicLlm } from "./anthropicLlm";
import { createCoachServer } from "./app";
import { SubscriptionStore } from "./subscriptions";

// Les secrets sont dans server/.env (jamais commite). Voir server/.env.example.
if (fs.existsSync("server/.env")) process.loadEnvFile("server/.env");

// Option --fake : modele simule (aucun appel payant), pour tester l'application sans cle.
const fake = process.argv.includes("--fake");
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey && !fake) {
  console.error("ANTHROPIC_API_KEY manquante : copie server/.env.example en server/.env et remplis-la.");
  process.exit(1);
}
const tokens = new Set((process.env.COACH_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean));
if (fake && tokens.size === 0) tokens.add("jeton-de-dev");
const subscribersFile = process.env.COACH_SUBSCRIBERS_FILE;
if (tokens.size === 0 && !subscribersFile) {
  console.error("COACH_TOKENS vide : ajoute au moins un jeton d'abonne ou COACH_SUBSCRIBERS_FILE.");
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
const subscriptions = new SubscriptionStore({
  staticTokens: tokens,
  file: subscribersFile,
  defaultPerHour: perHour,
});

createCoachServer({
  llm,
  subscriptions,
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY,
    priceId: process.env.STRIPE_PRICE_ID,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    publicUrl: process.env.PUBLIC_URL,
  },
  perHour,
  log: (l) => console.log(new Date().toISOString(), l),
}).listen(port, host, () =>
  console.log(`Serveur coach sur http://${host}:${port} (modele ${fake ? "simule" : model})`),
);
