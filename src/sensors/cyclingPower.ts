/**
 * Lecture du profil Bluetooth standard "Cycling Power" (service 0x1818).
 * Caracteristique "Cycling Power Measurement" (0x2A63) : puissance + tours de pedalier.
 * Specification : Bluetooth SIG, Cycling Power Service 1.1.
 */

export interface CrankData {
  /** Nombre cumule de tours de pedalier (compteur 16 bits, repasse a 0 apres 65535). */
  revolutions: number;
  /** Instant du dernier tour, en 1/1024 s (compteur 16 bits, repasse a 0). */
  eventTime1024: number;
}

export interface CyclingPowerMeasurement {
  /** Puissance instantanee en watts. */
  power: number;
  crank?: CrankData;
}

// Bits du champ "flags" qui annoncent les champs optionnels places avant les donnees pedalier.
const PEDAL_BALANCE = 1 << 0; // 1 octet
const ACCUMULATED_TORQUE = 1 << 2; // 2 octets
const WHEEL_DATA = 1 << 4; // 4 + 2 octets
const CRANK_DATA = 1 << 5; // 2 + 2 octets

export function parseCyclingPower(view: DataView): CyclingPowerMeasurement {
  if (view.byteLength < 4) throw new Error("Trame Cycling Power trop courte.");
  const flags = view.getUint16(0, true);
  const power = view.getInt16(2, true);
  let offset = 4;
  if (flags & PEDAL_BALANCE) offset += 1;
  if (flags & ACCUMULATED_TORQUE) offset += 2;
  if (flags & WHEEL_DATA) offset += 6;

  const result: CyclingPowerMeasurement = { power };
  if (flags & CRANK_DATA) {
    if (view.byteLength < offset + 4) throw new Error("Trame Cycling Power tronquee (pedalier).");
    result.crank = {
      revolutions: view.getUint16(offset, true),
      eventTime1024: view.getUint16(offset + 2, true),
    };
  }
  return result;
}

/**
 * Calcule la cadence a partir des compteurs de tours de pedalier.
 * Le capteur n'envoie pas la cadence directement : on divise les tours par le temps ecoule.
 */
export class CadenceFromCrank {
  private previous: CrankData | undefined;
  private lastChangeMs: number | undefined;
  private cadence: number | undefined;

  /** Au-dela de ce delai sans nouveau tour de pedalier, on considere que tu ne pedales plus. */
  constructor(private readonly stopAfterMs = 3000) {}

  /** Renvoie la cadence en tr/min (undefined tant qu'on n'a pas deux mesures). */
  update(crank: CrankData, nowMs: number): number | undefined {
    const prev = this.previous;
    this.previous = crank;
    if (prev === undefined) {
      this.lastChangeMs = nowMs;
      return undefined;
    }
    const revs = (crank.revolutions - prev.revolutions + 0x10000) % 0x10000;
    const ticks = (crank.eventTime1024 - prev.eventTime1024 + 0x10000) % 0x10000;
    if (revs > 0 && ticks > 0) {
      this.cadence = (revs / (ticks / 1024)) * 60;
      this.lastChangeMs = nowMs;
    } else if (this.lastChangeMs !== undefined && nowMs - this.lastChangeMs > this.stopAfterMs) {
      this.cadence = 0;
    }
    return this.cadence;
  }
}
