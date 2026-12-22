import * as THREE from 'three';
import { Panels, stock } from './carPanels.js';

// Pattern in centimetres, nose at -Z. The two sides share the same arch cuts.
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), down = v(0, -1, 0), front = v(0, 0, -1), rear = v(0, 0, 1);
const sides = [-1, 1];
const axles = [-185, 156];
const nose = -264, tail = 265, cowl = -144, cabEnd = 73;
const radius = 51;
// Keep the tyre contact patch at zero. The lift moves the frame and its
// hardpoints as a unit, without stretching the cab or changing tyre diameter.
const lift = 10;
type Point = THREE.Vector3;
type Quad = [Point, Point, Point, Point];
type Stock = THREE.Material;

function box(batch: Panels, mat: Stock, x: number, y: number, z: number, w: number, h: number, l: number) {
  const corner = (i: number, j: number, k: number) => v(x + i * w / 2, y + j * h / 2, z + k * l / 2);
  for (const s of sides) {
    batch.face(mat, v(s, 0, 0), corner(s, -1, -1), corner(s, 1, -1), corner(s, 1, 1), corner(s, -1, 1));
    batch.face(mat, v(0, s, 0), corner(-1, s, -1), corner(1, s, -1), corner(1, s, 1), corner(-1, s, 1));
    batch.face(mat, v(0, 0, s), corner(-1, -1, s), corner(1, -1, s), corner(1, 1, s), corner(-1, 1, s));
  }
}

function tube(batch: Panels, mat: Stock, a: Point, b: Point, r: number) {
  const axis = b.clone().sub(a).normalize();
  const u = axis.clone().cross(Math.abs(axis.y) > .9 ? rear : up).normalize();
  const w = axis.clone().cross(u);
  const at = (i: number) => u.clone().multiplyScalar(r * Math.cos(i * Math.PI / 4))
    .addScaledVector(w, r * Math.sin(i * Math.PI / 4));
  for (let i = 0; i < 8; i++) {
    const p = at(i), q = at(i + 1);
    batch.face(mat, p, a.clone().add(p), b.clone().add(p), b.clone().add(q), a.clone().add(q));
  }
}

function surround(batch: Panels, mat: Stock, out: Point, outer: Quad, inner: Quad) {
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    batch.face(mat, out, outer[i]!, outer[j]!, inner[j]!, inner[i]!);
  }
}

// Sections for a lamp bucket turned around the fore-aft axis. Use the
// radial normal for the barrel and an axial one for the rim and reflector.
function bucket(batch: Panels, x: number, y: number, z: number, radius: number,
  bands: readonly [number, number, Stock][]) {
  const pos = (r: number, d: number, a: number) =>
    v(x + radius*r*Math.cos(a), y + radius*r*Math.sin(a), z + radius*d);
  const step = Math.PI/10;
  for (let j = 1; j < bands.length; j++) {
    const [r, d] = bands[j-1]!, [nextR, nextD, mat] = bands[j]!;
    for (let i = 0; i < 20; i++) {
      const a = i*step, b = a+step;
      const out = v((d-nextD)*Math.cos(a), (d-nextD)*Math.sin(a), nextR-r);
      batch.face(mat, out, pos(r, d, a), pos(r, d, b), pos(nextR, nextD, b), pos(nextR, nextD, a));
    }
  }
}

// A side elevation may include concave returns and openings for the glass.
type Profile = readonly (readonly [number, number])[];
function panel(batch: Panels, mat: Stock, out: Point, at: (u: number, y: number) => Point,
  outline: Profile, holes: Profile[] = []) {
  const path = (points: Profile) => points.map(([u, y]) => new THREE.Vector2(u, y));
  const vertices = [outline, ...holes].flatMap(loop => loop.map(([u, y]) => at(u, y)));
  for (const tri of THREE.ShapeUtils.triangulateShape(path(outline), holes.map(path))) {
    batch.face(mat, out, ...tri.map(i => vertices[i]!));
  }
}

function join(batch: Panels, mat: Stock, out: Point, a: Point[], b: Point[], closed = false) {
  for (let i = 0; i < a.length - (closed ? 0 : 1); i++) {
    const j = (i+1) % a.length;
    batch.face(mat, out, a[i]!, a[j]!, b[j]!, b[i]!);
  }
}

