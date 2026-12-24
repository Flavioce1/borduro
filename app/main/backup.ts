import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { GAME_NAMES } from "../../src/game/running";
import { checkFitWeight } from "../../src/history/fit";
import type { RaceJournal } from "../shared/api";
import { backupSettings, type Settings } from "../shared/settings";
import { importDestination } from "./history";
import { isJournal, listRaces, renameWithRetry, saveRace, withReadableDrawings, writeFileAtomic } from "./raceJournal";

/**
 * A backup of the rider's data: one gzip file of JSON lines, a header, the settings, one line per race and per imported
 * ride, then a line with the counts, so that a file cut short is never taken for a whole one.
 *
 * It never holds a key, a token or an address (see backupSettings), nor the rides read from Strava, which stay only
 * while access is granted. A file to restore may come from anyone: it is read once in full and checked before anything
 * is written, it names no path, and restoring only adds races and rides.
 */
const FORMAT = "borduro-backup";
const VERSION = 1;
export const BACKUP_EXTENSION = "borduro";

export interface BackupLimits {
  /** One line: an imported ride, in base64, is the longest. */
  lineBytes: number;
  /** The whole file once decompressed: a small file can hide a huge one. */
  totalBytes: number;
  entries: number;
  /** One race, then all of them, by weight (see raceWeight). A real race weighs well under 200 kB. */
  raceBytes: number;
  allRacesBytes: number;
}
const LIMITS: BackupLimits = {
  lineBytes: 48 * 1024 * 1024,
  totalBytes: 2 * 1024 ** 3,
  entries: 20_000,
  raceBytes: 1024 ** 2,
  allRacesBytes: 128 * 1024 ** 2,
};

/** `damaged` also stands for a file that is not a backup. */
export class BackupError extends Error {
  constructor(readonly reason: "damaged" | "newer" | "too-large") {
    super(`Backup ${reason}`);
  }
}

type BackupRecord =
  | { type: "settings"; settings: Partial<Settings> }
  | { type: "race"; race: RaceJournal }
  | { type: "ride"; name: string; content: Buffer };

export interface BackupFolders {
  raceDir: string;
  importDir: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Journals are dated by the app itself; the date also names the file, so nothing else is accepted. */
const isIsoDate = (date: string) => Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date;

/**
 * What a race costs once read: its text, plus the objects and lists in it, which take far more memory than the two
 * characters they are written with. The whole journal is read at every launch, so races too heavy to be read would
 * keep the app from opening, and the rider from deleting them.
 */
function raceWeight(line: string): number {
  let weight = Buffer.byteLength(line);
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code === 0x7b || code === 0x5b) weight += 64;
  }
  return weight;
}

/** Counts the races of one backup, written or read. */
function raceScale(limits: BackupLimits): (line: string) => void {
  let all = 0;
  return (line) => {
    const weight = raceWeight(line);
    all += weight;
    if (weight > limits.raceBytes || all > limits.allRacesBytes) throw new BackupError("too-large");
  };
}

/** A ride the app can read: one far too heavy would be refused at every launch. */
function isRide(content: Buffer): boolean {
  if (content.length < 12 || content.toString("latin1", 8, 12) !== ".FIT") return false;
  try {
    checkFitWeight(content);
    return true;
  } catch {
    return false;
  }
}

/** The name of an imported ride as a plain file name on every system: no folder, no reserved character or name. */
function rideFileName(name: string): string {
  const base = name.replace(/\.fit$/i, "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^[. ]+/, "").slice(0, 150);
  return `${/^(con|prn|aux|nul|com\d|lpt\d)?(\.|$)/i.test(base) ? `_${base}` : base}.fit`;
}

/** Writes the backup next to its final place, then renames it: a failure leaves no half file, nor harms an older one. */
export async function writeBackup(
  file: string,
  settings: Settings,
  { raceDir, importDir }: BackupFolders,
  limits: BackupLimits = LIMITS,
): Promise<{ races: number; rides: number }> {
  const races = (await listRaces(raceDir)).filter((race) => isIsoDate(race.date));
  const rideFiles = (await fs.promises.readdir(importDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  })).filter((entry) => entry.isFile() && /\.fit$/i.test(entry.name));

  let total = 0;
  let rides = 0;
  const line = (value: object) => {
    const text = `${JSON.stringify(value)}\n`;
    const bytes = Buffer.byteLength(text);
    total += bytes;
    if (bytes > limits.lineBytes || total > limits.totalBytes) throw new BackupError("too-large");
    return text;
  };
  const weighRace = raceScale(limits);
  async function* lines() {
    if (races.length + rideFiles.length > limits.entries) throw new BackupError("too-large");
    yield line({ format: FORMAT, version: VERSION, createdAt: new Date().toISOString() });
    yield line({ type: "settings", settings: backupSettings(settings) });
    for (const race of races) {
      const text = line({ type: "race", race });
      weighRace(text);
      yield text;
    }
    for (const { name } of rideFiles) {
      const content = await fs.promises.readFile(path.join(importDir, name));
      if (!isRide(content)) continue;
      yield line({ type: "ride", name, data: content.toString("base64") });
      rides++;
    }
    yield line({ type: "end", races: races.length, rides });
  }

  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await pipeline(Readable.from(lines()), createGzip(), fs.createWriteStream(temp, { flags: "wx", mode: 0o600, flush: true }));
    await renameWithRetry(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw error;
  }
  return { races: races.length, rides };
}

