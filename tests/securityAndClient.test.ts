import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { phrase } from "../app/main/coachClient";
import { SettingsStore, type SecretCodec } from "../app/main/settingsStore";
import { SAVED_KEY_MASK, withMaskedKeys, withoutKeyMasks } from "../app/shared/settings";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { force: true, recursive: true })));
});

const codec: SecretCodec = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(plain, "utf8").toString("base64"),
  decrypt: async (encoded) => ({ text: Buffer.from(encoded, "base64").toString("utf8"), reseal: false }),
};

async function tempFile() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-settings-"));
  dirs.push(dir);
  return path.join(dir, "settings.json");
}

describe("SettingsStore (token encryption)", () => {
  it("encrypts the token on disk and reads it back in plain text", async () => {
    const file = await tempFile();

    const store = await SettingsStore.load(file, codec);
    store.update({ token: "secret-token-42" });
    expect(store.get().token).toBe("secret-token-42");
    await store.flush();

    const onDisk = await fs.readFile(file, "utf8");
    expect(onDisk).not.toContain("secret-token-42");
    expect(onDisk).toContain('"enc:');

    const reloaded = await SettingsStore.load(file, codec);
    expect(reloaded.get().token).toBe("secret-token-42");
  });

  it("reads an old file with a plain-text token without loss, then encrypts it", async () => {
    const file = await tempFile();
    await fs.writeFile(file, JSON.stringify({ token: "old-token" }));

    const store = await SettingsStore.load(file, codec);
    expect(store.get().token).toBe("old-token");
    await store.flush();
    expect(await fs.readFile(file, "utf8")).not.toContain("old-token");
    expect((await SettingsStore.load(file, codec)).get().token).toBe("old-token");
  });

  it("encrypts again a token whose keychain key was rotated", async () => {
    const file = await tempFile();
    const first = await SettingsStore.load(file, codec);
    first.update({ token: "t0k3n" });
    await first.flush();
    const before = await fs.readFile(file, "utf8");

    let encryptions = 0;
    const rotated: SecretCodec = {
      ...codec,
      encrypt: async (plain) => {
        encryptions++;
        return codec.encrypt(plain);
      },
      decrypt: async (encoded) => ({ ...(await codec.decrypt(encoded)), reseal: true }),
    };
    const store = await SettingsStore.load(file, rotated);
    await store.flush();
    expect(store.get().token).toBe("t0k3n");
    expect(encryptions).toBe(1);
    expect(await fs.readFile(file, "utf8")).toBe(before);
  });

  it("keeps the latest value on disk after a burst of updates", async () => {
    const file = await tempFile();
    const slow: SecretCodec = {
      ...codec,
      encrypt: async (plain) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return codec.encrypt(plain);
      },
    };
    const store = await SettingsStore.load(file, slow);
    for (let i = 0; i < 20; i++) store.update({ token: `token-${i}`, weightKg: 60 + i });
    expect(store.saving).toBe(true);
    await store.flush();
    expect(store.saving).toBe(false);
    const reloaded = await SettingsStore.load(file, slow);
    expect(reloaded.get()).toMatchObject({ token: "token-19", weightKg: 79 });
  });

  it("forgets a key when its address leads to another host, so it is never sent there", async () => {
    const file = await tempFile();
    const store = await SettingsStore.load(file, codec);
    store.update({ openaiBaseUrl: "https://api.openai.com/v1", openaiKey: "sk-one", serverUrl: "https://coach.example.com", token: "tok-one", anthropicKey: "sk-ant", grokKey: "xai-one" });

    // Another path on the same host keeps both.
    expect(store.update({ openaiBaseUrl: "https://api.openai.com/v2", serverUrl: "https://coach.example.com/api" })).toMatchObject({ openaiKey: "sk-one", token: "tok-one" });
    expect(store.update({ openaiBaseUrl: "https://api.mistral.ai/v1" })).toMatchObject({ openaiKey: "", token: "tok-one", anthropicKey: "sk-ant", grokKey: "xai-one" });
    expect(store.update({ serverUrl: "https://other.example.com" }).token).toBe("");
    // A key given with the new address is the new address's.
    expect(store.update({ openaiBaseUrl: "https://api.groq.com/v1", openaiKey: "sk-two" }).openaiKey).toBe("sk-two");
  });

  it("does not bring back an unreadable key saved for another address", async () => {
    const file = await tempFile();
    const first = await SettingsStore.load(file, codec);
    first.update({ openaiBaseUrl: "https://api.openai.com/v1", openaiKey: "sk-one" });
    await first.flush();
    const locked = await SettingsStore.load(file, { ...codec, decrypt: async () => { throw new Error("denied"); } });
    locked.update({ openaiBaseUrl: "https://api.mistral.ai/v1" });
    await locked.flush();
    expect((await SettingsStore.load(file, codec)).get().openaiKey).toBe("");
  });

  it("shows the interface a mask instead of the token, and keeps the token when the mask comes back", async () => {
    const store = await SettingsStore.load(await tempFile(), codec);
    // The simulated server's token is public.
    expect(withMaskedKeys(store.get()).token).toBe("dev-token");
    expect(store.update({ serverUrl: "http://192.168.1.20:8787" }).token).toBe("dev-token");
    store.update({ token: "tok-secret" });
    const shown = withMaskedKeys(store.get());
    expect(JSON.stringify(shown)).not.toContain("tok-secret");
    expect(store.update(withoutKeyMasks({ ...shown, safety: 0.9 }))).toMatchObject({ token: "tok-secret", safety: 0.9 });
  });

  it("keeps a secret in plain text when no keychain is available, and drops an unreadable one", async () => {
    const file = await tempFile();
    const none: SecretCodec = { ...codec, isAvailable: async () => false };
    const store = await SettingsStore.load(file, none);
    store.update({ token: "plain" });
    await store.flush();
    expect(await fs.readFile(file, "utf8")).toContain('"plain"');

    await fs.writeFile(file, JSON.stringify({ token: "enc:Zm9v" }));
    expect((await SettingsStore.load(file, none)).get().token).toBe("");
  });

  it("keeps unreadable sealed secrets on disk across saves until replaced, and recovers them when the keychain unlocks", async () => {
    const file = await tempFile();
    const initial = await SettingsStore.load(file, codec);
    initial.update({ token: "coach-tok", anthropicKey: "sk-ant-1", grokKey: "xai-3", openaiKey: "sk-oai-2" });
    await initial.flush();

    const locked: SecretCodec = { ...codec, decrypt: async () => { throw new Error("denied"); } };
    const denied = await SettingsStore.load(file, locked);
    expect(denied.get()).toMatchObject({ token: "", anthropicKey: "", grokKey: "", openaiKey: "" });
    denied.update({ recentKm: [42], safety: 0.9, token: "", anthropicKey: "", grokKey: "", openaiKey: "" });
    await denied.flush();

    const recovered = (await SettingsStore.load(file, codec)).get();
    expect(recovered).toMatchObject({ token: "coach-tok", anthropicKey: "sk-ant-1", grokKey: "xai-3", openaiKey: "sk-oai-2", recentKm: [42], safety: 0.9 });

    const unavailable: SecretCodec = { ...codec, isAvailable: async () => false };
    const offline = await SettingsStore.load(file, unavailable);
    expect(offline.get()).toMatchObject({ token: "", anthropicKey: "", grokKey: "", openaiKey: "" });
    offline.update({ autoStartRace: true });
    await offline.flush();

    const afterOffline = (await SettingsStore.load(file, codec)).get();
    expect(afterOffline).toMatchObject({ token: "coach-tok", anthropicKey: "sk-ant-1", grokKey: "xai-3", openaiKey: "sk-oai-2", autoStartRace: true });

    const replacing = await SettingsStore.load(file, locked);
    replacing.update({ token: "new-tok" });
    await replacing.flush();

    const afterReplace = (await SettingsStore.load(file, codec)).get();
    expect(afterReplace).toMatchObject({ token: "new-tok", anthropicKey: "sk-ant-1", grokKey: "xai-3", openaiKey: "sk-oai-2" });
  });

  it("tells the interface which saved keys cannot be read, until they are replaced", async () => {
    const file = await tempFile();
    const initial = await SettingsStore.load(file, codec);
    initial.update({ anthropicKey: "sk-ant-1", grokKey: "xai-3", openaiKey: "sk-oai-2" });
    expect(initial.shown()).not.toHaveProperty("unreadableKeys");
    await initial.flush();

    const locked = await SettingsStore.load(file, { ...codec, decrypt: async () => { throw new Error("denied"); } });
    expect(locked.shown()).toMatchObject({ anthropicKey: "", grokKey: "", openaiKey: "", unreadableKeys: ["anthropicKey", "grokKey", "openaiKey"] });
    locked.update({ ...locked.shown(), anthropicKey: "sk-ant-3" });
    expect(locked.shown()).toMatchObject({ anthropicKey: SAVED_KEY_MASK, unreadableKeys: ["grokKey", "openaiKey"] });
    await locked.flush();
    expect(await fs.readFile(file, "utf8")).not.toContain("unreadableKeys");
  });
});

