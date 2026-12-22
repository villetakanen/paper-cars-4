import * as THREE from 'three';
import {
  CURB_SURFACE_Y,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  getRoadBlockPiece,
  gridCoordToWorldPosition,
  rotationToYawRadians,
  type MarkerCoord,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type WorldPoint3D,
} from '../city/index.js';
import type { GroundPoint, GroundPolygon } from '../city/catalog.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, groundContainsPoint, groundPolygonsOverlap } from '../city/footprints.js';
import { createKenneyEdgeMaterial, NOOP_RAYCAST } from '../render/autumnScenery.js';
import { roadHeightOffset } from '../city/profile.js';
import { applyRoadGrade, getPieceSeatedTopY } from './pieceRendering.js';

export interface RaceMarker3DEntry {
  readonly marker: PlacedRaceMarker;
  readonly object: THREE.Group;
  readonly worldPosition: WorldPoint3D;
  readonly labelAnchor: WorldPoint3D;
  /** Topmost checkpoint accent; its material is shared with the road paint when under cover. */
  readonly checkpointAccent: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
  /** Seat adaptive roadside props on the placed, rendered terrain. */
  seatStructures(terrain: THREE.Object3D[]): void;
}

const ROAD_WIDTH = 0.5; // Native Kenney road channel in the catalog; placed road models are unit scale.
const CURB_Y = CURB_SURFACE_Y - ROAD_SURFACE_Y;
const PAINT_LIFT = 0.002;
const INK = 0x242631;
const IVORY = 0xfff0cc;
const VERMILION = 0xbb4833;
const PETROL = 0x21615b;

function paint(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color });
}

function enamel(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
}

// Marker-local +Z runs down one road arm. Corners and intersections use a real
// approach arm so the structure lands on curbs, not in another branch of the road.
function legacyRoadFrame(block: PlacedRoadBlock | undefined) {
  const id = block?.pieceId;
  const corner = id === 'grass-road-corner' || id === 'pavement-road-corner';
  const junction = id === 'grass-road-junction' || id === 'pavement-road-junction';
  const crossing = id === 'pavement-road-crossing';
  const crosswalk = id === 'pavement-road-pedestrian';
  const covered = id === 'tunnel-open';
  const parking = id === 'pavement-road-parking' || id === 'pavement-road-parkings';
  return {
    yaw: rotationToYawRadians(block?.rotation ?? 0) + (covered ? Math.PI / 2 : junction ? Math.PI : 0),
    z: corner || junction || crossing ? 0.38 : crosswalk ? 0.315 : 0,
    checkpointX: corner ? 0.045 : 0,
    checkpointZ: corner ? 0.29 : crosswalk ? 0.31 : 0,
    postX: [id === 'pavement-road-parkings' ? -0.467 : -0.31, parking ? 0.467 : corner ? 0.355 : 0.31] as readonly [number, number],
    pitX: parking ? 0.338 : 0.124,
    pitPropX: parking ? 0.47 : -0.31,
    pitWidth: parking ? 0.151 : 0.202,
    pitDepth: corner || junction || crossing || crosswalk ? 0.186 : 0.38,
    covered,
    scale: 1,
    offsetX: 0,
    offsetZ: 0,
    adaptive: false,
  };
}

type RoadFrame = ReturnType<typeof legacyRoadFrame>;

// Keep the authored composition for the original tiles, including the covered
// underpass and starter-city parking bays. New shapes are fitted to their mesh data.
const AUTHORED_FRAMES = new Set([
  'grass-road', 'pavement-road', 'grass-road-corner', 'pavement-road-corner',
  'grass-road-junction', 'pavement-road-junction', 'pavement-road-crossing',
  'pavement-road-pedestrian', 'grass-road-pedestrian', 'grass-road-transition',
  'pavement-road-parking', 'pavement-road-parkings',
  'pavement-road-parking-smooth', 'pavement-road-parkings-smooth', 'tunnel-open',
]);

