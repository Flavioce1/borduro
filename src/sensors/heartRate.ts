/**
 * Lecture du profil Bluetooth standard "Heart Rate" (service 0x180D).
 * Caracteristique "Heart Rate Measurement" (0x2A37).
 */

export interface HeartRateMeasurement {
  bpm: number;
  /** false si la ceinture signale un mauvais contact avec la peau. undefined si non gere. */
  contact?: boolean;
}

export function parseHeartRate(view: DataView): HeartRateMeasurement {
  if (view.byteLength < 2) throw new Error("Trame Heart Rate trop courte.");
  const flags = view.getUint8(0);
  const is16bit = (flags & 0x01) !== 0;
  if (is16bit && view.byteLength < 3) throw new Error("Trame Heart Rate tronquee.");
  const bpm = is16bit ? view.getUint16(1, true) : view.getUint8(1);
  const contactSupported = (flags & 0x04) !== 0;
  const result: HeartRateMeasurement = { bpm };
  if (contactSupported) result.contact = (flags & 0x02) !== 0;
  return result;
}
