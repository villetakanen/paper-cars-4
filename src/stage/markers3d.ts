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
import { largeBendOrigin } from '../city/elevation.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, groundContainsPoint, groundPolygonsOverlap } from '../city/footprints.js';
import { createKenneyEdgeMaterial, NOOP_RAYCAST } from '../render/autumnScenery.js';
import { roadHeightOffset } from '../city/profile.js';
import { applyRoadGrade } from './pieceRendering.js';

export interface RaceMarker3DEntry {
  readonly marker: PlacedRaceMarker;
  readonly object: THREE.Group;
  readonly worldPosition: WorldPoint3D;
  readonly deckAnchor: WorldPoint3D;
  readonly labelAnchor: WorldPoint3D;
  /** Road paint accent kept per checkpoint so marker materials remain unshared. */
  readonly checkpointAccent: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
  /** Seat adaptive roadside props on the placed, rendered terrain. */
  seatStructures(terrain: THREE.Object3D[]): void;
}

const MARKER_WIDTH = 0.5; // Nominal paint width before fitting to the road.
const START_FINISH_COLS = 10;
const START_FINISH_ROWS = 2;
const START_FINISH_ASPECT = START_FINISH_ROWS / START_FINISH_COLS;
const CURB_Y = CURB_SURFACE_Y - ROAD_SURFACE_Y;
const PAINT_LIFT = 0.002;
const INK = 0x242631;
const IVORY = 0xfff0cc;
const CERAMIC_WHITE = 0xeff2f1;
const LIGHT_JADE = 0x00d69b;
const PETROL = 0x21615b;

function paint(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color });
}

function enamel(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
}

function defaultRoadFrame(block: PlacedRoadBlock | undefined) {
  const defaultLineWidth = MARKER_WIDTH * 0.91;
  return {
    yaw: rotationToYawRadians(block?.rotation ?? 0),
    postX: [-0.31, 0.31] as readonly [number, number],
    pitX: 0.124,
    pitPropX: -0.31,
    pitWidth: 0.202,
    pitDepth: 0.38,
    lineX: 0,
    lineWidth: defaultLineWidth,
    lineDepth: defaultLineWidth * START_FINISH_ASPECT,
    scale: 1,
    offsetX: 0,
    offsetZ: 0,
    roadsideY: CURB_Y,
  };
}

type RoadFrame = ReturnType<typeof defaultRoadFrame>;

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

function spanAtZ(
  polys: readonly GroundPolygon[],
  z: number,
  seamEps: number,
): [number, number] | null {
  const intervals: [number, number][] = [];
  for (const poly of polys) {
    let minX = Infinity;
    let maxX = -Infinity;
    let hit = false;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i]!;
      const [bx, bz] = poly[(i + 1) % poly.length]!;
      if ((az <= z && bz >= z) || (bz <= z && az >= z)) {
        const dz = bz - az;
        if (Math.abs(dz) <= 1e-12) {
          if (Math.abs(az - z) <= 1e-12) {
            minX = Math.min(minX, ax, bx);
            maxX = Math.max(maxX, ax, bx);
            hit = true;
          }
        } else {
          const t = (z - az) / dz;
          const x = ax + t * (bx - ax);
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          hit = true;
        }
      }
    }
    if (hit && maxX - minX > 1e-10) intervals.push([minX, maxX]);
  }
  if (!intervals.length) return null;
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [min, max] of intervals) {
    const last = merged.at(-1);
    if (last && min <= last[1] + seamEps) last[1] = Math.max(last[1], max);
    else merged.push([min, max]);
  }
  return merged.find(([min, max]) => min <= 1e-10 && max >= -1e-10) ?? null;
}

function contiguousSpanInBand(
  polys: readonly GroundPolygon[],
  halfDepth: number,
  seamEps: number,
): [number, number] | null {
  const zs = [-halfDepth, halfDepth];
  for (const poly of polys) {
    for (const [, vz] of poly) {
      if (vz > -halfDepth && vz < halfDepth) zs.push(vz);
    }
  }
  let left = -Infinity;
  let right = Infinity;
  for (const z of zs) {
    const span = spanAtZ(polys, z, seamEps);
    if (!span) return null;
    left = Math.max(left, span[0]);
    right = Math.min(right, span[1]);
    if (right <= left) return null;
  }
  return [left, right];
}

