/**
 * Parser for the standard Bluetooth "Cycling Power" profile (service 0x1818).
 * "Cycling Power Measurement" characteristic (0x2A63): power + crank revolutions.
 * Specification: Bluetooth SIG, Cycling Power Service 1.1.
 */

export interface CrankData {
  /** Cumulative crank revolutions (16-bit counter, wraps to 0 after 65535). */
  revolutions: number;
  /** Time of the last crank event, in 1/1024 s (16-bit counter, wraps to 0). */
  eventTime1024: number;
}

export interface CyclingPowerMeasurement {
  /** Instantaneous power in watts. */
  power: number;
  crank?: CrankData;
}

// Bits of the "flags" field that announce the optional fields placed before the crank data.
const PEDAL_BALANCE = 1 << 0; // 1 byte
const ACCUMULATED_TORQUE = 1 << 2; // 2 bytes
const WHEEL_DATA = 1 << 4; // 4 + 2 bytes
const CRANK_DATA = 1 << 5; // 2 + 2 bytes

export function parseCyclingPower(view: DataView): CyclingPowerMeasurement {
  if (view.byteLength < 4) throw new Error("Cycling Power frame too short.");
  const flags = view.getUint16(0, true);
  const power = view.getInt16(2, true);
  let offset = 4;
  if (flags & PEDAL_BALANCE) offset += 1;
  if (flags & ACCUMULATED_TORQUE) offset += 2;
  if (flags & WHEEL_DATA) offset += 6;

  const result: CyclingPowerMeasurement = { power };
  if (flags & CRANK_DATA) {
    if (view.byteLength < offset + 4) throw new Error("Cycling Power frame truncated (crank data).");
    result.crank = {
      revolutions: view.getUint16(offset, true),
      eventTime1024: view.getUint16(offset + 2, true),
    };
  }
  return result;
}

/**
 * Derives cadence from the crank revolution counters.
 * The sensor does not send cadence directly: we divide revolutions by elapsed time.
 */
export class CadenceFromCrank {
  private previous: CrankData | undefined;
  private lastChangeMs: number | undefined;
  private cadence: number | undefined;

  /** With no new crank revolution for longer than this, you are considered to have stopped pedaling. */
  constructor(private readonly stopAfterMs = 3000) {}

  /** Returns cadence in rpm (undefined until two measurements have arrived). */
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
