import * as THREE from 'three';
import { CAR_PAINTS } from './carPaint.js';

// Full-size card pattern in millimetre-like units, nose at -Z. Only the
// plan view scales to the collider; height and tire contact stay road-relative.
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), down = v(0, -1, 0), nose = v(0, 0, -1), tail = v(0, 0, 1);
const mirror = (p: THREE.Vector3) => v(-p.x, p.y, p.z);
const lerp = THREE.MathUtils.lerp;

type Stock = THREE.MeshStandardMaterial;

function stock(name: string, color: number, surface?: 'glass' | 'glow') {
  const mat = new THREE.MeshStandardMaterial({ name, color, roughness: .88, flatShading: true });
  if (surface) mat.userData.celSurface = surface;
  if (surface === 'glow') mat.emissive.set(color).multiplyScalar(.45);
  return mat;
}

/** Weld the card edges while keeping folds flat-shaded and batching by stock. */
class Cards {
  private readonly vertices: number[] = [];
  private readonly ids = new Map<string, number>();
  private readonly batches = new Map<Stock, number[]>();

  face(mat: Stock, out: THREE.Vector3, ...points: THREE.Vector3[]) {
    const index = this.batches.get(mat) ?? [];
    const at = (p: THREE.Vector3) => {
      const key = p.toArray().map(c => Math.round(c * 1e6)).join(':');
      const id = this.ids.get(key);
      if (id !== undefined) return id;
      const next = this.vertices.length / 3;
      this.ids.set(key, next);
      this.vertices.push(p.x, p.y, p.z);
      return next;
    };
    const a = points[0]!;
    for (let i = 1; i < points.length - 1; i++) {
      const b = points[i]!, c = points[i + 1]!;
      const cross = b.clone().sub(a).cross(c.clone().sub(a));
      if (cross.lengthSq() < 1e-10) continue;
      index.push(at(a), ...((cross.dot(out) < 0 ? [c, b] : [b, c]).map(at)));
    }
    if (index.length) this.batches.set(mat, index);
  }

  mesh(name: string, width: number, length: number) {
    const geometry = new THREE.BufferGeometry();
    const scale = [width / 150, .001, length / 375];
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(
      this.vertices.map((value, i) => value * scale[i % 3]!), 3,
    ));
    const indices: number[] = [], materials: Stock[] = [];
    for (const [stock, batch] of this.batches) {
      geometry.addGroup(indices.length, batch.length, materials.length);
      indices.push(...batch);
      materials.push(stock);
    }
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = name;
    return mesh;
  }
}

const AXLES = [-113, 109];
const RADIUS = 26.5, HUB_Y = RADIUS - 1;
const SILL = 19, FLOOR = 12, WELL = 40;
const FRONT = -185, REAR = 185;
// z, center deck half-span, deck height, shoulder half-span, belt half-span.
// A nearly level belt, small corner mitres and a stepped boot overhang.
const BUCKS = [
  [FRONT, 53, 71, 65, 67], [-169, 60, 73, 71, 73], [-140, 62, 75, 73, 75],
  [-90, 62, 79, 73, 75], [115, 62, 79, 73, 75], [164, 60, 77, 71, 73], [REAR, 54, 75, 65, 67],
] as const;

function buck(z: number) {
  const i = Math.max(1, BUCKS.findIndex(row => row[0] >= z));
  const a = BUCKS[i - 1]!, b = BUCKS[i]!;
  const get = (column: 1 | 2 | 3 | 4) => lerp(a[column], b[column], (z - a[0]) / (b[0] - a[0]));
  return { deckX: get(1), deckY: get(2), shoulderX: get(3), beltX: get(4) };
}

const ARCHES = AXLES.map(z => {
  // Polygon tangent to a circle just larger than the tire, then short flare to sill.
  const r = (RADIUS + 2.4) / Math.cos(Math.PI / 20);
  const arc = Array.from({ length: 11 }, (_, i) => {
    const angle = i * Math.PI / 10;
    return v(0, HUB_Y + r * Math.sin(angle), z - r * Math.cos(angle));
  });
  return [v(0, SILL, z - r - 2), ...arc, v(0, SILL, z + r + 2)];
});

