/**
 * Geometry helpers for the 3D home trainer: lofted shells for the carbon parts, plates, belts,
 * and the merge that turns hundreds of small parts into a handful of draw calls.
 * Units are meters.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Material,
  MathUtils,
  Matrix4,
  Mesh,
  Object3D,
  Path,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const TAU = Math.PI * 2;
const UP = new Vector3(0, 1, 0);
export const v = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const smooth = (x: number) => MathUtils.smoothstep(x, 0, 1);

/** A cylinder whose axis is Z (hubs, axles, discs), centered on `center`. */
export function disc(center: Vector3, radius: number, depth: number, material: Material, segments = 40): Mesh {
  const geometry = new CylinderGeometry(radius, radius, depth, segments, 1);
  geometry.rotateX(Math.PI / 2);
  const mesh = new Mesh(geometry, material);
  mesh.position.copy(center);
  return mesh;
}

/** A straight round rod between two points. */
export function rod(a: Vector3, b: Vector3, radius: number, material: Material, segments = 12): Mesh {
  const direction = b.clone().sub(a);
  const mesh = new Mesh(new CylinderGeometry(radius, radius, direction.length(), segments, 1), material);
  mesh.position.copy(a).addScaledVector(direction, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
  return mesh;
}

export function roundedBox(width: number, height: number, depth: number, radius: number, material: Material): Mesh {
  return new Mesh(new RoundedBoxGeometry(width, height, depth, 1, radius), material);
}

/** A flat ring, or a sector of one, around the origin of the plane z = 0, with a thickness. */
export function arcPlate(inner: number, outer: number, from: number, to: number, depth: number, bevel = 0): ExtrudeGeometry {
  const shape = new Shape();
  if (to - from >= TAU - 1e-6) {
    shape.absarc(0, 0, outer, 0, TAU, false);
    const hole = new Path();
    hole.absarc(0, 0, inner, 0, TAU, true);
    shape.holes.push(hole);
  } else {
    shape.absarc(0, 0, outer, from, to, false);
    shape.absarc(0, 0, inner, to, from, true);
    shape.closePath();
  }
  const geometry = new ExtrudeGeometry(shape, {
    depth, curveSegments: 48, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

// ---------- Lofted shells: the carbon parts ----------

/** How dark the base coat is, as a share of the graphite it fades to. */
const DEEP = 0.2;
const toneFactor = (tone: number) => DEEP + (1 - DEEP) * MathUtils.clamp(tone, 0, 1);

/** One cross-section of a lofted shell. */
export interface Station {
  /** Center of the section. */
  p: Vector3;
  /** Chord direction, from the trailing edge to the leading edge. */
  u: Vector3;
  /** Width direction. */
  v: Vector3;
  /** Chord and width, in meters. */
  c: number;
  w: number;
  /** Share of the width left at the trailing edge: the flat cut of a truncated airfoil. */
  tail: number;
  /** Squareness of the nose: 2 is an ellipse, more is boxier. */
  nose: number;
  /** 0 is the deep base coat, 1 its graphite fade. */
  tone: number;
}

export interface SkinOptions {
  /** A closed superellipse (bars, crank arms) instead of a truncated airfoil. */
  round?: boolean;
  /** Where the section is widest along the chord, from -0.5 (tail) to 0.5 (nose). */
  peak?: number;
}

const FLANK = 4;
const NOSE = 6;
/** Points around one section. */
export const RING = 2 + (FLANK + 1 + NOSE) + (FLANK + NOSE);

/** A truncated airfoil in chord and width units: the two corners of the flat tail first, then the curve around the nose. */
export function airfoil(tail: number, nose: number, peak: number): [number, number][] {
  const upper: [number, number][] = [];
  for (let i = 0; i <= FLANK; i++) {
    const t = i / FLANK;
    upper.push([-0.5 + (peak + 0.5) * t, 0.5 * (tail + (1 - tail) * Math.sin((t * Math.PI) / 2))]);
  }
  for (let i = 1; i <= NOSE; i++) {
    const phi = ((i / NOSE) * Math.PI) / 2;
    upper.push([peak + (0.5 - peak) * Math.sin(phi) ** (2 / nose), 0.5 * Math.max(0, Math.cos(phi)) ** (2 / nose)]);
  }
  const lower = upper.slice(0, -1).reverse().map(([a, b]): [number, number] => [a, -b]);
  return [[-0.5, -tail / 2], [-0.5, tail / 2], ...upper, ...lower];
}

function superellipse(nose: number): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < RING; i++) {
    const angle = (i / RING) * TAU;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    points.push([0.5 * Math.sign(cos) * Math.abs(cos) ** (2 / nose), 0.5 * Math.sign(sin) * Math.abs(sin) ** (2 / nose)]);
  }
  return points;
}

/**
 * The skin over a row of sections, closed at both ends. The edges of a truncated tail stay crisp
 * (their vertices are doubled); everything else is smooth.
 */
function skin(stations: Station[], options: SkinOptions = {}): BufferGeometry {
  const round = options.round ?? false;
  const peak = options.peak ?? 0.1;
  const positions: number[] = [];
  const tones: number[] = [];
  const index: number[] = [];
  const point = (station: Station, a: number, b: number) => {
    positions.push(
      station.p.x + station.u.x * station.c * a + station.v.x * station.w * b,
      station.p.y + station.u.y * station.c * a + station.v.y * station.w * b,
      station.p.z + station.u.z * station.c * a + station.v.z * station.w * b,
    );
    const tone = toneFactor(station.tone);
    tones.push(tone, tone, tone);
  };
  const rings = stations.map((station) => (round ? superellipse(station.nose) : airfoil(station.tail, station.nose, peak)));
  stations.forEach((station, k) => {
    for (const [a, b] of rings[k] as [number, number][]) point(station, a, b);
  });
  // Pairs of neighbours around a ring: the tail is a face of its own.
  const links: [number, number][] = [];
  if (round) for (let i = 0; i < RING; i++) links.push([i, (i + 1) % RING]);
  else {
    links.push([0, 1]);
    for (let i = 2; i < RING - 1; i++) links.push([i, i + 1]);
  }
  for (let k = 0; k < stations.length - 1; k++) {
    for (const [i, j] of links) {
      const a = k * RING + i;
      const b = k * RING + j;
      const c = (k + 1) * RING + j;
      const d = (k + 1) * RING + i;
      index.push(a, b, c, a, c, d);
    }
  }
  // Caps, on vertices of their own so that their edge stays crisp.
  const cap = (k: number, forward: boolean) => {
    const station = stations[k] as Station;
    const base = positions.length / 3;
    for (const [a, b] of rings[k] as [number, number][]) point(station, a, b);
    point(station, 0, 0);
    const center = base + RING;
    for (let i = 0; i < RING; i++) {
      const j = (i + 1) % RING;
      if (forward) index.push(center, base + i, base + j);
      else index.push(center, base + j, base + i);
    }
  };
  cap(0, false);
  cap(stations.length - 1, true);

  // Faces must look outward: test one on the nose, and turn them all over if it looks in.
  const probe = (links[Math.floor(links.length / 2)] as [number, number])[0];
  const first = stations[0] as Station;
  const second = stations[1] as Station;
  const ring0 = rings[0] as [number, number][];
  const [pa, pb] = ring0[probe] as [number, number];
  const [qa, qb] = ring0[(probe + 1) % RING] as [number, number];
  const at = (station: Station, a: number, b: number) =>
    station.p.clone().addScaledVector(station.u, station.c * a).addScaledVector(station.v, station.w * b);
  const origin = at(first, pa, pb);
  const normal = at(first, qa, qb).sub(origin).cross(at(second, qa, qb).sub(origin));
  if (normal.dot(origin.clone().sub(first.p)) < 0) {
    for (let i = 0; i < index.length; i += 3) {
      const swap = index[i + 1] as number;
      index[i + 1] = index[i + 2] as number;
      index[i + 2] = swap;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(tones, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A value read along a list of keys, at `t` from 0 to 1. */
export function along(values: readonly number[], t: number): number {
  if (values.length === 1) return values[0] as number;
  const f = MathUtils.clamp(t, 0, 1) * (values.length - 1);
  const i = Math.min(Math.floor(f), values.length - 2);
  return MathUtils.lerp(values[i] as number, values[i + 1] as number, f - i);
}

/** A section given by its two edges: `a` leads, `b` trails. */
export interface Rib {
  a: Vector3;
  b: Vector3;
  w: number;
  tail?: number;
  nose?: number;
  tone?: number;
}

/** A blade drawn by its two edges: frame tubes, fork legs, stays. Its width lies across the chord and the path. */
export function blade(ribs: Rib[], segments: number, material: Material, options: SkinOptions = {}): Mesh {
  const leading = new CatmullRomCurve3(ribs.map((rib) => rib.a));
  const trailing = new CatmullRomCurve3(ribs.map((rib) => rib.b));
  const widths = ribs.map((rib) => rib.w);
  const tails = ribs.map((rib) => rib.tail ?? 0.62);
  const noses = ribs.map((rib) => rib.nose ?? 2.2);
  const tones = ribs.map((rib) => rib.tone ?? 0);
  const stations: Station[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = leading.getPoint(t);
    const b = trailing.getPoint(t);
    stations.push({
      p: a.clone().add(b).multiplyScalar(0.5),
      u: a.clone().sub(b).normalize(),
      v: v(0, 0, 1),
      c: a.distanceTo(b),
      w: along(widths, t),
      tail: along(tails, t),
      nose: along(noses, t),
      tone: along(tones, t),
    });
  }
  stations.forEach((station, i) => {
    const before = (stations[Math.max(0, i - 1)] as Station).p;
    const after = (stations[Math.min(segments, i + 1)] as Station).p;
    station.v.crossVectors(after.clone().sub(before), station.u).normalize();
    if (station.v.z < 0) station.v.negate();
  });
  return new Mesh(skin(stations, options), material);
}

/** A section given by its center; the chord follows the path without twisting. */
export interface Key {
  p: Vector3;
  c: number;
  w: number;
  tail?: number;
  nose?: number;
  tone?: number;
}

/** A shell swept along a path: bars, stays, crank arms. `lead` points the chord at the first section. */
export function sweep(keys: Key[], segments: number, material: Material, lead: Vector3, options: SkinOptions = {}): Mesh {
  const path = new CatmullRomCurve3(keys.map((key) => key.p));
  const chords = keys.map((key) => key.c);
  const widths = keys.map((key) => key.w);
  const tails = keys.map((key) => key.tail ?? 0.62);
  const noses = keys.map((key) => key.nose ?? 2);
  const tones = keys.map((key) => key.tone ?? 0);
  const points: Vector3[] = [];
  for (let i = 0; i <= segments; i++) points.push(path.getPoint(i / segments));
  const tangentAt = (i: number) =>
    (points[Math.min(segments, i + 1)] as Vector3).clone().sub(points[Math.max(0, i - 1)] as Vector3).normalize();
  const stations: Station[] = [];
  const u = lead.clone();
  let previous = tangentAt(0);
  const turn = new Quaternion();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const tangent = tangentAt(i);
    if (i > 0) u.applyQuaternion(turn.setFromUnitVectors(previous, tangent));
    u.addScaledVector(tangent, -u.dot(tangent)).normalize();
    stations.push({
      p: points[i] as Vector3,
      u: u.clone(),
      v: new Vector3().crossVectors(tangent, u),
      c: along(chords, t),
      w: along(widths, t),
      tail: along(tails, t),
      nose: along(noses, t),
      tone: along(tones, t),
    });
    previous = tangent;
  }
  return new Mesh(skin(stations, options), material);
}

/** Where two lines of the plane cross: one through `a` and `b`, the other through `c` and `d`. */
export function crossing(a: Vector2 | Vector3, b: Vector2 | Vector3, c: Vector2 | Vector3, d: Vector2 | Vector3): Vector2 {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / (rx * sy - ry * sx);
  return new Vector2(a.x + rx * t, a.y + ry * t);
}

/** A closed outline through the corners, each rounded by its radius. */
export function roundedOutline<T extends Path>(path: T, corners: Vector2[], radii: number[]): T {
  const count = corners.length;
  for (let i = 0; i < count; i++) {
    const corner = corners[i] as Vector2;
    const toBefore = (corners[(i + count - 1) % count] as Vector2).clone().sub(corner);
    const toAfter = (corners[(i + 1) % count] as Vector2).clone().sub(corner);
    const half = toBefore.angleTo(toAfter) / 2;
    const reach = Math.min((radii[i] ?? 0) / Math.tan(half), toBefore.length() * 0.45, toAfter.length() * 0.45);
    const start = corner.clone().addScaledVector(toBefore.normalize(), reach);
    const end = corner.clone().addScaledVector(toAfter.normalize(), reach);
    if (i === 0) path.moveTo(start.x, start.y);
    else path.lineTo(start.x, start.y);
    path.quadraticCurveTo(corner.x, corner.y, end.x, end.y);
  }
  path.closePath();
  return path;
}

/** The same corners, each side pushed outward by `distance`. */
export function grown(corners: Vector2[], distance: number): Vector2[] {
  const count = corners.length;
  const center = corners.reduce((sum, corner) => sum.add(corner), new Vector2()).divideScalar(count);
  const sides = corners.map((corner, i) => {
    const next = corners[(i + 1) % count] as Vector2;
    const edge = next.clone().sub(corner).normalize();
    const out = new Vector2(edge.y, -edge.x);
    if (out.dot(corner.clone().sub(center)) < 0) out.negate();
    return { from: corner.clone().addScaledVector(out, distance), to: next.clone().addScaledVector(out, distance) };
  });
  return sides.map((side, i) => {
    const before = sides[(i + count - 1) % count] as (typeof sides)[number];
    return crossing(before.from, before.to, side.from, side.to);
  });
}

export interface BeltWheel {
  c: Vector2;
  r: number;
  /** +1 when the chain turns clockwise around it (seen from the drive side), -1 otherwise. */
  s: 1 | -1;
}

/**
 * The closed path of a chain around wheels, in travel order: arcs joined by tangent lines.
 * For a wheel followed clockwise, the contact point is c + r·n, with n the left normal of the travel direction.
 */
export function beltPath(wheels: BeltWheel[], step: number): Vector2[] {
  const count = wheels.length;
  const leave: Vector2[] = [];
  const arrive: Vector2[] = [];
  for (let i = 0; i < count; i++) {
    const a = wheels[i] as BeltWheel;
    const b = wheels[(i + 1) % count] as BeltWheel;
    const d = b.c.clone().sub(a.c);
    const alpha = Math.atan2(d.y, d.x) + Math.acos(MathUtils.clamp((a.s * a.r - b.s * b.r) / d.length(), -1, 1));
    const normal = new Vector2(Math.cos(alpha), Math.sin(alpha));
    leave[i] = a.c.clone().addScaledVector(normal, a.s * a.r);
    arrive[(i + 1) % count] = b.c.clone().addScaledVector(normal, b.s * b.r);
  }
  const points: Vector2[] = [];
  for (let i = 0; i < count; i++) {
    const wheel = wheels[i] as BeltWheel;
    const from = (arrive[i] as Vector2).clone().sub(wheel.c);
    const to = (leave[i] as Vector2).clone().sub(wheel.c);
    const a0 = Math.atan2(from.y, from.x);
    const a1 = Math.atan2(to.y, to.x);
    const turn = MathUtils.euclideanModulo(wheel.s === 1 ? a0 - a1 : a1 - a0, TAU);
    const steps = Math.max(2, Math.ceil((turn * wheel.r) / step));
    for (let k = 0; k <= steps; k++) {
      const angle = a0 - wheel.s * turn * (k / steps);
      points.push(new Vector2(wheel.c.x + wheel.r * Math.cos(angle), wheel.c.y + wheel.r * Math.sin(angle)));
    }
  }
  return points;
}

/** Merges the still meshes under `parent` into one mesh per material. Groups listed in `moving` are left alone. */
export function bake(parent: Object3D, moving: Object3D[] = []): void {
  parent.updateMatrixWorld(true);
  const toParent = parent.matrixWorld.clone().invert();
  const parts = new Map<Material, BufferGeometry[]>();
  const baked: Mesh[] = [];
  const visit = (object: Object3D) => {
    if (object !== parent && moving.includes(object)) return;
    if (object instanceof Mesh && !(object instanceof InstancedMesh)) {
      const material = object.material as Material;
      const source = object.geometry as BufferGeometry;
      // Keep shared vertices on lofts and turned parts when batching with extrusions.
      const geometry = source.clone();
      if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.getAttribute("position").count }, (_, i) => i));
      geometry.applyMatrix4(new Matrix4().multiplyMatrices(toParent, object.matrixWorld));
      for (const name of Object.keys(geometry.attributes)) {
        if (name !== "position" && name !== "normal" && name !== "color") geometry.deleteAttribute(name);
      }
      if (!material.vertexColors) geometry.deleteAttribute("color");
      else if (!geometry.getAttribute("color")) {
        const count = geometry.getAttribute("position").count;
        geometry.setAttribute("color", new BufferAttribute(new Float32Array(count * 3).fill(toneFactor(0)), 3));
      }
      const list = parts.get(material) ?? [];
      list.push(geometry);
      parts.set(material, list);
      baked.push(object);
    }
    for (const child of [...object.children]) visit(child);
  };
  visit(parent);
  for (const mesh of baked) {
    mesh.removeFromParent();
    (mesh.geometry as BufferGeometry).dispose();
  }
  for (const [material, geometries] of parts) {
    const merged = mergeGeometries(geometries, false);
    for (const geometry of geometries) geometry.dispose();
    if (merged) parent.add(new Mesh(merged, material));
  }
}
