/**
 * The key run.ts sends with --provider local: only the one of the variable named by --key-env, so that a key kept in the
 * environment for another use never goes to the server of --url. No error quotes a value.
 */
export function localKey(keyEnv: string | undefined, provider: string, env: Record<string, string | undefined>): string | undefined {
  if (keyEnv === undefined) return undefined;
  if (provider !== "local") throw new Error("--key-env needs --provider local.");
  // Not quoted: this could be the key itself, given instead of the name of its variable.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(keyEnv)) {
    throw new Error("--key-env takes the name of an environment variable, such as OPENROUTER_API_KEY, not the key.");
  }
  const key = env[keyEnv];
  if (!key) throw new Error(`--key-env names ${keyEnv}, which is missing or empty in the environment.`);
  // The error of an invalid header would quote the key.
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error(`${keyEnv} has a space or a character that a header cannot carry.`);
  return key;
}

export function localHeaders(key: string | undefined): Record<string, string> {
  const headers = { "content-type": "application/json" };
  return key ? { ...headers, authorization: `Bearer ${key}` } : headers;
}
