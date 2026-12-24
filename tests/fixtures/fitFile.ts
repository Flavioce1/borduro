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

/** A ride followed by more messages than any device writes: the declared layout makes the file heavy, not its size. */
export function tooHeavy(ride: Buffer): Buffer {
  const layout = Buffer.from([0x41, 0, 0, 20, 0, 255, ...Array.from({ length: 255 }, () => [4, 0, 2]).flat()]);
  const file = Buffer.concat([ride.subarray(0, -2), layout, Buffer.alloc(40_000, 0x01), Buffer.alloc(2)]);
  file.writeUInt32LE(file.length - 16, 4);
  return file;
}