function measureStartFinishLine(
  localFrame: readonly GroundPolygon[],
  cellSize: number,
  fallbackPatch: number,
): { lineX: number; lineWidth: number; lineDepth: number } {
  const seamEps = 1e-4 * cellSize;
  const edgeInset = 5e-5 * cellSize;
  const insetSpan = (span: readonly [number, number] | null): [number, number] | null => {
    if (!span) return null;
    const left = span[0] + edgeInset;
    const right = span[1] - edgeInset;
    return right > left ? [left, right] : null;
  };
  const atZero = insetSpan(spanAtZ(localFrame, 0, seamEps));
  if (!atZero) {
    const width = Math.max(0.001 * cellSize, fallbackPatch * 2);
    return { lineX: 0, lineWidth: width, lineDepth: width * START_FINISH_ASPECT };
  }
  const maxDepth = Math.min(cellSize, (atZero[1] - atZero[0]) * START_FINISH_ASPECT);
  // Solve for the widest contiguous asphalt band with square checks; never bridge gaps.
  let lo = 0;
  let hi = maxDepth;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const span = insetSpan(contiguousSpanInBand(localFrame, mid / 2 + edgeInset, seamEps));
    if (span && (span[1] - span[0]) * START_FINISH_ASPECT >= mid) lo = mid;
    else hi = mid;
  }
  let lineDepth = lo;
  let span = lineDepth > 0
    ? insetSpan(contiguousSpanInBand(localFrame, lineDepth / 2 + edgeInset, seamEps))
    : null;
  if (!span) {
    // Depth-limited partial deck: keep the band inside asphalt while spanning its contiguous edges.
    let dLo = 0;
    let dHi = maxDepth;
    for (let i = 0; i < 24; i++) {
      const mid = (dLo + dHi) / 2;
      if (insetSpan(contiguousSpanInBand(localFrame, mid / 2 + edgeInset, seamEps))) dLo = mid;
      else dHi = mid;
    }
    lineDepth = dLo;
    span = lineDepth > 0
      ? insetSpan(contiguousSpanInBand(localFrame, lineDepth / 2 + edgeInset, seamEps))
      : atZero;
  }
  if (!span) {
    const width = Math.max(0.001 * cellSize, fallbackPatch * 2);
    return { lineX: 0, lineWidth: width, lineDepth: width * START_FINISH_ASPECT };
  }
  const lineWidth = span[1] - span[0];
  return {
    lineX: (span[0] + span[1]) / 2,
    lineWidth,
    lineDepth: Math.max(0.001 * cellSize, Math.min(lineDepth, lineWidth * START_FINISH_ASPECT)),
  };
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
  const startLine = marker.type === 'start-finish'
    ? measureStartFinishLine(localFrame, cellSize, patch)
    : { lineX: 0, lineWidth: 0, lineDepth: 0 };
  return {
    yaw, offsetX, offsetZ, scale, pitX, pitWidth: w, pitDepth: d, ...startLine,
    pitPropX: side * (edge + 0.06), postX: [-left - 0.045, right + 0.045], roadsideY: 0,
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
  const cols = START_FINISH_COLS;
  const rows = START_FINISH_ROWS;
  const w = width / cols;
  const d = depth / rows;
  const lightRects: PaintRect[] = [];
  const darkRects: PaintRect[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const rects = (row + col) % 2 === 0 ? lightRects : darkRects;
      rects.push([w, d, (col + 0.5) * w - width / 2, (row + 0.5) * d - depth / 2]);
    }
  }
  paintRects(group, lightRects, light);
  paintRects(group, darkRects, dark);
}

function conformStartFinishPaintToCurve(
  root: THREE.Group,
  block: PlacedRoadBlock,
  cellSize: number,
): void {
  const line = root.getObjectByName('start-finish-line');
  if (!line) return;
  root.updateMatrixWorld(true);
  const world = new THREE.Vector3();
  line.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      world.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld);
      const targetY = ROAD_SURFACE_Y + roadHeightOffset(block, cellSize, world.x, world.z) + PAINT_LIFT;
      // applyRoadGrade preserves world XZ and has a unit Y basis, so offsetting local Y hits targetY directly.
      positions.setY(i, positions.getY(i) + (targetY - world.y));
    }
    positions.needsUpdate = true;
    child.geometry.computeBoundingBox();
    child.geometry.computeBoundingSphere();
  });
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

