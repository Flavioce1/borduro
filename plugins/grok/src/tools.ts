import { z } from "zod";
import { fitCriticalPower, profileDoubt, type CriticalPowerModel } from "../../../src/engine/criticalPower";
import { mergeCurves, powerCurve, toPerSecondPower, type PowerCurvePoint } from "../../../src/engine/powerCurve";
import { DEFAULT_SAFETY, profileFromCurve } from "../../../src/profile";
import { fileError, isFileError, readRide, type FileError, type Ride } from "./rideFile";

export const MAX_FILES = 200;
/** 5 s, 1 min, 5 min, 20 min and 60 min. */
const EFFORTS_S = [5, 60, 300, 1200, 3600];

const curveOf = ({ ride }: Ride, windows: readonly number[]) => powerCurve(toPerSecondPower(ride.samples), windows);

function figures(read: Ride) {
  const { path, ride, stats, warnings } = read;
  return {
    path,
    start_time: new Date(ride.startMs).toISOString(),
    elapsed_time_s: Math.round(ride.elapsedS),
    ...(ride.timerS !== undefined && { timer_time_s: Math.round(ride.timerS) }),
    has_power: stats !== undefined,
    ...(stats?.distanceKm !== undefined && { distance_m: Math.round(stats.distanceKm * 1000) }),
    ...(stats?.avgPowerW !== undefined && { average_power_w: stats.avgPowerW }),
    ...(stats?.npW !== undefined && { normalized_power_w: stats.npW }),
    ...(stats?.avgHr !== undefined && { average_heart_rate_bpm: stats.avgHr }),
    best_efforts: curveOf(read, EFFORTS_S).map(({ windowS, watts }) => ({ duration_s: windowS, power_w: Math.round(watts) })),
    warnings,
  };
}

/** One file after the other, and only what `keep` returns stays: 200 whole rides may not fit in memory. */
async function readAll<T extends object>(paths: readonly string[], keep: (ride: Ride) => T | FileError): Promise<{ kept: T[]; errors: FileError[] }> {
  const kept: T[] = [];
  const errors: FileError[] = [];
  for (const path of paths) {
    const read = await readRide(path);
    const result = isFileError(read) ? read : keep(read);
    if (isFileError(result)) errors.push(result);
    else kept.push(result);
  }
  return { kept, errors };
}

async function bestPowers(paths: readonly string[], durations: readonly number[]) {
  const { kept, errors } = await readAll(paths, (read) => ({ path: read.path, curve: curveOf(read, durations) }));
  const best = mergeCurves(kept.map(({ curve }) => curve));
  const holds = (curve: readonly PowerCurvePoint[], { windowS, watts }: PowerCurvePoint) =>
    curve.some((p) => p.windowS === windowS && p.watts === watts);
  return {
    rides_read: kept.length,
    power_curve: best.map((point) => ({
      duration_s: point.windowS,
      power_w: Math.round(point.watts),
      path: kept.find(({ curve }) => holds(curve, point))?.path,
    })),
    durations_not_covered_s: durations.filter((s) => !best.some(({ windowS }) => windowS === s)),
    errors,
  };
}

const DOUBTS = {
  "short-effort": "The best 5 minutes barely beat the best 20, so W′ is probably too small: it needs 5 minutes ridden flat out.",
  "long-effort": "The best 20 minutes are far below the best 5, so W′ is probably too big: it needs 20 minutes ridden flat out.",
} as const;

/** The same steps and the same refusals as the app's profile (computeProfile in app/main/history.ts). */
async function criticalPower(paths: readonly string[]) {
  const { kept, errors } = await readAll<PowerCurvePoint[]>(paths, ({ path, stats, warnings }) =>
    warnings.includes("still-recording") ? fileError(path, "still-recording") : (stats?.curve ?? []),
  );
  const curve = mergeCurves(kept);
  const best = (windowS: number) => curve.find((p) => p.windowS === windowS)?.watts;
  const [best5min, best20min] = [best(300), best(1200)];
  const common = {
    rides_read: kept.length,
    ...(best5min !== undefined && { best_5min_w: Math.round(best5min) }),
    ...(best20min !== undefined && { best_20min_w: Math.round(best20min) }),
    errors,
  };
  let model: CriticalPowerModel;
  try {
    // The app's default margin: the plugin does not read the rider's settings.
    model = fitCriticalPower(profileFromCurve(curve, { safety: DEFAULT_SAFETY }));
  } catch {
    return {
      status: "not_enough_data",
      message: "Not enough data: critical power needs a ride with power, at least 20 minutes long, 5 of them harder.",
      ...common,
    };
  }
  const doubt = profileDoubt(model);
  return {
    status: "ok",
    critical_power_w: Math.round(model.cp),
    w_prime_j: Math.round(model.wPrime),
    safety_factor: DEFAULT_SAFETY,
    ...(doubt && { doubt: { reason: doubt, message: DOUBTS[doubt] } }),
    ...common,
  };
}

