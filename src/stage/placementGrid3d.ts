import * as THREE from 'three';
import {
  GRID_CELL_SIZE,
  gridCoordKey,
  type GridBounds,
  type GridCoord,
} from '../city/index.js';
import { PAVEMENT_HEIGHT, type HeightProfile } from '../city/profile.js';
import { disableObjectRaycasting } from '../render/autumnScenery.js';

export type PlacementReticleVariant = 'place' | 'erase' | 'invalid' | 'sculpt';

function terrainCellEdges(
  profile: HeightProfile,
  x: number,
  z: number,
  cellSize: number,
) {
  const west = (x - 0.5) * cellSize;
  const east = (x + 0.5) * cellSize;
  const north = (z - 0.5) * cellSize;
  const south = (z + 0.5) * cellSize;
  const triangles = profile.terrainTriangles(x, z);
  type Vertex = (typeof triangles)[number][number];
  const segments: [Vertex, Vertex][] = [];
  for (const [a, b, c] of triangles) {
    for (const [start, end] of [[a, b], [b, c], [c, a]] as const) {
      const onBorder = (start.x === end.x && (start.x === west || start.x === east)) ||
        (start.z === end.z && (start.z === north || start.z === south));
      if (onBorder) segments.push([start, end]);
    }
  }
  return segments;
}

function createGridLines(name: string, positions: number[]): THREE.LineSegments {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0x182b2b,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
  }));
  lines.name = name;
  disableObjectRaycasting(lines);
  return lines;
}

export function createTerrainGrid(
  bounds: GridBounds,
  profile: HeightProfile,
  cellSize: number,
  paved: ReadonlySet<string>,
): THREE.LineSegments {
  const positions: number[] = [];
  const drawn = new Set<string>();
  for (let z = bounds.minZ; z <= bounds.maxZ; z += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const lift = (paved.has(gridCoordKey({ x, z })) ? PAVEMENT_HEIGHT : 0) + 0.004 * cellSize;
      for (const [a, b] of terrainCellEdges(profile, x, z, cellSize)) {
        const [start, end] = a.x < b.x || a.z < b.z ? [a, b] : [b, a];
        const edge = `${start.x},${start.y + lift},${start.z}:${end.x},${end.y + lift},${end.z}`;
        // Blend a shared edge once. Separate edges at a cliff or curb remain visible.
        if (drawn.has(edge)) continue;
        drawn.add(edge);
        positions.push(start.x, start.y + lift, start.z, end.x, end.y + lift, end.z);
      }
    }
  }
  return createGridLines('terrain-grid-lines', positions);
}

export function createDeckGrid(bounds: GridBounds, cellSize: number): THREE.LineSegments {
  const positions: number[] = [];
  const y = 0.004 * cellSize;
  const minX = (bounds.minX - 0.5) * cellSize;
  const maxX = (bounds.maxX + 0.5) * cellSize;
  const minZ = (bounds.minZ - 0.5) * cellSize;
  const maxZ = (bounds.maxZ + 0.5) * cellSize;
  for (let column = bounds.minX; column <= bounds.maxX + 1; column += 1) {
    const x = (column - 0.5) * cellSize;
    positions.push(x, y, minZ, x, y, maxZ);
  }
  for (let row = bounds.minZ; row <= bounds.maxZ + 1; row += 1) {
    const z = (row - 0.5) * cellSize;
    positions.push(minX, y, z, maxX, y, z);
  }
  return createGridLines('deck-grid-lines', positions);
}

