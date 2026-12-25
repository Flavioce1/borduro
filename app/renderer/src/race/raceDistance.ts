import type { CourseContext } from "../../../../src/coach/ahead";
import type { GameApp } from "../../../../src/game/running";
import { estimateRemaining, MAX_FILE_LAG_S, type GameProgress } from "../../../../src/race/gameProgress";
import { FinishLine, type FinishLineSnapshot, type FinishLineState } from "../../../../src/race/routeFinish";
import type { RiddenStretch } from "../../../../src/race/ridden";
import type { RivalsSnapshot } from "../../../../src/rivals/types";
import type { CourseMessage, RaceResumeState, RideMode } from "../../../shared/api";

/**
 * The game first writes a ride file about 40 s into the ride: a ride this young when Start is pressed (or one that
 * begins after it) is raced from its start.
 */
const RIDE_JUST_STARTED_MS = 60_000;

/** A number read on the game's screen this recently is shown as it is; an older one moves on at the recent speed. */
const SCREEN_FRESH_MS = 5000;
/** Read on screen, a ride this short when Start is pressed, or when the rider changes games, is raced from its start. */
const RIDE_JUST_STARTED_M = 500;
/** No rider goes faster for long (m/s). */
const MAX_SPEED_MS = 25;

/** Time it takes to open a game and start riding in it: until then, the distance is still where the last one left it. */
const START_AGAIN_MS = 60_000;

/** A gradient read from the game file is passed on for this long after its record. */
const GRADE_MAX_AGE_MS = 60_000;

export interface Progress {
  remainingM: number;
  /** Average speed over 5 min, used to estimate the time remaining. */
  speedKmh: number;
  /** Lag of the distance source, in seconds (game file). */
  lagS: number;
  /** Zwift is logging no position: the distance moves on at the recent speed. */
  estimated?: boolean;
  /** Typed by the rider, and no speed is known to move it on: it stays as typed. */
  still?: boolean;
  /** The game logged the last lap of the route as complete: the finish is reached. */
  finished?: boolean;
}

export interface RaceDistanceOptions {
  raceDistanceM: number;
  mode: RideMode;
  /** False in the demo, whose distance comes from the recorded ride (see DemoRide). */
  live: boolean;
  /** Joining a ride under way: distance and clock count from the start of the game ride. */
  fromRideStart: boolean;
  /** When the race started, on the wall clock (ms). */
  startedAt: number;
  /** The rider's own figures from Sauce, undefined when absent or stale. */
  sauce: (nowMs: number) => RivalsSnapshot["self"];
  /** The rider is known not to be riding: no longer pedalling, or the game was closed. */
  still: () => boolean;
  /** Adds a line to the race's notes. */
  note: (text: string) => void;
}

/**
 * Where the rider is in the race, from the game's file: start of the race on the game's odometer, distance typed by
 * the rider, finish learned from the game's log, place on the course.
 */
export class RaceDistance {
  course: CourseMessage | undefined;
  /** The last course known for a game ride, for the road kept in the journal. */
  private riddenCourse: CourseMessage | undefined;
  /** The game's distance when the rider took another route than that one: the road beyond is not on it. */
  private leftCourseAtM: number | undefined;
  private game: GameProgress | undefined;
  /** The game followed, undefined when none runs, and since when. */
  private followed: GameApp | undefined;
  private followedMs = 0;
  /** The game the distance comes from was closed or left for another: nobody rides there until it is read again. */
  private left = false;
  /** When the rider last moved, as far as the distance tells, or typed it: the distance done is that of this moment. */
  private movedMs = 0;
  private startDistanceM: number | undefined;
  /** The distance to go the rider typed, brought up to `atMs`, until the game's odometer takes over. */
  private manual: { remainingM: number; atMs: number } | undefined;
  /** The rider corrected the distance: Sauce's figure, the one they corrected, no longer replaces it. */
  private corrected = false;
  /** Where the game puts the finish, from its log (see src/race/routeFinish.ts). */
  private readonly finishLine = new FinishLine();
  /** The game ride the start distance belongs to (first record of its file). */
  private anchorRideStartMs: number | undefined;
  /** Joining a ride under way: the race clock counts from the start of that game ride. */
  private clockRideStartMs: number | undefined;
  /** Distance to go when the race was saved, to anchor it again if the game started another ride meanwhile. */
  private resumedRemainingM: number | undefined;
  /** And the distance done, in a ride: it has no finish. */
  private resumedDoneM: number | undefined;
  /** While the game writes nothing: the last distance estimated, and the metres of it counted while the rider was still. */
  private silence: { distanceM: number; stillM: number } | undefined;

