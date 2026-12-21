import * as THREE from 'three';
import {
  GRID_CELL_SIZE,
  gridCoordKey,
  type GridBounds,
  type GridCoord,
  type PlacedRoadBlock,
  type WorldPoint3D,
} from '../city/index.js';
import { PAVEMENT_HEIGHT, type HeightProfile } from '../city/profile.js';
import { disableObjectRaycasting } from '../render/autumnScenery.js';

export type PlacementReticleVariant = 'place' | 'erase' | 'sculpt';

function pushHorizontalQuad(
  positions: number[],
  normals: number[],
  cx: number,
  y: number,
  cz: number,
  halfExtent: number,
): void {
  const minX = cx - halfExtent;
  const maxX = cx + halfExtent;
  const minZ = cz - halfExtent;
  const maxZ = cz + halfExtent;

  // Split along the same NE–SW diagonal as the terrain surface.
  positions.push(minX, y, minZ, minX, y, maxZ, maxX, y, minZ);
  positions.push(maxX, y, maxZ, maxX, y, minZ, minX, y, maxZ);

  for (let i = 0; i < 6; i += 1) {
    normals.push(0, 1, 0);
  }
}

function pushHorizontalRectOutline(
  linePositions: number[],
  cx: number,
  y: number,
  cz: number,
  halfExtent: number,
): void {
  const minX = cx - halfExtent;
  const maxX = cx + halfExtent;
  const minZ = cz - halfExtent;
  const maxZ = cz + halfExtent;

  linePositions.push(
    minX,
    y,
    minZ,
    maxX,
    y,
    minZ,
    maxX,
    y,
    minZ,
    maxX,
    y,
    maxZ,
    maxX,
    y,
    maxZ,
    minX,
    y,
    maxZ,
    minX,
    y,
    maxZ,
    minX,
    y,
    minZ,
  );
}

function terrainCellFacets(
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
  return { triangles, segments };
}

function clipFacet(
  polygon: readonly WorldPoint3D[],
  axis: 'x' | 'z',
  boundary: number,
  direction: 1 | -1,
): WorldPoint3D[] {
  const clipped: WorldPoint3D[] = [];
  for (const [index, a] of polygon.entries()) {
    const b = polygon[(index + 1) % polygon.length]!;
    const from = (a[axis] - boundary) * direction;
    const to = (b[axis] - boundary) * direction;
    if (from >= 0) clipped.push(a);
    if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
      const t = from / (from - to);
      clipped.push({
        x: THREE.MathUtils.lerp(a.x, b.x, t),
        y: THREE.MathUtils.lerp(a.y, b.y, t),
        z: THREE.MathUtils.lerp(a.z, b.z, t),
        [axis]: boundary,
      });
    }
  }
  return clipped;
}

export function createSculptGrid(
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
      for (const [a, b] of terrainCellFacets(profile, x, z, cellSize).segments) {
        const [start, end] = a.x < b.x || a.z < b.z ? [a, b] : [b, a];
        const edge = `${start.x},${start.y + lift},${start.z}:${end.x},${end.y + lift},${end.z}`;
        // Blend a shared edge once. Separate edges at a cliff or curb remain visible.
        if (drawn.has(edge)) continue;
        drawn.add(edge);
        positions.push(start.x, start.y + lift, start.z, end.x, end.y + lift, end.z);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0x182b2b,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
  }));
  lines.name = 'sculpt-grid-lines';
  disableObjectRaycasting(lines);
  return lines;
}

