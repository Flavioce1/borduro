import fs from "node:fs";
import path from "node:path";
import { parseFitDetailed } from "../../src/history/fit";
import { progressFromSamples } from "../../src/race/gameProgress";
import type { GameProgressMessage } from "../shared/api";

/**
 * Surveille le fichier "inProgressActivity.fit" que Zwift ecrit pendant la sortie.
 * Lecture seule : on ne modifie jamais le fichier. Meme chemin sur Mac et Windows (dossier Documents).
 */
export function watchGameFile(documentsDir: string, send: (m: GameProgressMessage) => void): () => void {
  const file = path.join(documentsDir, "Zwift", "Activities", "inProgressActivity.fit");
  let previousMtimeMs: number | undefined;

  const read = async (mtimeMs: number) => {
    const writeIntervalS = previousMtimeMs === undefined ? undefined : (mtimeMs - previousMtimeMs) / 1000;
    previousMtimeMs = mtimeMs;
    try {
      const { startMs, samples } = await parseFitDetailed(await fs.promises.readFile(file));
      const progress = startMs === undefined ? undefined : progressFromSamples(startMs, samples);
      send({ progress, fileMtimeMs: mtimeMs, writeIntervalS });
    } catch (e) {
      // Fichier en cours d'ecriture par Zwift : on le signale, on reessaiera a la prochaine ecriture.
      send({ progress: undefined, fileMtimeMs: mtimeMs, writeIntervalS, error: String(e) });
    }
  };

  // watchFile verifie la date du fichier chaque seconde : simple et identique sur Mac et Windows.
  const onChange = (curr: fs.Stats) => {
    if (curr.mtimeMs > 0 && curr.mtimeMs !== previousMtimeMs) void read(curr.mtimeMs);
  };
  fs.watchFile(file, { interval: 1000 }, onChange);
  fs.promises.stat(file).then(onChange, () => undefined);
  return () => fs.unwatchFile(file, onChange);
}
