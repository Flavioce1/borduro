import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { computeProfile } from "../app/main/history";
import { MAX_FILES, TOOLS } from "../plugins/grok/src/tools";
import { bestAverage, toPerSecondPower } from "../src/engine/powerCurve";
import { MAX_FIT_BYTES, parseFitDetailed } from "../src/history/fit";
import { rideStatsFromSamples } from "../src/history/rideStats";
import { DEFAULT_SAFETY } from "../src/profile";
import { exportedRide, fitFile, tooHeavy, type ExportedRide } from "./fixtures/fitFile";

const START_S = Date.UTC(2026, 10, 20, 18) / 1000;
/** 25 minutes, the first 5 harder, with a sprint. */
const HARD = Array.from({ length: 1500 }, (_, i) => (i < 10 ? 700 : i < 300 ? 320 : 250 + (i % 7)));
const ride = (options: Partial<ExportedRide> = {}) => exportedRide({ startS: START_S, powers: HARD, ...options });
const steady = (seconds: number, power: number | undefined) => Array.from({ length: seconds }, () => power);

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-grok-"));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const save = async (name: string, content: Buffer | string) => {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
};
const toolNamed = (name: string) => {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool named ${name}`);
  return tool;
};
const call = async (name: string, args: unknown) => {
  const { content, isError = false } = await toolNamed(name).run(args);
  return { isError, answer: JSON.parse(content[0]!.text) as Record<string, unknown> };
};
const analyze = async (file: string) => (await call("analyze_ride", { path: file })).answer;
const reasonFor = async (file: string) => {
  const { isError, answer } = await call("analyze_ride", { path: file });
  expect(isError).toBe(true);
  expect(answer.path).toBe(file);
  expect(answer.message).toBeTruthy();
  return answer.reason;
};
/** The app's profile from the rides of the "rides" folder, as imported files. */
const appProfile = () => computeProfile(path.join(root, "none"), { extraDirs: [path.join(root, "rides")] });

describe("analyze_ride", () => {
  it("gives the figures of the app for the same file", async () => {
    const content = ride({ heartRate: 150, session: { startS: START_S - 5, elapsedS: 1600, timerS: 1500 } });
    const { samples, startMs } = await parseFitDetailed(content);
    const stats = rideStatsFromSamples(samples, startMs!)!;
    const best = (windowS: number) => Math.round(bestAverage(toPerSecondPower(samples), windowS)!);

    const file = await save("ride.FIT", content);
    const { isError, answer } = await call("analyze_ride", { path: file });
    expect(isError).toBe(false);
    expect(answer).toEqual({
      path: file,
      start_time: "2026-11-20T17:59:55.000Z",
      elapsed_time_s: 1499,
      timer_time_s: 1500,
      has_power: true,
      distance_m: 15_000,
      average_power_w: stats.avgPowerW,
      normalized_power_w: stats.npW,
      average_heart_rate_bpm: 150,
      best_efforts: [5, 60, 300, 1200].map((duration_s) => ({ duration_s, power_w: best(duration_s) })),
      warnings: [],
    });
  });

  it("covers 60 minutes in a ride that lasts as long", async () => {
    const file = await save("hour.fit", ride({ powers: steady(3600, 210) }));
    expect((await analyze(file)).best_efforts).toContainEqual({ duration_s: 3600, power_w: 210 });
  });

  it("follows the limits of the app for a power reading: -2 W is 0 W, -51 W and 2501 W are left out", async () => {
    expect((await analyze(await save("low.fit", ride({ powers: [300, -2, -51, 300] })))).average_power_w).toBe(200);
    expect((await analyze(await save("high.fit", ride({ powers: [300, 2501, 300] })))).average_power_w).toBe(300);
  });

  it("leaves out what the file does not give", async () => {
    const file = await save("no-power.fit", ride({ powers: steady(60, undefined) }));
    expect(await analyze(file)).toEqual({
      path: file,
      start_time: "2026-11-20T18:00:00.000Z",
      elapsed_time_s: 59,
      has_power: false,
      best_efforts: [],
      warnings: [],
    });
  });

  it("warns of a wrong checksum and of a ride never finished", async () => {
    const recording = fitFile([{ atS: START_S, distanceM: 0, power: 200 }, { atS: START_S + 1, distanceM: 10, power: 200 }], true);
    expect((await analyze(await save("damaged.fit", ride({ wrongCrc: true })))).warnings).toEqual(["crc"]);
    expect((await analyze(await save("recording.fit", recording))).warnings).toEqual(["still-recording"]);
  });
});

describe("files refused", () => {
  it("another extension, a missing file, a folder, an impossible path", async () => {
    await fs.mkdir(path.join(root, "folder.fit"));
    expect(await reasonFor(await save("ride.txt", ride()))).toBe("extension");
    expect(await reasonFor(path.join(root, "gone.fit"))).toBe("not-found");
    expect(await reasonFor(path.join(root, "folder.fit"))).toBe("not-a-file");
    expect(await reasonFor(path.join(root, "nul\0.fit"))).toBe("unreadable");
  });

  it("a file over the limit of the app, by its size or by what it declares", async () => {
    const large = await save("large.fit", ride());
    await fs.truncate(large, MAX_FIT_BYTES + 1);
    expect(await reasonFor(large)).toBe("too-heavy");
    expect(await reasonFor(await save("heavy.fit", tooHeavy(ride())))).toBe("too-heavy");
  });

  it("a file that is not a ride, is cut short, or has no times", async () => {
    expect(await reasonFor(await save("noise.fit", Buffer.alloc(12_000, 0x41)))).toBe("unreadable");
    expect(await reasonFor(await save("cut.fit", ride().subarray(0, -20)))).toBe("unreadable");
    expect(await reasonFor(await save("untimed.fit", ride({ untimed: true })))).toBe("no-records");
  });

  // Windows only lets an administrator make one.
  it.skipIf(process.platform === "win32")("a symbolic link, even to a good ride", async () => {
    const link = path.join(root, "link.fit");
    await fs.symlink(await save("ride.fit", ride()), link);
    expect(await reasonFor(link)).toBe("symbolic-link");
  });

  it.runIf(process.platform === "win32")("a file on another computer", async () => {
    expect(await reasonFor("\\\\server\\share\\ride.fit")).toBe("network-path");
  });
});

describe("power_curve", () => {
  it("keeps the best of each duration and says which ride it comes from", async () => {
    const sprint = await save("sprint.fit", ride({ powers: [...steady(5, 900), ...steady(60, 100)] }));
    const long = await save("long.fit", ride({ powers: steady(400, 240) }));
    expect((await call("power_curve", { paths: [sprint, long] })).answer).toEqual({
      rides_read: 2,
      power_curve: [
        { duration_s: 5, power_w: 900, path: sprint },
        { duration_s: 60, power_w: 240, path: long },
        { duration_s: 300, power_w: 240, path: long },
      ],
      durations_not_covered_s: [1200, 3600],
      errors: [],
    });
  });

  it("takes other durations, in any order", async () => {
    const file = await save("ride.fit", ride());
    expect((await call("power_curve", { paths: [file], durations: [30, 10, 30, 7200] })).answer).toMatchObject({
      power_curve: [{ duration_s: 10, power_w: 700 }, { duration_s: 30, power_w: 447 }],
      durations_not_covered_s: [7200],
    });
  });
});

describe("estimate_critical_power", () => {
  it("gives the model of the app for the same rides, with its default margin", async () => {
    const paths = [await save("rides/one.fit", ride()), await save("rides/two.fit", ride({ powers: steady(1300, 290) }))];
    const { model, curve, safety } = await appProfile();
    const watts = (windowS: number) => Math.round(curve.find((p) => p.windowS === windowS)!.watts);
    expect((await call("estimate_critical_power", { paths })).answer).toEqual({
      status: "ok",
      critical_power_w: Math.round(model.cp),
      w_prime_j: Math.round(model.wPrime),
      safety_factor: safety,
      rides_read: 2,
      best_5min_w: watts(300),
      best_20min_w: 290,
      errors: [],
    });
  });

  it("states and applies the default margin it shares with the app", async () => {
    const file = await save("rides/ride.fit", ride());
    const percent = Math.round((1 - DEFAULT_SAFETY) * 100);
    expect(toolNamed("estimate_critical_power").description).toContain(`lowered by ${percent} %`);
    expect((await appProfile()).safety).toBe(DEFAULT_SAFETY);
    expect((await call("estimate_critical_power", { paths: [file] })).answer.safety_factor).toBe(DEFAULT_SAFETY);
  });

  it.each([
    ["no ride of 20 minutes", HARD.slice(0, 1000)],
    ["no 5 minutes harder than the rest", steady(1500, 200)],
    ["no power", steady(1500, undefined)],
  ])("says there is not enough data with %s, where the app refuses too", async (_, powers) => {
    const file = await save("rides/ride.fit", ride({ powers }));
    await expect(appProfile()).rejects.toThrow("No profile yet");
    const { isError, answer } = await call("estimate_critical_power", { paths: [file] });
    expect(isError).toBe(false);
    expect(answer).toMatchObject({ status: "not_enough_data", rides_read: 1, errors: [] });
    expect(answer).not.toHaveProperty("critical_power_w");
  });

  it("says which effort was probably not all-out", async () => {
    const file = await save("easy.fit", ride({ powers: [...steady(300, 205), ...steady(1200, 200)] }));
    expect((await call("estimate_critical_power", { paths: [file] })).answer).toMatchObject({ status: "ok", doubt: { reason: "short-effort" } });
  });

  it("leaves out a ride never finished, like the app", async () => {
    const file = await save("recording.fit", fitFile(HARD.map((power, i) => ({ atS: START_S + i, distanceM: i * 10, power })), true));
    expect((await call("estimate_critical_power", { paths: [file] })).answer).toMatchObject({
      status: "not_enough_data",
      rides_read: 0,
      errors: [{ path: file, reason: "still-recording" }],
    });
  });
});

describe("compare_rides", () => {
  it("gives the figures of analyze_ride for each ride", async () => {
    const [one, two] = [await save("one.fit", ride()), await save("two.fit", ride({ powers: HARD.slice(0, 600), heartRate: 140 }))];
    expect((await call("compare_rides", { paths: [one, two] })).answer).toEqual({ rides: [await analyze(one), await analyze(two)], errors: [] });
  });
});

describe("several files", () => {
  const SEVERAL = ["power_curve", "estimate_critical_power", "compare_rides"];

  it.each(SEVERAL)("one broken file does not stop %s", async (name) => {
    const [good, broken] = [await save("good.fit", ride()), await save("broken.fit", Buffer.alloc(12_000, 0x41))];
    const alone = await call(name, { paths: [good] });
    const both = await call(name, { paths: [broken, good] });
    expect(both.isError).toBe(false);
    expect(both.answer).toEqual({ ...alone.answer, errors: [expect.objectContaining({ path: broken, reason: "unreadable" })] });
  });

  it.each(SEVERAL)("%s takes 200 files at most, and at least one", (name) => {
    const input = z.object(toolNamed(name).input);
    const paths = (count: number) => ({ paths: Array.from({ length: count }, (_, i) => `/rides/${i}.fit`) });
    expect(MAX_FILES).toBe(200);
    expect([0, 1, 200, 201].map((count) => input.safeParse(paths(count)).success)).toEqual([false, true, true, false]);
  });

  it("no tool writes next to the rides, nor changes them", async () => {
    const file = await save("ride.fit", ride());
    for (const { name } of TOOLS) await call(name, name === "analyze_ride" ? { path: file } : { paths: [file] });
    expect(await fs.readdir(root)).toEqual(["ride.fit"]);
    expect(await fs.readFile(file)).toEqual(ride());
  });
});