  constructor(private readonly o: RaceDistanceOptions) {
    if (o.fromRideStart) this.startDistanceM = 0;
  }

  /** Distance anchor and corrections of a race saved before a restart, in the given game when it is not Zwift. */
  restore(r: RaceResumeState, savedAtMs: number, game?: GameApp): void {
    this.startDistanceM = r.startDistanceM;
    // The race went on while the app was closed: the typed distance catches up as soon as a speed is known.
    if (r.manualRemainingM !== undefined) this.manual = { remainingM: r.manualRemainingM, atMs: savedAtMs };
    // Races saved before it was kept: a distance typed, or a finish that no longer follows the game's log.
    this.corrected = r.corrected ?? (r.manualRemainingM !== undefined || r.finishLine?.manual === true);
    this.anchorRideStartMs = r.rideStartMs;
    if (this.o.fromRideStart) this.clockRideStartMs = r.rideStartMs;
    this.resumedRemainingM = r.remainingM;
    this.resumedDoneM = r.doneM;
    // The game may have been closed too: its next distance is compared with the one it had, as if Borduro had stayed open.
    // Races saved before the distance said which game it was read in: that of the race.
    if (r.lastOnScreen) this.game = { ...(game && { game }), ...r.lastOnScreen, lastSampleMs: Math.min(Date.now(), r.lastOnScreen.lastSampleMs), screen: true };
    this.followed = this.source;
    this.movedMs = this.game?.lastSampleMs ?? savedAtMs;
    if (r.finishLine) this.finishLine.restore(r.finishLine);
  }

  finishSnapshot(): FinishLineSnapshot {
    return this.finishLine.snapshot();
  }

  /** The anchor on the game's odometer, as saved with the race. */
  anchorSnapshot(): Pick<RaceResumeState, "rideStartMs" | "startDistanceM" | "manualRemainingM" | "corrected" | "lastOnScreen"> {
    return {
      ...(this.anchorRideStartMs !== undefined && { rideStartMs: this.anchorRideStartMs }),
      ...(this.startDistanceM !== undefined && { startDistanceM: this.startDistanceM }),
      ...(this.manual && { manualRemainingM: this.manual.remainingM }),
      corrected: this.corrected,
      ...(this.game?.screen && { lastOnScreen: this.game }),
    };
  }

  /** Time of the last distance read from the game's file (ms). */
  get lastSampleMs(): number | undefined {
    return this.game?.lastSampleMs;
  }

  /** Start of the race clock (ms). */
  get clockStartMs(): number {
    return this.clockRideStartMs ?? this.o.startedAt;
  }

  /** The rider's figure for the distance to go wins over the game's log from now on. */
  setRemaining(remainingM: number): void {
    // The correction already applied stays in it.
    const correctionM = this.finishState().correctionM;
    this.finishLine.freeze();
    const now = Date.now();
    this.corrected = true;
    this.movedMs = now;
    const fileLagS = this.game ? Math.max(0, (now - this.game.lastSampleMs) / 1000) : Infinity;
    // Zwift file too old: anchoring to it would leave the distance unknown. The typed value moves on by itself.
    if (this.o.live && this.game && fileLagS <= MAX_FILE_LAG_S) {
      // Placed like progress() places it, or the figure shown would not be the one typed.
      const lagS = Math.max(0, (this.sampleNow(now) - this.game.lastSampleMs) / 1000);
      const currentM = this.game.distanceM + (this.game.speedKmh / 3.6) * lagS;
      this.startDistanceM = currentM - (this.o.raceDistanceM + correctionM - remainingM);
      this.manual = undefined;
    } else {
      this.manual = { remainingM, atMs: now };
    }
  }

  /** The game the distance comes from, undefined as long as there is none. */
  private get source(): GameApp | undefined {
    return this.game && (this.game.screen ? this.game.game : "zwift");
  }

  /** Another game than Zwift is followed: what Zwift writes, or Sauce tells, is not of this race. */
  get outOfZwift(): boolean {
    return this.followed !== undefined && this.followed !== "zwift";
  }