function clip(poly: GroundPolygon, distance: ([x, z]: GroundPoint) => number): GroundPolygon {
  const result: GroundPoint[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const da = distance(a);
    const db = distance(b);
    if (da >= 0) result.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return result;
}

function area(poly: GroundPolygon): number {
  return Math.abs(poly.reduce((sum, [x, z], i) => {
    const [nx, nz] = poly[(i + 1) % poly.length]!;
    return sum + x * nz - z * nx;
  }, 0)) / 2;
}

function clipRect(poly: GroundPolygon, minX: number, maxX: number, minZ: number, maxZ: number): GroundPolygon {
  return clip(clip(clip(clip(poly, ([x]) => x - minX), ([x]) => maxX - x),
    ([, z]) => z - minZ), ([, z]) => maxZ - z);
}

/** Resolve the block supplying the most usable road in the marked cell, not its anchor owner. */
export function createMarkerRoadQuery(blocks: readonly PlacedRoadBlock[]) {
  const surfaces = blocks.flatMap((block) => {
    const surface = getPlacedRoadSurface(block);
    return surface ? [{ block, polygons: surface.polygons }] : [];
  });
  return ({ x, z, elevation }: MarkerCoord): PlacedRoadBlock | undefined => {
    const cell: GroundPolygon = [[x - 0.5, z - 0.5], [x + 0.5, z - 0.5], [x + 0.5, z + 0.5], [x - 0.5, z + 0.5]];
    let bestArea = 0;
    let support: PlacedRoadBlock | undefined;
    let deck: number | undefined;
    for (const { block, polygons } of surfaces) {
      const step = block.elevation ?? 0;
      if (elevation !== undefined && step !== elevation) continue;
      if (!groundPolygonsOverlap([cell], polygons)) continue;
      if (deck !== undefined && deck !== step) return undefined;
      deck = step;
      const overlap = polygons.reduce((sum, poly) => sum + area(clipRect(poly, x - 0.5, x + 0.5, z - 0.5, z + 0.5)), 0);
      if (overlap > bestArea + 1e-10 || (Math.abs(overlap - bestArea) <= 1e-10 && block.x === x && block.z === z)) {
        bestArea = overlap;
        support = block;
      }
    }
    return support;
  };
}

export function isStartUnderBridge(
  marker: PlacedRaceMarker,
  road: PlacedRoadBlock | undefined,
  cellSize: number,
  blocks: readonly PlacedRoadBlock[],
): boolean {
  if (marker.type !== 'start-finish' || !road) return false;
  const { x, z } = marker;
  const cell: GroundPolygon = [[x - 0.5, z - 0.5], [x + 0.5, z - 0.5], [x + 0.5, z + 0.5], [x - 0.5, z + 0.5]];
  const height = (block: PlacedRoadBlock) => roadHeightOffset(block, cellSize, x * cellSize, z * cellSize);
  const lowerHeight = height(road);
  return blocks.some(block => block !== road && height(block) > lowerHeight &&
    groundPolygonsOverlap([cell], getPlacedRoadSurface(block)?.polygons ?? []));
}

function adaptiveRoadFrame(marker: PlacedRaceMarker, block: PlacedRoadBlock, cellSize: number): RoadFrame {
  const road = getPlacedRoadSurface(block)!.polygons.map((poly) => poly.map(([x, z]): GroundPoint =>
    [(x - marker.x) * cellSize, (z - marker.z) * cellSize]));
  const half = cellSize / 2;
  const local = road.map((poly) => clipRect(poly, -half, half, -half, half)).filter((poly) => area(poly) > 1e-10);
  // Fit to the union of measured, non-overlapping top faces, not a model AABB.
  const fits = (faces: readonly GroundPolygon[], x: number, z: number, w: number, d: number) => {
    const covered = faces.reduce((sum, poly) => sum + area(clipRect(poly, x - w / 2, x + w / 2, z - d / 2, z + d / 2)), 0);
    return covered >= w * d * (1 - 1e-7);
  };
  const centroids = local.map((poly) => poly.reduce<GroundPoint>(([x, z], [a, b]) =>
    [x + a / poly.length, z + b / poly.length], [0, 0]));
  const samples = [...centroids];
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) samples.push([x * cellSize / 14, z * cellSize / 14]);
  samples.sort(([x, z], [a, b]) => x * x + z * z - a * a - b * b);
  const onRoad = (x: number, z: number) => groundContainsPoint(road, { x, z });
  // Find a substantial interior patch, favouring the cell centre on ties. Face
  // centroids also cover repair slots eligible on very small partial cells.
  let center: GroundPoint = centroids[0] ?? [0, 0];
  let patch = 0;
  for (const [x, z] of samples) {
    if (!onRoad(x, z)) continue;
    const max = Math.min(0.23, half - Math.max(Math.abs(x), Math.abs(z)));
    if (max <= patch || !fits(local, x, z, 2 * (patch + 0.0001), 2 * (patch + 0.0001))) continue;
    let lo = patch;
    let hi = max;
    for (let i = 0; i < 10; i++) {
      const mid = (hi + lo) / 2;
      if (fits(local, x, z, mid * 2, mid * 2)) lo = mid;
      else hi = mid;
    }
    if (lo > patch + 0.002 || patch === 0) { patch = lo; center = [x, z]; }
    if (patch > 0.227) break;
  }
  const [offsetX, offsetZ] = center;
  const baseYaw = rotationToYawRadians(block.rotation);
  // Prefer openings, then try local tangents. Curves and off-anchor cells may
  // follow a different axis from the nearest opening.
  const openings = getPlacedRoadOpenings(block).map(({ from, to }) => Math.atan2(from[1] - to[1], to[0] - from[0]));
  // The longest chord of a wide straight is diagonal. Its mouths define the lane axis.
  const shape = getRoadBlockPiece(block.pieceId)?.roadShape;
  const headings = shape === 'straight' || shape === 'pedestrian' ? openings : [...openings, ...Array.from({ length: 12 }, (_, i) => baseYaw + i * Math.PI / 12)];
  const reach = (dx: number, dz: number) => {
    for (let d = 0.01; d < 0.9; d += 0.01) if (!onRoad(offsetX + dx * d, offsetZ + dz * d)) return d;
    return 0.9;
  };
  let yaw = baseYaw;
  let score = -Infinity;
  for (const angle of headings) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const l = reach(-c, s);
    const r = reach(c, -s);
    const along = reach(s, c) + reach(-s, -c);
    const alongScore = along - (l + r) - 0.4 * Math.abs(l - r);
    if (alongScore > score + 0.015) { score = alongScore; yaw = angle; }
  }
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const align = (poly: GroundPolygon) => poly.map(([x, z]): GroundPoint => [c * (x - offsetX) - s * (z - offsetZ),
    s * (x - offsetX) + c * (z - offsetZ)]);
  const localFrame = local.map(align);
  // Project the whole support footprint's depth, not just its centre line.
  // On a bend, riding the centre-line edge could put a footing in the lane.
  const depth = marker.type === 'repair-slot' ? 0.076 : 0.036;
  const strips = road.map((poly) => clip(clip(align(poly), ([, z]) => depth + z), ([, z]) => depth - z))
    .filter((poly) => area(poly) > 1e-10)
    .map((poly) => [Math.min(...poly.map(([x]) => x)), Math.max(...poly.map(([x]) => x))] as const)
    .sort(([x], [a]) => x - a);
  const spans: [number, number][] = [];
  for (const [min, max] of strips) {
    const last = spans.at(-1);
    if (last && min - last[1] < 0.1) last[1] = Math.max(last[1], max);
    else spans.push([min, max]);
  }
  const [min, max] = spans.find(([a, b]) => a <= 0 && b >= 0) ?? [-patch, patch];
  const left = -min;
  const right = max;
  const [w, d] = marker.type === 'start-finish' ? [0.455, 0.112] : marker.type === 'repair-slot' ? [0.202, 0.38] : [0.46, 0.37];
  // Put the bay by the side whose prop stays closest to this cell. Use the
  // cross-section through the paint for its offset, not the prop's deeper band.
  const inside = (x: number) => Math.max(Math.abs(offsetX + c * x), Math.abs(offsetZ - s * x));
  const side = inside(right + 0.05) <= inside(-left - 0.05) ? 1 : -1;
  const edge = reach(c * side, -s * side);
  let scale = 1;
  let pitX = 0;
  while (scale > 0.0001) {
    pitX = marker.type === 'repair-slot' ? side * Math.max(0, edge - w * scale / 2 - 0.025) : 0;
    if (fits(localFrame, pitX, 0, (w + 0.004) * scale, (d + 0.004) * scale)) break;
    pitX = 0;
    if (fits(localFrame, 0, 0, (w + 0.004) * scale, (d + 0.004) * scale)) break;
    scale *= 0.85;
  }
  return {
    yaw, offsetX, offsetZ, scale, z: 0, checkpointX: 0, checkpointZ: 0, pitX, pitWidth: w, pitDepth: d,
    pitPropX: side * (edge + 0.06), postX: [-left - 0.045, right + 0.045], covered: false, adaptive: true,
  };
}

