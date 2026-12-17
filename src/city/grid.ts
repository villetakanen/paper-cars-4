import {
  BLOCK_ROTATIONS,
  CARDINAL_DIRECTIONS,
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  getRoadBlockPiece,
  isDrivableRoadBlockPieceId,
  isRoadBlockPieceId,
  type BlockRotation,
  type CardinalDirection,
  type RoadBlockPieceId,
} from './catalog.js';

export interface GridCoord {
  readonly x: number;
  readonly z: number;
}

export interface PlacedRoadBlock extends GridCoord {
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

export function rotateLocalPointXZ(
  point: { readonly x: number; readonly z: number },
  rotation: BlockRotation,
): { readonly x: number; readonly z: number } {
  const { x, z } = point;
  // Use exact axis swaps/sign flips to keep quarter-turned bounds exact.
  switch (rotation) {
    case 0: return normalizeGridCoord({ x, z });
    case 90: return normalizeGridCoord({ x: -z, z: x });
    case 180: return normalizeGridCoord({ x: -x, z: -z });
    case 270: return normalizeGridCoord({ x: z, z: -x });
  }
}

export function rotateCardinalDirection(
  direction: CardinalDirection,
  rotation: BlockRotation,
): CardinalDirection {
  const index = CARDINAL_DIRECTIONS.indexOf(direction);
  const steps = rotation / 90;
  return CARDINAL_DIRECTIONS[(index + steps) % 4]!;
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
  return blocks.find((block) => block.x === coord.x && block.z === coord.z);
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
  if (!isIntegerGridCoord(coord)) {
    return false;
  }
  if (!isDrivableRoadBlockPieceId(pieceId)) {
    return false;
  }
  return getBlockAt(blocks, coord) === undefined;
}

export function placeRoadBlockAt(
  blocks: readonly PlacedRoadBlock[],
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
): readonly PlacedRoadBlock[] | undefined {
  if (!isIntegerGridCoord(coord)) {
    return undefined;
  }
  if (!isDrivableRoadBlockPieceId(pieceId)) {
    return undefined;
  }
  if (getBlockAt(blocks, coord) !== undefined) {
    return undefined;
  }
  const normalized = normalizeGridCoord(coord);
  const nextBlocks = blocks.map((block) => ({
    x: Object.is(block.x, -0) ? 0 : block.x,
    z: Object.is(block.z, -0) ? 0 : block.z,
    pieceId: block.pieceId,
    rotation: block.rotation,
  }));
  nextBlocks.push({
    x: normalized.x,
    z: normalized.z,
    pieceId,
    rotation: DEFAULT_BLOCK_ROTATION,
  });
  return nextBlocks;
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

/**
 * Inserts or replaces any catalog piece (road, building, or scenery) at an integer grid coordinate
 * with the requested quarter-turn clockwise `rotation` (`0 | 90 | 180 | 270`).
 */
export function placeBlockAt(
  blocks: readonly PlacedRoadBlock[],
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
  rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
): readonly PlacedRoadBlock[] | undefined {
  if (!canPlaceBlockAt(pieceId, coord, rotation)) {
    return undefined;
  }
  const normalized = normalizeGridCoord(coord);
  const placed: PlacedRoadBlock = {
    x: normalized.x,
    z: normalized.z,
    pieceId,
    rotation,
  };

  let replaced = false;
  const nextBlocks: PlacedRoadBlock[] = [];
  for (const block of blocks) {
    if (block.x === normalized.x && block.z === normalized.z) {
      if (!replaced) {
        nextBlocks.push(placed);
        replaced = true;
      }
      continue;
    }
    nextBlocks.push({
      x: Object.is(block.x, -0) ? 0 : block.x,
      z: Object.is(block.z, -0) ? 0 : block.z,
      pieceId: block.pieceId,
      rotation: block.rotation,
    });
  }

  if (!replaced) {
    nextBlocks.push(placed);
  }
  return nextBlocks;
}

/**
 * Removes an existing block at `coord`, returning `undefined` when `coord` is invalid or empty.
 */
export function eraseBlockAt(
  blocks: readonly PlacedRoadBlock[],
  coord: GridCoord,
): readonly PlacedRoadBlock[] | undefined {
  if (!isIntegerGridCoord(coord)) {
    return undefined;
  }
  const existingIndex = blocks.findIndex((block) => block.x === coord.x && block.z === coord.z);
  if (existingIndex === -1) {
    return undefined;
  }

  const nextBlocks: PlacedRoadBlock[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (i === existingIndex || (block.x === coord.x && block.z === coord.z)) {
      continue;
    }
    nextBlocks.push({
      x: Object.is(block.x, -0) ? 0 : block.x,
      z: Object.is(block.z, -0) ? 0 : block.z,
      pieceId: block.pieceId,
      rotation: block.rotation,
    });
  }
  return nextBlocks;
}

export function getGridBounds(blocks: readonly PlacedRoadBlock[]): GridBounds | null {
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
 * Verifies that every open road edge on every drivable block reciprocally meets
 * an open road edge on the adjacent cell, and counts connected road components.
 */
export function validateRoadNetworkConnectivity(
  blocks: readonly PlacedRoadBlock[],
): RoadNetworkConnectivityResult {
  const byKey = new Map<string, PlacedRoadBlock>();
  const drivableBlocks: PlacedRoadBlock[] = [];
  for (const block of blocks) {
    byKey.set(gridCoordKey(block), block);
    if (isDrivableBlock(block)) {
      drivableBlocks.push(block);
    }
  }

  const disconnectedOpenings: DisconnectedRoadOpening[] = [];
  const adjacency = new Map<string, string[]>();

  for (const block of drivableBlocks) {
    const key = gridCoordKey(block);
    const neighbors: string[] = [];
    const openings = getPlacedBlockConnections(block);
    for (const direction of openings) {
      const targetCoord = stepGridCoord(block, direction);
      const targetKey = gridCoordKey(targetCoord);
      const neighbor = byKey.get(targetKey);
      if (!neighbor || !isDrivableBlock(neighbor)) {
        disconnectedOpenings.push({ coord: { x: block.x, z: block.z }, direction });
        continue;
      }
      const neighborOpenings = getPlacedBlockConnections(neighbor);
      if (!neighborOpenings.includes(oppositeCardinalDirection(direction))) {
        disconnectedOpenings.push({ coord: { x: block.x, z: block.z }, direction });
        continue;
      }
      neighbors.push(targetKey);
    }
    adjacency.set(key, neighbors);
  }

  const visited = new Set<string>();
  let componentCount = 0;
  for (const block of drivableBlocks) {
    const startKey = gridCoordKey(block);
    if (visited.has(startKey)) {
      continue;
    }
    componentCount += 1;
    const queue: string[] = [startKey];
    visited.add(startKey);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }

  return {
    valid: drivableBlocks.length > 0 && disconnectedOpenings.length === 0 && componentCount === 1,
    drivableCellCount: drivableBlocks.length,
    componentCount,
    disconnectedOpenings,
  };
}
