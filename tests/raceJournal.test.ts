import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteRace, listRaces, saveRace } from "../app/main/raceJournal";
import type { RaceJournal } from "../app/shared/api";

const race: RaceJournal = {
  date: "2026-11-30T12:00:00.000Z",
  source: "capteurs",
  raceDistanceM: 32000,
  summary: { durationS: 3000, avgPower: 200, minBalancePercent: 18, gapS: 0 },
  exchanges: [{ atS: 1000, question: "Attaquer ?", quickText: "Partiel : 300 W pendant 2 min", verdict: "partial" }],
};

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-journal-"));
});

afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

describe("journal local", () => {
  it("affiche un journal vide à la première utilisation", async () => {
    await expect(listRaces(path.join(dir, "courses"))).resolves.toEqual([]);
  });

  it("relit l’ancien format, ignore les fichiers illisibles et trie les courses", async () => {
    const earlier = { ...race, date: "2026-11-29T11:00:00.000Z", exchanges: [] };
    await fs.writeFile(path.join(dir, "ancien.json"), JSON.stringify(earlier));
    await fs.writeFile(path.join(dir, "illisible.json"), "{");
    await fs.writeFile(path.join(dir, "incomplet.json"), JSON.stringify({ date: race.date }));
    await saveRace(dir, race);

    await expect(listRaces(dir)).resolves.toEqual([race, earlier]);
  });

  it("relit le dernier avis après deux enregistrements rapprochés", async () => {
    const exchange = race.exchanges[0]!;
    const first = { ...race, exchanges: [{ ...exchange, useful: true }] };
    const second = { ...race, exchanges: [{ ...exchange, useful: false }] };
    const [firstFile, secondFile, races] = await Promise.all([
      saveRace(dir, first),
      saveRace(dir, second),
      listRaces(dir),
    ]);

    expect(firstFile).toBe(secondFile);
    expect(races).toEqual([second]);
    expect(await fs.readdir(dir)).toEqual([path.basename(secondFile)]);
  });

  it("supprime une course choisie sans toucher aux autres", async () => {
    const other = { ...race, date: "2026-11-28T10:00:00.000Z", exchanges: [] };
    await saveRace(dir, race);
    await saveRace(dir, other);

    await expect(deleteRace(dir, race.date)).resolves.toBe(true);
    await expect(listRaces(dir)).resolves.toEqual([other]);
  });
});
