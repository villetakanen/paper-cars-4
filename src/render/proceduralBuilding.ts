import * as THREE from 'three';
import { calibrateBuildingAccent, type BuildingDescriptor, type BuildingFootprint } from '../city/buildings.js';
import type { GraphicStyle } from './graphicStyle.js';

type Point = readonly [x: number, y: number, z: number];
type Ring = readonly [Point, Point, Point, Point];
type Rect = readonly [left: number, bottom: number, right: number, top: number];

// Each batch has one surface and ink policy. Keep hard normal splits between faces
// while indexing their triangles, with no intermediate Three.js geometries to merge.
class Batch {
  private readonly positions: number[] = [];
  private readonly indices: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];

  constructor(private readonly map?: THREE.Texture, private readonly tintFaces = false) {}

  face(points: readonly Point[], triangles?: readonly (readonly number[])[],
    uv?: (point: Point, index: number) => [number, number], shade = 1): void {
    const offset = this.positions.length / 3;
    for (const [index, point] of points.entries()) {
      this.positions.push(...point);
      if (this.map) this.uvs.push(...(uv?.(point, index) ?? [0.0625, 0.5]));
      if (this.tintFaces) this.colors.push(shade, shade, shade);
    }
    if (triangles) {
      for (const triangle of triangles) for (const i of triangle) this.indices.push(offset + i);
    } else {
      for (let i = 1; i < points.length - 1; i++) this.indices.push(offset, offset + i, offset + i + 1);
    }
  }

  addTo(root: THREE.Group, name: string, color: number | THREE.Color,
    surface?: 'glass' | 'glow', ink = false): void {
    if (!this.indices.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    if (this.map) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.tintFaces) geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    const material = new THREE.MeshStandardMaterial({
      color, roughness: 0.88, map: this.map ?? null, vertexColors: this.tintFaces,
    });
    if (surface) material.userData.celSurface = surface;
    if (surface === 'glow') {
      material.emissive.copy(material.color);
      material.emissiveIntensity = 0.45;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    if (!ink) {
      mesh.userData.noHull = true;
      mesh.userData.noCreases = true;
    }
    root.add(mesh);
  }
}

// Viewed from above, a ring has upward winding.
function roofRing({ minX, maxX, minZ, maxZ }: BuildingFootprint, y: number, outset: number): Ring {
  return [[minX - outset, y, minZ - outset], [minX - outset, y, maxZ + outset],
    [maxX + outset, y, maxZ + outset], [maxX + outset, y, minZ - outset]];
}

function connect(batch: Batch, lower: Ring, upper: Ring, inward = false, shade = 1): void {
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const face = [lower[i]!, lower[j]!, upper[j]!, upper[i]!];
    batch.face(inward ? face.reverse() : face, undefined, undefined, shade);
  }
}

