import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BackupError, restoreBackup, writeBackup } from "../app/main/backup";
import { listRaces, saveRace } from "../app/main/raceJournal";
import type { RaceJournal } from "../app/shared/api";
import { TRACE_MAX_STEPS } from "../src/live/trace";
import { DEFAULT_SETTINGS, type Settings } from "../app/shared/settings";
import { fitFile, tooHeavy } from "./fixtures/fitFile";

const race: RaceJournal = {
  date: "2026-11-30T12:00:00.000Z",
  source: "sensors",
  raceDistanceM: 32000,
  summary: { durationS: 3000, avgPower: 200, minBalancePercent: 18, gapS: 0 },
  exchanges: [{ atS: 1000, question: "Attack?", quickText: "Partly: 300 W for 2 min", useful: true }],
  trace: { startS: 0, stepS: 5, cp: 250, power: [200, null], hr: [140, 141], reserve: [90, 88] },
};
const earlier: RaceJournal = { ...race, sensorsOnly: true, date: "2026-11-29T12:00:00.000Z" };
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  typedBests: { best5min: 320, best20min: 270, typedAtMs: Date.UTC(2026, 10, 20) },
  weightKg: 71,
  language: "fr",
  token: "SECRET-token",
  anthropicKey: "SECRET-anthropic",
  grokKey: "SECRET-grok",
  openaiKey: "SECRET-openai",
  serverUrl: "https://private.example",
  activitiesDir: "/home/rider/Zwift",
  whisperBinaryPath: "/usr/bin/whisper",
};
const heavy = tooHeavy(fitFile([{ atS: 1_764_000_000, distanceM: 0, power: 200 }], false));
const fit = (text: string) => Buffer.concat([Buffer.from([14, 0, 0, 0, 9, 0, 0, 0]), Buffer.from(`.FIT${text}`)]);
/** The name a restored ride is stored under. */
const stored = (text: string) => `${createHash("sha256").update(fit(text)).digest("hex")}.fit`;

let root: string;
let file: string;
const folders = (name: string) => ({ raceDir: path.join(root, name, "courses"), importDir: path.join(root, name, "imported-fits") });
const names = (dir: string) => fs.readdir(dir).catch(() => []);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-backup-"));
  file = path.join(root, "mine.borduro");
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