function groupAt(root: THREE.Group, name: string, x: number, y: number, z: number): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(x, y, z);
  root.add(group);
  return group;
}

type PaintRect = readonly [width: number, depth: number, x?: number, z?: number];

function paintedMesh(
  group: THREE.Group,
  geometry: THREE.BufferGeometry,
  material: THREE.MeshBasicMaterial,
  y = 0,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = y;
  mesh.raycast = NOOP_RAYCAST;
  group.add(mesh);
  return mesh;
}

function paintRects(group: THREE.Group, rects: readonly PaintRect[], material: THREE.MeshBasicMaterial, y = 0): void {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [w, d, x = 0, z = 0] of rects) {
    const i = positions.length / 3;
    positions.push(
      x - w / 2, 0, z + d / 2, x + w / 2, 0, z + d / 2,
      x - w / 2, 0, z - d / 2, x + w / 2, 0, z - d / 2,
    );
    indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  paintedMesh(group, geometry, material, y);
}

function checkers(group: THREE.Group, width: number, depth: number, dark: THREE.MeshBasicMaterial, light: THREE.MeshBasicMaterial): void {
  const cols = 8;
  const w = width / cols;
  const d = depth / 2;
  const lightRects: PaintRect[] = [];
  const darkRects: PaintRect[] = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < cols; col++) {
      const rects = (row + col) % 2 === 0 ? lightRects : darkRects;
      rects.push([w, d, (col + 0.5) * w - width / 2, (row - 0.5) * d]);
    }
  }
  paintRects(group, lightRects, light);
  paintRects(group, darkRects, dark);
}