async function* readLines(file: string, limits: BackupLimits): AsyncGenerator<string> {
  // Opened first: a file that cannot be read is not a damaged one.
  const handle = await fs.promises.open(file, "r");
  const gunzip = createGunzip();
  const reading = pipeline(handle.createReadStream(), gunzip).catch(() => undefined);
  try {
    let total = 0;
    let held: Buffer[] = [];
    let heldBytes = 0;
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > limits.totalBytes) throw new BackupError("too-large");
      let from = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, from)) {
        yield Buffer.concat([...held, chunk.subarray(from, end)]).toString("utf8");
        held = [];
        heldBytes = 0;
        from = end + 1;
      }
      held.push(chunk.subarray(from));
      heldBytes += chunk.length - from;
      if (heldBytes > limits.lineBytes) throw new BackupError("too-large");
    }
    if (heldBytes > 0) throw new BackupError("damaged");
  } finally {
    gunzip.destroy();
    await reading;
    await handle.close().catch(() => undefined);
  }
}

function parseLine(line: string): Record<string, unknown> {
  const value: unknown = JSON.parse(line);
  if (!isRecord(value)) throw new BackupError("damaged");
  return value;
}

function readRecord(value: Record<string, unknown>): BackupRecord {
  if (value.type === "settings" && isRecord(value.settings)) {
    return { type: "settings", settings: backupSettings(value.settings) };
  }
  if (value.type === "race" && isJournal(value.race) && isIsoDate(value.race.date)) {
    const { game, ...race } = withReadableDrawings(value.race);
    // The review looks the game up by name: one it does not know is left out.
    return { type: "race", race: { ...race, ...(typeof game === "string" && Object.hasOwn(GAME_NAMES, game) && { game }) } };
  }
  if (value.type === "ride" && typeof value.name === "string" && typeof value.data === "string") {
    const content = Buffer.from(value.data, "base64");
    if (isRide(content)) return { type: "ride", name: rideFileName(value.name), content };
  }
  throw new BackupError("damaged");
}

/** Every entry of a backup, each checked. Throws a BackupError at the first thing wrong, a missing end included. */
async function* readBackup(file: string, limits: BackupLimits): AsyncGenerator<BackupRecord> {
  const count = { settings: 0, race: 0, ride: 0 };
  let header = false;
  let ended = false;
  const weighRace = raceScale(limits);
  try {
    for await (const line of readLines(file, limits)) {
      // Only a ride may be long: anything else is refused before it is parsed.
      if (line.length > limits.raceBytes && !line.startsWith('{"type":"ride",')) throw new BackupError("too-large");
      const value = parseLine(line);
      if (!header) {
        if (value.format !== FORMAT || typeof value.version !== "number") throw new BackupError("damaged");
        if (value.version > VERSION) throw new BackupError("newer");
        header = true;
      } else if (ended) {
        throw new BackupError("damaged");
      } else if (value.type === "end") {
        if (value.races !== count.race || value.rides !== count.ride) throw new BackupError("damaged");
        ended = true;
      } else {
        if (value.type === "race") weighRace(line);
        const record = readRecord(value);
        count[record.type]++;
        if (count.settings > 1) throw new BackupError("damaged");
        if (count.race + count.ride > limits.entries) throw new BackupError("too-large");
        yield record;
      }
    }
  } catch (error) {
    // Not gzip, cut short, a wrong checksum or not JSON: the file is damaged. A disk that fails says so itself.
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof SyntaxError || error instanceof RangeError || code?.startsWith("Z_")) throw new BackupError("damaged");
    throw error;
  }
  if (!ended) throw new BackupError("damaged");
}

export interface Restored {
  /** For the settings store, which checks each value; the caller applies them last. */
  settings: Partial<Settings>;
  races: number;
  rides: number;
  /** Races and rides that were already on this computer, left as they are. */
  known: number;
}

/**
 * Adds the races and imported rides of a backup that are not on this computer. The whole file is checked first, so a
 * damaged one changes nothing. Each file is then written whole or not at all; after a failure (disk full), what was
 * added stays and restoring again adds the rest.
 */
export async function restoreBackup(file: string, { raceDir, importDir }: BackupFolders, limits: BackupLimits = LIMITS): Promise<Restored> {
  for await (const _record of readBackup(file, limits));

  const result: Restored = { settings: {}, races: 0, rides: 0, known: 0 };
  const saved = new Set((await listRaces(raceDir)).map((race) => race.date));
  await fs.promises.mkdir(importDir, { recursive: true });
  for await (const record of readBackup(file, limits)) {
    if (record.type === "settings") {
      result.settings = record.settings;
    } else if (record.type === "race") {
      // The race on this computer wins: its ratings may be newer. One that can no longer be read is replaced.
      if (saved.has(record.race.date)) {
        result.known++;
        continue;
      }
      await saveRace(raceDir, record.race);
      saved.add(record.race.date);
      result.races++;
    } else if (await addRide(importDir, record.name, record.content)) {
      result.rides++;
    } else {
      result.known++;
    }
  }
  return result;
}

/** False when the same ride is already there; another ride of the same name gets a number. */
async function addRide(importDir: string, name: string, content: Buffer): Promise<boolean> {
  const target = await importDestination(name, importDir, content);
  if (fs.existsSync(target)) return false;
  await writeFileAtomic(target, content);
  return true;
}