export function createSculptOutline(
  profile: HeightProfile,
  cells: readonly GridCoord[],
  cellSize: number,
  paved: ReadonlySet<string>,
  authored: ReadonlySet<string>,
  rejected: boolean,
  showThroughContents = false,
): THREE.LineSegments {
  const positions: number[] = [];
  const colors: number[] = [];
  const authoredColor = new THREE.Color(rejected ? 0xff917a : 0xffdc87);
  const neighbourColor = new THREE.Color(rejected ? 0xd27567 : 0x9bd6cc);
  for (const cell of cells) {
    const key = gridCoordKey(cell);
    const changed = authored.has(key);
    const color = changed ? authoredColor : neighbourColor;
    const lift = (paved.has(key) ? PAVEMENT_HEIGHT : 0) + (changed ? 0.014 : 0.012) * cellSize;
    for (const [a, b] of terrainCellEdges(profile, cell.x, cell.z, cellSize)) {
      positions.push(a.x, a.y + lift, a.z, b.x, b.y + lift, b.z);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthTest: !showThroughContents,
    depthWrite: false,
  }));
  outline.name = 'sculpt-affected-cells';
  outline.renderOrder = 2;
  disableObjectRaycasting(outline);
  return outline;
}

export function createSmoothEndpoint(
  profile: HeightProfile,
  cell: GridCoord,
  cellSize: number,
  paved: ReadonlySet<string>,
  endpoint: 'start' | 'end',
): THREE.Mesh {
  const lift = (paved.has(gridCoordKey(cell)) ? PAVEMENT_HEIGHT : 0) + 0.01 * cellSize;
  const positions: number[] = [];
  for (const triangle of profile.terrainTriangles(cell.x, cell.z)) {
    for (const { x, y, z } of triangle) positions.push(x, y + lift, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const marker = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: endpoint === 'start' ? 0x7ceadf : 0xffdc87,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  }));
  marker.name = `sculpt-smooth-${endpoint}`;
  marker.renderOrder = 1;
  disableObjectRaycasting(marker);
  return marker;
}

const HOVER_OUTLINE_NAME = 'placement-hover-reticle-outline';

export function createPlacementHoverReticle(
  cellSize: number = GRID_CELL_SIZE,
  variant: PlacementReticleVariant = 'place',
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'placement-hover-reticle';
  group.visible = false;
  if (variant === 'sculpt') return group;

  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    transparent: true,
    depthWrite: false,
  }));
  lines.name = HOVER_OUTLINE_NAME;
  lines.renderOrder = 5;
  group.add(lines);
  setPlacementHoverReticleSurface(group, cellSize);
  setPlacementHoverReticleVariant(group, variant);
  disableObjectRaycasting(group);
  return group;
}

function getHoverOutline(group: THREE.Group): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | undefined {
  return group.getObjectByName(HOVER_OUTLINE_NAME) as
    THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | undefined;
}

export function setPlacementHoverReticleSurface(
  group: THREE.Group,
  cellSize: number,
  terrain?: { profile: HeightProfile; coord: GridCoord; paved: ReadonlySet<string> },
): void {
  const outline = getHoverOutline(group);
  if (!outline) return;

  const positions: number[] = [];
  const y = 0.014 * cellSize;
  if (terrain) {
    const { profile, coord, paved } = terrain;
    const lift = y + (paved.has(gridCoordKey(coord)) ? PAVEMENT_HEIGHT : 0);
    for (const [a, b] of terrainCellEdges(profile, coord.x, coord.z, cellSize)) {
      positions.push(a.x, a.y + lift, a.z, b.x, b.y + lift, b.z);
    }
  } else {
    const half = cellSize / 2;
    positions.push(
      -half, y, -half, half, y, -half,
      half, y, -half, half, y, half,
      half, y, half, -half, y, half,
      -half, y, half, -half, y, -half,
    );
  }
  outline.geometry.dispose();
  outline.geometry = new THREE.BufferGeometry();
  outline.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
}

export function setPlacementHoverReticleVariant(group: THREE.Group, variant: PlacementReticleVariant): void {
  const outline = getHoverOutline(group);
  if (!outline) return;
  outline.visible = variant !== 'sculpt';
  outline.material.color.setHex(variant === 'erase' || variant === 'invalid' ? 0xff6857 : 0xffdc87);
}
