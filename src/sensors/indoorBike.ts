/**
 * Parser for the standard Bluetooth "Fitness Machine" profile (service 0x1826), used by smart trainers.
 * "Indoor Bike Data" characteristic (0x2AD2). Mainly used to get cadence
 * when the trainer's Cycling Power profile does not send crank revolutions.
 * Read-only: no command is ever sent to the trainer.
 */

export interface IndoorBikeData {
  /** Speed computed by the trainer (not the in-game speed). */
  speedKmh?: number;
  cadence?: number;
  power?: number;
  hr?: number;
}

// Size in bytes of each optional field, in specification order.
// Bit 0 is inverted: 0 means "instantaneous speed present".
const FIELDS: { bit: number; size: number; key?: keyof IndoorBikeData }[] = [
  { bit: 1, size: 2 }, // average speed
  { bit: 2, size: 2, key: "cadence" },
  { bit: 3, size: 2 }, // average cadence
  { bit: 4, size: 3 }, // total distance
  { bit: 5, size: 2 }, // resistance level
  { bit: 6, size: 2, key: "power" },
  { bit: 7, size: 2 }, // average power
  { bit: 8, size: 5 }, // expended energy
  { bit: 9, size: 1, key: "hr" },
];

export function parseIndoorBikeData(view: DataView): IndoorBikeData {
  if (view.byteLength < 2) throw new Error("Indoor Bike Data frame too short.");
  const flags = view.getUint16(0, true);
  const out: IndoorBikeData = {};
  let offset = 2;
  const need = (size: number) => {
    if (view.byteLength < offset + size) throw new Error("Indoor Bike Data frame truncated.");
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
