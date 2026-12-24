import { CadenceFromCrank, type CyclingPowerMeasurement } from "./cyclingPower";
import type { IndoorBikeData } from "./indoorBike";

/** The Fitness Machine profile takes over once the Cycling Power profile has been silent for this long. */
const TAKE_OVER_MS = 3000;

export interface PowerReadings {
  power?: number;
  cadence?: number;
}

/**
 * One sensor can send its power and cadence through two profiles at once (a smart trainer: Cycling Power and Fitness
 * Machine). Picks one of the two for each value, by what really arrives and not by what the sensor announces:
 * - power: Cycling Power, or Fitness Machine while Cycling Power is silent;
 * - cadence: the crank counter once it has turned. Some trainers announce one that never moves, which would read as
 *   0 rpm for the whole ride: until then the Fitness Machine cadence is used, when there is one.
 */
export class PowerSources {
  private readonly crank = new CadenceFromCrank();
  private crankTurned = false;
  private machineCadence = false;
  private lastPowerMs: number | undefined;
  private lastCrankMs: number | undefined;

  /** A Cycling Power notification. */
  cyclingPower(m: CyclingPowerMeasurement, nowMs: number): PowerReadings {
    this.lastPowerMs = nowMs;
    if (!m.crank) return { power: m.power };
    this.lastCrankMs = nowMs;
    const rpm = this.crank.update(m.crank, nowMs);
    if (rpm !== undefined && rpm > 0) this.crankTurned = true;
    const usable = rpm !== undefined && (this.crankTurned || !this.machineCadence);
    return { power: m.power, ...(usable && { cadence: rpm }) };
  }

  /** An Indoor Bike Data notification (Fitness Machine). */
  indoorBike(d: IndoorBikeData, nowMs: number): PowerReadings {
    if (d.cadence !== undefined) this.machineCadence = true;
    const silent = (lastMs: number | undefined) => lastMs === undefined || nowMs - lastMs > TAKE_OVER_MS;
    return {
      ...(d.power !== undefined && silent(this.lastPowerMs) && { power: d.power }),
      ...(d.cadence !== undefined && (!this.crankTurned || silent(this.lastCrankMs)) && { cadence: d.cadence }),
    };
  }
}
