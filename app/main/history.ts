import fs from "node:fs";
import path from "node:path";
import { fitCriticalPower, type CriticalPowerModel } from "../../src/engine/criticalPower";
import { mergeCurves, powerCurve, toPerSecondPower, type PowerCurvePoint } from "../../src/engine/powerCurve";
import { parseFit } from "../../src/history/fit";
import { profileFromCurve } from "../../src/profile";
import type { Sample } from "../../src/types";

/** Dossier ou Zwift range les sorties (meme chemin relatif sur Mac et Windows). */
export const activitiesDir = (documents: string) => path.join(documents, "Zwift", "Activities");

/** Sorties terminees : on ignore le fichier en cours et les fichiers vides (moins de 10 Ko). */
export function listRides(dir: string): { file: string; sizeKb: number }[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".fit") && f !== "inProgressActivity.fit")
    .map((file) => ({ file, sizeKb: Math.round(fs.statSync(path.join(dir, file)).size / 1024) }))
    .filter((r) => r.sizeKb >= 10)
    .sort((a, b) => b.file.localeCompare(a.file));
}

export interface ProfileResult {
  curve: PowerCurvePoint[];
  model: CriticalPowerModel;
  safety: number;
  rides: number;
}

/** Calcule le profil (records et puissance critique) a partir de toutes les sorties locales. */
export async function computeProfile(dir: string, safety = 0.95): Promise<ProfileResult> {
  const rides = listRides(dir);
  if (rides.length === 0) throw new Error(`Aucune sortie trouvee dans ${dir}.`);
  const curves: PowerCurvePoint[][] = [];
  for (const r of rides) {
    const samples = await parseFit(await fs.promises.readFile(path.join(dir, r.file)));
    curves.push(powerCurve(toPerSecondPower(samples)));
  }
  const curve = mergeCurves(curves);
  const model = fitCriticalPower(profileFromCurve(curve, { safety }));
  return { curve, model, safety, rides: rides.length };
}

/** Charge une sortie pour le mode rejeu. */
export async function loadRide(dir: string, file: string): Promise<Sample[]> {
  // path.basename empeche de sortir du dossier Activities avec un nom de fichier piege.
  return parseFit(await fs.promises.readFile(path.join(dir, path.basename(file))));
}