function outlinedBox(
  group: THREE.Group,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  material: THREE.MeshStandardMaterial,
  edgeMaterial: THREE.LineBasicMaterial,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), edgeMaterial);
  edges.raycast = NOOP_RAYCAST;
  mesh.add(edges);
  group.add(mesh);
  return mesh;
}

type GroundHeight = (x: number, z: number, halfWidth: number, halfDepth: number) => number;
type SeatStructure = (heightAt: GroundHeight) => void;

function buildStartFinish(
  root: THREE.Group, frame: RoadFrame, roofY: number | null, seats: SeatStructure[], underBridge: boolean,
): number {
  const dark = paint(INK);
  const light = paint(IVORY);
  const line = groupAt(root, 'start-finish-line', 0, PAINT_LIFT, frame.z);
  checkers(line, ROAD_WIDTH * 0.91 * frame.scale, 0.112 * frame.scale, dark, light);

  const red = enamel(VERMILION);
  const edge = createKenneyEdgeMaterial('road');
  // The actual underpass roof covers the entire tile, flush with both portals.
  // A low checkered header mounted on the roof stays visible from either approach
  // without lowering clearance or moving the asphalt line to a different cell.
  const gantry = groupAt(root, roofY === null ? 'start-finish-gantry' : 'start-finish-roof-header', 0,
    roofY ?? (frame.adaptive ? 0 : CURB_Y), frame.z);
  const base = roofY === null ? (underBridge ? 0.17 : 0.34) : 0;
  const beamCenter = frame.adaptive ? (frame.postX[0] + frame.postX[1]) / 2 : 0;
  const beamWidth = roofY !== null ? 0.65 : frame.adaptive ? frame.postX[1] - frame.postX[0] + 0.064
    : Math.max(...frame.postX.map(Math.abs)) * 2 + 0.064;
  const checksWidth = Math.min(0.57, beamWidth - 0.05);
  const height = 0.105;
  const depth = 0.126;
  if (roofY === null) {
    const footing = enamel(INK);
    for (const x of frame.postX) {
      const post = outlinedBox(gantry, [0.038, base, 0.048], [x, base / 2, 0], red, edge);
      const foot = outlinedBox(gantry, [0.058, 0.04, 0.072], [x, 0.02, 0], footing, edge);
      seats.push((heightAt) => {
        const ground = Math.min(base, heightAt(x, frame.z, 0.029, 0.036) - gantry.position.y);
        post.position.y = (ground + base) / 2;
        post.scale.y = (base - ground) / base;
        foot.position.y = ground + 0.02;
      });
    }
  }
  outlinedBox(gantry, [beamWidth, height, depth], [beamCenter, base + height / 2, 0], red, edge);
  checkers(groupAt(gantry, 'header-top', beamCenter, base + height + PAINT_LIFT, 0), checksWidth, 0.092, dark, light);
  for (const side of [-1, 1]) {
    const face = groupAt(gantry, 'header-face', beamCenter, base + height / 2, side * (depth / 2 + PAINT_LIFT));
    face.rotation.x = side * Math.PI / 2;
    checkers(face, checksWidth, 0.077, dark, light);
  }
  return gantry.position.y + base + height;
}

