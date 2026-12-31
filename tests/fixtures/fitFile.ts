const FIT_EPOCH_S = 631_065_600; // 1989-12-31T00:00:00Z

/** Minimal FIT file with one "record" message per point (timestamp, distance, power), as the game writes it. */
export function fitFile(points: { atS: number; distanceM: number; power: number }[], recording: boolean): Buffer {
  const definition = Buffer.from([0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 5, 4, 0x86, 7, 2, 0x84]);
  const records = points.map((p) => {
    const b = Buffer.alloc(11);
    b.writeUInt8(0x00, 0);
    b.writeUInt32LE(p.atS - FIT_EPOCH_S, 1);
    b.writeUInt32LE(Math.round(p.distanceM * 100), 5);
    b.writeUInt16LE(p.power, 9);
    return b;
  });
  const data = Buffer.concat([definition, ...records]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(recording ? 0 : data.length, 4); // Zwift leaves 0 until the ride is saved
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, data, recording ? Buffer.alloc(0) : Buffer.alloc(2)]);
}

/** The checksum of the FIT format (CRC-16, polynomial 0xA001), one bit at a time. */
function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

export interface ExportedRide {
  startS: number;
  /** One record per second; undefined where the device measured no power. */
  powers: readonly (number | undefined)[];
  /** The heart rate of every record, for a device that has the sensor. */
  heartRate?: number;
  /** The session message some exporters leave out. */
  session?: { startS: number; elapsedS: number; timerS: number };
  /** Records without a time. */
  untimed?: boolean;
  wrongCrc?: boolean;
}

/**
 * A finished ride as another app exports it, with its checksum. The power field of the format has no sign: a negative
 * power is written in a field described by the file itself, as an accessory adds one.
 */
export function exportedRide({ startS, powers, heartRate, session, untimed = false, wrongCrc = false }: ExportedRide): Buffer {
  const described = powers.some((power) => power !== undefined && power < 0);
  const heart = Buffer.from(heartRate === undefined ? [] : [heartRate]);
  const fields = [
    ...(untimed ? [] : [253, 4, 0x86]),
    ...(heartRate === undefined ? [] : [3, 1, 0x02]),
    ...[5, 4, 0x86],
    ...(described ? [] : [7, 2, 0x84]),
  ];
  const parts: Buffer[] = [];
  if (described) {
    // "Field 0 of accessory 0 is a signed 16-bit number called power."
    parts.push(Buffer.from([0x42, 0, 0, 206, 0, 4, 0, 1, 0x02, 1, 1, 0x02, 2, 1, 0x02, 3, 6, 0x07]));
    parts.push(Buffer.from([0x02, 0, 0, 0x83, ...Buffer.from("power\0")]));
  }
  parts.push(Buffer.from([described ? 0x60 : 0x40, 0, 0, 20, 0, fields.length / 3, ...fields, ...(described ? [1, 0, 2, 0] : [])]));
  for (const [i, power] of powers.entries()) {
    const time = Buffer.alloc(untimed ? 0 : 4);
    if (!untimed) time.writeUInt32LE(startS + i - FIT_EPOCH_S);
    const rest = Buffer.alloc(6);
    rest.writeUInt32LE(i * 1000);
    if (described) rest.writeInt16LE(power ?? 0x7fff, 4);
    else rest.writeUInt16LE(power ?? 0xffff, 4);
    parts.push(Buffer.from([0x00]), time, heart, rest);
  }
  if (session) {
    const message = Buffer.alloc(13);
    message.writeUInt8(0x01);
    message.writeUInt32LE(session.startS - FIT_EPOCH_S, 1);
    message.writeUInt32LE(session.elapsedS * 1000, 5);
    message.writeUInt32LE(session.timerS * 1000, 9);
    parts.push(Buffer.from([0x41, 0, 0, 18, 0, 3, 2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86]), message);
  }
  const data = Buffer.concat(parts);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  header.writeUInt32LE(data.length, 4);
  header.write(".FIT", 8, "ascii");
  const content = Buffer.concat([header, data]);
  const crc = Buffer.alloc(2);
  crc.writeUInt16LE(crc16(content) ^ (wrongCrc ? 1 : 0));
  return Buffer.concat([content, crc]);
}

/** A ride followed by more messages than any device writes: the declared layout makes the file heavy, not its size. */
export function tooHeavy(ride: Buffer): Buffer {
  const layout = Buffer.from([0x41, 0, 0, 20, 0, 255, ...Array.from({ length: 255 }, () => [4, 0, 2]).flat()]);
  const file = Buffer.concat([ride.subarray(0, -2), layout, Buffer.alloc(40_000, 0x01), Buffer.alloc(2)]);
  file.writeUInt32LE(file.length - 16, 4);
  return file;
}
