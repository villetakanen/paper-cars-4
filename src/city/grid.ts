import {
  BLOCK_ROTATIONS,
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  getRoadBlockPiece,
  isDrivableRoadBlockPieceId,
  isRoadBlockPieceId,
  type BlockRotation,
  type CardinalDirection,
  type RoadBlockPieceId,
} from './catalog.js';
import {
  copyBlockHeight, HEIGHT_STEP, isValidBlockHeight, ROAD_CLEARANCE_STEPS, roadClearanceCriticalPoints,
  roadHeightOffset, sameBlockHeight,
  type BlockHeight,
} from './elevation.js';
import {
  getPlacedGroundPolygons,
  getPlacedRoadOpenings,
  getPlacedRoadSurface,
  groundContainsPoint,
  groundPolygonsOverlap,
  intersectGroundPolygons,
  isSingleCellFootprint,
  rotateCardinalDirection,
  sameOpeningSegment,
} from './footprints.js';
import type { TerrainTile } from './terrain.js';

export {
  getPlacedGroundPolygons,
  getPlacedRoadOpenings,
  getPlacedRoadSurface,
  rotateCardinalDirection,
  rotateLocalPointXZ,
} from './footprints.js';

const GANTRY_PIECE_ID: RoadBlockPieceId = 'overhead-lights';

export interface GridCoord {
  readonly x: number;
  readonly z: number;
}

export interface PlacedRoadBlock extends GridCoord, BlockHeight {
  readonly pieceId: RoadBlockPieceId;
  readonly rotation: BlockRotation;
}

export interface WorldPoint3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BlockWorldTransform {
  readonly position: WorldPoint3D;
  /** Right-handed rotation around `+Y` in radians (`Object3D.rotation.y`). */
  readonly yawRadians: number;
  readonly scale: 1;
}

export interface GridBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly width: number;
  readonly depth: number;
}

export interface DisconnectedRoadOpening {
  readonly coord: GridCoord;
  readonly direction: CardinalDirection;
}

export interface RoadNetworkConnectivityResult {
  readonly valid: boolean;
  readonly drivableCellCount: number;
  readonly componentCount: number;
  readonly disconnectedOpenings: readonly DisconnectedRoadOpening[];
}

export function gridCoordKey(coord: GridCoord): string {
  return `${coord.x},${coord.z}`;
}

export function sameGridCoord(a: GridCoord, b: GridCoord): boolean {
  return a.x === b.x && a.z === b.z;
}

export function isIntegerGridCoord(coord: GridCoord): boolean {
  return (
    typeof coord === 'object' &&
    coord !== null &&
    typeof coord.x === 'number' &&
    typeof coord.z === 'number' &&
    Number.isInteger(coord.x) &&
    Number.isInteger(coord.z)
  );
}

export function normalizeGridCoord(coord: GridCoord): GridCoord {
  return {
    x: Object.is(coord.x, -0) ? 0 : coord.x,
    z: Object.is(coord.z, -0) ? 0 : coord.z,
  };
}

export function isValidBlockRotation(value: number): value is BlockRotation {
  return (BLOCK_ROTATIONS as readonly number[]).includes(value);
}

export function normalizeBlockRotation(degrees: number): BlockRotation {
  const normalized = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
  if (isValidBlockRotation(normalized)) {
    return normalized;
  }
  return 0;
}

/**
 * Converts clockwise top-down degrees (`0 | 90 | 180 | 270`) into right-handed
 * glTF / Three.js `+Y` yaw radians (`x' = x*cos(yaw) + z*sin(yaw)`, `z' = -x*sin(yaw) + z*cos(yaw)`).
 */
export function rotationToYawRadians(rotation: BlockRotation): number {
  return rotation === 0 ? 0 : -(rotation * Math.PI) / 180;
}

export function oppositeCardinalDirection(direction: CardinalDirection): CardinalDirection {
  switch (direction) {
    case 'north':
      return 'south';
    case 'east':
      return 'west';
    case 'south':
      return 'north';
    case 'west':
      return 'east';
  }
}

export function stepGridCoord(coord: GridCoord, direction: CardinalDirection): GridCoord {
  switch (direction) {
    case 'north':
      return { x: coord.x, z: coord.z - 1 };
    case 'east':
      return { x: coord.x + 1, z: coord.z };
    case 'south':
      return { x: coord.x, z: coord.z + 1 };
    case 'west':
      return { x: coord.x - 1, z: coord.z };
  }
}

export function getPlacedBlockConnections(block: PlacedRoadBlock): readonly CardinalDirection[] {
  const piece = getRoadBlockPiece(block.pieceId);
  if (!piece) {
    return [];
  }
  return piece.connections.map((direction) => rotateCardinalDirection(direction, block.rotation));
}