function buildRoof(descriptor: BuildingDescriptor, roof: Batch, hardware: Batch, gableRise: number): void {
  const { footprint, roof: { form, overhang, height }, wallHeight } = descriptor;
  const { minX, maxX, minZ, maxZ } = footprint;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const peak = wallHeight + height;

  if (form === 'gable') {
    // One closed folded cap. Continue the pitch beyond the walls on all four
    // sides, rather than butting separate slabs against each other at the ridge.
    const t = 0.024;
    const eave = wallHeight - 0.002 - gableRise * overhang / (width / 2);
    const bottom = roofRing(footprint, eave, overhang);
    const fascia = roofRing(footprint, eave + t * 0.64, overhang);
    const top = roofRing(footprint, eave + t, overhang - 0.004);
    const folded = (ring: Ring, ridgeY: number, underside: boolean) => {
      const [a, b, c, d] = ring;
      const front: Point = [cx, ridgeY, a[2]];
      const back: Point = [cx, ridgeY, b[2]];
      for (const face of [[a, b, back, front], [front, back, c, d]]) {
        roof.face(underside ? face.reverse() : face, undefined, undefined, underside ? 0.60 : 1);
      }
      return [a, b, back, c, d, front];
    };
    const lower = folded(bottom, peak - t, true);
    const upper = folded(top, peak, false);
    const ridgeY = peak - t * 0.36;
    const [a, b, c, d] = fascia;
    const edge: Point[] = [a, b, [cx, ridgeY, b[2]], c, d, [cx, ridgeY, a[2]]];
    for (let i = 0; i < lower.length; i++) {
      const j = (i + 1) % lower.length;
      roof.face([lower[i]!, lower[j]!, edge[j]!, edge[i]!], undefined, undefined, 0.68);
      roof.face([edge[i]!, edge[j]!, upper[j]!, upper[i]!], undefined, undefined, 1.15);
    }
    return;
  }

  const soffit = roofRing(footprint, wallHeight - 0.004, overhang);
  roof.face([...soffit].reverse(), undefined, undefined, 0.56);
  if (form === 'hip') {
    const fascia = roofRing(footprint, wallHeight + 0.011, overhang);
    const eaves = roofRing(footprint, wallHeight + 0.021, overhang - 0.005);
    connect(roof, soffit, fascia, false, 0.68);
    connect(roof, fascia, eaves, false, 1.15);
    // Shorten the ridge along the longer plan dimension to make four true slopes.
    const alongZ = depth >= width;
    const halfRidge = Math.max(Math.abs(depth - width), Math.max(width, depth) * 0.17) / 2;
    const [a, b, c, d] = alongZ ? eaves : [eaves[1], eaves[2], eaves[3], eaves[0]];
    const near: Point = alongZ ? [cx, peak, cz - halfRidge] : [cx - halfRidge, peak, cz];
    const far: Point = alongZ ? [cx, peak, cz + halfRidge] : [cx + halfRidge, peak, cz];
    roof.face([a, b, far, near]);
    roof.face([near, far, c, d]);
    roof.face([d, a, near]);
    roof.face([b, c, far]);
    return;
  }

  const outer = roofRing(footprint, peak, overhang);
  const parapet = roofRing(footprint, peak - 0.013, overhang - 0.007);
  const coping = roofRing(footprint, peak - 0.013, overhang);
  const copingInset = overhang - 0.032;
  const inner = roofRing(footprint, peak, copingInset);
  const deckY = wallHeight + height * 0.26;
  const deck = roofRing(footprint, deckY, copingInset);
  connect(roof, soffit, parapet, false, 0.8);
  connect(roof, parapet, coping, false, 0.58);
  connect(roof, coping, outer, false, 1.16);
  connect(roof, outer, inner, false, 1.18);
  connect(roof, deck, inner, true, 0.74);
  roof.face(deck, undefined, undefined, 0.82);

  // A low service housing stays tucked below the coping, not a second silhouette.
  const vent: BuildingFootprint = {
    minX: cx - width * 0.26, maxX: cx - width * 0.04,
    minZ: cz + depth * 0.13, maxZ: cz + depth * 0.27,
  };
  const ventBase = roofRing(vent, deckY - 0.002, 0);
  const ventTop = roofRing(vent, wallHeight + height * 0.87, 0);
  connect(hardware, ventBase, ventTop);
  hardware.face(ventTop);
}

interface Facade {
  readonly span: number;
  /** Local U points to the viewer's right; positive offset is out of the wall. */
  readonly at: (u: number, y: number, offset: number) => Point;
}

interface Opening {
  readonly rect: Rect;
  readonly kind: 'window' | 'sash' | 'display' | 'warm-display' | 'door' | 'shop-door';
}

function outline([left, bottom, right, top]: Rect): THREE.Vector2[] {
  return [new THREE.Vector2(left, bottom), new THREE.Vector2(right, bottom),
    new THREE.Vector2(right, top), new THREE.Vector2(left, top)];
}

function panel(batch: Batch, face: Facade, rect: Rect, offset: number): void {
  const [l, b, r, t] = rect;
  batch.face([face.at(l, b, offset), face.at(r, b, offset), face.at(r, t, offset), face.at(l, t, offset)]);
}

function faceBox(batch: Batch, face: Facade, [l, b, r, t]: Rect, from: number, to: number): void {
  const ring = (y: number): Ring => [face.at(l, y, from), face.at(l, y, to), face.at(r, y, to), face.at(r, y, from)];
  const lower = ring(b), upper = ring(t);
  batch.face([...lower].reverse());
  batch.face(upper);
  connect(batch, lower, upper);
}

