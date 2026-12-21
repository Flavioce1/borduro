import {
  BoxGeometry, Group, InstancedMesh, LatheGeometry, Material, Matrix4, Mesh, Vector2,
} from "three";
import { bb, block, Finishes, front, head, loft, rear, seat, steer, tube } from "./hardware";
import { arcPlate, disc, frameShell, rod, TAU, v } from "./shapes";

export function roadBike(root: Group, m: Finishes) {
  const { paint, alloy, steel, carbon, rubber } = m;
  const forward = v(1, 0);
  const crown = steer(148);
  loft(root, paint, [[head, 72, 50], [steer(52), 86, 46], [steer(106), 92, 48], [crown, 68, 54]], forward, 12, true);
  root.add(rod(steer(146), steer(151), 27, alloy));
  // The mast turns forward under the top tube. A diagonal brace carries
  // the load back to the dropped stays, leaving the space below the mast open.
  const top = seat(503);
  const knee = seat(357).add(v(-48, 0));
  const shoulder = top.clone().add(v(91, 9));
  root.add(frameShell([
    [knee, 65, 34], [knee.clone().add(v(23, 35)), 56, 32],
    [top.clone().add(v(42, -68)), 56, 32], [top.clone().add(v(40, -55)), 76, 33],
    [top.clone().add(v(37, -43)), 98, 33], [top.clone().add(v(36, -32)), 109, 34],
    [top.clone().add(v(38, -19)), 124, 34], [top.clone().add(v(49, 0)), 146, 33],
  ], paint));
  loft(root, paint, [[top.clone().add(v(3, -18)), 50, 34], [seat(525), 56, 34]], forward, 3, true);
  loft(root, paint, [[top, 39, 35], [shoulder, 37, 35], [top.clone().lerp(head, 0.4).add(v(0, -13)), 29, 34],
    [steer(16).add(v(-100, -16)), 34, 41], [steer(25).add(v(-60, -8)), 51, 46], [steer(39), 74, 48]]);
  const down = steer(100);
  loft(root, paint, [[bb, 74, 62], [bb.clone().lerp(down, 0.24), 80, 52],
    [bb.clone().lerp(down, 0.76), 72, 45], [down, 88, 46]], v(1, -1), 12, true);
  // Sculpt the trailing edge around the absent rear tyre with a 350 mm relief radius.
  const relief = (y: number) => v(rear.x + Math.sqrt(350 ** 2 - (y - rear.y) ** 2) + 35, y);
  root.add(frameShell([[bb, 78, 60], [relief(365), 70, 40], [relief(410), 70, 36],
    [relief(450), 70, 35], [relief(490), 70, 34], [relief(530), 70, 34],
    [relief(570), 70, 34], [relief(605), 70, 34], [knee, 65, 34]], paint));
  root.add(disc(bb, 30, 70, paint), disc(bb, 22, 76, alloy));

  for (const side of [-1, 1]) {
    const dropout = rear.clone().setZ(76 * side);
    const stay = (t: number, z: number) => bb.clone().lerp(rear, t).setZ(z * side);
    loft(root, paint, [[stay(0, 23), 45, 18], [stay(0.27, 27), 35, 13],
      [stay(0.59, 55), 27, 13], [dropout, 20, 11]]);
    loft(root, paint, [[dropout, 19, 11], [stay(0.94, 69).add(v(0, 36)), 20, 11],
      [knee.clone().add(v(-35, -24, side * 22)), 22, 12], [knee.clone().add(v(-5, 11, side * 9)), 33, 13]], forward);
    const fork = (t: number, z: number) => crown.clone().lerp(front, t).setZ(z * side);
    loft(root, paint, [[fork(0, 10), 71, 33], [fork(0.045, 30), 66, 26],
      [fork(0.22, 43), 55, 18], [fork(0.75, 55), 39, 15], [fork(1, 56), 24, 13]], forward, 16, true);
    for (const [hub, width] of [[rear, 76], [front, 56]] as const) {
      root.add(disc(hub.clone().setZ(side * width), 13, 12, carbon),
        disc(hub.clone().setZ(side * (width + 7)), 8, 3, alloy),
        disc(hub.clone().setZ(side * (width + 9)), 3.5, 1, steel, 6));
    }
  }
  root.add(disc(rear, 6, 164, steel), disc(front, 6, 124, steel));
  loft(root, carbon, [[seat(519), 46, 25], [seat(684), 46, 25], [seat(708).add(v(-10, 0)), 48, 30]], forward, 10, true);
  const perch = seat(709).add(v(-10, 0));
  block(root, alloy, perch, 46, 18, 44, 6);
  const saddle = new Group();
  root.add(saddle);
  saddle.position.copy(perch);
  // Split the shell around a pressure-relief channel, closing it at both ends.
  for (const side of [-1, 1]) {
    const pad = (x: number, y: number, z: number) => v(x, y, side * z);
    loft(saddle, rubber, [[pad(-124, 48, 16), 8, 41], [pad(-110, 40, 31), 18, 77],
      [pad(-83, 32, 43), 23, 61], [pad(-25, 30, 30), 20, 39], [pad(38, 31, 16), 19, 20],
      [pad(78, 30, 9), 18, 24], [pad(101, 26, 4), 10, 14]], v(0, 1), 18);
    tube(saddle, alloy, 3.6, [v(-100, 35, side * 42), v(-55, 6, side * 22), v(36, 6, side * 22), v(85, 24, side * 14)]);
  }

  // The centre dips below the hand positions and flares into two rising wings.
  const bar = steer(-46).add(v(98, 18));
  loft(root, carbon, [[head, 68, 48], [steer(-28), 56, 44], [steer(-62), 49, 40]], forward, 6, true);
  loft(root, carbon, [[steer(-45), 34, 40], [steer(-45).add(v(32, -5)), 25, 40], [bar.clone().add(v(-35, -27)), 24, 50]]);
  for (const side of [-1, 1]) {
    const grip = (x: number, y: number, z = 201) => bar.clone().add(v(x, y, side * z));
    loft(root, carbon, [[grip(-45, -25, 0), 55, 22], [grip(-35, -19, 44), 53, 19], [grip(-7, 5, 107), 46, 16],
      [grip(1, 6, 164), 38, 24], [grip(28, 1, 196), 31, 31]], forward, 12, true);
    tube(root, rubber, 15.6, [grip(21, 0, 194), grip(43, 0), grip(67, -4),
      grip(82, -34), grip(74, -80, 207), grip(39, -113, 211), grip(-32, -124, 215)], 42);
    root.add(rod(grip(-32, -124, 215), grip(-36, -125, 215), 16, alloy));
    loft(root, rubber, [[grip(48, -1), 28, 31], [grip(84, 0), 42, 36], [grip(109, 16), 39, 33],
      [grip(119, 48, 195), 30, 30], [grip(115, 59, 192), 14, 24]], v(0, 1), 18);
    loft(root, alloy, [[grip(117, 6), 22, 25], [grip(126, -19), 13, 19],
      [grip(114, -68, 206), 9, 16], [grip(102, -91, 211), 11, 13]], forward);
    root.add(disc(grip(114, 2), 4, 35, steel, 12));
  }
  // Offset each cage along the inward normal of its tube.
  for (const [end, height, offset] of [[top, 170, -94], [down, 270, 84]] as const) {
    const bottle = new Group();
    const axis = end.clone().sub(bb).normalize();
    bottle.rotation.z = Math.atan2(-axis.x, axis.y);
    bottle.position.copy(bb).addScaledVector(axis, height).addScaledVector(v(-axis.y, axis.x), offset);
    root.add(bottle);
    const wall = Math.sign(offset);
    block(bottle, rubber, v(wall * 47, 49), 19, 105, 23);
    if (wall < 0) block(bottle, rubber, v(-64, 82), 23, 32, 18);
    block(bottle, alloy, v(wall * 20, -3), 42, 7, 24);
    for (const side of [-1, 1]) {
      tube(bottle, alloy, 4, [v(wall * 44, 16, side * 9), v(wall * 30, 36, side * 31), v(0, 62, side * 42),
        v(-wall * 22, 107, side * 36), v(-wall * 37, 128)], 8);
    }
    const body = [[0, 0], [33, 0], [37, 5], [37, 112], [32, 127], [32, 138],
      [37, 149], [37, 162], [0, 162]];
    bottle.scale.z = 0.84;
    bottle.add(new Mesh(new LatheGeometry(body.map(([r, y]) => new Vector2(r, y)), 18), carbon),
      rod(v(0, 162), v(0, 181), 36, rubber, 18), rod(v(0, 181), v(0, 196), 10, alloy));
  }
  frontWheel(root, m);
}