// Semicircular arch proportions (7 alternating Ceramic White / Light Jade bands).
const ARCH_BAND_COUNT = 7; // Symmetric alternating Ceramic White / Light Jade bands with a Light Jade crown.
const ARCH_SEGMENTS_PER_BAND = 4; // 28 smooth facets across the 180-degree semicircle.
const ARCH_DEPTH_RATIO = (2 * 0.61875) / 2.76469;
const ARCH_THICKNESS_RATIO = 0.367;
const ARCH_BRIDGE_HEIGHT = 0.275; // Clears the minimum 4-step bridge soffit (0.300) by 0.025.
const ARCH_BRIDGE_INNER_HEIGHT = 0.201; // Clears the tallest vehicle (Truck, 0.145) at the crown.
const ARCH_FOOT_HEIGHT = 0.028;
const ARCH_BAND_EMISSIVE_INTENSITY = 0.6;

function createArchBandGeometry(
  centerX: number,
  innerX: number,
  outerX: number,
  innerY: number,
  outerY: number,
  halfDepth: number,
  startAngle: number,
  endAngle: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];

  const pushVertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
  };

  const pushQuad = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    n0: readonly [number, number, number],
    n1: readonly [number, number, number] = n0,
    n2: readonly [number, number, number] = n0,
    n3: readonly [number, number, number] = n0,
  ) => {
    pushVertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2]);
    pushVertex(p1[0], p1[1], p1[2], n1[0], n1[1], n1[2]);
    pushVertex(p2[0], p2[1], p2[2], n2[0], n2[1], n2[2]);
    pushVertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2]);
    pushVertex(p2[0], p2[1], p2[2], n2[0], n2[1], n2[2]);
    pushVertex(p3[0], p3[1], p3[2], n3[0], n3[1], n3[2]);
  };

  const ellipseNormal = (angle: number, rx: number, ry: number, sign: 1 | -1): readonly [number, number, number] => {
    const nx = sign * Math.cos(angle) / rx;
    const ny = sign * Math.sin(angle) / ry;
    const len = Math.hypot(nx, ny) || 1;
    return [nx / len, ny / len, 0];
  };

  const arcPoint = (angle: number, rx: number, ry: number, z: number): readonly [number, number, number] => [
    centerX + Math.cos(angle) * rx,
    Math.max(0, Math.sin(angle)) * ry,
    z,
  ];

  for (let i = 0; i < segments; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / segments;
    const b = startAngle + ((endAngle - startAngle) * (i + 1)) / segments;
    const i0f = arcPoint(a, innerX, innerY, halfDepth);
    const o0f = arcPoint(a, outerX, outerY, halfDepth);
    const i1f = arcPoint(b, innerX, innerY, halfDepth);
    const o1f = arcPoint(b, outerX, outerY, halfDepth);
    const i0k = arcPoint(a, innerX, innerY, -halfDepth);
    const o0k = arcPoint(a, outerX, outerY, -halfDepth);
    const i1k = arcPoint(b, innerX, innerY, -halfDepth);
    const o1k = arcPoint(b, outerX, outerY, -halfDepth);

    pushQuad(i0f, o0f, o1f, i1f, [0, 0, 1]);
    pushQuad(i0k, i1k, o1k, o0k, [0, 0, -1]);

    const on0 = ellipseNormal(a, outerX, outerY, 1);
    const on1 = ellipseNormal(b, outerX, outerY, 1);
    pushQuad(o0f, o0k, o1k, o1f, on0, on0, on1, on1);

    const in0 = ellipseNormal(a, innerX, innerY, -1);
    const in1 = ellipseNormal(b, innerX, innerY, -1);
    pushQuad(i0f, i1f, i1k, i0k, in0, in1, in1, in0);
  }

  const pushCap = (angle: number, sign: 1 | -1) => {
    const iF = arcPoint(angle, innerX, innerY, halfDepth);
    const oF = arcPoint(angle, outerX, outerY, halfDepth);
    const iK = arcPoint(angle, innerX, innerY, -halfDepth);
    const oK = arcPoint(angle, outerX, outerY, -halfDepth);
    const dx = Math.cos(angle) * (outerX - innerX);
    const dy = Math.sin(angle) * (outerY - innerY);
    const nx = -sign * dy;
    const ny = sign * dx;
    const len = Math.hypot(nx, ny) || 1;
    const normal: readonly [number, number, number] = [nx / len, ny / len, 0];
    if (sign === -1) pushQuad(iF, iK, oK, oF, normal);
    else pushQuad(iF, oF, oK, iK, normal);
  };
  pushCap(startAngle, -1);
  pushCap(endAngle, 1);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