export function gridCoordToWorldPosition(
  coord: GridCoord,
  cellSize: number = GRID_CELL_SIZE,
  y: number = 0,
): WorldPoint3D {
  const worldX = coord.x * cellSize;
  const worldZ = coord.z * cellSize;
  return {
    x: Object.is(worldX, -0) ? 0 : worldX,
    y: Object.is(y, -0) ? 0 : y,
    z: Object.is(worldZ, -0) ? 0 : worldZ,
  };
}

/** Grid anchor and yaw only. Rendering applies any raw-model seating offsets separately. */
export function getBlockWorldTransform(
  block: Pick<PlacedRoadBlock, 'x' | 'z' | 'rotation'>,
  cellSize: number = GRID_CELL_SIZE,
): BlockWorldTransform {
  return {
    position: gridCoordToWorldPosition(block, cellSize, 0),
    yawRadians: rotationToYawRadians(block.rotation),
    scale: 1,
  };
}

export function getBlockAt(
  blocks: readonly PlacedRoadBlock[],
  coord: GridCoord,
): PlacedRoadBlock | undefined {
  // This is an anchor lookup, not a hit test. Prefer the piece beneath a co-anchored gantry.
  let gantry: PlacedRoadBlock | undefined;
  for (const block of blocks) {
    if (!sameGridCoord(block, coord)) continue;
    if (block.pieceId !== GANTRY_PIECE_ID) return block;
    gantry ??= block;
  }
  return gantry;
}

/** Finds the owner of occupied ground at a (possibly fractional) world grid point. */
export function getGroundBlockAt(
  blocks: readonly PlacedRoadBlock[],
  point: GridCoord,
  elevation?: number,
): PlacedRoadBlock | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return undefined;
  const snapped = { x: Math.round(point.x), z: Math.round(point.z) };
  let owner: PlacedRoadBlock | undefined;
  for (const block of blocks) {
    if (elevation !== undefined && (block.elevation ?? 0) !== elevation) continue;
    if (!groundContainsPoint(getPlacedGroundPolygons(block), point)) continue;
    // At a shared boundary prefer the block anchored at the snapped cell.
    if (sameGridCoord(block, snapped)) return block;
    owner ??= block;
  }
  return owner;
}

/** Collects drivable road blocks (optionally at one elevation step) whose road surface contains a grid point. */
export function getRoadBlocksCoveringPoint(
  blocks: readonly PlacedRoadBlock[],
  point: GridCoord,
  elevation?: number,
): PlacedRoadBlock[] {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return [];
  const matches: PlacedRoadBlock[] = [];
  for (const block of blocks) {
    if (!isDrivableBlock(block)) continue;
    if (elevation !== undefined && (block.elevation ?? 0) !== elevation) continue;
    const surface = getPlacedRoadSurface(block);
    if (surface && groundContainsPoint(surface.polygons, point)) matches.push(block);
  }
  return matches;
}

export function isDrivableBlock(block: PlacedRoadBlock | undefined): boolean {
  if (!block) {
    return false;
  }
  const piece = getRoadBlockPiece(block.pieceId);
  return Boolean(piece?.drivable);
}

export function isOccupiedRoadCell(
  blocks: readonly PlacedRoadBlock[],
  coord: GridCoord,
): boolean {
  return isDrivableBlock(getBlockAt(blocks, coord));
}

export function canPlaceRoadBlockAt(
  blocks: readonly PlacedRoadBlock[],
  pieceId: string,
  coord: GridCoord,
): boolean {
  return isDrivableRoadBlockPieceId(pieceId) &&
    planBlockPlacement(blocks, pieceId, coord, DEFAULT_BLOCK_ROTATION, null) !== null;
}

export function placeRoadBlockAt(
  blocks: readonly PlacedRoadBlock[],
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
): readonly PlacedRoadBlock[] | undefined {
  return isDrivableRoadBlockPieceId(pieceId)
    ? placeBlockAt(blocks, pieceId, coord, DEFAULT_BLOCK_ROTATION, null)
    : undefined;
}

export function canPlaceBlockAt(
  pieceId: string,
  coord: GridCoord,
  rotation: number = DEFAULT_BLOCK_ROTATION,
): boolean {
  return (
    isIntegerGridCoord(coord) &&
    typeof pieceId === 'string' &&
    isRoadBlockPieceId(pieceId) &&
    typeof rotation === 'number' &&
    isValidBlockRotation(rotation)
  );
}

export interface BlockPlacementPlan {
  readonly candidate: PlacedRoadBlock;
  readonly target?: PlacedRoadBlock;
  readonly neighbours?: readonly { readonly target: PlacedRoadBlock; readonly candidate: PlacedRoadBlock }[];
  readonly removed?: readonly PlacedRoadBlock[];
  readonly terrain?: readonly TerrainTile[];
}

