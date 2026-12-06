/**
 * Parser for the standard Bluetooth "Heart Rate" profile (service 0x180D).
 * "Heart Rate Measurement" characteristic (0x2A37).
 */

export interface HeartRateMeasurement {
  bpm: number;
  /** false if the strap reports poor skin contact. undefined if not supported. */
  contact?: boolean;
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
