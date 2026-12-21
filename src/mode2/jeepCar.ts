import * as THREE from 'three';

// Card pattern (nose at -Z), scaled to the car's width, length and height.
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), down = v(0, -1, 0), front = v(0, 0, -1), rear = v(0, 0, 1);
const sides = [-1, 1] as const;
const mix = THREE.MathUtils.lerp;
type Quad = readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

/** Weld the cut card edges, keeping material ranges contiguous for the shared ink/cel pass. */
class Card {
  private readonly points: number[] = [];
  private readonly vertices = new Map<string, number>();
  private readonly batches = new Map<THREE.Material, number[]>();

  face(stock: THREE.Material, out: THREE.Vector3, ...loop: THREE.Vector3[]) {
    const indexOf = (p: THREE.Vector3) => {
      const key = `${Math.fround(p.x)},${Math.fround(p.y)},${Math.fround(p.z)}`;
      const found = this.vertices.get(key);
      if (found !== undefined) return found;
      const index = this.points.length / 3;
      this.points.push(p.x, p.y, p.z);
      this.vertices.set(key, index);
      return index;
    };
    const batch = this.batches.get(stock) ?? [];
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
      const cross = b.clone().sub(a).cross(c.clone().sub(a));
      if (cross.lengthSq() < 1e-10) return;
      const A = indexOf(a), B = indexOf(b), C = indexOf(c);
      batch.push(A, ...(cross.dot(out) < 0 ? [C, B] : [B, C]));
    };
    if (loop.length > 4) {
      // A frame edge may have intermediate vertices shared by several panes.
      const center = loop.reduce((sum, p) => sum.add(p), v(0, 0, 0)).divideScalar(loop.length);
      loop.forEach((p, i) => tri(center, p, loop[(i + 1) % loop.length]!));
    } else {
      for (let i = 1; i < loop.length - 1; i++) tri(loop[0]!, loop[i]!, loop[i + 1]!);
    }
    this.batches.set(stock, batch);
  }

  mesh(name: string, scale: THREE.Vector3) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.points.map((x, i) =>
      i % 3 === 0 ? x * scale.x : i % 3 === 1 ? (x - contact) * scale.y : x * scale.z), 3));
    const materials: THREE.Material[] = [], indices: number[] = [];
    for (const [stock, batch] of this.batches) {
      if (!batch.length) continue;
      geometry.addGroup(indices.length, batch.length, materials.length);
      materials.push(stock);
      indices.push(...batch);
    }
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = name;
    return mesh;
  }
}

function stock(name: string, color: THREE.ColorRepresentation, celSurface?: 'glass' | 'glow') {
  const mat = new THREE.MeshStandardMaterial({ name, color, roughness: .88, flatShading: true });
  if (celSurface) mat.userData.celSurface = celSurface;
  if (celSurface === 'glow') mat.emissive.set(color).multiplyScalar(.45);
  return mat;
}

// The axle spacing stays fixed. Raise the sprung parts, not the axles or
// contact patches. The grille sits behind the tubular bumper guard.
const lift = 11, nose = -178, crest = 179;
const axles = [-127, 94] as const;
const radius = 43, contact = -1;
// z, deck half-span and height, outside sheet half-span and height.
// The flat front deck sits *under* the separate tapered bonnet.
const stations = [
  [nose, 49, 102, 74, 102], [-173, 50, 102, 76, 102], [-85, 52, 104, 76, 104],
  [-74, 58, 105, 76, 105], [-61, 69, 104, 76, 104],
  [-54, 72, 104, 76, 104], [149, 72, 104, 76, 104], [155, 69, 102, 73, 102],
] as const;
// Wide, flat arch crowns with splayed ends, not semicircular cut-outs.
const arch = [
  [-50, 34, 1], [-48, 46, 8], [-30, 81, 14], [-24, 86, 14],
  [24, 86, 14], [30, 81, 14], [48, 46, 8], [50, 34, 1],
] as const;