/** What a tool sends back: its figures as JSON text. */
export interface ToolAnswer {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  input: z.ZodRawShape;
  run(args: unknown): Promise<ToolAnswer>;
}

function tool<S extends z.ZodRawShape>(
  about: Pick<Tool, "name" | "title" | "description">,
  input: S,
  answer: (args: z.infer<z.ZodObject<S>>) => Promise<object>,
): Tool {
  return {
    ...about,
    input,
    run: async (args) => {
      const result = await answer(z.object(input).parse(args));
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], ...(isFileError(result) && { isError: true }) };
    },
  };
}

const pathSchema = z.string().min(1).describe("Absolute path of a .fit file on this computer (no symbolic link, 32 MiB at most)");
const pathsSchema = z.array(pathSchema).min(1).max(MAX_FILES).describe(`Absolute paths of the .fit files, ${MAX_FILES} at most`);

const RIDE_FIGURES =
  "start time (UTC), elapsed time (pauses included) and timer time (pauses left out, when the file gives it), distance to " +
  "the nearest 100 m, average power over the seconds with a power reading, normalized power (rides of 5 minutes or more), " +
  "average heart rate, and best average power over 5 s, 1 min, 5 min, 20 min and 60 min (only the durations the ride " +
  "covers). A figure the file does not give is absent, never estimated; distance and heart rate are only read in records " +
  "with power. ";
const EACH_FILE = "A file that cannot be read is listed in `errors` and does not stop the others. ";
const LOCAL = "Reads local files only: nothing is written or sent over the network.";

export const TOOLS: readonly Tool[] = [
  tool(
    { name: "analyze_ride", title: "Analyze a ride", description: `Figures of one cycling ride recorded in a .fit file: ${RIDE_FIGURES}${LOCAL}` },
    { path: pathSchema },
    async ({ path }) => {
      const read = await readRide(path);
      return isFileError(read) ? read : figures(read);
    },
  ),
  tool(
    {
      name: "power_curve",
      title: "Power curve",
      description:
        "Best average power (W) for each duration (s) across one or several .fit rides, with the ride each one comes from. " +
        "Seconds without a power reading count as 0 W. Durations longer than every ride are listed in " +
        `\`durations_not_covered_s\`. ${EACH_FILE}${LOCAL}`,
    },
    {
      paths: pathsSchema,
      durations: z
        .array(z.number().int().min(1).max(86_400))
        .min(1)
        .max(50)
        .optional()
        .describe("Durations in whole seconds, 50 at most (default: 5, 60, 300, 1200 and 3600)"),
    },
    ({ paths, durations = EFFORTS_S }) => bestPowers(paths, [...new Set(durations)].sort((a, b) => a - b)),
  ),
  tool(
    {
      name: "estimate_critical_power",
      title: "Estimate critical power",
      description:
        "Critical power (W) and W′ (J) from the best 5 and 20 minutes across one or several .fit rides. Like the Borduro app " +
        `by default, both efforts are first lowered by ${Math.round((1 - DEFAULT_SAFETY) * 100)} % (\`safety_factor\`); ` +
        "`best_5min_w` and `best_20min_w` are as ridden. " +
        "Answers `not_enough_data` when the rides do not allow it. `doubt` says when an effort was probably not all-out. Give " +
        `the rides of the last weeks or months: old ones describe an older form. ${EACH_FILE}${LOCAL}`,
    },
    { paths: pathsSchema },
    ({ paths }) => criticalPower(paths),
  ),
  tool(
    {
      name: "compare_rides",
      title: "Compare rides",
      description: `One row per .fit ride, in the order given, with the figures of analyze_ride: ${RIDE_FIGURES}${EACH_FILE}${LOCAL}`,
    },
    { paths: pathsSchema },
    async ({ paths }) => {
      const { kept, errors } = await readAll(paths, figures);
      return { rides: kept, errors };
    },
  ),
];
