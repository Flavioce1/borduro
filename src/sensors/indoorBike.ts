/**
 * Lecture du profil Bluetooth standard "Fitness Machine" (service 0x1826), utilise par les home-trainers.
 * Caracteristique "Indoor Bike Data" (0x2AD2). Sert surtout a obtenir la cadence
 * quand le profil Cycling Power du home-trainer n'envoie pas les tours de pedalier.
 * On ne fait que lire : aucune commande n'est envoyee au home-trainer.
 */

export interface IndoorBikeData {
  /** Vitesse calculee par le home-trainer (pas celle du jeu). */
  speedKmh?: number;
  cadence?: number;
  power?: number;
  hr?: number;
}

// Taille en octets de chaque champ optionnel, dans l'ordre de la specification.
// Le bit 0 est inverse : 0 signifie "vitesse instantanee presente".
const FIELDS: { bit: number; size: number; key?: keyof IndoorBikeData }[] = [
  { bit: 1, size: 2 }, // vitesse moyenne
  { bit: 2, size: 2, key: "cadence" },
  { bit: 3, size: 2 }, // cadence moyenne
  { bit: 4, size: 3 }, // distance totale
  { bit: 5, size: 2 }, // niveau de resistance
  { bit: 6, size: 2, key: "power" },
  { bit: 7, size: 2 }, // puissance moyenne
  { bit: 8, size: 5 }, // energie depensee
  { bit: 9, size: 1, key: "hr" },
];

export function parseIndoorBikeData(view: DataView): IndoorBikeData {
  if (view.byteLength < 2) throw new Error("Trame Indoor Bike Data trop courte.");
  const flags = view.getUint16(0, true);
  const out: IndoorBikeData = {};
  let offset = 2;
  const need = (size: number) => {
    if (view.byteLength < offset + size) throw new Error("Trame Indoor Bike Data tronquee.");
  };

  if ((flags & 1) === 0) {
    need(2);
    out.speedKmh = view.getUint16(offset, true) / 100;
    offset += 2;
  }
  for (const f of FIELDS) {
    if ((flags & (1 << f.bit)) === 0) continue;
    need(f.size);
    if (f.key === "cadence") out.cadence = view.getUint16(offset, true) / 2;
    if (f.key === "power") out.power = view.getInt16(offset, true);
    if (f.key === "hr") out.hr = view.getUint8(offset);
    offset += f.size;
  }
  return out;
}
