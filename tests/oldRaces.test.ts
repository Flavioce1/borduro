import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreBackup } from "../app/main/backup";
import { pendingRace, RaceInProgressStore, resumeRace } from "../app/main/raceInProgress";
import { listRaces, raceRecords } from "../app/main/raceJournal";
import { RaceEngine } from "../app/renderer/src/race/engine";
import { raceLabel } from "../app/renderer/src/screens/After";
import { alertTitle } from "../app/renderer/src/screens/Race";
import { normalizeSettings } from "../app/shared/settings";

/** What earlier versions saved of a race ridden in a game that Borduro no longer follows. */
const GAMES = ["rouvy", "mywhoosh"] as const;
const NOW = Date.UTC(2026, 11, 7, 18, 0, 0);
const oldRace = (game: string) => ({
  date: "2026-12-07T17:00:00.000Z",
  source: "sensors",
  game,
  raceDistanceM: 32_000,
  summary: { durationS: 3000, avgPower: 200, minBalancePercent: 18, gapS: 0 },
  exchanges: [{ atS: 1000, question: "Attack?", quickText: "Partly: 300 W for 2 min", useful: true }],
  road: { distanceM: 32_100 },
});
/** The same race, as this version reads it. */
const { game: _game, ...kept } = oldRace("");
const readNow = { ...kept, sensorsOnly: true };

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-old-races-"));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(dir, { recursive: true, force: true });
});

describe.each(GAMES)("a race saved with the game %s", (game) => {
  it("is still in the history, without the game", async () => {
    await fs.writeFile(path.join(dir, "race.json"), JSON.stringify(oldRace(game)));
    const races = await listRaces(dir);
    expect(races).toEqual([readNow]);
    expect(raceLabel(races[0]!)).toBe("Sensors only · 32.0 km target");
    // Its road is known: the race still counts for its distance.
    expect(raceRecords(races)).toMatchObject([{ durationS: 3000, distanceM: 32_000 }]);
  });

  it("is restored from a backup", async () => {
    const file = path.join(dir, "mine.borduro");
    const lines = [{ format: "borduro-backup", version: 1 }, { type: "race", race: oldRace(game) }, { type: "end", races: 1, rides: 0 }];
    await fs.writeFile(file, gzipSync(lines.map((line) => `${JSON.stringify(line)}\n`).join("")));
    const to = { raceDir: path.join(dir, "courses"), importDir: path.join(dir, "imported-fits") };
    expect(await restoreBackup(file, to)).toMatchObject({ races: 1, rides: 0, known: 0 });
    expect(await listRaces(to.raceDir)).toEqual([readNow]);
  });

  it("is resumed with its distance to go when it was in progress", async () => {
    const store = new RaceInProgressStore(path.join(dir, "race-in-progress.json"));
    const lastOnScreen = { game, distanceM: 17_800, speedKmh: 36, trendSpeedKmh: 36, lastSampleMs: NOW - 60_000, screen: true };
    await fs.writeFile(store.file, JSON.stringify({
      version: 1,
      savedAtMs: NOW - 60_000,
      journal: oldRace(game),
      resume: {
        startedAtMs: NOW - 3_600_000,
        mode: "race",
        raceDistanceM: 32_000,
        source: { kind: "sensors" },
        model: { cp: 250, wPrime: 20_000 },
        session: { balanceJ: 12_000, minBalanceJ: 8200, totalJ: 288_000, ridingS: 1200, gapS: 0, durationS: 1200, lastT: 4321.5 },
        rideStartMs: NOW - 3_600_000,
        startDistanceM: 0,
        lastOnScreen,
        correctionM: 0,
        remainingM: 14_200,
        notes: [],
      },
    }));
    const pending = await pendingRace({ store, journalDir: path.join(dir, "races"), activitiesDir: dir, nowMs: NOW });
    expect(pending).toMatchObject({ kind: "resumable", remainingM: 14_200, journal: readNow });

    const message = await resumeRace(store, dir);
    expect(message?.state.journal).toEqual(readNow);
    expect(message?.state.resume).not.toHaveProperty("lastOnScreen");
    vi.stubGlobal("window", { coach: { autosaveRace: async () => undefined } });
    const engine = new RaceEngine({ cp: 250, wPrime: 20_000 }, 32_000, { kind: "sensors" }, () => undefined, undefined, undefined, undefined, "race", false, message);
    expect(engine.sourceLabel()).toBe("Sensors only");
    expect(engine.progress()).toMatchObject({ remainingM: 14_200, still: true });
    expect(engine.journal()).not.toHaveProperty("game");
  });
});

describe("other traces of earlier versions", () => {
  it("gives a title to an alert that is no longer said", () => {
    expect(alertTitle({ rule: "power-unread", text: "" })).toBe("Signal lost");
  });

  it("ignores the settings of the features removed since", () => {
    expect(normalizeSettings({ weightKg: 71, readGameScreen: true, screenTrial: true })).toEqual(normalizeSettings({ weightKg: 71 }));
  });
});
