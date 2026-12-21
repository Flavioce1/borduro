import { BoxGeometry, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, Path, Shape, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CASSETTE, chainTravel, ENGAGED, gearRotation, GUIDE, OUTER, pedalRotation, PITCH, pitchRadius, TENSION } from "./drive";
import { bb, block, Finishes, loft, rear, seat } from "./hardware";
import { arcPlate, bake, beltPath, disc, rod, TAU, v } from "./shapes";

const line = 45;
const crankLength = 172.5;
const guide = rear.clone().add(v(-5, -84));
// Cage extension closes the loop at 108 half-inch pitches.
const tension = rear.clone().add(v(38, -167.53));
const cog = CASSETTE[ENGAGED]!;
const polar = (r: number, a: number, z: number) => v(r * Math.cos(a), r * Math.sin(a), z);

function sprocket(teeth: number, bore: number) {
  const shape = new Shape();
  for (let i = 0; i < teeth; i++) {
    for (const [phase, rise] of [[0, -3], [0.35, 2], [0.61, 2], [0.93, -3]] as const) {
      const p = polar(pitchRadius(teeth) + rise, TAU * (i + phase) / teeth, 0);
      if (!i && !phase) shape.moveTo(p.x, p.y);
      else shape.lineTo(p.x, p.y);
    }
  }
  shape.closePath();
  shape.holes.push(new Path().absarc(0, 0, bore, 0, TAU, true));
  return new ExtrudeGeometry(shape, { depth: 1.8, bevelEnabled: false, curveSegments: Math.ceil(teeth / 2) }).translate(0, 0, -0.9);
}

function rollerChain(root: Group, m: Finishes) {
  const wheel = (p: Vector3, teeth: number) => ({
    c: new Vector2(p.x, p.y), r: pitchRadius(Math.abs(teeth)), s: teeth < 0 ? -1 as const : 1 as const,
  });
  const path = beltPath([wheel(bb, OUTER), wheel(tension, TENSION), wheel(guide, -GUIDE), wheel(rear, cog)], 1);
  const lengths = [0];
  path.forEach((p, i) => lengths.push(lengths[i]! + p.distanceTo(path[(i + 1) % path.length]!)));
  const count = 2 * Math.round(lengths[path.length]! / (2 * PITCH));
  const plate = new BoxGeometry(PITCH, 6.7, 0.9);
  const pin = disc(v(0, 0), 3.6, 6.2, m.steel, 8).geometry.translate(-PITCH / 2, 0, 0);
  const links = new InstancedMesh(mergeGeometries([plate.clone().translate(0, 0, -2.5), plate.translate(0, 0, 2.5), pin]), m.steel, count);
  links.frustumCulled = false;
  root.add(links);
  const matrix = new Matrix4();
  return (travel: number) => {
    const phase = travel % PITCH;
    const passed = Math.floor(travel / PITCH);
    let segment = 0;
    for (let i = 0; i < count; i++) {
      const s = phase + i * PITCH;
      while (segment < path.length - 1 && lengths[segment + 1]! < s) segment++;
      const a = path[segment]!;
      const b = path[(segment + 1) % path.length]!;
      const length = lengths[segment + 1]! - lengths[segment]!;
      const x = (b.x - a.x) / length;
      const y = (b.y - a.y) / length;
      const d = s - lengths[segment]!;
      matrix.set(x, -y, 0, a.x + d * x, y, x, 0, a.y + d * y, 0, 0, (i + passed) % 2 ? 0.73 : 1, line, 0, 0, 0, 1);
      links.setMatrixAt(i, matrix);
    }
    links.instanceMatrix.needsUpdate = true;
  };
}