function buildStartFinish(
  root: THREE.Group, frame: RoadFrame, seats: SeatStructure[], underBridge: boolean,
): number {
  const dark = paint(INK);
  const light = paint(CERAMIC_WHITE);
  const line = groupAt(root, 'start-finish-line', frame.lineX, PAINT_LIFT, 0);
  checkers(line, frame.lineWidth, frame.lineDepth, dark, light);

  const white = enamel(CERAMIC_WHITE);
  const bandWhite = new THREE.MeshStandardMaterial({
    color: CERAMIC_WHITE,
    emissive: CERAMIC_WHITE,
    emissiveIntensity: ARCH_BAND_EMISSIVE_INTENSITY,
    roughness: 0.85,
  });
  const bandJade = new THREE.MeshStandardMaterial({
    color: LIGHT_JADE,
    emissive: LIGHT_JADE,
    emissiveIntensity: ARCH_BAND_EMISSIVE_INTENSITY,
    roughness: 0.85,
  });
  const footing = enamel(INK);
  const edge = createKenneyEdgeMaterial('road');
  const gantry = groupAt(root, 'start-finish-gantry', 0, frame.roadsideY, 0);
  gantry.userData = { shape: 'semicircular-arch', bandCount: ARCH_BAND_COUNT, underBridge };

  const beamCenter = (frame.postX[0] + frame.postX[1]) / 2;
  const innerHalfSpan = (frame.postX[1] - frame.postX[0]) / 2;
  const thickness = Math.max(0.085, Math.min(0.165, innerHalfSpan * ARCH_THICKNESS_RATIO));
  const outerHalfSpan = innerHalfSpan + thickness;
  const outerHeight = underBridge ? ARCH_BRIDGE_HEIGHT : outerHalfSpan;
  const innerHeight = underBridge ? ARCH_BRIDGE_INNER_HEIGHT : innerHalfSpan;
  const depth = Math.min(0.28, outerHalfSpan * ARCH_DEPTH_RATIO);
  const halfDepth = depth / 2;

  for (let bandIndex = 0; bandIndex < ARCH_BAND_COUNT; bandIndex++) {
    const startAngle = (Math.PI * bandIndex) / ARCH_BAND_COUNT;
    const endAngle = (Math.PI * (bandIndex + 1)) / ARCH_BAND_COUNT;
    const isJade = bandIndex % 2 === 1;
    const bandGeometry = createArchBandGeometry(
      beamCenter, innerHalfSpan, outerHalfSpan, innerHeight, outerHeight,
      halfDepth, startAngle, endAngle, ARCH_SEGMENTS_PER_BAND,
    );
    const bandMesh = new THREE.Mesh(bandGeometry, isJade ? bandJade : bandWhite);
    bandMesh.name = `arch-band-${bandIndex}`;
    bandMesh.userData = { bandIndex, color: isJade ? 'jade' : 'white' };
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(bandGeometry, 32), edge);
    edges.raycast = NOOP_RAYCAST;
    bandMesh.add(edges);
    gantry.add(bandMesh);
  }

  const footWidth = thickness + 0.016;
  const footDepth = depth + 0.016;
  for (const side of [-1, 1] as const) {
    const footX = beamCenter + side * (innerHalfSpan + thickness / 2);
    const foot = outlinedBox(gantry, [footWidth, ARCH_FOOT_HEIGHT, footDepth], [footX, ARCH_FOOT_HEIGHT / 2, 0], footing, edge);
    foot.name = 'arch-foot';
    const riser = outlinedBox(gantry, [thickness, 1, depth], [footX, ARCH_FOOT_HEIGHT / 2, 0], white, edge);
    riser.name = 'arch-leg-riser';
    riser.scale.y = 0.001;
    riser.visible = false;
    seats.push((heightAt) => {
      const ground = Math.min(0.04, heightAt(footX, 0, footWidth / 2, footDepth / 2) - gantry.position.y);
      const footTop = ground + ARCH_FOOT_HEIGHT;
      foot.position.y = ground + ARCH_FOOT_HEIGHT / 2;
      if (footTop < 0) {
        const drop = -footTop;
        riser.visible = true;
        riser.position.y = footTop / 2;
        riser.scale.y = drop;
      } else {
        riser.visible = false;
        riser.position.y = ground + ARCH_FOOT_HEIGHT / 2;
        riser.scale.y = 0.001;
      }
    });
  }
  return gantry.position.y + outerHeight;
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

function createCheckpointNumberMaterial(order: number): THREE.MeshBasicMaterial | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'italic 900 96px Kanit, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eff2f1';
  ctx.fillText(String(order).padStart(2, '0'), canvas.width / 2, canvas.height / 2 + 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
}