describe("coachClient (HTTP robustness)", () => {
  it("returns the real HTTP status when a proxy sends HTML instead of JSON", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(502, { "content-type": "text/html" });
      res.end("<html><body>Bad Gateway</body></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const result = await phrase(
        { kind: "status", facts: { balancePercent: 75, cp: 220, profileLikelyLow: false } },
        { serverUrl: `http://127.0.0.1:${port}`, token: "abc" },
      );
      expect(result.error).toBe("Error 502");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("SettingsStore (own AI keys)", () => {
  it("encrypts the API keys on disk", async () => {
    const file = await tempFile();
    const store = await SettingsStore.load(file, codec);
    store.update({ aiMode: "openai", anthropicKey: "sk-ant-key-1", grokKey: "xai-key-3", openaiKey: "sk-openai-key-2" });
    await store.flush();
    const onDisk = await fs.readFile(file, "utf8");
    expect(onDisk).not.toContain("sk-ant-key-1");
    expect(onDisk).not.toContain("xai-key-3");
    expect(onDisk).not.toContain("sk-openai-key-2");
    const reloaded = (await SettingsStore.load(file, codec)).get();
    expect([reloaded.aiMode, reloaded.anthropicKey, reloaded.grokKey, reloaded.openaiKey]).toEqual(["openai", "sk-ant-key-1", "xai-key-3", "sk-openai-key-2"]);
  });
});

describe("SettingsStore (atomic writes)", () => {
  it("keeps the previous settings intact when a write fails mid-way with ENOSPC", async () => {
    const file = await tempFile();
    const store = await SettingsStore.load(file, codec);
    store.update({ setupDone: true, token: "keep-me" });
    await store.flush();
    const before = await fs.readFile(file, "utf8");

    const diskFull = () => Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const writeSpy = vi.spyOn(fs, "writeFile").mockImplementation(async (target) => {
      await actual.writeFile(target, '{"setupDone":');
      throw diskFull();
    });
    const openSpy = vi.spyOn(fs, "open").mockImplementation(async (target, flags, mode) => {
      const handle = await actual.open(target, flags, mode);
      vi.spyOn(handle, "writeFile").mockImplementation(async () => {
        await actual.writeFile(target, '{"setupDone":');
        throw diskFull();
      });
      return handle;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      store.update({ token: "new-token" });
      await store.flush();
    } finally {
      writeSpy.mockRestore();
      openSpy.mockRestore();
      errorSpy.mockRestore();
    }

    expect(await fs.readFile(file, "utf8")).toBe(before);
    expect(await fs.readdir(path.dirname(file))).toEqual([path.basename(file)]);
    const reloaded = await SettingsStore.load(file, codec);
    expect(reloaded.get()).toMatchObject({ setupDone: true, token: "keep-me" });
  });

  it("writes the settings file with mode 0600", async () => {
    if (process.platform === "win32") return;
    const file = await tempFile();
    await fs.writeFile(file, JSON.stringify({ setupDone: false }), { mode: 0o644 });
    const store = await SettingsStore.load(file, codec);
    store.update({ setupDone: true, token: "secret" });
    await store.flush();
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });
});
