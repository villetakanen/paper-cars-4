import { CURB_SURFACE_Y, getRoadBlockPiece, type GroundPolygon } from './catalog.js';
import { HEIGHT_STEP, roadHeightOffset } from './elevation.js';
import { getPlacedRoadSurface, groundContainsPoint } from './footprints.js';
import { gridCoordKey, type GridCoord, type PlacedRoadBlock } from './grid.js';
import type { CityDefinition } from './markers.js';
import { clipRoadCutCliff, createRoadCutWalls, roadCutFootprint, supportsRoadCut } from './roadCut.js';
import { resolveRoadTerrain } from './roadTerrain.js';
import { createSurfaceContours, type SurfaceContours } from './surfaceContours.js';
import type { TerrainCorners, TerrainPaint } from './terrain.js';

export const PAVEMENT_HEIGHT = CURB_SURFACE_Y;
export { HEIGHT_STEP, roadHeightOffset } from './elevation.js';
export const CLIFF_STEPS = 4;
const PATCH_DIVISIONS = 4;
const HEIGHT_EPSILON = 1e-8;
const FLAT: TerrainCorners = { northwest: 0, northeast: 0, southeast: 0, southwest: 0 };

export interface CliffSegment {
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
  readonly roadCut?: true;
}

export interface TerrainVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type TerrainTriangle = readonly [TerrainVertex, TerrainVertex, TerrainVertex];
type Edge = 'north' | 'east' | 'south' | 'west';
const TERRAIN_EDGES = {
  north: ['northwest', 'northeast'],
  east: ['northeast', 'southeast'],
  south: ['southwest', 'southeast'],
  west: ['northwest', 'southwest'],
} as const;

function quadratic(a: number, control: number, b: number, t: number): number {
  return (1 - t) ** 2 * a + 2 * t * (1 - t) * control + t ** 2 * b;
}

type Support = { surface: Exclude<TerrainPaint, 'asphalt'> | 'road'; y: number };

export interface HeightProfile {
  sampleGround(x: number, z: number, referenceY?: number): Support;
  /** Highest support crossed by a descending car, without snapping up to decks overhead. */
  sampleLanding(x: number, z: number, previousY: number, nextY: number): Support | undefined;
  /** Driving height above the original flat reference plane. */
  offset(x: number, z: number, referenceY?: number): number;
  terrainOffset(x: number, z: number): number;
  /** Resolved world height offsets at the corners of the selected cell. */
  terrainCorners(cellX: number, cellZ: number): TerrainCorners;
  terrainTriangles(cellX: number, cellZ: number): readonly TerrainTriangle[];
  /** Shared render and contact material contours in grid coordinates. */
  readonly surfaceContours: SurfaceContours;
  readonly terrainCells: readonly GridCoord[];
  readonly cliffs: readonly CliffSegment[];
  readonly cutRoads: ReadonlySet<PlacedRoadBlock>;
  readonly cutWalls: readonly CliffSegment[];
}

type TerrainSurface = Pick<HeightProfile, 'terrainCorners' | 'terrainTriangles' | 'terrainOffset'>;

