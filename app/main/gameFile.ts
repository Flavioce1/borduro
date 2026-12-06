import fs from "node:fs";
import path from "node:path";
import { parseFitDetailed } from "../../src/history/fit";
import { progressFromSamples } from "../../src/race/gameProgress";
import type { GameProgressMessage } from "../shared/api";

/**
 * Surveille le fichier "inProgressActivity.fit" que Zwift ecrit pendant la sortie.
 * Lecture seule : on ne modifie jamais le fichier. Meme chemin sur Mac et Windows (Documents/Zwift/Activities).
 */
export function watchGameFile(activitiesDir: string, send: (m: GameProgressMessage) => void): () => void {
  const file = path.join(activitiesDir, "inProgressActivity.fit");
  let previousMtimeMs: number | undefined;
  let reading = false;
  let pendingMtimeMs: number | undefined;
  let stopped = false;

  const read = async (mtimeMs: number) => {
    if (stopped) return;
    if (reading) {
      pendingMtimeMs = mtimeMs;
      return;
    }
    reading = true;
    const writeIntervalS = previousMtimeMs === undefined ? undefined : (mtimeMs - previousMtimeMs) / 1000;
    previousMtimeMs = mtimeMs;
    try {
      const { startMs, samples } = await parseFitDetailed(await fs.promises.readFile(file));
      if (stopped) return;
      const progress = startMs === undefined ? undefined : progressFromSamples(startMs, samples);
      send({ progress, fileMtimeMs: mtimeMs, writeIntervalS });
    } catch (e) {
      if (!stopped) {
        // Fichier en cours d'ecriture par Zwift : on le signale, on reessaiera a la prochaine ecriture.
        send({ progress: undefined, fileMtimeMs: mtimeMs, writeIntervalS, error: String(e) });
      }
    } finally {
      reading = false;
      const next = pendingMtimeMs;
      pendingMtimeMs = undefined;
      if (!stopped && next !== undefined && next !== previousMtimeMs) {
        void read(next);
      }
    }
  };

  // watchFile verifie la date du fichier chaque seconde : simple et identique sur Mac et Windows.
  const onChange = (curr: fs.Stats) => {
    if (!stopped && curr.mtimeMs > 0 && curr.mtimeMs !== previousMtimeMs) void read(curr.mtimeMs);
  };
  fs.watchFile(file, { interval: 1000 }, onChange);
  fs.promises.stat(file).then(onChange, () => undefined);
  return () => {
    stopped = true;
    fs.unwatchFile(file, onChange);
  };
}

/**
 * Surveille l'apparition de nouvelles sorties .fit terminees dans Activities,
 * afin de recalculer automatiquement le profil sans redemarrer l'application.
 */
export function watchActivitiesDir(activitiesDir: string, onNewRide: () => void): () => void {
  if (!fs.existsSync(activitiesDir)) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: fs.FSWatcher | undefined;

  try {
    watcher = fs.watch(activitiesDir, (_eventType, filename) => {
      if (typeof filename !== "string") return;
      const lower = filename.toLowerCase();
      if (!lower.endsWith(".fit") || lower === "inprogressactivity.fit") return;
      clearTimeout(timer);
      timer = setTimeout(() => onNewRide(), 1500);
    });
    watcher.on("error", () => undefined);
  } catch {
    return () => undefined;
  }

  return () => {
    clearTimeout(timer);
    watcher?.close();
  };
}