function diamond(width: number, depth: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -depth / 2);
  shape.lineTo(width / 2, 0);
  shape.lineTo(0, depth / 2);
  shape.lineTo(-width / 2, 0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}

function buildCheckpoint(root: THREE.Group, frame: RoadFrame, roofY: number | null) {
  const outline = paint(INK);
  const accent = paint(0x64bed0);
  const core = paint(IVORY);
  const addGlyph = (glyph: THREE.Group, scale: number) => {
    paintedMesh(glyph, diamond(ROAD_WIDTH * 0.92 * scale, 0.37 * scale), outline);
    const surface = paintedMesh(glyph, diamond(ROAD_WIDTH * 0.80 * scale, 0.30 * scale), accent, PAINT_LIFT);
    paintedMesh(glyph, diamond(ROAD_WIDTH * 0.28 * scale, 0.118 * scale), core, PAINT_LIFT * 2);
    return surface;
  };
  // Direction-neutral on purpose: this marks a cell, not a prescribed approach.
  const road = addGlyph(groupAt(root, 'checkpoint-road-glyph', frame.checkpointX, PAINT_LIFT, frame.checkpointZ), frame.scale);
  return roofY === null ? road : addGlyph(groupAt(root, 'checkpoint-roof-glyph', 0, roofY + PAINT_LIFT, 0), 1.25);
}

function buildPit(root: THREE.Group, frame: RoadFrame, roofY: number | null, seats: SeatStructure[]): number {
  const bay = paint(PETROL);
  const stripe = paint(IVORY);
  const green = enamel(PETROL);
  const amber = enamel(0xe4a03e);
  const edge = createKenneyEdgeMaterial('road');
  const addBox = (box: THREE.Group, w: number, d: number) => {
    const t = 0.015;
    paintRects(box, [[w, d]], bay);
    const parts: PaintRect[] = [[w, t, 0, -d / 2 + t / 2], [w, t, 0, d / 2 - t / 2]];
    for (const side of [-1, 1]) {
      parts.push([t, d - 2 * t, side * (w - t) / 2]);
    }
    parts.push([0.096, 0.028], [0.028, 0.038, 0, -0.033], [0.028, 0.038, 0, 0.033]);
    paintRects(box, parts, stripe, PAINT_LIFT);
  };
  const roadBox = groupAt(root, 'pit-road-box', frame.pitX, PAINT_LIFT, frame.z);
  addBox(roadBox, frame.pitWidth, frame.pitDepth);
  roadBox.scale.set(frame.scale, 1, frame.scale);
  if (roofY !== null) {
    addBox(groupAt(root, 'pit-roof-box', 0, roofY + PAINT_LIFT, 0), 0.37, 0.45);
  }

  // Toolbox with striped lid, on the service side (or roof of the covered tile).
  const propY = roofY ?? (frame.adaptive ? 0 : CURB_Y);
  const propX = roofY !== null ? 0.31 : frame.pitPropX;
  const prop = groupAt(root, 'pit-service-prop', propX, propY, frame.z);
  outlinedBox(prop, [0.052, 0.077, 0.142], [0, 0.0385, 0], green, edge);
  outlinedBox(prop, [0.059, 0.023, 0.152], [0, 0.0885, 0], amber, edge);
  paintRects(prop, [-0.047, 0, 0.047].map((z) => [0.054, 0.018, 0, z]), stripe, 0.1 + PAINT_LIFT);
  if (roofY === null) seats.push((heightAt) => { prop.position.y = heightAt(propX, frame.z, 0.026, 0.071); });
  return propY + 0.102;
}

