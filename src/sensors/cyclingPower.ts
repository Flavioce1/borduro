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

/** Past this, the 16-bit clock of the crank events (it wraps every 64 s) no longer tells the time elapsed. */
const CLOCK_WRAP_MS = 60_000;
/** Faster than anyone pedals: the sensor restarted its counters. */
const MAX_PLAUSIBLE_RPM = 250;

/**
 * Derives cadence from the crank revolution counters.
 * The sensor does not send cadence directly: we divide revolutions by elapsed time.
 */
export class CadenceFromCrank {
  private previous: CrankData | undefined;
  private lastChangeMs: number | undefined;
  private cadence: number | undefined;
  /** The counters were seen standing still: nothing says when their last revolution was, on a 16-bit clock. */
  private atRest = false;

  /** With no new crank revolution for longer than this, you are considered to have stopped pedaling. */
  constructor(private readonly stopAfterMs = 3000) {}

  /**
   * Returns cadence in rpm. Undefined when two measurements cannot be compared: at the start, after a minute
   * without a crank revolution, or when the counters jump.
   */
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
      const sinceMs = this.lastChangeMs === undefined ? 0 : nowMs - this.lastChangeMs;
      const rpm = (revs / (ticks / 1024)) * 60;
      this.lastChangeMs = nowMs;
      if (sinceMs > CLOCK_WRAP_MS || rpm > MAX_PLAUSIBLE_RPM) this.cadence = undefined;
      // The first revolution after a stop is spread over the whole stop: not a cadence yet.
      else this.cadence = this.atRest || rpm < 60_000 / this.stopAfterMs ? 0 : rpm;
      this.atRest = false;
    } else if (this.lastChangeMs !== undefined && nowMs - this.lastChangeMs > this.stopAfterMs) {
      this.cadence = 0;
      this.atRest = true;
    }
    return this.cadence;
  }
}
