import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRaceInProgress, pendingRace, RaceInProgressStore, resumeRace } from "../app/main/raceInProgress";
import { listRaces, saveRace } from "../app/main/raceJournal";
import { fmtInt } from "../app/renderer/src/format";
import { axis } from "../app/renderer/src/lib/axis";
import type { RaceInProgress, RaceJournal } from "../app/shared/api";
import { isRaceTrace, traceRows, TraceRecorder, type RaceTrace } from "../src/live/trace";
import { forSeeds, type Random } from "./fixtures/random";

const NOW = Date.UTC(2026, 11, 7, 18, 0, 0);
const HOUR_MS = 3_600_000;

/** Curves of a ride with dropouts, pauses and sensors at any rate. */
function curves(random: Random): RaceTrace | undefined {
  const recorder = new TraceRecorder();
  let atS = 0;
  for (let i = random.pick([0, 1, 60, 1200]); i > 0; i--) {
    const stepS = random.pick([0.25, 1, 1, 1, 4, 300, 20_000]);
    atS += stepS;
    if (random.chance(0.9)) recorder.addPower(atS, random.next() * 900, Math.min(stepS, 5), 100 - random.next() * 400);
    if (random.chance(0.7)) recorder.addHr(atS, 60 + random.next() * 130);
  }
  return recorder.snapshot(random.next() * 100 - 30, 50 + random.next() * 350);
}

function journal(random: Random, startedAtMs: number): RaceJournal {
  const trace = curves(random);
  return {
    date: new Date(startedAtMs).toISOString(),
    source: "sensors",
    ...(random.chance(0.3) && { game: "rouvy" as const }),
    ...(random.chance(0.5) && { mode: "ride" as const }),
    raceDistanceM: random.pick([0, 1000, 30_000.5]),
    summary: { durationS: random.int(0, 90_000), avgPower: random.int(0, 500), minBalancePercent: random.int(-1500, 100), gapS: random.int(0, 100) },
    ...(random.chance(0.5) && { note: random.text() }),
    exchanges: random.list(3, () => ({ atS: random.int(0, 9000), question: random.text(), quickText: random.text(), ...(random.chance(0.5) && { useful: true }) })),
    ...(random.chance(0.5) && { alerts: [{ atS: 900, rule: "reserve-below-50", text: random.text() }] }),
    ...(trace && { trace }),
  };
}

function inProgress(random: Random): RaceInProgress {
  const startedAtMs = NOW - random.int(1, 3 * HOUR_MS);
  return {
    version: 1,
    savedAtMs: NOW - random.int(0, HOUR_MS),
    journal: journal(random, startedAtMs),
    resume: {
      startedAtMs,
      mode: random.pick(["race", "ride"] as const),
      raceDistanceM: 30_000,
      source: { kind: "sensors" },
      model: { cp: 250.4, wPrime: 20_000.3 },
      session: { balanceJ: 12_000, minBalanceJ: 8200, totalJ: 288_000, ridingS: 1200, gapS: 0, durationS: 1200, lastT: 4321.5 },
      finishLine: { laps: null, targetM: 0, appliedM: 0, manual: false },
      correctionM: 0,
      remainingM: 14_200,
      notes: [random.text()],
    },
  };
}

let dir: string;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-fuzz-races-"));
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe("race files", () => {
  it("come back as saved, and a damaged one never hides the others", async () => {
    await forSeeds(25, async (random) => {
      const folder = path.join(dir, `races-${random.seed}`);
      // As JSON holds them: -0 becomes 0.
      const races = Array.from({ length: random.int(1, 4) }, (_, day) => JSON.parse(JSON.stringify(journal(random, NOW - day * 24 * HOUR_MS))) as RaceJournal);
      for (const race of races) await saveRace(folder, race);
      expect(await listRaces(folder)).toEqual(races);

      const damaged = path.join(folder, random.pick(await fs.readdir(folder)));
      await fs.writeFile(damaged, random.damageBytes(await fs.readFile(damaged)));
      await fs.writeFile(path.join(folder, "other.json"), JSON.stringify(random.json()) ?? "");
      const left = await listRaces(folder);
      expect(races.filter((race) => left.some((read) => JSON.stringify(read) === JSON.stringify(race))).length).toBeGreaterThanOrEqual(races.length - 1);
    });
  });

  it("never stop the app when the race in progress is damaged, and resume it whole when it is not", async () => {
    await forSeeds(60, async (random) => {
      const folder = path.join(dir, `pending-${random.seed}`);
      await fs.mkdir(folder);
      const store = new RaceInProgressStore(path.join(folder, "race-in-progress.json"));
      const saved = inProgress(random);
      const text = JSON.stringify(saved);
      expect(isRaceInProgress(JSON.parse(text))).toBe(true);
      const whole = random.chance(0.3);
      await fs.writeFile(store.file, whole ? text : random.chance(0.5) ? random.damageText(text) : (JSON.stringify(random.damageValue(JSON.parse(text))) ?? ""));
      const pending = await pendingRace({ store, journalDir: path.join(folder, "races"), activitiesDir: folder, nowMs: NOW });
      if (whole) expect(pending?.journal).toMatchObject(JSON.parse(JSON.stringify(saved.journal)) as object);
      if (pending?.kind === "resumable") expect((await resumeRace(store, folder))?.state.journal).toEqual(pending.journal);
    });
  });
});

describe("the review of a race", () => {
  it("covers every curve the app records, without a hole", async () => {
    await forSeeds(400, (random) => {
      const trace = curves(random);
      if (!trace) return;
      expect(isRaceTrace(JSON.parse(JSON.stringify(trace)))).toBe(true);
      const rows = traceRows(trace);
      expect(rows.length).toBeLessThanOrEqual(12);
      expect(rows[0]?.fromS).toBe(trace.startS);
      expect(rows.at(-1)?.toS).toBe(trace.startS + trace.power.length * trace.stepS);
      rows.slice(1).forEach((row, i) => expect(row.fromS).toBe(rows[i]?.toS));
    });
  });

  it("draws every curve on an axis that has a height", async () => {
    await forSeeds(3000, (random) => {
      const values = [random.int(0, random.pick([3, 250, 2500])), random.int(0, random.pick([3, 250, 2500]))];
      const [min, max] = [Math.min(...values), Math.max(...values)];
      const ticks = axis(min, max, random.pick([3, 5]));
      expect(ticks[0]).toBeLessThanOrEqual(min);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.at(-1)).toBeGreaterThan(ticks[0] as number);
      expect(ticks.length).toBeLessThanOrEqual(8);
    });
  });

  it("draws a heart rate that never moved, from a strap that dropped out after its first reading", () => {
    expect(axis(142, 142, 3)).toEqual([142, 143]);
  });

  it("writes a reserve just under zero 0, not -0", () => {
    expect([-0.3, -0, -0.6, 41.2].map(fmtInt)).toEqual(["0", "0", "-1", "41"]);
  });
});
