import {
  BoxGeometry, Group, InstancedMesh, LatheGeometry, Material, Matrix4, Mesh, TorusGeometry, Vector2,
} from "three";
import { bb, block, Finishes, front, head, loft, rear, seat, steer, tube } from "./hardware";
import { arcPlate, disc, rod, TAU, v } from "./shapes";

export function roadBike(root: Group, m: Finishes) {
  const { paint, alloy, steel, carbon, rubber } = m;
  const forward = v(1, 0);
  const crown = steer(148);
  loft(root, paint, [[head, 52, 48], [steer(70), 48, 44], [crown, 58, 52]], forward);
  root.add(rod(steer(144), steer(149), 27, alloy));
  loft(root, paint, [[seat(503), 31, 31], [seat(503).lerp(steer(21), 0.45), 26, 34],
    [steer(18).lerp(seat(503), 0.13), 34, 40], [steer(21), 43, 46]]);
  loft(root, paint, [[bb, 59, 64], [bb.clone().lerp(steer(101), 0.21), 53, 54],
    [bb.clone().lerp(steer(101), 0.79), 47, 45], [steer(101), 67, 45]]);
  loft(root, paint, [[bb, 48, 54], [seat(120), 41, 36], [seat(390), 34, 32], [seat(525), 34, 32]], forward);
  root.add(disc(bb, 30, 70, paint), disc(bb, 22, 76, alloy));
  // Paired mounting bosses on the down tube.
  for (const t of [0.35, 0.46]) {
    const p = bb.clone().lerp(steer(101), t).add(v(-15, 15));
    root.add(rod(p, p.clone().add(v(-5, 5)), 4, steel));
  }

  for (const side of [-1, 1]) {
    const dropout = rear.clone().setZ(76 * side);
    const stay = (t: number, z: number) => bb.clone().lerp(rear, t).setZ(z * side);
    loft(root, paint, [[stay(0, 23), 36, 18], [stay(0.27, 27), 25, 13],
      [stay(0.59, 55), 20, 13, 0.65], [dropout, 20, 11, 0]]);
    loft(root, paint, [[dropout, 17, 11, 0], [stay(0.94, 69).add(v(0, 40)), 15, 11, 0.3],
      [seat(401).setZ(side * 13), 18, 12], [seat(417).setZ(side * 8), 23, 12]], forward);
    const fork = (t: number, z: number) => crown.clone().lerp(front, t).setZ(z * side);
    loft(root, paint, [[fork(-0.02, 11), 53, 29], [fork(0.035, 29), 48, 24],
      [fork(0.22, 42), 40, 17], [fork(0.75, 54), 28, 14, 0.7], [fork(1, 56), 21, 13, 0]], forward, 20);
    for (const [hub, width] of [[rear, 76], [front, 56]] as const) {
      root.add(disc(hub.clone().setZ(side * width), 13, 12, carbon),
        disc(hub.clone().setZ(side * (width + 7)), 8, 3, alloy),
        disc(hub.clone().setZ(side * (width + 9)), 3.5, 1, steel, 6));
    }
  }
  root.add(disc(rear, 6, 164, steel), disc(front, 6, 124, steel));
  loft(root, carbon, [[seat(519), 28, 27], [seat(684), 28, 27], [seat(708).add(v(-10, 0)), 42, 30]], forward);
  root.add(rod(seat(518), seat(531), 18, alloy));
  const perch = seat(709).add(v(-10, 0));
  block(root, alloy, perch, 46, 18, 44, 6);
  const saddle = new Group();
  root.add(saddle);
  saddle.position.copy(perch);
  loft(saddle, rubber, [[v(-138, 46), 8, 75], [v(-120, 40), 18, 138], [v(-83, 32), 23, 145],
    [v(-25, 30), 20, 98], [v(38, 31), 19, 51], [v(104, 29), 17, 39], [v(118, 26), 10, 22]], v(0, 1), 24);
  for (const side of [-1, 1]) {
    tube(saddle, alloy, 3.6, [v(-109, 35, side * 42), v(-55, 6, side * 22), v(36, 6, side * 22), v(85, 24, side * 14)]);
  }

  // A separate 100 mm stem, split faceplate and spacers above the headset.
  for (const h of [0, 9, 18]) root.add(rod(steer(-h), steer(-h - 8.6), 22 - h / 5, alloy));
  const bar = steer(-46).add(v(98, 18));
  root.add(rod(steer(-26), steer(-66), 21, carbon), rod(steer(-66), steer(-69), 18, alloy));
  loft(root, carbon, [[steer(-46), 37, 39], [steer(-46).lerp(bar, 0.55), 29, 33], [bar, 38, 40]]);
  root.add(disc(bar, 21, 45, alloy), disc(bar, 15.9, 270, carbon));
  for (const side of [-1, 1]) {
    const grip = (x: number, y: number, z = 201) => bar.clone().add(v(x, y, side * z));
    tube(root, rubber, 15.6, [grip(0, 0, 119), grip(2, 0, 170), grip(22, 0, 196), grip(67, -4),
      grip(82, -34), grip(74, -80, 207), grip(39, -113, 211), grip(-32, -124, 215)], 42);
    root.add(rod(grip(-32, -124, 215), grip(-36, -125, 215), 16, alloy));
    for (let i = 0; i < 6; i++) {
      const seam = new Mesh(new TorusGeometry(15.5, 0.75, 4, 16), carbon);
      seam.position.copy(grip(-26 + i * 11, -123 + i * 1.65, 215 - i * 0.6));
      seam.rotation.y = Math.PI / 2;
      seam.rotation.x = -0.15;
      root.add(seam);
    }
    loft(root, rubber, [[grip(48, -1), 26, 30], [grip(84, 0), 41, 36], [grip(111, 12), 34, 32],
      [grip(120, 38), 26, 30], [grip(116, 46), 14, 24]], v(0, 1), 18);
    loft(root, alloy, [[grip(117, 6), 22, 25], [grip(126, -19), 13, 19],
      [grip(114, -68, 206), 9, 16], [grip(102, -91, 211), 11, 13]], forward);
    root.add(disc(grip(114, 2), 4, 35, steel, 12));
  }
  frontWheel(root, m);
}

