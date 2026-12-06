import fs from "node:fs";
import path from "node:path";
import { fitCriticalPower, type CriticalPowerModel } from "../../src/engine/criticalPower";
import { mergeCurves, powerCurve, toPerSecondPower, type PowerCurvePoint } from "../../src/engine/powerCurve";
import { parseFit } from "../../src/history/fit";
import { profileFromCurve } from "../../src/profile";
import type { Sample } from "../../src/types";

/** Dossier ou Zwift range les sorties (meme chemin relatif sur Mac et Windows). */
export const activitiesDir = (documents: string) => path.join(documents, "Zwift", "Activities");

export interface RideInfo {
  file: string;
  sizeKb: number;
  sizeBytes: number;
  mtimeMs: number;
}

/** Sorties terminees : on ignore le fichier en cours et les fichiers vides (moins de 10 Ko). */
export function listRides(dir: string): RideInfo[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".fit") && f !== "inProgressActivity.fit")
    .flatMap((file) => {
      try {
        const stat = fs.statSync(path.join(dir, file));
        if (!stat.isFile()) return [];
        const sizeKb = Math.round(stat.size / 1024);
        if (sizeKb < 10) return [];
        return [{ file, sizeKb, sizeBytes: stat.size, mtimeMs: stat.mtimeMs }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.file.localeCompare(a.file));
}

export interface ProfileResult {
  curve: PowerCurvePoint[];
  model: CriticalPowerModel;
  safety: number;
  rides: number;
  /** Nombre de sorties importees (Garmin / Strava .fit) incluses dans le dossier supplementaire. */
  importedRides: number;
  /** Nombre de fichiers FIT illisibles ignores. */
  skipped: number;
  /** Fenetre demandee en jours (0 = tout l'historique). */
  windowDays: number;
  /** Vrai si le calcul a du basculer sur tout l'historique faute de donnees recentes. */
  usedAllHistory: boolean;
}

export interface ComputeProfileOptions {
  safety?: number;
  /** 0 = tout l'historique ; sinon sorties des N derniers jours. */
  windowDays?: number;
  /** Dossiers supplementaires (ex. fichiers .fit importes depuis Garmin / Strava). */
  extraDirs?: string[];
  /** Fichier JSON de cache des courbes par sortie (evite de relire tous les FIT a chaque lancement). */
  cacheFile?: string;
  nowMs?: number;
}

interface CacheEntry {
  sizeBytes: number;
  mtimeMs: number;
  curve: PowerCurvePoint[];
}

type CurveCache = Record<string, CacheEntry>;

function readCache(cacheFile?: string): CurveCache {
  if (!cacheFile) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as unknown;
    return typeof raw === "object" && raw !== null ? (raw as CurveCache) : {};
  } catch {
    return {};
  }
}

async function writeCache(cacheFile: string | undefined, cache: CurveCache): Promise<void> {
  if (!cacheFile) return;
  try {
    await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.promises.writeFile(cacheFile, JSON.stringify(cache));
  } catch {
    // Le cache est une optimisation : son echec ne doit jamais bloquer le profil.
  }
}

/** Date de la sortie : tiree du nom Zwift (YYYY-MM-DD-HH-MM-SS) si present, sinon date fichier. */
function rideTimestampMs(ride: RideInfo): number {
  const m = ride.file.match(/^(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})-(\d{2})(?:-(\d{2}))?)?/);
  if (m) {
    const ts = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
    );
    if (Number.isFinite(ts)) return ts;
  }
  return ride.mtimeMs;
}

