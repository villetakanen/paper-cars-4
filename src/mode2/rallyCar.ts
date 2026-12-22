import * as THREE from 'three';
import { Panels, stock, box, tube, surround, bucket, panel, type Profile } from './carPanels.js';

// Centimetres, nose towards -Z. A compact three-door with box flares over
// separate wheel tubs. The two axles are 2.34 m apart.
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), front = v(0, 0, -1), rear = v(0, 0, 1);
const sides = [-1, 1], axles = [-117, 117], radius = 33.5;
const nose = -185, cowl = -67, tail = 185;
const deck = (z: number) => 87 + Math.min(z - cowl, 0) * 10 / (cowl - nose);
type Quad = [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

export function createRallyCar(color: number, width: number, length: number, height: number) {
  const car = new THREE.Group();
  car.name = 'paper-car-rally';
  const scale = v(width / 170, height / 145, length / 390);
  const paint = stock('player paint', color);
  paint.userData.carEnamel = true;
  const glass = stock('smoked glazing', 0x233d61);
  glass.userData.cabinGlass = true;
  glass.transparent = true;
  glass.opacity = .76;
  glass.depthWrite = false;
  const black = stock('seals and recesses', 0x101320);
  const trim = stock('graphite trim', 0x303443);
  const rubber = stock('gravel tyre', 0x20212c);
  const metal = stock('brushed aluminium', 0xa2a8b5);
  const ivory = stock('ivory enamel', 0xf6ebd0);
  const red = stock('crimson lens', 0xde1120, 'glow');
  const amber = stock('amber lens', 0xff8c17);
  const clear = stock('prismatic glass', 0xd7d8d6);
  const beam = stock('headlamp filament', 0xffecc4, 'glow');
  const blade = stock('hatch louvres', 0x191c29);
  const body = new Panels(), cab = new Panels(), windows = new Panels();
  const trimParts = new Panels(), wing = new Panels();
  function add(batch: Panels, name: string, ink = false) {
    const mesh = batch.mesh(name, scale);
    if (!ink) mesh.userData.noHull = mesh.userData.noCreases = true;
    car.add(mesh);
  }

  // The bonnet and the rear clamshell share a narrow rolled shoulder.
  box(body, black, 0, 50, 0, 103, 48, 368);
  box(body, black, 0, 81, 57, 143, 3, 244);
  for (const s of sides) {
    const out = v(s, 0, 0);
    const skin = (z: number, y: number) => v(s * 77, y, z);
    const edge = (z: number) => v(s * 71, deck(z), z);
    const belt = (z: number) => skin(z, deck(z) - 3);
    for (const [a, b] of [[nose, cowl], [cowl, tail]] as const) {
      body.face(paint, out, belt(a), belt(b), edge(b), edge(a));
    }
    body.face(paint, up, edge(nose), edge(cowl), v(0, 87, cowl), v(0, 77, nose));
    // Cut openings into the side skin, then fold out a squared shoulder
    // and return the round lip all the way to the black inner tub.
    const rearQuarter = 67;
    body.face(paint, out, skin(cowl, 26), skin(rearQuarter, 26), belt(rearQuarter), belt(cowl));
    body.face(black, v(0, -1, 0), skin(-79, 26), skin(79, 26), v(s*51, 26, 79), v(s*51, 26, -79));
    for (const axle of axles) {
      const start = axle < 0 ? nose : rearQuarter, end = axle < 0 ? cowl : tail;
      const flank: [number, number][] = [[start, deck(start)-3], [start, 26]];
      const shoulder: Profile = [[-49, 26], [-49, 47], [-47, 64], [-43, 72], [-34, 75],
        [0, 75], [34, 75], [43, 72], [47, 64], [49, 47], [49, 26]];
      const opening: Profile = [[-38, 26], [-37.5, 41], [-33, 53], [-24, 64], [-13, 70],
        [0, 72], [13, 70], [24, 64], [33, 53], [37.5, 41], [38, 26]];
      const outer = shoulder.map(([dz, y]) => {
        flank.push([axle + dz, y]);
        return skin(axle + dz, y);
      });
      const lip = opening.map(([dz, y]) => v(s * 85, y, axle + dz));
      flank.push([end, 26], [end, deck(end)-3]);
      panel(body, paint, out, skin, flank);
      // Parallel edges keep each pressing planar above the round wheel cut.
      const ridge = shoulder.map(([dz, y]) => v(s * 85, y === 26 ? y : 60 + (y-60)*.88, axle + dz*.88));
      const tub = lip.map(p => p.clone().setX(s * 51));
      for (let i = 1; i < lip.length; i++) {
        const a = i - 1;
        body.face(paint, out, outer[a]!, outer[i]!, ridge[i]!, ridge[a]!);
        body.face(paint, out, ridge[a]!, ridge[i]!, lip[i]!, lip[a]!);
        const inward = v(0, radius, axle).sub(lip[i]!);
        body.face(black, inward, lip[a]!, lip[i]!, tub[i]!, tub[a]!);
      }
      const flap = (x: number, y: number) => v(s * x, y, axle + 39 + (26 - y) * .19);
      for (const face of [front, rear]) {
        trimParts.face(trim, face, flap(56, 35), flap(84, 35), flap(85, 6), flap(58, 6));
      }
    }
    box(trimParts, trim, s * 71, 24, 0, 15, 7, 146);
    box(trimParts, black, s * 77.5, 46, 0, 1.6, 3, 138);
    for (const z of [-65, 38]) box(trimParts, black, s * 77.1, 55, z, .45, 58, .68);
    box(trimParts, black, s * 77.7, 76, 29, 1.8, 3.4, 12);
    box(trimParts, trim, s * 78.6, 76.6, 29, .45, 1, 10);
    box(trimParts, black, s * 77.2, 65, -175, .8, 4.5, 9);
    box(trimParts, amber, s * 77.8, 65, -175, .8, 3.1, 7.6);

    const bonnet = (x: number, z: number) => v(s * x, deck(z) + .32, z);
    for (const z of [-143, -137, -131, -77]) {
      const inner = z === -77 ? 3 : 29;
      trimParts.face(black, up, bonnet(inner, z), bonnet(53, z), bonnet(53, z+3), bonnet(inner, z+3));
      trimParts.face(trim, up, bonnet(inner, z+3), bonnet(53, z+3), bonnet(53, z+2).add(up), bonnet(inner, z+2).add(up));
    }

    // One long door, a separate quarter light and a deeply slatted inlet.
    const side = (z: number, y: number, offset = 0) => v(s * (71 - (y - 87) * .2 + offset), y, z);
    const frame: Profile = [[cowl, 87], [-15, 137], [103, 137], [tail, 87]];
    const door: Profile = [[-59, 89], [-14, 134], [42, 134], [37, 89]];
    const quarter: Profile = [[43, 89], [48, 134], [94, 134], [87, 89]];
    const vent: Profile = [[87, 89], [94, 134], [99, 134], [125, 108], [123, 89]];
    panel(cab, paint, out, side, frame, [door, [...quarter.slice(0, 3), ...vent.slice(2)]]);
    for (const path of [door, quarter]) {
      const rim = path.map(([z, y]) => side(z, y)) as Quad;
      const centre = rim.reduce((a, b) => a.add(b), v(0, 0, 0)).multiplyScalar(.25);
      const seal = rim.map(p => p.clone().lerp(centre, .085)) as Quad;
      const pane = seal.map(p => p.clone().addScaledVector(out, -.8)) as Quad;
      surround(cab, black, out, rim, seal);
      surround(cab, trim, out, seal, pane);
      windows.face(glass, out, ...pane);
    }
    panel(cab, black, out, side, vent);
    for (let y = 93; y <= 128; y += 5) {
      const a = 90 + (y - 90) * .155, b = Math.min(121, 229 - y);
      trimParts.face(trim, out, side(a, y, 1.2), side(b, y, 1.2), side(b, y+2, .3), side(a, y+2, .3));
    }
    tube(trimParts, trim, side(-52, 90), v(s * 78, 96, -50), 2);
    box(trimParts, black, s * 78, 98, -50, 14, 9, 6);
    box(trimParts, metal, s * 78, 98, -46.8, 11.6, 6.8, .45);
    // Seats and the diagonal visible through the hatch.
    box(trimParts, trim, s * 32, 94, 19, 37, 31, 10);
    box(trimParts, black, s * 32, 114, 20, 23, 14, 8);
    tube(trimParts, trim, v(s * 55, 85, 49), v(s * 52, 129, 55), 2);
    tube(trimParts, trim, v(s * 52, 129, 55), v(s * 56, 85, 146), 2);
  }
  tube(trimParts, metal, v(-52, 129, 55), v(54, 84, 104), 2.2);
  box(trimParts, black, 0, 85, -49, 127, 10, 23);
  cab.face(paint, up, v(-61, 137, -15), v(61, 137, -15), v(61, 137, 103), v(-61, 137, 103));
  for (const end of sides) {
    const isFront = end < 0, out = isFront ? front : rear;
    const screen = (x: number, t: number, offset = 0) =>
      v(x * (71 - t * 10), 87 + t * 50, (isFront ? cowl + 52*t : tail - 82*t) + end * offset);
    const rect = (w: number, low: number, high: number): Quad =>
      [screen(-w, low), screen(w, low), screen(w, high), screen(-w, high)];
    const gasket = rect(isFront ? .945 : .88, .04, .95);
    const pane = rect(isFront ? .91 : .84, .075, .915);
    surround(cab, paint, out, rect(1, 0, 1), gasket);
    surround(cab, black, out, gasket, pane);
    windows.face(glass, out, ...pane);
    if (!isFront) {
      for (const t of [.09, .16, .23, .30, .37]) {
        trimParts.face(blade, up, screen(-.84, t, 4), screen(.84, t, 4), screen(.84, t+.035, .4), screen(-.84, t+.035, .4));
        trimParts.face(black, rear, screen(-.84, t, 4), screen(.84, t, 4), screen(.84, t, .2), screen(-.84, t, .2));
      }
    }
  }
  // A shallow foil sits clear of the hatch, carried on two end plates.
  box(wing, paint, 0, 141, 107, 130, 3, 16);
  box(wing, black, 0, 139.5, 107, 130, 1, 16);
  for (const s of sides) {
    box(wing, trim, s * 60, 137, 103, 3, 9, 8);
    box(wing, trim, s * 65, 140, 107, 2, 10, 19);
  }
  tube(trimParts, black, v(0, 137, 29), v(0, 144, 36), .45);

  // Wrap the valances around the corners. The upper and lower folds run
  // through the chamfer so the bumper still reads in the side elevation.
  function bumper(end: number, levels: readonly [number, number, THREE.Material][]) {
    const row = (y: number, reach: number) => [
      v(-79, y, end * 163), v(-79, y, end * (reach - 6)), v(-73, y, end * reach),
      v(73, y, end * reach), v(79, y, end * (reach - 6)), v(79, y, end * 163),
    ];
    let prev = row(levels[0]![0], levels[0]![1]);
    for (const [y, z, mat] of levels.slice(1)) {
      const next = row(y, z);
      for (let i = 0; i < 5; i++) {
        const outward = v(Math.sign(i - 2), 0, end);
        body.face(mat, outward, prev[i]!, prev[i+1]!, next[i+1]!, next[i]!);
      }
      prev = next;
    }
  }
  bumper(-1, [[26, 190, black], [29, 190, trim], [44, 190, black], [46, 192, trim],
    [52, 192, paint], [54, 185, paint]]);
  bumper(1, [[26, 190, black], [33, 191, black], [37, 195, trim], [51, 195, trim],
    [53, 193, paint], [55, 185, paint]]);
  body.face(paint, front, v(-77, 26, nose), v(77, 26, nose), v(77, 74, nose), v(-77, 74, nose));
  body.face(paint, front, v(-77, 74, nose), v(77, 74, nose), v(71, 77, nose), v(-71, 77, nose));
  body.face(paint, rear, v(-77, 26, tail), v(77, 26, tail), v(77, 84, tail), v(-77, 84, tail));
  body.face(paint, rear, v(-77, 84, tail), v(77, 84, tail), v(71, 87, tail), v(-71, 87, tail));

  // Paired fixed optics in a single dark mask. The lower driving lamps
  // stand proud of the air dam on their own crossbar.
  box(trimParts, black, 0, 64, -185.7, 152, 20.8, 2.4);
  box(trimParts, trim, 0, 36, -190, 96, 3, 3);
  function lamp(x: number, y: number, z: number, r: number) {
    bucket(trimParts, x, y, z, r, [
      [1, .6, black], [1, -.28, trim], [.89, -.38, black], [.81, -.38, metal],
      [.76, -.28, trim], [.61, -.34, clear], [.27, -.39, ivory], [0, -.40, clear],
    ]);
    const glint = (dx: number, dy: number) => v(x+r*dx, y+r*dy, z-.41*r);
    trimParts.face(beam, front, glint(-.57, .15), glint(-.33, .45), glint(.39, .45), glint(.12, .15));
    trimParts.face(metal, front, glint(-.51, -.18), glint(.54, -.18), glint(.38, -.41), glint(-.32, -.41));
  }
  for (const s of sides) {
    const grille = (x: number, y: number) => v(s * x, y, -187.8);
    surround(trimParts, ivory, front,
      [grille(0, 55), grille(32, 55), grille(35, 73), grille(0, 73)],
      [grille(1, 56.6), grille(30.5, 56.6), grille(33, 71.4), grille(1, 71.4)]);
    for (const y of [59, 62, 65, 68]) box(trimParts, blade, s * 16, y, -187.2, 28, .5, .45);
    for (const x of [45, 65]) lamp(s * x, 64, -187, 9.2);
    // The lens highlight is the foremost point of the 3.90 m envelope.
    for (const x of [12, 35]) lamp(s * x, 36, -195 + .41 * 8.6, 8.6);
    box(trimParts, black, s * 65, 49, -192.2, 15, 6, 1);
    box(trimParts, amber, s * 65, 49, -193, 13, 4.8, 1);

    // Recessed red cells, amber wraparound, clear reversing prism.
    box(trimParts, black, s * 54, 67, 186, 46, 23, 3);
    box(trimParts, amber, s * 71, 67, 188, 9, 20, 1.8);
    box(trimParts, black, s * 77.2, 67, 181, 1, 22.8, 10);
    box(trimParts, amber, s * 77.8, 67, 182, .6, 19.8, 8);
    for (const x of [41, 57.5]) {
      box(trimParts, red, s * x, 70.5, 188, 15.2, 12.6, 2);
      box(trimParts, x === 41 ? clear : red, s * x, 60, 188, 15.2, 5.7, 2);
    }
  }
  box(trimParts, black, 0, 67, 185.6, 64, 23, 2);
  box(trimParts, trim, 0, 67, 186.9, 45, 16, 1.3);
  box(trimParts, ivory, 0, 67, 187.8, 42, 13.5, 1);
  for (const s of sides) box(trimParts, black, 18*s, 71, 188.5, 1.3, 1.3, .5);
  tube(trimParts, metal, v(-42, 24, 158), v(-42, 24, 194), 5.2);
  bucket(trimParts, -42, 24, 194, 5.2, [[0, 0, black], [.83, 0, black], [1, 0, metal]]);
  const tow = stock('red towing eye', 0xe43421);
  const loop = (a: number) => v(44 + 5*Math.cos(a), 25 + 5*Math.sin(a), 189);
  for (let i = 0; i < 12; i++) tube(trimParts, tow, loop(i*Math.PI/6), loop((i+1)*Math.PI/6), 1.3);
  box(trimParts, trim, 44, 31, 187, 4, 6, 6);

  add(body, 'folded-chassis', true);
  add(cab, 'folded-cabin', true);
  add(windows, 'rally-glazing');
  add(trimParts, 'rally-hardware');
  add(wing, 'wing', true);

  // The wheel is a single spinning mesh including the tyre, slotted disc
  // and recessed five-stud hub. Use the same radial scale in both axes.
  for (const s of sides) for (const axle of axles) {
    const wheel = new Panels();
    const out = v(s, 0, 0);
    const point = (x: number, r: number, a: number) =>
      v(s*x, radius + r*Math.cos(a), axle + r*Math.sin(a)*scale.y/scale.z);
    const ring: [number, number, THREE.Material][] = [
      [58, 0, black], [58, 30, rubber], [61, radius, rubber], [80, radius, rubber],
      [83, 30, rubber], [83, 23, rubber], [83.3, 22, ivory], [82.6, 21, metal],
      [82, 20, ivory], [81.6, 15, black], [82, 14, ivory], [82, 6, ivory],
      [81.6, 5, metal], [82, 3, ivory], [82, 0, black],
    ];
    for (let i = 0; i < 32; i++) {
      const a = i*Math.PI/16, b = (i+1)*Math.PI/16;
      for (let j = 1; j < ring.length; j++) {
        const [x0, r0] = ring[j-1]!, [x1, r1, mat] = ring[j]!;
        const normal = v(s*(r0-r1), (x1-x0)*Math.cos(a), (x1-x0)*Math.sin(a));
        wheel.face(mat, normal, point(x0, r0, a), point(x0, r0, b), point(x1, r1, b), point(x1, r1, a));
      }
      wheel.face(ivory, out, point(82.2, 14.8, a), point(82.2, 14.8, a+.06),
        point(82.2, 20.2, a+.06), point(82.2, 20.2, a));
    }
    for (let i = 0; i < 5; i++) {
      const stud = point(82.4, 8.4, i*2*Math.PI/5);
      const bolt = (a: number) => stud.clone().add(v(0, 1.5*Math.cos(a), 1.5*Math.sin(a)));
      for (let j = 0; j < 6; j++) wheel.face(black, out, stud, bolt(j*Math.PI/3), bolt((j+1)*Math.PI/3));
    }
    add(wheel, 'tire');
  }
  return car;
}