function section(z: number) {
  const i = Math.max(1, stations.findIndex(row => row[0] >= z));
  const A = stations[i - 1]!, B = stations[i]!;
  const t = (z - A[0]) / (B[0] - A[0]);
  const at = (col: 1 | 2 | 3 | 4) => mix(A[col], B[col], t);
  for (const axle of axles) {
    const d = z - axle;
    const j = arch.findIndex(row => row[0] >= d);
    if (d <= arch[0][0] || j < 1) continue;
    const a = arch[j - 1]!, b = arch[j]!;
    const u = (d - a[0]) / (b[0] - a[0]);
    return { deck: at(1), height: at(2), wing: at(3), shoulder: at(4), lip: mix(a[1], b[1], u), flare: mix(a[2], b[2], u) };
  }
  return { deck: at(1), height: at(2), wing: at(3), shoulder: at(4), lip: 34, flare: 1 };
}

export function createJeepCar(color: number, width: number, length: number, height: number): THREE.Group {
  const scale = v(width / 180, height / (crest + lift - contact), length / 380);
  const jeep = new THREE.Group();
  jeep.name = 'paper-car-jeep';
  const paint = stock('player paint', color);
  const ivory = stock('plate enamel', 0xeee1c8);
  paint.userData.carEnamel = true;
  const trim = stock('black wing flares and seals', 0x242631);
  const step = stock('folded bumper steel', 0x494b51);
  const dark = stock('recess and panel gap', 0x181b24);
  const steel = stock('dark pressed steel', 0x292d32);
  steel.userData.carEnamel = true;
  const bright = stock('satin hardware', 0xa2a39b);
  const glass = stock('smoked glazing', 0x343b53);
  glass.userData.cabinGlass = true;
  glass.transparent = true;
  glass.opacity = .68;
  glass.depthWrite = false;
  const lamp = stock('warm round headlamp', 0xffe6bc, 'glow');
  const red = stock('upright crimson lens', 0xe52e4b, 'glow');
  const amber = stock('amber marker', 0xcd7133);
  const rubber = stock('tire tread', 0x272830);
  const sidewall = stock('tire sidewall', 0x34343b);
  const seat = stock('slate cloth', 0x313541);
  seat.side = THREE.DoubleSide;
  const indicator = stock('amber fender beacon', 0xf38b25, 'glow');
  const body = new Card(), cabin = new Card(), details = new Card(), print = new Card();
  const mesh = (card: Card, name: string) => card.mesh(name, scale);
  const lifted = (card: Card, name: string) => {
    const part = mesh(card, name);
    part.geometry.translate(0, lift * scale.y, 0);
    return part;
  };
  const mirror = (p: THREE.Vector3, s: number) => v(p.x * s, p.y, p.z);

  // Each cross section runs from the bonnet to the tunnel. The bottom of
  // the wing turns inward above the tire, leaving a real undercut wheel well.
  const profile = (z: number, s: number) => {
    const { deck, height, wing, shoulder, lip, flare } = section(z);
    return [v(s * deck, height, z), v(s * wing, shoulder, z), v(s * wing, lip + 5.5, z),
      v(s * (wing + flare), lip + 2.3, z), v(s * (wing + flare - .65), lip, z),
      v(s * 44, lip, z), v(s * 44, 27, z)] as const;
  };
  const zs = [...new Set([...stations.map(([z]) => z), ...axles.flatMap(z => arch.map(([d]) => z + d))])].sort((a, b) => a - b);
  const band = [paint, paint, trim, trim, trim, dark] as const;
  for (let i = 1; i < zs.length; i++) {
    const a = zs[i - 1]!, b = zs[i]!;
    body.face(paint, up, profile(a, -1)[0], profile(a, 1)[0], profile(b, 1)[0], profile(b, -1)[0]);
    body.face(dark, down, profile(a, -1)[6], profile(a, 1)[6], profile(b, 1)[6], profile(b, -1)[6]);
    const flared = axles.some(z => a >= z + arch[0][0] && b <= z + arch[arch.length - 1]![0]);
    for (const s of sides) {
      const A = profile(a, s), B = profile(b, s), out = v(s, 0, 0);
      band.forEach((material, j) => {
        const normal = j === 0 || j === 2 ? up : j === 4 ? down : out;
        body.face(!flared && j === 2 ? paint : material, normal, A[j]!, B[j]!, B[j + 1]!, A[j + 1]!);
      });
    }
  }
  for (const [z, out] of [[nose, front], [155, rear]] as const) {
    const perimeter = [...[...profile(z, -1)].reverse(), ...profile(z, 1)];
    const center = v(0, 66, z);
    perimeter.forEach((p, i) => body.face(paint, out, center, p, perimeter[(i + 1) % perimeter.length]!));
  }

  // The drip rail separates the roof from the upright painted pillars.
  const lowerFront = v(74, 102, -75), lowerBack = v(73, 101, 155);
  const upperFront = v(67, 170, -51), upperBack = v(68, 170, 152);
  const eaveFront = v(70, 172, -53), eaveBack = v(71, 172, 154);
  const crestFront = v(66, crest, -49), crestBack = v(67, crest, 150);
  const L = (p: THREE.Vector3) => mirror(p, -1);
  const sample = ([a, b, c, d]: Quad, u: number, t: number) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), t);
  function surround(panel: Quad, out: THREE.Vector3, lower: number, split: boolean) {
    const [a, b, c, d] = panel;
    const u = split ? [.037, .451, .506, .927] : [.057, .943];
    const base = u.map(s => sample(panel, s, lower));
    const head = u.map(s => sample(panel, s, .92));
    cabin.face(paint, out, a, b, ...[...base].reverse());
    cabin.face(paint, out, d, c, ...[...head].reverse());
    cabin.face(paint, out, a, d, head[0]!, base[0]!);
    cabin.face(paint, out, b, c, head.at(-1)!, base.at(-1)!);
    for (let i = 1; i < u.length; i++) {
      const lip = [base[i - 1]!, base[i]!, head[i]!, head[i - 1]!] as const;
      if (i === 2) { cabin.face(paint, out, ...lip); continue; }
      // Clip the corners of each deeply sealed opening. Each corner
      // triangle shares its two adjacent edges with the rubber surround.
      const pane = [[.07, .045], [.93, .045], [.972, .116], [.972, .88],
        [.93, .952], [.07, .952], [.028, .88], [.028, .116]].map(([x, y]) =>
        sample(lip, x!, y!).addScaledVector(out, -1.65));
      for (let j = 0; j < 4; j++) {
        const k = (j + 1) % 4;
        cabin.face(trim, out, lip[j]!, lip[k]!, pane[2 * j + 1]!, pane[2 * j]!);
        cabin.face(trim, out, lip[k]!, pane[2 * k]!, pane[2 * j + 1]!);
      }
      cabin.face(glass, out, ...pane);
    }
  }
  cabin.face(paint, down, L(lowerFront), lowerFront, lowerBack, L(lowerBack));
  surround([L(lowerFront), lowerFront, upperFront, L(upperFront)], front, .16, false);
  surround([L(lowerBack), lowerBack, upperBack, L(upperBack)], rear, .195, false);
  for (const s of sides) surround([mirror(lowerFront, s), mirror(lowerBack, s), mirror(upperBack, s), mirror(upperFront, s)],
    v(s, 0, 0), .123, true);
  for (const [lowF, lowB, topF, topB, mat] of [
    [upperFront, upperBack, eaveFront, eaveBack, trim], [eaveFront, eaveBack, crestFront, crestBack, paint],
  ] as const) {
    cabin.face(mat, front, L(lowF), lowF, topF, L(topF));
    cabin.face(mat, rear, L(lowB), lowB, topB, L(topB));
    for (const s of sides) cabin.face(mat, v(s, .3, 0), ...[lowF, lowB, topB, topF].map(p => mirror(p, s)));
  }
  cabin.face(paint, up, L(crestFront), crestFront, crestBack, L(crestBack));

  // Separate seat backs, dashboard and cargo shelf behind the glass.
  details.face(seat, up, v(-72, 108, -68), v(72, 108, -68), v(72, 106, 152), v(-72, 106, 152));
  details.face(seat, down, L(upperFront), upperFront, upperBack, L(upperBack));
  for (const x of [-34, 34]) {
    const back = (dx: number, y: number) => v(x + dx, y, 13 + (y - 106) * .16);
    details.face(seat, front, back(-24, 106), back(24, 106), back(19, 140), back(-19, 140));
    details.face(seat, front, back(-12, 140), back(12, 140), back(11, 150), back(-11, 150));
    for (const s of sides) {
      details.face(seat, v(s, 0, 0), back(s * 24, 106), back(s * 19, 140),
        v(x + s * 17, 137, 8), v(x + s * 21, 106, 1));
    }
  }

  // Shallow formed fittings use a chamfered lip in front of their mounts.
  function fitting(x: number, y: number, z: number, w: number, h: number, rise: number,
    bevel: number, out: THREE.Vector3, face: THREE.Material, wall: THREE.Material) {
    const across = out.x ? rear : v(1, 0, 0);
    const center = v(x, y, z);
    const ring = (d: number, inset: number) => {
      const a = w / 2 - inset, b = h / 2 - inset, c = bevel - inset * .45;
      return [[-a + c, -b], [a - c, -b], [a, -b + c], [a, b - c], [a - c, b], [-a + c, b], [-a, b - c], [-a, -b + c]]
        .map(([u, t]) => center.clone().addScaledVector(across, u!).addScaledVector(up, t!).addScaledVector(out, d));
    };
    const low = ring(0, 0), high = ring(rise, bevel * .57);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const outward = low[i]!.clone().add(low[j]!).multiplyScalar(.5).sub(center).add(out);
      details.face(wall, outward, low[i]!, low[j]!, high[j]!, high[i]!);
    }
    details.face(face, out, ...high);
  }
  // A bevelled length of round tube between two mounting points. The
  // overlapping ends form the elbows of the guard and the running boards.
  const tube = (card: Card, a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
    const axis = b.clone().sub(a).normalize();
    const u = axis.clone().cross(Math.abs(axis.y) > .95 ? rear : up).normalize();
    const w = axis.clone().cross(u);
    const offset = (i: number) => u.clone().multiplyScalar(r * Math.cos(i * Math.PI / 4))
      .addScaledVector(w, r * Math.sin(i * Math.PI / 4));
    for (let i = 0; i < 8; i++) {
      const p = offset(i), q = offset(i + 1);
      card.face(mat, p, a.clone().add(p), b.clone().add(p), b.clone().add(q), a.clone().add(q));
    }
  };
  fitting(0, 39, -176, 159, 13, 14, 3.5, front, trim, dark);
  fitting(0, 41, 151, 158, 14, 12, 2.6, rear, trim, dark);
  // Black slatted grille between the square lamp housings. Keep the
  // centre unbranded, with a bright surround instead of a maker's badge.
  fitting(0, 80, nose, 82, 40, .9, 2, front, dark, step);
  for (let i = -3; i <= 3; i++) {
    const y = 80 + i * 5;
    details.face(paint, front, v(-39, y - 1.3, nose - 1.4), v(39, y - 1.3, nose - 1.4),
      v(39, y + 1.3, nose - 1.4), v(-39, y + 1.3, nose - 1.4));
  }
  // The guard bends back toward the grille at the top. Its two lamps sit
  // above the crossbar, leaving the raised bonnet visible between them.
  tube(details, v(-31, 98, -184), v(31, 98, -184), 3, step);
  tube(details, v(-36, 57, -186), v(36, 57, -186), 2.4, step);
  fitting(0, 59, -185, 39, 10, 4, 1, front, ivory, trim);
  for (const s of sides) {
    const upright = v(s * 36, 91, -184);
    tube(details, v(s * 36, 41, -187), upright, 3, step);
    tube(details, upright, v(s * 29, 98, -184), 3, step);
    const x = s * 56, y = 82, z = nose - .7;
    fitting(x, y, nose, 31, 38, .6, 3.5, front, trim, dark);
    const n = 20;
    const head = (r: number, d: number, i: number) => {
      const a = i * 2 * Math.PI / n;
      return v(x + r * Math.cos(a), y + r * Math.sin(a), z - d);
    };
    for (let i = 0; i < n; i++) {
      const j = i + 1;
      details.face(trim, front, head(12.15, .12, i), head(12.15, .12, j), head(11.25, 1.5, j), head(11.25, 1.5, i));
      details.face(bright, front, head(11.25, 1.5, i), head(11.25, 1.5, j), head(9.7, 1.62, j), head(9.7, 1.62, i));
      details.face(lamp, front, v(x, y, z - 1.75), head(9.7, 1.62, i), head(9.7, 1.62, j));
      const spot = (i: number, r: number, depth: number) => v(s * 14 + r * Math.cos(i * 2 * Math.PI / n),
        111 + r * Math.sin(i * 2 * Math.PI / n), depth);
      const radial = spot(i, 1, 0).sub(spot(i, 0, 0));
      details.face(steel, radial, spot(i, 9, -180), spot(j, 9, -180), spot(j, 11, -187), spot(i, 11, -187));
      details.face(trim, rear, spot(i, 9, -180), spot(j, 9, -180), spot(i, 0, -180));
      details.face(bright, front, spot(i, 11, -187), spot(j, 11, -187), spot(j, 9, -188), spot(i, 9, -188));
      details.face(lamp, front, spot(i, 9, -188), spot(j, 9, -188), spot(i, 0, -188.6));
    }
    // Raised amber repeaters on the two outer bonnet shelves.
    const block = (mat: THREE.Material, half: number, base: number, top: number, z0: number, z1: number) => {
      const row = (y: number, z: number) => [v(x - half, y, z), v(x + half, y, z)] as const;
      const [a, b] = row(base, z0), [c, d] = row(base, z1);
      const [e, f] = row(top, z0 + 1), [g, h] = row(top, z1 - 1);
      details.face(mat, up, e, f, h, g);
      details.face(mat, front, a, b, f, e);
      details.face(mat, rear, c, d, h, g);
      details.face(mat, v(-1, 0, 0), a, e, g, c);
      details.face(mat, v(1, 0, 0), b, f, h, d);
    };
    block(trim, 7, 101, 105, -176, -157);
    block(indicator, 6, 105, 110, -175, -158);
    fitting(s * 63, 65, 155, 15, 27, 3.6, 2.15, rear, trim, dark);
    fitting(s * 63, 65, 158.61, 12, 11, .3, .5, rear, red, trim);
    fitting(s * 63, 74, 158.61, 12, 5, .3, .5, rear, amber, trim);
    fitting(s * 63, 56, 158.61, 12, 5, .3, .5, rear, ivory, trim);
    const out = v(s, 0, 0);
    fitting(s * 76, 86, 15, 15, 4.5, 1.65, .85, out, trim, dark);
    for (const h of [88, 52]) fitting(s * 76, h, -68, 7, 4, 1.2, .6, out, step, trim);
    tube(details, v(s * 85, 30, -64), v(s * 85, 30, 32), 3.2, steel);
    for (const end of [-64, 32]) tube(details, v(s * 85, 30, end), v(s * 69, 34, end), 3.2, steel);

    // Upright mirrors on short black stalks, a side step and a continuous
    // protective rub strip above the arches tie the two ends together.
    details.face(trim, front, v(s * 71, 108, -67), v(s * 84, 112, -67), v(s * 84, 116, -67), v(s * 71, 112, -67));
    fitting(s * 83, 123, -69, 13, 20, 5, 1.7, rear, trim, trim);
    fitting(s * 83, 123, -64, 10.4, 17, .3, 1, rear, steel, trim);
    fitting(s * 83, 123, -64, 13, 20, 5, 1.7, front, trim, trim);
    const line = (z0: number, y0: number, z1: number, y1: number, mat: THREE.Material) =>
      print.face(mat, out, v(s * 76.2, y0, z0), v(s * 76.2, y0, z1), v(s * 76.2, y1, z1), v(s * 76.2, y1, z0));
    line(-70, 41, -69, 104, dark);
    line(32, 41, 33, 104, dark);
    line(-70, 41, 33, 42, dark);
    for (const [from, to] of [[-173, -71], [-68, 31], [34, 147]] as const) {
      fitting(s * 76, 94.5, (from + to) / 2, to - from, 4.8, 1.6, .75, out, trim, dark);
    }
    for (let z = -95; z < -76; z += 4) line(z, 101, z + 1.7, 103, dark);
  }
  // Separate folded bonnet. The ridges converge towards the grille and
  // the shoulders fall away to the flat shelves beneath the indicators.
  const lid = new Card();
  const bonnet = (z: number, ridge: number, edge: number, h: number, y: number) => [
    v(-edge, y - 2, z), v(-edge, y, z), v(-ridge, h, z),
    v(ridge, h, z), v(edge, y, z), v(edge, y - 2, z),
  ];
  const leading = bonnet(-181, 24, 47, 112, 106);
  const trailing = bonnet(-73, 36, 55, 119, 108);
  const normals = [v(-1, 0, 0), up, up, up, v(1, 0, 0), down];
  for (let i = 0; i < leading.length; i++) {
    const j = (i + 1) % leading.length;
    lid.face(i === 5 ? dark : paint, normals[i]!, leading[i]!, leading[j]!, trailing[j]!, trailing[i]!);
  }
  lid.face(paint, front, ...leading);
  lid.face(paint, rear, ...trailing);
  // A continuous dark reveal under the leading edge and along both sides.
  lid.face(dark, front, leading[0]!, leading[5]!, v(47, 102, -178), v(-47, 102, -178));
  for (const s of sides) {
    const j = s < 0 ? 0 : 5;
    lid.face(dark, v(s, 0, 0), leading[j]!, trailing[j]!, v(s * 55, 104, -73), v(s * 47, 102, -178));
  }
  jeep.add(lifted(lid, 'raised-bonnet'));

  // The cross-axles run between the real wheel centres below the lifted tub.
  const runningGear = new Card();
  for (const z of axles) {
    const center = radius + contact;
    tube(runningGear, v(-62, center, z), v(62, center, z), 4, dark);
    tube(runningGear, v(-10, center, z), v(10, center, z), 9, steel);
  }
  jeep.add(mesh(runningGear, 'live-axles'));

  // Parked twin wipers just inside the separate windshield seal.
  const windshield = (x: number, y: number) => v(x, y, lowerFront.z + 1.15 + (y - lowerFront.y) *
    (upperFront.z - lowerFront.z) / (upperFront.y - lowerFront.y));
  for (const x of [-44, 9]) {
    print.face(trim, front, windshield(x, 112.3), windshield(x + 2.3, 112.3),
      windshield(x + 12, 118.4), windshield(x + 10, 118.9));
    print.face(trim, front, windshield(x + 6, 117.8), windshield(x + 31, 120.7),
      windshield(x + 31, 122.2), windshield(x + 6, 119.4));
  }
  const tailSeam = (x0: number, y0: number, x1: number, y1: number) =>
    print.face(dark, rear, v(x0, y0, 155.2), v(x1, y0, 155.2), v(x1, y1, 155.2), v(x0, y1, 155.2));
  // Rear wiper parked across the glass above the spare.
  const wiper = (x: number, y: number) => v(x, y, lowerBack.z - 1 + (y - lowerBack.y) *
    (upperBack.z - lowerBack.z) / (upperBack.y - lowerBack.y));
  print.face(trim, rear, wiper(-43, 122), wiper(-42, 124), wiper(-16, 135), wiper(-16, 133));
  print.face(trim, rear, wiper(-34, 132), wiper(16, 136), wiper(16, 138), wiper(-34, 134));
  tailSeam(-54, 49, -53.25, 102);
  tailSeam(53.25, 49, 54, 102);
  tailSeam(-53.25, 49, 53.25, 49.75);
  for (const y of [86, 57]) fitting(54, y, 155, 10, 4, 1.4, .6, rear, step, trim);
  fitting(-46, 86, 155, 6, 14, 2, 1, rear, trim, dark);
  fitting(-39, 56, 155, 23, 9, 1.2, 1.2, rear, ivory, trim);
  fitting(0, 89, 154, 38, 31, 7, 4.5, rear, step, trim);

  // Keep the unstyled factory's crease contract. Race and studio strip this
  // fallback and use the shared graphicStyle hull and crease treatment instead.
  const ink = new THREE.LineBasicMaterial({ color: 0x292638 });
  for (const shell of [lifted(body, 'folded-chassis'), lifted(cabin, 'folded-cabin')]) {
    const creases = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry, 30), ink);
    creases.name = 'ink-creases';
    shell.add(creases);
    jeep.add(shell);
  }
  for (const accessory of [lifted(details, 'jeep-fittings'), lifted(print, 'jeep-panel-print')]) {
    accessory.userData.noHull = true;
    accessory.userData.noCreases = true;
    jeep.add(accessory);
  }

  // Folded shoulder and stepped steel dish from one pattern for both the
  // road tires and the upright spare. Small pressed vents, no shiny alloys.
  function wheel(name: string, r: number, depth: number, axis: THREE.Vector3, place: (d: number, y: number, t: number) => THREE.Vector3) {
    const card = new Card(), tangent = axis.z ? v(1, 0, 0) : rear;
    const n = 24;
    const at = (d: number, ratio: number, a: number) => place(d, r * ratio * Math.cos(a), r * ratio * Math.sin(a));
    const rings = [
      [depth, 0, rubber], [depth, .87, rubber], [depth - 4.6, 1, rubber], [4.6, 1, rubber],
      [0, .88, sidewall], [0, .59, sidewall], [.35, .555, bright], [1.4, .52, steel],
      [4.4, .457, dark], [4.4, 0, steel],
    ] as const;
    for (let i = 0; i < n; i++) {
      const a = i * 2 * Math.PI / n, b = (i + 1) * 2 * Math.PI / n, mid = (a + b) / 2;
      const radial = up.clone().multiplyScalar(Math.cos(mid)).addScaledVector(tangent, Math.sin(mid));
      for (let j = 1; j < rings.length; j++) {
        const [da, ra] = rings[j - 1]!, [db, rb, material] = rings[j]!;
        const normal = radial.clone().multiplyScalar(da - db).addScaledVector(axis, (ra - rb) * r);
        card.face(material, normal, at(da, ra, a), at(da, ra, b), at(db, rb, b), at(db, rb, a));
      }
      // Stagger the tread blocks on each shoulder. The crown stays at
      // the nominal radius so contact and arch clearance do not change.
      const offset = i % 2 ? 3 : depth - 13;
      const half = (b - a) * .32;
      card.face(sidewall, radial, at(offset, 1, mid - half), at(offset + 10, 1, mid - half),
        at(offset + 10, 1, mid + half), at(offset, 1, mid + half));
      card.face(steel, axis, at(2.6, 0, a), at(2.6, .19, a), at(2.6, .19, b));
      card.face(bright, axis, at(2.3, 0, a), at(2.3, .073, a), at(2.3, .073, b));
    }
    for (let i = 0; i < 5; i++) {
      const a = i * 2 * Math.PI / 5;
      card.face(dark, axis, at(4.22, .28, a - .19), at(4.22, .41, a - .24),
        at(4.22, .41, a + .24), at(4.22, .28, a + .19));
    }
    const tire = mesh(card, name);
    tire.userData.noHull = true;
    tire.userData.noCreases = true;
    jeep.add(tire);
  }
  for (const s of sides) for (const z of axles) {
    wheel('tire', radius, 34, v(s, 0, 0), (d, y, t) => v(s * (86 - d), radius + contact + y, z + t * scale.y / scale.z));
  }
  wheel('tailgate-spare', radius, 29, rear, (d, y, t) => v(t * scale.y / scale.x, 89 + lift + y, 190 - d));
  return jeep;
}
