import type { NearbyRider, RivalGroup } from "./types";

const IN_MY_GROUP_S = 1.5;
const CLUSTER_GAP_S = 2.5;

function averageOf(values: (number | undefined)[]): number | undefined {
  const valid = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (valid.length === 0) return undefined;
  return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

function makeGroup(riders: NearbyRider[]): RivalGroup {
  const avgGap = riders.reduce((sum, r) => sum + r.gapS, 0) / riders.length;
  return {
    gapS: Math.round(avgGap * 10) / 10,
    avgPowerW: averageOf(riders.map((r) => r.powerW)),
    avgWkg: averageOf(riders.map((r) => r.wkg)),
    speedKmh: averageOf(riders.map((r) => r.speedKmh)),
    size: riders.length,
    riders,
  };
}

export interface ClusteredRivals {
  currentGroup?: RivalGroup;
  groupAhead?: RivalGroup;
  groupBehind?: RivalGroup;
  /** Closest rider ahead of you (off your wheel, > 0.5 s). */
  closestAhead?: NearbyRider;
  /** Closest rider behind you, on your wheel or further back. */
  closestBehind?: NearbyRider;
}

/** Clusters nearby riders into coherent groups (my group, group ahead, group behind). */
export function clusterRivals(nearby: readonly NearbyRider[]): ClusteredRivals {
  const valid = nearby.filter((r) => Number.isFinite(r.gapS));
  const myGroupRiders = valid.filter((r) => Math.abs(r.gapS) <= IN_MY_GROUP_S);
  const aheadRiders = valid.filter((r) => r.gapS > IN_MY_GROUP_S).sort((a, b) => a.gapS - b.gapS);
  const behindRiders = valid.filter((r) => r.gapS < -IN_MY_GROUP_S).sort((a, b) => b.gapS - a.gapS);

  const firstCluster = (sorted: NearbyRider[]): NearbyRider[] => {
    const first = sorted[0];
    if (!first) return [];
    const cluster = [first];
    for (let i = 1; i < sorted.length; i++) {
      const prev = cluster[cluster.length - 1]!;
      const cur = sorted[i]!;
      if (Math.abs(cur.gapS - prev.gapS) <= CLUSTER_GAP_S) cluster.push(cur);
      else break;
    }
    return cluster;
  };

  const aheadCluster = firstCluster(aheadRiders);
  const behindCluster = firstCluster(behindRiders);
  const closestAhead = valid
    .filter((r) => r.gapS > 0.5)
    .sort((a, b) => a.gapS - b.gapS)[0];
  const closestBehind = valid.filter((r) => r.gapS < 0).sort((a, b) => b.gapS - a.gapS)[0];

  return {
    ...(myGroupRiders.length > 0 && { currentGroup: makeGroup(myGroupRiders) }),
    ...(aheadCluster.length > 0 && { groupAhead: makeGroup(aheadCluster) }),
    ...(behindCluster.length > 0 && { groupBehind: makeGroup(behindCluster) }),
    ...(closestAhead && { closestAhead }),
    ...(closestBehind && { closestBehind }),
  };
}
