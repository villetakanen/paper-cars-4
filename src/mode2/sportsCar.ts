import * as THREE from 'three';
import { Panels, stock } from './carPanels.js';

// Card pattern (nose at -Z), scaled to the car's width, length and height.
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), down = v(0, -1, 0), front = v(0, 0, -1), rear = v(0, 0, 1);
const mirror = (p: THREE.Vector3, side = -1) => v(p.x * side, p.y, p.z);
const mix = THREE.MathUtils.lerp;
type Quad = readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

// Side-elevation hardpoints measured from the front bumper, not the bonnet.
const Z = (fromNose: number) => (fromNose - .5) * 380;
// 2.40 m wheelbase in the 4.20 m envelope. Leave a little more nose
// ahead of the front wheel and keep the longer rear overhang.
const AXLES = [Z(.82 / 4.2), Z(3.22 / 4.2)] as const;
const COWL = Z(.32), ROOF_START = Z(.46), ROOF_END = Z(.69), QUARTER_END = Z(.88);
const HATCH = Z(.934), NOSE = -182, TAIL = 183;
const CROWN = .307 * 380, CONTACT = -1, RADIUS = 27.5, HUB = RADIUS + CONTACT, SILL = 18.5, WELL = 43;
const SIDE_BELT = 74, BELT_START = COWL - 42, ARC = 39, LIP = 32;
const lowerBands = [41.8, 45.4, 48] as const;

// Full at the shoulders, with one return towards the sill and another rolling
// over the fenders. The nose pinches in more than the cut-off hatch.
function halfWidth(z: number) {
  return 73.8 - Math.max(0, -150 - z) * 9.8 / 32 - Math.max(0, z - HATCH) * 6.8 / (TAIL - HATCH);
}
function deckY(z: number) {
  if (z < COWL) return mix(61, 82, (z - NOSE) / (COWL - NOSE));
  if (z <= HATCH) return 82;
  return mix(82, 72, (z - HATCH) / (TAIL - HATCH));
}
// Lower the outer skin, not just the sash. The bonnet and hatch screens
// retain their old central heights, with a folded return at either end.
function beltY(z: number) {
  if (z < COWL) return deckY(z) - 8 * THREE.MathUtils.smoothstep(z, BELT_START, COWL);
  return z <= HATCH ? SIDE_BELT : mix(SIDE_BELT, 72, (z - HATCH) / (TAIL - HATCH));
}
// Kick the floor up behind the rear tyres to meet the bumper's lower fold.
const rearFloor = AXLES[1] + ARC;
const floorY = (z: number) => mix(SILL, 26, THREE.MathUtils.smoothstep(z, rearFloor, TAIL));
const levels = (z: number) => [floorY(z), ...lowerBands, Math.min(deckY(z) - 8, beltY(z) - 5), beltY(z)];
function sidePoint(side: number, z: number, y: number) {
  const shoulderY = levels(z)[4]!;
  const setback = y > shoulderY ? (y - shoulderY) * .5
    : (shoulderY - y) * .075 + Math.max(0, lowerBands[0] - y) * .19;
  return v(side * (halfWidth(z) - setback), y, z);
}
function bonnet(z: number) {
  const edge = sidePoint(1, z, beltY(z));
  const fold = z < COWL ? 3.2 * Math.min(1, (COWL - z) / 34) : 0;
  const crease = v(edge.x - 2.8 * (deckY(z) - edge.y) / 8, deckY(z), z);
  const crown = v(edge.x - 12, deckY(z) + fold, z);
  // Two shallow press lines fan out from the pop-ups towards the windscreen.
  const t = THREE.MathUtils.clamp((z - NOSE) / (COWL - NOSE), 0, 1);
  const rib = v(mix(24, 39, t), crown.y + 1.4 * Math.sin(Math.PI * t), z);
  return { edge, crease, crown, rib };
}