export function isSuspendedRoad(
  block: PlacedRoadBlock, cellSize: number, terrain: Pick<HeightProfile, 'terrainOffset'>,
): boolean {
  const surface = getPlacedRoadSurface(block);
  if (!surface) return false;
  return surface.polygons.some(polygon => {
    const [sumX, sumZ] = polygon.reduce(([x, z], [px, pz]) => [x + px, z + pz], [0, 0] as const);
    const x = sumX * cellSize / polygon.length;
    const z = sumZ * cellSize / polygon.length;
    return roadHeightOffset(block, cellSize, x, z) - terrain.terrainOffset(x, z) > PAVEMENT_HEIGHT + HEIGHT_EPSILON;
  });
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

export function createHeightProfile({
  blocks,
  cellSize,
  terrain = [],
}: Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>): HeightProfile {
  const raw = new Map(terrain.map((tile) => [gridCoordKey(tile), tile.corners]));
  const cells = new Map<string, GridCoord>();
  function includeTerrainCell(tile: GridCoord): void {
    // At a shared vertex an authored corner can influence any touching tile.
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cell = { x: tile.x + dx, z: tile.z + dz };
        cells.set(gridCoordKey(cell), cell);
      }
    }
  }
  for (const tile of terrain) includeTerrainCell(tile);
  const { corners: rawCorners, isRoadCliff, isGrounded } = resolveRoadTerrain(blocks, cellSize,
    (x, z) => raw.get(gridCoordKey({ x, z })) ?? FLAT, includeTerrainCell, key => cells.has(key));

  const eastCliffs = new Set<string>();
  const southCliffs = new Set<string>();
  const roadCliffVertices = new Set<string>();
  for (const [key, { x, z }] of cells) {
    const here = rawCorners(x, z);
    const east = rawCorners(x + 1, z);
    const south = rawCorners(x, z + 1);
    const roadEast = isRoadCliff(x, z, 'east');
    const roadSouth = isRoadCliff(x, z, 'south');
    if (roadEast || Math.abs(here.northeast - east.northwest) >= CLIFF_STEPS
      || Math.abs(here.southeast - east.southwest) >= CLIFF_STEPS) eastCliffs.add(key);
    if (roadSouth || Math.abs(here.southwest - south.northwest) >= CLIFF_STEPS
      || Math.abs(here.southeast - south.northeast) >= CLIFF_STEPS) southCliffs.add(key);
    if (roadEast) roadCliffVertices.add(gridCoordKey({ x: x + 1, z }));
    if (roadSouth) roadCliffVertices.add(gridCoordKey({ x, z: z + 1 }));
    if (roadEast || roadSouth) roadCliffVertices.add(gridCoordKey({ x: x + 1, z: z + 1 }));
  }
  const isEastCliff = (x: number, z: number) => eastCliffs.has(gridCoordKey({ x, z }));
  const isSouthCliff = (x: number, z: number) => southCliffs.has(gridCoordKey({ x, z }));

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
    const joins = [!isEastCliff(x - 1, z - 1), !isSouthCliff(x, z - 1),
      !isEastCliff(x - 1, z), !isSouthCliff(x - 1, z - 1)];
    const grounded = roadCliffVertices.has(key) ? [
      isGrounded({ x: x - 1, z: z - 1 }, 'southeast'), isGrounded({ x, z: z - 1 }, 'southwest'),
      isGrounded({ x, z }, 'northwest'), isGrounded({ x: x - 1, z }, 'northeast'),
    ] : [];
    // Average each group of corners reached through continuous edges at the vertex.
    const offsets = values.map((value, index) => {
      let sum = value;
      let count = 1;
      let next = index;
      let road = grounded[index] ? value : Infinity;
      while (count < 4 && joins[next]) {
        next = (next + 1) % 4;
        sum += values[next]!;
        if (grounded[next]) road = Math.min(road, values[next]!);
        count += 1;
      }
      let previous = (index + 3) % 4;
      while (count < 4 && joins[previous]) {
        sum += values[previous]!;
        if (grounded[previous]) road = Math.min(road, values[previous]!);
        previous = (previous + 3) % 4;
        count += 1;
      }
      // Soft corners at the end of a road wall meet below the lowest deck,
      // while open mouths and the surrounding terrain retain their joins.
      return (Number.isFinite(road) ? road : sum / count) * HEIGHT_STEP;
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
    if (isEastCliff(x, z)) {
      const b = terrainCorners(x + 1, z);
      addCliff(x, z, 'east', a.northeast, a.southeast, b.northwest, b.southwest,
        [current.northeast, current.southeast], [rawEast.northwest, rawEast.southwest]);
    }
    if (isSouthCliff(x, z)) {
      const b = terrainCorners(x, z + 1);
      addCliff(x, z, 'south', a.southwest, a.southeast, b.northwest, b.northeast,
        [current.southwest, current.southeast], [rawSouth.northwest, rawSouth.northeast]);
    }
  }

  const patches = new Map<string, readonly TerrainTriangle[]>();
  for (const [key, { x, z }] of cells) {
    const corners = resolved.get(key);
    if (!corners) continue;
    const { northwest, northeast, southeast, southwest } = corners;
    const authored = rawCorners(x, z);
    const tapered = midpoints.get(key);
    const edgeControl = (edge: Edge, opposite: Edge, neighbor: TerrainCorners, cliff: boolean) => {
      const [a, b] = TERRAIN_EDGES[edge];
      const [c, d] = TERRAIN_EDGES[opposite];
      const linear = (corners[a] + corners[b]) / 2;
      if (cliff
        || (authored[a] * HEIGHT_STEP === corners[a] && authored[b] * HEIGHT_STEP === corners[b])
        || (neighbor[c] * HEIGHT_STEP === corners[a] && neighbor[d] * HEIGHT_STEP === corners[b])) {
        // Keep walls straight and leave matching authored planes undisturbed.
        return linear;
      }
      return (authored[a] + authored[b] + neighbor[c] + neighbor[d]) * HEIGHT_STEP / 4;
    };
    const north = rawCorners(x, z - 1);
    const east = rawCorners(x + 1, z);
    const south = rawCorners(x, z + 1);
    const west = rawCorners(x - 1, z);
    const n = edgeControl('north', 'south', north, isSouthCliff(x, z - 1));
    const e = edgeControl('east', 'west', east, isEastCliff(x, z));
    const s = edgeControl('south', 'north', south, isSouthCliff(x, z));
    const w = edgeControl('west', 'east', west, isEastCliff(x - 1, z));
    const center = (authored.northwest + authored.northeast + authored.southeast + authored.southwest) * HEIGHT_STEP / 4;
    const planeCenter = (northeast + southwest) / 2;
    const controlsMatchPlane = [
      southeast - northeast - southwest + northwest,
      n - (northwest + northeast) / 2,
      e - (northeast + southeast) / 2,
      s - (southwest + southeast) / 2,
      w - (northwest + southwest) / 2,
      center - planeCenter,
    ].every(difference => Math.abs(difference) < HEIGHT_EPSILON);
    if (!tapered && controlsMatchPlane) continue;

    const edgeHeight = (a: number, midpoint: number, b: number, t: number) => t <= 0.5
      ? a + (midpoint - a) * (2 * t)
      : midpoint + (b - midpoint) * (2 * t - 1);
    // The soft controls follow the source terrain. The tapered wall still meets
    // two straight segments on the boundary.
    const grid: TerrainVertex[][] = [];
    for (let row = 0; row <= PATCH_DIVISIONS; row += 1) {
      const v = row / PATCH_DIVISIONS;
      grid[row] = [];
      for (let col = 0; col <= PATCH_DIVISIONS; col += 1) {
        const u = col / PATCH_DIVISIONS;
        const top = quadratic(northwest, n, northeast, u);
        const middle = quadratic(w, center, e, u);
        const bottom = quadratic(southwest, s, southeast, u);
        let y = quadratic(top, middle, bottom, v);
        if (v === 0 && tapered?.north !== undefined) y = edgeHeight(northwest, tapered.north, northeast, u);
        if (v === 1 && tapered?.south !== undefined) y = edgeHeight(southwest, tapered.south, southeast, u);
        if (u === 0 && tapered?.west !== undefined) y = edgeHeight(northwest, tapered.west, southwest, v);
        if (u === 1 && tapered?.east !== undefined) y = edgeHeight(northeast, tapered.east, southeast, v);
        grid[row]!.push({ x: u, y, z: v });
      }
    }
    const triangles: TerrainTriangle[] = [];
    for (let row = 0; row < PATCH_DIVISIONS; row += 1) {
      for (let col = 0; col < PATCH_DIVISIONS; col += 1) {
        const nw = grid[row]![col]!;
        const ne = grid[row]![col + 1]!;
        const sw = grid[row + 1]![col]!;
        const se = grid[row + 1]![col + 1]!;
        triangles.push([nw, sw, ne], [se, ne, sw]);
      }
    }
    patches.set(key, triangles);
  }

  const terrainTriangles = (x: number, z: number): readonly TerrainTriangle[] => {
    const { northwest, northeast, southeast, southwest } = terrainCorners(x, z);
    const nw = { x: 0, y: northwest, z: 0 };
    const ne = { x: 1, y: northeast, z: 0 };
    const se = { x: 1, y: southeast, z: 1 };
    const sw = { x: 0, y: southwest, z: 1 };
    const local = patches.get(gridCoordKey({ x, z })) ?? [[nw, sw, ne], [se, ne, sw]];
    const world = (vertex: TerrainVertex) => ({
      x: (x - 0.5 + vertex.x) * cellSize,
      y: vertex.y,
      z: (z - 0.5 + vertex.z) * cellSize,
    });
    return local.map(([a, b, c]) => [world(a), world(b), world(c)]);
  };
  const originalTerrainOffset = (x: number, z: number): number => {
    const gridX = x / cellSize + 0.5;
    const gridZ = z / cellSize + 0.5;
    const cellX = Math.floor(gridX);
    const cellZ = Math.floor(gridZ);
    let u = gridX - cellX;
    let v = gridZ - cellZ;
    const patch = patches.get(gridCoordKey({ x: cellX, z: cellZ }));
    let { northwest, northeast, southeast, southwest } = terrainCorners(cellX, cellZ);
    if (patch) {
      const col = Math.min(PATCH_DIVISIONS - 1, Math.floor(u * PATCH_DIVISIONS));
      const row = Math.min(PATCH_DIVISIONS - 1, Math.floor(v * PATCH_DIVISIONS));
      const i = 2 * (row * PATCH_DIVISIONS + col);
      const [nw, sw, ne] = patch[i]!;
      const [se] = patch[i + 1]!;
      northwest = nw.y;
      northeast = ne.y;
      southeast = se.y;
      southwest = sw.y;
      u = u * PATCH_DIVISIONS - col;
      v = v * PATCH_DIVISIONS - row;
    }
    // Use the same NE–SW diagonal as the rendered top surface.
    return u + v <= 1
      ? northwest + u * (northeast - northwest) + v * (southwest - northwest)
      : southeast + (1 - u) * (southwest - southeast) + (1 - v) * (northeast - southeast);
  };

  const cutRoads = new Set<PlacedRoadBlock>();
  const cutPolygons: GroundPolygon[] = [];
  const cutWalls: CliffSegment[] = [];
  if (terrain.length) {
    for (const block of blocks) {
      if (!supportsRoadCut(block)) continue;
      // Placement checks the full opening on both sides. A later tile raise can
      // leave an open end above the approach while the deck still cuts the hill.
      const cut = roadCutFootprint(block, cellSize, terrainTriangles);
      if (!cut?.higher || cut.lower) continue;
      cutRoads.add(block);
      cutPolygons.push(...cut.polygons);
      cutWalls.push(...createRoadCutWalls(block, cut.polygons, cellSize, terrainTriangles));
    }
  }

  const surfaceContours = createSurfaceContours(terrain);
  const lawns = new Map<string, (x: number, z: number) => number>();
  const roads = new Map<string, {
    block: PlacedRoadBlock;
    polygons: readonly GroundPolygon[];
    suspended: boolean;
  }[]>();
  const terrainOffset = (x: number, z: number): number => {
    const grid = { x: x / cellSize, z: z / cellSize };
    const key = gridCoordKey({ x: Math.floor(grid.x + 0.5), z: Math.floor(grid.z + 0.5) });
    for (const { block, polygons } of roads.get(key) ?? []) {
      if (cutRoads.has(block) && groundContainsPoint(polygons, grid)) return roadHeightOffset(block, cellSize, x, z);
    }
    return originalTerrainOffset(x, z);
  };
  const terrainSurface = { terrainOffset, terrainCorners, terrainTriangles };
  const indexTolerance = 1e-10;
  for (const block of blocks) {
    if (block.pieceId === 'terrain-grass') {
      const grade = getTerrainPieceGrade(block, cellSize, { ...terrainSurface, terrainOffset: originalTerrainOffset });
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
    const road = { block, polygons: surface.polygons, suspended: isSuspendedRoad(block, cellSize, {
      terrainOffset: originalTerrainOffset,
    }) };
    for (let dz = 0; dz <= maxZ - minZ; dz += 1) {
      for (let dx = 0; dx <= maxX - minX; dx += 1) {
        const key = gridCoordKey({ x: minX + dx, z: minZ + dz });
        const bucket = roads.get(key);
        if (bucket) bucket.push(road);
        else roads.set(key, [road]);
      }
    }
  }
  function groundAt(x: number, z: number, grid: GridCoord, key: string): Support {
    const paint = surfaceContours.materialAt(grid.x, grid.z);
    const heightAt = (paint === 'grass' ? lawns.get(key) : undefined) ?? terrainOffset;
    const y = heightAt(x, z) + (paint === 'pavement' ? PAVEMENT_HEIGHT : 0);
    return { surface: paint === 'asphalt' ? 'road' : paint, y };
  }
  const roadSurface = (block: PlacedRoadBlock) => getRoadBlockPiece(block.pieceId)?.surface === 'dirt' ? 'dirt' : 'road';
  const sampleGround: HeightProfile['sampleGround'] = (x, z, referenceY) => {
    const grid = { x: x / cellSize, z: z / cellSize };
    const key = gridCoordKey({ x: Math.floor(grid.x + 0.5), z: Math.floor(grid.z + 0.5) });
    const candidates = roads.get(key) ?? [];
    let deck: PlacedRoadBlock | undefined;
    let suspended = false;
    let y = Number.NEGATIVE_INFINITY;
    let distance = Number.POSITIVE_INFINITY;
    for (const road of candidates) {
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
      const below = groundAt(x, z, grid, key);
      if (Math.abs(below.y - referenceY) < distance && candidates.every(({ block, polygons, suspended }) =>
        !groundContainsPoint(polygons, grid)
        || (suspended && roadHeightOffset(block, cellSize, x, z) - below.y > PAVEMENT_HEIGHT))) return below;
    }
    if (deck) return { surface: roadSurface(deck), y };
    return groundAt(x, z, grid, key);
  };
  const sampleLanding: HeightProfile['sampleLanding'] = (x, z, previousY, nextY) => {
    const grid = { x: x / cellSize, z: z / cellSize };
    const key = gridCoordKey({ x: Math.floor(grid.x + 0.5), z: Math.floor(grid.z + 0.5) });
    const terrain = groundAt(x, z, grid, key);
    let landing: Support | undefined;
    let exposedGround = true;
    for (const { block, polygons, suspended } of roads.get(key) ?? []) {
      if (!groundContainsPoint(polygons, grid)) continue;
      const y = roadHeightOffset(block, cellSize, x, z);
      if (!suspended || y - terrain.y <= PAVEMENT_HEIGHT) exposedGround = false;
      if (nextY <= y && y <= previousY + HEIGHT_EPSILON && (!landing || y >= landing.y)) {
        landing = { surface: roadSurface(block), y };
      }
    }
    return exposedGround && nextY <= terrain.y && (!landing || terrain.y > landing.y) ? terrain : landing;
  };
  return {
    sampleGround,
    sampleLanding,
    offset: (x, z, referenceY) => sampleGround(x, z, referenceY).y,
    ...terrainSurface,
    surfaceContours,
    terrainCells: [...cells.values()].filter((cell) => resolved.has(gridCoordKey(cell))),
    cliffs: cutPolygons.length ? cliffs.flatMap(cliff => clipRoadCutCliff(cliff, cutPolygons)) : cliffs,
    cutRoads,
    cutWalls,
  };
}
