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

  constructor(private readonly map?: THREE.Texture) {}

  face(points: readonly Point[], triangles?: readonly (readonly number[])[],
    uv?: (point: Point, index: number) => [number, number]): void {
    const offset = this.positions.length / 3;
    for (const [index, point] of points.entries()) {
      this.positions.push(...point);
      if (this.map) this.uvs.push(...(uv?.(point, index) ?? [0.0625, 0.5]));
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
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.88, map: this.map ?? null });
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

function connect(batch: Batch, lower: Ring, upper: Ring, inward = false): void {
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const face = [lower[i]!, lower[j]!, upper[j]!, upper[i]!];
    batch.face(inward ? face.reverse() : face);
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
    const top = roofRing(footprint, eave + t, overhang);
    const folded = (ring: Ring, ridgeY: number, underside: boolean) => {
      const [a, b, c, d] = ring;
      const front: Point = [cx, ridgeY, a[2]];
      const back: Point = [cx, ridgeY, b[2]];
      for (const face of [[a, b, back, front], [front, back, c, d]]) {
        roof.face(underside ? face.reverse() : face);
      }
      return [a, b, back, c, d, front];
    };
    const lower = folded(bottom, peak - t, true);
    const upper = folded(top, peak, false);
    for (let i = 0; i < lower.length; i++) {
      const j = (i + 1) % lower.length;
      roof.face([lower[i]!, lower[j]!, upper[j]!, upper[i]!]);
    }
    return;
  }

  const soffit = roofRing(footprint, wallHeight - 0.004, overhang);
  roof.face([...soffit].reverse());
  if (form === 'hip') {
    const eaves = roofRing(footprint, wallHeight + 0.018, overhang);
    connect(roof, soffit, eaves);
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
  const copingInset = overhang - 0.032;
  const inner = roofRing(footprint, peak, copingInset);
  const deckY = wallHeight + height * 0.26;
  const deck = roofRing(footprint, deckY, copingInset);
  connect(roof, soffit, outer);
  connect(roof, outer, inner);
  connect(roof, deck, inner, true);
  roof.face(deck);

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
  readonly kind: 'window' | 'warm-window' | 'door';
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
  const roofCap = new Batch(), stone = new Batch(), frame = new Batch();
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
      const isDoor = kind === 'door';
      const inset = isDoor ? 0.046 : 0.023;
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
      if (isDoor) {
        panel(accent, face, rect, -inset + 0.002);
        panel(glow, face, [l + rail, t - 0.054, r - rail, t - 0.014], -inset + 0.004);
        faceBox(stone, face, [l, b, r, b + 0.010], -inset, 0.005);
        return;
      }
      panel(kind === 'warm-window' ? glow : glass, face, rect, -inset + 0.002);
      // Dark frame just inside the reveals, with a shallower sill and one mullion.
      const jamb = -0.003;
      panel(frame, face, [l, b, l + rail, t], jamb);
      panel(frame, face, [r - rail, b, r, t], jamb);
      panel(frame, face, [l + rail, t - rail, r - rail, t], jamb);
      if (r - l > 0.083) {
        const mid = (l + r) / 2;
        panel(frame, face, [mid - rail * 0.32, b, mid + rail * 0.32, t - rail], jamb);
      }
      faceBox(stone, face, [l - 0.004, b - 0.004, r + 0.004, b + rail * 0.63], -inset + 0.003, 0.009);
    });
  }

  function row(span: number, bays: number, level: number, litBay = -1): Opening[] {
    const pitch = span * 0.88 / bays;
    const halfWindow = Math.min(0.086, pitch * 0.33);
    const y = floor * (level + 0.55);
    return Array.from({ length: bays }, (_, bay): Opening => {
      const u = (bay - (bays - 1) / 2) * pitch;
      return { rect: [u - halfWindow, y - floor * 0.218, u + halfWindow, y + floor * 0.218],
        kind: bay === litBay ? 'warm-window' : 'window' };
    });
  }

  const shop = streetDetail !== 'recessed-entry';
  const doorLeft = -width * 0.40;
  const doorRight = doorLeft + Math.min(width * 0.30, 0.155);
  const displayL = doorRight + (shop ? 0.072 : 0.039);
  const displayR = width * 0.40;
  const frontOpenings: Opening[] = [{ rect: [doorLeft, 0.022, doorRight, floor * 0.69], kind: 'door' }];
  if (shop) {
    frontOpenings.push({ rect: [displayL, floor * 0.18, displayR, floor * 0.69], kind: 'warm-window' });
  } else {
    const mid = (displayL + displayR) / 2;
    const bays = storeys === 1 ? windowBays : Math.max(1, windowBays - 1);
    for (const opening of row(displayR - displayL, bays, 0)) {
      const [l, b, r, t] = opening.rect;
      frontOpenings.push({ rect: [mid + l, b, mid + r, t], kind: 'window' });
    }
  }
  for (let level = 1; level < storeys; level++) {
    frontOpenings.push(...row(width, windowBays, level, level === storeys - 1 && shop ? windowBays - 1 : -1));
  }
  if (gableRise) {
    const halfAttic = Math.min(width * 0.11, 0.045);
    frontOpenings.push({ rect: [-halfAttic, wallHeight + gableRise * 0.15,
      halfAttic, wallHeight + gableRise * 0.57], kind: 'warm-window' });
  }
  buildFacade(front, frontOpenings, Boolean(gableRise));
  for (const face of [left, right, back]) {
    const bays = face === back || style === 'building-cottage' ? 1 : 2;
    const openings = Array.from({ length: storeys }, (_, level) =>
      row(face.span, bays, level, face === right && style === 'building-corner-house' && level === 0 ? 0 : -1)).flat();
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

  const lantern = (doorRight + displayL) / 2;
  faceBox(frame, front, [lantern - 0.014, floor * 0.56, lantern + 0.014, floor * 0.69], -0.001, 0.016);
  faceBox(glow, front, [lantern - 0.010, floor * 0.575, lantern + 0.010, floor * 0.67], 0.016, 0.026);

  if (streetDetail === 'awning') {
    const stripes = windowBays >= 4 ? 7 : 5;
    const start = -width * 0.44;
    const stripe = -2 * start / stripes;
    const run = Math.min(0.105, width * 0.16);
    const y = floor * 0.89;
    const profile = (u: number): Ring => [front.at(u, y, -0.002), front.at(u, y + 0.013, -0.002),
      front.at(u, y - 0.024, run), front.at(u, y - 0.037, run)];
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
  } else if (shop) {
    faceBox(accent, front, [-width * 0.43, floor * 0.79, width * 0.43, floor * 0.92], -0.001, 0.014);
    faceBox(stone, front, [-width * 0.43, floor * 0.92, width * 0.43, floor * 0.94], -0.001, 0.018);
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
  if (storeys > 1) {
    const course = floor * (shop ? 1.02 : 0.96);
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
