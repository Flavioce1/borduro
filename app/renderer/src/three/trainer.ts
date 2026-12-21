import { ExtrudeGeometry, Group, Material, Mesh, Shape, Vector2 } from "three";
import { block, Finishes, front, rear, tube } from "./hardware";
import { arcPlate, disc, rod, roundedOutline, TAU, v } from "./shapes";

export function trainer(root: Group, m: Finishes, light: Material) {
  const { alloy, shell, steel, rubber, carbon } = m;
  block(root, m.mat, v(-35, -4), 1740, 8, 820, 4);
  // A 24 mm bed between two raised cheeks. The tyre rests at 365 - 341.
  block(root, rubber, v(front.x, 12), 248, 24, 132, 10);
  for (const side of [-1, 1]) {
    block(root, carbon, v(front.x, 30, side * 37), 216, 32, 40, 10);
    for (const x of [-103, 103]) {
      block(root, rubber, v(front.x + x, 29, side * 8), 29, 13, 18, 5);
    }
  }

  // Twin outriggers pivot on the spine. A third pad bears the rear of the unit.
  block(root, alloy, v(-589, 40), 368, 52, 94, 10);
  block(root, rubber, v(-750, 12), 86, 24, 136, 8);
  for (const side of [-1, 1]) {
    const hinge = v(-441, 39, side * 60);
    const foot = v(-233, 39, side * 353);
    const beam = block(root, carbon, hinge.clone().lerp(foot, 0.5), hinge.distanceTo(foot), 37, 46, 6);
    beam.rotation.y = -side * Math.atan2(293, 208);
    block(root, alloy, hinge, 74, 49, 74, 10);
    root.add(rod(hinge, hinge.clone().setY(67), 12, steel, 8));
    block(root, rubber, foot, 83, 46, 68, 9).rotation.y = beam.rotation.y;
    root.add(rod(foot.clone().setY(0), foot.clone().setY(21), 29, rubber, 20));
  }

  // Narrow upper casting fits between the 142 mm end caps, well behind the stays.
  const shape = roundedOutline(new Shape(), [
    [-769, 56], [-782, 214], [-628, 427], [-484, 452], [-431, 385], [-447, 303], [-517, 56],
  ].map(([x, y]) => new Vector2(x, y)), [20, 84, 74, 60, 55, 42, 22]);
  const housing = new ExtrudeGeometry(shape, { depth: 66, bevelSegments: 3, bevelSize: 7, bevelThickness: 7, curveSegments: 9 });
  root.add(new Mesh(housing.translate(0, 0, -55), shell));
  root.add(disc(rear.clone().setZ(-18), 54, 80, carbon), disc(rear.clone().setZ(-23), 16, 96, alloy),
    disc(rear.clone().setZ(68), 10, 6, steel));
  tube(root, carbon, 13, [v(-699, 306, -18), v(-700, 359, -18), v(-625, 463, -18), v(-549, 440, -18)]);
  for (let i = 0; i < 6; i++) block(root, rubber, v(-566 + i * 10, 129, 19), 5, 48, 3, 1).rotation.z = -0.36;
  block(root, rubber, v(-598, 377, 19), 46, 16, 5);
  block(root, light, v(-598, 377, 22), 32, 7, 2);

  const hub = v(-657, 212, 43);
  const flywheel = new Group();
  flywheel.position.copy(hub);
  root.add(flywheel);
  flywheel.add(disc(v(0, 0), 104, 37, alloy, 64));
  const edge = new Mesh(arcPlate(93, 103, 0, TAU, 2), steel);
  edge.position.z = 19;
  flywheel.add(edge);
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12;
    block(flywheel, carbon, v(72 * Math.cos(a), 72 * Math.sin(a), 20), 35, 7, 3, 1).rotation.z = a + 0.32;
  }
  const shroud = new Mesh(arcPlate(106, 118, 0, TAU, 55), carbon);
  shroud.position.copy(hub);
  root.add(shroud, disc(hub.clone().setZ(72), 53, 9, shell));
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16;
    block(root, carbon, hub.clone().add(v(81 * Math.cos(a), 81 * Math.sin(a), 28)), 68, 6, 8, 2).rotation.z = a - 0.22;
  }
  for (const p of [v(-525, 79, 19), v(-607, 406, 19), v(-466, 326, 19), v(-657, 212, 77)]) {
    root.add(disc(p, 5, 3, alloy, 6));
  }
  block(root, rubber, v(-777, 41), 44, 15, 16);
  tube(root, rubber, 3.3, [v(-794, 41), v(-826, 31, 16), v(-863, 4, 97),
    v(-806, 4, 245), v(-858, 4, 318), v(-951, -3, 336)], 36);
  return flywheel;
}