// Paired arcs share segment angles. The outer arc cuts the sheet; the inner
// one folds into a dark wheel well, rather than painting an arch on the flank.
const arches = AXLES.map(z => Array.from({ length: 13 }, (_, i) => {
  const angle = mix(-Math.acos((SILL - HUB) / ARC), Math.acos((SILL - HUB) / ARC), i / 12);
  return { z: z + ARC * Math.sin(angle), y: Math.max(SILL, HUB + ARC * Math.cos(angle)), angle };
}));
function archSegment(z: number) {
  for (const arch of arches) {
    const i = arch.findIndex(point => point.z >= z);
    if (i > 0) return [arch[i - 1]!, arch[i]!] as const;
  }
  return undefined;
}
function openingY(z: number) {
  const segment = archSegment(z);
  if (!segment) return floorY(z);
  const [a, b] = segment;
  return mix(a.y, b.y, (z - a.z) / (b.z - a.z));
}
function flankCuts() {
  const cuts = [NOSE, -150, BELT_START, COWL - 34, COWL, rearFloor, HATCH, TAIL];
  for (const arch of arches) for (let i = 1; i < arch.length; i++) {
    const a = arch[i - 1]!, b = arch[i]!;
    cuts.push(a.z, b.z);
    // Split the paint and flare on the same edges, including where the
    // sloping bonnet shoulder dips below the crown of the front arch.
    const start = levels(a.z), end = levels(b.z);
    for (let j = 1; j < start.length; j++) {
      const da = start[j]! - a.y, db = end[j]! - b.y;
      if (da * db < 0) cuts.push(mix(a.z, b.z, da / (da - db)));
    }
  }
  return [...new Set(cuts)].sort((a, b) => a - b);
}