/** Calcule le profil (records et puissance critique) a partir des sorties locales, avec cache et tolerance aux erreurs. */
export async function computeProfile(
  dir: string,
  safetyOrOptions: number | ComputeProfileOptions = 0.95,
): Promise<ProfileResult> {
  const opts: ComputeProfileOptions =
    typeof safetyOrOptions === "number" ? { safety: safetyOrOptions } : safetyOrOptions;
  const safety = opts.safety ?? 0.95;
  const windowDays = opts.windowDays ?? 0;
  const nowMs = opts.nowMs ?? Date.now();

  const primaryRides = listRides(dir).map((ride) => ({ dir, ride, imported: false }));
  const extraRides = (opts.extraDirs ?? []).flatMap((extraDir) =>
    listRides(extraDir).map((ride) => ({ dir: extraDir, ride, imported: true })),
  );
  const allEntries = [...primaryRides, ...extraRides];
  if (allEntries.length === 0) throw new Error(`Aucune sortie trouvee dans ${dir}.`);

  const cache = readCache(opts.cacheFile);
  let cacheDirty = false;
  const nextCache: CurveCache = {};

  const parsed: { ride: RideInfo; imported: boolean; curve: PowerCurvePoint[] }[] = [];
  let skipped = 0;

  for (const entry of allEntries) {
    const { dir: sourceDir, ride, imported } = entry;
    const key = `${sourceDir}:${ride.file}`;
    const hit = cache[key];
    if (hit && hit.sizeBytes === ride.sizeBytes && hit.mtimeMs === ride.mtimeMs && Array.isArray(hit.curve)) {
      nextCache[key] = hit;
      parsed.push({ ride, imported, curve: hit.curve });
      continue;
    }
    try {
      const samples = await parseFit(await fs.promises.readFile(path.join(sourceDir, ride.file)));
      const curve = powerCurve(toPerSecondPower(samples));
      nextCache[key] = { sizeBytes: ride.sizeBytes, mtimeMs: ride.mtimeMs, curve };
      cacheDirty = true;
      parsed.push({ ride, imported, curve });
    } catch {
      skipped += 1;
    }
  }

  if (cacheDirty || Object.keys(nextCache).length !== Object.keys(cache).length) {
    await writeCache(opts.cacheFile, nextCache);
  }

  if (parsed.length === 0) {
    throw new Error(`Aucune sortie exploitable dans ${dir} (${skipped} fichier${skipped > 1 ? "s" : ""} illisible${skipped > 1 ? "s" : ""}).`);
  }

  const buildFrom = (subset: { ride: RideInfo; imported: boolean; curve: PowerCurvePoint[] }[]) => {
    const curve = mergeCurves(subset.map((item) => item.curve));
    const model = fitCriticalPower(profileFromCurve(curve, { safety }));
    const importedRides = subset.filter((item) => item.imported).length;
    return { curve, model, rides: subset.length, importedRides };
  };

  if (windowDays > 0) {
    const cutoff = nowMs - windowDays * 86_400_000;
    const recent = parsed.filter(({ ride }) => rideTimestampMs(ride) >= cutoff);
    if (recent.length > 0) {
      try {
        const result = buildFrom(recent);
        return { ...result, safety, skipped, windowDays, usedAllHistory: false };
      } catch {
        // Pas assez d'efforts recents (ex. aucune sortie > 20 min) : on bascule sur tout l'historique.
      }
    }
    const fallback = buildFrom(parsed);
    return { ...fallback, safety, skipped, windowDays, usedAllHistory: true };
  }

  const result = buildFrom(parsed);
  return { ...result, safety, skipped, windowDays: 0, usedAllHistory: false };
}

/** Copie des fichiers .fit externes (Garmin Connect, export Strava...) dans le dossier d'import local. */
export async function importFitFiles(filePaths: readonly string[], importDir: string): Promise<number> {
  await fs.promises.mkdir(importDir, { recursive: true });
  let count = 0;
  for (const src of filePaths) {
    if (!src.toLowerCase().endsWith(".fit")) continue;
    const base = path.basename(src);
    const dest = path.join(importDir, base);
    try {
      await fs.promises.copyFile(src, dest);
      count += 1;
    } catch {
      // Ignore les fichiers inaccessibles.
    }
  }
  return count;
}

/** Charge une sortie pour le mode rejeu. */
export async function loadRide(dir: string, file: string): Promise<Sample[]> {
  // path.basename empeche de sortir du dossier Activities avec un nom de fichier piege.
  return parseFit(await fs.promises.readFile(path.join(dir, path.basename(file))));
}
