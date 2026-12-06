/**
 * The 3D home trainer: an aero road race bike mounted on a direct-drive trainer, built entirely in code.
 * An original design: the proportions of a modern race bike, no brand's shapes, names, logos or lettering.
 *
 * Loaded on demand (see components/TrainerHero.tsx), so three.js stays out of the main bundle
 * and never loads during a race. Units are meters; the bike faces +X and its drive side faces +Z.
 */
import {
  ACESFilmicToneMapping,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  InstancedMesh,
  LatheGeometry,
  Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PMREMGenerator,
  Path,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Scene,
  ShadowMaterial,
  Shape,
  Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";

import { TAU, disc, rod, roundedBox, arcPlate, RING, airfoil, along, blade, Key, sweep, crossing, roundedOutline, grown, beltPath, bake, v } from "./shapes";

export type TrainerStatus = "idle" | "searching" | "connected";

export interface TrainerScene {
  /** Size of the drawing in CSS pixels, and the screen's pixel ratio. */
  resize(width: number, height: number, pixelRatio: number): void;
  /** Live cadence in rpm; undefined lets the cranks idle. */
  setCadence(rpm: number | undefined): void;
  /** State of the power sensor, shown by the light on the trainer. */
  setStatus(status: TrainerStatus): void;
  /** Pointer position over the stage, from -1 to 1 on both axes: the view leans toward it. */
  setPointer(x: number, y: number): void;
  /** Advances the animation by `dt` seconds and draws. */
  frame(dt: number): void;
  /** Draws the current pose without advancing (reduced motion, resize). */
  draw(): void;
  dispose(): void;
}

const deg = MathUtils.degToRad;
const smooth = (x: number) => MathUtils.smoothstep(x, 0, 1);

// ---------- Geometry of the bike, in the plane z = 0 (a 54 cm race frame) ----------
const AXLE_Y = 0.355;
const REAR = v(-0.5, AXLE_Y);
const FRONT = v(0.5, AXLE_Y);
/** Bottom bracket: 72 mm below the axles, 410 mm ahead of the rear one. */
const BB = v(-0.096, 0.283);
/** Seat tube axis (73.5°), upward, and its forward normal. */
const SEAT = v(-0.284, 0.959);
const SEAT_AHEAD = v(0.959, 0.284);
/** Steering axis (73°), downward, and its forward normal. */
const STEER = v(0.292, -0.956);
const STEER_AHEAD = v(0.956, 0.292);
const HEAD_TOP = v(0.309, 0.828);
const HEAD_LENGTH = 0.14;
const seatAxis = (s: number, ahead = 0) => BB.clone().addScaledVector(SEAT, s).addScaledVector(SEAT_AHEAD, ahead);
const steerAxis = (s: number, ahead = 0) => HEAD_TOP.clone().addScaledVector(STEER, s).addScaledVector(STEER_AHEAD, ahead);
const HEAD_BOTTOM = steerAxis(HEAD_LENGTH);
/** The fork runs straight from the crown to the axle. */
const FORK = FRONT.clone().sub(HEAD_BOTTOM).normalize();
const FORK_AHEAD = v(-FORK.y, FORK.x);
const FORK_LENGTH = FRONT.distanceTo(HEAD_BOTTOM);
const forkAxis = (s: number, ahead = 0) => HEAD_BOTTOM.clone().addScaledVector(FORK, s).addScaledVector(FORK_AHEAD, ahead);

/** 700 × 28c: a 55 mm rim under a 28 mm tyre. */
const TYRE_R = 0.325;
const TYRE_HALF = 0.014;
const RIM_INNER_R = 0.2615;
/** The seat tube is cut to this radius around the rear axle, to hug the tyre of a wheel. */
const CUTOUT_R = 0.3465;

// ---------- Drivetrain: 54 teeth in front, the 17-tooth cog of a 12-speed cassette ----------
const PITCH = 0.0127;
const pitchRadius = (teeth: number) => (teeth * PITCH) / TAU;
const RING_TEETH = 54;
const RING_R = pitchRadius(RING_TEETH);
const CASSETTE = [30, 27, 24, 21, 19, 17, 16, 15, 14, 13, 12, 11];
const COG_INDEX = 5;
const COG_R = pitchRadius(CASSETTE[COG_INDEX] as number);
const COG_SPACING = 0.00364;
const CHAINLINE_Z = 0.045;
const UPPER_PULLEY_R = pitchRadius(11);
const LOWER_PULLEY_R = pitchRadius(14);
const UPPER_PULLEY = new Vector2(REAR.x + 0.014, REAR.y - 0.075);
const LOWER_PULLEY = new Vector2(REAR.x + 0.044, REAR.y - 0.157);
const CRANK_LENGTH = 0.1725;
const CRANK_Z = 0.067;

// ---------- Trainer ----------
const FLY_R = 0.185;
const FLY_Z = -0.014;

const IDLE_RPM = 52;
const MAX_RPM = 130;

/** A soft round glow, drawn once: the pool of light under the bike. */
function glowTexture(): CanvasTexture | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.45, "rgba(255,255,255,0.35)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * The photo studio the bike reflects: long soft boxes on a dark set, so that gloss black carbon
 * shows clean streaks of light along its edges instead of a bright room.
 */
function studio(): Scene {
  const set = new Scene();
  const walls = new Mesh(new BoxGeometry(16, 10, 16), new MeshBasicMaterial({ color: 0x0b110d, side: BackSide }));
  walls.position.y = 4;
  set.add(walls);
  const softbox = (width: number, height: number, position: Vector3, intensity: number, tint = 0xffffff) => {
    const material = new MeshBasicMaterial({ color: tint, side: DoubleSide });
    material.color.multiplyScalar(intensity);
    const panel = new Mesh(new PlaneGeometry(width, height), material);
    panel.position.copy(position);
    panel.lookAt(0, 0.5, 0);
    set.add(panel);
  };
  // Overhead: the broad, soft light on every upper face.
  softbox(5.5, 2.4, v(0.2, 4.6, 0.6), 3.6);
  // Two tall strips in front, left and right of the camera: the long streaks along the sides of the tubes.
  softbox(1.0, 4.6, v(-2.7, 0.7, 5.2), 11, 0xfff6e8);
  softbox(0.8, 4.2, v(3.6, 2.0, 3.4), 12, 0xfff4e2);
  // Two strips behind, cool: they catch every edge at a grazing angle and lift it off the dark stage.
  softbox(1.2, 4.2, v(-2.8, 2.3, -3.8), 14, 0xc4efd3);
  softbox(1.0, 3.6, v(4.2, 2.0, -2.4), 9, 0xd9f2df);
  return set;
}

export function createTrainerScene(canvas: HTMLCanvasElement): TrainerScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const set = studio();
  const environment = pmrem.fromScene(set, 0.035).texture;
  set.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    (object.geometry as BufferGeometry).dispose();
    (object.material as Material).dispose();
  });
  scene.environment = environment;

  const camera = new PerspectiveCamera(26, 1.5, 0.1, 30);
  const target = v(0.02, 0.5, 0);
  let distance = 3;

  // ---------- Materials ----------
  // Gloss carbon: a clear coat over a deep base that fades to graphite at the tips of the fork and stays.
  const gloss = new MeshPhysicalMaterial({
    color: 0x2c3034, vertexColors: true, metalness: 0.3, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.4,
  });
  // Matte carbon: cockpit, seatpost and rims.
  const matte = new MeshStandardMaterial({ color: 0x0e0f10, metalness: 0.1, roughness: 0.62, envMapIntensity: 0.8 });
  const rimCarbon = new MeshStandardMaterial({ color: 0x1b1d1f, vertexColors: true, metalness: 0.2, roughness: 0.5, envMapIntensity: 1 });
  const rubber = new MeshStandardMaterial({ color: 0x070808, metalness: 0, roughness: 0.92, envMapIntensity: 0.6 });
  const tape = new MeshStandardMaterial({ color: 0x0d0e0e, metalness: 0, roughness: 0.96, envMapIntensity: 0.6 });
  const anodized = new MeshStandardMaterial({ color: 0x0c0d0e, metalness: 0.75, roughness: 0.36 });
  const silver = new MeshStandardMaterial({ color: 0xd6d9dc, metalness: 1, roughness: 0.27 });
  const brushed = new MeshStandardMaterial({ color: 0xaeb3b7, metalness: 1, roughness: 0.42 });
  const cogSteel = new MeshStandardMaterial({ color: 0x959a9f, metalness: 1, roughness: 0.46, envMapIntensity: 0.55 });
  const chainSteel = new MeshStandardMaterial({ color: 0xa4a9ad, metalness: 1, roughness: 0.44, envMapIntensity: 0.62 });
  // What shows through the saddle's cut-out: nothing.
  const hollow = new MeshBasicMaterial({ color: 0x020303 });
  // The trainer wears the app's colors: forest shell, dark flywheel, a thread of gold.
  const shell = new MeshStandardMaterial({ color: 0x16271e, metalness: 0.3, roughness: 0.62, envMapIntensity: 0.3 });
  const flyMetal = new MeshStandardMaterial({ color: 0x2b3a32, metalness: 1, roughness: 0.3 });
  const gold = new MeshStandardMaterial({ color: 0xdcaa55, metalness: 1, roughness: 0.3 });
  const accent = new MeshStandardMaterial({ color: 0x2c6f4c, metalness: 0.2, roughness: 0.5 });
  const light = new MeshBasicMaterial({ color: 0xeef1d6, transparent: true, opacity: 0.55, toneMapped: false });

  const root = new Group();
  scene.add(root);
  const add = <T extends Object3D>(object: T, parent: Object3D = root): T => {
    parent.add(object);
    return object;
  };

  // ---------- Front triangle ----------
  // Head tube: an hourglass, its nose to the wind.
  add(blade(
    [-0.004, 0.035, 0.07, 0.105, HEAD_LENGTH + 0.006].map((s, i) => {
      const chord = [0.056, 0.054, 0.054, 0.058, 0.064][i] as number;
      return { a: steerAxis(s, 0.004 + chord / 2), b: steerAxis(s, 0.004 - chord / 2), w: [0.05, 0.045, 0.044, 0.048, 0.054][i] as number, tail: 0.8, nose: 2.4 };
    }),
    16, gloss,
  ));

  // Top tube: a wedge with a flat upper face, sloping gently to the seat cluster.
  const topEdge = (x: number) => v(x, 0.78 + (x + 0.245) * 0.0844);
  const topUnder = (x: number) => v(x, 0.7475 + (x + 0.25) * 0.0518);
  add(blade(
    [0.312, 0.25, 0.12, -0.06, -0.19, -0.262].map((x, i) => ({
      a: topUnder(x), b: topEdge(x), w: [0.05, 0.047, 0.04, 0.034, 0.031, 0.03][i] as number, tail: 0.78, nose: 2.6,
    })),
    24, gloss, { peak: -0.05 },
  ));

  // Down tube: a deep truncated airfoil, its flat tail turned to the rider.
  const downLead0 = HEAD_BOTTOM.clone().addScaledVector(STEER_AHEAD, -0.026).addScaledVector(STEER, 0.004);
  const downTail0 = steerAxis(0.07, -0.024);
  const downLead1 = v(BB.x + 0.03, BB.y - 0.043);
  const downAxis = downLead1.clone().sub(downLead0).normalize();
  const downTail1 = downLead1.clone().addScaledVector(v(downAxis.y, -downAxis.x), 0.07);
  add(blade(
    // It starts inside the head tube, so that its end never shows.
    [-0.035, 0.2, 0.55, 0.85, 1].map((t, i) => ({
      a: downLead0.clone().lerp(downLead1, t),
      b: downTail0.clone().lerp(downTail1, t),
      w: [0.04, 0.047, 0.05, 0.055, 0.06][i] as number,
      tail: 0.6,
      nose: 2.2,
    })),
    24, gloss, { peak: 0.14 },
  ));

  // Seat tube: a blade whose back is cut to the arc of the rear tyre.
  const seatFront = (s: number) => MathUtils.lerp(0.02, 0.018, MathUtils.smoothstep(s, 0.3, 0.5));
  const seatBack = (s: number) => {
    const nominal = MathUtils.lerp(-0.044, -0.027, MathUtils.smoothstep(s, 0.29, 0.46));
    const fromAxle = seatAxis(s).sub(REAR);
    const lengthwise = fromAxle.dot(SEAT);
    return Math.max(nominal, Math.sqrt(Math.max(0, CUTOUT_R * CUTOUT_R - lengthwise * lengthwise)) - fromAxle.dot(SEAT_AHEAD));
  };
  const SEAT_TUBE_TOP = 0.518;
  add(blade(
    [0, 0.05, 0.09, 0.13, 0.17, 0.21, 0.25, 0.29, 0.34, 0.4, 0.46, SEAT_TUBE_TOP].map((s, i) => ({
      a: seatAxis(s, seatFront(s)),
      b: seatAxis(s, seatBack(s)),
      w: [0.06, 0.05, 0.042, 0.036, 0.032, 0.031, 0.03, 0.03, 0.029, 0.029, 0.029, 0.029][i] as number,
      tail: 0.66,
      nose: 2.2,
    })),
    44, gloss,
  ));

  // Bottom bracket shell.
  add(disc(BB, 0.041, 0.084, gloss, 48));
  add(disc(BB, 0.0235, 0.09, anodized, 32));

  // The sculpted webs: where two tubes meet, the opening of the triangle is rounded instead of pinched.
  const seatFace = [seatAxis(0.1, 0.02), seatAxis(0.3, 0.02)] as const;
  const opening = [
    crossing(topUnder(0.3), topUnder(-0.25), downTail0, downTail1),
    crossing(downTail0, downTail1, seatFace[0], seatFace[1]),
    crossing(seatFace[0], seatFace[1], topUnder(0.3), topUnder(-0.25)),
  ];
  const webShape = new Shape();
  const webCorners = [v(0.306, 0.801), seatAxis(0.5), BB.clone(), downLead0.clone().lerp(downTail0, 0.5)];
  webCorners.forEach((corner, i) => (i === 0 ? webShape.moveTo(corner.x, corner.y) : webShape.lineTo(corner.x, corner.y)));
  webShape.closePath();
  webShape.holes.push(roundedOutline(new Path(), grown(opening, 0.002), [0.042, 0.028, 0.018]));
  const webGeometry = new ExtrudeGeometry(webShape, {
    depth: 0.018, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelOffset: -0.004, bevelSegments: 2, curveSegments: 20,
  });
  webGeometry.translate(0, 0, -0.009);
  add(new Mesh(webGeometry, gloss));

  // ---------- Rear triangle ----------
  const stayStart = v(BB.x - 0.012, BB.y - 0.004);
  const stayAxis = REAR.clone().sub(stayStart);
  const stayUp = v(stayAxis.y, -stayAxis.x).normalize();
  const seatStayTop = seatAxis(0.375, -0.012);
  const seatStayFoot = v(REAR.x + 0.004, REAR.y + 0.012);
  const seatStayAxis = seatStayTop.clone().sub(seatStayFoot);
  for (const side of [1, -1]) {
    // Chainstay: slim behind the chainrings, then out to the dropout.
    add(blade(
      [0, 0.14, 0.3, 0.5, 0.75, 0.95, 1.03].map((t, i) => {
        const height = [0.04, 0.036, 0.03, 0.026, 0.022, 0.02, 0.018][i] as number;
        const center = stayStart.clone().addScaledVector(stayAxis, t).setZ(side * (0.028 + 0.038 * smooth((t - 0.25) / 0.75)));
        return {
          a: center.clone().addScaledVector(stayUp, height / 2),
          b: center.clone().addScaledVector(stayUp, -height / 2),
          w: [0.02, 0.016, 0.013, 0.013, 0.013, 0.012, 0.012][i] as number,
          tail: 0.8,
          nose: 3,
          tone: [0, 0, 0.1, 0.3, 0.6, 0.9, 1][i] as number,
        };
      }),
      22, gloss,
    ));
    // Seatstay: dropped, joining the seat tube well below the top tube.
    add(sweep(
      [0, 0.25, 0.5, 0.8, 1].map((t, i) => ({
        p: seatStayFoot.clone().addScaledVector(seatStayAxis, t).setZ(side * (0.066 - 0.05 * t)),
        c: [0.02, 0.018, 0.017, 0.02, 0.03][i] as number,
        w: [0.012, 0.011, 0.011, 0.013, 0.018][i] as number,
        tail: [0.6, 0.6, 0.6, 0.8, 1][i] as number,
        nose: 2.2,
        tone: [1, 0.8, 0.4, 0.1, 0][i] as number,
      })),
      18, gloss, v(seatStayAxis.y, -seatStayAxis.x).normalize(),
    ));
    // Dropout and thru-axle.
    add(disc(v(REAR.x, REAR.y, side * 0.069), 0.0165, 0.011, anodized, 28));
    add(disc(v(REAR.x, REAR.y, side * 0.077), 0.0085, 0.006, anodized, 20));
  }

  // ---------- Fork ----------
  // The crown: a short block under the head tube, and two legs that leave it as wide shoulders.
  add(blade(
    [-0.014, 0.02].map((s) => ({ a: forkAxis(s, 0.034), b: forkAxis(s, -0.025), w: 0.054, tail: 0.7, nose: 3 })),
    2, gloss,
  ));
  for (const side of [1, -1]) {
    add(blade(
      [-0.012, 0, 0.012, 0.03, 0.055, 0.09, 0.2, 0.32, 0.36, 0.385].map((s, i) => {
        const chord = [0.06, 0.06, 0.058, 0.054, 0.05, 0.046, 0.039, 0.031, 0.027, 0.02][i] as number;
        const ahead = 0.004 * (1 - s / FORK_LENGTH);
        const z = side * ([0.014, 0.02, 0.03, 0.046, 0.054, 0.057, 0.057, 0.057, 0.057, 0.057][i] as number);
        return {
          a: forkAxis(s, ahead + chord / 2).setZ(z),
          b: forkAxis(s, ahead - chord / 2).setZ(z),
          w: [0.036, 0.042, 0.042, 0.03, 0.021, 0.017, 0.015, 0.0135, 0.013, 0.012][i] as number,
          tail: 0.5,
          nose: 2.2,
          tone: [0, 0, 0, 0, 0, 0, 0.25, 0.7, 0.9, 1][i] as number,
        };
      }),
      40, gloss, { peak: 0.14 },
    ));
    add(disc(v(FRONT.x, FRONT.y, side * 0.066), 0.0085, 0.006, anodized, 20));
  }
  add(disc(FRONT, 0.006, 0.13, anodized, 16));

  // ---------- Cockpit: headset cover, one-piece bar and stem, hoods ----------
  for (const [from, to, chord, width] of [[-0.004, -0.017, 0.054, 0.047], [-0.017, -0.031, 0.047, 0.041]] as const) {
    add(blade(
      [from, to].map((s) => ({ a: steerAxis(s, 0.004 + chord / 2), b: steerAxis(s, 0.004 - chord / 2), w: width, tail: 0.86, nose: 2.6 })),
      1, matte,
    ));
  }
  const BAR = v(0.415, 0.89);
  const stemTop = (x: number) => v(x, 0.897 + (x - 0.297) * 0.03);
  add(blade(
    [0.27, 0.297, 0.33, 0.375, 0.405, 0.428].map((x, i) => {
      const height = [0.04, 0.043, 0.037, 0.03, 0.023, 0.018][i] as number;
      return {
        a: stemTop(x).add(v(0, -height)),
        b: stemTop(x),
        w: [0.036, 0.044, 0.042, 0.046, 0.062, 0.09][i] as number,
        tail: 0.88,
        nose: [3, 4, 4, 4, 3.4, 3][i] as number,
      };
    }),
    20, matte, { peak: -0.2 },
  ));
  const coverPlate = add(roundedBox(0.046, 0.0024, 0.03, 0.001, anodized));
  coverPlate.position.copy(stemTop(0.3)).add(v(0, 0.0006));
  coverPlate.rotation.z = 0.03;
  // The tops: a flat wing, bare carbon.
  const wing = (side: number): Key[] => [
    { p: v(BAR.x + 0.011, BAR.y, side * 0.172), c: 0.029, w: 0.027, nose: 2.1 },
    { p: v(BAR.x + 0.002, BAR.y, side * 0.135), c: 0.034, w: 0.016, nose: 2.5 },
    { p: v(BAR.x, BAR.y, side * 0.07), c: 0.04, w: 0.015, nose: 2.7 },
  ];
  add(sweep([...wing(-1), { p: BAR.clone(), c: 0.042, w: 0.017, nose: 2.7 }, ...wing(1).reverse()], 40, matte, v(1, 0, 0), { round: true }));
  const DROP_SEGMENTS = 64;
  for (const side of [1, -1]) {
    // The drops, flared, under ribbed tape.
    const drop: Key[] = ([
      [0.424, 0.89, 0.166], [0.447, 0.889, 0.186], [0.476, 0.886, 0.188], [0.499, 0.874, 0.189], [0.51, 0.844, 0.192],
      [0.505, 0.807, 0.197], [0.485, 0.778, 0.202], [0.454, 0.766, 0.206], [0.417, 0.764, 0.209],
    ] as const).map(([x, y, z], i) => ({ p: v(x, y, side * z), c: i === 0 ? 0.025 : 0.0285, w: i === 0 ? 0.025 : 0.0285 }));
    const taped = add(sweep(drop, DROP_SEGMENTS, tape, v(0, 1, 0), { round: true }));
    // Each second ring of the tape stands a little proud: the overlap of its turns.
    const tapePositions = taped.geometry.getAttribute("position");
    const tapeNormals = taped.geometry.getAttribute("normal");
    for (let i = RING; i < (DROP_SEGMENTS + 1) * RING; i++) {
      if (Math.floor(i / RING) % 2 === 0) continue;
      tapePositions.setXYZ(
        i,
        tapePositions.getX(i) + tapeNormals.getX(i) * 0.0007,
        tapePositions.getY(i) + tapeNormals.getY(i) * 0.0007,
        tapePositions.getZ(i) + tapeNormals.getZ(i) * 0.0007,
      );
    }
    taped.geometry.computeVertexNormals();
    add(disc(v(0.4155, 0.764, side * 0.209), 0.0135, 0.004, accent, 20)).rotation.y = Math.PI / 2;

    // Hood and lever, turned slightly inward.
    const hood = add(new Group());
    hood.position.set(0.495, 0.878, side * 0.189);
    hood.rotation.y = side * 0.11;
    add(sweep(
      [
        { p: v(-0.022, -0.004), c: 0.03, w: 0.028, nose: 3 },
        { p: v(0.01, 0.006), c: 0.04, w: 0.03, nose: 3 },
        { p: v(0.045, 0.014), c: 0.042, w: 0.029, nose: 3 },
        { p: v(0.072, 0.027), c: 0.04, w: 0.027, nose: 2.8 },
        { p: v(0.086, 0.045), c: 0.025, w: 0.022, nose: 2.4 },
        { p: v(0.088, 0.054), c: 0.01, w: 0.012, nose: 2.2 },
      ],
      20, rubber, v(-0.3, 0.95, 0), { round: true },
    ), hood);
    add(sweep(
      [
        { p: v(0.083, 0.018), c: 0.02, w: 0.015, nose: 3 },
        { p: v(0.095, -0.02), c: 0.017, w: 0.012, nose: 3 },
        { p: v(0.095, -0.06), c: 0.014, w: 0.011, nose: 3 },
        { p: v(0.083, -0.098), c: 0.012, w: 0.01, nose: 3 },
        { p: v(0.07, -0.113), c: 0.01, w: 0.009, nose: 2.6 },
      ],
      16, anodized, v(1, 0, 0), { round: true },
    ), hood);
  }

  // ---------- Seatpost and saddle ----------
  // The collar the post slides through, then the post: flat-sided, matte.
  add(blade(
    [0.504, 0.522, 0.529].map((s, i) => ({
      a: seatAxis(s, [0.0215, 0.0215, 0.019][i] as number),
      b: seatAxis(s, [-0.0295, -0.0295, -0.027][i] as number),
      w: [0.033, 0.033, 0.028][i] as number,
      tail: 0.72,
      nose: 2.2,
    })),
    4, matte,
  ));
  const POST_TOP = 0.722;
  add(blade(
    [0.46, POST_TOP].map((s) => ({ a: seatAxis(s, 0.0155), b: seatAxis(s, -0.0245), w: 0.0235, tail: 0.8, nose: 2 })),
    2, matte,
  ));
  const clamp = seatAxis(POST_TOP + 0.006);
  add(roundedBox(0.06, 0.02, 0.036, 0.007, matte)).position.copy(clamp).add(v(-0.004, 0));
  add(disc(clamp.clone().add(v(-0.004, 0)), 0.0042, 0.04, anodized, 14));
  const saddle = add(new Group());
  saddle.position.copy(clamp);
  saddle.rotation.z = -0.035;
  // Short nose, wide wings and a long central cut-out.
  const SADDLE_X = [0.127, 0.119, 0.08, 0.04, 0, -0.04, -0.08, -0.108, -0.127, -0.134];
  const saddleHalf = [0.01, 0.02, 0.024, 0.029, 0.043, 0.06, 0.07, 0.071, 0.062, 0.04];
  const saddleThick = [0.012, 0.018, 0.021, 0.022, 0.023, 0.023, 0.023, 0.022, 0.019, 0.012];
  // The profile of a race saddle: a tail that kicks up, a nose that dips.
  const saddleLift = (x: number) => 0.01 * smooth((-0.04 - x) / 0.09) - 0.006 * smooth((x - 0.05) / 0.074);
  add(sweep(
    SADDLE_X.map((x, i) => ({ p: v(x, 0.034 + saddleLift(x), 0), c: (saddleHalf[i] as number) * 2, w: saddleThick[i] as number, nose: 3.4 })),
    36, rubber, v(0, 0, 1), { round: true },
  ), saddle);
  const CUT_X = [0.076, 0.068, 0.04, 0, -0.035, -0.058, -0.068];
  const cutHalf = [0.002, 0.005, 0.008, 0.011, 0.012, 0.008, 0.002];
  add(sweep(
    CUT_X.map((x, i) => ({ p: v(x, 0.0442 + saddleLift(x), 0), c: (cutHalf[i] as number) * 2, w: 0.004, nose: 2.4 })),
    20, hollow, v(0, 0, 1), { round: true },
  ), saddle);
  for (const side of [1, -1]) {
    const rail = new CatmullRomCurve3([
      v(0.075, 0.027, side * 0.012), v(0.04, 0.013, side * 0.021), v(-0.045, 0.012, side * 0.022), v(-0.085, 0.02, side * 0.03), v(-0.1, 0.03, side * 0.036),
    ]);
    add(new Mesh(new TubeGeometry(rail, 20, 0.0034, 8, false), anodized), saddle);
  }

  // ---------- Front wheel, on its riser block ----------
  const wheel = add(new Group());
  wheel.position.copy(FRONT);
  add(new Mesh(new TorusGeometry(TYRE_R, TYRE_HALF, 16, 128), rubber), wheel);
  const rimHalf = [
    [RIM_INNER_R, 0], [0.2625, 0.0045], [0.266, 0.0085], [0.274, 0.0115], [0.288, 0.0138], [0.302, 0.0148], [0.3125, 0.0146], [0.3165, 0.0138], [0.3175, 0.012],
  ] as const;
  const rimGeometry = new LatheGeometry(
    [...rimHalf.map(([r, z]) => new Vector2(r, z)), ...[...rimHalf].reverse().map(([r, z]) => new Vector2(r, -z))],
    128,
  );
  rimGeometry.rotateX(Math.PI / 2);
  // A tonal sweep of the layup across the rim: nothing to read, only a change of sheen.
  const rimPositions = rimGeometry.getAttribute("position");
  const rimTones = new Float32Array(rimPositions.count * 3);
  for (let i = 0; i < rimPositions.count; i++) {
    const x = rimPositions.getX(i);
    const y = rimPositions.getY(i);
    const wave = 0.5 + 0.5 * Math.sin(9 * Math.atan2(y, x) + (Math.hypot(x, y) - RIM_INNER_R) * 110);
    rimTones.fill(MathUtils.lerp(0.8, 1, smooth(wave)), i * 3, i * 3 + 3);
  }
  rimGeometry.setAttribute("color", new BufferAttribute(rimTones, 3));
  add(new Mesh(rimGeometry, rimCarbon), wheel);
  const valve = v(Math.cos(deg(208)), Math.sin(deg(208)));
  add(rod(valve.clone().multiplyScalar(RIM_INNER_R + 0.002), valve.clone().multiplyScalar(RIM_INNER_R - 0.042), 0.003, anodized, 8), wheel);
  // Hub, 24 bladed spokes laced two-cross, and the brake rotor on the left.
  add(disc(v(0, 0), 0.0115, 0.076, anodized, 24), wheel);
  for (const side of [1, -1]) {
    add(disc(v(0, 0, side * 0.033), 0.0245, 0.005, anodized, 32), wheel);
    add(disc(v(0, 0, side * 0.044), 0.0095, 0.012, anodized, 20), wheel);
  }
  const SPOKES = 24;
  const FLANGE_R = 0.0235;
  const SPOKE_BED_R = RIM_INNER_R + 0.002;
  const spokeLength = v(FLANGE_R * Math.cos(Math.PI / 3), FLANGE_R * Math.sin(Math.PI / 3), 0.033).distanceTo(v(SPOKE_BED_R, 0, 0.002));
  const spokes = add(new InstancedMesh(new BoxGeometry(0.0023, spokeLength, 0.001), anodized, SPOKES), wheel);
  const hubEnd = new Vector3();
  const rimEnd = new Vector3();
  const spokeAxis = new Vector3();
  const spokeSide = new Vector3();
  const spokeFace = new Vector3();
  const spokeMatrix = new Matrix4();
  for (let i = 0; i < SPOKES; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const angle = (i / SPOKES) * TAU;
    // On each flange, every other spoke leads and the next one trails: 60° between its two ends.
    const hubAngle = angle + ((Math.floor(i / 2) % 2 === 0 ? 1 : -1) * Math.PI) / 3;
    hubEnd.set(FLANGE_R * Math.cos(hubAngle), FLANGE_R * Math.sin(hubAngle), side * 0.033);
    rimEnd.set(SPOKE_BED_R * Math.cos(angle), SPOKE_BED_R * Math.sin(angle), side * 0.002);
    spokeAxis.subVectors(rimEnd, hubEnd).normalize();
    spokeSide.set(0, 0, 1).cross(spokeAxis).normalize();
    spokeFace.crossVectors(spokeSide, spokeAxis);
    spokeMatrix.makeBasis(spokeSide, spokeAxis, spokeFace).setPosition(hubEnd.add(rimEnd).multiplyScalar(0.5));
    spokes.setMatrixAt(i, spokeMatrix);
  }
  spokes.instanceMatrix.needsUpdate = true;
  const ROTOR_Z = -0.041;
  add(new Mesh(arcPlate(0.0665, 0.08, 0, TAU, 0.0018), silver), wheel).position.z = ROTOR_Z;
  for (let i = 0; i < 6; i++) {
    const arm = add(new Mesh(new BoxGeometry(0.052, 0.0075, 0.002), anodized), wheel);
    const angle = (i / 6) * TAU;
    arm.position.set(Math.cos(angle) * 0.045, Math.sin(angle) * 0.045, ROTOR_Z);
    arm.rotation.z = angle + 0.32;
  }
  add(disc(v(0, 0, ROTOR_Z), 0.021, 0.004, anodized, 28), wheel);
  // Flat-mount caliper behind the left fork leg.
  const caliper = add(roundedBox(0.054, 0.03, 0.03, 0.007, silver));
  caliper.position.copy(forkAxis(0.305, -0.034)).setZ(ROTOR_Z - 0.002);
  caliper.rotation.z = Math.atan2(FORK.y, FORK.x);
  add(roundedBox(0.3, 0.05, 0.13, 0.016, shell)).position.set(FRONT.x, 0.0235, 0);

  // ---------- Cranks, chainrings and pedals ----------
  const cranks = add(new Group());
  cranks.position.copy(BB);
  const toothed = (teeth: number, root: number, tip: number): Shape => {
    const outline = new Shape();
    for (let i = 0; i < teeth; i++) {
      for (const [radius, part] of [[root, 0.06], [tip, 0.36], [tip, 0.6], [root, 0.9]] as const) {
        const angle = ((i + part) / teeth) * TAU;
        if (i === 0 && part === 0.06) outline.moveTo(radius * Math.cos(angle), radius * Math.sin(angle));
        else outline.lineTo(radius * Math.cos(angle), radius * Math.sin(angle));
      }
    }
    outline.closePath();
    return outline;
  };
  const ringShape = toothed(RING_TEETH, RING_R - 0.0026, RING_R + 0.0022);
  const ringHole = new Path();
  ringHole.absarc(0, 0, 0.087, 0, TAU, true);
  ringShape.holes.push(ringHole);
  const ringGeometry = new ExtrudeGeometry(ringShape, { depth: 0.0026, bevelEnabled: false, curveSegments: 72 });
  ringGeometry.translate(0, 0, CHAINLINE_Z - 0.0013);
  add(new Mesh(ringGeometry, chainSteel), cranks);
  // The aero face of the big ring: one solid disc, no spider to see. The small ring sits behind it.
  add(disc(v(0, 0, CHAINLINE_Z + 0.0012), 0.0885, 0.0036, anodized, 64), cranks);
  add(new Mesh(arcPlate(0.071, 0.0745, 0, TAU, 0.0012), brushed), cranks).position.z = CHAINLINE_Z + 0.0033;
  add(new Mesh(arcPlate(0.06, 0.084, 0, TAU, 0.002), brushed), cranks).position.z = CHAINLINE_Z - 0.0075;
  add(disc(v(0, 0), 0.0125, 0.152, anodized, 20), cranks);
  const pedals: Group[] = [];
  for (const side of [1, -1]) {
    const z = side * CRANK_Z;
    add(sweep(
      [
        { p: v(side * -0.024, 0, z), c: 0.02, w: 0.012, nose: 3 },
        { p: v(side * -0.012, 0, z), c: 0.04, w: 0.016, nose: 3 },
        { p: v(0, 0, z), c: 0.044, w: 0.017, nose: 3.2 },
        { p: v(side * 0.03, 0, z), c: 0.036, w: 0.016, nose: 3.2 },
        { p: v(side * 0.1, 0, z), c: 0.028, w: 0.014, nose: 3.2 },
        { p: v(side * 0.16, 0, z), c: 0.026, w: 0.013, nose: 3.2 },
        { p: v(side * CRANK_LENGTH, 0, z), c: 0.026, w: 0.013, nose: 3 },
        { p: v(side * (CRANK_LENGTH + 0.014), 0, z), c: 0.015, w: 0.012, nose: 2.6 },
      ],
      20, anodized, v(0, 1, 0), { round: true },
    ), cranks);
    // The small round cap over the axle.
    add(disc(v(0, 0, z + side * 0.0095), 0.0185, 0.004, matte, 28), cranks);
    add(new Mesh(arcPlate(0.0185, 0.0205, 0, TAU, 0.003), brushed), cranks).position.z = z + side * 0.009;
    const pedal = add(new Group(), cranks);
    pedal.position.set(side * CRANK_LENGTH, 0, side * (CRANK_Z + 0.05));
    add(roundedBox(0.088, 0.015, 0.06, 0.006, matte), pedal);
    add(disc(v(0, 0, -side * 0.03), 0.006, 0.034, anodized, 12), pedal);
    pedals.push(pedal);
  }

  // ---------- Cassette, derailleurs and chain ----------
  const cassetteZ = (i: number) => CHAINLINE_Z + (i - COG_INDEX) * COG_SPACING;
  CASSETTE.forEach((teeth, i) => {
    const radius = pitchRadius(teeth);
    const cog = toothed(teeth, radius - 0.0028, radius + 0.002);
    const bore = new Path();
    bore.absarc(0, 0, 0.0185, 0, TAU, true);
    cog.holes.push(bore);
    const geometry = new ExtrudeGeometry(cog, { depth: 0.0019, bevelEnabled: false, curveSegments: 24 });
    geometry.translate(REAR.x, REAR.y, cassetteZ(i) - 0.00095);
    add(new Mesh(geometry, i % 2 === 0 ? cogSteel : chainSteel));
  });
  add(disc(v(REAR.x, REAR.y, cassetteZ(5.5)), 0.019, 0.046, brushed, 24));
  add(disc(v(REAR.x, REAR.y, cassetteZ(11) + 0.0035), 0.0155, 0.004, anodized, 24));

  // Rear derailleur: its body outboard of the cogs, a long cage and two pulleys, the lower one oversized.
  const upper = v(UPPER_PULLEY.x, UPPER_PULLEY.y);
  const lower = v(LOWER_PULLEY.x, LOWER_PULLEY.y);
  add(roundedBox(0.018, 0.044, 0.006, 0.003, anodized)).position.set(REAR.x + 0.003, REAR.y - 0.022, 0.072);
  add(roundedBox(0.034, 0.036, 0.026, 0.008, anodized)).position.set(REAR.x + 0.006, REAR.y - 0.044, 0.083);
  const motor = add(roundedBox(0.056, 0.03, 0.026, 0.008, matte));
  motor.position.set(REAR.x + 0.022, REAR.y - 0.058, 0.074);
  motor.rotation.z = -0.95;
  add(disc(v(upper.x, upper.y, 0.06), 0.015, 0.022, anodized, 24));
  const cageAxis = lower.clone().sub(upper);
  const cageLength = cageAxis.length();
  const cageShape = (open: boolean) => {
    const small = 0.016;
    const large = LOWER_PULLEY_R + 0.006;
    const tilt = Math.asin((large - small) / cageLength);
    const shape = new Shape();
    shape.absarc(0, 0, small, Math.PI / 2 + tilt, (Math.PI * 3) / 2 - tilt, false);
    shape.absarc(cageLength, 0, large, (Math.PI * 3) / 2 - tilt, Math.PI / 2 + tilt + TAU, false);
    shape.closePath();
    if (open) {
      const window = new Path();
      window.absarc(cageLength, 0, 0.011, 0, TAU, true);
      shape.holes.push(window);
    }
    return shape;
  };
  for (const [z, open] of [[CHAINLINE_Z + 0.0052, true], [CHAINLINE_Z - 0.0052, false]] as const) {
    const plateGeometry = new ExtrudeGeometry(cageShape(open), { depth: 0.0016, bevelEnabled: false, curveSegments: 28 });
    plateGeometry.translate(0, 0, -0.0008);
    const plate = add(new Mesh(plateGeometry, open ? matte : anodized));
    plate.position.set(upper.x, upper.y, z);
    plate.rotation.z = Math.atan2(cageAxis.y, cageAxis.x);
  }
  add(disc(v(upper.x, upper.y, CHAINLINE_Z), UPPER_PULLEY_R - 0.0025, 0.0034, anodized, 28));
  add(disc(v(lower.x, lower.y, CHAINLINE_Z), LOWER_PULLEY_R - 0.0025, 0.0034, anodized, 32));
  add(disc(v(lower.x, lower.y, CHAINLINE_Z + 0.006), 0.0055, 0.004, brushed, 16));

  // Front derailleur: a motor on the seat tube and a cage over the big ring.
  const shifter = add(roundedBox(0.03, 0.05, 0.026, 0.007, matte));
  shifter.position.copy(seatAxis(0.19, 0.016)).setZ(0.03);
  shifter.rotation.z = Math.atan2(SEAT.y, SEAT.x) - Math.PI / 2;
  for (const z of [CHAINLINE_Z + 0.0068, CHAINLINE_Z - 0.0068]) {
    add(new Mesh(arcPlate(RING_R - 0.003, RING_R + 0.012, deg(84), deg(122), 0.0014), anodized)).position.set(BB.x, BB.y, z);
  }
  add(new Mesh(arcPlate(RING_R + 0.0095, RING_R + 0.012, deg(90), deg(118), 0.0136), anodized)).position.set(BB.x, BB.y, CHAINLINE_Z);
  add(rod(
    seatAxis(0.165, 0.02).setZ(0.03),
    v(BB.x + (RING_R + 0.011) * Math.cos(deg(110)), BB.y + (RING_R + 0.011) * Math.sin(deg(110)), CHAINLINE_Z - 0.004),
    0.006, anodized, 10,
  ));

  const chainPoints = beltPath([
    { c: new Vector2(BB.x, BB.y), r: RING_R, s: 1 },
    { c: LOWER_PULLEY, r: LOWER_PULLEY_R, s: 1 },
    { c: UPPER_PULLEY, r: UPPER_PULLEY_R, s: -1 },
    { c: new Vector2(REAR.x, REAR.y), r: COG_R, s: 1 },
  ], 0.004);
  // Cumulative length along the closed path.
  const chainLengths = [0];
  for (let i = 1; i <= chainPoints.length; i++) {
    const a = chainPoints[i - 1] as Vector2;
    const b = chainPoints[i % chainPoints.length] as Vector2;
    chainLengths.push((chainLengths[i - 1] as number) + a.distanceTo(b));
  }
  const chainLength = chainLengths[chainLengths.length - 1] as number;
  // An even number of links: outer plates and inner plates alternate all the way round.
  const linkCount = Math.round(chainLength / (2 * PITCH)) * 2;
  const pitch = chainLength / linkCount;
  const chain = add(new InstancedMesh(new BoxGeometry(pitch * 0.97, 0.0086, 0.0056), chainSteel, linkCount));
  chain.frustumCulled = false;
  const linkMatrix = new Matrix4();
  const linkPosition = new Vector3();
  const linkTurn = new Quaternion();
  const linkScale = new Vector3(1, 1, 1);
  const zAxis = new Vector3(0, 0, 1);
  let chainPhase = 0;
  const layChain = () => {
    let segment = 0;
    const offset = MathUtils.euclideanModulo(chainPhase, pitch);
    const passed = Math.floor(chainPhase / pitch);
    for (let i = 0; i < linkCount; i++) {
      const s = offset + i * pitch;
      while (segment < chainPoints.length - 1 && (chainLengths[segment + 1] as number) < s) segment++;
      const a = chainPoints[segment] as Vector2;
      const b = chainPoints[(segment + 1) % chainPoints.length] as Vector2;
      const start = chainLengths[segment] as number;
      const span = (chainLengths[segment + 1] as number) - start || 1;
      const t = MathUtils.clamp((s - start) / span, 0, 1);
      linkPosition.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, CHAINLINE_Z);
      linkTurn.setFromAxisAngle(zAxis, Math.atan2(b.y - a.y, b.x - a.x));
      // The slot `i` holds one link, then the next: a link keeps its kind as it travels.
      if (MathUtils.euclideanModulo(i - passed, 2) === 0) linkScale.set(1, 1, 1);
      else linkScale.set(1, 0.74, 0.6);
      chain.setMatrixAt(i, linkMatrix.compose(linkPosition, linkTurn, linkScale));
    }
    chain.instanceMatrix.needsUpdate = true;
  };

  // ---------- The trainer: a windowed flywheel where the wheel was, under the arc of its guard ----------
  const flywheel = add(new Group());
  flywheel.position.set(REAR.x, REAR.y, FLY_Z);
  const flyShape = new Shape();
  flyShape.absarc(0, 0, FLY_R, 0, TAU, false);
  // Three leaning windows: the emblem's blades, cut through the disc.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    const polar = (radius: number, angle: number) => new Vector2(Math.cos(a + angle) * radius, Math.sin(a + angle) * radius);
    flyShape.holes.push(roundedOutline(new Path(), [polar(0.078, 0.62), polar(0.15, 0.98), polar(0.15, 0.22), polar(0.078, 0)], [0.008, 0.008, 0.008, 0.008]));
  }
  const flyGeometry = new ExtrudeGeometry(flyShape, {
    depth: 0.02, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelOffset: -0.004, bevelSegments: 2, curveSegments: 72,
  });
  flyGeometry.translate(0, 0, -0.01);
  add(new Mesh(flyGeometry, flyMetal), flywheel);
  for (const z of [0.0142, -0.0142]) add(new Mesh(arcPlate(FLY_R - 0.014, FLY_R - 0.009, 0, TAU, 0.0012), gold), flywheel).position.z = z;
  add(disc(v(0, 0), 0.05, 0.034, shell, 36), flywheel);

  // Axle housing between the dropouts.
  add(disc(v(REAR.x, REAR.y, -0.021), 0.034, 0.088, shell, 36));
  // Guard and foot, in one piece: an arc around the back of the flywheel, standing on the beam.
  const GUARD_INNER = FLY_R + 0.011;
  const GUARD_OUTER = FLY_R + 0.05;
  const guardShape = new Shape();
  guardShape.moveTo(GUARD_INNER * Math.cos(deg(262)), GUARD_INNER * Math.sin(deg(262)));
  guardShape.lineTo(0.03, -0.24);
  guardShape.lineTo(0.06, 0.03 - AXLE_Y);
  guardShape.lineTo(-0.22, 0.03 - AXLE_Y);
  guardShape.absarc(0, 0, GUARD_OUTER, deg(215), deg(128), true);
  guardShape.absarc(0, 0, GUARD_INNER, deg(128), deg(262), false);
  guardShape.closePath();
  const guardGeometry = new ExtrudeGeometry(guardShape, {
    depth: 0.052, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelOffset: -0.005, bevelSegments: 2, curveSegments: 40,
  });
  guardGeometry.translate(0, 0, -0.026);
  add(new Mesh(guardGeometry, shell)).position.set(REAR.x, REAR.y, FLY_Z);
  // The arm that carries the axle, on the left of the flywheel.
  const armAxis = v(Math.cos(deg(202)), Math.sin(deg(202)));
  const armAcross = v(-armAxis.y, armAxis.x);
  add(blade(
    [-0.03, 0.08, 0.215].map((s, i) => {
      const height = [0.07, 0.066, 0.05][i] as number;
      const center = REAR.clone().addScaledVector(armAxis, s).setZ(FLY_Z - 0.039);
      return { a: center.clone().addScaledVector(armAcross, height / 2), b: center.clone().addScaledVector(armAcross, -height / 2), w: 0.02, tail: 0.86, nose: 3 };
    }),
    6, shell,
  ));
  add(roundedBox(0.47, 0.03, 0.076, 0.012, shell)).position.set(-0.565, 0.02, FLY_Z);
  for (const x of [-0.74, -0.36]) {
    for (const side of [1, -1]) {
      const leg = add(roundedBox(0.3, 0.028, 0.066, 0.012, shell));
      const angle = side * 1.27;
      leg.rotation.y = angle;
      leg.position.set(x + Math.cos(angle) * 0.14, 0.019, FLY_Z - Math.sin(angle) * 0.14);
      const foot = add(new Mesh(new CylinderGeometry(0.03, 0.033, 0.012, 24), rubber));
      foot.position.set(x + Math.cos(angle) * 0.275, 0.006, FLY_Z - Math.sin(angle) * 0.275);
    }
  }

  // One mesh per material for everything that never moves on its own.
  for (const pedal of pedals) bake(pedal);
  bake(cranks, pedals);
  bake(flywheel);
  bake(root, [cranks, flywheel]);
  root.traverse((object) => {
    if (object instanceof Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });

  // The status light: a line of light along the guard, facing the drive side.
  const lamp = add(new Mesh(arcPlate(GUARD_INNER + 0.017, GUARD_INNER + 0.0225, deg(146), deg(214), 0.0016), light));
  lamp.position.set(REAR.x, REAR.y, FLY_Z + 0.0318);

  // ---------- Floor and light ----------
  const floor = new Mesh(new PlaneGeometry(8, 8), new ShadowMaterial({ opacity: 0.42 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const glow = glowTexture();
  if (glow) {
    const pool = new Mesh(
      new CircleGeometry(1.12, 48),
      new MeshBasicMaterial({ map: glow, color: 0xd8e6c8, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(0.02, 0.002, 0);
    pool.renderOrder = -1;
    scene.add(pool);
  }

  const key = new DirectionalLight(0xfff0d8, 2.4);
  key.position.set(1.7, 2.9, 2.3);
  key.target.position.set(0, 0.4, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -1.4;
  key.shadow.camera.right = 1.4;
  key.shadow.camera.top = 1.5;
  key.shadow.camera.bottom = -1.2;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 9;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.01;
  scene.add(key, key.target);
  // A cool light from behind draws the edge of the black frame against the dark stage.
  const rim = new DirectionalLight(0xa6e6bd, 2.6);
  rim.position.set(-2.3, 1.9, -2.2);
  scene.add(rim);
  scene.add(new HemisphereLight(0xe2ecd9, 0x0a1911, 0.35));

  // ---------- State ----------
  let targetRpm: number | undefined;
  let crankSpeed = (IDLE_RPM / 60) * TAU;
  let flywheelSpeed = crankSpeed * (RING_R / COG_R);
  let status: TrainerStatus = "idle";
  let time = 0;
  const pointer = new Vector2();
  const pointerGoal = new Vector2();
  let disposed = false;

  const placeCamera = () => {
    const azimuth = 0.44 + Math.sin(time * 0.22) * 0.07 + pointer.x * 0.16;
    const elevation = 0.17 + Math.sin(time * 0.17 + 1) * 0.015 - pointer.y * 0.06;
    camera.position.set(
      target.x + distance * Math.sin(azimuth) * Math.cos(elevation),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(azimuth) * Math.cos(elevation),
    );
    camera.lookAt(target);
  };

  const pose = () => {
    for (const pedal of pedals) pedal.rotation.z = -cranks.rotation.z;
    layChain();
    const pulse = status === "searching" ? 0.45 + 0.4 * Math.sin(time * 5) : status === "connected" ? 0.95 : 0.5;
    light.opacity = pulse;
    placeCamera();
  };

  const draw = () => {
    if (disposed) return;
    pose();
    renderer.render(scene, camera);
  };

  const onContextLost = (event: Event) => event.preventDefault();
  canvas.addEventListener("webglcontextlost", onContextLost);

  layChain();
  cranks.rotation.z = -0.6;

  return {
    resize(width, height, pixelRatio) {
      if (disposed || width <= 0 || height <= 0) return;
      renderer.setPixelRatio(Math.min(pixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      // Far enough to hold the whole bike, whichever of height or width is the tight one.
      const halfFov = Math.tan(MathUtils.degToRad(camera.fov / 2));
      distance = Math.max(0.61 / halfFov, 0.98 / (halfFov * camera.aspect)) * 1.04;
      camera.updateProjectionMatrix();
      draw();
    },
    setCadence(rpm) {
      targetRpm = rpm === undefined ? undefined : MathUtils.clamp(rpm, 0, MAX_RPM);
    },
    setStatus(next) {
      status = next;
      light.color.set(next === "connected" ? 0x7fd68c : next === "searching" ? 0xe2b35a : 0xeef1d6);
    },
    setPointer(x, y) {
      pointerGoal.set(MathUtils.clamp(x, -1, 1), MathUtils.clamp(y, -1, 1));
    },
    frame(dt) {
      if (disposed) return;
      const step = Math.min(dt, 0.1);
      time += step;
      const goal = ((targetRpm ?? IDLE_RPM) / 60) * TAU;
      crankSpeed += (goal - crankSpeed) * Math.min(1, step * 3);
      // The freewheel: the cog drives the flywheel up to speed, then lets it coast.
      const cogSpeed = crankSpeed * (RING_R / COG_R);
      flywheelSpeed += (cogSpeed - flywheelSpeed) * Math.min(1, step * (cogSpeed > flywheelSpeed ? 4 : 0.35));
      // Seen from the drive side the cranks turn clockwise: a negative rotation around Z.
      cranks.rotation.z -= crankSpeed * step;
      flywheel.rotation.z -= flywheelSpeed * step;
      chainPhase += crankSpeed * RING_R * step;
      pointer.lerp(pointerGoal, Math.min(1, step * 4));
      draw();
    },
    draw,
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      scene.traverse((object) => {
        if (object instanceof Mesh) {
          geometries.add(object.geometry as BufferGeometry);
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material as Material);
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => {
        const map = (material as Material & { map?: Texture | null }).map;
        map?.dispose();
        material.dispose();
      });
      environment.dispose();
      pmrem.dispose();
      key.shadow.map?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