function frontWheel(root: Group, m: Finishes) {
  const wheel = new Group();
  root.add(wheel);
  wheel.position.copy(front);
  // Revolve the rim bed, cotton sidewalls and crowned tread around the hub.
  function turn(material: Material, profile: number[][]) {
    const geometry = new LatheGeometry(profile.map(([r, z]) => new Vector2(r, z)), 112);
    wheel.add(new Mesh(geometry.rotateX(Math.PI / 2), material));
  }
  turn(m.carbon, [[316, 12], [315, 14], [294, 14.5], [280, 11], [274, 5], [273, 0],
    [274, -5], [280, -11], [294, -14.5], [315, -14], [316, -12]]);
  turn(m.sidewall, [[333, 13], [327, 15], [316, 12], [316, -12], [327, -15], [333, -13]]);
  turn(m.rubber, [[332, -14], [337, -11], [340, -6], [341, 0], [340, 6], [337, 11], [332, 14]]);
  wheel.add(rod(v(0, -274), v(0, -243), 3, m.alloy), disc(v(0, 0), 11, 100, m.alloy));
  const spokes = new InstancedMesh(new BoxGeometry(1.9, 1, 1.2), m.alloy, 24);
  wheel.add(spokes);
  for (let i = 0; i < 24; i++) {
    const a = i * TAU / 24 + 0.08;
    const b = a + (i % 4 < 2 ? 1 : -1) * TAU / 6;
    const origin = v(21 * Math.cos(b), 21 * Math.sin(b), i % 2 ? 34 : -28);
    const end = v(275 * Math.cos(a), 275 * Math.sin(a));
    const axis = end.clone().sub(origin);
    const edge = v(0, 0, 1).cross(axis).normalize();
    spokes.setMatrixAt(i, new Matrix4().makeBasis(edge, axis, edge.clone().cross(axis).normalize()).setPosition(origin.lerp(end, 0.5)));
  }
  for (const z of [-28, 34]) wheel.add(disc(v(0, 0, z), 23, 5, m.carbon));
  const rotor = new Mesh(arcPlate(68, 80, 0, TAU, 1.8), m.steel);
  rotor.position.z = -40;
  wheel.add(rotor);
  for (let i = 0; i < 6; i++) {
    const polar = (r: number, offset: number) => v(r * Math.cos(i * TAU / 6 + offset), r * Math.sin(i * TAU / 6 + offset), -40);
    wheel.add(rod(polar(16, 0), polar(71, 0.4), 4, m.alloy, 6));
    for (let j = 0; j < 5; j++) wheel.add(disc(polar(74, j * 0.21), 2.6, 2, m.rubber, 8));
  }
  wheel.add(disc(v(0, 0, -40), 21, 5, m.alloy));
  for (const z of [-49, -32]) block(wheel, m.carbon, v(-54, 51, z), 48, 25, 13, 5).rotation.z = 0.76;
  block(wheel, m.alloy, v(-62, 64, -41), 46, 10, 29).rotation.z = 0.76;
  wheel.add(rod(v(-44, 69, -51), v(-26, 71, -54), 7, m.alloy));
}
