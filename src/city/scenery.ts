import { CARDINAL_DIRECTIONS, getRoadBlockPiece, type BuildingBlockPieceId, type GroundPolygon } from './catalog.js';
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
import { WOODLAND_TREES, woodlandAsset, woodlandBounds } from './woodland.js';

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
  readonly buildingStyle?: BuildingBlockPieceId;
}

export function sceneryTreeTrunkRadius({ height, variant }: SceneryObject): number {
  const [id, radius] = WOODLAND_TREES[variant]!;
  return radius * height / woodlandBounds(id).height;
}

export function sceneryTreeCanopyBase({ height, variant }: SceneryObject): number {
  const [id, , canopyBase] = WOODLAND_TREES[variant]!;
  return canopyBase * height / woodlandBounds(id).height;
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
type ObjectShape = Pick<SceneryObject, 'kind' | 'width' | 'depth' | 'height' | 'solid' | 'buildingStyle'>;

const industrialBuildings = {
  'building-workshop': { width: .80, depth: .53, height: .42 },
  'building-terminal': { width: .87, depth: .57, height: .33 },
  'building-pump': { width: .71, depth: .59, height: .53 },
  'building-fire': { width: .82, depth: .53, height: .74 },
  'building-works': { width: .85, depth: .65, height: .51 },
  'building-signal': { width: .34, depth: .35, height: .76 },
  'building-water': { width: .41, depth: .41, height: .85 },
} satisfies Partial<Record<BuildingBlockPieceId, { width: number; depth: number; height: number }>>;
type IndustrialBuildingStyle = keyof typeof industrialBuildings;

const compactFrontage = ['building-workshop', 'building-terminal', 'building-pump', 'building-fire', 'building-works'] as const;
const wideFrontage = ['building-workshop', 'building-terminal', 'building-works', 'building-fire'] as const;
const production = ['building-works', 'building-works', 'building-workshop', 'building-fire', 'building-pump'] as const;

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

  function prepareObject(
    center: GridCoord, use: SceneryUse, shape: ObjectShape, variant: number, side: Side = SIDES[2],
    level = false, rotation?: number,
  ): (() => void) | undefined {
    const { x, z } = center;
    const { kind, height, solid, buildingStyle } = shape;
    const yaw = rotation ?? Math.atan2(side.x, side.z);
    const cos = Math.abs(Math.cos(yaw));
    const sin = Math.abs(Math.sin(yaw));
    const width = rotation === undefined ? (side.x ? shape.depth : shape.width)
      : shape.width * cos + shape.depth * sin;
    const depth = rotation === undefined ? (side.x ? shape.width : shape.depth)
      : shape.depth * cos + shape.width * sin;
    const footprint = rectangle(center, width, depth);
    const covered = coveredCells(footprint);
    if (covered.some(cell => land.get(gridCoordKey(cell)) !== use
      || groundPolygonsOverlap([footprint], occupied.get(gridCoordKey(cell)) ?? []))) return;
    const terrainHeight = groundHeight(center);
    if (level && covered.some(cell => profile.terrainTriangles(cell.x, cell.z).some(triangle =>
      triangle.some(vertex => Math.abs(vertex.y - terrainHeight) > DISTANCE_TOLERANCE)))) return;
    const y = terrainHeight + (profile.surfaceContours.materialAt(x, z) === 'pavement' ? PAVEMENT_HEIGHT : 0);
    return () => {
      objects.push({
        kind, x: x * cellSize, y, z: z * cellSize, width: width * cellSize, depth: depth * cellSize,
        height: height * cellSize, yaw, variant, solid,
        ...(buildingStyle ? { buildingStyle } : {}),
      });
      if (level) {
        for (const cell of covered) addToCell(occupied, cell, footprint);
      }
    };
  }

  function emit(...args: Parameters<typeof prepareObject>): boolean {
    const place = prepareObject(...args);
    place?.();
    return place !== undefined;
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
    // Sample a continuous field so clearings and groves can cross cell boundaries.
    const x = Math.floor(cell.x / 3), z = Math.floor(cell.z / 3);
    const u = cell.x / 3 - x, v = cell.z / 3 - z;
    const cluster = random({ x, z }, 7) * (1 - u) * (1 - v)
      + random({ x: x + 1, z }, 7) * u * (1 - v)
      + random({ x, z: z + 1 }, 7) * (1 - u) * v
      + random({ x: x + 1, z: z + 1 }, 7) * u * v;
    const trees = Math.max(1, Math.floor(neighbors * 0.27 + cluster * 3 + random(cell, 1)));
    const placed: GridCoord[] = [];
    function plant(center: GridCoord, kind: 'tree' | 'shrub' | 'rock', variant: number,
      scale: number, yaw: number, solid: boolean) {
      const { width, depth, height } = woodlandBounds(woodlandAsset(kind, variant));
      return emit(center, 'woodland', {
        kind, width: width * scale, depth: depth * scale, height: height * scale, solid,
      }, variant, undefined, false, yaw);
    }

    for (let i = 0; i < trees; i += 1) {
      const variant = Math.floor(random(cell, 40 + i) * WOODLAND_TREES.length);
      const scale = 0.27 + random(cell, 50 + i) * 0.21;
      const yaw = random(cell, 70 + i) * Math.PI * 2;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const channel = 100 + 8 * i + 2 * attempt;
        const spread = attempt < 3 ? 0.92 : 0.42;
        const center = plus(cell, { x: random(cell, channel) - 0.5, z: random(cell, channel + 1) - 0.5 }, spread);
        if (placed.some(tree => Math.hypot(center.x - tree.x, center.z - tree.z) < 0.24)) continue;
        if (plant(center, 'tree', variant, scale, yaw, true)) {
          placed.push(center);
          break;
        }
      }
    }
    const detail = plus(cell, { x: random(cell, 60) - 0.5, z: random(cell, 61) - 0.5 }, 0.74);
    const rock = random(cell, 62) < 0.42;
    const big = rock && random(cell, 63) < 0.26;
    const scale = (rock ? (big ? 0.27 : 0.12) : 0.21) + random(cell, 65) * 0.11;
    plant(detail, rock ? 'rock' : 'shrub', detailVariant(cell, 64), scale, random(cell, 66) * Math.PI * 2, big);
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

  const parcelIsServed = (coord: GridCoord, { side, depth }: Access) => {
    const access = industrialAccess.get(gridCoordKey(coord));
    return access?.side === side && access.depth === depth;
  };
  const pickStyle = (cell: GridCoord, styles: readonly IndustrialBuildingStyle[], channel: number) =>
    styles[Math.floor(random(cell, channel) * styles.length)]!;

  function prepareBuilding(
    cell: GridCoord, center: GridCoord, side: Side, kind: 'workshop' | 'warehouse',
    buildingStyle: IndustrialBuildingStyle, widthSpan = 0, depthSpan = 0,
  ) {
    const dimensions = industrialBuildings[buildingStyle];
    return prepareObject(center, 'industrial', {
      kind, buildingStyle, solid: true,
      width: dimensions.width + widthSpan,
      depth: dimensions.depth + depthSpan,
      height: dimensions.height * (0.95 + random(cell, 110) * 0.1),
    }, Math.floor(random(cell, 111) * 0x10000), side, true);
  }

  function pairedBuilding(cell: SceneryCell, access: Access) {
    const { depth, side } = access;
    const lateral = side.x ? { x: 0, z: 1 } : { x: 1, z: 0 };
    const channel = depth === 0 ? 112 : 100;
    const priority = random(cell, channel);
    const across = plus(cell, lateral);
    if (!parcelIsServed(across, access) || (depth === 0 && priority <= 0.46)) return;
    const center = plus(cell, lateral, 0.5);
    const place = depth === 0
      ? prepareBuilding(cell, plus(center, side, 0.06), side, 'workshop', pickStyle(cell, wideFrontage, 113), 1)
      : prepareWarehouse();
    if (place) return { cell, access, lateral, priority, place };

    function prepareWarehouse() {
      const style = pickStyle(cell, production, 101);
      const extended = [cell, across].every(coord =>
        parcelIsServed(plus(coord, side, -1), { side, depth: 2 }));
      const place = extended
        ? prepareBuilding(cell, plus(center, side, -0.5), side, 'warehouse', style, 1, 1)
        : undefined;
      return place ?? prepareBuilding(cell, center, side, 'warehouse', style, 1);
    }
  }

  // Check all candidates against the same terrain and obstacles before placing any of them.
  const pairs = new Map<string, NonNullable<ReturnType<typeof pairedBuilding>>>();
  for (const cell of industrial) {
    const key = gridCoordKey(cell);
    const access = industrialAccess.get(key);
    const candidate = access && access.depth <= 1 ? pairedBuilding(cell, access) : undefined;
    if (candidate) pairs.set(key, candidate);
  }
  for (const { cell, access, lateral, priority, place } of pairs.values()) {
    // Compare only overlapping eligible candidates so an edit cannot shift an entire street.
    const outranked = [-1, 1].some(offset => {
      const neighbor = plus(cell, lateral, offset);
      const other = pairs.get(gridCoordKey(neighbor));
      return other && parcelIsServed(neighbor, access)
        && (other.priority > priority || (other.priority === priority && offset < 0));
    });
    if (!outranked) place();
  }

  // Fill the remaining frontage after placing buildings that span several parcels.
  for (const cell of industrial) {
    const access = industrialAccess.get(gridCoordKey(cell));
    if (!access) continue;
    const { side, depth } = access;
    if (depth === 0) {
      prepareBuilding(cell, plus(cell, side, 0.06), side, 'workshop', pickStyle(cell, compactFrontage, 102))?.();
    } else if (depth === 1 && random(cell, 114) < .44 &&
        parcelIsServed(plus(cell, side, -1), { side, depth: 2 })) {
      prepareBuilding(cell, plus(cell, side, -0.5), side, 'warehouse', pickStyle(cell, production, 115), 0, 1)?.();
    }
  }
  for (const cell of industrial) {
    const access = industrialAccess.get(gridCoordKey(cell));
    if (access && access.depth >= 2 && random(cell, 116) < .16) {
      prepareBuilding(cell, cell, access.side, 'warehouse',
        pickStyle(cell, ['building-signal', 'building-water'], 117))?.();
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
