import {
  CatmullRomCurve3, Group, Material, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  TubeGeometry, Vector3,
} from "three";
import { roundedBox, sweep, v } from "./shapes";

// All hardware is laid out in mm. The assembled rig is scaled once for the studio.
export const rear = v(-500, 365);
export const bb = rear.clone().add(v(Math.sqrt(410 ** 2 - 72 ** 2), -72));
export const head = bb.clone().add(v(392, 570));
export const seat = (length: number) => bb.clone().addScaledVector(v(-Math.cos(73.5 * Math.PI / 180), Math.sin(73.5 * Math.PI / 180)), length);
const rake = 45;
const angle = 73 * Math.PI / 180;
export const steer = (length: number) => head.clone().addScaledVector(v(Math.cos(angle), -Math.sin(angle)), length);
export const front = v(head.x + (head.y - rear.y) / Math.tan(angle) + rake / Math.sin(angle), rear.y);

export function finishes() {
  const metal = (color: number, metalness: number, roughness: number) =>
    new MeshStandardMaterial({ color, metalness, roughness });
  return {
    paint: new MeshPhysicalMaterial({
      color: 0xc3d7ab, vertexColors: true, metalness: 0.42, roughness: 0.34, clearcoat: 0.85, clearcoatRoughness: 0.14,
    }),
    carbon: metal(0x23272a, 0.32, 0.42),
    rubber: metal(0x101112, 0, 0.87),
    sidewall: metal(0x936741, 0, 0.8),
    alloy: metal(0x232529, 0.74, 0.34),
    steel: metal(0xbcc1c6, 0.89, 0.36),
    shell: metal(0x233d34, 0.17, 0.54),
    mat: metal(0x18251f, 0, 0.98),
  };
}
export type Finishes = ReturnType<typeof finishes>;

export function block(parent: Group, material: Material, center: Vector3, x: number, y: number, z: number, radius = 3) {
  const part = roundedBox(x, y, z, radius, material);
  part.position.copy(center);
  parent.add(part);
  return part;
}

export function tube(parent: Group, material: Material, radius: number, points: Vector3[], segments = 20) {
  parent.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(points), segments, radius, 8), material));
}

type Section = [Vector3, number, number, number?];
export function loft(parent: Group, material: Material, sections: Section[], lead = v(0, 1), segments = 10) {
  parent.add(sweep(sections.map(([p, c, w, tone = 1]) => ({ p, c, w, tone, nose: 2.45 })),
    segments, material, lead, { round: true }));
}
