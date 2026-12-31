import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SettingsStore, type SecretCodec } from "../app/main/settingsStore";
import { readAddress, sameOrigin } from "../app/shared/address";
import { normalizeSettings, type Settings } from "../app/shared/settings";
import { canonicalAccelerator } from "../app/shared/shortcuts";
import { forSeeds, type Random } from "./fixtures/random";

const codec: SecretCodec = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(plain).toString("base64"),
  decrypt: async (encoded) => ({ text: Buffer.from(encoded, "base64").toString("utf8"), reseal: false }),
};

const typedBests = (random: Random) => {
  const best20min = random.int(50, 600);
  return { best5min: best20min + random.int(1, 49), best20min, typedAtMs: random.int(1, 2_000_000_000_000) };
};

const savedSettings = (random: Random): Settings => ({
  ...normalizeSettings({}),
  language: random.pick(["en", "fr"] as const),
  activitiesDir: random.pick(["", "C:\\Users\\Zoé\\Documents\\Zwift", "/Users/zoé/Zwift"]),
  safety: random.int(80, 100) / 100,
  typedBests: typedBests(random),
  weightKg: random.int(300, 2000) / 10,
  attackDeltaW: random.int(10, 500),
  remoteVoiceKey: random.pick(["", "F13", "Shift+A", "MediaPlayPause"]),
  whisperBinaryPath: random.pick(["", "D:\\whisper\\whisper-cli.exe"]),
  aiMode: random.pick(["none", "server", "anthropic", "grok", "openai", "local"] as const),
  serverUrl: "https://coach.example.com",
  token: "tok-secret",
  grokKey: random.pick(["", "xai-one"]),
  openaiKey: random.pick(["", "sk-one"]),
  setupDone: true,
  devices: random.chance(0.5) ? { power: { id: "a1", name: "Trainer" } } : {},
  recentKm: random.list(4, () => random.int(1, 5000) / 10),
});

const ADDRESSES = [
  "http://127.0.0.1:8787", "https://coach.example.com/v1/", "coach.example.com", "192.168.1.3:8787", "localhost", "mistral", "nas:80",
  "http://[::1]:3", "HTTP://LOCALHOST:1", "https://ü.fr", "https://user:pw@a.example", "a.example?x=1", "a.example/#top", "10.0.0.1", "[fd00::1]:3",
];

describe("settings read back from disk", () => {
  it("come back the same, and a damaged one never touches the others", async () => {
    await forSeeds(2000, (random) => {
      const saved = savedSettings(random);
      expect(normalizeSettings(JSON.parse(JSON.stringify(saved)))).toEqual(saved);

      // The status key depends on the voice key: it is left out of what one damaged value may change.
      const key = random.pick(Object.keys(saved)) as keyof Settings;
      const read = normalizeSettings({ ...saved, [key]: random.chance(0.3) ? random.pick(ADDRESSES) : random.json(2) });
      expect({ ...read, [key]: null, remoteStatusKey: "" }).toEqual({ ...saved, [key]: null, remoteStatusKey: "" });
      expect(normalizeSettings(read)).toEqual(read);
    });
  });

  it("only hold addresses to which a path can be added, on the host that was typed", async () => {
    await forSeeds(3000, (random) => {
      const typed = random.chance(0.5) ? random.pick(ADDRESSES) : random.damageText(random.pick(ADDRESSES)).replaceAll("\0", "");
      const read = readAddress(typed);
      if (!("url" in read)) return;
      expect(readAddress(read.url)).toEqual(read);
      expect(sameOrigin(typed, read.url)).toBe(true);
      const used = new URL(`${read.url}/v1/ask`);
      expect(used.host).toBe(new URL(read.url).host);
      expect(used.pathname.endsWith("/v1/ask"), used.href).toBe(true);
    });
  });

  it("keep a shortcut in one spelling", async () => {
    await forSeeds(3000, (random) => {
      const part = () => random.pick(["Control", "ctrl", "Shift", "Alt", "Cmd", "A", "Plus", "F13", "f24", "F25", "é", "", " ", "num0", random.text(3)]);
      const key = canonicalAccelerator(Array.from({ length: random.int(1, 4) }, part).join("+"));
      if (key !== undefined) expect(canonicalAccelerator(key)).toBe(key);
    });
  });
});

describe("the settings file", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-fuzz-settings-"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("is never lost: what cannot be read is kept beside the new settings", async () => {
    await forSeeds(40, async (random) => {
      const file = path.join(dir, `settings-${random.seed}.json`);
      const store = await SettingsStore.load(file, codec);
      store.update(savedSettings(random));
      await store.flush();
      expect((await SettingsStore.load(file, codec)).get()).toEqual(store.get());

      const damaged = Buffer.from(random.damageBytes(await fs.readFile(file)));
      await fs.writeFile(file, damaged);
      const next = await SettingsStore.load(file, codec);
      next.update({ sfxEnabled: false });
      await next.flush();
      expect((await SettingsStore.load(file, codec)).get()).toEqual(next.get());
      let readable = true;
      try {
        JSON.parse(damaged.toString("utf8"));
      } catch {
        readable = false;
      }
      if (!readable) expect((await fs.readFile(`${file}.damaged`)).equals(damaged)).toBe(true);
    });
    // 80 files forced to disk: under two seconds most of the time, more than five on a busy Windows machine of the CI.
  }, 30_000);

  it("is kept aside when an edit by hand left a typo in it", async () => {
    const file = path.join(dir, "typo.json");
    const typed = '{ "whisperBinaryPath": "D:\\whisper\\whisper-cli.exe", "token": "tok-secret" }';
    await fs.writeFile(file, typed);
    const store = await SettingsStore.load(file, codec);
    // Nothing is written until the rider changes something: the typo can still be fixed in place.
    await store.flush();
    expect(await fs.readFile(file, "utf8")).toBe(typed);
    store.update({ weightKg: 70 });
    await store.flush();
    expect(await fs.readFile(`${file}.damaged`, "utf8")).toBe(typed);
    expect((await SettingsStore.load(file, codec)).get().weightKg).toBe(70);
  });

  it("is read when an editor of Windows saved it with a byte order mark and CRLF", async () => {
    const file = path.join(dir, "bom.json");
    await fs.writeFile(file, '\uFEFF{\r\n  "weightKg": 71,\r\n  "token": "tok-secret"\r\n}\r\n');
    expect((await SettingsStore.load(file, codec)).get()).toMatchObject({ weightKg: 71, token: "tok-secret" });
  });

  it("is saved again after the rider removed the damaged one", async () => {
    const file = path.join(dir, "removed.json");
    await fs.writeFile(file, "{");
    const store = await SettingsStore.load(file, codec);
    await fs.rm(file);
    store.update({ weightKg: 70 });
    await store.flush();
    expect((await SettingsStore.load(file, codec)).get().weightKg).toBe(70);
  });
});

it("refuses an address copied from a browser with a query or a fragment", () => {
  for (const copied of ["https://coach.example.com/?tab=keys", "http://localhost:3000/#/chat"]) {
    expect(readAddress(copied), copied).toEqual({ problem: "invalid" });
  }
});