function lipY(z: number) {
  for (const arch of ARCHES) {
    const i = arch.findIndex(p => p.z >= z);
    if (i < 1) continue;
    const a = arch[i - 1]!, b = arch[i]!;
    return lerp(a.y, b.y, (z - a.z) / (b.z - a.z));
  }
  return SILL;
}

export function createFamilyCar(color: number, width: number, length: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'paper-car-family';
  const silver = stock('silver enamel', 0xa6a9a7);
  const paint = stock('player paint', color);
  const bone = stock('bone coach stripe', 0xeee7d7);
  // The navy and silver liveries offset the same print in opposite directions,
  // so identical silhouettes still differ when both paints fall into dusk shadow.
  const stripeSide = color === CAR_PAINTS.family[1].color ? 1 : -1;
  const graphite = stock('graphite trim', 0x343640);
  const rubber = stock('rubber', 0x23252e);
  const shadow = stock('recesses and seals', 0x141923);
  const alloy = stock('satin alloy', 0xc3c8c8);
  const glass = stock('smoked glazing', 0x405e6e, 'glass');
  const white = stock('warm headlamp', 0xffe6be, 'glow');
  const crimson = stock('crimson lens', 0xe82043, 'glow');
  const amber = stock('amber marker', 0xba6b30);
  const body = new Cards(), cabin = new Cards(), hardware = new Cards(), print = new Cards();
  const make = (cards: Cards, name: string) => cards.mesh(name, width, length);

  // The belt trim is a fold in the outer skin. The long lower door and
  // fender face is deliberately plain, with only a mild tuck toward the sill.
  const beltY = (z: number) => buck(z).deckY - 5;
  const sideAt = (side: number, y: number, z: number, offset = 0) =>
    v(side * (buck(z).beltX - (beltY(z) - y) * .112 + offset), y, z);
  const station = (z: number) => {
    const { deckX, deckY, shoulderX } = buck(z);
    const lip = lipY(z), belt = beltY(z);
    const p = [v(deckX, deckY, z), v(shoulderX, belt + 2.5, z), sideAt(1, belt, z),
      sideAt(1, belt - 1.65, z), sideAt(1, belt - 8.5, z), sideAt(1, lip, z),
      v(WELL, lip, z), v(WELL, FLOOR, z)];
    const ring = [...p, ...p.map(mirror).reverse()];
    if (z === FRONT) for (const point of ring) point.z += Math.max(0, (belt - point.y) * .14);
    return ring;
  };
  const bootStart = 119;
  const zs = [...new Set([bootStart, ...BUCKS.map(row => row[0]), ...ARCHES.flatMap(arch => arch.map(p => p.z))])]
    .sort((a, b) => a - b);
  const right = v(1, 0, 0), left = v(-1, 0, 0);
  const edges = [up, up, right, right, right, down, right, down, left, down, left, left, left, up, up, up];
  const flank = [paint, paint, silver, paint, paint, graphite, shadow];
  const materials = [...flank, shadow, ...[...flank].reverse(), paint];
  for (let i = 1; i < zs.length; i++) {
    const a = station(zs[i - 1]!), b = station(zs[i]!);
    for (let j = 0; j < a.length; j++) {
      const n = (j + 1) % a.length;
      body.face(materials[j]!, edges[j]!, a[j]!, b[j]!, b[n]!, a[n]!);
    }
  }

  // At each end cap the same notched ring, including the underside returns.
  // The front brow overhangs its grille and lower intake; the tail stays upright.
  const fascia = (y: number) => FRONT + Math.max(0, (beltY(FRONT) - y) * .14);
  for (const [z, out] of [[FRONT, nose], [REAR, tail]] as const) {
    const ring = station(z);
    // Fan the upper cap to preserve every shared edge, even where points
    // along the sill are collinear. The low floor cap closes the notch.
    const center = v(0, 40, z === FRONT ? fascia(40) : z);
    const upper = [...ring.slice(9), ...ring.slice(0, 7)];
    for (let i = 0; i < upper.length; i++) body.face(paint, out, center, upper[i]!, upper[(i + 1) % upper.length]!);
    body.face(paint, out, ...ring.slice(6, 10));
  }

  // Upright greenhouse: a thin roof crown and four independently framed panes.
  const A = v(64, 76, -90), B = v(54, 131, -42), C = v(54, 131, 76), D = v(64, 76, 115);
  const E = v(50, 133, -39), F = v(50, 133, 73);
  const across = (p: THREE.Vector3, q: THREE.Vector3, u: number, t: number) =>
    mirror(p).lerp(p, u).lerp(mirror(q).lerp(q, u), t);
  cabin.face(paint, up, mirror(E), E, F, mirror(F));
  cabin.face(paint, up, mirror(B), B, E, mirror(E));
  cabin.face(paint, up, mirror(C), C, F, mirror(F));
  const floorSplit = A.clone().lerp(D, .525);
  const roofSplit = B.clone().lerp(C, .49);
  cabin.face(graphite, down, mirror(A), A, floorSplit, mirror(floorSplit));
  cabin.face(graphite, down, mirror(floorSplit), floorSplit, D, mirror(D));

  // Boundaries are shared card edges, not glazing layers laid over a solid block.
  const framed = (out: THREE.Vector3, outer: THREE.Vector3[], opening: THREE.Vector3[]) => {
    const center = opening.reduce((sum, p) => sum.add(p), v(0, 0, 0)).divideScalar(opening.length);
    const pane = opening.map(p => p.clone().lerp(center, .036));
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      cabin.face(paint, out, outer[i]!, outer[j]!, opening[j]!, opening[i]!);
      cabin.face(shadow, out, opening[i]!, opening[j]!, pane[j]!, pane[i]!);
    }
    cabin.face(glass, out, ...pane);
  };
  for (const [bottom, top, out, inset] of [[A, B, nose, .033], [D, C, tail, .075]] as const) {
    const p = (u: number, t: number) => across(bottom, top, u, t);
    framed(out, [mirror(bottom), bottom, top, mirror(top)],
      [p(inset, .065), p(1 - inset, .065), p(1 - inset, .94), p(inset, .94)]);
  }
  for (const side of [-1, 1]) {
    const m = (p: THREE.Vector3) => side < 0 ? mirror(p) : p;
    const out = v(side, 0, 0);
    cabin.face(paint, up, m(E), m(B), m(roofSplit), m(C), m(F));
    const at = (u: number, t: number) => m(A.clone().lerp(D, u).lerp(B.clone().lerp(C, u), t));
    // Share a B-pillar edge between the two frames. The rear opening has a
    // kicked-up lower corner cut into the C-pillar rather than printed on it.
    const low = at(.525, 0), high = at(.49, 1);
    const fore = [m(A), low, high, m(B)];
    framed(out, fore, [at(.027, .09), at(.504, .09), at(.466, .935), at(.035, .935)]);
    const a = at(.547, .09), b = at(.871, .09), k = at(.959, .35);
    const c = at(.952, .935), d = at(.515, .935);
    const center = at(.73, .52);
    const opening = [a, b, k, c, d], pane = opening.map(p => p.clone().lerp(center, .039));
    cabin.face(paint, out, low, m(D), b, a);
    // One exterior edge, two interior edges at the kink: triangulate the rim
    // without subdividing the exterior boundary shared with the backlight.
    cabin.face(paint, out, m(D), m(C), c, k, b);
    cabin.face(paint, out, m(C), high, d, c);
    cabin.face(paint, out, high, low, a, d);
    for (let i = 0; i < opening.length; i++) {
      const j = (i + 1) % opening.length;
      cabin.face(shadow, out, opening[i]!, opening[j]!, pane[j]!, pane[i]!);
    }
    cabin.face(glass, out, ...pane);

    const shut = (bottom: number, top: number, bottomY: number) => {
      const p = (z: number, y: number) => sideAt(side, y, z, .24);
      print.face(shadow, out, p(bottom - .5, bottomY), p(bottom + .5, bottomY),
        p(top + .5, beltY(top) - 2.2), p(top - .5, beltY(top) - 2.2));
    };
    shut(-79, -88, SILL + 2);
    shut(17, 18, SILL + 2);
    const rearDoor = [[106, beltY(106) - 2.2], [81, 49], [74, 36], [74, SILL + 2]] as const;
    for (let i = 1; i < rearDoor.length; i++) {
      const [za, ya] = rearDoor[i - 1]!, [zb, yb] = rearDoor[i]!;
      print.face(shadow, out, sideAt(side, ya, za - .45, .23), sideAt(side, ya, za + .45, .23),
        sideAt(side, yb, zb + .45, .23), sideAt(side, yb, zb - .45, .23));
    }

    // Folded door mirror, kept within the side of the wheel envelope.
    const near = [v(61, 82, -77), v(66, 82, -77), v(66, 85.5, -77), v(61, 85.5, -77)];
    const back = [v(64, 81, -68), v(74, 81, -68), v(73, 87.6, -68), v(64, 87.6, -68)];
    const front = [v(64, 82.4, -75), v(72, 82.4, -75), v(71, 86.9, -75), v(64, 86.9, -75)];
    hardware.face(graphite, nose, ...front.map(m));
    hardware.face(graphite, tail, ...back.map(m));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, dir = [down, out, up, out.clone().negate()][i]!;
      hardware.face(graphite, dir, m(near[i]!), m(near[j]!), m(front[j]!), m(front[i]!));
      hardware.face(graphite, dir, m(front[i]!), m(front[j]!), m(back[j]!), m(back[i]!));
    }
    hardware.face(alloy, tail, ...back.map(p => m(p.clone().lerp(v(69, 84.4, -68), .26).addScaledVector(tail, .23))));
    const trimY = (z: number) => beltY(z) - 10;
    for (const z of [1, 82]) {
      const p = (dz: number, dy: number) => sideAt(side, trimY(z + dz) + dy, z + dz, .36);
      print.face(graphite, out, p(0, 0), p(9, 0), p(10, 2.3), p(0, 2.3));
      print.face(alloy, out, p(.9, 1.8), p(9, 1.8), p(9.3, 2.5), p(.9, 2.5));
    }
  }

  const lidLine = (x0: number, x1: number, z0: number, z1: number, mat = graphite) => {
    const cuts = [z0, ...BUCKS.map(row => row[0]).filter(z => z > z0 && z < z1), z1];
    const p = (x: number, z: number) => v(x, buck(z).deckY + .15, z);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!;
      print.face(mat, up, p(x0, a), p(x1, a), p(x1, b), p(x0, b));
    }
  };
  for (const [start, end] of [[-181, -95], [bootStart, 182]] as const) {
    lidLine(-51, -50.2, start, end);
    lidLine(50.2, 51, start, end);
    lidLine(-50.2, 50.2, start, start + .8);
    lidLine(-50.2, 50.2, end - .8, end);
  }
  lidLine(stripeSide * 31, stripeSide * 24, bootStart + 1.2, 181, bone);

  // The graphite bumpers are folded separate parts, tucked around the mitres.
  function bumper(end: number) {
    const out = v(0, 0, end);
    const band = [v(-68, 0, 165), v(-69.5, 0, 176), v(-61, 0, 187.5),
      v(61, 0, 187.5), v(69.5, 0, 176), v(68, 0, 165)];
    const p = (i: number, y: number, inset = 0) => {
      const b = band[i]!;
      return v(b.x * (1 - inset * .033), y, end * (b.z - inset * 3));
    };
    for (let i = 1; i < band.length; i++) {
      const j = i - 1;
      const face = v(Math.sign(band[i]!.x + band[j]!.x), 0, end * .35);
      if (i === 3) face.copy(out);
      hardware.face(graphite, face, p(j, 26, .65), p(i, 26, .65), p(i, 31), p(j, 31));
      hardware.face(graphite, face, p(j, 31), p(i, 31), p(i, 35), p(j, 35));
      hardware.face(alloy, up, p(j, 35), p(i, 35), p(i, 36.5, .45), p(j, 36.5, .45));
      hardware.face(graphite, up, p(j, 36.5, .45), p(i, 36.5, .45), p(i, 36.5, 1.6), p(j, 36.5, 1.6));
    }
  }
  bumper(-1);
  bumper(1);
  const rect = (mat: Stock, out: THREE.Vector3, x0: number, y0: number, x1: number, y1: number,
    z: (y: number) => number) => hardware.face(mat, out,
    v(x0, y0, z(y0)), v(x1, y0, z(y0)), v(x1, y1, z(y1)), v(x0, y1, z(y1)));
  for (const side of [-1, 1]) {
    const grille = (mat: Stock, x0: number, y0: number, x1: number, y1: number, depth: number) =>
      rect(mat, nose, side * x0, y0, side * x1, y1, y => fascia(y) - depth);
    grille(shadow, 2.2, 43, 62, 65, .35);
    for (const y of [45, 50, 55, 60]) grille(graphite, 4, y, 61, y + 1.15, .55);
    grille(alloy, 2.2, 44, 3.5, 64.5, .62);
    grille(amber, 53, 38, 63, 41, .5);
    for (const [x, r] of [[28, 8.65], [49, 9.6]] as const) {
      const centerY = 54;
      const p = (theta: number, radius: number, depth: number) =>
        v(side * (x + radius * Math.cos(theta)), centerY + radius * Math.sin(theta), fascia(centerY) - depth);
      for (let i = 0; i < 16; i++) {
        const a = i * Math.PI / 8, b = (i + 1) * Math.PI / 8;
        hardware.face(alloy, nose, p(a, r, 2), p(b, r, 2), p(b, r - 1.15, 2.35), p(a, r - 1.15, 2.35));
        hardware.face(white, nose, p(a, 0, 1.55), p(a, r - 1.15, 2.35), p(b, r - 1.15, 2.35));
      }
    }
    // Two low rectangular clusters, not a continuous light bar.
    const cluster = (mat: Stock, x0: number, y0: number, x1: number, y1: number, depth: number) =>
      rect(mat, tail, side * x0, y0, side * x1, y1, () => REAR + depth);
    cluster(shadow, 27, 47.5, 63, 62, .35);
    cluster(crimson, 28.5, 49, 61.5, 55.8, .65);
    cluster(crimson, 28.5, 56.9, 51, 60.5, .65);
    cluster(amber, 52.1, 56.9, 61.5, 60.5, .65);
  }
  rect(graphite, tail, -18, 45, 18, 57, () => REAR + .3);
  rect(silver, tail, -12, 47, 12, 55, () => REAR + .5);

  const ink = new THREE.LineBasicMaterial({ color: 0x262f4d, transparent: true, opacity: .38, depthWrite: false });
  for (const [cards, name] of [[body, 'folded-chassis'], [cabin, 'folded-cabin']] as const) {
    const shell = make(cards, name);
    const creases = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry, 65), ink);
    creases.name = 'ink-creases';
    shell.add(creases);
    group.add(shell);
  }
  for (const [cards, name] of [[hardware, 'family-hardware'], [print, 'family-panel-lines']] as const) {
    const detail = make(cards, name);
    detail.userData.noHull = detail.userData.noCreases = true;
    group.add(detail);
  }

  // Tucked-in tires, machined rim lip, recessed dish and eight silver spokes.
  for (const side of [-1, 1]) for (const z of AXLES) {
    const wheel = new Cards();
    const out = v(side, 0, 0);
    const p = (x: number, r: number, a: number) => v(side * x, HUB_Y + r * RADIUS * Math.cos(a), z + r * RADIUS * Math.sin(a));
    const rings = [[46, 0, rubber], [46, .87, rubber], [49, 1, rubber], [65, 1, rubber],
      [68, .9, rubber], [68, .68, rubber], [68, .63, alloy], [66.8, .585, alloy],
      [64.5, .55, graphite], [64.5, 0, graphite]] as const;
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12, b = (i + 1) * Math.PI / 12;
      for (let j = 1; j < rings.length; j++) {
        const [x0, r0] = rings[j - 1]!, [x1, r1, mat] = rings[j]!;
        const radial = v(0, Math.cos((a + b) / 2), Math.sin((a + b) / 2));
        const normal = j === 3 ? radial : j < 3 ? out.clone().negate() : out;
        wheel.face(mat, normal, p(x0, r0, a), p(x0, r0, b), p(x1, r1, b), p(x1, r1, a));
      }
      if (i % 3 === 0) wheel.face(alloy, out, p(66, .16, a - .075), p(66, .16, b + .06),
        p(66, .585, b - .055), p(66, .585, a + .055));
      wheel.face(alloy, out, p(66.35, 0, a), p(66.35, .18, a), p(66.35, .18, b));
    }
    const tire = make(wheel, 'tire');
    tire.userData.noHull = tire.userData.noCreases = true;
    group.add(tire);
  }
  return group;
}
