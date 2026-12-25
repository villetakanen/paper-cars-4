import { CARDINAL_DIRECTIONS, getRoadBlockPiece, type GroundPolygon } from './catalog.js';
import { roadHeightOffset } from './elevation.js';
import {
  cellOverlaps, getPlacedGroundPolygons, getPlacedRoadOpenings, getPlacedRoadSurface,
  groundContainsPoint, groundPolygonsOverlap,
} from './footprints.js';
import {
  gridCoordKey, isDrivableBlock, isIntegerGridCoord, normalizeGridCoord, sameGridCoord,
  type GridCoord, type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile, PAVEMENT_HEIGHT } from './profile.js';
import { TERRAIN_PAINTS } from './terrain.js';

export type SceneryUse = 'woodland' | 'industrial';
export type SceneryTool = SceneryUse | 'clear-scenery';
export type SceneryCell = GridCoord & { readonly use: SceneryUse };

export interface SceneryObject extends GridCoord {
  readonly kind: 'tree' | 'shrub' | 'rock' | 'workshop' | 'warehouse' | 'crate' | 'gravel' | 'fence';
  readonly y: number;
  /** World-aligned dimensions after applying yaw. */
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** The object's local +Z faces this direction under a Three.js Y rotation. */
  readonly yaw: number;
  readonly variant: number;
  readonly solid: boolean;
}

export function sceneryTreeTrunkRadius({ width, depth }: SceneryObject): number {
  return Math.min(width, depth) * 0.14;
}

export function sceneryTreeCanopyBase({ height, variant }: SceneryObject): number {
  return height * (variant === 3 ? 0.19 : 0.395);
}

const DEFAULT_SEED = 0;
const DISTANCE_TOLERANCE = 1e-8;
const FRONTAGE_TOLERANCE = 0.035;
const MAX_YARD_DEPTH = 4;
const SIDES = [
  { x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 },
] as const;
type Side = typeof SIDES[number];

const compareCells = (a: GridCoord, b: GridCoord) => a.z - b.z || a.x - b.x;
const plus = (a: GridCoord, b: GridCoord, n = 1): GridCoord => ({ x: a.x + b.x * n, z: a.z + b.z * n });

export function isSceneryUse(value: unknown): value is SceneryUse {
  return value === 'woodland' || value === 'industrial';
}

export function sameScenery(a: readonly SceneryCell[] = [], b: readonly SceneryCell[] = []): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const uses = new Map(a.map(cell => [gridCoordKey(cell), cell.use]));
  return b.every(cell => uses.get(gridCoordKey(cell)) === cell.use);
}

export function sceneryBlocked(city: CityDefinition, coord: GridCoord): boolean {
  return city.blocks.some(block => isDrivableBlock(block)
    && (sameGridCoord(block, coord) || cellOverlaps(getPlacedGroundPolygons(block), coord)));
}

export function paintScenery(city: CityDefinition, coord: GridCoord, tool: SceneryTool): CityDefinition {
  if (!isIntegerGridCoord(coord) || !Number.isSafeInteger(coord.x) || !Number.isSafeInteger(coord.z)
    || (!isSceneryUse(tool) && tool !== 'clear-scenery') || sceneryBlocked(city, coord)) return city;
  const old = city.scenery?.find(cell => sameGridCoord(cell, coord));
  if (tool === (old?.use ?? 'clear-scenery')) return city;
  const scenery = (city.scenery ?? []).filter(cell => cell !== old);
  if (tool !== 'clear-scenery') scenery.push({ ...normalizeGridCoord(coord), use: tool });
  return { ...city, scenery: scenery.sort(compareCells), scenerySeed: city.scenerySeed ?? DEFAULT_SEED };
}

function randomAt(seed: number, { x, z }: GridCoord, channel: number): number {
  // Fold high and low bits so far-flung coordinates still have distinct layouts.
  const fold = (value: number) => value ^ Math.imul(Math.floor(value / 0x100000000), 0x9e3779b9);
  let bits = Math.imul(fold(x), 0x9e3779b1) ^ Math.imul(fold(z), 0x85ebca77)
    ^ Math.imul(fold(seed), 0xc2b2ae3d) ^ Math.imul(channel, 0x27d4eb2d);
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 0x100000000;
}

function rectangle({ x, z }: GridCoord, width: number, depth: number): GroundPolygon {
  return [
    [x - width / 2, z - depth / 2], [x + width / 2, z - depth / 2],
    [x + width / 2, z + depth / 2], [x - width / 2, z + depth / 2],
  ];
}