// Small linear albedo bake: Y follows the wall height; X follows reveal depth.
// The second half omits the horizontal eave band on pitched gable ends.
const BAKE_WIDTH = 8, BAKE_HEIGHT = 64;
function bakeWallCrevices(wallHeight: number): THREE.DataTexture {
  const pixels = new Uint8Array(BAKE_WIDTH * BAKE_HEIGHT * 4);
  for (let row = 0; row < BAKE_HEIGHT; row++) {
    const y = row / (BAKE_HEIGHT - 1) * wallHeight;
    const base = 1 - 0.26 * (1 - THREE.MathUtils.smoothstep(y, 0.012, 0.071));
    const eave = 1 - 0.24 * (1 - THREE.MathUtils.smoothstep(wallHeight - y, 0.005, 0.061));
    for (let col = 0; col < BAKE_WIDTH; col++) {
      const reveal = 1 - 0.29 * (col % 4) / 3;
      const albedo = Math.round(255 * base * reveal * (col < 4 ? eave : 1));
      pixels.set([albedo, albedo, albedo, 255], (row * BAKE_WIDTH + col) * 4);
    }
  }
  const map = new THREE.DataTexture(pixels, BAKE_WIDTH, BAKE_HEIGHT);
  map.name = 'building-crevice-albedo';
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** An unstyled, independently disposable visual in cell units. Rotation, scale,
 * placement and graphicStyle's 'structure' pass are the caller's responsibility. */
export function createProceduralBuilding(descriptor: BuildingDescriptor): THREE.Group {
  const { style, footprint, wallHeight, storeys, roof, streetDetail, palette, windowBays } = descriptor;
  const { minX, maxX, minZ, maxZ } = footprint;
  const width = maxX - minX, depth = maxZ - minZ;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const floor = wallHeight / storeys;
  const gableRise = roof.form === 'gable' ? roof.height - 0.024 + 0.002 : 0;
  const accentColor = calibrateBuildingAccent(palette.accent);
  const walls = new Batch(bakeWallCrevices(wallHeight));
  const roofCap = new Batch(undefined, true), stone = new Batch(), frame = new Batch();
  const accent = new Batch(), cream = new Batch(), glass = new Batch(), glow = new Batch();
  const front: Facade = { span: width, at: (u, y, out) => [cx - u, y, minZ - out] };
  const back: Facade = { span: width, at: (u, y, out) => [cx + u, y, maxZ + out] };
  const left: Facade = { span: depth, at: (u, y, out) => [minX - out, y, cz + u] };
  const right: Facade = { span: depth, at: (u, y, out) => [maxX + out, y, cz - u] };

  function buildFacade(face: Facade, openings: readonly Opening[], gable: boolean): void {
    const half = face.span / 2;
    const contour = outline([-half, 0, half, wallHeight]);
    if (gable) contour.splice(3, 0, new THREE.Vector2(0, wallHeight + gableRise));
    const holes = openings.map(({ rect }) => outline(rect));
    const triangles = THREE.ShapeUtils.triangulateShape(contour, holes);
    const uv = (recess: (index: number) => number) => ([, y]: Point, index: number): [number, number] => [
      ((gable ? 4 : 0) + recess(index) * 3 + 0.5) / BAKE_WIDTH,
      (THREE.MathUtils.clamp(y / wallHeight, 0, 1) * (BAKE_HEIGHT - 1) + 0.5) / BAKE_HEIGHT,
    ];
    walls.face([...contour, ...holes.flat()].map(p => face.at(p.x, p.y, 0)), triangles, uv(() => 0));

    openings.forEach(({ rect, kind }, index) => {
      const isDoor = kind === 'door' || kind === 'shop-door';
      const isDisplay = kind === 'display' || kind === 'warm-display';
      const inset = isDoor ? 0.046 : isDisplay ? 0.039 : 0.023;
      const rim = holes[index]!;
      const mouth = rim.map(p => face.at(p.x, p.y, 0));
      const rear = rim.map(p => face.at(p.x, p.y, -inset));
      walls.face(rear, undefined, uv(() => 1));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        walls.face([mouth[i]!, mouth[j]!, rear[j]!, rear[i]!], undefined, uv(vertex => vertex < 2 ? 0 : 1));
      }
      const [l, b, r, t] = rect;
      const rail = Math.min(0.012, (r - l) * 0.16);
      const backing = -inset + 0.002;
      if (isDoor) {
        panel(kind === 'shop-door' ? frame : accent, face, rect, backing);
        const glassBottom = kind === 'shop-door' ? b + (t - b) * 0.28 : t - 0.049;
        panel(glass, face, [l + rail, glassBottom, r - rail, t - rail], backing + 0.002);
        panel(stone, face, [r - rail * 2, b + (t - b) * 0.45, r - rail, b + (t - b) * 0.45 + 0.004],
          backing + 0.004);
        faceBox(stone, face, [l, b, r, b + 0.010], -inset, 0.005);
        return;
      }
      panel(glass, face, rect, backing);
      // The shop's upper transom catches a strip of interior light. The broad
      // lower pane stays reflective, even when the shop is open.
      const transom = b + (t - b) * 0.78;
      if (kind === 'warm-display') {
        panel(glow, face, [l + rail, transom + 0.005, r - rail, t - rail], backing + 0.002);
      }
      const jamb = isDisplay ? -0.014 : -0.003;
      panel(frame, face, [l, b, l + rail, t], jamb);
      panel(frame, face, [r - rail, b, r, t], jamb);
      panel(frame, face, [l + rail, t - rail, r - rail, t], jamb);
      if ((kind === 'window' && r - l > 0.083) || isDisplay) {
        const mid = (l + r) / 2;
        panel(frame, face, [mid - rail * 0.32, b, mid + rail * 0.32, isDisplay ? transom : t - rail], jamb);
      }
      if (kind === 'sash' || isDisplay) {
        const y = isDisplay ? transom : b + (t - b) * 0.49;
        panel(frame, face, [l + rail, y - 0.003, r - rail, y + 0.003], jamb);
      }
      faceBox(stone, face, [l - 0.004, b - 0.004, r + 0.004, b + rail * 0.63], -inset + 0.003, 0.009);
    });
  }

  function windowAt(u: number, level: number, halfWidth: number,
    bottom = 0.33, top = 0.76, kind: Opening['kind'] = 'window'): Opening {
    return { rect: [u - halfWidth, floor * (level + bottom), u + halfWidth, floor * (level + top)], kind };
  }

  function row(span: number, bays: number, level: number, kind?: Opening['kind']): Opening[] {
    const pitch = span * 0.83 / bays;
    return Array.from({ length: bays }, (_, bay) =>
      windowAt((bay - (bays - 1) / 2) * pitch, level, Math.min(0.086, pitch * 0.30), 0.33, 0.76, kind));
  }

  const storefront = streetDetail !== 'recessed-entry';
  const corner = style === 'building-corner-house';
  const cottage = style === 'building-cottage';
  const rowhouse = style === 'building-rowhouse';
  const doorLeft = width * (corner ? 0.10 : -0.40);
  const doorRight = doorLeft + Math.min(width * (cottage ? 0.34 : 0.25), 0.137);
  const entry: Opening = {
    rect: [doorLeft, 0.023, doorRight, floor * 0.69], kind: storefront ? 'shop-door' : 'door',
  };
  const displayL = corner ? -width * 0.43 : doorRight + width * 0.08;
  const displayR = corner ? width * 0.027 : width * 0.42;
  const display = (l: number, r: number, warm: boolean): Opening => ({
    rect: [l, floor * 0.19, r, floor * 0.69], kind: warm ? 'warm-display' : 'display',
  });
  const frontOpenings = [entry];
  if (storefront) {
    frontOpenings.push(display(displayL, displayR, streetDetail === 'lit-storefront'));
  } else {
    frontOpenings.push(windowAt(width * 0.18, 0, width * (cottage ? 0.24 : 0.20), 0.26, 0.71, 'sash'));
  }
  for (let level = 1; level < storeys; level++) {
    if (cottage) {
      frontOpenings.push(windowAt(-width * 0.13, level, width * 0.19, 0.28, 0.69, 'sash'));
    } else if (rowhouse) {
      frontOpenings.push(windowAt(-width * 0.255, level, width * 0.10, 0.23, 0.79, 'sash'));
      if (windowBays === 3) {
        frontOpenings.push(windowAt(width * 0.03, level, width * 0.074, 0.30, 0.75, 'sash'),
          windowAt(width * 0.245, level, width * 0.092, 0.30, 0.75, 'sash'));
      } else {
        frontOpenings.push(windowAt(width * 0.17, level, width * 0.18, 0.27, 0.74));
      }
    } else if (corner) {
      frontOpenings.push(windowAt(-width * 0.28, level, width * 0.10, 0.23, 0.74),
        ...row(width * 0.61, windowBays - 1, level, 'sash').map(({ rect: [l, b, r, t], kind }) =>
          ({ rect: [l + width * 0.15, b, r + width * 0.15, t] as Rect, kind })));
    } else {
      frontOpenings.push(...row(width, windowBays, level, level === 1 ? 'sash' : 'window'));
    }
  }
  if (gableRise) {
    const halfAttic = Math.min(width * 0.11, 0.045);
    frontOpenings.push({ rect: [-halfAttic, wallHeight + gableRise * 0.15,
      halfAttic, wallHeight + gableRise * 0.57], kind: 'window' });
  }
  buildFacade(front, frontOpenings, Boolean(gableRise));
  for (const face of [left, right, back]) {
    const openings: Opening[] = [];
    if (corner && face === right) {
      openings.push(display(-depth * 0.15, depth * 0.43, false));
      for (let level = 1; level < storeys; level++) {
        openings.push(windowAt(depth * 0.28, level, depth * 0.105, 0.23, 0.74),
          windowAt(-depth * 0.19, level, depth * 0.16, 0.36, 0.75, 'sash'));
      }
    } else {
      for (let level = 0; level < storeys; level++) {
        const u = face.span * (face === back ? 0.08 : -0.17);
        openings.push(windowAt(u, level, Math.min(0.068, face.span * 0.14), 0.35, 0.72, 'sash'));
        if (face !== back && level > 0 && !cottage) {
          openings.push(windowAt(face.span * 0.24, level, face.span * 0.077, 0.24, 0.73, 'sash'));
        }
      }
    }
    buildFacade(face, openings, face === back && Boolean(gableRise));
  }

  const base = roofRing(footprint, 0, 0);
  const top = roofRing(footprint, wallHeight, 0);
  walls.face([...base].reverse());
  if (gableRise) {
    const frontRidge: Point = [cx, wallHeight + gableRise, minZ];
    const backRidge: Point = [cx, wallHeight + gableRise, maxZ];
    walls.face([top[0], top[1], backRidge, frontRidge]);
    walls.face([frontRidge, backRidge, top[2], top[3]]);
  } else {
    walls.face(top);
  }

  const lantern = cottage ? doorLeft - width * 0.055 : doorRight + width * (corner ? 0.045 : storefront ? 0.04 : 0.06);
  faceBox(frame, front, [lantern - 0.012, floor * 0.57, lantern + 0.012, floor * 0.69], -0.001, 0.011);
  faceBox(glow, front, [lantern - 0.007, floor * 0.586, lantern + 0.007, floor * 0.67], 0.011, 0.018);

  function awning(face: Facade, start: number, end: number, stripes: number): void {
    const stripe = (end - start) / stripes;
    const run = Math.min(0.091, (end - start) * 0.23);
    const y = floor * 0.87;
    const profile = (u: number): Ring => [face.at(u, y, -0.002), face.at(u, y + 0.01, -0.002),
      face.at(u, y - 0.021, run), face.at(u, y - 0.035, run)];
    for (let i = 0; i < stripes; i++) {
      const batch = i % 2 === 0 ? accent : cream;
      const a = profile(start + i * stripe), b = profile(start + (i + 1) * stripe);
      for (let j = 0; j < 4; j++) {
        const next = (j + 1) % 4;
        batch.face([a[j]!, a[next]!, b[next]!, b[j]!]);
      }
      if (i === 0) batch.face([...a].reverse());
      if (i === stripes - 1) batch.face(b);
    }
    faceBox(frame, face, [start, y + 0.008, end, y + 0.018], -0.001, 0.012);
  }

  function shopFascia(face: Facade, l: number, r: number): void {
    faceBox(frame, face, [l, floor * 0.758, r, floor * 0.935], -0.001, 0.017);
    panel(accent, face, [l + 0.012, floor * 0.793, r - 0.012, floor * 0.9], 0.018);
    faceBox(stone, face, [l, floor * 0.935, r, floor * 0.951], -0.001, 0.024);
  }

  if (storefront) {
    if (streetDetail === 'awning') {
      awning(front, Math.min(doorLeft, displayL) - 0.014, displayR + 0.014, rowhouse ? 5 : 7);
      if (corner) awning(right, -depth * 0.17, depth * 0.45, 5);
    } else {
      shopFascia(front, -width * 0.45, width * 0.45);
      if (corner) shopFascia(right, -depth * 0.17, depth * 0.45);
    }
  } else if (cottage) {
    // A slim painted porch hood caps the sheltered door.
    faceBox(frame, front, [doorLeft - 0.017, floor * 0.752, doorRight + 0.017, floor * 0.782], 0, 0.068);
    faceBox(accent, front, [doorLeft - 0.019, floor * 0.782, doorRight + 0.019, floor * 0.808], 0, 0.072);
  } else {
    faceBox(stone, front, [doorLeft - 0.019, floor * 0.70, doorRight + 0.019, floor * 0.756], 0, 0.021);
  }

  if (corner) {
    // Two balcony fronts share a height above the shop and turn the composition
    // around its corner. The slab and rail alone read at chase distance.
    for (const [face, u] of [[front, -width * 0.28], [right, depth * 0.28]] as const) {
      const half = face.span * 0.137;
      const slab = floor * 1.183;
      const railY = slab + floor * 0.205;
      faceBox(stone, face, [u - half, slab - 0.014, u + half, slab], 0, 0.051);
      faceBox(frame, face, [u - half, railY, u + half, railY + 0.006], 0.043, 0.052);
      for (const post of [-1, -0.34, 0.34, 1]) {
        const x = u + half * post;
        faceBox(frame, face, [x - 0.003, slab, x + 0.003, railY], 0.043, 0.049);
      }
    }
  }
  // Thin stone courses, without a separate tile-wide plinth. The base sits
  // just above ground and below the recessed threshold.
  const stoneCourse = (bottom: number, top: number, lip: number) => {
    const lower = roofRing(footprint, bottom, lip), upper = roofRing(footprint, top, lip);
    connect(stone, lower, upper);
    connect(stone, roofRing(footprint, bottom, -0.001), lower);
    connect(stone, upper, roofRing(footprint, top, -0.001));
  };
  stoneCourse(0.002, 0.021, 0.004);
  if (storefront) {
    const course = floor * 1.02;
    stoneCourse(course - 0.007, course + 0.007, 0.008);
  }

  buildRoof(descriptor, roofCap, frame, gableRise);
  const root = new THREE.Group();
  root.name = `procedural-${style}`;
  walls.addTo(root, 'building-walls', palette.walls, undefined, true);
  const capColor = new THREE.Color(palette.roof);
  if (roof.form !== 'parapet') capColor.lerp(new THREE.Color(accentColor), 0.78);
  roofCap.addTo(root, 'building-roof', capColor, undefined, true);
  stone.addTo(root, 'building-stone-trim', palette.trim);
  frame.addTo(root, 'building-frames', 0x383e55);
  accent.addTo(root, 'building-accents', accentColor);
  cream.addTo(root, 'building-awning-stripes', 0xfbf8f2);
  glass.addTo(root, 'building-glass', 0x26485e, 'glass');
  glow.addTo(root, 'building-warm-light', 0xffcb80, 'glow');
  return root;
}

/** Style an exclusive generated building, returning paint meshes (not the added ink).
 * The root still owns the wall bake: the cel material borrows the same map, so
 * replacing its source material must not dispose the texture. */
export function styleProceduralBuilding(root: THREE.Object3D, style: GraphicStyle): THREE.Mesh[] {
  const surfaces: THREE.Mesh[] = [];
  root.traverse(child => { if (child instanceof THREE.Mesh) surfaces.push(child); });
  const getMaterials = (): THREE.Material[] => surfaces.flatMap(({ material }) => material);
  const detached = new Set(getMaterials());
  try {
    style.style(root, 'structure');
  } finally {
    for (const material of getMaterials()) detached.delete(material);
    for (const material of detached) material.dispose();
  }
  return surfaces;
}
