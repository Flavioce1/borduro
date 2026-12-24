import fs from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { DEV_TOKEN, MIN_TOKEN_LENGTH, readConfig } from "../server/config";

const env = { ANTHROPIC_API_KEY: "key", COACH_TOKENS: "a-long-random-value" };

describe("server configuration", () => {
  it("fills in the defaults", () => {
    const config = readConfig(env, false);
    expect(config).toMatchObject({ host: "127.0.0.1", port: 8787, perHour: 120 });
    expect([...config.tokens]).toEqual(["a-long-random-value"]);
    expect(readConfig({ ...env, COACH_PER_HOUR: " " }, false).perHour).toBe(120);
  });

  it("refuses a quota it cannot read, instead of accepting every question", () => {
    for (const COACH_PER_HOUR of ["120/h", "-1", "0", "1.5", "Infinity", "lots"]) {
      expect(() => readConfig({ ...env, COACH_PER_HOUR }, false), COACH_PER_HOUR).toThrow("COACH_PER_HOUR");
    }
    expect(readConfig({ ...env, COACH_PER_HOUR: "30" }, false).perHour).toBe(30);
    expect(() => readConfig({ ...env, PORT: "http" }, false)).toThrow("PORT");
  });

  it("refuses the public token on a server open to the network", () => {
    const open = { ...env, COACH_TOKENS: `mine,${DEV_TOKEN}`, HOST: "0.0.0.0" };
    expect(() => readConfig(open, false)).toThrow("public");
    // The simulated model costs nothing, and 127.0.0.1 answers this computer only.
    expect(readConfig(open, true).tokens.has(DEV_TOKEN)).toBe(true);
    expect(readConfig({ ...open, HOST: "127.0.0.1" }, false).tokens.has(DEV_TOKEN)).toBe(true);
  });

  it("refuses a token short enough to guess on a server open to the network, without printing it", () => {
    const short = "s".repeat(MIN_TOKEN_LENGTH - 1);
    const open = { ...env, COACH_TOKENS: `a-long-random-value,${short}`, HOST: "0.0.0.0" };
    expect(() => readConfig(open, false)).toThrow("1 token(s) under 16 characters");
    expect(() => readConfig(open, false)).not.toThrow(short);
    expect(readConfig({ ...open, COACH_TOKENS: `${short}s` }, false).tokens.size).toBe(1);
    expect(readConfig(open, true).tokens.has(short)).toBe(true);
    expect(readConfig({ ...open, HOST: "127.0.0.1" }, false).tokens.has(short)).toBe(true);
  });

  it("needs a key and a token, except with the simulated model", () => {
    expect(() => readConfig({ COACH_TOKENS: "x" }, false)).toThrow("ANTHROPIC_API_KEY");
    expect(() => readConfig({ ANTHROPIC_API_KEY: "key" }, false)).toThrow("COACH_TOKENS");
    expect([...readConfig({}, true).tokens]).toEqual([DEV_TOKEN]);
  });

  it("does not start on the example file as it is: the key and the token are the owner's to fill in", () => {
    const example = parseEnv(fs.readFileSync("server/.env.example", "utf8")) as NodeJS.ProcessEnv;
    expect(() => readConfig(example, false)).toThrow("ANTHROPIC_API_KEY");
    expect(() => readConfig({ ...example, ANTHROPIC_API_KEY: "key" }, false)).toThrow("COACH_TOKENS");
    // Docker's --env-file wins over the image: a HOST here would close the container to its published port.
    expect(example.HOST).toBeUndefined();
  });
});