export function createSportsCar(color: number, width: number, length: number, height: number): THREE.Group {
  const scale = v(width / 150, height / (CROWN - CONTACT), length / 380);
  const group = new THREE.Group();
  group.name = 'paper-car-sports';
  const body = stock('player paint', color);
  body.userData.carEnamel = true;
  const trim = stock('black bumpers and belt trim', 0x17181c);
  const cavity = stock('rubber seals and recesses', 0x101219);
  const seams = stock('panel gaps', 0x3c3940);
  const glass = stock('smoked indigo glazing', 0x28436a);
  glass.userData.cabinGlass = true;
  glass.transparent = true;
  glass.opacity = .58;
  glass.depthWrite = false;
  const lining = stock('indigo cabin lining', 0x242b43);
  const upholstery = stock('slate upholstery', 0x424858);
  const lamp = stock('crimson lens', 0xea1023, 'glow');
  const reflector = stock('lower reflector', 0x9d1122, 'glow');
  const lensEdge = stock('smoked lens surround', 0x40172a);
  const reverse = stock('clear reverse lens', 0xc7c8ce);
  const signal = stock('amber corner lens', 0xe56b21);
  const bumper = stock('satin bumper rubber', 0x383c4b);
  const headlamp = stock('ivory pop-up lens', 0xffe6be, 'glow');
  const auxiliary = stock('warm auxiliary lens', 0xffbc53, 'glow');
  const parking = stock('parking light prism', 0xc3bbaa);
  const flare = stock('charcoal arch flares', 0x333641);
  const flap = stock('gravel mudflaps', 0x282733);
  const amber = stock('amber marker', 0xd98235);
  const plate = stock('plate enamel', 0xcac3b0);
  const decal = stock('club ochre', 0xb48f69);
  const alloy = stock('dark cast alloy', 0x737683);
  const machined = stock('machined rim lip', 0xb9bac2);
  const rubber = stock('tire tread', 0x17191e);
  const sidewall = stock('tire sidewall', 0x21232a);
  const chassis = new Panels(), cabin = new Panels(), details = new Panels(), bumpers = new Panels();
  const panes = new Panels(), interior = new Panels(), kit = new Panels();
  const finish = (panels: Panels, name: string) => panels.mesh(name, scale, CONTACT);

  const cuts = flankCuts();
  const stocks = [trim, body, trim, body, body];
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1]!, b = cuts[i]!;
    const ya = openingY(a), yb = openingY(b);
    const A = bonnet(a), B = bonnet(b);
    const underCabin = a >= COWL && b <= HATCH;
    if (b <= COWL) {
      chassis.face(body, up, mirror(A.rib), A.rib, B.rib, mirror(B.rib));
      for (const side of [-1, 1]) {
        chassis.face(body, up, mirror(A.rib, side), mirror(A.crown, side), mirror(B.crown, side), mirror(B.rib, side));
      }
    } else if (!underCabin) chassis.face(body, up, mirror(A.crown), A.crown, B.crown, mirror(B.crown));
    chassis.face(trim, down, v(-WELL, floorY(a), a), v(WELL, floorY(a), a),
      v(WELL, floorY(b), b), v(-WELL, floorY(b), b));
    const foldsA = levels(a), foldsB = levels(b);
    const segment = archSegment((a + b) / 2);
    for (const side of [-1, 1]) {
      const out = v(side, 0, 0);
      const s = (z: number, y: number) => sidePoint(side, z, y);
      if (!underCabin) {
        chassis.face(body, up, mirror(A.edge, side), mirror(B.edge, side), mirror(B.crease, side), mirror(A.crease, side));
        chassis.face(body, up, mirror(A.crease, side), mirror(B.crease, side), mirror(B.crown, side), mirror(A.crown, side));
      }
      for (const [j, mat] of stocks.entries()) {
        const hiA = foldsA[j + 1]!, hiB = foldsB[j + 1]!;
        if (segment && ya + yb >= hiA + hiB) continue;
        chassis.face(mat, out, s(a, Math.max(foldsA[j]!, ya)), s(b, Math.max(foldsB[j]!, yb)), s(b, hiB), s(a, hiA));
      }
      if (!segment) {
        chassis.face(trim, down, s(a, ya), s(b, yb), v(side * WELL, yb, b), v(side * WELL, ya, a));
        continue;
      }
      const innerArc = (z: number) => {
        const [p, q] = segment;
        const t = (z - p.z) / (q.z - p.z);
        const sin = mix(Math.sin(p.angle), Math.sin(q.angle), t);
        const cos = mix(Math.cos(p.angle), Math.cos(q.angle), t);
        const top = s(z, openingY(z));
        const lip = v(side * 75, HUB + LIP * cos, z - (ARC - LIP) * sin);
        const shoulder = top.clone().lerp(lip, .54);
        shoulder.x = 74.6 * side;
        return { lip, top, shoulder };
      };
      const p = innerArc(a), q = innerArc(b);
      const P = v(side * WELL, p.lip.y, p.lip.z), Q = v(side * WELL, q.lip.y, q.lip.z);
      chassis.face(body, out, p.top, q.top, q.shoulder, p.shoulder);
      chassis.face(flare, out, p.shoulder, q.shoulder, q.lip, p.lip);
      chassis.face(cavity, down, p.lip, q.lip, Q, P);
      chassis.face(cavity, out, P, Q, v(side * WELL, SILL, q.lip.z), v(side * WELL, SILL, p.lip.z));
    }
  }

  function ring(panels: Panels, mat: THREE.Material, out: THREE.Vector3, outer: Quad, inner: Quad) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      panels.face(mat, out, outer[i]!, outer[j]!, inner[j]!, inner[i]!);
    }
  }

  // Independent moulded bumpers wrap around tapered corners and sit proud of
  // the nose and tail. The return disappears into the black lower body.
  for (const z of [NOSE, TAIL]) {
    const isRear = z === TAIL;
    const out = isRear ? rear : front;
    const dir = out.z;
    const point = (side: number, y: number) => sidePoint(side, z, y);
    const rect = (x0: number, x1: number, y0: number, y1: number, depth = 0): Quad =>
      [v(x0, y0, z - dir * depth), v(x1, y0, z - dir * depth),
        v(x1, y1, z - dir * depth), v(x0, y1, z - dir * depth)];
    const high = isRear ? 45 : 43;
    const wrapZ = z - dir * (isRear ? 22 : 19);
    const bumperSection = (y: number, nose: number, inset: number) => {
      const half = [v(point(1, high).x + 1 - inset, y, nose), v(point(1, high).x + 7 - inset, y, z - dir * 5),
        v(sidePoint(1, wrapZ, y).x - .6, y, wrapZ)];
      return [...half.map(p => mirror(p)).reverse(), ...half];
    };
    const bands = isRear ? [
      bumperSection(floorY(z), 184, 5), bumperSection(30, 189, 1.5),
      bumperSection(39, 190, 0), bumperSection(41, 189, .5), bumperSection(high, 187, 1.5),
    ] : [
      bumperSection(31, -187, 2), bumperSection(33, -189.5, 1),
      bumperSection(39, -190, 0), bumperSection(40, -189, .5), bumperSection(high, -186, 1),
    ];
    const bandStock = [trim, bumper, flare, body];
    bumpers.face(trim, down, ...bands[0]!);
    bumpers.face(body, up, ...bands.at(-1)!);
    for (let i = 1; i < bands.length; i++) {
      const lower = bands[i - 1]!, upper = bands[i]!;
      for (let j = 0; j < upper.length - 1; j++) {
        const n = v(Math.sign(j - 2) * (j === 2 ? 0 : 1), 0, dir);
        bumpers.face(bandStock[i - 1]!, n, lower[j]!, lower[j + 1]!, upper[j + 1]!, upper[j]!);
      }
    }

    const bottom = isRear ? 46 : 47, top = isRear ? 64 : 57;
    const cap = (mat: THREE.Material, a: number, b: number) =>
      chassis.face(mat, out, point(-1, a), point(1, a), point(1, b), point(-1, b));
    const capBreaks = [...levels(z), bottom, top].sort((a, b) => a - b);
    const inner = isRear ? 22 : 29, outer = isRear ? 64 : 59;
    for (let i = 1; i < capBreaks.length; i++) {
      const a = capBreaks[i - 1]!, b = capBreaks[i]!;
      if (a < bottom || b > top) cap(b <= lowerBands[0] ? trim : body, a, b);
      else for (const side of [-1, 1]) {
        const cornerStock = !isRear && a >= 48 && b <= deckY(z) - 8 ? amber : trim;
        chassis.face(cornerStock, out, point(side, a), v(side * outer, a, z), v(side * outer, b, z), point(side, b));
      }
    }
    const { edge, crown } = bonnet(z);
    chassis.face(body, out, mirror(edge), edge, crown, mirror(crown));
    chassis.face(trim, out, ...rect(-inner, inner, bottom, top));
    for (const [left, right] of [[-outer, -inner], [inner, outer]] as const) {
      const inset = rect(left + 1.3, right - 1.3, bottom + 1.35, top - 1.35, isRear ? 1.8 : 1.3);
      ring(chassis, cavity, out, rect(left, right, bottom, top), inset);
      if (isRear) {
        // Two bright brake cells above a darker reflector strip. Leave the
        // reverse light inboard and carry the indicator around the corner.
        chassis.face(lensEdge, out, ...inset);
        const side = left < 0 ? -1 : 1;
        const lens = (a: number, b: number, lo: number, hi: number) => rect(side * a, side * b, lo, hi, 1.35);
        chassis.face(lamp, out, ...lens(24, 39, 53.3, 61.6));
        chassis.face(lamp, out, ...lens(40, 56, 53.3, 61.6));
        details.face(signal, out, ...lens(57, 62.5, 53.3, 61.6));
        details.face(reverse, out, ...lens(24, 30, 48, 52));
        details.face(reflector, out, ...lens(31, 56, 48, 52));
      } else {
        const side = left < 0 ? -1 : 1;
        chassis.face(cavity, out, ...inset);
        details.face(parking, out, ...rect(side * 33, side * 47, 49, 55, .7));
        details.face(amber, out, ...rect(side * 48, side * 57.7, 49, 55, .7));
        details.face(machined, out, ...rect(side * 33, side * 47, 53.8, 55, .45));
      }
    }
    if (isRear) {
      ring(details, bumper, out, rect(-16, 16, 47, 60, -.7), rect(-14, 14, 48, 59, -.35));
      details.face(plate, out, ...rect(-14, 14, 48, 59, -.35));
      for (const x of [-10, 10]) details.face(seams, out, ...rect(x - .7, x + .7, 56, 57.4, -.6));
      details.face(trim, out, ...rect(-9, 9, 67, 68.5, -.35));
    }
  }

  // A narrower, lightly crowned roof joins two raked screens. The side glass
  // follows the same sloped pillar plane, including a real paint-colour post.
  const A = bonnet(COWL).edge, D = bonnet(HATCH).edge;
  const EAVE = CROWN - 2.6;
  const cabinPoint = (z: number, y: number) => v(mix(A.x, 53.8, (y - SIDE_BELT) / (EAVE - SIDE_BELT)), y, z);
  const B = cabinPoint(ROOF_START, EAVE), C = cabinPoint(ROOF_END, EAVE);
  const b = v(36, CROWN, ROOF_START), c = v(36, CROWN, ROOF_END);
  cabin.face(body, up, mirror(b), b, c, mirror(c));
  for (const side of [-1, 1]) cabin.face(body, up, mirror(B, side), mirror(C, side), mirror(c, side), mirror(b, side));
  cabin.face(body, front, mirror(B), B, b, mirror(b));
  cabin.face(body, rear, mirror(C), C, c, mirror(c));

  function window(shell: Quad, sash: Quad, out: THREE.Vector3) {
    const center = sash.reduce((p, q) => p.add(q), v(0, 0, 0)).divideScalar(4);
    const inset = (p: THREE.Vector3) => p.clone().lerp(center, .065);
    const seal: Quad = [inset(sash[0]), inset(sash[1]), inset(sash[2]), inset(sash[3])];
    const recess = (p: THREE.Vector3) => p.clone().addScaledVector(out, -.48);
    const pane: Quad = [recess(seal[0]), recess(seal[1]), recess(seal[2]), recess(seal[3])];
    ring(cabin, body, out, shell, sash);
    ring(cabin, cavity, out, sash, seal);
    ring(cabin, cavity, out, seal, pane);
    panes.face(glass, out, ...pane);
  }
  function screen(shell: Quad, out: THREE.Vector3, bottom: number) {
    const [a, b, c, d] = shell;
    const at = (u: number, t: number) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), t);
    window(shell, [at(.044, bottom), at(.956, bottom), at(.954, .948), at(.046, .948)], out);
  }
  // A low side sill meets the higher scuttle and hatch through folded corner gussets.
  for (const [base, eave, normal] of [[A, B, front], [D, C, rear]] as const) {
    const { crease } = bonnet(base.z);
    screen([mirror(crease), crease, eave, mirror(eave)], normal, .065);
    for (const side of [-1, 1]) {
      cabin.face(body, v(side, 0, 0), mirror(base, side), mirror(crease, side), mirror(eave, side));
    }
  }
  // Park the rear wiper against the bottom of the sloping hatch.
  const hatchPoint = (x: number, t: number) => v(x, mix(82, EAVE, t) + .65, mix(HATCH, ROOF_END, t));
  details.face(trim, up, hatchPoint(-4, .012), hatchPoint(1, .012),
    hatchPoint(27, .164), hatchPoint(24, .174));
  details.face(cavity, up, hatchPoint(5, .15), hatchPoint(45, .186),
    hatchPoint(45, .207), hatchPoint(5, .171));

  // A dark parcel shelf and dash give the transparent panes a second plane
  // to look through to. Two folded seat backs rise above the low window line.
  interior.face(lining, up, v(-71, 72, COWL), v(71, 72, COWL), v(71, 72, HATCH), v(-71, 72, HATCH));
  interior.face(lining, up, v(-68, 82, COWL), v(68, 82, COWL), v(65, 78, -42), v(-65, 78, -42));
  interior.face(lining, up, v(-65, 76, 80), v(65, 76, 80), v(68, 82, HATCH), v(-68, 82, HATCH));
  interior.face(lining, down, mirror(B), B, C, mirror(C));
  for (const x of [-30, 30]) {
    const row = (y: number, half: number, z: number) => [v(x - half, y, z), v(x + half, y, z)] as const;
    const rows = [row(71, 21, 21), row(89, 19, 28), row(93, 14, 30),
      row(94, 8, 30), row(103, 9, 32), row(105, 7, 32)];
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = rows[i - 1]!, [d, c] = rows[i]!;
      interior.face(upholstery, front, a, b, c, d);
      interior.face(lining, rear, a, b, c, d);
    }
    for (const side of [-1, 1]) {
      const j = side < 0 ? 0 : 1;
      interior.face(upholstery, v(side, 0, 0), rows[0]![j], rows[1]![j], v(x + side * 16, 86, 15), v(x + side * 19, 72, 10));
    }
  }

  for (const side of [-1, 1]) {
    const out = v(side, 0, 0);
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): Quad =>
      [mirror(a, side), mirror(b, side), mirror(c, side), mirror(d, side)];
    const p = cabinPoint;
    const basePillar = p(Z(.64), SIDE_BELT), topPillar = p(Z(.61), EAVE);
    window(quad(A, basePillar, topPillar, B),
      quad(p(Z(.349), 76.1), p(Z(.634), 76.1), p(Z(.604), EAVE - 2.5), p(Z(.465), EAVE - 2.5)), out);
    window(quad(basePillar, D, C, topPillar),
      quad(p(Z(.646), 77), p(QUARTER_END + 3.8, 78.5), p(Z(.691), EAVE - 2.6), p(Z(.617), EAVE - 2.6)), out);

    const flank = (z: number, y: number) => {
      const p = sidePoint(side, z, y);
      p.x = side * Math.min(75, Math.abs(p.x) + .28);
      return p;
    };
    const mark = (mat: THREE.Material, z0: number, y0: number, z1: number, y1: number, slant = 0) =>
      details.face(mat, out, flank(z0, y0), flank(z1, y0), flank(z1 + slant, y1), flank(z0 + slant, y1));
    // Wrap the corner lens along a single fender plane. Its upper edge
    // follows the shoulder rather than cutting across the fold.
    const start = NOSE + .35, end = NOSE + 13;
    details.face(amber, out, flank(start, 48.6), flank(end, 48.6),
      flank(end, deckY(end) - 8.55), flank(start, deckY(start) - 8.55));
    // Fit the return to the sloping quarter with adjoining faces, so
    // the three lens colours stay separate at grazing angles.
    mark(cavity, HATCH, 46, TAIL, 47.5);
    mark(lensEdge, HATCH, 47.5, TAIL, 53.3);
    mark(lensEdge, HATCH, 53.3, TAIL - 11, 61.6);
    mark(signal, TAIL - 11, 53.3, TAIL, 61.6);
    mark(cavity, HATCH, 61.6, TAIL, 64);
    // Long door: blade-thin gaps at the folds, then the original small club mark.
    for (const z of [Z(.338), Z(.644)]) {
      const line = (y0: number, y1: number) => {
        const a = z + (SIDE_BELT - y0) * .10, b = z + (SIDE_BELT - y1) * .10;
        mark(seams, a, y0, a + .63, y1, b - a);
      };
      line(48, 69);
      line(69, SIDE_BELT);
    }
    mark(trim, 33, 65, 46, 68, -.8);
    for (const z of [-25, -21, -17]) mark(decal, z, 53, z + 2.2, 58, 2.2);
    mark(seams, -11.5, 53.6, 8, 57.8, 1.5);

    const mirrorFront = quad(v(66, 78, -58), v(72, 78, -57), v(74, 84, -54), v(65, 84, -55));
    const mirrorBack = quad(v(64, 77, -49), v(74, 77, -49), v(74, 85, -49), v(64, 85, -49));
    details.face(trim, front, ...mirrorFront);
    details.face(upholstery, rear, ...mirrorBack);
    for (const [i, normal] of [down, out, up, out.clone().negate()].entries()) {
      const j = (i + 1) % 4;
      details.face(trim, normal, mirrorFront[i]!, mirrorFront[j]!, mirrorBack[j]!, mirrorBack[i]!);
    }
  }

  // Fold a convex side profile across the car. Points are [z, y] in
  // counterclockwise order, starting at the lower leading edge.
  function fold(mat: THREE.Material, left: number, right: number, profile: [number, number][]) {
    const at = (x: number) => profile.map(([z, y]) => v(x, y, z));
    const a = at(left), b = at(right);
    kit.face(mat, v(-1, 0, 0), ...a);
    kit.face(mat, v(1, 0, 0), ...b);
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      const edge = a[j]!.clone().sub(a[i]!);
      kit.face(mat, v(0, -edge.z, edge.y), a[i]!, b[i]!, b[j]!, a[j]!);
    }
  }

  // The intake throat sits behind the rubbing strip. The lower edge
  // sweeps up at the corners and runs back into the front wheel openings.
  const mouth = (lo: number, hi: number, base: number, top: number, z: number): Quad =>
    [v(-lo, base, z), v(lo, base, z), v(hi, top, z), v(-hi, top, z)];
  const opening = mouth(27, 31, 18, 31, -187);
  const throat = mouth(25, 28, 20, 30, -183);
  ring(kit, flare, front, opening, throat);
  kit.face(cavity, front, ...throat);
  for (const y of [21, 24.5, 28]) {
    fold(alloy, -25, 25, [[-185, y], [-183, y], [-183, y + 1], [-185, y + .55]]);
  }
  for (const x of [-15, 15]) fold(trim, x - .8, x + .8, [[-185.5, 20], [-183, 20], [-183, 30], [-185.5, 30]]);
  fold(bumper, -55, 55, [[-190, 14], [-181, 15], [-187, 18], [-190, 16]]);
  // Upper grille with separate leading edges on its two louvres.
  for (const y of [49, 53]) fold(alloy, -28, 28, [[-184, y], [-182, y], [-182, y + 1.4], [-184, y + .65]]);
  for (const side of [-1, 1]) {
    const corner = (x: number, y: number, z: number) => v(side * x, y, z);
    const out = v(side, 0, -.5);
    const cheek = [corner(27, 18, -187), corner(55, 18, -187), corner(65, 20, -179), corner(68, 22, -158)];
    const top = [corner(31, 31, -187), corner(61, 31, -187), corner(68, 31, -177), corner(70, 31, -163)];
    for (let j = 0; j < 3; j++) {
      const normal = j === 0 ? front : out;
      kit.face(trim, normal, cheek[j]!, cheek[j + 1]!, top[j + 1]!, top[j]!);
    }
    const blade = [corner(55, 14, -190), corner(67, 16, -180), corner(69, 19, -158)];
    for (let j = 0; j < 2; j++) {
      const a = blade[j]!, b = blade[j + 1]!;
      const c = b.clone().addScaledVector(up, 2), d = a.clone().addScaledVector(up, 2);
      kit.face(bumper, out, a, b, c, d);
      kit.face(flare, up, d, c, cheek[j + 2]!, cheek[j + 1]!);
    }
    // Recess each driving light into a chamfered bezel, slightly inboard
    // of the bumper corner, with a slim dark gasket and a metal reflector.
    const bezel = (half: number, lo: number, hi: number, z: number): Quad => [
      corner(42 - half + 1, lo, z), corner(42 + half - 1, lo, z),
      corner(42 + half, hi, z), corner(42 - half, hi, z),
    ];
    const base = bezel(11.5, 18, 31, -187);
    const rim = bezel(10.5, 18.8, 30.5, -189.6);
    const gasket = bezel(9, 19.8, 29.5, -189.6);
    const fog = bezel(8, 20.5, 29, -188.5);
    ring(kit, bumper, front, base, rim);
    ring(kit, cavity, front, rim, gasket);
    ring(kit, machined, front, gasket, fog);
    kit.face(auxiliary, front, ...fog);
    const x = side * 42;
    const lens = (half: number, lo: number, hi: number, z: number): Quad =>
      [v(x - half, lo, z), v(x + half, lo, z), v(x + half, hi, z), v(x - half, hi, z)];
    // Hinge at the bonnet, with a folded lid overhanging the inset lamp.
    fold(cavity, x - 13, x + 13, [[-178, 62], [-150, 68], [-150, 71], [-178, 84]]);
    fold(body, x - 14, x + 14, [[-180, 84], [-150, 70], [-149, 72], [-180, 86]]);
    const surround = lens(12, 65.5, 83, -178.2);
    const seal = lens(11, 66.5, 82, -179.7);
    const glassFace = lens(9.5, 68.5, 80, -178.7);
    ring(kit, bumper, front, surround, seal);
    ring(kit, alloy, front, seal, glassFace);
    kit.face(headlamp, front, ...glassFace);
    // Narrow cooling slots on the outside wall of the folded lamp bucket.
    for (const z of [-175, -171, -167]) {
      const edge = (z: number, y: number) => corner(55.2, y, z);
      const h = 80 - (z + 175) * .5;
      details.face(flare, out, edge(z, 69), edge(z + 1.5, 69), edge(z + 1.5, h), edge(z, h));
    }

    // Flat rubber guards trail the wheel openings, clear of the tread.
    for (const axle of AXLES) {
      const z = axle + LIP + 1;
      const center = side * 59;
      fold(flap, center - 13, center + 13, [[z + 4, 6], [z + 5, 6], [z + 1, 34], [z, 34]]);
    }
    // Two swept uprights bolt to the hatch below the glass.
    const post = side * 43;
    fold(trim, post - 3, post + 3, [[166, 79], [179, 73], [179, 76], [166, 82]]);
    fold(bumper, post - 1.4, post + 1.4, [[168, 79], [175, 76], [181, 93], [176, 93]]);
    const tip = side * 66;
    fold(trim, tip - .9, tip + .9, [[168, 90], [188, 92], [188, 98], [171, 96]]);
  }
  fold(bumper, -66, 66, [[168, 91], [187, 94], [187, 96], [170, 94]]);

  // Short rolled exhaust tip under the bumper, visible at low chase height.
  const pipe = (i: number, radius: number, z: number) => {
    const angle = i * Math.PI / 5;
    return v(-38 + radius * Math.cos(angle), 20 + radius * Math.sin(angle), z);
  };
  for (let i = 0; i < 10; i++) {
    const a = pipe(i, 5, 189), b = pipe(i + 1, 5, 189);
    details.face(alloy, a.clone().sub(v(-38, 20, 189)), a, b, pipe(i + 1, 5, 160), pipe(i, 5, 160));
    details.face(machined, rear, a, b, pipe(i + 1, 3.8, 189), pipe(i, 3.8, 189));
    details.face(cavity, rear, pipe(i, 3.8, 189), pipe(i + 1, 3.8, 189), v(-38, 20, 187));
  }
  const dress = finish(details, 'sports-panel-details');
  dress.userData.noHull = true;
  dress.userData.noCreases = true;
  const windows = finish(panes, 'sports-glazing'), seats = finish(interior, 'sports-interior');
  for (const piece of [windows, seats]) {
    piece.userData.noHull = true;
    piece.userData.noCreases = true;
  }
  group.add(finish(chassis, 'folded-chassis'), finish(cabin, 'folded-cabin'), finish(bumpers, 'sports-wrap-bumpers'),
    finish(kit, 'sports-gravel-kit'), windows, seats, dress);

  // A turned rim around a recessed eight-spoke centre. Depth runs inwards
  // from the tyre face, so the polished lip stays tucked under the flare.
  for (const side of [-1, 1]) for (const z of AXLES) {
    const wheel = new Panels();
    const out = v(side, 0, 0);
    const p = (depth: number, r: number, theta: number) =>
      v(side * (72 - depth), HUB + RADIUS * r * Math.cos(theta), z + RADIUS * r * Math.sin(theta) * scale.y / scale.z);
    const rings = [
      [22, 0, rubber], [22, .90, rubber], [19, 1, rubber], [3, 1, rubber],
      [0, .89, sidewall], [.5, .69, sidewall], [.1, .655, machined], [.1, .61, machined],
      [4.1, .57, alloy], [4.6, .54, trim], [6.4, .5, cavity], [6.4, 0, cavity],
    ] as const;
    const step = Math.PI / 16;
    for (let i = 0; i < 32; i++) {
      const a = i * step, b = (i + 1) * step, mid = (a + b) / 2;
      for (let j = 1; j < rings.length; j++) {
        const [da, ra] = rings[j - 1]!, [db, rb, material] = rings[j]!;
        const radial = v(0, Math.cos(mid), Math.sin(mid));
        const normal = j <= 2 ? radial.addScaledVector(out, -1) : j === 3 ? radial : radial.add(out);
        wheel.face(material, normal, p(da, ra, a), p(da, ra, b), p(db, rb, b), p(db, rb, a));
      }
      wheel.face(flare, out, p(1.6, 0, a), p(1.6, .21, a), p(1.6, .21, b));
      wheel.face(trim, out, p(1.3, 0, a), p(1.3, .11, a), p(1.3, .11, b));
      if (i % 8 === 0) wheel.face(machined, out, p(1.4, .13, a - .19), p(1.4, .20, a - .19),
        p(1.4, .20, a + .19), p(1.4, .13, a + .19));
    }
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      for (const edge of [-1, 1]) {
        const inner = p(2.6, .16, a + edge * .31), outer = p(4.5, .58, a + edge * .12);
        wheel.face(alloy, out, p(1.6, .18, a), inner, outer, p(3.1, .58, a));
        wheel.face(flare, out, inner, outer, p(6.4, .54, a + edge * .14), p(6.4, .16, a + edge * .34));
      }
    }
    const tire = finish(wheel, 'tire');
    tire.userData.noHull = true;
    tire.userData.noCreases = true;
    group.add(tire);
  }
  return group;
}
