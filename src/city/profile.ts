import { CURB_SURFACE_Y, getRoadBlockPiece, type GroundPolygon } from './catalog.js';
import { getPlacedRoadSurface, groundContainsPoint } from './footprints.js';
import { gridCoordKey, type GridCoord, type PlacedRoadBlock } from './grid.js';
import type { CityDefinition } from './markers.js';
import type { TerrainCorners } from './terrain.js';

export const PAVEMENT_HEIGHT = CURB_SURFACE_Y;
export const HEIGHT_STEP = 0.2;
const CLIFF_STEPS = 4;
const FLAT: TerrainCorners = { northwest: 0, northeast: 0, southeast: 0, southwest: 0 };

interface CliffSegment {
  readonly x1: number;
  readonly z1: number;
  readonly x2: number;
  readonly z2: number;
  readonly a1: number;
  readonly a2: number;
  readonly b1: number;
  readonly b2: number;
  readonly cellX: number;
  readonly cellZ: number;
}

interface TerrainVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

type TerrainTriangle = readonly [TerrainVertex, TerrainVertex, TerrainVertex];
type Edge = 'north' | 'east' | 'south' | 'west';

export interface HeightProfile {
  sampleGround(x: number, z: number, referenceY?: number): { surface: 'grass' | 'pavement' | 'road' | 'dirt'; y: number };
  /** Driving height above the original flat reference plane. */
  offset(x: number, z: number, referenceY?: number): number;
  terrainOffset(x: number, z: number): number;
  /** Resolved world height offsets at the corners of the selected cell. */
  terrainCorners(cellX: number, cellZ: number): TerrainCorners;
  terrainTriangles(cellX: number, cellZ: number): readonly TerrainTriangle[];
  readonly terrainCells: readonly GridCoord[];
  readonly cliffs: readonly CliffSegment[];
}

export function roadHeightOffset(block: PlacedRoadBlock, cellSize: number, x: number, z: number): number {
  const low = block.elevation ?? 0;
  if (!block.slope) return low * HEIGHT_STEP;
  const dx = x / cellSize - block.x;
  const dz = z / cellSize - block.z;
  const along = { north: -dz, east: dx, south: dz, west: -dx }[block.slope.uphill];
  const fraction = Math.min(1, Math.max(0, along + 0.5));
  return (low + (block.slope.highElevation - low) * fraction) * HEIGHT_STEP;
}

type TerrainSurface = Pick<HeightProfile, 'terrainCorners' | 'terrainTriangles' | 'terrainOffset'>;

export function isSuspendedStraight(
  block: PlacedRoadBlock, cellSize: number, terrain: Pick<HeightProfile, 'terrainOffset'>,
): boolean {
  if (block.slope || getRoadBlockPiece(block.pieceId)?.roadShape !== 'straight') return false;
  const x = block.x * cellSize;
  const z = block.z * cellSize;
  return roadHeightOffset(block, cellSize, x, z) - terrain.terrainOffset(x, z) >= HEIGHT_STEP - 1e-8;
}

interface TerrainPieceGrade {
  readonly dx: number;
  readonly dz: number;
  offset(x: number, z: number): number;
}

/** Seating shared by the rendered pieces and lawn contact. */
export function getTerrainPieceGrade(
  block: PlacedRoadBlock, cellSize: number, terrain: TerrainSurface,
): TerrainPieceGrade | undefined {
  if (block.pieceId !== 'terrain-grass' && block.pieceId !== 'overhead-lights') return;
  const { northwest, northeast, southwest } = terrain.terrainCorners(block.x, block.z);
  const dx = (northeast - northwest) / cellSize;
  const dz = (southwest - northwest) / cellSize;
  const west = (block.x - 0.5) * cellSize;
  const north = (block.z - 0.5) * cellSize;
  const offset = (x: number, z: number) => northwest + dx * (x - west) + dz * (z - north);

  // A shear fits a single terrain plane. A mixed tile or a cliff can have several faces.
  if ((dx !== 0 || dz !== 0) && terrain.terrainTriangles(block.x, block.z).every((triangle) =>
    triangle.every(({ x, y, z }) => Math.abs(offset(x, z) - y) <= 1e-8))) {
    return { dx, dz, offset };
  }
  const height = block.elevation === undefined ? terrain.terrainOffset(block.x * cellSize, block.z * cellSize)
    : block.elevation * HEIGHT_STEP;
  return { dx: 0, dz: 0, offset: () => height };
}

