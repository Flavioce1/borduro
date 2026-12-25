import fsp from "node:fs/promises";
import path from "node:path";
import { GAME_NAMES } from "../../src/game/running";
import type { DisplayValues, Value } from "../../src/screen/display";
import type { ScreenReading } from "../../src/screen/tracker";
import { getLanguage, locale, t } from "../shared/i18n";
import type { ScreenFrame } from "../shared/screen";

/**
 * Test recording: a page with, line by line, the picture of the game's numbers and what Borduro read in it, to
 * compare them after a ride. Written in the app's data folder, only when the rider turned it on; nothing is sent.
 */
export class ScreenTrial {
  private dir: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly root: string) {}

  get folder(): string {
    return this.dir ?? this.root;
  }

  /** Adds a line for a picture kept; the pictures read in between are not recorded. */
  add(frame: ScreenFrame, read: DisplayValues, kept: ScreenReading | undefined): void {
    const { jpeg } = frame;
    if (!jpeg) return;
    this.queue = this.queue.then(() => this.write(jpeg, frame.atMs, read, kept)).catch(() => undefined);
  }

  /** The next picture starts another page. */
  end(): Promise<void> {
    return (this.queue = this.queue.then(() => void (this.dir = undefined))) as Promise<void>;
  }

  flush(): Promise<unknown> {
    return this.queue;
  }

  private async write(jpeg: Uint8Array, atMs: number, read: DisplayValues, kept: ScreenReading | undefined): Promise<void> {
    const stamp = new Date(atMs).toISOString().replace(/\.\d+Z$/, "").replace(/:/g, "-");
    if (!this.dir) {
      const dir = path.join(this.root, stamp);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, "index.html"), page(kept ? GAME_NAMES[kept.game] : ""));
      this.dir = dir;
    }
    await fsp.writeFile(path.join(this.dir, `${stamp}.jpg`), jpeg);
    await fsp.appendFile(path.join(this.dir, "index.html"), row(`${stamp}.jpg`, atMs, read, kept));
  }
}

const page = (game: string) => `<!doctype html><html lang="${getLanguage()}"><meta charset="utf-8"><title>Borduro · ${game}</title>
<style>body{font:15px system-ui;margin:24px;background:#f1f4ee;color:#10231a}table{border-collapse:collapse}td,th{padding:8px 12px;border-bottom:1px solid #cdd8cf;text-align:left}td{font-variant-numeric:tabular-nums}img{height:120px;border-radius:8px}</style>
<h1>${game}</h1><p>${t("Compare each picture with the numbers next to it.")}</p>
<table><tr><th>${t("Time")}</th><th>${t("On the game's screen")}</th><th>${t("Distance")}</th><th>${t("Speed")}</th><th>${t("Power")}</th><th>${t("Heart rate")}</th><th>${t("Cadence")}</th></tr>
`;

const fixed = (value: number, decimals: number) =>
  value.toLocaleString(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

function row(file: string, atMs: number, read: DisplayValues, kept: ScreenReading | undefined): string {
  // What Borduro shows, then what this one picture gave when it differs (left out until confirmed).
  const cell = (shown: number | undefined, decimals: number, seen: Value | undefined, unit: string) => {
    const text = shown === undefined ? "?" : `${fixed(shown, decimals)} ${unit}`;
    const raw = seen && (shown === undefined || fixed(seen.value, decimals) !== fixed(shown, decimals)) ? `<br><small>(${fixed(seen.value, seen.decimals)})</small>` : "";
    return `<td>${text}${raw}</td>`;
  };
  return `<tr><td>${new Date(atMs).toLocaleTimeString(locale())}</td><td><img src="${file}"></td>${[
    cell(kept?.distanceM === undefined ? undefined : kept.distanceM / 1000, kept?.distanceDecimals ?? 2, read.distanceKm, "km"),
    cell(kept?.speedKmh, kept?.speedDecimals ?? 1, read.speedKmh, "km/h"),
    cell(kept?.powerW, 0, read.powerW, "W"),
    cell(kept?.hr, 0, read.hr, "bpm"),
    cell(kept?.cadence, 0, read.cadence, t("rpm")),
  ].join("")}</tr>\n`;
}
