import { checkFitWeight, isRecordingFit, parseFitDetailed } from "../../src/history/fit";
import type { Sample } from "../../src/types";

type Ride = Awaited<ReturnType<typeof parseFitDetailed>>;

/** How the messages of one kind are written, as last defined in the file. */
interface Layout {
  /** The definition itself. */
  definition: Buffer;
  /** Bytes of a message, its header included. */
  size: number;
  /** Where the time is in a record of the ride. */
  timeAt?: number;
}

/** A file read up to the end of one of its messages. */
interface Known extends Ride {
  bytes: Buffer;
  layouts: ReadonlyMap<number, Layout>;
  /** Earliest and latest record, in the file's own seconds. */
  firstS: number;
  lastS: number;
}

const RECORD = 20;
const TIMESTAMP = 253;
const UINT32 = 0x86;
/** With records further apart than this, the ride is decoded whole: those far from its middle are left out (withoutStrayTimes). */
const MAX_SPAN_S = 24 * 3600;

const unread = (header: Buffer): Known => ({ bytes: header, layouts: new Map(), firstS: Infinity, lastS: -Infinity, startMs: undefined, samples: [] });

/** Undefined when the messages are not written the usual way (order of the bytes, type of the time). */
function layoutOf(definition: Buffer): Layout | undefined {
  if (definition[2] !== 0) return undefined;
  const isRecord = definition.readUInt16LE(3) === RECORD;
  const layout: Layout = { definition, size: 1 };
  for (let i = 6; i < definition.length; i += 3) {
    const size = definition.readUInt8(i + 1);
    if (isRecord && definition[i] === TIMESTAMP) {
      if (size !== 4 || definition[i + 2] !== UINT32) return undefined;
      layout.timeAt = layout.size;
    }
    layout.size += size;
  }
  return layout;
}

/** Goes over the messages after `known`, up to the last whole one. Undefined when they cannot be decoded on their own. */
function walk(file: Buffer, known: Known): Omit<Known, keyof Ride> | undefined {
  const layouts = new Map(known.layouts);
  let { firstS, lastS } = known;
  let at = known.bytes.length;
  while (at < file.length) {
    const header = file.readUInt8(at);
    // A time counted from the message before, fields described by another message, or a damaged file.
    if ((header & 0xb0) !== 0) return undefined;
    const isDefinition = (header & 0x40) !== 0;
    const layout = layouts.get(header & 0x0f);
    const end = at + (isDefinition ? 6 + 3 * (file[at + 5] ?? Infinity) : (layout?.size ?? Infinity));
    if (end > file.length) break;
    if (isDefinition) {
      const defined = layoutOf(file.subarray(at, end));
      if (!defined) return undefined;
      layouts.set(header & 0x0f, defined);
    } else if (layout?.timeAt !== undefined) {
      const timeS = file.readUInt32LE(at + layout.timeAt);
      firstS = Math.min(firstS, timeS);
      lastS = Math.max(lastS, timeS);
    }
    at = end;
  }
  // The samples known are timed from the first record: they no longer hold when an earlier one comes.
  const startMoved = known.startMs !== undefined && firstS < known.firstS;
  return startMoved || lastS - firstS > MAX_SPAN_S ? undefined : { bytes: file.subarray(0, at), layouts, firstS, lastS };
}

/** The samples of a part of the ride, timed from the start of the ride. */
const timedFrom = (rideStartMs: number | undefined, { startMs, samples }: Ride): Sample[] => {
  const laterS = startMs === undefined || rideStartMs === undefined ? 0 : (startMs - rideStartMs) / 1000;
  return laterS === 0 ? samples : samples.map((s) => ({ ...s, t: s.t + laterS }));
};

/**
 * Reads a ride file each time the game has added to it, about every 40 s, and decodes only what was added: the whole
 * ride, decoded each time, holds the main process longer and longer, and everything that waits for it.
 *
 * It gives what parseFitDetailed gives for the whole file. The file is still decoded whole when it is not the last one
 * with more at its end (another ride, a file cut or changed), or when a message depends on those before it.
 */
export class RecordingFit {
  private known: Known | undefined;

  /** One reading at a time. */
  async read(file: Buffer): Promise<Ride> {
    const last = this.known;
    this.known = undefined;
    if (!isRecordingFit(file)) return parseFitDetailed(file);
    checkFitWeight(file);
    const header = file.subarray(0, file[0]);
    const known = last && file.subarray(0, last.bytes.length).equals(last.bytes) ? last : unread(header);
    const whole = walk(file, known);
    if (!whole) return parseFitDetailed(file);

    const decode = (layouts: Known["layouts"], from: number, to: number) =>
      parseFitDetailed(Buffer.concat([header, ...Array.from(layouts.values(), (l) => l.definition), file.subarray(from, to)]));
    const added = await decode(known.layouts, known.bytes.length, whole.bytes.length);
    // The game can be in the middle of a message: what is written of it counts, and is read again next time.
    const cut = await decode(whole.layouts, whole.bytes.length, file.length);
    const startMs = known.startMs ?? added.startMs;
    const samples = [...known.samples, ...timedFrom(startMs, added)];
    this.known = { ...whole, startMs, samples };
    const laterMs = startMs !== undefined && cut.startMs !== undefined ? cut.startMs - startMs : 0;
    if (laterMs < 0 || laterMs > MAX_SPAN_S * 1000) return parseFitDetailed(file);
    return { startMs: startMs ?? cut.startMs, samples: [...samples, ...timedFrom(startMs, cut)] };
  }
}
