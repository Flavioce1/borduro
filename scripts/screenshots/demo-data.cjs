/**
 * Synthetic data for the README screenshots: a made-up rider, a made-up route and a made-up game log. No real data.
 * The rides are deterministic, so every run gives the same power profile (CP 247 W, W′ 19.7 kJ).
 *
 * The ride dates are relative to today, so the profile (rides of the last 90 days) never ages out.
 *
 *   writeDemoData(dir) → { activitiesDir, newestRide }   (writes dir/Activities/*.fit and dir/Logs/*.txt)
 *   writeLiveRide(dir, rideM) → write()                   (then, a ride under way on the made-up route, rideM in)
 *   writeDemoData(dir, { training: true }) adds easy rides between the efforts, with the same power profile.
 */
const fs = require("node:fs");
const path = require("node:path");

const FIT_EPOCH_S = 631_065_600;

// A small deterministic generator: the same rides on every run.
const SEED = 20261206;
let seed = SEED;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** points: { atS, power, hr, cadence, speed (m/s), distanceM } */
function fitFile(points, recording = false) {
  const definition = Buffer.from([
    0x40, 0, 0, 20, 0, 7,
    253, 4, 0x86, // timestamp
    2, 2, 0x84, // altitude, (m + 500) × 5
    3, 1, 0x02, // heart rate
    4, 1, 0x02, // cadence
    5, 4, 0x86, // distance, cm
    6, 2, 0x84, // speed, mm/s
    7, 2, 0x84, // power
  ]);
  const records = points.map((p) => {
    const b = Buffer.alloc(17);
    b.writeUInt8(0x00, 0);
    b.writeUInt32LE(p.atS - FIT_EPOCH_S, 1);
    b.writeUInt16LE(p.altitudeM === undefined ? 0xffff : Math.round((p.altitudeM + 500) * 5), 5);
    b.writeUInt8(Math.round(p.hr), 7);
    b.writeUInt8(Math.round(p.cadence), 8);
    b.writeUInt32LE(Math.round(p.distanceM * 100), 9);
    b.writeUInt16LE(Math.round(p.speed * 1000), 13);
    b.writeUInt16LE(Math.max(0, Math.round(p.power)), 15);
    return b;
  });
  const data = Buffer.concat([definition, ...records]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt8(0x20, 1);
  header.writeUInt16LE(2132, 2);
  // The game declares no data until the ride is saved.
  header.writeUInt32LE(recording ? 0 : data.length, 4);
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, data, Buffer.alloc(recording ? 0 : 2)]);
}

const roundAltitude = (m) => (m === undefined ? undefined : Math.round(m * 5) / 5);

/** A ride from a list of blocks [seconds, watts]; noise and a slow drift make it look ridden. */
function ride(startDate, blocks, altitude = () => 12) {
  const startS = Math.floor(startDate.getTime() / 1000);
  const points = [];
  let t = 0;
  let distance = 0;
  let hr = 105;
  let drift = 0;
  let speed = 7;
  for (const [seconds, watts] of blocks) {
    for (let i = 0; i < seconds; i++) {
      drift = drift * 0.96 + (rnd() - 0.5) * 6;
      const power = watts <= 0 ? 0 : watts + drift + (rnd() - 0.5) * 14;
      const targetHr = 95 + Math.min(92, power * 0.29);
      hr += (targetHr - hr) * 0.02;
      // A flat road at that power, roughly: speed follows the cube root of power.
      const targetSpeed = 2.05 * Math.cbrt(Math.max(30, power)) - 1.6;
      speed += (targetSpeed - speed) * 0.08;
      distance += speed;
      points.push({ atS: startS + t, altitudeM: roundAltitude(altitude(distance)), power, hr, cadence: power > 0 ? 84 + Math.min(18, power / 40) + (rnd() - 0.5) * 3 : 0, speed, distanceM: distance });
      t++;
    }
  }
  return points;
}

