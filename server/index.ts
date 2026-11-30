import fs from "node:fs";
import { AnthropicLlm } from "./anthropicLlm";
import { createCoachServer } from "./app";

// Les secrets sont dans server/.env (jamais commite). Voir server/.env.example.
if (fs.existsSync("server/.env")) process.loadEnvFile("server/.env");

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY manquante : copie server/.env.example en server/.env et remplis-la.");
  process.exit(1);
}
const tokens = new Set((process.env.COACH_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean));
if (tokens.size === 0) {
  console.error("COACH_TOKENS vide : ajoute au moins un jeton d'abonne.");
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8787);
const model = process.env.COACH_MODEL ?? "claude-haiku-5-5";

createCoachServer({ llm: new AnthropicLlm(apiKey, model), tokens, log: (l) => console.log(new Date().toISOString(), l) }).listen(
  port,
  "127.0.0.1",
  () => console.log(`Serveur coach sur http://127.0.0.1:${port} (modele ${model})`),
);