  /** The game followed: once closed or left for another one, the one the distance comes from says no more of the race. */
  follow(game: GameApp | undefined, now: number): void {
    if (game === this.followed) return;
    if (this.source && this.source !== game) this.left = true;
    this.followed = game;
    this.followedMs = now;
  }

  /** Takes a new reading of the game's file; false when it belongs to a ride that is not the one being raced. */
  onGame(read: GameProgress, now: number): boolean {
    // Zwift left, or closed while its distance still moves on by itself: only the end of its ride counts.
    if (!read.screen && !read.saved && (this.outOfZwift || (this.left && !this.followed && read.rideStartMs === this.game?.rideStartMs))) return false;
    const p = this.held(read);
    // The game being ridden is the one on screen: a file that another one left says nothing. Only a rider who moves
    // in Zwift, once the screen has been silent for a while or its game left, has changed games.
    const fromScreen = !p.screen && this.game?.screen ? this.game : undefined;
    if (fromScreen && ((!this.left && now - fromScreen.lastSampleMs < MAX_FILE_LAG_S * 1000) || p.estimated || !(p.speedKmh > 0))) return false;
    // A ride already over when the race started is not the one being raced.
    if (p.saved && p.rideStartMs !== this.anchorRideStartMs) return false;
    const lagS = (now - p.lastSampleMs) / 1000;
    // Nor is one that nobody has ridden for a while: Zwift leaves its recovery copy on disk, which is read at each launch.
    if (!p.screen && lagS >= MAX_FILE_LAG_S && p.rideStartMs !== this.anchorRideStartMs) return false;
    if (this.o.fromRideStart && !fromScreen) this.clockRideStartMs ??= p.rideStartMs;
    const over = this.finishLine.finished;
    if (p.screen && this.cameFromAnotherGame(p)) {
      if (!over) this.goOnIn(p, lagS);
    } else if (p.screen && this.game && (this.startedAgain(p, this.game) || (p.rideStartMs !== undefined && p.rideStartMs !== this.game.rideStartMs))) {
      // The distance on screen started again from zero: the warm-up is over, the race counts from there.
      this.startDistanceM = 0;
      this.anchorRideStartMs = p.rideStartMs;
    }
    const nextRide = !p.screen && p.rideStartMs !== undefined && this.anchorRideStartMs !== undefined && p.rideStartMs !== this.anchorRideStartMs;
    // The rider went on in Zwift after another game, or in its next ride.
    if (!over && (fromScreen || nextRide)) {
      if (fromScreen || this.o.mode === "ride") this.goOnIn(p, lagS);
      else if (this.leftBeforeFinish()) this.startOver();
      else this.anchorAgain(now, this.resumedRemainingM, p.distanceM);
    }
    // Saved, the ride is over: its distance stays where it ended.
    this.game = p.saved ? { ...p, speedKmh: 0, trendSpeedKmh: 0 } : p;
    this.left = false;
    if (p.speedKmh > 0) this.movedMs = p.lastSampleMs;
    if ((this.startDistanceM === undefined || this.manual) && lagS < 90) this.align(p, lagS, now);
    if (p.rideStartMs !== undefined && this.startDistanceM !== undefined) this.anchorRideStartMs = p.rideStartMs;
    return true;
  }

  /**
   * Did the distance on screen start again from zero? Read afresh in a game opened again, or once its numbers are no
   * longer hidden, only the distance says so: shorter than the last one, and within what was ridden meanwhile.
   */
  private startedAgain(p: GameProgress, last: GameProgress): boolean {
    const sinceS = Math.max(0, p.lastSampleMs - last.lastSampleMs) / 1000;
    return p.distanceM < last.distanceM && p.distanceM <= RIDE_JUST_STARTED_M + MAX_SPEED_MS * sinceS;
  }

  /** Was the race in another game than this one, on screen or in Zwift? After a restart too. */
  private cameFromAnotherGame(p: GameProgress): boolean {
    if (!this.game) return this.anchorRideStartMs !== undefined;
    return !this.game.screen || (this.game.game !== undefined && this.game.game !== p.game);
  }

