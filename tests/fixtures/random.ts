/**
 * Made-up inputs for the tests that throw thousands of odd values at the readers. Always from a seed: the same run
 * every time, and a failure names the seed that replays it.
 *
 *   FUZZ_SEED=1234 npx vitest run tests/fuzzFit.test.ts     replays one case
 *   FUZZ_RUNS=100 npx vitest run tests/fuzz                 a hundred times more cases
 */
export class Random {
  private state: number;

  constructor(readonly seed: number) {
    this.state = seed >>> 0;
  }

  /** From 0 to just under 1 (mulberry32). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }

  /** A whole number, both ends included. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(values: readonly T[]): T {
    if (!values.length) throw new Error("Nothing to pick from");
    return values[this.int(0, values.length - 1)] as T;
  }

  list<T>(max: number, make: () => T): T[] {
    return Array.from({ length: this.int(0, max) }, make);
  }

  bytes(length: number): Uint8Array {
    return Uint8Array.from({ length }, () => this.int(0, 255));
  }

  /** Text with what breaks readers: line ends, quotes, accents, emoji, a lone half of an emoji, control characters. */
  text(max = 40): string {
    const odd = ["\n", "\r\n", "\0", "\"", "\\", "'", "é", "’", "\u202f", "\u00a0", "🚴", "\ud83d", "\u2028", "{", "}", "[", "<", "%", "٣"];
    return this.list(max, () => this.chance(0.25) ? this.pick(odd) : String.fromCharCode(this.int(32, 126))).join("");
  }

  /** A number a reader did not expect. */
  oddNumber(): number {
    return this.pick([
      0, -0, 1, -1, 0.1, -0.5, 1e-9, NaN, Infinity, -Infinity, 255, 256, 65_535, 65_536, -32_768, 2 ** 31, 2 ** 32, 2 ** 53, 1e21, 1e308,
      this.int(-1000, 1000), this.next() * 1e6,
    ]);
  }

  /** Any value JSON can hold, plus the numbers it cannot. */
  json(depth = 3): unknown {
    const leaf = () => this.pick<() => unknown>([
      () => null, () => true, () => false, () => this.oddNumber(), () => this.text(12), () => "", () => undefined,
    ])();
    if (depth <= 0 || this.chance(0.5)) return leaf();
    if (this.chance(0.5)) return this.list(4, () => this.json(depth - 1));
    const keys = ["__proto__", "constructor", "toString", "length", "id", "t", "at"];
    return Object.fromEntries(this.list(4, () => [this.chance(0.3) ? this.pick(keys) : this.text(6), this.json(depth - 1)]));
  }

  /** The same value with one to three of its parts replaced, removed or repeated. */
  damageValue<T>(value: T): unknown {
    const copy: unknown = structuredClone(value);
    for (let i = this.int(1, 3); i > 0; i--) {
      const places: [Record<string, unknown>, string][] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        for (const key of Object.keys(node)) {
          places.push([node as Record<string, unknown>, key]);
          walk((node as Record<string, unknown>)[key]);
        }
      };
      walk(copy);
      if (!places.length) return this.json();
      const [node, key] = this.pick(places);
      if (this.chance(0.25)) delete node[key];
      else if (Array.isArray(node) && this.chance(0.3)) node.push(structuredClone(node[Number(key)]));
      else node[key] = this.json(2);
    }
    return copy;
  }

  /** The same bytes with a few flipped, a piece cut, repeated or inserted, or the end missing. */
  damageBytes(bytes: Uint8Array): Uint8Array {
    let out = Uint8Array.from(bytes);
    for (let i = this.int(1, 4); i > 0; i--) {
      const at = this.int(0, out.length);
      const size = this.int(1, 24);
      switch (this.int(0, 5)) {
        case 0:
        case 1:
          if (at < out.length) out[at] = this.int(0, 255);
          break;
        case 2:
          out = Uint8Array.from([...out.subarray(0, at), ...out.subarray(at + size)]);
          break;
        case 3:
          out = Uint8Array.from([...out.subarray(0, at), ...out.subarray(at, at + size), ...out.subarray(at)]);
          break;
        case 4:
          out = Uint8Array.from([...out.subarray(0, at), ...this.bytes(size), ...out.subarray(at)]);
          break;
        default:
          out = out.slice(0, at);
      }
    }
    return out;
  }

  /** The same text with characters changed, a piece cut, repeated or inserted, or the end missing. */
  damageText(text: string): string {
    let out = text;
    for (let i = this.int(1, 4); i > 0; i--) {
      const at = this.int(0, out.length);
      const size = this.int(1, 24);
      switch (this.int(0, 4)) {
        case 0:
          out = out.slice(0, at) + this.text(3) + out.slice(at + 1);
          break;
        case 1:
          out = out.slice(0, at) + out.slice(at + size);
          break;
        case 2:
          out = out.slice(0, at) + out.slice(at, at + size) + out.slice(at);
          break;
        case 3:
          out = out.slice(0, at) + this.text(8) + out.slice(at);
          break;
        default:
          out = out.slice(0, at);
      }
    }
    return out;
  }
}

/** Runs one check on many seeds. The first failure is reported with its seed. */
export async function forSeeds(count: number, check: (random: Random) => void | Promise<void>): Promise<void> {
  const only = process.env.FUZZ_SEED;
  const seeds = only ? [Number(only)] : Array.from({ length: Math.round(count * Number(process.env.FUZZ_RUNS ?? 1)) }, (_, i) => i + 1);
  for (const seed of seeds) {
    try {
      const pending = check(new Random(seed));
      if (pending) await pending;
    } catch (cause) {
      throw new Error(`Seed ${seed}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    }
  }
}
