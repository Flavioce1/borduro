import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { RaceRecord } from "../../src/coach/rider";
import { isRaceTrace } from "../../src/live/trace";
import { isRiddenRoad } from "../../src/race/ridden";
import { maxFinishShiftM } from "../../src/race/routeFinish";
import { isReplaySource, type RaceJournal } from "../shared/api";
import { retryWhileHeld } from "./heldFile";

const pendingWrites = new Map<string, Promise<string | undefined>>();

/** On Windows, an antivirus or the search indexer can hold a file just written for a moment. */
const RENAME_WAITS_MS = [20, 50, 100, 200, 400];
/** A downloaded model weighs up to 100 MB: its scan lasts longer. */
export const MODEL_RENAME_WAITS_MS = [...RENAME_WAITS_MS, 1000, 2000, 4000];

export const renameWithRetry = (from: string, to: string, waitsMs: readonly number[] = RENAME_WAITS_MS): Promise<void> =>
  retryWhileHeld(() => fs.rename(from, to), waitsMs);

const LEFT_BEHIND = /\.(json|fit)\.[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/i;

/** Removes the temporary files of writes cut short by a crash or a power cut. Only at launch, before any write. */
export async function removeUnfinishedWrites(dirs: readonly string[]): Promise<void> {
  for (const dir of dirs) {
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    await Promise.all(names.filter((name) => LEFT_BEHIND.test(name)).map((name) => fs.rm(path.join(dir, name), { force: true }).catch(() => undefined)));
  }
}

/**
 * Writes a whole file or nothing: the content goes to a temporary file in the same folder, is flushed to disk, then
 * replaces the file in one rename. A crash, power cut or full disk mid-write leaves the previous version intact.
 */
export async function writeFileAtomic(file: string, content: string | Uint8Array, options?: { mode?: number }): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temp, "wx", options?.mode);
  try {
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

function enqueueWrite(dir: string, journal: RaceJournal, onlyIfAbsent: boolean): Promise<string | undefined> {
  const file = path.join(dir, `${journal.date.replace(/[^0-9T]/g, "-")}.json`);
  const previous = pendingWrites.get(file);

  const write = async () => {
    await previous?.catch(() => undefined);
    if (onlyIfAbsent) {
      const exists = await fs.access(file).then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return false;
          throw error;
        },
      );
      if (exists) return undefined;
    }
    await writeFileAtomic(file, JSON.stringify(journal, null, 2));
    return file;
  };

  const result = write().finally(() => {
    if (pendingWrites.get(file) === result) pendingWrites.delete(file);
  });
  pendingWrites.set(file, result);
  return result;
}

export function saveRace(dir: string, journal: RaceJournal): Promise<string> {
  return enqueueWrite(dir, journal, false) as Promise<string>;
}

/** Saves the journal only when no file exists yet for that race; returns undefined when one is already on disk. */
export function saveRaceIfAbsent(dir: string, journal: RaceJournal): Promise<string | undefined> {
  return enqueueWrite(dir, journal, true);
}

export function hasPendingRaces(): boolean {
  return pendingWrites.size > 0;
}

export async function flushRaces(): Promise<void> {
  while (pendingWrites.size > 0) {
    await Promise.allSettled(pendingWrites.values());
  }
}