export function createSculptOutline(
  profile: HeightProfile,
  cells: readonly GridCoord[],
  cellSize: number,
  paved: ReadonlySet<string>,
  authored: ReadonlySet<string>,
  rejected: boolean,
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
    for (const [a, b] of terrainCellFacets(profile, cell.x, cell.z, cellSize).segments) {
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

/**
 * Builds the procedural 3D tabletop snapping grid for `workingBounds`, highlighting
 * every unoccupied integer cell as a crisp papercraft target slot while keeping
 * already-placed 3D tiles clean.
 */
export function createPlacementGridContent(
  workingBounds: GridBounds,
  blocks: readonly PlacedRoadBlock[],
  cellSize: number = GRID_CELL_SIZE,
  profile?: HeightProfile,
  pavedCells?: ReadonlySet<string>,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'placement-grid-static';

  const occupiedKeys = new Set<string>();
  for (const block of blocks) {
    occupiedKeys.add(gridCoordKey(block));
  }

  // 1. Continuous outer & cell-division drafting lines across the working tabletop grid.
  const gridLinePositions: number[] = [];
  const lineY = 0.003 * cellSize;
  const worldMinX = (workingBounds.minX - 0.5) * cellSize;
  const worldMaxX = (workingBounds.maxX + 0.5) * cellSize;
  const worldMinZ = (workingBounds.minZ - 0.5) * cellSize;
  const worldMaxZ = (workingBounds.maxZ + 0.5) * cellSize;
  const terrain = profile?.terrainCells.length ? profile : undefined;

  for (let gx = workingBounds.minX; !terrain && gx <= workingBounds.maxX + 1; gx += 1) {
    const x = (gx - 0.5) * cellSize;
    gridLinePositions.push(x, lineY, worldMinZ, x, lineY, worldMaxZ);
  }
  for (let gz = workingBounds.minZ; !terrain && gz <= workingBounds.maxZ + 1; gz += 1) {
    const z = (gz - 0.5) * cellSize;
    gridLinePositions.push(worldMinX, lineY, z, worldMaxX, lineY, z);
  }

  // 2. Merged free-cell snap pads and inner target crosshairs so buildable slots read at a glance.
  const padPositions: number[] = [];
  const padNormals: number[] = [];
  const slotLinePositions: number[] = [];

  const padY = 0.0022 * cellSize;
  const slotLineY = 0.0045 * cellSize;
  const padHalf = 0.41 * cellSize;
  const tickHalf = 0.065 * cellSize;

  let freeCellCount = 0;
  for (let gz = workingBounds.minZ; gz <= workingBounds.maxZ; gz += 1) {
    for (let gx = workingBounds.minX; gx <= workingBounds.maxX; gx += 1) {
      const coord: GridCoord = { x: gx, z: gz };
      const key = gridCoordKey(coord);
      const lift = pavedCells?.has(key) ? PAVEMENT_HEIGHT : 0;
      const cell = terrain && terrainCellFacets(terrain, gx, gz, cellSize);
      if (cell) {
        for (const [a, b] of cell.segments) {
          gridLinePositions.push(a.x, a.y + lineY + lift, a.z, b.x, b.y + lineY + lift, b.z);
        }
      }
      if (occupiedKeys.has(key)) {
        continue;
      }
      freeCellCount += 1;
      const cx = gx * cellSize;
      const cz = gz * cellSize;

      if (terrain && cell) {
        const west = cx - padHalf;
        const east = cx + padHalf;
        const north = cz - padHalf;
        const south = cz + padHalf;
        for (const triangle of cell.triangles) {
          // Clip in the ground plane and interpolate on the original facet.
          let inset = clipFacet(triangle, 'x', west, 1);
          inset = clipFacet(inset, 'x', east, -1);
          inset = clipFacet(inset, 'z', north, 1);
          inset = clipFacet(inset, 'z', south, -1);
          for (let i = 1; i + 1 < inset.length; i += 1) {
            for (const { x, y, z } of [inset[0]!, inset[i]!, inset[i + 1]!]) {
              padPositions.push(x, y + padY + lift, z);
              padNormals.push(0, 1, 0);
            }
          }
          if (inset.length < 3) continue;
          for (const [index, a] of inset.entries()) {
            const b = inset[(index + 1) % inset.length]!;
            const onBorder = (a.x === b.x && (a.x === west || a.x === east)) ||
              (a.z === b.z && (a.z === north || a.z === south));
            if (onBorder) slotLinePositions.push(a.x, a.y + slotLineY + lift, a.z, b.x, b.y + slotLineY + lift, b.z);
          }
        }
        const cy = terrain.terrainOffset(cx, cz);
        for (const [dx, dz] of [[-tickHalf, 0], [tickHalf, 0], [0, -tickHalf], [0, tickHalf]] as const) {
          const x = cx + dx;
          const z = cz + dz;
          slotLinePositions.push(cx, cy + slotLineY + lift, cz, x, terrain.terrainOffset(x, z) + slotLineY + lift, z);
        }
        continue;
      }

      pushHorizontalQuad(padPositions, padNormals, cx, padY, cz, padHalf);
      pushHorizontalRectOutline(slotLinePositions, cx, slotLineY, cz, padHalf);

      // Center snap crosshair
      slotLinePositions.push(
        cx - tickHalf,
        slotLineY,
        cz,
        cx + tickHalf,
        slotLineY,
        cz,
        cx,
        slotLineY,
        cz - tickHalf,
        cx,
        slotLineY,
        cz + tickHalf,
      );
    }
  }

  const gridLineGeo = new THREE.BufferGeometry();
  gridLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridLinePositions, 3));
  const gridLineMat = new THREE.LineBasicMaterial({
    color: 0x26314c,
    transparent: true,
    opacity: 0.45,
  });
  const gridLines = new THREE.LineSegments(gridLineGeo, gridLineMat);
  gridLines.name = 'placement-grid-lines';
  group.add(gridLines);

  if (freeCellCount > 0) {
    const padGeo = new THREE.BufferGeometry();
    padGeo.setAttribute('position', new THREE.Float32BufferAttribute(padPositions, 3));
    padGeo.setAttribute('normal', new THREE.Float32BufferAttribute(padNormals, 3));
    const padMat = new THREE.MeshBasicMaterial({
      color: 0xf4f6fb,
      transparent: true,
      opacity: 0.82,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.name = 'placement-free-cell-pads';
    group.add(padMesh);

    const slotLineGeo = new THREE.BufferGeometry();
    slotLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(slotLinePositions, 3));
    const slotLineMat = new THREE.LineBasicMaterial({
      color: 0x334466,
      transparent: true,
      opacity: 0.72,
    });
    const slotLines = new THREE.LineSegments(slotLineGeo, slotLineMat);
    slotLines.name = 'placement-free-cell-frames';
    group.add(slotLines);
  }

  disableObjectRaycasting(group);
  return group;
}

/**
 * Builds a reusable 3D hover/focus snapping reticle moved across targetable integer cells.
 */
export function createPlacementHoverReticle(
  cellSize: number = GRID_CELL_SIZE,
  variant: PlacementReticleVariant = 'place',
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'placement-hover-reticle';
  group.visible = false;
  if (variant === 'sculpt') return group;

  const fillPositions: number[] = [];
  const fillNormals: number[] = [];
  pushHorizontalQuad(fillPositions, fillNormals, 0, 0.007 * cellSize, 0, 0.44 * cellSize);

  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(fillPositions, 3));
  fillGeo.setAttribute('normal', new THREE.Float32BufferAttribute(fillNormals, 3));
  const fillMat = new THREE.MeshBasicMaterial({
    color: 0x2563eb,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const fillMesh = new THREE.Mesh(fillGeo, fillMat);
  fillMesh.name = 'placement-hover-reticle-fill';
  fillMesh.renderOrder = 5;
  group.add(fillMesh);

  const framePositions: number[] = [];
  pushHorizontalRectOutline(framePositions, 0, 0.0085 * cellSize, 0, 0.455 * cellSize);
  pushHorizontalRectOutline(framePositions, 0, 0.0085 * cellSize, 0, 0.42 * cellSize);

  const frameGeo = new THREE.BufferGeometry();
  frameGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePositions, 3));
  const frameMat = new THREE.LineBasicMaterial({
    color: 0x1d4ed8,
  });
  const frameLines = new THREE.LineSegments(frameGeo, frameMat);
  frameLines.name = 'placement-hover-reticle-frame';
  frameLines.renderOrder = 5;
  group.add(frameLines);

  group.userData = {
    variant: 'place' as PlacementReticleVariant,
    fillMat,
    frameMat,
  };
  setPlacementHoverReticleVariant(group, variant);
  disableObjectRaycasting(group);

  return group;
}

export function setPlacementHoverReticleVariant(
  reticleGroup: THREE.Group,
  variant: PlacementReticleVariant,
): void {
  const data = reticleGroup.userData as {
    variant?: PlacementReticleVariant;
    fillMat?: THREE.MeshBasicMaterial;
    frameMat?: THREE.LineBasicMaterial;
  };
  if (data.variant === variant) {
    return;
  }
  data.variant = variant;
  if (data.fillMat) {
    data.fillMat.color.setHex(variant === 'erase' ? 0xef4444 : 0x2563eb);
    data.fillMat.opacity = variant === 'erase' ? 0.26 : 0.24;
  }
  if (data.frameMat) {
    data.frameMat.color.setHex(variant === 'erase' ? 0xdc2626 : 0x1d4ed8);
  }
}