function coveredCells(polygon: GroundPolygon): GridCoord[] {
  const xs = polygon.map(([x]) => x);
  const zs = polygon.map(([, z]) => z);
  const minX = Math.floor(Math.min(...xs) + 0.5 + DISTANCE_TOLERANCE);
  const maxX = Math.ceil(Math.max(...xs) - 0.5 - DISTANCE_TOLERANCE);
  const minZ = Math.floor(Math.min(...zs) + 0.5 + DISTANCE_TOLERANCE);
  const maxZ = Math.ceil(Math.max(...zs) - 0.5 - DISTANCE_TOLERANCE);
  const cells: GridCoord[] = [];
  for (let dz = 0; dz <= maxZ - minZ; dz += 1) {
    for (let dx = 0; dx <= maxX - minX; dx += 1) cells.push({ x: minX + dx, z: minZ + dz });
  }
  return cells;
}

function addToCell<T>(index: Map<string, T[]>, cell: GridCoord, value: T): void {
  const key = gridCoordKey(cell);
  const items = index.get(key);
  if (items) items.push(value);
  else index.set(key, [value]);
}

function indexObstacles(blocks: readonly PlacedRoadBlock[]) {
  const roads = new Map<string, PlacedRoadBlock[]>();
  const occupied = new Map<string, GroundPolygon[]>();
  const addObstacle = (polygon: GroundPolygon) => {
    for (const cell of coveredCells(polygon)) addToCell(occupied, cell, polygon);
  };
  for (const block of blocks) {
    const footprint = getPlacedGroundPolygons(block);
    if (getRoadBlockPiece(block.pieceId)?.graphicRole !== 'ground' || isDrivableBlock(block)) {
      footprint.forEach(addObstacle);
    }
    if (!isDrivableBlock(block)) continue;
    const cells = new Map<string, GridCoord>([[gridCoordKey(block), block]]);
    for (const polygon of footprint) {
      for (const cell of coveredCells(polygon)) {
        if (cellOverlaps([polygon], cell)) cells.set(gridCoordKey(cell), cell);
      }
    }
    for (const cell of cells.values()) addToCell(roads, cell, block);

    // Keep an open verge at mouths where a route can continue into exposed ground.
    for (const { from: [x, z], to: [tx, tz], direction } of getPlacedRoadOpenings(block)) {
      const along = SIDES[CARDINAL_DIRECTIONS.indexOf(direction)]!;
      const center = { x: (x + tx) / 2 + along.x * 0.16, z: (z + tz) / 2 + along.z * 0.16 };
      addObstacle(rectangle(center, Math.abs(tx - x) + Math.abs(along.x) * 0.32,
        Math.abs(tz - z) + Math.abs(along.z) * 0.32));
    }
  }
  return { occupied, roads };
}

type Access = { readonly side: Side; readonly depth: number };
type ObjectShape = Pick<SceneryObject, 'kind' | 'width' | 'depth' | 'height' | 'solid'>;