export function createRaceMarker3D(
  marker: PlacedRaceMarker,
  underlyingBlock: PlacedRoadBlock | undefined,
  cellSize: number = GRID_CELL_SIZE,
  underBridge = false,
): RaceMarker3DEntry {
  const piece = underlyingBlock && getRoadBlockPiece(underlyingBlock.pieceId);
  const surfaceY = ROAD_SURFACE_Y;
  const markerX = marker.x * cellSize;
  const markerZ = marker.z * cellSize;
  const deckHeight = (x: number, z: number) => underlyingBlock
    ? roadHeightOffset(underlyingBlock, cellSize, x, z) : 0;
  const worldPosition = gridCoordToWorldPosition(marker, cellSize, surfaceY + deckHeight(markerX, markerZ));
  const frame = underlyingBlock && piece?.roadSurface && (!AUTHORED_FRAMES.has(piece.id) ||
    marker.x !== underlyingBlock.x || marker.z !== underlyingBlock.z)
    ? adaptiveRoadFrame(marker, underlyingBlock, cellSize) : legacyRoadFrame(underlyingBlock);
  const roofY = frame.covered && piece ? getPieceSeatedTopY(piece) - surfaceY : null;
  const root = new THREE.Group();
  const rootX = worldPosition.x + frame.offsetX;
  const rootZ = worldPosition.z + frame.offsetZ;
  root.position.set(rootX, surfaceY + deckHeight(rootX, rootZ), rootZ);
  root.rotation.y = frame.yaw;
  root.userData = { kind: 'race-marker', markerType: marker.type, x: marker.x, z: marker.z,
    elevation: underlyingBlock?.elevation ?? marker.elevation ?? 0,
    order: marker.type === 'route-checkpoint' ? marker.order : undefined };

  const seats: SeatStructure[] = [];
  let checkpointAccent: RaceMarker3DEntry['checkpointAccent'] = null;
  let visualTop: number;
  if (marker.type === 'route-checkpoint') {
    checkpointAccent = buildCheckpoint(root, frame, roofY);
    visualTop = (roofY ?? 0) + 0.15;
  } else {
    visualTop = marker.type === 'start-finish'
      ? buildStartFinish(root, frame, roofY, seats, underBridge)
      : buildPit(root, frame, roofY, seats);
  }
  const roadCheckpoint = marker.type === 'route-checkpoint' && roofY === null;
  const labelAnchor = new THREE.Vector3(
    roadCheckpoint ? frame.checkpointX : 0,
    visualTop + 0.08,
    roadCheckpoint ? frame.checkpointZ : frame.z,
  );
  applyRoadGrade(root, underlyingBlock, cellSize);
  root.localToWorld(labelAnchor);
  function seatStructures(terrain: THREE.Object3D[]) {
    if (!seats.length) return;
    // Keep a footing on its deck if a verge sample extends past the bridge edge.
    const ray = new THREE.Raycaster(undefined, undefined, 0, 0.18);
    const down = new THREE.Vector3(0, -1, 0);
    // Limit this to terrain (not marker meshes or overhead scenery). The lowest
    // footprint sample keeps the footing seated even on a bevel or a lawn edge.
    for (const seat of seats) seat((x, z, hw, hd) => {
      let ground = Infinity;
      for (const [dx, dz] of [[0, 0], [-hw, -hd], [-hw, hd], [hw, -hd], [hw, hd]] as const) {
        const point = root.localToWorld(new THREE.Vector3(x + dx, 0, z + dz));
        const deckY = point.y;
        ray.set(point.setY(deckY + 0.09), down);
        const hits = ray.intersectObjects(terrain, true);
        const hit = hits.find(({ object }) => object instanceof THREE.Mesh);
        ground = Math.min(ground, hit ? hit.point.y - deckY : -0.004);
      }
      return ground;
    });
  }
  return { marker, object: root, worldPosition, labelAnchor, checkpointAccent, seatStructures };
}
