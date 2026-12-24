/** The token of `npm run server:fake` and of the documentation: anyone can read it, so it protects nothing. */
export const DEV_TOKEN = "dev-token";

/** Shortest token accepted on a server open to the network. `openssl rand -hex 24` gives 48 characters. */
export const MIN_TOKEN_LENGTH = 16;

export interface ServerConfig {
  apiKey: string | undefined;
  tokens: ReadonlySet<string>;
  host: string;
  port: number;
  model: string;
  perHour: number;
}

const isLoopback = (host: string) => host === "localhost" || host === "::1" || host.startsWith("127.");

/** A whole number of the environment. Empty means the default; anything else must be a number, never a silent NaN. */
function wholeNumber(name: string, raw: string | undefined, fallback: number, min: number, max: number): number {
  const text = raw?.trim() ?? "";
  if (text === "") return fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) {
    throw new Error(`${name} must be a whole number between ${min} and ${max}: ${JSON.stringify(text)} is not.`);
  }
  return value;
}

/**
 * Reads the server's configuration and refuses to start on a value that would open the server or lift its limits:
 * an unreadable quota compares as "never reached", and a public or guessable token lets anyone spend the model key.
 * Wrong tokens are not counted: a long random one cannot be found by trying, and a limit per address would see only
 * the reverse proxy, so a stranger's attempts could lock the rider out in a race.
 */
export function readConfig(env: NodeJS.ProcessEnv, fake: boolean): ServerConfig {
  const apiKey = env.ANTHROPIC_API_KEY?.trim() || undefined;
  if (!apiKey && !fake) throw new Error("ANTHROPIC_API_KEY is missing: copy server/.env.example to server/.env and fill it in.");

  const tokens = new Set((env.COACH_TOKENS ?? "").split(",").map((t) => t.trim()).filter(Boolean));
  if (fake && tokens.size === 0) tokens.add(DEV_TOKEN);
  if (tokens.size === 0) throw new Error("COACH_TOKENS is empty: add at least one access token to server/.env.");

  const host = env.HOST?.trim() || "127.0.0.1";
  if (tokens.has(DEV_TOKEN) && !fake && !isLoopback(host)) {
    throw new Error(
      `COACH_TOKENS holds "${DEV_TOKEN}", which is public, and the server is open to the network (HOST=${host}): ` +
        "replace it with a long random value (openssl rand -hex 24).",
    );
  }
  const short = [...tokens].filter((t) => t.length < MIN_TOKEN_LENGTH).length;
  if (short > 0 && !fake && !isLoopback(host)) {
    throw new Error(
      `COACH_TOKENS holds ${short} token(s) under ${MIN_TOKEN_LENGTH} characters, which can be guessed, and the server is ` +
        `open to the network (HOST=${host}): use long random values (openssl rand -hex 24).`,
    );
  }

  return {
    apiKey,
    tokens,
    host,
    port: wholeNumber("PORT", env.PORT, 8787, 0, 65_535),
    model: env.COACH_MODEL?.trim() || "claude-haiku-4-5-20251001",
    perHour: wholeNumber("COACH_PER_HOUR", env.COACH_PER_HOUR, 120, 1, 100_000),
  };
}