/** Generates from saved inputs in grid space, then returns descriptors in world space. */
export function generateScenery(city: CityDefinition): readonly SceneryObject[] {
  if (!city.scenery?.length) return [];
  const { cellSize } = city;
  const { occupied, roads } = indexObstacles(city.blocks);
  const cells = city.scenery.filter(cell => !roads.has(gridCoordKey(cell))).sort(compareCells);
  const land = new Map(cells.map(cell => [gridCoordKey(cell), cell.use]));
  const profile = createHeightProfile(city);
  const objects: SceneryObject[] = [];
  const industrial = cells.filter(cell => cell.use === 'industrial');
  const industrialAccess = new Map<string, Access>();
  const random = (cell: GridCoord, channel: number) => randomAt(city.scenerySeed ?? DEFAULT_SEED, cell, channel);
  const groundHeight = ({ x, z }: GridCoord) => profile.terrainOffset(x * cellSize, z * cellSize);

  function emit(
    center: GridCoord, use: SceneryUse, shape: ObjectShape, variant: number, side: Side = SIDES[2],
    level = false,
  ): boolean {
    const { x, z } = center;
    const { kind, height, solid } = shape;
    const width = side.x ? shape.depth : shape.width;
    const depth = side.x ? shape.width : shape.depth;
    const footprint = rectangle(center, width, depth);
    const covered = coveredCells(footprint);
    if (covered.some(cell => land.get(gridCoordKey(cell)) !== use
      || groundPolygonsOverlap([footprint], occupied.get(gridCoordKey(cell)) ?? []))) return false;
    const terrainHeight = groundHeight(center);
    if (level && covered.some(cell => profile.terrainTriangles(cell.x, cell.z).some(triangle =>
      triangle.some(vertex => Math.abs(vertex.y - terrainHeight) > DISTANCE_TOLERANCE)))) return false;
    const y = terrainHeight + (profile.surfaceContours.materialAt(x, z) === 'pavement' ? PAVEMENT_HEIGHT : 0);
    objects.push({
      kind, x: x * cellSize, y, z: z * cellSize, width: width * cellSize, depth: depth * cellSize,
      height: height * cellSize, yaw: Math.atan2(side.x, side.z), variant, solid,
    });
    if (level) {
      for (const cell of covered) addToCell(occupied, cell, footprint);
    }
    return true;
  }

  function detailVariant(cell: SceneryCell, channel: number): number {
    const material = (coord: GridCoord) => TERRAIN_PAINTS.indexOf(profile.surfaceContours.materialAt(coord.x, coord.z));
    const surrounding = SIDES.map(side => plus(cell, side))
      .filter(neighbor => !land.has(gridCoordKey(neighbor)) && !roads.has(gridCoordKey(neighbor)));
    const paint = Math.min(material(cell), ...surrounding.map(material));
    return paint + TERRAIN_PAINTS.length * Math.floor(random(cell, channel) * 4);
  }

  function woodland(cell: SceneryCell) {
    const neighbors = SIDES.filter(side => land.get(gridCoordKey(plus(cell, side))) === 'woodland').length;
    // A slowly changing cluster density plus per-cell gaps breaks up the tile rhythm.
    const cluster = randomAt(city.scenerySeed ?? DEFAULT_SEED, {
      x: Math.floor(cell.x / 3), z: Math.floor(cell.z / 3),
    }, 7);
    const trees = 1 + Math.floor(neighbors * 0.35 + cluster * 1.5 + random(cell, 1));
    const first = Math.floor(random(cell, 2) * 4);
    for (let i = 0; i < trees; i += 1) {
      const quadrant = (first + i) % 4;
      const width = 0.20 + random(cell, 10 + i) * 0.13;
      const x = cell.x + (quadrant % 2 ? 0.20 : -0.20) + (random(cell, 20 + i) - 0.5) * 0.29;
      const z = cell.z + (quadrant >= 2 ? 0.20 : -0.20) + (random(cell, 30 + i) - 0.5) * 0.29;
      const variant = Math.floor(random(cell, 40 + i) * 4);
      emit({ x, z }, 'woodland', {
        kind: 'tree', width, depth: width, height: 0.36 + random(cell, 50 + i) * 0.39, solid: true,
      }, variant);
    }
    const detail = plus(cell, { x: random(cell, 60) - 0.5, z: random(cell, 61) - 0.5 }, 0.74);
    const rock = random(cell, 62) < 0.47;
    const big = rock && random(cell, 63) < 0.26;
    emit(detail, 'woodland', {
      kind: rock ? 'rock' : 'shrub', width: big ? 0.19 : 0.12, depth: big ? 0.16 : 0.11,
      height: big ? 0.12 : 0.08, solid: big,
    }, detailVariant(cell, 64));
  }

  function frontage(cell: SceneryCell): Side | undefined {
    return SIDES.find(side => {
      const nearRoads = roads.get(gridCoordKey(plus(cell, side))) ?? [];
      return nearRoads.some(block => {
        const surface = getPlacedRoadSurface(block);
        if (!surface) return false;
        // Look from the painted edge into the neighboring street. A raised deck
        // cannot provide access just because its plan overlaps the next cell.
        const lateral = { x: side.z, z: -side.x };
        return [-0.28, 0, 0.28].some(across => {
          const edge = plus(plus(cell, side, 0.49), lateral, across);
          return [0.55, 0.7, 0.85, 1].some(distance => {
            const point = plus(plus(cell, side, distance), lateral, across);
            if (!groundContainsPoint(surface.polygons, point)) return false;
            const y = roadHeightOffset(block, cellSize, point.x * cellSize, point.z * cellSize);
            return Math.abs(y - groundHeight(point)) <= FRONTAGE_TOLERANCE
              && Math.abs(y - groundHeight(edge)) <= FRONTAGE_TOLERANCE;
          });
        });
      });
    });
  }

  // Limit developed yards to the land near a street, so a change at the
  // frontage cannot reorganize distant parcels.
  const queue: SceneryCell[] = [];
  for (const cell of industrial) {
    const side = frontage(cell);
    if (side) {
      queue.push(cell);
      industrialAccess.set(gridCoordKey(cell), { side, depth: 0 });
    }
  }
  for (let i = 0; i < queue.length; i += 1) {
    const cell = queue[i]!;
    const { side, depth } = industrialAccess.get(gridCoordKey(cell))!;
    if (depth >= MAX_YARD_DEPTH) continue;
    for (const direction of SIDES) {
      const next = plus(cell, direction);
      const key = gridCoordKey(next);
      if (land.get(key) !== 'industrial' || industrialAccess.has(key)) continue;
      const edgeA = plus(cell, direction, 0.49);
      const edgeB = plus(cell, direction, 0.51);
      if (Math.abs(groundHeight(edgeA) - groundHeight(edgeB)) > FRONTAGE_TOLERANCE) continue;
      industrialAccess.set(key, { side, depth: depth + 1 });
      queue.push({ ...next, use: 'industrial' });
    }
  }

  function warehouse(cell: SceneryCell, side: Side) {
    // Candidate pairs run along the street. Local priorities prevent adding a
    // cell at one end of a district from rearranging the whole row.
    const lateral = side.x ? { x: 0, z: 1 } : { x: 1, z: 0 };
    const fits = (start: GridCoord) => [start, plus(start, lateral)].every(coord => {
      const access = industrialAccess.get(gridCoordKey(coord));
      return access?.depth === 1 && access.side === side;
    });
    if (!fits(cell)) return;
    const priority = random(cell, 100);
    if ([-1, 1].some(n => {
      const neighbor = plus(cell, lateral, n);
      const other = random(neighbor, 100);
      return fits(neighbor) && (other > priority || (other === priority && n < 0));
    })) return;
    const center = plus(cell, lateral, 0.5);
    const variant = Math.floor(random(cell, 101) * 4);
    const shape = { kind: 'warehouse', width: 1.74, height: 0.54, solid: true } as const;
    const extended = [cell, plus(cell, lateral)].every(coord => {
      const access = industrialAccess.get(gridCoordKey(plus(coord, side, -1)));
      return access?.depth === 2 && access.side === side;
    });
    if (extended && emit(plus(center, side, -0.5), 'industrial', { ...shape, depth: 1.62 }, variant, side, true)) return;
    emit(center, 'industrial', { ...shape, depth: 0.76 }, variant, side, true);
  }

  for (const cell of industrial) {
    const access = industrialAccess.get(gridCoordKey(cell));
    if (access?.depth === 0) {
      emit(plus(cell, access.side, 0.06), 'industrial', {
        kind: 'workshop', width: 0.68, depth: 0.46, height: 0.36, solid: true,
      }, Math.floor(random(cell, 102) * 4), access.side, true);
    } else if (access?.depth === 1) {
      warehouse(cell, access.side);
    }
  }

  for (const cell of cells) {
    if (cell.use === 'woodland') {
      woodland(cell);
      continue;
    }
    const access = industrialAccess.get(gridCoordKey(cell));
    const variant = detailVariant(cell, 103);
    const side = access?.side ?? SIDES[2];
    const center = access?.depth === 0 ? plus(cell, side, -0.34) : cell;
    emit(center, 'industrial', {
      kind: 'gravel', width: 0.68, depth: access?.depth === 0 ? 0.20 : 0.68, height: 0.008, solid: false,
    }, variant, side);
    const scatter = random(cell, 104);
    if (scatter < (access ? 0.67 : 0.35)) {
      emit(plus(center, { x: side.z, z: -side.x }, (random(cell, 105) - 0.5) * 0.42), 'industrial', {
        kind: 'crate', width: 0.18, depth: 0.13, height: 0.10, solid: true,
      }, variant, side);
    } else if (scatter > 0.77) {
      const edge = SIDES.find(neighbor => !land.has(gridCoordKey(plus(cell, neighbor)))
        && !roads.has(gridCoordKey(plus(cell, neighbor))));
      if (edge) emit(plus(cell, edge, 0.41), 'industrial', {
        kind: 'fence', width: 0.50, depth: 0.035, height: 0.11, solid: false,
      }, variant, edge);
    }
  }

  return objects;
}
