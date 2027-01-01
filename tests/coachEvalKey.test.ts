import { describe, expect, it } from "vitest";
import { localHeaders, localKey } from "../scripts/coach-eval/key";

/** The message of the error, to check what it says and what it must not say. */
function refusalOf(keyEnv: string, provider: string, env: Record<string, string | undefined>): string {
  try {
    localKey(keyEnv, provider, env);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("accepted");
}

describe("key sent by the coach evaluation with --provider local", () => {
  it("sends no key without --key-env, even when OPENAI_API_KEY is set", () => {
    const key = localKey(undefined, "local", { OPENAI_API_KEY: "sk-other-use" });
    expect(key).toBeUndefined();
    expect(localHeaders(key)).toEqual({ "content-type": "application/json" });
  });

  it("reads the variable named by --key-env, and no other", () => {
    const key = localKey("OPENROUTER_API_KEY", "local", { OPENAI_API_KEY: "sk-other-use", OPENROUTER_API_KEY: "fake-key-1" });
    expect(key).toBe("fake-key-1");
    expect(localHeaders(key)).toEqual({ "content-type": "application/json", authorization: "Bearer fake-key-1" });
  });

  it.each([{}, { OPENROUTER_API_KEY: "" }])("refuses a missing or empty variable, naming it without any value: %o", (env) => {
    const message = refusalOf("OPENROUTER_API_KEY", "local", { OPENAI_API_KEY: "sk-other-use", ...env });
    expect(message).toContain("OPENROUTER_API_KEY");
    expect(message).toContain("missing or empty");
    expect(message).not.toContain("sk-other-use");
  });

  it.each(["sk-secret part", "sk-secret\n", "sk-secret-é", " "])("refuses a key that a header cannot carry, without quoting it: %j", (key) => {
    const message = refusalOf("OPENROUTER_API_KEY", "local", { OPENROUTER_API_KEY: key });
    expect(message).toBe("OPENROUTER_API_KEY has a space or a character that a header cannot carry.");
  });

  it.each(["openai", "claude", "ollama"])("refuses --key-env with --provider %s", (provider) => {
    const message = refusalOf("OPENROUTER_API_KEY", provider, { OPENROUTER_API_KEY: "sk-secret" });
    expect(message).toBe("--key-env needs --provider local.");
  });

  it.each(["openai", "claude", "ollama"])("changes nothing for --provider %s without --key-env", (provider) => {
    expect(localKey(undefined, provider, { OPENAI_API_KEY: "sk-other-use" })).toBeUndefined();
  });

  it.each(["fake-key-secret", ""])("refuses what is not the name of a variable, without quoting it: %j", (keyEnv) => {
    const message = refusalOf(keyEnv, "local", {});
    expect(message).toContain("takes the name of an environment variable");
    expect(message).not.toContain("secret");
  });
});