const name = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.fit`;
};

/**
 * A made-up route, no real one: 0.6 km of lead-in, then 31 km with two climbs and a finish that rises.
 * Altitude in metres along the ride (lead-in included).
 */
const ROUTE = { name: "Demo Hills", worldId: 1, routeM: 31_000, leadinM: 600, ascentM: 214 };
const ramp = (d, from, to, pct) => (pct / 100) * Math.min(Math.max(d - from, 0), to - from);
function routeAltitude(rideM) {
  // Past the finish, no altitude: the made-up route ends at the top of its last climb.
  if (rideM > ROUTE.leadinM + ROUTE.routeM) return undefined;
  const d = rideM;
  return 20
    + ramp(d, 7600, 9800, 5) - ramp(d, 11000, 13200, 5) // a 2.2 km climb at 5 %, then down
    + ramp(d, 18600, 21100, 4) - ramp(d, 22500, 25000, 4) // 2.5 km at 4 %, then down
    + ramp(d, 30400, 31600, 6); // the last 1.2 km at 6 %
}

const warm = [[420, 150], [180, 185], [120, 150]];
const cool = [[360, 135]];
/** Rides as [days before today, local start time], blocks of [seconds, watts], and the route when on one. */
const RIDES = [
  // The best efforts of the profile, spread over several rides.
  [[78, "17:30"], [...warm, [1200, 276], [300, 150], [900, 205], ...cool]],
  [[70, "09:10"], [...warm, [720, 289], [300, 140], [720, 262], [300, 140], ...cool]],
  [[63, "17:45"], [...warm, [300, 331], [300, 140], [300, 318], [300, 140], [180, 372], ...cool]],
  [[54, "18:05"], [...warm, [60, 512], [240, 140], [60, 498], [240, 140], [15, 880], [240, 140], [10, 965], [300, 140], [1500, 200], ...cool]],
  [[43, "09:00"], [...warm, [2100, 214], ...cool], ROUTE],
  [[34, "17:20"], [...warm, [480, 301], [240, 140], [480, 296], [240, 140], [480, 290], ...cool]],
  [[22, "18:45"], [...warm, [900, 268], [200, 140], [30, 640], [300, 140], [900, 250], ...cool]],
  [[15, "09:30"], [...warm, [2000, 228], [120, 340], ...cool], ROUTE],
  // The newest ride is the one the race window replays: a race with surges.
  [[8, "18:02"], [
    [240, 255], [45, 420], [300, 262], [60, 360], [420, 248], [30, 520], [360, 240], [90, 345], [480, 252], [40, 470],
    [420, 236], [120, 318], [300, 244], [60, 395], [360, 250], [25, 610], [200, 230], [60, 330], [240, 245], [20, 720], [120, 160],
  ]],
];

/**
 * Endurance rides between the efforts above, for the shot of the training load. All of them are too easy to change
 * the power profile. Every fourth week is lighter.
 */
const TRAINING = [];
for (let daysAgo = 125; daysAgo > 0; daysAgo--) {
  const light = Math.floor(daysAgo / 7) % 4 === 1;
  const minutes = { 2: 60, 4: 75, 6: 135 }[daysAgo % 7];
  if (!minutes || RIDES.some(([[day]]) => day === daysAgo)) continue;
  // The rider holds a little more each month.
  TRAINING.push([[daysAgo, "07:30"], [...warm, [minutes * (light ? 30 : 60), 196 - Math.round(daysAgo / 5)], ...cool]]);
}

const two = (n) => String(n).padStart(2, "0");
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
const day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** A made-up game log in the format Borduro reads: the route set a few seconds before `at`. */
function routeLog(at, endMs) {
  const set = new Date(at.getTime() - 20_000);
  const open = new Date(set.getTime() - 60_000);
  return [
    `[${clock(open)}] Log Time: ${clock(open)} ${day(open)}`,
    `[${clock(set)}] INFO LEVEL: [Route] Setting Route:   ${ROUTE.name}`,
    `[${clock(set)}] INFO LEVEL: [Route] RouteComputer route-set routeHash=1 worldId=${ROUTE.worldId} route=  ${ROUTE.name}`,
    `[${clock(set)}] INFO LEVEL: [Route] Route stats: ${ROUTE.routeM * 100}cm long with ${ROUTE.leadinM * 100}cm leadin and ${ROUTE.ascentM * 100}cm ascent`,
    `[${clock(new Date(endMs))}] INFO LEVEL: done`,
    "", // The app leaves out a last line with no line break: the game may still be writing it.
  ].join("\n");
}

/** Local date `daysAgo` days before `now`, at "hh:mm". */
function rideDate(now, daysAgo, time) {
  const [h, m] = time.split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m, 0);
}

/** Writes the rides and the logs; the game log says the route is set now, before a ride. */
function writeDemoData(dir, { training = false } = {}, now = new Date()) {
  seed = SEED;
  const ACTIVITIES = path.join(dir, "Activities");
  const LOGS = path.join(dir, "Logs");
  fs.mkdirSync(ACTIVITIES, { recursive: true });
  fs.mkdirSync(LOGS, { recursive: true });
  let old = 0;
  for (const [[daysAgo, time], blocks, route] of training ? [...RIDES, ...TRAINING] : RIDES) {
    const date = rideDate(now, daysAgo, time);
    const file = path.join(ACTIVITIES, name(date));
    const points = ride(date, blocks, route ? routeAltitude : undefined);
    fs.writeFileSync(file, fitFile(points));
    const stamp = new Date(date.getTime() + 3600_000);
    fs.utimesSync(file, stamp, stamp);
    if (route) {
      const log = path.join(LOGS, `Log (old ${++old}).txt`);
      fs.writeFileSync(log, routeLog(date, (points.at(-1).atS + 60) * 1000));
      fs.utimesSync(log, stamp, stamp);
    }
  }
  // The game is open on the same route now, before the ride starts.
  fs.writeFileSync(path.join(LOGS, "Log.txt"), routeLog(new Date(now.getTime() + 20_000), now.getTime()));
  const [[daysAgo, time]] = RIDES.at(-1);
  return { activitiesDir: ACTIVITIES, newestRide: rideDate(now, daysAgo, time) };
}

/**
 * A ride being recorded by the game on the made-up route, `rideM` metres in now. Call it after writeDemoData.
 * Returns what the game does every 40 s: write the file again, up to the present second.
 */
function writeLiveRide(dir, rideM, now = new Date()) {
  const blocks = [[7200, 236]];
  const points = (start) => {
    seed = SEED;
    return ride(start, blocks, routeAltitude);
  };
  const start = new Date(now.getTime() - points(now).findIndex((p) => p.distanceM >= rideM) * 1000);
  const write = () => {
    const nowS = Date.now() / 1000;
    fs.writeFileSync(path.join(dir, "Activities", name(start)), fitFile(points(start).filter((p) => p.atS <= nowS), true));
  };
  fs.writeFileSync(path.join(dir, "Logs", "Log.txt"), routeLog(start, now.getTime()));
  write();
  return write;
}

/** The newest race as [seconds, watts], shaped so that its reserve fits what the coach says in the review shot. */
const REVIEW_BLOCKS = [
  [40, 271], [260, 205], [20, 322], [220, 205], [60, 257], [40, 205], [120, 300], [145, 215], [120, 222], [25, 315], [125, 222],
  [60, 279], [100, 222], [35, 293], [132, 222], [40, 330], [80, 221], [80, 219], [30, 326], [80, 219], [45, 292], [33, 219],
  [40, 221], [50, 306], [70, 221], [30, 350], [100, 221], [60, 298], [70, 221], [80, 225], [130, 219], [40, 408], [180, 219], [101, 284],
];

/**
 * The curves of that race, in the format of src/live/trace.ts, and the summary that goes with them: the made-up
 * rider's CP and W′, the reserve model of src/engine/wBalance.ts, and a heart-rate strap lost for 80 s.
 */
function reviewCurves() {
  seed = SEED;
  const cp = 247;
  const wPrime = 19_700;
  const stepS = 5;
  const power = [];
  const hr = [];
  const reserve = [];
  let balance = wPrime;
  let beats = 112;
  let drift = 0;
  let total = 0;
  let t = 0;
  let step = [];
  for (const [seconds, watts] of REVIEW_BLOCKS) {
    for (let i = 0; i < seconds; i++) {
      drift = drift * 0.9 + (rnd() - 0.5) * 9;
      const now = Math.round(watts + drift);
      balance = now > cp ? balance - (now - cp) : wPrime - (wPrime - balance) * Math.exp((now - cp) / wPrime);
      beats += (96 + now * 0.25 + t / 400 - beats) * 0.025;
      total += now;
      step.push({ now, beats, percent: (balance / wPrime) * 100 });
      t++;
      if (step.length < stepS) continue;
      const mean = (key) => Math.round(step.reduce((sum, s) => sum + s[key], 0) / step.length);
      power.push(mean("now"));
      hr.push(t > 905 && t <= 985 ? null : mean("beats"));
      reserve.push(Math.round(Math.min(...step.map((s) => s.percent))));
      step = [];
    }
  }
  return {
    trace: { startS: 0, stepS, cp, power, hr, reserve },
    summary: { durationS: t, avgPower: Math.round(total / t), minBalancePercent: Math.min(...reserve), gapS: 0 },
  };
}

/** The made-up route ridden whole, as the journal keeps it (src/race/ridden.ts). */
function reviewRoad() {
  const distanceM = ROUTE.leadinM + ROUTE.routeM;
  return { distanceM, route: ROUTE.name, altM: Array.from({ length: 161 }, (_, i) => Math.round(routeAltitude((i / 160) * distanceM) * 10) / 10) };
}

module.exports = { reviewRoad, reviewCurves, writeDemoData, writeLiveRide };