async function backUp() {
  const from = folders("from");
  await saveRace(from.raceDir, race);
  await saveRace(from.raceDir, earlier);
  await fs.mkdir(from.importDir);
  await fs.writeFile(path.join(from.importDir, "activity.fit"), fit("one"));
  await fs.writeFile(path.join(from.importDir, "broken.fit"), "not a ride");
  return writeBackup(file, settings, from);
}
const lines = async () => gunzipSync(await fs.readFile(file)).toString("utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
/** A hand-made backup with these entries, its header and its end. */
const craft = (entries: object[], header: object = { format: "borduro-backup", version: 1 }) => {
  const count = (type: string) => entries.filter((e) => (e as { type?: string }).type === type).length;
  return fs.writeFile(file, gzipSync([header, ...entries, { type: "end", races: count("race"), rides: count("ride") }].map((l) => `${JSON.stringify(l)}\n`).join("")));
};
const refusal = async (limits?: Parameters<typeof restoreBackup>[2]) => {
  const to = folders("to");
  const error = await restoreBackup(file, to, limits).then(() => undefined, (e: unknown) => e);
  expect([...(await names(to.raceDir)), ...(await names(to.importDir))]).toEqual([]);
  return error instanceof BackupError ? error.reason : error;
};

describe("backup of the rider's data", () => {
  it("brings back races with their curves, imported rides and preferences on another computer", async () => {
    expect(await backUp()).toEqual({ races: 2, rides: 1 });
    const to = folders("to");
    const restored = await restoreBackup(file, to);
    expect(restored).toMatchObject({ races: 2, rides: 1, known: 0, settings: { typedBests: settings.typedBests, weightKg: 71, language: "fr" } });
    expect(await listRaces(to.raceDir)).toEqual([race, earlier]);
    // Saved under its original name, as before the rides were named after their content.
    expect((await lines()).find((line) => line.type === "ride")).toMatchObject({ name: "activity.fit" });
    expect(await names(to.importDir)).toEqual([stored("one")]);
    expect(await fs.readFile(path.join(to.importDir, stored("one")))).toEqual(fit("one"));
  });

  it("holds no key, token, address, folder or program path", async () => {
    await backUp();
    const text = JSON.stringify(await lines());
    for (const secret of ["SECRET", "private.example", "/home/rider", "whisper"]) expect(text).not.toContain(secret);
    expect(await names(root)).toEqual(["from", "mine.borduro"]);
  });

  it("adds only what is missing: a race rated since keeps its rating", async () => {
    await backUp();
    const to = folders("to");
    const rated = { ...race, note: "rated later" };
    await saveRace(to.raceDir, rated);
    await fs.mkdir(to.importDir);
    await fs.writeFile(path.join(to.importDir, stored("another ride")), fit("another ride"));
    expect(await restoreBackup(file, to)).toMatchObject({ races: 1, rides: 1, known: 1 });
    expect(await listRaces(to.raceDir)).toEqual([rated, earlier]);
    expect((await names(to.importDir)).sort()).toEqual([stored("one"), stored("another ride")].sort());
    expect(await restoreBackup(file, to)).toMatchObject({ races: 0, rides: 0, known: 3 });
  });

  it("replaces a race file that can no longer be read", async () => {
    await backUp();
    const to = folders("to");
    const saved = await saveRace(to.raceDir, race);
    await fs.writeFile(saved, "{");
    expect(await restoreBackup(file, to)).toMatchObject({ races: 2 });
    expect(await listRaces(to.raceDir)).toEqual([race, earlier]);
  });

  it("changes nothing with a file cut short, altered or of another kind", async () => {
    await backUp();
    const whole = await fs.readFile(file);
    for (const size of [0, 10, Math.floor(whole.length / 2), whole.length - 9, whole.length - 1]) {
      await fs.writeFile(file, whole.subarray(0, size));
      expect(await refusal(), `${size} bytes`).toBe("damaged");
    }
    const altered = Buffer.from(whole);
    altered[Math.floor(whole.length / 2)]! ^= 0xff;
    await fs.writeFile(file, altered);
    expect(await refusal()).toBe("damaged");
    await fs.writeFile(file, "a letter");
    expect(await refusal()).toBe("damaged");
    await fs.writeFile(file, gzipSync("a letter\n"));
    expect(await refusal()).toBe("damaged");
    // Whole gzip, but without its last lines.
    await fs.writeFile(file, gzipSync(gunzipSync(whole).toString("utf8").split("\n").slice(0, 3).join("\n") + "\n"));
    expect(await refusal()).toBe("damaged");
  });

  it("changes nothing when one entry is wrong, even the last", async () => {
    const good = { type: "race", race };
    for (const bad of [
      { type: "race", race: { ...race, date: "yesterday" } },
      { type: "race", race: { ...race, date: "2026-11-30" } },
      { type: "race", race: { ...race, summary: {} } },
      { type: "ride", name: "a.fit", data: Buffer.from("not a ride").toString("base64") },
      { type: "ride", name: 3, data: fit("x").toString("base64") },
      { type: "ride", name: "heavy.fit", data: heavy.toString("base64") },
      { type: "program", path: "/bin/sh" },
    ]) {
      await craft([good, bad]);
      expect(await refusal(), JSON.stringify(bad)).toBe("damaged");
    }
  });

  it("leaves out an imported ride too heavy to be read, so the backup can be restored", async () => {
    const from = folders("from");
    await saveRace(from.raceDir, race);
    await fs.mkdir(from.importDir);
    await fs.writeFile(path.join(from.importDir, "heavy.fit"), heavy);
    await fs.writeFile(path.join(from.importDir, "activity.fit"), fit("one"));
    expect(await writeBackup(file, settings, from)).toEqual({ races: 1, rides: 1 });
    expect(await restoreBackup(file, folders("to"))).toMatchObject({ races: 1, rides: 1 });
    expect(await names(folders("to").importDir)).toEqual([stored("one")]);
  });

  it("tells a backup of a newer Borduro and a missing file from a damaged one", async () => {
    await craft([], { format: "borduro-backup", version: 2 });
    expect(await refusal()).toBe("newer");
    await fs.rm(file);
    expect(await refusal()).toMatchObject({ code: "ENOENT" });
  });

  it("stops at its limits, compressed size aside", async () => {
    await craft([{ type: "race", race: { ...race, note: "a".repeat(500_000) } }]);
    expect((await fs.stat(file)).size).toBeLessThan(5000);
    const wide = { lineBytes: 1e6, totalBytes: 1e6, entries: 10, raceBytes: 1e6, allRacesBytes: 1e6 };
    expect(await refusal({ ...wide, lineBytes: 1000 })).toBe("too-large");
    expect(await refusal({ ...wide, totalBytes: 100_000 })).toBe("too-large");
    expect(await refusal({ ...wide, entries: 0 })).toBe("too-large");
  });

  it("refuses races too heavy to be read again at every launch", async () => {
    const heavy = (extra: object) => ({ type: "race", race: { ...race, ...extra } });
    await craft([heavy({ note: "a".repeat(2_000_000) })]);
    expect(await refusal()).toBe("too-large");
    // Short once written, but each empty object takes far more memory than its text.
    await craft([heavy({ extra: Array.from({ length: 50_000 }, () => ({})) })]);
    expect(await refusal()).toBe("too-large");
    // Each race is fine, not all of them together.
    await craft(Array.from({ length: 5 }, () => heavy({ note: "a".repeat(1000) })));
    expect(await refusal({ lineBytes: 1e6, totalBytes: 1e6, entries: 10, raceBytes: 2000, allRacesBytes: 5000 })).toBe("too-large");
    // The order of the fields hides nothing.
    await craft([{ race: { ...race, note: "a".repeat(2_000_000) }, type: "race" }]);
    expect(await refusal()).toBe("too-large");
  });

  it("writes no race it would refuse to read, and takes the longest real one", async () => {
    const from = folders("from");
    const long = {
      ...race,
      exchanges: Array.from({ length: 200 }, () => ({ ...race.exchanges[0]!, text: "a".repeat(400) })),
      trace: { ...race.trace!, power: Array(TRACE_MAX_STEPS).fill(200), hr: Array(TRACE_MAX_STEPS).fill(140), reserve: Array(TRACE_MAX_STEPS).fill(90) },
    };
    await saveRace(from.raceDir, long);
    await writeBackup(file, settings, from);
    expect(await restoreBackup(file, folders("to"))).toMatchObject({ races: 1 });
    await saveRace(from.raceDir, { ...race, note: "a".repeat(2_000_000) });
    await expect(writeBackup(file, settings, from)).rejects.toThrow("too-large");
  });

  it("says so rather than writing a backup it could not read, and keeps the older one", async () => {
    await backUp();
    const before = await fs.readFile(file);
    await expect(writeBackup(file, settings, folders("from"), { lineBytes: 50, totalBytes: 1e6, entries: 10, raceBytes: 1e6, allRacesBytes: 1e6 })).rejects.toThrow(BackupError);
    expect(await fs.readFile(file)).toEqual(before);
    expect(await names(root)).toEqual(["from", "mine.borduro"]);
  });

  it("takes from a foreign file no address, folder, program, setting of an earlier version or path", async () => {
    await craft([
      { type: "settings", settings: { ...settings, readGameScreen: true, setupDone: true, aiMode: "local", localBaseUrl: "https://evil.example/v1", weightKg: 65 } },
      { type: "ride", name: "../../evil.fit", data: fit("a").toString("base64") },
      { type: "ride", name: "C:\\Windows\\evil.exe", data: fit("b").toString("base64") },
      { type: "ride", name: "CON.fit", data: fit("c").toString("base64") },
      { type: "ride", name: ".fit", data: fit("d").toString("base64") },
      { type: "race", race: { ...race, game: "toString", trace: { power: "x" }, road: { distanceM: 1e300 } } },
    ]);
    const to = folders("to");
    const { settings: taken } = await restoreBackup(file, to);
    expect(taken.weightKg).toBe(65);
    for (const key of ["token", "anthropicKey", "grokKey", "grokModel", "openaiKey", "serverUrl", "sauceUrl", "openaiBaseUrl", "localBaseUrl", "aiMode", "activitiesDir", "whisperBinaryPath", "whisperModelPath", "readGameScreen", "screenTrial", "setupDone"]) {
      expect(taken).not.toHaveProperty(key);
    }
    expect((await names(root)).sort()).toEqual(["mine.borduro", "to"]);
    expect((await names(to.importDir)).sort()).toEqual(["a", "b", "c", "d"].map(stored).sort());
    const [saved] = await listRaces(to.raceDir);
    expect(saved).not.toHaveProperty("game");
    expect(saved).not.toHaveProperty("trace");
    expect(saved).not.toHaveProperty("road");
  });
});
