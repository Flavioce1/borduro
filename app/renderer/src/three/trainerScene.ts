/** Original direct-drive setup. Studio units are metres, drive side faces +Z. */
import {
  ACESFilmicToneMapping, BackSide, BoxGeometry, BufferGeometry,
  DirectionalLight, DoubleSide, Group, HemisphereLight, InstancedMesh, Material, MathUtils, Mesh,
  MeshBasicMaterial, PCFShadowMap, PMREMGenerator, PerspectiveCamera, PlaneGeometry, SRGBColorSpace,
  Scene, Vector2, Vector3, WebGLRenderer,
} from "three";
import { finishes } from "./hardware";
import { roadBike } from "./road";
import { TAU, v } from "./shapes";
import { trainer } from "./trainer";
import { transmission } from "./transmission";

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

const IDLE_RPM = 52;
const MAX_RPM = 130;

/**
 * The photo studio the bike reflects: long soft boxes on a dark set, so that clear-coated carbon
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
  renderer.toneMappingExposure = 0.97;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const set = studio();
  const environment = pmrem.fromScene(set, 0.035);
  set.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    (object.geometry as BufferGeometry).dispose();
    (object.material as Material).dispose();
  });
  scene.environment = environment.texture;

  const camera = new PerspectiveCamera(22, 1.5, 0.1, 30);
  const target = v(-0.01, 0.49, 0);
  let distance = 3;

  const root = new Group();
  const materials = finishes();
  const light = new MeshBasicMaterial({ color: 0xeef1d6, transparent: true, opacity: 0.5, toneMapped: false });
  roadBike(root, materials);
  const flywheel = trainer(root, materials, light);
  const drive = transmission(root, materials, flywheel);
  root.scale.setScalar(0.001);
  scene.add(root);
  // Static parts are batched directly under root. Keep the shadow map fixed
  // to those parts so a moving crank never leaves a frozen shadow on the mat.
  for (const part of root.children) {
    if (part instanceof Mesh && part.material !== light && !(part instanceof InstancedMesh)) {
      part.castShadow = part.material !== materials.mat;
      part.receiveShadow = true;
    }
  }
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const key = new DirectionalLight(0xfff6ea, 2.15);
  key.position.set(0.9, 3.8, 1.4);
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
  key.shadow.normalBias = 0.003;
  key.shadow.intensity = 0.62;
  scene.add(key, key.target);
  // A cool light from behind draws the edge of the black frame against the dark stage.
  const rim = new DirectionalLight(0xa6e6bd, 2.6);
  rim.position.set(-2.3, 1.9, -2.2);
  scene.add(rim);
  scene.add(new HemisphereLight(0xe2ecd9, 0x44554a, 0.75));

  // ---------- State ----------
  let targetRpm: number | undefined;
  let crankSpeed = (IDLE_RPM / 60) * TAU;
  let angle = 0.65;
  let status: TrainerStatus = "idle";
  let time = 0;
  const pointer = new Vector2();
  const pointerGoal = new Vector2();
  let disposed = false;

  const placeCamera = () => {
    const azimuth = -0.31 + pointer.x * 0.15;
    const elevation = 0.174 - pointer.y * 0.05;
    camera.position.set(
      target.x + distance * Math.sin(azimuth) * Math.cos(elevation),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(azimuth) * Math.cos(elevation),
    );
    camera.lookAt(target);
  };

  const pose = () => {
    drive(angle);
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

  return {
    resize(width, height, pixelRatio) {
      if (disposed || width <= 0 || height <= 0) return;
      renderer.setPixelRatio(Math.min(pixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      // Far enough to hold the whole bike, whichever of height or width is the tight one.
      const halfFov = Math.tan(MathUtils.degToRad(camera.fov / 2));
      distance = Math.max(0.64 / halfFov, 1.03 / (halfFov * camera.aspect)) * 1.04;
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
      crankSpeed += (goal - crankSpeed) * (1 - Math.exp(-3 * step));
      angle += crankSpeed * step;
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
          if (object instanceof InstancedMesh) object.dispose();
          geometries.add(object.geometry as BufferGeometry);
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material as Material);
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      environment.dispose();
      pmrem.dispose();
      key.shadow.map?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
