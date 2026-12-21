import * as THREE from 'three';

// Card pattern (nose at -Z), scaled to the car's width, length and height.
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

  mesh(name: string, scale: THREE.Vector3) {
    const geometry = new THREE.BufferGeometry();
    const factors = scale.toArray();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(
      this.vertices.map((value, i) => (i % 3 === 1 ? value - CONTACT : value) * factors[i % 3]!), 3,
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

// Short front overhang and a long, upright boot. Wheel centres are at
// 16 and 78 percent of the saloon's length, as in the side references.
const AXLES = [-127, 104];
const ROOF = 121, CONTACT = -1, RADIUS = 28, HUB_Y = RADIUS + CONTACT;
const SILL = 19, FLOOR = 12, WELL = 40;
const FRONT = -185, REAR = 185;
// z, center deck half-span, deck height, shoulder half-span, belt half-span.
// A nearly level belt, small corner mitres and a stepped boot overhang.
const BUCKS = [
  [FRONT, 54, 68, 64, 66], [-172, 58, 71, 68, 70], [-142, 60, 74, 70, 72],
  [-79, 63, 78, 71, 73], [122, 63, 79, 71, 73],
  [170, 59, 79, 68, 70], [REAR, 55, 77, 65, 67],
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

export function createFamilyCar(color: number, width: number, length: number, height: number): THREE.Group {
  const scale = v(width / 150, height / (ROOF - CONTACT), length / 375);
  const group = new THREE.Group();
  group.name = 'paper-car-family';
  const silver = stock('silver enamel', 0xa6a9a7);
  silver.userData.carEnamel = true;
  const paint = stock('player paint', color);
  paint.userData.carEnamel = true;
  const coachline = stock('coachline', 0xd7b675);
  coachline.userData.carEnamel = true;
  const graphite = stock('graphite trim', 0x343640);
  const rubber = stock('rubber', 0x23252e);
  const shadow = stock('recesses and seals', 0x141923);
  const alloy = stock('satin alloy', 0xc3c8c8);
  alloy.userData.carEnamel = true;
  const glass = stock('smoked glazing', 0x343b53);
  glass.userData.cabinGlass = true;
  glass.transparent = true;
  glass.opacity = .66;
  glass.depthWrite = false;
  const white = stock('warm headlamp', 0xffdfae, 'glow');
  const crimson = stock('crimson lens', 0xcd192a, 'glow');
  const amber = stock('amber marker', 0xba6b30);
  const body = new Cards(), cabin = new Cards(), hardware = new Cards(), print = new Cards();
  const make = (cards: Cards, name: string) => cards.mesh(name, scale);

  // The belt trim is a fold in the outer skin. The long lower door and
  // fender face is deliberately plain, with only a mild tuck toward the sill.
  const beltY = (z: number) => buck(z).deckY - 5;
  // One uninterrupted shoulder from bonnet to boot. Only the narrow
  // rolled edge of the opening stands proud of the tapered door skin.
  const sideAt = (side: number, y: number, z: number, offset = 0) =>
    v(side * (buck(z).beltX - (beltY(z) - y) * .095 + offset), y, z);
  const station = (z: number) => {
    const { deckX, deckY, shoulderX } = buck(z);
    const lip = lipY(z), belt = beltY(z);
    // Bring the floor up behind the valances; don't leave a square tab
    // hanging below the boot when seen from the chase camera.
    const floor = lerp(FLOOR, SILL - 1, THREE.MathUtils.smoothstep(Math.abs(z), 148, 182));
    const p = [v(deckX, deckY, z), v(shoulderX, belt + 2.5, z), sideAt(1, belt, z),
      sideAt(1, belt - 1.65, z), sideAt(1, belt - 8.5, z), sideAt(1, lip, z),
      v(WELL, lip, z), v(WELL, floor, z)];
    const ring = [...p, ...p.map(mirror).reverse()];
    if (z === FRONT) for (const point of ring) point.z += Math.max(0, (belt - point.y) * .14);
    return ring;
  };
  const bootStart = 125;
  const zs = [...new Set([bootStart, 148, ...BUCKS.map(row => row[0]), ...ARCHES.flatMap(arch => arch.map(p => p.z))])]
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

  // Narrow roof over a deep glasshouse with a slim, continuous bright surround.
  const A = v(66, 76, -79), B = v(54, 118, -30), C = v(54, 118, 75), D = v(66, 77, 122);
  const E = v(46, ROOF, -26), F = v(46, ROOF, 71);
  const across = (p: THREE.Vector3, q: THREE.Vector3, u: number, t: number) =>
    mirror(p).lerp(p, u).lerp(mirror(q).lerp(q, u), t);
  cabin.face(paint, up, mirror(E), E, F, mirror(F));
  cabin.face(paint, up, mirror(B), B, E, mirror(E));
  cabin.face(paint, up, mirror(C), C, F, mirror(F));
  const floorSplit = A.clone().lerp(D, .476);
  const roofSplit = B.clone().lerp(C, .46);
  cabin.face(graphite, down, mirror(A), A, floorSplit, mirror(floorSplit));
  cabin.face(graphite, down, mirror(floorSplit), floorSplit, D, mirror(D));

  // A thin polished moulding follows the glass, just outside the seal.
  function windowTrim(out: THREE.Vector3, outer: THREE.Vector3[], inner: THREE.Vector3[]) {
    const seal = outer.map((p, i) => p.clone().lerp(inner[i]!, .38));
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      cabin.face(alloy, out, outer[i]!, outer[j]!, seal[j]!, seal[i]!);
      cabin.face(shadow, out, seal[i]!, seal[j]!, inner[j]!, inner[i]!);
    }
    cabin.face(glass, out, ...inner);
  }

  const framed = (out: THREE.Vector3, outer: THREE.Vector3[], opening: THREE.Vector3[]) => {
    const center = opening.reduce((sum, p) => sum.add(p), v(0, 0, 0)).divideScalar(opening.length);
    const pane = opening.map(p => p.clone().lerp(center, .044));
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      cabin.face(paint, out, outer[i]!, outer[j]!, opening[j]!, opening[i]!);
    }
    windowTrim(out, opening, pane);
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
    const low = at(.476, 0), high = at(.46, 1);
    const fore = [m(A), low, high, m(B)];
    framed(out, fore, [at(.027, .079), at(.462, .079), at(.44, .935), at(.051, .935)]);
    const a = at(.491, .079), b = at(.85, .079), k = at(.927, .28);
    const c = at(.925, .928), d = at(.482, .928);
    const center = at(.73, .52);
    const opening = [a, b, k, c, d], pane = opening.map(p => p.clone().lerp(center, .039));
    cabin.face(paint, out, low, m(D), b, a);
    // One exterior edge, two interior edges at the kink: triangulate the rim
    // without subdividing the exterior boundary shared with the backlight.
    cabin.face(paint, out, m(D), m(C), c, k, b);
    cabin.face(paint, out, m(C), high, d, c);
    cabin.face(paint, out, high, low, a, d);
    windowTrim(out, opening, pane);

    // Carry the four door shuts down to the sill.
    const shut = (bottom: number, top: number) => {
      const p = (z: number, y: number) => sideAt(side, y, z, .24);
      const highY = beltY(top) - 2;
      print.face(shadow, out, p(bottom - .32, SILL), p(bottom + .32, SILL),
        p(top + .32, highY), p(top - .32, highY));
    };
    shut(-77, -78);
    shut(17, 18);
    shut(67, 75);

    const strip = (mat: Stock, lo: number, hi: number, offset: number) => {
      const p = (z: number, y: number) => sideAt(side, y, z, offset);
      for (const [a, b] of [[-94, -79], [-79, 71]] as const) {
        print.face(mat, out, p(a, lo), p(b, lo), p(b, hi), p(a, hi));
      }
    };
    strip(graphite, 32, 35, .55);
    strip(alloy, 35, 35.6, .55);
    // Two fine coachlines follow the shoulder. Break at the door shuts
    // and finish the lines in short raked blocks before the rear lamps.
    const pin = (z0: number, z1: number, lo: number, hi: number, rake = 0) => {
      const p = (z: number, d: number) => sideAt(side, beltY(z) - d, z, .45);
      print.face(coachline, out, p(z0, hi), p(z1, hi), p(z1 + rake, lo), p(z0 + rake, lo));
    };
    for (const [a, b] of [[-172, -142], [-142, -79], [-77, 17], [19, 74], [76, 122], [122, 142]] as const) {
      pin(a, b, 3, 4);
      pin(a, b, 5, 6.6);
    }
    // The pair of lines steps into a taper of gold lozenges at the rear quarter.
    for (const [start, end] of [[144, 151], [153, 158], [160, 163], [165, 167]] as const) {
      pin(start, end, 3, 6.6, 2);
    }

    // Low, colour-keyed sill with a thin rubber return, inside the arches.
    const sill = (x: number, y: number, z: number) => v(side * x, y, z);
    for (const [x0, y0, x1, y1, mat] of [[67, 25, 71, 20, paint], [71, 20, 71, 15, paint], [71, 15, 69, 13, graphite]] as const) {
      hardware.face(mat, out, sill(x0, y0, -94), sill(x0, y0, 71), sill(x1, y1, 71), sill(x1, y1, -94));
    }

    // Roll a small return around each tyre without widening the fender.
    for (const arch of ARCHES) {
      const edge = (p: THREE.Vector3) => sideAt(side, p.y, p.z, 1.4);
      const axle = (arch[0]!.z + arch[arch.length - 1]!.z) / 2;
      const rim = (p: THREE.Vector3) => sideAt(side, Math.max(SILL, p.y + (p.y - HUB_Y) * .055),
        p.z + (p.z - axle) * .055, .15);
      for (let i = 1; i < arch.length; i++) {
        const a = arch[i - 1]!, b = arch[i]!;
        hardware.face(paint, out, edge(a), edge(b), rim(b), rim(a));
        hardware.face(graphite, down, sideAt(side, a.y, a.z), sideAt(side, b.y, b.z), edge(b), edge(a));
      }
    }

    // Folded door mirror, kept within the side of the wheel envelope.
    const near = [v(62, 80, -70), v(66, 80, -70), v(66, 83, -70), v(62, 83, -70)];
    const back = [v(64, 80, -61), v(75, 80, -61), v(74, 86, -61), v(64, 86, -61)];
    const front = [v(64, 81, -68), v(73, 81, -68), v(72, 85.5, -68), v(64, 85.5, -68)];
    hardware.face(graphite, nose, ...front.map(m));
    hardware.face(graphite, tail, ...back.map(m));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, dir = [down, out, up, out.clone().negate()][i]!;
      hardware.face(graphite, dir, m(near[i]!), m(near[j]!), m(front[j]!), m(front[i]!));
      hardware.face(graphite, dir, m(front[i]!), m(front[j]!), m(back[j]!), m(back[i]!));
    }
    hardware.face(alloy, tail, ...back.map(p => m(p.clone().lerp(v(69, 83, -61), .26).addScaledVector(tail, .23))));
    const trimY = (z: number) => beltY(z) - 10;
    for (const z of [1, 53]) {
      const p = (dz: number, dy: number) => sideAt(side, trimY(z + dz) + dy, z + dz, .36);
      print.face(graphite, out, p(0, 0), p(9, 0), p(10, 2.3), p(0, 2.3));
      print.face(alloy, out, p(.9, 1.8), p(9, 1.8), p(9.3, 2.5), p(.9, 2.5));
    }
  }

  const lidLine = (x0: number, x1: number, z0: number, z1: number) => {
    const cuts = [z0, ...BUCKS.map(row => row[0]).filter(z => z > z0 && z < z1), z1];
    const p = (x: number, z: number) => v(x, buck(z).deckY + .15, z);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!;
      print.face(graphite, up, p(x0, a), p(x1, a), p(x1, b), p(x0, b));
    }
  };
  for (const [start, end] of [[-181, -84], [bootStart, 182]] as const) {
    lidLine(-51, -50.2, start, end);
    lidLine(50.2, 51, start, end);
    lidLine(-50.2, 50.2, start, start + .8);
    lidLine(-50.2, 50.2, end - .8, end);
  }

  // A dark parcel shelf and a pair of front seats are visible through
  // the low windows. Use the same glass treatment as the rally coupé.
  const upholstery = stock('navy upholstery', 0x282f41);
  upholstery.side = THREE.DoubleSide;
  hardware.face(upholstery, up, v(-64, 79, -77), v(64, 79, -77), v(63, 80, 117), v(-63, 80, 117));
  for (const x of [-31, 31]) {
    const back = (dx: number, y: number) => v(x + dx, y, 4 + (y - 79) * .26);
    hardware.face(upholstery, nose, back(-20, 79), back(20, 79), back(17, 97), back(-17, 97));
    hardware.face(upholstery, nose, back(-10, 97), back(10, 97), back(9, 106), back(-9, 106));
    for (const side of [-1, 1]) {
      hardware.face(upholstery, v(side, 0, 0), back(side * 20, 79), back(side * 17, 97),
        v(x + side * 16, 94, 1), v(x + side * 18, 79, -8));
    }
  }

  // The boot ends in a slim rubber lip, not a wing on uprights.
  const a = v(-57, 78, 174), b = v(-55, 82, 184), c = v(-55, 77, 184);
  hardware.face(graphite, up, a, mirror(a), mirror(b), b);
  hardware.face(shadow, tail, b, mirror(b), mirror(c), c);
  hardware.face(graphite, left, a, b, c);
  hardware.face(graphite, right, mirror(a), mirror(b), mirror(c));

  // The graphite bumpers are folded separate parts, tucked around the mitres.
  function bumper(end: number) {
    const out = v(0, 0, end);
    const wrap = end < 0 ? 161 : 140;
    const band = [v(-71, 0, wrap), v(-70, 0, 176), v(-61, 0, 187.5),
      v(61, 0, 187.5), v(70, 0, 176), v(71, 0, wrap)];
    const p = (i: number, y: number, inset = 0) => {
      const b = band[i]!;
      return v(b.x * (1 - inset * .033), y, end * (b.z - inset * 3));
    };
    for (let i = 1; i < band.length; i++) {
      const j = i - 1;
      const face = v(Math.sign(band[i]!.x + band[j]!.x), 0, end * .35);
      if (i === 3) face.copy(out);
      // The chin spoiler sits under the factory rub strip and wraps back
      // to the front arches. Keep the rear apron high over the twin pipes.
      if (end < 0) {
        hardware.face(graphite, face, p(j, 10), p(i, 10), p(i, 12), p(j, 12));
        hardware.face(paint, face, p(j, 12), p(i, 12), p(i, 16, .45), p(j, 16, .45));
        hardware.face(paint, face, p(j, 16, .45), p(i, 16, .45), p(i, 27, .7), p(j, 27, .7));
      }
      hardware.face(graphite, face, p(j, 27, .7), p(i, 27, .7), p(i, 31), p(j, 31));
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
    grille(shadow, 1, 43, 63, 64, .35);
    for (const y of [45, 50, 55, 60]) grille(graphite, 16, y, 62, y + 1, .55);
    // Paired narrow grille surrounds with dark, vertical slats.
    grille(alloy, 1, 43, 15, 64, .7);
    grille(shadow, 2.4, 44.4, 13.6, 62.6, .9);
    for (const x of [5, 8, 11]) grille(graphite, x, 45, x + .8, 62, 1.1);
    const vent = (mat: Stock, x0: number, y0: number, x1: number, y1: number, depth: number) =>
      rect(mat, nose, side * x0, y0, side * x1, y1, y => -186.15 + (y - 16) * .75 / 11 - depth);
    vent(shadow, 0, 17, 34, 25, .3);
    vent(graphite, 0, 20, 34, 21, .5);
    vent(graphite, 41, 17, 57, 25, .3);
    vent(amber, 43, 18, 55, 24, .5);
    rect(coachline, nose, side * 4, 12.8, side * 51, 14, y => -187.5 + (y - 12) * .3375 - .25);
    grille(amber, 53, 38, 63, 41, .5);
    for (const [x, r] of [[28, 8.65], [49, 9.6]] as const) {
      const centerY = 54;
      const p = (theta: number, radius: number, depth: number) =>
        v(side * (x + radius * Math.cos(theta)), centerY + radius * Math.sin(theta), fascia(centerY + radius * Math.sin(theta)) - depth);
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
    cluster(silver, 28.5, 56.9, 37, 60.5, .65);
    cluster(crimson, 38, 56.9, 50, 60.5, .65);
    cluster(amber, 51, 56.9, 61.5, 60.5, .65);
  }
  rect(shadow, tail, -9, 66, 9, 68, () => REAR + .4);
  rect(graphite, tail, -18, 45, 18, 57, () => REAR + .3);
  rect(silver, tail, -12, 47, 12, 55, () => REAR + .5);

  // Two tucked exhaust tips below the left bumper return.
  for (const x of [-45, -37]) {
    const pipe = (i: number, r: number, z: number) => v(x + r * Math.cos(i * Math.PI / 5), 10 + r * Math.sin(i * Math.PI / 5), z);
    for (let i = 0; i < 10; i++) {
      const a = pipe(i, 3.6, 187.5), b = pipe(i + 1, 3.6, 187.5);
      hardware.face(graphite, a.clone().sub(v(x, 10, 187.5)), a, b, pipe(i + 1, 3.6, 165), pipe(i, 3.6, 165));
      hardware.face(silver, tail, a, b, pipe(i + 1, 2.8, 187.5), pipe(i, 2.8, 187.5));
      hardware.face(shadow, tail, pipe(i, 2.8, 187.5), pipe(i + 1, 2.8, 187.5), v(x, 10, 185));
    }
  }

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

  // Twenty slender radial spokes, a polished lip and a closed centre cap.
  for (const side of [-1, 1]) for (const z of AXLES) {
    const wheel = new Cards();
    const out = v(side, 0, 0);
    const p = (x: number, r: number, a: number) =>
      v(side * x, HUB_Y + r * RADIUS * Math.cos(a), z + r * RADIUS * Math.sin(a) * scale.y / scale.z);
    const rings = [[50, 0, rubber], [50, .87, rubber], [53, 1, rubber], [65, 1, rubber],
      [68, .9, rubber], [68, .68, rubber], [68, .63, alloy], [66.8, .585, alloy],
      [64.5, .55, graphite], [64.5, 0, graphite]] as const;
    const step = Math.PI / 10;
    for (let i = 0; i < 20; i++) {
      const a = i * step, b = (i + 1) * step;
      for (let j = 1; j < rings.length; j++) {
        const [x0, r0] = rings[j - 1]!, [x1, r1, mat] = rings[j]!;
        const radial = v(0, Math.cos((a + b) / 2), Math.sin((a + b) / 2));
        const normal = j === 3 ? radial : j < 3 ? out.clone().negate() : out;
        wheel.face(mat, normal, p(x0, r0, a), p(x0, r0, b), p(x1, r1, b), p(x1, r1, a));
      }
      wheel.face(alloy, out, p(66, .18, a - .103), p(66, .18, a + .103),
        p(66.8, .59, a + .045), p(66.8, .59, a - .045));
      wheel.face(silver, out, p(66.35, 0, a), p(66.35, .22, a), p(66.35, .22, b));
      wheel.face(graphite, out, p(66.6, 0, a), p(66.6, .105, a), p(66.6, .105, b));
    }
    const tire = make(wheel, 'tire');
    tire.userData.noHull = tire.userData.noCreases = true;
    group.add(tire);
  }
  return group;
}
