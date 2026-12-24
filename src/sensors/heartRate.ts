/**
 * Parser for the standard Bluetooth "Heart Rate" profile (service 0x180D).
 * "Heart Rate Measurement" characteristic (0x2A37).
 */

export interface HeartRateMeasurement {
  bpm: number;
  /** false if the strap reports poor skin contact. undefined if not supported. */
  contact?: boolean;
}

/** Without skin contact, a heart rate repeated for longer than this is the strap's last value, not a measurement. */
const FROZEN_AFTER_MS = 10_000;

/**
 * Spots a strap that lost the skin and keeps repeating its last heart rate. A steady heart rate with good contact, or
 * from a strap that does not report contact, is never called frozen: it can be real.
 */
export class FrozenHeartRate {
  private held: { bpm: number; sinceMs: number } | undefined;

  update(m: HeartRateMeasurement, nowMs: number): boolean {
    if (m.contact !== false) {
      this.held = undefined;
      return false;
    }
    if (this.held?.bpm !== m.bpm) this.held = { bpm: m.bpm, sinceMs: nowMs };
    return nowMs - this.held.sinceMs > FROZEN_AFTER_MS;
  }
}

export function parseHeartRate(view: DataView): HeartRateMeasurement {
  if (view.byteLength < 2) throw new Error("Heart Rate frame too short.");
  const flags = view.getUint8(0);
  const is16bit = (flags & 0x01) !== 0;
  if (is16bit && view.byteLength < 3) throw new Error("Heart Rate frame truncated.");
  const bpm = is16bit ? view.getUint16(1, true) : view.getUint8(1);
  const contactSupported = (flags & 0x04) !== 0;
  const result: HeartRateMeasurement = { bpm };
  if (contactSupported) result.contact = (flags & 0x02) !== 0;
  return result;
}