function frontWheel(root: Group, m: Finishes) {
  const wheel = new Group();
  root.add(wheel);
  wheel.position.copy(front);
  // A 56 mm carbon rim under a continuous black casing.
  function turn(material: Material, profile: number[][]) {
    const geometry = new LatheGeometry(profile.map(([r, z]) => new Vector2(r, z)), 112);
    wheel.add(new Mesh(geometry.rotateX(Math.PI / 2), material));
  }
  turn(m.carbon, [[316, 12], [315, 14], [291, 15], [269, 11], [261, 5], [260, 0],
    [261, -5], [269, -11], [291, -15], [315, -14], [316, -12]]);
  turn(m.rubber, [[316, -12], [327, -15], [333, -14], [339, -8], [341, 0],
    [339, 8], [333, 14], [327, 15], [316, 12]]);
  wheel.add(rod(v(0, -261), v(0, -231), 3, m.alloy), disc(v(0, 0), 11, 100, m.alloy));
  const spokes = new InstancedMesh(new BoxGeometry(1.65, 1, 1), m.alloy, 24);
  wheel.add(spokes);
  for (let i = 0; i < spokes.count; i++) {
    const a = i * TAU / spokes.count + 0.08;
    const b = a + (i % 4 < 2 ? 1 : -1) * TAU / 6;
    const origin = v(21 * Math.cos(b), 21 * Math.sin(b), i % 2 ? 34 : -28);
    const end = v(262 * Math.cos(a), 262 * Math.sin(a));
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
