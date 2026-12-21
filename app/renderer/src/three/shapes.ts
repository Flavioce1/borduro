/**
 * Geometry helpers for the 3D home trainer: lofted shells for the carbon parts, plates, belts,
 * and the merge that turns hundreds of small parts into a handful of draw calls.
 * Hardware dimensions are in millimetres.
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
interface Station {
  /** Center of the section. */
  p: Vector3;
  /** Chord direction, from the trailing edge to the leading edge. */
  u: Vector3;
  /** Width direction. */
  v: Vector3;
  /** Chord and width, in millimetres. */
  c: number;
  w: number;
  /** Squareness of the nose: 2 is an ellipse, more is boxier. */
  nose: number;
  /** 0 is the deep base coat, 1 its graphite fade. */
  tone: number;
}

const RING = 20;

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

/** Closed superellipse sections with separate caps for crisp edges. */
function skin(stations: Station[]): BufferGeometry {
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
  const rings = stations.map((station) => superellipse(station.nose));
  stations.forEach((station, k) => {
    for (const [a, b] of rings[k]!) point(station, a, b);
    if (!k) return;
    for (let i = 0; i < RING; i++) {
      const a = (k - 1) * RING + i;
      const b = (k - 1) * RING + (i + 1) % RING;
      index.push(a, b, b + RING, a, b + RING, a + RING);
    }
  });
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

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(tones, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A value read along a list of keys, at `t` from 0 to 1. */
function along(values: readonly number[], t: number): number {
  if (values.length === 1) return values[0] as number;
  const f = MathUtils.clamp(t, 0, 1) * (values.length - 1);
  const i = Math.min(Math.floor(f), values.length - 2);
  return MathUtils.lerp(values[i] as number, values[i + 1] as number, f - i);
}

/** A section given by its center; the chord follows the path without twisting. */
export interface Key {
  p: Vector3;
  c: number;
  w: number;
  nose?: number;
  tone?: number;
}

/** A shell swept along a path: bars, stays, crank arms. `lead` points the chord at the first section. */
export function sweep(keys: Key[], segments: number, material: Material, lead: Vector3): Mesh {
  const path = new CatmullRomCurve3(keys.map((key) => key.p));
  const chords = keys.map((key) => key.c);
  const widths = keys.map((key) => key.w);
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
      nose: along(noses, t),
      tone: along(tones, t),
    });
    previous = tangent;
  }
  return new Mesh(skin(stations), material);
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
