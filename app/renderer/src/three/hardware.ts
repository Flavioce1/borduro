import {
  CatmullRomCurve3, Group, Material, Mesh, MeshStandardMaterial,
  TubeGeometry, Vector3,
} from "three";
import { roundedBox, Section, sweep, v } from "./shapes";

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
  // Batching puts the entire frame in one millimetre coordinate system.
  // Project the same fade across joints without UV seams or a texture upload.
  const paint = metal(0xffffff, 0.28, 0.32);
  paint.onBeforeCompile = (shader) => {
    const varying = "varying vec2 frameXY;\n";
    shader.vertexShader = varying + shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\nframeXY = position.xy;");
    shader.fragmentShader = varying + shader.fragmentShader.replace("#include <roughnessmap_fragment>", `
      float d = min(frameXY.x + .85 * frameXY.y - 570., frameXY.y - .28 * frameXY.x - 516.);
      float fade = smoothstep(-65., 65., d);
      // Four tapered points per cell. Filter the tips at stage scale.
      vec2 cell = abs(fract(frameXY / 13.) - .5);
      float point = max(cell.x, cell.y) + 1.65 * min(cell.x, cell.y);
      float aa = clamp(fwidth(point), .08, .35);
      float pearl = mix(fade, smoothstep(point - aa, point + aa, 1.9 * fade - .28), .9);
      float stripe = 1. - smoothstep(1.4, 3.5, abs(d - 57.));
      diffuseColor.rgb = mix(mix(vec3(.021,.024,.029), vec3(.96,.95,.9), pearl), vec3(.93,.49,.075), stripe);
      float roughnessFactor = mix(.56, .26, pearl);
    `);
  };
  return {
    paint,
    carbon: metal(0x24282c, 0.31, 0.54),
    gloss: metal(0x1b1e22, 0.45, 0.21),
    rubber: metal(0x101112, 0, 0.87),
    alloy: metal(0x232529, 0.74, 0.34),
    steel: metal(0x8b9094, 0.83, 0.46),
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

export function loft(parent: Group, material: Material, sections: Section[], lead = v(0, 1), segments = 10, foil = false) {
  parent.add(sweep(sections, segments, material, lead, foil));
}