export function findMatchingBlock(blocks: readonly PlacedRoadBlock[], target: PlacedRoadBlock): PlacedRoadBlock | undefined {
  return blocks.find((block) => sameGridCoord(block, target) &&
    block.pieceId === target.pieceId && block.rotation === target.rotation && sameBlockHeight(block, target));
}

/** Separate road elevations may share a footprint. Scenery still uses the existing occupancy rules. */
export function sharesPlacementLayer(a: PlacedRoadBlock, b: PlacedRoadBlock): boolean {
  return (a.elevation ?? 0) === (b.elevation ?? 0) || !isDrivableBlock(a) || !isDrivableBlock(b);
}

export function blockOverlapReason(a: PlacedRoadBlock, b: PlacedRoadBlock): string | undefined {
  if (sharesPlacementLayer(a, b) || getRoadBlockPiece(a.pieceId)?.roadShape === 'jump'
    || getRoadBlockPiece(b.pieceId)?.roadShape === 'jump') {
    return groundPolygonsOverlap(getPlacedGroundPolygons(a), getPlacedGroundPolygons(b))
      ? `Space occupied by ${getRoadBlockPiece(b.pieceId)?.label ?? 'another piece'}.` : undefined;
  }
  const aSurface = getPlacedRoadSurface(a);
  const bSurface = getPlacedRoadSurface(b);
  if (!aSurface || !bSurface) return undefined;
  const aLow = a.elevation ?? 0;
  const bLow = b.elevation ?? 0;
  if (aLow - (b.slope?.highElevation ?? bLow) >= ROAD_CLEARANCE_STEPS
    || bLow - (a.slope?.highElevation ?? aLow) >= ROAD_CLEARANCE_STEPS) return undefined;
  const minClearance = ROAD_CLEARANCE_STEPS * HEIGHT_STEP - 1e-8;
  for (const aPolygon of aSurface.polygons) {
    for (const bPolygon of bSurface.polygons) {
      const intersection = intersectGroundPolygons(aPolygon, bPolygon);
      if (!intersection.length) continue;
      const gapAt = (x: number, z: number) => roadHeightOffset(a, 1, x, z) - roadHeightOffset(b, 1, x, z);
      const gaps = intersection.flatMap((start, index) => {
        const end = intersection[(index + 1) % intersection.length]!;
        return [gapAt(...start), ...roadClearanceCriticalPoints(a, b, start, end).map(t =>
          gapAt(start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t))];
      });
      // Height differences of these planes and angular bend grades reach
      // their extrema on the boundary. The sign rules out intersecting ramps.
      if (Math.min(...gaps) < minClearance && Math.max(...gaps) > -minClearance) {
        return 'Crossing roads need at least four steps of clearance throughout the overlap.';
      }
    }
  }
  return undefined;
}

/**
 * Validates the footprint and records any scenery displaced by a road.
 * `null` disables a targeted swap; `undefined` infers a single-cell swap only.
 * A gantry placement is always add-only, regardless of what lies beneath its beam.
 */
export function planBlockPlacement(
  blocks: readonly PlacedRoadBlock[],
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
  rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
  replace?: PlacedRoadBlock | null,
  height?: BlockHeight,
): BlockPlacementPlan | null {
  if (!canPlaceBlockAt(pieceId, coord, rotation)) return null;
  const drivable = isDrivableRoadBlockPieceId(pieceId);
  const candidateHeight = height === undefined
    ? { elevation: replace?.elevation, slope: drivable ? replace?.slope : undefined }
    : height;
  if (!isValidBlockHeight(candidateHeight, drivable)) return null;
  const candidate: PlacedRoadBlock = {
    ...normalizeGridCoord(coord), pieceId, rotation, ...copyBlockHeight(candidateHeight),
  };

  let target: PlacedRoadBlock | undefined;
  if (replace) {
    if (pieceId === GANTRY_PIECE_ID) return null;
    target = findMatchingBlock(blocks, replace);
    if (!target) return null;
  } else if (replace === undefined && pieceId !== GANTRY_PIECE_ID && isSingleCellFootprint(candidate)) {
    const owner = getGroundBlockAt(blocks, coord, candidate.elevation ?? 0);
    if (owner && sameGridCoord(owner, coord) && isSingleCellFootprint(owner)) target = owner;
  }

  if (target && !drivable && isDrivableBlock(target)) return null;
  if (target && drivable && !isDrivableBlock(target)) target = undefined;

  const removed: PlacedRoadBlock[] = [];
  for (const block of blocks) {
    if (block === target || !blockOverlapReason(candidate, block)) continue;
    if (!drivable || isDrivableBlock(block)) return null;
    removed.push(block);
  }
  return { candidate, ...(target ? { target } : {}), ...(removed.length ? { removed } : {}) };
}