function isEastCliff(west: TerrainCorners, east: TerrainCorners): boolean {
  return Math.abs(west.northeast - east.northwest) >= CLIFF_STEPS
    || Math.abs(west.southeast - east.southwest) >= CLIFF_STEPS;
}

function isSouthCliff(north: TerrainCorners, south: TerrainCorners): boolean {
  return Math.abs(north.southwest - south.northwest) >= CLIFF_STEPS
    || Math.abs(north.southeast - south.northeast) >= CLIFF_STEPS;
}

export function createHeightProfile({
  blocks,
  cellSize,
  terrain = [],
}: Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>): HeightProfile {
  const raw = new Map(terrain.map((tile) => [gridCoordKey(tile), tile.corners]));
  const rawCorners = (x: number, z: number) => raw.get(gridCoordKey({ x, z })) ?? FLAT;
  const cells = new Map<string, GridCoord>();
  for (const tile of terrain) {
    // At a shared vertex an authored corner can influence any touching tile.
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cell = { x: tile.x + dx, z: tile.z + dz };
        cells.set(gridCoordKey(cell), cell);
      }
    }
  }

  const resolved = new Map<string, TerrainCorners>();
  const vertices = new Map<string, readonly number[]>();
  // The coordinate denotes the vertex at the northwest corner of (x, z).
  const vertexOffsets = (x: number, z: number): readonly number[] => {
    const key = gridCoordKey({ x, z });
    const cached = vertices.get(key);
    if (cached) return cached;
    const nw = rawCorners(x - 1, z - 1);
    const ne = rawCorners(x, z - 1);
    const se = rawCorners(x, z);
    const sw = rawCorners(x - 1, z);
    const values = [nw.southeast, ne.southwest, se.northwest, sw.northeast];
    const joins = [!isEastCliff(nw, ne), !isSouthCliff(ne, se), !isEastCliff(sw, se), !isSouthCliff(nw, sw)];
    // Average each group of corners reached through continuous edges at the vertex.
    const offsets = values.map((value, index) => {
      let sum = value;
      let count = 1;
      let next = index;
      while (count < 4 && joins[next]) {
        next = (next + 1) % 4;
        sum += values[next]!;
        count += 1;
      }
      let previous = (index + 3) % 4;
      while (count < 4 && joins[previous]) {
        sum += values[previous]!;
        previous = (previous + 3) % 4;
        count += 1;
      }
      return sum * HEIGHT_STEP / count;
    });
    vertices.set(key, offsets);
    return offsets;
  };

  for (const [key, { x, z }] of cells) {
    const corners = {
      northwest: vertexOffsets(x, z)[2]!,
      northeast: vertexOffsets(x + 1, z)[3]!,
      southeast: vertexOffsets(x + 1, z + 1)[0]!,
      southwest: vertexOffsets(x, z + 1)[1]!,
    };
    if (raw.has(key) || Object.values(corners).some((offset) => offset !== 0)) resolved.set(key, corners);
  }
  const terrainCorners = (x: number, z: number) => resolved.get(gridCoordKey({ x, z })) ?? FLAT;
  const midpoints = new Map<string, Partial<Record<Edge, number>>>();
  const cliffs: CliffSegment[] = [];
  function addCliff(
    x: number, z: number, edge: 'east' | 'south',
    a1: number, a2: number, b1: number, b2: number,
    rawA: readonly [number, number], rawB: readonly [number, number],
  ): void {
    const east = edge === 'east';
    const x1 = (x + (east ? 0.5 : -0.5)) * cellSize;
    const z1 = (z + (east ? -0.5 : 0.5)) * cellSize;
    const x2 = (x + 0.5) * cellSize;
    const z2 = (z + 0.5) * cellSize;
    if (a1 !== b1 || a2 !== b2) {
      cliffs.push({ x1, z1, x2, z2, a1, a2, b1, b2, cellX: x, cellZ: z });
      return;
    }

    // Both endpoints can blend around a cliff through neighboring soft edges.
    // Preserve the wall in the middle and taper it to the shared corners.
    const end = Math.abs(rawA[0] - rawB[0]) >= Math.abs(rawA[1] - rawB[1]) ? 0 : 1;
    const midA = rawA[end] * HEIGHT_STEP;
    const midB = rawB[end] * HEIGHT_STEP;
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    cliffs.push(
      { x1, z1, x2: mx, z2: mz, a1, a2: midA, b1, b2: midB, cellX: x, cellZ: z },
      { x1: mx, z1: mz, x2, z2, a1: midA, a2, b1: midB, b2, cellX: x, cellZ: z },
    );
    const keyA = gridCoordKey({ x, z });
    const keyB = gridCoordKey({ x: x + Number(east), z: z + Number(!east) });
    midpoints.set(keyA, { ...midpoints.get(keyA), [edge]: midA });
    midpoints.set(keyB, { ...midpoints.get(keyB), [east ? 'west' : 'north']: midB });
  }
  for (const { x, z } of cells.values()) {
    const current = rawCorners(x, z);
    const a = terrainCorners(x, z);
    const rawEast = rawCorners(x + 1, z);
    const rawSouth = rawCorners(x, z + 1);
    if (isEastCliff(current, rawEast)) {
      const b = terrainCorners(x + 1, z);
      addCliff(x, z, 'east', a.northeast, a.southeast, b.northwest, b.southwest,
        [current.northeast, current.southeast], [rawEast.northwest, rawEast.southwest]);
    }
    if (isSouthCliff(current, rawSouth)) {
      const b = terrainCorners(x, z + 1);
      addCliff(x, z, 'south', a.southwest, a.southeast, b.northwest, b.northeast,
        [current.southwest, current.southeast], [rawSouth.northwest, rawSouth.northeast]);
    }
  }

  const splitPatches = new Map<string, readonly TerrainTriangle[]>();
  for (const [key, midpoint] of midpoints) {
    const corners = resolved.get(key) ?? FLAT;
    const { northwest, northeast, southeast, southwest } = corners;
    const center = { x: 0.5, y: (northeast + southwest) / 2, z: 0.5 };
    const ring: TerrainVertex[] = [
      { x: 0, y: northwest, z: 0 },
      { x: 0, y: midpoint.west ?? (northwest + southwest) / 2, z: 0.5 },
      { x: 0, y: southwest, z: 1 },
      { x: 0.5, y: midpoint.south ?? (southwest + southeast) / 2, z: 1 },
      { x: 1, y: southeast, z: 1 },
      { x: 1, y: midpoint.east ?? (northeast + southeast) / 2, z: 0.5 },
      { x: 1, y: northeast, z: 0 },
      { x: 0.5, y: midpoint.north ?? (northwest + northeast) / 2, z: 0 },
    ];
    splitPatches.set(key, ring.map((vertex, index) => [center, vertex, ring[(index + 1) % ring.length]!]));
  }
  const terrainTriangles = (x: number, z: number): readonly TerrainTriangle[] => {
    const { northwest, northeast, southeast, southwest } = terrainCorners(x, z);
    const nw = { x: 0, y: northwest, z: 0 };
    const ne = { x: 1, y: northeast, z: 0 };
    const se = { x: 1, y: southeast, z: 1 };
    const sw = { x: 0, y: southwest, z: 1 };
    const local = splitPatches.get(gridCoordKey({ x, z })) ?? [[nw, sw, ne], [se, ne, sw]];
    const world = (vertex: TerrainVertex) => ({
      x: (x - 0.5 + vertex.x) * cellSize,
      y: vertex.y,
      z: (z - 0.5 + vertex.z) * cellSize,
    });
    return local.map(([a, b, c]) => [world(a), world(b), world(c)]);
  };
  const terrainOffset = (x: number, z: number): number => {
    const gridX = x / cellSize + 0.5;
    const gridZ = z / cellSize + 0.5;
    const cellX = Math.floor(gridX);
    const cellZ = Math.floor(gridZ);
    const { northwest, northeast, southeast, southwest } = terrainCorners(cellX, cellZ);
    const u = gridX - cellX;
    const v = gridZ - cellZ;
    const split = splitPatches.get(gridCoordKey({ x: cellX, z: cellZ }));
    if (split) {
      for (const [a, b, c] of split) {
        const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
        const wb = ((u - a.x) * (c.z - a.z) - (v - a.z) * (c.x - a.x)) / area;
        const wc = ((b.x - a.x) * (v - a.z) - (b.z - a.z) * (u - a.x)) / area;
        const wa = 1 - wb - wc;
        if (wa >= 0 && wb >= 0 && wc >= 0) return wa * a.y + wb * b.y + wc * c.y;
      }
    }
    // Use the same NE–SW diagonal as the rendered top surface.
    return u + v <= 1
      ? northwest + u * (northeast - northwest) + v * (southwest - northwest)
      : southeast + (1 - u) * (southwest - southeast) + (1 - v) * (northeast - southeast);
  };

  const paved = new Set(terrain.filter(tile => tile.paint === 'pavement').map(gridCoordKey));
  const terrainSurface = { terrainOffset, terrainCorners, terrainTriangles };
  const lawns = new Map<string, (x: number, z: number) => number>();
  const roads = new Map<string, {
    block: PlacedRoadBlock;
    polygons: readonly GroundPolygon[];
    suspended: boolean;
  }[]>();
  const indexTolerance = 1e-10;
  for (const block of blocks) {
    if (block.pieceId === 'terrain-grass') {
      const grade = getTerrainPieceGrade(block, cellSize, terrainSurface);
      if (grade) lawns.set(gridCoordKey(block), grade.offset);
    }
    const surface = getPlacedRoadSurface(block);
    if (!surface) continue;
    const points = surface.polygons.flat();
    const xs = points.map(([x]) => x + 0.5);
    const zs = points.map(([, z]) => z + 0.5);
    const minX = Math.floor(Math.min(...xs) - indexTolerance);
    const maxX = Math.floor(Math.max(...xs) + indexTolerance);
    const minZ = Math.floor(Math.min(...zs) - indexTolerance);
    const maxZ = Math.floor(Math.max(...zs) + indexTolerance);
    const road = { block, polygons: surface.polygons, suspended: isSuspendedStraight(block, cellSize, terrainSurface) };
    for (let dz = 0; dz <= maxZ - minZ; dz += 1) {
      for (let dx = 0; dx <= maxX - minX; dx += 1) {
        const key = gridCoordKey({ x: minX + dx, z: minZ + dz });
        const bucket = roads.get(key);
        if (bucket) bucket.push(road);
        else roads.set(key, [road]);
      }
    }
  }
  const sampleGround: HeightProfile['sampleGround'] = (x, z, referenceY) => {
    const grid = { x: x / cellSize, z: z / cellSize };
    const key = gridCoordKey({ x: Math.floor(grid.x + 0.5), z: Math.floor(grid.z + 0.5) });
    const ground = () => paved.has(key)
      ? { surface: 'pavement' as const, y: terrainOffset(x, z) + PAVEMENT_HEIGHT }
      : { surface: 'grass' as const, y: (lawns.get(key) ?? terrainOffset)(x, z) };
    let deck: PlacedRoadBlock | undefined;
    let suspended = false;
    let y = Number.NEGATIVE_INFINITY;
    let distance = Number.POSITIVE_INFINITY;
    for (const road of roads.get(key) ?? []) {
      const { block, polygons } = road;
      if (!groundContainsPoint(polygons, grid)) continue;
      const height = roadHeightOffset(block, cellSize, x, z);
      const error = referenceY === undefined ? -height : Math.abs(height - referenceY);
      if (error < distance || (error === distance && height > y)) {
        deck = block;
        y = height;
        distance = error;
        suspended = road.suspended;
      }
    }
    if (suspended && referenceY !== undefined) {
      const below = ground();
      if (y - below.y > PAVEMENT_HEIGHT && Math.abs(below.y - referenceY) < distance) return below;
    }
    if (deck) return { surface: getRoadBlockPiece(deck.pieceId)?.surface === 'dirt' ? 'dirt' : 'road', y };
    return ground();
  };
  return {
    sampleGround,
    offset: (x, z, referenceY) => sampleGround(x, z, referenceY).y,
    ...terrainSurface,
    terrainCells: [...cells.values()].filter((cell) => resolved.has(gridCoordKey(cell))),
    cliffs,
  };
}