/** Races ridden with Borduro, newest first. Journals of the former FIT replay mode stay on disk but are left out. */
export async function listRaces(dir: string): Promise<RaceJournal[]> {
  await Promise.allSettled(pendingWrites.values());
  const files = await fs.readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const results = await Promise.all(
    files.filter((file) => file.isFile() && file.name.endsWith(".json")).map(async ({ name }) => {
      try {
        const value: unknown = JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));
        return isJournal(value) && !isReplaySource(value.source) ? cleanJournal(value) : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return results.filter((race) => race !== undefined).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/** The road stops before any place the game can have its finish line. Unknown, as in older journals, it says nothing. */
const givenUp = ({ road, raceDistanceM }: RaceJournal): boolean =>
  road !== undefined && road.distanceM < raceDistanceM - maxFinishShiftM(raceDistanceM);

/**
 * The races (not the rides) of the journal, as the coach's race history sees them, newest first. An interrupted race
 * stops where the app closed, one given up where the rider did: the duration and the lowest reserve would mislead, so
 * both are left out.
 */
export function raceRecords(journals: readonly RaceJournal[]): RaceRecord[] {
  return journals
    .filter((j) => (j.mode ?? "race") === "race" && j.interrupted !== true && !givenUp(j))
    .map((j) => ({
      durationS: j.summary.durationS,
      // Without a game nor a road, nothing says that the distance typed was ridden.
      distanceM: j.sensorsOnly && !j.road ? 0 : j.raceDistanceM,
      minBalancePercent: j.summary.minBalancePercent,
      ...(j.bonked !== undefined && { bonked: j.bonked }),
    }));
}

export async function deleteRace(dir: string, date: string): Promise<boolean> {
  await Promise.allSettled(pendingWrites.values());
  const files = await fs.readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  let removed = false;
  for (const entry of files) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const full = path.join(dir, entry.name);
    try {
      const value: unknown = JSON.parse(await fs.readFile(full, "utf8"));
      if (isJournal(value) && value.date === date) {
        await fs.rm(full, { force: true });
        removed = true;
      }
    } catch {
      // Skip unreadable files.
    }
  }
  return removed;
}

/**
 * Earlier versions followed other games than Zwift and named them in the journal. Such a race reads as one ridden with
 * sensors only: without that mark, it would pass for a Zwift race.
 */
export function withoutOtherGame(journal: RaceJournal): RaceJournal {
  const { game, ...race }: RaceJournal & { game?: unknown } = journal;
  return { ...race, ...(game !== undefined && game !== "zwift" && { sensorsOnly: true }) };
}

/** Damaged curves or a damaged road are left out, like a game no longer followed; the rest of the race stays readable. */
export function cleanJournal(journal: RaceJournal): RaceJournal {
  const { trace, road, ...rest } = withoutOtherGame(journal);
  return { ...rest, ...(isRaceTrace(trace) && { trace }), ...(isRiddenRoad(road) && { road }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isJournal(value: unknown): value is RaceJournal {
  if (!isRecord(value) || !isRecord(value.summary)) return false;
  const { date, source, sensorsOnly, mode, raceDistanceM, summary, exchanges, alerts, bonked, note, interrupted } = value;
  return typeof date === "string" && Number.isFinite(Date.parse(date)) &&
    typeof source === "string" && isNumber(raceDistanceM) &&
    (sensorsOnly === undefined || typeof sensorsOnly === "boolean") &&
    (mode === undefined || mode === "race" || mode === "ride") &&
    isNumber(summary.durationS) && isNumber(summary.minBalancePercent) && isNumber(summary.gapS) &&
    (summary.avgPower === undefined || isNumber(summary.avgPower)) &&
    (bonked === undefined || typeof bonked === "boolean") &&
    (note === undefined || typeof note === "string") &&
    (interrupted === undefined || typeof interrupted === "boolean") &&
    Array.isArray(exchanges) && exchanges.every(isExchange) &&
    // Journals saved before the coach spoke first have no alerts.
    (alerts === undefined || (Array.isArray(alerts) && alerts.every(isAlert)));
}

function isAlert(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return isNumber(value.atS) && typeof value.rule === "string" && typeof value.text === "string" &&
    (value.useful === undefined || typeof value.useful === "boolean");
}

function isExchange(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return isNumber(value.atS) && typeof value.question === "string" && typeof value.quickText === "string" &&
    (value.text === undefined || typeof value.text === "string") &&
    (value.verdict === undefined || typeof value.verdict === "string") &&
    (value.refused === undefined || typeof value.refused === "boolean") &&
    (value.ms === undefined || isNumber(value.ms)) &&
    (value.transcribeMs === undefined || isNumber(value.transcribeMs)) &&
    (value.useful === undefined || typeof value.useful === "boolean");
}