  /**
   * The race goes on in another ride, whose distance has nothing to do with the one it was anchored on so far. A ride
   * that begins in Rouvy or MyWhoosh is the race; any other takes it up where it was, with all that was ridden in it
   * since: Zwift writes its first file 40 s into the ride.
   */
  private goOnIn(p: GameProgress, lagS: number): void {
    const doneM = this.lastDoneM();
    const isTheRace = p.screen && p.distanceM <= RIDE_JUST_STARTED_M;
    const begunSince = !p.screen && p.rideStartMs !== undefined && p.rideStartMs >= this.movedMs;
    const fromM = begunSince ? 0 : p.distanceM + (p.speedKmh / 3.6) * lagS;
    this.startDistanceM = isTheRace ? 0 : doneM === undefined ? undefined : fromM - doneM;
    if (!isTheRace) this.manual = undefined;
    this.anchorRideStartMs = undefined;
    // Nor does the finish learned on the route of that other ride apply.
    this.finishLine.restore({ laps: null, targetM: 0, appliedM: 0, manual: true });
    this.o.note("The rider went on in another ride: distance anchored again.");
  }

  /**
   * While the game writes nothing, its distance goes on at the recent speed. Not for a rider who stopped, or whose game
   * was closed: they would cross the finish line standing next to the bike.
   */
  private held(p: GameProgress): GameProgress {
    if (!p.estimated || p.saved) {
      this.silence = undefined;
      return p;
    }
    const before = p.rideStartMs === this.game?.rideStartMs ? this.silence : undefined;
    const still = this.o.still();
    const stillM = (before?.stillM ?? 0) + (before && still ? Math.max(0, p.distanceM - before.distanceM) : 0);
    this.silence = { distanceM: p.distanceM, stillM };
    return { ...p, distanceM: p.distanceM - stillM, ...(still && { speedKmh: 0, trendSpeedKmh: 0 }) };
  }

  /** Where the finish line is known to be so far, in metres from the start of the race. */
  get lineM(): number {
    return this.o.raceDistanceM + this.finishLine.snapshot().targetM;
  }

  /** The game's ride is over, and none was begun since. */
  get rideOver(): boolean {
    return this.game?.saved === true;
  }

  /** The rider ended the game's ride themselves, saved or not, with some of the race still to go. */
  private leftBeforeFinish(): boolean {
    return this.rideOver && !this.game?.cut && (this.progress()?.remainingM ?? 0) > 0;
  }

  /**
   * The ride they ended was a warm-up, the cool-down of the race before, or a race given up: the race is the one they
   * began since, from its start to its own finish line.
   */
  private startOver(): void {
    this.startDistanceM = 0;
    this.manual = undefined;
    this.finishLine.restore({ laps: undefined, targetM: 0, appliedM: 0, manual: false });
    this.o.note("The rider began another ride: the race counts from its start.");
  }

  /**
   * The game started another ride (it restarted while the race was saved): the start distance belongs to the old
   * file. The race is anchored again on the distance to go it had, less what was ridden of the new ride (`riddenM`)
   * before it was known, and the learned finish no longer applies.
   */
  private anchorAgain(now: number, lastKnownM = this.resumedRemainingM, riddenM = 0): void {
    const knownM = this.progress()?.remainingM ?? lastKnownM;
    const remainingM = knownM && Math.max(0, knownM - this.uncountedM(knownM, riddenM, now));
    this.startDistanceM = undefined;
    if (this.o.mode === "race" && remainingM !== undefined) this.manual = { remainingM, atMs: now };
    // That distance already includes the correction learned on the old file: it must not be added a second time.
    this.finishLine.restore({ laps: null, targetM: 0, appliedM: 0, manual: true });
    this.o.note("The game started another ride: distance anchored again.");
  }

  /** What was done of the race when its distance was last known, however long ago. */
  private lastDoneM(): number | undefined {
    // Nothing more was ridden there.
    if (this.game) this.game = { ...this.game, saved: true };
    if (this.o.mode === "ride") return this.ridden()?.distanceM ?? this.resumedDoneM;
    const remainingM = this.progress()?.remainingM ?? this.resumedRemainingM;
    return remainingM === undefined ? undefined : this.o.raceDistanceM - remainingM;
  }

  /** What the distance to go does not hold yet of the metres of a new ride: all of them, if it stood still since the old one. */
  private uncountedM(remainingM: number, riddenM: number, now: number): number {
    if ((this.game && !this.game.saved) || (this.o.sauce(now)?.remainingM !== undefined && !this.corrected)) return 0;
    const formerM = (this.startDistanceM ?? 0) + this.o.raceDistanceM + this.finishState(now).correctionM - remainingM;
    // The game may also have taken the old ride up again where it was.
    return riddenM < formerM ? riddenM : riddenM - formerM;
  }

