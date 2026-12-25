/** A straight stretch of road: its length in metres and its grade in percent. */
export type Stretch = readonly [lengthM: number, gradePct: number];

export const lengthOf = (road: readonly Stretch[]): number => road.reduce((sum, [lengthM]) => sum + lengthM, 0);

/** Altitude (m) along a road made of such stretches, level past its end. */
export function relief(road: readonly Stretch[], startAltM = 20): (m: number) => number {
  return (m) => {
    let alt = startAltM;
    let startM = 0;
    for (const [lengthM, gradePct] of road) {
      alt += (Math.max(0, Math.min(lengthM, m - startM)) * gradePct) / 100;
      startM += lengthM;
    }
    return alt;
  };
}