function buildCheckpoint(root: THREE.Group, scale: number, order: number) {
  const outline = paint(INK);
  const accent = paint(LIGHT_JADE);
  const core = paint(INK);
  // Direction-neutral on purpose: this marks a cell, not a prescribed approach.
  const glyph = groupAt(root, 'checkpoint-road-glyph', 0, PAINT_LIFT, 0);
  paintedMesh(glyph, diamond(MARKER_WIDTH * 0.92 * scale, 0.37 * scale), outline);
  const surface = paintedMesh(glyph, diamond(MARKER_WIDTH * 0.80 * scale, 0.30 * scale), accent, 0.001);
  paintedMesh(glyph, diamond(MARKER_WIDTH * 0.62 * scale, 0.24 * scale), core, 0.002);
  const numberMaterial = createCheckpointNumberMaterial(order);
  if (numberMaterial) {
    const label = paintedMesh(
      glyph,
      new THREE.PlaneGeometry(0.18 * scale, 0.095 * scale).rotateX(-Math.PI / 2),
      numberMaterial,
      0.003,
    );
    label.name = 'checkpoint-number';
    label.userData = { order };
  }
  return surface;
}

function buildPit(root: THREE.Group, frame: RoadFrame, seats: SeatStructure[]): number {
  const bay = paint(PETROL);
  const stripe = paint(IVORY);
  const green = enamel(PETROL);
  const amber = enamel(0xe4a03e);
  const edge = createKenneyEdgeMaterial('road');
  const { pitWidth: w, pitDepth: d, pitPropX, roadsideY } = frame;
  const t = 0.015;
  const roadBox = groupAt(root, 'pit-road-box', frame.pitX, PAINT_LIFT, 0);
  paintRects(roadBox, [[w, d]], bay);
  const parts: PaintRect[] = [[w, t, 0, -d / 2 + t / 2], [w, t, 0, d / 2 - t / 2]];
  for (const side of [-1, 1]) {
    parts.push([t, d - 2 * t, side * (w - t) / 2]);
  }
  parts.push([0.096, 0.028], [0.028, 0.038, 0, -0.033], [0.028, 0.038, 0, 0.033]);
  paintRects(roadBox, parts, stripe, PAINT_LIFT);
  roadBox.scale.set(frame.scale, 1, frame.scale);

  const prop = groupAt(root, 'pit-service-prop', pitPropX, roadsideY, 0);
  outlinedBox(prop, [0.052, 0.077, 0.142], [0, 0.0385, 0], green, edge);
  outlinedBox(prop, [0.059, 0.023, 0.152], [0, 0.0885, 0], amber, edge);
  paintRects(prop, [-0.047, 0, 0.047].map((z) => [0.054, 0.018, 0, z]), stripe, 0.1 + PAINT_LIFT);
  seats.push((heightAt) => { prop.position.y = heightAt(pitPropX, 0, 0.026, 0.071); });
  return roadsideY + 0.102;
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
  const frame = underlyingBlock && piece?.roadSurface
    ? adaptiveRoadFrame(marker, underlyingBlock, cellSize) : defaultRoadFrame(underlyingBlock);
  const root = new THREE.Group();
  const rootX = worldPosition.x + frame.offsetX;
  const rootZ = worldPosition.z + frame.offsetZ;
  const deckAnchor: WorldPoint3D = { x: rootX, y: surfaceY + deckHeight(rootX, rootZ), z: rootZ };
  root.position.set(deckAnchor.x, deckAnchor.y, deckAnchor.z);
  root.rotation.y = frame.yaw;
  root.userData = { kind: 'race-marker', markerType: marker.type, x: marker.x, z: marker.z,
    elevation: underlyingBlock?.elevation ?? marker.elevation ?? 0,
    order: marker.type === 'route-checkpoint' ? marker.order : undefined };

  const seats: SeatStructure[] = [];
  let checkpointAccent: RaceMarker3DEntry['checkpointAccent'] = null;
  let visualTop: number;
  if (marker.type === 'route-checkpoint') {
    checkpointAccent = buildCheckpoint(root, frame.scale, marker.order);
    visualTop = 0.15;
  } else {
    visualTop = marker.type === 'start-finish'
      ? buildStartFinish(root, frame, seats, underBridge)
      : buildPit(root, frame, seats);
  }
  const labelAnchor = new THREE.Vector3(0, visualTop + 0.08, 0);
  applyRoadGrade(root, underlyingBlock, cellSize);
  root.localToWorld(labelAnchor);
  if (marker.type === 'start-finish' && underlyingBlock?.slope && largeBendOrigin(piece)) {
    conformStartFinishPaintToCurve(root, underlyingBlock, cellSize);
  }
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
  return { marker, object: root, worldPosition, deckAnchor, labelAnchor, checkpointAccent, seatStructures };
}