  /** Sets the start of the race on the game's odometer. */
  private align(p: GameProgress, lagS: number, now: number): void {
    const currentM = p.distanceM + (p.speedKmh / 3.6) * lagS;
    const manualM = this.advanceManual(now);
    if (manualM !== undefined) {
      this.startDistanceM = currentM - (this.o.raceDistanceM + this.finishState(now).correctionM - manualM);
      this.manual = undefined;
    } else {
      // What was ridden before the file first showed up belongs to the race too.
      const fromItsStart = (p.rideStartMs !== undefined && p.rideStartMs >= this.o.startedAt - RIDE_JUST_STARTED_MS)
        || (p.screen === true && p.distanceM <= RIDE_JUST_STARTED_M);
      this.startDistanceM = fromItsStart ? 0 : currentM;
    }
    this.o.note(p.screen ? "Start aligned with the distance on the game's screen." : "Start aligned with the Zwift odometer.");
  }

  /** Remaining distance and speed, or undefined when unknown (always in a ride, which has no finish). */
  progress(): Progress | undefined {
    if (this.o.mode === "ride") return undefined;
    const now = Date.now();
    // Exact remaining distance of the Zwift race from Sauce (takes priority unless manually reset)
    const self = this.o.sauce(now);
    if (self?.remainingM !== undefined && !this.corrected) {
      return { remainingM: self.remainingM, speedKmh: this.recentSpeedKmh(now) ?? 0, lagS: 0 };
    }
    // The rider's figure comes first: with one in force, the game's odometer is the one that was silent or wrong.
    const manualM = this.advanceManual(now);
    if (manualM !== undefined) {
      const speedKmh = this.recentSpeedKmh(now);
      return { remainingM: manualM, speedKmh: speedKmh ?? 0, lagS: 0, estimated: true, ...(speedKmh === undefined && { still: true }) };
    }
    if (this.game && this.startDistanceM !== undefined) {
      const finish = this.finishState(now);
      const r = estimateRemaining(Math.max(1, this.o.raceDistanceM + finish.correctionM), this.startDistanceM, this.game, this.sampleNow(now));
      if (finish.finished) return { remainingM: 0, speedKmh: this.game.trendSpeedKmh, lagS: r?.lagS ?? 0, finished: true };
      if (r) {
        return { remainingM: r.remainingM, speedKmh: this.game.trendSpeedKmh, lagS: r.lagS, ...(this.game.estimated && { estimated: true }) };
      }
    }
    // Corrected, but the odometer went silent since: Sauce's own figure is still better than none.
    if (self?.remainingM !== undefined) return { remainingM: self.remainingM, speedKmh: this.recentSpeedKmh(now) ?? 0, lagS: 0 };
    return undefined;
  }

  /** Speed to use without the game's odometer: Sauce's, or the last trend read from the game's file. */
  private recentSpeedKmh(now: number): number | undefined {
    return this.o.sauce(now)?.speedKmh ?? (this.left ? 0 : this.game?.trendSpeedKmh);
  }

  /** Moves the typed distance on by the road ridden since the last call; undefined when none is in force. */
  private advanceManual(now: number): number | undefined {
    const speedKmh = this.recentSpeedKmh(now);
    // Without any speed yet, the time is kept to catch up once one is known.
    if (!this.manual || speedKmh === undefined) return this.manual?.remainingM;
    const dtS = Math.max(0, (now - this.manual.atMs) / 1000);
    this.manual = { remainingM: Math.max(0, this.manual.remainingM - (speedKmh / 3.6) * dtS), atMs: now };
    return this.manual.remainingM;
  }

  /**
   * The finish as the game's log places it, for a race on the route being ridden: a correction of the race distance
   * and whether the game logged the finish. While the course of this ride is not known (just after a restart, or once
   * the ride is saved in the game), what was already learned holds: dropping it would make the distance jump.
   */
  private finishState(now = Date.now()): FinishLineState {
    const c = this.course;
    const g = this.game;
    if (this.o.mode === "ride" || !this.o.live) return { correctionM: 0, finished: false };
    if (this.startDistanceM === undefined || !c?.finish || !g || c.rideStartMs === undefined || c.rideStartMs !== g.rideStartMs) return this.finishLine.state();
    return this.finishLine.update(c.route, c.finish, this.startDistanceM + this.o.raceDistanceM, now);
  }

