import * as THREE from 'three';

// Draw the card pattern in a 180 × 380 envelope (nose at -Z). Only the
// footprint is rescaled: heights and wheel contact are in road units.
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

  mesh(name: string, width: number, length: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.points.map((x, i) =>
      i % 3 === 0 ? x * width / 180 : i % 3 === 1 ? x / 1000 : x * length / 380), 3));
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

// z, bonnet/deck half-span and height, outside sheet half-span and height.
// A narrow bonnet and dropped front fender decks give the nose its T-section.
const stations = [
  [-187, 51, 103, 56, 97], [-174, 53, 108, 72, 92], [-149, 54, 110, 76, 94],
  [-89, 56, 110, 76, 96], [-73, 61, 110, 76, 98], [-62, 70, 107, 76, 101],
  [-54, 72, 101, 76, 101], [144, 71, 101, 76, 101], [155, 69, 98, 73, 98],
] as const;
const axles = [-127, 94] as const;
const radius = 41, contact = -1;
// Cut arch: longitudinal offset, height of the inner lip, flare projection.
const arch = [
  [-46, 34, 1], [-44, 49, 8], [-40, 62, 12], [-29, 80, 14], [-15, 86, 14],
  [15, 86, 14], [29, 80, 14], [40, 62, 12], [44, 49, 8], [46, 34, 1],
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

export function createJeepCar(color: number, width: number, length: number): THREE.Group {
  const jeep = new THREE.Group();
  jeep.name = 'paper-car-jeep';
  const paint = stock('player paint', color);
  const ivory = stock('warm ivory hardtop', 0xeee1c8);
  const trim = stock('black wing flares and seals', 0x292a30);
  const step = stock('folded bumper steel', 0x494b51);
  const dark = stock('recess and panel gap', 0x181b24);
  const steel = stock('dark pressed steel', 0x51535c);
  const bright = stock('satin hardware', 0xa2a39b);
  const glass = stock('smoked glazing', 0x405e6e, 'glass');
  const lamp = stock('warm round headlamp', 0xffe6bc, 'glow');
  const red = stock('upright crimson lens', 0xe52e4b, 'glow');
  const amber = stock('amber marker', 0xcd7133);
  const rubber = stock('tire tread', 0x272830);
  const sidewall = stock('tire sidewall', 0x34343b);
  const decal = stock('screen-printed sandstone stripe', 0xd1ae77);
  const pin = stock('screen-printed rust keyline', 0x985442);
  const body = new Card(), cabin = new Card(), details = new Card(), print = new Card();
  const mesh = (card: Card, name: string) => card.mesh(name, width, length);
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
  for (const [z, out] of [[-187, front], [155, rear]] as const) {
    const perimeter = [...[...profile(z, -1)].reverse(), ...profile(z, 1)];
    const center = v(0, 66, z);
    perimeter.forEach((p, i) => body.face(paint, out, center, p, perimeter[(i + 1) % perimeter.length]!));
  }

  // Separate glass openings are sunk through the hardtop card, with dark
  // returns around them. The painted windshield frame meets the tub collar.
  const lowerFront = v(69, 100, -73), lowerBack = v(70, 98, 154);
  const upperFront = v(67, 175, -54), upperBack = v(68, 175, 147);
  const eaveFront = v(70, 179, -55), eaveBack = v(71, 179, 148);
  const crestFront = v(66, 185, -50), crestBack = v(67, 185, 143);
  const L = (p: THREE.Vector3) => mirror(p, -1);
  const sample = ([a, b, c, d]: Quad, u: number, t: number) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), t);
  function surround(panel: Quad, out: THREE.Vector3, lower: number, split: boolean, frame: THREE.Material) {
    const [a, b, c, d] = panel;
    const u = split ? [.05, .435, .463, .961] : [.046, .954];
    const base = u.map(s => sample(panel, s, lower));
    const head = u.map(s => sample(panel, s, .92));
    cabin.face(paint, out, a, b, ...[...base].reverse());
    cabin.face(frame, out, d, c, ...[...head].reverse());
    cabin.face(frame, out, a, d, head[0]!, base[0]!);
    cabin.face(frame, out, b, c, head.at(-1)!, base.at(-1)!);
    for (let i = 1; i < u.length; i++) {
      const lip = [base[i - 1]!, base[i]!, head[i]!, head[i - 1]!] as const;
      if (i === 2) { cabin.face(ivory, out, ...lip); continue; }
      const pane = [[.019, .032], [.981, .032], [.981, .963], [.019, .963]].map(([x, y]) =>
        sample(lip, x!, y!).addScaledVector(out, -1.65));
      for (let j = 0; j < 4; j++) {
        const k = (j + 1) % 4;
        cabin.face(trim, out, lip[j]!, lip[k]!, pane[k]!, pane[j]!);
      }
      cabin.face(glass, out, ...pane);
    }
  }
  cabin.face(paint, down, L(lowerFront), lowerFront, lowerBack, L(lowerBack));
  surround([L(lowerFront), lowerFront, upperFront, L(upperFront)], front, .117, false, paint);
  surround([L(lowerBack), lowerBack, upperBack, L(upperBack)], rear, .188, false, ivory);
  for (const s of sides) surround([mirror(lowerFront, s), mirror(lowerBack, s), mirror(upperBack, s), mirror(upperFront, s)],
    v(s, 0, 0), .15, true, ivory);
  for (const [lowF, lowB, topF, topB, mat] of [
    [upperFront, upperBack, eaveFront, eaveBack, ivory], [eaveFront, eaveBack, crestFront, crestBack, ivory],
  ] as const) {
    cabin.face(mat, front, L(lowF), lowF, topF, L(topF));
    cabin.face(mat, rear, L(lowB), lowB, topB, L(topB));
    for (const s of sides) cabin.face(mat, v(s, .3, 0), ...[lowF, lowB, topB, topF].map(p => mirror(p, s)));
  }
  cabin.face(ivory, up, L(crestFront), crestFront, crestBack, L(crestBack));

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
  fitting(0, 43, -178, 160, 13, 12, 3.8, front, step, trim);
  fitting(0, 40, 151, 152, 12, 12, 3.4, rear, step, trim);
  for (let i = -3; i <= 3; i++) {
    const x = i * 7.7;
    fitting(x, 81, -187, 4.7, 33, .85, 1.65, front, dark, step);
  }
  for (const s of sides) {
    const x = s * 40, y = 87, z = -187;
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
    }
    fitting(x, 66, -187, 16, 6, .95, 1.3, front, amber, trim);
    fitting(s * 63, 65, 155, 13, 22, 3.6, 2.15, rear, red, trim);
    fitting(s * 63, 57, 158.61, 9.2, 3.3, .2, .5, rear, ivory, red);
    const out = v(s, 0, 0);
    fitting(s * 76, 90, 14, 11, 3.9, 1.15, .85, out, steel, trim);
    fitting(s * 76, 82, -64, 6.1, 4, .72, .6, out, step, trim);
    fitting(s * 76, 51, -64, 6.1, 4, .72, .6, out, step, trim);

    // Folded stalk and a small rectangular door mirror, inboard of the flares.
    details.face(step, up, v(s * 70, 109, -66), v(s * 70, 109, -61), v(s * 84, 117, -60), v(s * 84, 117, -65));
    fitting(s * 81, 117, -66.5, 14, 9.2, 4.8, 1.9, rear, trim, trim);
    fitting(s * 81, 117, -61.7, 11.6, 6.6, .16, 1.15, rear, bright, trim);

    // One tapered period stripe. It sits on the door, not across the wheel arch.
    const sidePoint = (z: number, y: number) => v(s * 76.20, y, z);
    const line = (z0: number, y0: number, z1: number, y1: number, mat: THREE.Material) =>
      print.face(mat, out, sidePoint(z0, y0), sidePoint(z1, y0), sidePoint(z1, y1), sidePoint(z0, y1));
    line(-68.7, 43, -67.7, 97, dark);
    line(26, 43, 26.9, 100, dark);
    line(-68.7, 43, 26.9, 44, dark);
    for (const [low, high, mat] of [[70, 75.7, decal], [67.5, 69, pin]] as const) {
      print.face(mat, out, sidePoint(-58, low), sidePoint(37, low), sidePoint(44, high), sidePoint(-54, high));
    }
  }
  // Bonnet shut line follows the folded deck across its breakpoints.
  function bonnet(x0: number, x1: number, from: number, to: number) {
    const cuts = [from, ...zs.filter(z => z > from && z < to), to];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!;
      const A = section(a).height + .2, B = section(b).height + .2;
      print.face(dark, up, v(x0, A, a), v(x1, A, a), v(x1, B, b), v(x0, B, b));
    }
  }
  bonnet(-49, -48.25, -183, -78);
  bonnet(48.25, 49, -183, -78);
  bonnet(-48.25, 48.25, -183, -182.25);
  bonnet(-48.25, 48.25, -78.75, -78);
  // Parked twin wipers just inside the separate windshield seal.
  const windshield = (x: number, y: number) => v(x, y, -71.56 + (y - 100) * 19 / 75);
  for (const x of [-44, 9]) {
    print.face(trim, front, windshield(x, 112.3), windshield(x + 2.3, 112.3),
      windshield(x + 12, 118.4), windshield(x + 10, 118.9));
    print.face(trim, front, windshield(x + 6, 117.8), windshield(x + 31, 120.7),
      windshield(x + 31, 122.2), windshield(x + 6, 119.4));
  }
  const tailSeam = (x0: number, y0: number, x1: number, y1: number) =>
    print.face(dark, rear, v(x0, y0, 155.2), v(x1, y0, 155.2), v(x1, y1, 155.2), v(x0, y1, 155.2));
  tailSeam(-54, 45, -53.25, 95);
  tailSeam(53.25, 45, 54, 95);
  tailSeam(-53.25, 45, 53.25, 45.75);
  tailSeam(-53.25, 94.25, 53.25, 95);
  fitting(-41, 52, 155, 19, 8, 1.2, 1.2, rear, ivory, trim);
  fitting(0, 89, 154, 38, 31, 7, 4.5, rear, step, trim);

  // Keep the unstyled factory's crease contract. Race and studio strip this
  // fallback and use the shared graphicStyle hull and crease treatment instead.
  const ink = new THREE.LineBasicMaterial({ color: 0x292638 });
  for (const shell of [mesh(body, 'folded-chassis'), mesh(cabin, 'folded-cabin')]) {
    const creases = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry, 30), ink);
    creases.name = 'ink-creases';
    shell.add(creases);
    jeep.add(shell);
  }
  for (const accessory of [mesh(details, 'jeep-fittings'), mesh(print, 'jeep-panel-print')]) {
    accessory.userData.noHull = true;
    accessory.userData.noCreases = true;
    jeep.add(accessory);
  }

  // Folded shoulder and stepped steel dish from one pattern for both the
  // road tires and the upright spare. Small pressed vents, no shiny alloys.
  function wheel(name: string, r: number, depth: number, axis: THREE.Vector3, place: (d: number, y: number, t: number) => THREE.Vector3) {
    const card = new Card(), tangent = axis.z ? v(1, 0, 0) : rear;
    const n = 20;
    const at = (d: number, ratio: number, a: number) => place(d, r * ratio * Math.cos(a), r * ratio * Math.sin(a));
    const rings = [
      [depth, 0, rubber], [depth, .87, rubber], [depth - 4.6, 1, rubber], [4.6, 1, rubber],
      [0, .88, sidewall], [0, .59, sidewall], [.35, .555, steel], [1.4, .52, steel],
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
    wheel('tire', radius, 34, v(s, 0, 0), (d, y, t) => v(s * (86 - d), radius + contact + y, z + t));
  }
  wheel('tailgate-spare', 37, 29, rear, (d, y, t) => v(t, 89 + y, 190 - d));
  return jeep;
}