export function transmission(root: Group, m: Finishes, flywheel: Group) {
  const { alloy, carbon, steel } = m;
  const pivot = (p: Vector3) => {
    const group = new Group();
    group.position.copy(p);
    root.add(group);
    return group;
  };
  const crank = pivot(bb);
  crank.add(disc(v(0, 0), 13, 144, alloy));
  for (const [n, z, bore] of [[OUTER, line, 84], [34, line - 7, 57]] as const) {
    const ring = new Mesh(sprocket(n, bore), n === OUTER ? m.gloss : alloy);
    ring.position.z = z;
    crank.add(ring);
  }
  for (let i = 0; i < 4; i++) {
    const angle = TAU * (i + 0.44) / 4;
    loft(crank, m.gloss, [[polar(9, angle, 48), 29, 15], [polar(56, angle, 43), 20, 12],
      [polar(90, angle + 0.1, 45), 28, 6]], polar(1, angle + Math.PI / 2, 0), 5);
    crank.add(disc(polar(61, angle, 50), 5, 3, steel, 8));
  }
  const pedals = [-1, 1].map(side => {
    const arm = (x: number, z: number) => v(x * side, 0, z * side);
    loft(crank, m.gloss, [[arm(-18, 62), 21, 15], [arm(0, 62), 40, 20], [arm(103, 65), 32, 15],
      [arm(crankLength, 67), 26, 14], [arm(185, 67), 13, 11]]);
    crank.add(disc(arm(0, 73), 14, 3, steel), disc(arm(0, 75), 11, 2, alloy), disc(arm(crankLength, 88), 6, 46, steel, 12));
    const pedal = new Group();
    pedal.position.copy(arm(crankLength, 120));
    crank.add(pedal);
    block(pedal, carbon, v(0, 0), 77, 12, 57, 5);
    block(pedal, carbon, v(-32, 4), 19, 24, 49, 5);
    block(pedal, carbon, v(32, 7), 12, 13, 34);
    bake(pedal);
    return pedal;
  });
  bake(crank, pedals);

  const cassette = pivot(rear);
  cassette.add(disc(v(0, 0, line), 17.8, 41, alloy));
  CASSETTE.forEach((n, i) => {
    const gear = new Mesh(sprocket(n, 17), i % 2 ? steel : carbon);
    gear.position.z = line + (i - ENGAGED) * 3.76;
    cassette.add(gear);
  });
  bake(cassette);

  const jockey = (p: Vector3, teeth: number) => {
    const wheel = pivot(p.clone().setZ(line));
    wheel.add(new Mesh(sprocket(teeth, 9), carbon), disc(v(0, 0), 10, 4, carbon, 12));
    bake(wheel);
    for (const z of [line - 5, line + 5]) root.add(disc(p.clone().setZ(z), 6, 3, steel, 12));
    return wheel;
  };
  const upper = jockey(guide, GUIDE);
  const lower = jockey(tension, TENSION);
  for (const z of [line - 5, line + 5]) {
    const start = guide.clone().setZ(z);
    const end = tension.clone().setZ(z);
    loft(root, alloy, [[start, 21, 2], [start.clone().lerp(end, 0.52).add(v(8, 0)), 10, 2], [end, 15, 2]], v(1, 0));
  }
  root.add(rod(rear.clone().setZ(80), guide.clone().add(v(-11, 25, 82)), 8, alloy),
    disc(guide.clone().setZ(66), 15, 30, carbon));
  block(root, carbon, guide.clone().add(v(-7, 27, 80)), 39, 61, 30, 9).rotation.z = 0.32;
  block(root, carbon, seat(156).setZ(25), 31, 51, 27, 7).rotation.z = 0.29;
  root.add(rod(seat(145).setZ(25), bb.clone().add(polar(111, 1.9, line)), 6, alloy));
  for (const z of [line - 5, line + 5]) {
    const cage = new Mesh(arcPlate(96, 111, 1.43, 2.14, 1.4), steel);
    cage.position.copy(bb).setZ(z);
    root.add(cage);
  }

  const lay = rollerChain(root, m);
  bake(flywheel);
  bake(root, [crank, upper, lower, cassette, flywheel]);
  return (angle: number) => {
    crank.rotation.z = -angle;
    pedals[0]!.rotation.z = pedalRotation(angle, -1);
    pedals[1]!.rotation.z = pedalRotation(angle, 1);
    cassette.rotation.z = flywheel.rotation.z = gearRotation(angle, cog);
    upper.rotation.z = gearRotation(angle, -GUIDE);
    lower.rotation.z = gearRotation(angle, TENSION);
    lay(chainTravel(angle));
  };
}