  /** The time distances are computed for: that of the reading itself while a number read on screen is fresh, or once the ride is over. */
  private sampleNow(now: number): number {
    const g = this.game;
    if (g?.saved) return g.lastSampleMs;
    // By now, the rider may be riding in the game followed, whose screen gives no distance.
    if (g && this.left) return this.outOfZwift && now - this.followedMs > START_AGAIN_MS ? Infinity : g.lastSampleMs;
    return g?.screen && now - g.lastSampleMs <= SCREEN_FRESH_MS ? g.lastSampleMs : now;
  }

  /** Recent in-game speed (km/h, last ~16 s), undefined when the source is too old. */
  liveSpeedKmh(): number | undefined {
    if (!this.game || this.left || Date.now() - this.game.lastSampleMs > MAX_FILE_LAG_S * 1000) return undefined;
    return this.game.speedKmh;
  }

  /** Distance covered since the start (m), or undefined when the game's distance is unknown or too old. */
  doneM(): number | undefined {
    const now = Date.now();
    if (!this.game || this.startDistanceM === undefined) return undefined;
    const lagS = Math.max(0, (this.sampleNow(now) - this.game.lastSampleMs) / 1000);
    if (lagS > MAX_FILE_LAG_S) return undefined;
    // On screen, the rider sees the distance of the whole ride: Borduro shows the same.
    if (this.game.screen) return this.game.distanceM + (this.game.speedKmh / 3.6) * lagS;
    return Math.max(0, this.game.distanceM - this.startDistanceM + (this.game.speedKmh / 3.6) * lagS);
  }

  /**
   * The route profile and the rider's place on it, in the game file's distance (lead-in included). Only a profile
   * built with this very ride counts: one from another ride, or from before it, says nothing of this position.
   */
  courseContext(): CourseContext | undefined {
    const c = this.course;
    const g = this.game;
    if (!c?.profile || !g || c.rideStartMs === undefined || c.rideStartMs !== g.rideStartMs) return undefined;
    const lagS = Math.max(0, (Date.now() - g.lastSampleMs) / 1000);
    if (lagS > MAX_FILE_LAG_S) return undefined;
    return { profile: c.profile, ...(c.road && { road: c.road }), positionM: g.distanceM + (g.speedKmh / 3.6) * lagS, ...(g.estimated && { estimated: true }) };
  }

  /**
   * The road ridden since the start of the race, undefined while the distance is unknown. The game's log can stop
   * naming the route once the ride is saved: what was known of the same game ride is kept.
   */
  ridden(): RiddenStretch | undefined {
    const doneM = this.doneM();
    const g = this.game;
    if (doneM === undefined || !g || this.startDistanceM === undefined) return undefined;
    // On screen, the distance done is that of the whole ride, warm-up included.
    if (g.screen) return { distanceM: Math.max(0, doneM - this.startDistanceM) };
    const stretch: RiddenStretch = { distanceM: doneM, ...(this.startDistanceM === 0 && g.movingSinceMs !== undefined && { sinceMs: g.movingSinceMs }) };
    const c = this.course;
    if (c && c.rideStartMs !== undefined && c.rideStartMs === g.rideStartMs) {
      this.riddenCourse = c;
      this.leftCourseAtM = undefined;
    }
    const known = this.riddenCourse;
    if (!known || known.rideStartMs !== g.rideStartMs) return stretch;
    // Below zero when the race began in an earlier game ride: that part of the road is not on this one, and stays blank.
    const fromM = this.startDistanceM;
    // Set in the menus once the ride is saved, another route says nothing of it.
    if (c && c.route.name !== known.route.name && !g.saved) this.leftCourseAtM ??= fromM + doneM;
    return {
      ...stretch,
      route: known.route.name,
      ...(this.leftCourseAtM !== undefined && { onRouteM: this.leftCourseAtM - fromM }),
      ...(known.profile && { profile: known.profile, fromM, toM: fromM + doneM }),
    };
  }

  /**
   * Gradient of the last 200 m ridden, from the game file. The file is written about every 40 s: an older
   * record describes another part of the road, so it is left out rather than passed as current.
   */
  gradePct(): number | undefined {
    const g = this.game;
    if (g?.gradePct === undefined || g.fileSampleMs === undefined) return undefined;
    return Date.now() - g.fileSampleMs <= GRADE_MAX_AGE_MS ? g.gradePct : undefined;
  }
}