export function copyNormalizedBlock(block: PlacedRoadBlock): PlacedRoadBlock {
  return {
    ...normalizeGridCoord(block), pieceId: block.pieceId, rotation: block.rotation, ...copyBlockHeight(block),
  };
}

/** Commits the same edit validated by {@link planBlockPlacement}, without mutating the input. */
export function placeBlockAt(
  blocks: readonly PlacedRoadBlock[],
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
  rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
  replace?: PlacedRoadBlock | null,
  height?: BlockHeight,
): readonly PlacedRoadBlock[] | undefined {
  const plan = planBlockPlacement(blocks, pieceId, coord, rotation, replace, height);
  return plan ? applyBlockPlacementPlan(blocks, plan) : undefined;
}

/** Apply an already validated placement against the layout it was planned for. */
export function applyBlockPlacementPlan(
  blocks: readonly PlacedRoadBlock[],
  plan: BlockPlacementPlan,
): readonly PlacedRoadBlock[] | undefined {
  const { candidate, target, neighbours = [], removed = [] } = plan;
  if (!isDrivableBlock(candidate) && (removed.length || isDrivableBlock(target))) return undefined;
  const replacements = new Map<PlacedRoadBlock, PlacedRoadBlock>();
  const swaps = target ? [{ target, candidate }, ...neighbours] : neighbours;
  for (const swap of swaps) {
    const original = findMatchingBlock(blocks, swap.target);
    if (!original || replacements.has(original)) return undefined;
    replacements.set(original, swap.candidate);
  }
  const displaced = new Set<PlacedRoadBlock>();
  for (const piece of removed) {
    const original = findMatchingBlock(blocks, piece);
    if (!original || replacements.has(original) || isDrivableBlock(original)) return undefined;
    displaced.add(original);
  }
  const nextBlocks = blocks.filter(block => !displaced.has(block))
    .map(block => copyNormalizedBlock(replacements.get(block) ?? block));
  if (!target) nextBlocks.push(copyNormalizedBlock(candidate));
  return nextBlocks;
}

/** Removes a resolved piece, or the ground owner at a legacy integer cell centre. */
export function eraseBlockAt(
  blocks: readonly PlacedRoadBlock[],
  target: GridCoord | PlacedRoadBlock,
): readonly PlacedRoadBlock[] | undefined {
  if (!isIntegerGridCoord(target)) return undefined;
  const block = 'pieceId' in target ? findMatchingBlock(blocks, target) : getGroundBlockAt(blocks, target, 0);
  return block ? blocks.filter((other) => other !== block).map(copyNormalizedBlock) : undefined;
}

export function getGridBounds(blocks: readonly GridCoord[]): GridBounds | null {
  if (blocks.length === 0) {
    return null;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const block of blocks) {
    if (block.x < minX) minX = block.x;
    if (block.x > maxX) maxX = block.x;
    if (block.z < minZ) minZ = block.z;
    if (block.z > maxZ) maxZ = block.z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX + 1,
    depth: maxZ - minZ + 1,
  };
}

/**
 * Reports unmatched road mouths and counts components by matching transformed segments.
 * This is a network diagnostic, not a requirement for placing a piece or a race marker.
 */
export function validateRoadNetworkConnectivity(
  blocks: readonly PlacedRoadBlock[],
): RoadNetworkConnectivityResult {
  const roads = blocks.filter(isDrivableBlock).map((block) => ({
    block,
    openings: getPlacedRoadOpenings(block),
    neighbors: new Set<number>(),
  }));
  const disconnectedOpenings: DisconnectedRoadOpening[] = [];

  for (const [index, { block, openings, neighbors }] of roads.entries()) {
    for (const opening of openings) {
      const opposite = oppositeCardinalDirection(opening.direction);
      let matched = false;
      for (const [otherIndex, other] of roads.entries()) {
        if (index === otherIndex) continue;
        if (other.openings.some((mouth) => mouth.direction === opposite && sameOpeningSegment(opening, mouth)
          && [opening.from, opening.to].every(([x, z]) =>
            Math.abs(roadHeightOffset(block, 1, x, z) - roadHeightOffset(other.block, 1, x, z)) < 1e-8))) {
          neighbors.add(otherIndex);
          matched = true;
        }
      }
      if (!matched) {
        disconnectedOpenings.push({ coord: { x: block.x, z: block.z }, direction: opening.direction });
      }
    }
  }

  const visited = new Set<number>();
  let componentCount = 0;
  for (const start of roads.keys()) {
    if (visited.has(start)) continue;
    componentCount += 1;
    const pending = [start];
    visited.add(start);
    while (pending.length > 0) {
      for (const next of roads[pending.pop()!]!.neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          pending.push(next);
        }
      }
    }
  }

  return {
    valid: roads.length > 0 && disconnectedOpenings.length === 0 && componentCount === 1,
    drivableCellCount: roads.length,
    componentCount,
    disconnectedOpenings,
  };
}