export function createTruck(color: number, width: number, length: number, height: number) {
  const group = new THREE.Group();
  group.name = 'paper-car-truck';
  const scale = v(width / 219, height / (222 + lift), length / 559);
  const paint = stock('player paint', color);
  paint.userData.carEnamel = true;
  const glass = stock('blue smoke', 0x1e3558);
  glass.userData.cabinGlass = true;
  glass.transparent = true;
  glass.opacity = .82;
  glass.depthWrite = false;
  const black = stock('seals and recesses', 0x101421);
  const trim = stock('powder coat', 0x33394a);
  const rubber = stock('tyre rubber', 0x272935);
  const steel = stock('gunmetal', 0x525d72);
  const alloy = stock('machined alloy', 0xbfc4c6);
  const white = stock('clear lens', 0xe6edf2);
  const graphite = stock('graphite cladding', 0x45495a);
  const reflector = stock('silver reflector', 0x8997a7);
  const garnet = stock('tail light recess', 0x301629);
  const lensGlint = stock('lens reflection', 0x8497a7);
  const webbing = stock('recovery red', 0xe23a24);
  const red = stock('crimson lens', 0xe31930, 'glow');
  const amber = stock('amber lens', 0xff8a1d, 'glow');
  const light = stock('driving lamp', 0xffefcf, 'glow');
  // The roof lights are unlit, so the white running lights retain their
  // silhouette at a distance. Each cup has a rolled bezel and a silver dish.
  function drivingLamp(x: number, y: number, z: number, r: number) {
    bucket(detail, x, y, z, r, [
      [0, .66, trim], [.39, .66, trim], [.87, .36, graphite], [1, .14, trim],
      [1, -.28, trim], [.9, -.41, reflector], [.78, -.41, black], [.73, -.29, black],
      [.56, -.25, reflector], [.32, -.18, alloy], [0, -.26, white],
    ]);
    // A thin crescent separates the glass from the dark bucket at dusk.
    const inset = (u: number, t: number) => v(x+u*r, y+t*r, z-.44*r);
    panel(detail, lensGlint, front, inset, [[-.6, .12], [-.36, .48], [.26, .48], [-.21, .32]]);
  }
  const body = new Panels(), cab = new Panels(), panes = new Panels();
  const kit = new Panels(), detail = new Panels(), runningGear = new Panels();
  function add(panels: Panels, name: string, ink = false, offset = 0) {
    const mesh = panels.mesh(name, scale, -offset);
    if (!ink) {
      mesh.userData.noHull = true;
      mesh.userData.noCreases = true;
    }
    group.add(mesh);
  }

  // The door skin ends at the rear of the cab. The bed has its own wall,
  // rail and wheel tub, separated from the cab by a narrow daylight joint.
  const roof: Profile = [[cowl, 141], [-70, 188], [-59, 191], [-45, 194],
    [47, 194], [57, 192], [65, 186], [cabEnd, 136]];
  const cabEdge = (z: number, y: number, inset = 0) => v(92-(y-122)*.18-inset, y, z);
  box(body, black, 0, 68, 0, 112, 31, 446);
  box(body, trim, 0, 88, -16, 177, 68, 176);
  for (const s of sides) {
    const out = v(s, 0, 0);
    const p = (z: number, y: number, x = 92) => v(s*x, y, z);
    const side = (z: number, y: number, inset = 0) => cabEdge(z, y, inset).multiply(v(s, 1, 1));
    const skin = (material: Stock, x: number, shape: Profile) =>
      panel(detail, material, out, (z, y) => p(z, y, x), shape);

    // From the painted shoulder through the flare to the recessed wheel tub.
    // The outer ends of the arches stop high to clear the bumpers.
    for (const z of axles) {
      const isFront = z < 0;
      // Project each section of the flare from the door skin to the tyre.
      // The corner stops at the bumper, the door end rolls under the sill.
      const arch = (span: number, rise: number, x: number) => Array.from({length: 21}, (_, i) => {
        const corner = (i-10)*(isFront ? -1 : 1) > 0;
        const arc = corner ? Math.acos(21/rise) : Math.PI/2;
        const t = (i-10)*arc/10;
        return p(z + span*Math.sin(t), 54 + rise*Math.cos(t), x);
      });
      // Keep the shoulder tied into the doors, with a slim dark flare
      // around a 116 cm opening and 17 cm above the tread at rest.
      const base = arch(81, 75, 92), shoulder = arch(69, 65, 101);
      const bevel = arch(66, 62, 107), lip = arch(59, 56, 109.5);
      const inside = arch(58, 55, 104), tub = arch(58, 55, 56);
      const end = base[isFront ? 0 : 20]!;
      const zEnd = isFront ? nose : tail;
      body.face(paint, out, end, p(zEnd, 75), p(zEnd, 131), p(end.z, 131));
      join(body, paint, out, base, base.map(a => p(a.z, 131)));
      join(body, paint, out, base, shoulder);
      join(detail, graphite, out, shoulder, bevel);
      join(detail, trim, out, bevel, lip);
      join(detail, black, out, lip, inside);
      for (let i = 0; i < tub.length-1; i++) {
        const normal = p(z, radius, 105).sub(inside[i]!);
        detail.face(black, normal, inside[i]!, inside[i+1]!, tub[i+1]!, tub[i]!);
        detail.face(black, out, tub[i]!, tub[i+1]!, p(z, 54, 56));
      }
      for (const i of [0, 20]) detail.face(black, down, base[i]!, shoulder[i]!, bevel[i]!, lip[i]!, inside[i]!, tub[i]!);
      for (const i of [2, 6, 10, 14, 18]) {
        const a = lip[i]!.clone().lerp(bevel[i]!, .65);
        box(detail, alloy, a.x, a.y, a.z, 1.8, 1.35, 1.35);
      }
      // High-mounted damper with the piston visible above the tyre.
      const mount = p(z-27, 111+lift, 66);
      const foot = p(z, radius+2, 62);
      const damper = (t: number) => foot.clone().lerp(mount, t);
      tube(runningGear, alloy, foot, damper(.59), 2.6);
      tube(runningGear, steel, damper(.58), mount, 4.5);
      tube(runningGear, webbing, damper(.58), damper(.64), 5);
    }
    // A folded skid plate closes the front of the chassis. The tail
    // rises behind the rear tyre so the exhaust hangs clear of the bed.
    panel(detail, trim, out, (z, y) => p(z, y, 55),
      [[-266, 49], [-251, 74], [-215, 74], [-215, 30]]);
    panel(detail, black, out, (z, y) => p(z, y, 55),
      [[211, 47], [253, 54], [259, 74], [211, 74]]);
    tube(detail, trim, p(215, 44, 53), p(195, 59, 45), 5);
    // Carry the door skin down through a pressed sill. The highest fold
    // meets the stepped window, then continues as the bed shoulder.
    const door = (z: number) => [p(z, 50, 86), p(z, 54, 90), p(z, 65, 90),
      p(z, 69), p(z, 119, 93), p(z, 122)];
    const leading = door(-104), trailing = door(cabEnd);
    join(body, trim, out, leading.slice(0, 3), trailing.slice(0, 3));
    join(body, paint, out, leading.slice(2), trailing.slice(2));
    body.face(paint, front, p(-104, 53), p(-104, 69), p(-104, 65, 90), p(-104, 50, 86));
    body.face(paint, up, p(-104, 131), p(cowl, 131), side(cowl, 131), side(-104, 131));
    body.face(black, out, p(73, 52, 89), p(75, 53, 89), p(75, 133, 89), p(73, 133, 89));
    body.face(trim, down, p(-104, 50, 86), p(73, 50, 86), p(73, 50, 62), p(-104, 50, 62));
    tube(detail, trim, p(-101, 46, 94), p(71, 46, 94), 3.6);
    for (const z of [-96, -8, 63]) tube(detail, trim, p(z, 46, 94), p(z, 46, 68), 3);
    join(body, paint, out, [p(75, 131), p(tail, 131)], [p(75, 137, 89), p(tail, 137, 89)]);

    // High hood with a raised central pressing and twin cooling slots.
    const bonnet = (z: number, h: number, rise: number) => [p(z, 131), p(z, h, 87),
      p(z, h+2, 75), p(z, h+2, 59), p(z, h+rise, 48), p(z, h+rise, 0)];
    const sections = [bonnet(nose, 131, 2), bonnet(-250, 135, 4), bonnet(-216, 137, 8),
      bonnet(-175, 139, 8), bonnet(cowl, 139, 3)];
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i-1]!, b = sections[i]!;
      join(body, paint, up, a.slice(0, 5), b.slice(0, 5));
      join(body, i > 1 ? trim : paint, up, a.slice(4), b.slice(4));
    }
    for (const [section, normal] of [[sections[0]!, front], [sections[4]!, rear]] as const) {
      join(body, paint, normal, section, section.map(a => v(a.x, 131, a.z)));
    }
    // Bonnet shut lines and the two blades at the base of the screen.
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i-1]![2]!, b = sections[i]![2]!;
      const seam = (pt: Point, offset: number) => v(pt.x-s*offset, pt.y+.25, pt.z);
      detail.face(trim, up, seam(a, 0), seam(a, .8), seam(b, .8), seam(b, 0));
    }
    tube(detail, black, p(-138, 146, 6), p(-134, 149, 67), .85);
    tube(detail, trim, p(-139, 145, 60), p(-136, 147, 34), .8);
    const vent = (z: number, x: number, lift = 0) => p(z, 145.4+(z+216)*2/41+lift, x);
    detail.face(black, up, vent(-213, 18), vent(-213, 44), vent(-181, 44), vent(-181, 26));
    for (let z = -209; z < -184; z += 6) {
      detail.face(trim, up, vent(z, 20+(z+209)*.25), vent(z, 44), vent(z+3, 44, 1), vent(z+3, 21+(z+209)*.25, 1));
    }

    // The swept A-pillar and the step below the mirror are one window cut.
    const frontGlass: Profile = [[-98, 127], [-103, 134], [-123, 136], [-123, 144], [-71, 176], [-54, 183], [-38, 184],
      [-5, 183], [-6, 136], [-42, 136], [-59, 127]];
    const quarter: Profile = [[6, 136], [7, 183], [48, 183], [53, 180], [56, 174], [60, 140], [54, 136]];
    const opening: Profile = [[-101, 124], [-103, 132], [-126, 134], [-126, 146], [-72, 178], [-55, 186], [-38, 187],
      [49, 186], [56, 182], [60, 175], [64, 139], [59, 133], [-41, 133], [-58, 124]];
    panel(cab, paint, out, side, [[cowl, 131], ...roof, [cabEnd, 122], [-104, 122], [-104, 131]], [opening]);
    panel(cab, black, out, side, opening, [frontGlass, quarter]);
    for (const path of [frontGlass, quarter]) {
      const inset = (z: number, y: number) => side(z, y, 1.5);
      join(detail, black, out, path.map(([z, y]) => side(z, y)), path.map(([z, y]) => inset(z, y)), true);
      panel(panes, glass, out, inset, path);
    }
    box(detail, trim, s*41, 143, 4, 43, 43, 13);
    box(detail, black, s*41, 170, 7, 26, 17, 11);
    tube(detail, steel, p(53, 135, 73), p(27, 187, 70), 3);
    panel(detail, trim, out, (z,y) => side(z, y, -.4), [[-124, 135], [-124, 144], [-110, 154], [-110, 135]]);
    tube(detail, black, p(-115, 137, 86), p(-102, 137, 102), 3.9);
    box(detail, trim, s*101, 143, -102, 17, 19, 12);
    box(detail, black, s*101, 143, -96, 16, 18, 2);
    box(detail, alloy, s*101, 144, -94.8, 13, 13, 1);
    box(detail, amber, s*101, 139, -108, 16, 1.8, 1);

    // Narrow panel gaps leave the broad paint clear in the chase view.
    for (const z of [-103, 1, 69]) {
      const edge = door(z).map(pt => pt.add(v(s*.4, 0, 0)));
      join(detail, black, out, edge, edge.map(pt => pt.clone().add(v(0, 0, .85))));
      const h = z < 0 ? 132 : 134;
      detail.face(black, out, side(z, 122, -.5), side(z+1, 122, -.5), side(z+1, h, -.5), side(z, h, -.5));
    }
    detail.face(black, out, side(-103, 132, -.5), side(-102, 132, -.5),
      side(-126, 143, -.5), side(-127, 143, -.5));
    skin(black, 92.4, [[-139, 130], [-125, 130], [-107, 111], [-120, 111]]);
    for (const z of [-134, -130, -126]) skin(steel, 92.8, [[z, 128], [z+1, 128], [z+14, 114], [z+13, 114]]);
    box(detail, black, s*93, 113, -15, 3, 7, 22);
    box(detail, steel, s*94.6, 114, -15, .6, 1.6, 17);
  }

  // Recessed windows with an actual view through the cab and separate seals.
  function window(shell: Quad, out: Point, insetX: number, insetY: number) {
    const [a, b, c, d] = shell;
    const at = (u: number, t: number) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), t);
    const inset = (x: number, y: number): Quad => [at(x, y), at(1-x, y), at(1-x, 1-y), at(x, 1-y)];
    const frame = inset(insetX, insetY);
    const seal = inset(insetX+.012, insetY+.026);
    const pane = seal.map(p => p.clone().addScaledVector(out, -.9)) as Quad;
    surround(cab, paint, out, shell, frame);
    surround(cab, black, out, frame, seal);
    surround(cab, black, out, seal, pane);
    panes.face(glass, out, ...pane);
  }
  // Windscreen, roof crown and rear glass follow the same stations as the side.
  const stations = roof.map(([z, y]) => {
    const right = cabEdge(z, y);
    return [v(-right.x, y, z), v(-59, y+2, z), v(59, y+2, z), right] as const;
  });
  for (let i = 1; i < stations.length; i++) {
    const a = stations[i-1]!, b = stations[i]!;
    if (i === 1 || i === stations.length-1) {
      const out = i === 1 ? front : rear;
      window([a[0], a[3], b[3], b[0]], out, i === 1 ? .022 : .06, i === 1 ? .028 : .076);
      for (const row of [a, b]) cab.face(paint, out, ...row);
    } else join(cab, paint, up, [...a], [...b]);
  }
  box(detail, trim, 0, 125, -33, 170, 10, 205);
  box(detail, trim, 0, 136, -110, 170, 11, 45);
  box(detail, black, 0, 190, 2, 148, 3, 99);
  box(detail, trim, 0, 128, 72, 179, 16, 2);

  // The spare sits low behind a full-height tailgate. The hoop,
  // diagonal tubes and crossbar rise above the bed rails.
  // Cut the bed floor around the rear tubs so it clears the dampers.
  box(body, trim, 0, 76, 169, 112, 7, 184);
  box(kit, trim, 0, 105, 78, 178, 56, 5);
  for (const s of sides) {
    box(kit, trim, s*83, 125, 169, 12, 19, 184);
    box(kit, black, s*84, 137, 170, 13, 3, 190);
    for (const [z, length] of [[85, 16], [240, 42]] as const) {
      box(body, trim, s*72.5, 76, z, 33, 7, length);
      box(kit, trim, s*83, 97, z, 12, 40, length);
    }
    box(detail, black, s*55, 102, 156, 2, 40, 126);
    box(detail, black, s*68, 118, 156, 24, 8, 126);
    const top = v(s*71, 189, 84);
    tube(detail, trim, v(s*69, 78, 88), top, 4);
    tube(detail, steel, top, v(s*65, 115, 218), 4);
    tube(detail, trim, top, v(-s*51, 80, 94), 3);
    tube(detail, trim, v(s*65, 119, 133), v(s*69, 162, 133), 3.5);
    tube(detail, trim, top, v(s*60, 200, 84), 4);
    tube(detail, steel, v(s*65, 119, 207), v(s*49, 84, 246), 4);
    tube(detail, steel, v(s*52, 80, 172), v(s*52, 133, 139), 4);
    tube(detail, black, v(s*51, 80, 103), v(s*61, 143, 115), 8);
    tube(detail, alloy, v(s*51, 82, 103), v(s*57, 118, 110), 8.5);
    box(detail, amber, s*50, 184, 88, 10, 4, 3);
  }
  tube(detail, trim, v(-61, 200, 84), v(61, 200, 84), 4);
  tube(detail, steel, v(-52, 133, 139), v(52, 133, 139), 4);
  tube(detail, trim, v(-70, 184, 84), v(70, 184, 84), 3);
  box(detail, black, 0, 184, 86, 85, 7, 7);
  box(detail, red, 0, 184, 90, 44, 3, 1);
  for (const x of [-42, -16, 16, 42]) {
    box(detail, black, x, 203, 84, 7, 8, 8);
    drivingLamp(x, 212, 84, 10);
  }

  // Chamfer the grille and bury the lamp stacks behind the leading edge.
  box(body, paint, 0, 103, nose+2, 184, 56, 4);
  const grille: Profile = [[-46, 130], [46, 130], [56, 121], [59, 87], [51, 77],
    [-51, 77], [-59, 87], [-56, 121]];
  const rim = (z: number, k: number) => grille.map(([x, y]) => v(x*k, 103+(y-103)*k, z));
  join(kit, trim, front, rim(nose, 1.07), rim(-272, 1.01), true);
  join(detail, steel, front, rim(-272, 1.01), rim(-272, .96), true);
  join(detail, black, front, rim(-272, .96), rim(-265, .89), true);
  detail.face(black, front, ...rim(-265, .89));
  for (let y = 84; y < 122; y += 5) {
    const half = y < 88 || y > 118 ? 44 : 48;
    box(detail, trim, 0, y, -266, half*2, 1.2, 1.5);
    for (let x = -42; x < half; x += 9) {
      detail.face(trim, front, v(x, y, -266), v(x+1.4, y, -266), v(x+4, y+5, -266), v(x+2.6, y+5, -266));
    }
  }
  for (const x of [-24, 0, 24]) box(detail, amber, x, 124, -269, 7, 2.4, 2);
  // A continuous guard follows the hood, then returns beside each lamp.
  // The two inboard uprights land on the winch cradle.
  tube(detail, graphite, v(-52, 130, -273), v(52, 130, -273), 3.6);
  tube(detail, steel, v(-52, 132, -275.6), v(52, 132, -275.6), .65);
  for (const s of sides) {
    const face = (x: number, y: number, z: number) => v(s*x, y, z);
    const guard = [face(50, 130, -273), face(87, 130, -271), face(94, 127, -270),
      face(98, 120, -268), face(98, 91, -265), face(86, 73, -259)];
    for (let i = 1; i < guard.length; i++) tube(detail, graphite, guard[i-1]!, guard[i]!, 3.6);
    tube(detail, steel, face(53, 132, -275.6), face(87, 132, -273.6), .65);
    tube(detail, steel, face(96, 120, -270), face(96, 91, -267), .7);
    box(detail, trim, s*86, 76, -259, 11, 6, 11);
    tube(detail, graphite, face(51, 65, -274), face(51, 132, -273), 4.5);
    box(detail, trim, s*51, 77, -273, 12, 14, 11);
    box(detail, steel, s*51, 77, -278.7, 7, 7, .8);
    box(detail, black, s*51, 77, -279.2, 3, 3, .5);

    // Smoked housings behind the rails. Leave the contour open towards
    // the grille so the two projector lenses read inside each bracket.
    const lens = (mat: Stock, depth: number, path: Profile) =>
      panel(detail, mat, front, (x, y) => face(x, y, -depth+(x-56)*.07), path);
    lens(black, 268, [[53, 126], [92, 126], [92, 112], [86, 104], [86, 77], [53, 77]]);
    lens(steel, 269, [[57, 116], [83, 116], [76, 106], [57, 106]]);
    lens(trim, 269.5, [[57, 114], [79, 114], [75, 108], [57, 108]]);
    lens(trim, 269, [[57, 100], [75, 100], [75, 88], [57, 88]]);
    for (const y of [94, 111]) {
      box(detail, black, s*68, y, -269, 13, 8, 2);
      box(detail, reflector, s*68, y, -270, 10, 5, 1);
      box(detail, white, s*68, y+1, -271, 7, 2, 1);
      box(detail, light, s*67, y+1, -271.6, 4, 1.4, .5);
    }
    lens(light, 271, [[56, 124], [90, 124], [90, 114], [82, 105], [82, 80], [59, 80],
      [59, 85], [77, 85], [77, 107], [85, 116], [85, 119], [56, 119]]);
    const marker = (mat: Stock, x: number, shape: Profile) =>
      panel(detail, mat, v(s, 0, 0), (z, y) => v(s*x, y, z), shape);
    marker(black, 92.4, [[-266, 126], [-249, 126], [-249, 114], [-258, 104], [-266, 104]]);
    marker(amber, 92.8, [[-265, 122], [-252, 122], [-252, 118], [-265, 112]]);
  }

  // Fold a return at each corner and bevel both edges of the steel beam.
  for (const dir of sides) {
    const fore = dir < 0;
    const band = (depth: number, y: number, w: number, corner: number, lift: number) =>
      [v(-97, y+lift, dir*corner), v(-w, y, dir*depth), v(w, y, dir*depth), v(97, y+lift, dir*corner)];
    const rows = fore ? [
      band(262, 43, 62, 242, 11), band(272, 49, 74, 243, 10),
      band(272, 74, 81, 242, 2), band(266, 79, 82, 242, 1),
    ] : [
      band(266, 54, 67, 230, 6), band(274, 59, 78, 230, 2),
      band(274, 72, 83, 230, 0), band(268, 77, 84, 230, 0),
    ];
    const out = v(0, 0, dir);
    for (let i = 1; i < rows.length; i++) join(kit, i === 3 ? steel : trim, out, rows[i-1]!, rows[i]!);
    kit.face(trim, up, ...rows[3]!);
    kit.face(black, down, ...rows[0]!);
  }
  for (const s of sides) {
    const cheek = (x: number, y: number) => v(s*x, y, -272.5);
    panel(detail, graphite, front, cheek, [[48, 73], [80, 73], [75, 55], [47, 49]]);
    drivingLamp(s*65, 63, -275, 8.5);
    box(detail, steel, s*65, 63, -278, 7, 2, 1);
    box(detail, alloy, s*76, 69, -273, 6, 2, 1);
    box(detail, trim, s*44, 64, -274, 9, 29, 8);
  }
  // Bash plate and its three slots follow the same inclined plane.
  const plate = (x: number, y: number) => v(x, y, -272+(49-y)*1.6);
  const slot = (x: number): Profile => [[x-8, 36], [x, 43], [x+8, 43], [x, 36]];
  panel(kit, alloy, v(0, -1, -1), plate, [[-50, 49], [50, 49], [38, 31], [-38, 31]],
    [-21, 0, 21].map(slot));
  for (const x of [-21, 0, 21]) panel(detail, black, front, (u,y) => plate(u,y).add(rear), slot(x));
  box(detail, black, 0, 63, -273, 77, 22, 3);
  tube(detail, steel, v(-19, 65, -274), v(19, 65, -274), 5);
  for (let x = -17; x <= 17; x += 4) box(detail, trim, x, 65, -277, 1.5, 8, 4);
  box(detail, alloy, 0, 59, -278, 31, 7, 3);
  box(detail, black, 0, 59, -279, 26, 3, 1);

  // Recessed tailgate with tall corner lamps and a continuous bed cap.
  box(kit, trim, 0, 104, 259, 179, 60, 8);
  box(kit, black, 0, 137, 260, 180, 3, 11);
  box(body, paint, 0, 105, tail-1, 184, 60, 2);
  box(detail, black, 0, 105, 265.4, 146, 60, 1);
  const stamp: Profile = [[-71, 134], [71, 134], [71, 80], [67, 76], [-67, 76], [-71, 80]];
  const recess: Profile = [[-65, 116], [65, 116], [63, 91], [58, 86], [-58, 86], [-63, 91]];
  const gate = (shape: Profile, z: number) => shape.map(([x,y]) => v(x, y, z));
  join(body, paint, rear, gate(stamp, 268), gate(recess, 268), true);
  join(body, paint, rear, gate(recess, 268), gate(recess.map(([x,y]) => [x*.94, 101+(y-101)*.77]), 266.5), true);
  body.face(paint, rear, ...gate(recess, 266.4));
  body.face(paint, up, v(-71, 134, 268), v(71, 134, 268), v(71, 136, 264), v(-71, 136, 264));
  box(detail, trim, 0, 127, 269, 35, 10, 3);
  box(detail, steel, 0, 129, 271, 24, 2, 1);
  box(detail, black, 0, 65, 275, 42, 16, 5);
  box(detail, graphite, 0, 65, 278, 34, 11, 3);
  for (const s of sides) {
    // Each blade folds around the bed corner. The dogleg follows the
    // shoulder press and the clear reverse lamp breaks the inner return.
    const lens = (mat: Stock, z: number, points: Profile) =>
      panel(detail, mat, rear, (x, y) => v(s*x, y, z), points);
    lens(black, 269, [[69, 134], [93, 134], [93, 78], [69, 78]]);
    lens(garnet, 269.5, [[71, 131], [91, 131], [91, 81], [71, 81]]);
    lens(red, 270, [[71, 131], [93, 131], [93, 119], [88, 112], [88, 81], [71, 81],
      [71, 85], [84, 85], [84, 114], [90, 121], [90, 127], [71, 127]]);
    lens(red, 270, [[71, 128], [74, 128], [74, 120], [78, 115], [78, 84], [75, 84], [75, 114], [71, 119]]);
    box(detail, white, s*74, 106, 271, 8, 4, 1);
    const around = (mat: Stock, x: number, points: Profile) =>
      panel(detail, mat, v(s, 0, 0), (z, y) => v(s*x, y, z), points);
    around(black, 93, [[244, 134], [269, 134], [269, 78], [252, 78], [252, 111], [244, 119]]);
    around(red, 93.4, [[246, 131], [270, 131], [270, 127], [250, 127], [250, 120], [257, 113],
      [257, 85], [270, 85], [270, 81], [253, 81], [253, 111], [246, 118]]);
    const apron = (x: number, y: number) => v(s*x, y, 275);
    panel(detail, graphite, rear, apron, [[40, 73], [78, 73], [75, 58], [47, 58]]);
    panel(detail, black, rear, (x, y) => v(s*x, y, 275.5), [[45, 70], [72, 70], [70, 63], [49, 63]]);
    box(detail, red, s*60, 67, 276, 17, 3, 1);
    for (const dir of sides) {
      const eye = (x: number, y: number) => v(s*x, y, dir*276);
      box(detail, graphite, s*32, 66, dir*275, 15, 7, 7);
      const loop = [eye(27, 66), eye(27, 57), eye(30, 54), eye(34, 54), eye(37, 57), eye(37, 66)];
      for (let i = 1; i < loop.length; i++) tube(detail, webbing, loop[i-1]!, loop[i]!, 2);
    }
    tube(detail, trim, v(s*53, 44, 215), v(s*53, 44, 253), 5);
    tube(detail, steel, v(s*53, 44, 253), v(s*53, 44, 267), 6);
    tube(detail, trim, v(s*53, 46, 253), v(s*53, 61, 253), 3);
    for (let i = 0; i < 8; i++) {
      const tip = (k: number, r: number) => v(s*53+r*Math.cos(k*Math.PI/4), 44+r*Math.sin(k*Math.PI/4), 267);
      detail.face(alloy, rear, tip(i, 6), tip(i+1, 6), tip(i+1, 4.5), tip(i, 4.5));
      detail.face(black, rear, tip(i, 4.5), tip(i+1, 4.5), v(s*53, 44, 264));
    }
  }
  for (const z of axles) {
    // The shafts rise inboard from the hubs to the differential.
    for (const s of sides) {
      tube(runningGear, trim, v(s*78, radius, z), v(s*8, radius+10, z), 5);
      const inboard = z < 0 ? 1 : -1;
      tube(runningGear, trim, v(s*48, radius+4, z), v(s*42, 59+lift, z+inboard*76), 3.5);
    }
    box(runningGear, trim, 0, radius+10, z, 28, 22, 24);
  }

  // The spare uses the same tread and beadlock as the four animated wheels.
  function wheel(batch: Panels, center: Point, axis: Point) {
    const radial = (t: number) => axis.y
      ? v(Math.cos(t), -axis.z*Math.sin(t), axis.y*Math.sin(t))
      : v(0, Math.cos(t), Math.sin(t));
    const at = (depth: number, r: number, t: number) =>
      center.clone().addScaledVector(axis, (22-depth)*.87).addScaledVector(radial(t), r);
    const carcass = radius - 2;
    const bands = [
      [44, 0, black], [44, carcass-8, rubber], [39, carcass, rubber], [5, carcass, rubber], [0, carcass-8, rubber],
      [0, 29, rubber], [1, 26, black], [.5, 20, alloy], [5, 18, steel], [8, 0, black],
    ] as const;
    const step = Math.PI / 12;
    for (let i = 0; i < 24; i++) {
      const a = i * step, b = a + step, mid = (a+b)/2;
      for (let j = 1; j < bands.length; j++) {
        const [da, ra] = bands[j-1]!, [db, rb, mat] = bands[j]!;
        const normal = radial(mid).addScaledVector(axis, j < 3 ? -1 : j === 3 ? 0 : 1);
        batch.face(mat, normal, at(da, ra, a), at(da, ra, b), at(db, rb, b), at(db, rb, a));
      }
      // Stagger the tread blocks on either side of the centre groove.
      for (const outer of [true, false]) {
        const lo = outer ? 4 : 23, hi = outer ? 21 : 40;
        const start = outer ? a : a+.065, end = start+.16;
        const lug = (d: number, t: number, r: number) => at(d, r, t + (outer ? d-lo : hi-d)*.005);
        batch.face(rubber, radial(mid), lug(lo, start, radius), lug(hi, start, radius),
          lug(hi, end, radius), lug(lo, end, radius));
        for (const d of [lo, hi]) batch.face(rubber, axis.clone().multiplyScalar(d === lo ? 1 : -1),
          lug(d, start, carcass-2), lug(d, end, carcass-2), lug(d, end, radius), lug(d, start, radius));
        for (const t of [start, end]) batch.face(black, radial(t + (t === start ? -1 : 1)*Math.PI/2),
          lug(lo, t, carcass-2), lug(hi, t, carcass-2), lug(hi, t, radius), lug(lo, t, radius));
      }
      batch.face(trim, axis, at(0, 22, a-.045), at(0, 24, a-.045), at(0, 24, a+.045), at(0, 22, a+.045));
      if (i%3 === 0) batch.face(trim, axis, at(2, 5, a-.32), at(2, 5, a+.32), at(4, 19, a+.1), at(4, 19, a-.1));
      batch.face(steel, axis, at(1, 0, a), at(1, 7, a), at(1, 7, b));
      batch.face(trim, axis, at(0, 0, a), at(0, 4, a), at(0, 4, b));
    }
  }
  wheel(detail, v(0, 117, 196), v(0, .96, .28));
  for (const s of sides) {
    const a = v(-35, 137+s*9, 201-s*32), b = v(35, 137-s*9, 201+s*32);
    tube(detail, trim, a, b, 2);
    for (const end of [a, b]) {
      const high = end.z < 200;
      const anchor = v(Math.sign(end.x)*(high ? 52 : 49), high ? 133 : 84, high ? 139 : 246);
      tube(detail, trim, end, anchor, 2);
      const buckle = end.clone().lerp(anchor, .62);
      box(detail, steel, buckle.x, buckle.y, buckle.z, 7, 5, 6);
    }
  }
  add(body, 'folded-chassis', true, lift);
  add(cab, 'folded-cabin', true, lift);
  add(panes, 'truck-glazing', false, lift);
  add(kit, 'truck-trim', true, lift);
  add(detail, 'truck-details', false, lift);
  add(runningGear, 'live-axles');
  for (const s of sides) for (const z of axles) {
    const tire = new Panels();
    wheel(tire, v(s*87, radius, z), v(s, 0, 0));
    add(tire, 'tire');
  }
  return group;
}
