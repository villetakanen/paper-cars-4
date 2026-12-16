import * as THREE from 'three';
import {
  CURB_SURFACE_Y,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  getRoadBlockPiece,
  gridCoordToWorldPosition,
  rotationToYawRadians,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type WorldPoint3D,
} from '../city/index.js';
import { createKenneyEdgeMaterial, NOOP_RAYCAST } from '../render/autumnScenery.js';
import { getPieceSeatedTopY } from './pieceRendering.js';

export interface RaceMarker3DEntry {
  readonly marker: PlacedRaceMarker;
  readonly object: THREE.Group;
  readonly worldPosition: WorldPoint3D;
  readonly labelAnchor: WorldPoint3D;
  /** Topmost checkpoint accent; its material is shared with the road paint when under cover. */
  readonly checkpointAccent: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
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
function roadFrame(block: PlacedRoadBlock | undefined) {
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
    postX: [id === 'pavement-road-parkings' ? -0.467 : -0.31, parking ? 0.467 : corner ? 0.355 : 0.31] as const,
    pitX: parking ? 0.338 : 0.124,
    parking,
    covered,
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
): void {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), edgeMaterial);
  edges.raycast = NOOP_RAYCAST;
  mesh.add(edges);
  group.add(mesh);
}

function buildStartFinish(root: THREE.Group, frame: ReturnType<typeof roadFrame>, roofY: number | null): number {
  const dark = paint(INK);
  const light = paint(IVORY);
  const line = groupAt(root, 'start-finish-line', 0, PAINT_LIFT, frame.z);
  checkers(line, ROAD_WIDTH * 0.91, 0.112, dark, light);

  const red = enamel(VERMILION);
  const edge = createKenneyEdgeMaterial('road');
  // The actual underpass roof covers the entire tile, flush with both portals.
  // A low checkered header mounted on the roof stays visible from either approach
  // without lowering clearance or moving the asphalt line to a different cell.
  const gantry = groupAt(root, roofY === null ? 'start-finish-gantry' : 'start-finish-roof-header', 0, roofY ?? CURB_Y, frame.z);
  const base = roofY === null ? 0.34 : 0;
  const beamWidth = roofY === null ? Math.max(...frame.postX.map(Math.abs)) * 2 + 0.064 : 0.65;
  const height = 0.105;
  const depth = 0.126;
  if (roofY === null) {
    const footing = enamel(INK);
    for (const x of frame.postX) {
      outlinedBox(gantry, [0.038, base, 0.048], [x, base / 2, 0], red, edge);
      outlinedBox(gantry, [0.058, 0.04, 0.072], [x, 0.02, 0], footing, edge);
    }
  }
  outlinedBox(gantry, [beamWidth, height, depth], [0, base + height / 2, 0], red, edge);
  checkers(groupAt(gantry, 'header-top', 0, base + height + PAINT_LIFT, 0), 0.57, 0.092, dark, light);
  for (const side of [-1, 1]) {
    const face = groupAt(gantry, 'header-face', 0, base + height / 2, side * (depth / 2 + PAINT_LIFT));
    face.rotation.x = side * Math.PI / 2;
    checkers(face, 0.57, 0.077, dark, light);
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

function buildCheckpoint(root: THREE.Group, frame: ReturnType<typeof roadFrame>, roofY: number | null) {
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
  const road = addGlyph(groupAt(root, 'checkpoint-road-glyph', frame.checkpointX, PAINT_LIFT, frame.checkpointZ), 1);
  return roofY === null ? road : addGlyph(groupAt(root, 'checkpoint-roof-glyph', 0, roofY + PAINT_LIFT, 0), 1.25);
}

function buildPit(root: THREE.Group, frame: ReturnType<typeof roadFrame>, roofY: number | null): number {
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
  addBox(groupAt(root, 'pit-road-box', frame.pitX, PAINT_LIFT, frame.z), frame.parking ? 0.151 : 0.202, frame.z ? 0.186 : 0.38);
  if (roofY !== null) {
    addBox(groupAt(root, 'pit-roof-box', 0, roofY + PAINT_LIFT, 0), 0.37, 0.45);
  }

  // Toolbox with striped lid, on the service side (or roof of the covered tile).
  const propY = roofY ?? CURB_Y;
  const propX = roofY !== null ? 0.31 : frame.parking ? 0.47 : frame.postX[0];
  const prop = groupAt(root, 'pit-service-prop', propX, propY, frame.z);
  outlinedBox(prop, [0.052, 0.077, 0.142], [0, 0.0385, 0], green, edge);
  outlinedBox(prop, [0.059, 0.023, 0.152], [0, 0.0885, 0], amber, edge);
  paintRects(prop, [-0.047, 0, 0.047].map((z) => [0.054, 0.018, 0, z]), stripe, 0.1 + PAINT_LIFT);
  return propY + 0.102;
}

export function createRaceMarker3D(
  marker: PlacedRaceMarker,
  underlyingBlock: PlacedRoadBlock | undefined,
  cellSize: number = GRID_CELL_SIZE,
): RaceMarker3DEntry {
  const worldPosition = gridCoordToWorldPosition(marker, cellSize, ROAD_SURFACE_Y);
  const frame = roadFrame(underlyingBlock);
  const piece = underlyingBlock && getRoadBlockPiece(underlyingBlock.pieceId);
  const roofY = frame.covered && piece ? getPieceSeatedTopY(piece) - ROAD_SURFACE_Y : null;
  const root = new THREE.Group();
  root.position.set(worldPosition.x, worldPosition.y, worldPosition.z);
  root.rotation.y = frame.yaw;
  root.userData = { kind: 'race-marker', markerType: marker.type, x: marker.x, z: marker.z,
    order: marker.type === 'route-checkpoint' ? marker.order : undefined };

  let checkpointAccent: RaceMarker3DEntry['checkpointAccent'] = null;
  let visualTop: number;
  if (marker.type === 'route-checkpoint') {
    checkpointAccent = buildCheckpoint(root, frame, roofY);
    visualTop = (roofY ?? 0) + 0.15;
  } else {
    visualTop = marker.type === 'start-finish' ? buildStartFinish(root, frame, roofY) : buildPit(root, frame, roofY);
  }
  const roadCheckpoint = marker.type === 'route-checkpoint' && roofY === null;
  const labelAnchor = new THREE.Vector3(
    roadCheckpoint ? frame.checkpointX : 0,
    visualTop + 0.08,
    roadCheckpoint ? frame.checkpointZ : frame.z,
  );
  root.localToWorld(labelAnchor);
  return { marker, object: root, worldPosition, labelAnchor, checkpointAccent };
}
