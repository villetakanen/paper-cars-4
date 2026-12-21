import {
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  getRoadBlockPiece,
  type BlockRotation,
  type RoadBlockPieceId,
} from './catalog.js';
import { isValidBlockHeight, sameBlockHeight, type BlockHeight } from './elevation.js';
import {
  eraseBlockAt,
  getGroundBlockAt,
  gridCoordKey,
  isIntegerGridCoord,
  isValidBlockRotation,
  normalizeGridCoord,
  placeBlockAt,
  sameGridCoord,
  sharesPlacementLayer,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import { getPlacedGroundPolygons, groundPolygonsOverlap } from './footprints.js';
import { resolvePlacementHeight } from './placementHeight.js';
import { createHeightProfile } from './profile.js';
import { sameTerrain, type TerrainTile } from './terrain.js';
import { createCourseGeometry, supportsEveryStart } from '../mode2/courseGeometry.js';

export type RaceMarkerType = 'start-finish' | 'route-checkpoint' | 'repair-slot';

export interface CityMarkers {
  readonly startFinish: GridCoord | null;
  readonly routeCheckpoints: readonly GridCoord[];
  readonly repairSlots: readonly GridCoord[];
}

export type PlacedRaceMarker =
  | {
      readonly type: 'start-finish';
      readonly x: number;
      readonly z: number;
    }
  | {
      readonly type: 'route-checkpoint';
      readonly x: number;
      readonly z: number;
      /** 1-based checkpoint order preserved for Mode 2 racing. */
      readonly order: number;
    }
  | {
      readonly type: 'repair-slot';
      readonly x: number;
      readonly z: number;
    };

export interface CityDefinition {
  readonly id: string;
  readonly name: string;
  readonly cellSize: number;
  readonly blocks: readonly PlacedRoadBlock[];
  readonly markers: CityMarkers;
  /** Tiles absent from this list have four corners at height zero. */
  readonly terrain?: readonly TerrainTile[];
}

export type CityValidationErrorCode =
  | 'invalid-cell-size'
  | 'empty-city-grid'
  | 'invalid-block-coord'
  | 'unknown-block-piece'
  | 'invalid-block-rotation'
  | 'invalid-block-height'
  | 'duplicate-block-cell'
  | 'overlapping-block-footprint'
  | 'missing-start-finish'
  | 'missing-route-checkpoint'
  | 'missing-repair-slot'
  | 'invalid-marker-coord'
  | 'marker-on-empty-cell'
  | 'marker-on-non-road-cell'
  | 'marker-on-bridge-cell'
  | 'ineligible-start-finish'
  | 'ineligible-route-checkpoint'
  | 'duplicate-marker-cell';

export interface CityValidationError {
  readonly code: CityValidationErrorCode;
  readonly message: string;
  readonly coord?: GridCoord;
}

export interface CityValidationResult {
  readonly valid: boolean;
  readonly errors: readonly CityValidationError[];
}

export function listCityMarkers(markers: CityMarkers): readonly PlacedRaceMarker[] {
  const result: PlacedRaceMarker[] = [];
  if (markers.startFinish !== null) {
    result.push({
      type: 'start-finish',
      x: markers.startFinish.x,
      z: markers.startFinish.z,
    });
  }
  for (let index = 0; index < markers.routeCheckpoints.length; index += 1) {
    const checkpoint = markers.routeCheckpoints[index]!;
    result.push({
      type: 'route-checkpoint',
      x: checkpoint.x,
      z: checkpoint.z,
      order: index + 1,
    });
  }
  for (const repairSlot of markers.repairSlots) {
    result.push({
      type: 'repair-slot',
      x: repairSlot.x,
      z: repairSlot.z,
    });
  }
  return result;
}

export function getMarkerAt(
  markers: CityMarkers,
  coord: GridCoord,
): PlacedRaceMarker | undefined {
  if (markers.startFinish !== null && sameGridCoord(markers.startFinish, coord)) {
    return {
      type: 'start-finish',
      x: markers.startFinish.x,
      z: markers.startFinish.z,
    };
  }
  for (let index = 0; index < markers.routeCheckpoints.length; index += 1) {
    const checkpoint = markers.routeCheckpoints[index]!;
    if (sameGridCoord(checkpoint, coord)) {
      return {
        type: 'route-checkpoint',
        x: checkpoint.x,
        z: checkpoint.z,
        order: index + 1,
      };
    }
  }
  for (const repairSlot of markers.repairSlots) {
    if (sameGridCoord(repairSlot, coord)) {
      return {
        type: 'repair-slot',
        x: repairSlot.x,
        z: repairSlot.z,
      };
    }
  }
  return undefined;
}

type CourseGeometry = ReturnType<typeof createCourseGeometry>;

function markerGeometry({ id, blocks, terrain }: Pick<CityDefinition, 'id' | 'blocks' | 'terrain'>) {
  const profile = createHeightProfile({ blocks, cellSize: GRID_CELL_SIZE, terrain });
  return createCourseGeometry(blocks, GRID_CELL_SIZE, id, profile, terrain);
}

function isEligible(geometry: CourseGeometry, coord: GridCoord, type: RaceMarkerType): boolean {
  if (!isIntegerGridCoord(coord) || geometry.isBridgeCell(coord)) return false;
  switch (type) {
    case 'start-finish': return supportsEveryStart(geometry.startResolver(coord));
    case 'route-checkpoint': return geometry.isCheckpointCell(coord);
    case 'repair-slot': return geometry.roadsInCell(coord).length > 0;
  }
}

/** Untyped probes ask whether at least one marker type could use this cell. */
export function canPlaceMarkerAt(
  blocks: readonly PlacedRoadBlock[],
  markers: CityMarkers,
  coord: GridCoord,
  type: RaceMarkerType = 'repair-slot',
  cityId = '',
  terrain?: readonly TerrainTile[],
): boolean {
  return isIntegerGridCoord(coord) && getMarkerAt(markers, coord) === undefined
    && isEligible(markerGeometry({ blocks, id: cityId, terrain }), coord, type);
}

/** Place on an unmarked eligible cell, preserving existing route checkpoint order. */
export function placeRaceMarker(
  city: CityDefinition,
  type: RaceMarkerType,
  coord: GridCoord,
): CityDefinition | undefined {
  if (!canPlaceMarkerAt(city.blocks, city.markers, coord, type, city.id, city.terrain)) {
    return undefined;
  }
  const target = normalizeGridCoord(coord);
  switch (type) {
    case 'start-finish':
      return { ...city, markers: { ...city.markers, startFinish: target } };
    case 'route-checkpoint':
      return {
        ...city,
        markers: { ...city.markers, routeCheckpoints: [...city.markers.routeCheckpoints, target] },
      };
    case 'repair-slot':
      return { ...city, markers: { ...city.markers, repairSlots: [...city.markers.repairSlots, target] } };
  }
}

function cloneNormalizedMarkers(markers: CityMarkers): CityMarkers {
  return {
    startFinish: markers.startFinish === null ? null : normalizeGridCoord(markers.startFinish),
    routeCheckpoints: markers.routeCheckpoints.map((checkpoint) => normalizeGridCoord(checkpoint)),
    repairSlots: markers.repairSlots.map((slot) => normalizeGridCoord(slot)),
  };
}

/**
 * Clears any race marker (Start / Finish, route checkpoint, or Repair slot) at `coord`,
 * preserving the relative order of all remaining route checkpoints and repair slots.
 */
export function clearMarkerAt(markers: CityMarkers, coord: GridCoord): CityMarkers {
  if (!isIntegerGridCoord(coord)) {
    return cloneNormalizedMarkers(markers);
  }
  const startFinish =
    markers.startFinish !== null && sameGridCoord(markers.startFinish, coord)
      ? null
      : markers.startFinish === null
        ? null
        : normalizeGridCoord(markers.startFinish);
  const routeCheckpoints = markers.routeCheckpoints
    .filter((checkpoint) => !sameGridCoord(checkpoint, coord))
    .map((checkpoint) => normalizeGridCoord(checkpoint));
  const repairSlots = markers.repairSlots
    .filter((slot) => !sameGridCoord(slot, coord))
    .map((slot) => normalizeGridCoord(slot));
  return {
    startFinish,
    routeCheckpoints,
    repairSlots,
  };
}

function applyBlockEdit(city: CityDefinition, blocks: readonly PlacedRoadBlock[]): CityDefinition {
  const before = markerGeometry(city);
  const after = markerGeometry({ ...city, blocks });
  let markers = cloneNormalizedMarkers(city.markers);
  for (const marker of listCityMarkers(city.markers)) {
    // Compare the two snapshots rather than using a piece anchor as the affected
    // cell. Overhangs and changed solid clearance can affect other cells.
    if (isEligible(after, marker, marker.type)) continue;

    // Legacy markers can lack type-specific clearance, but the library still
    // requires local road support. Preserve them unless the edit removes it.
    const lostRoadSupport = after.roadsInCell(marker).length === 0
      && before.roadsInCell(marker).length > 0;
    if (lostRoadSupport || isEligible(before, marker, marker.type)) {
      markers = clearMarkerAt(markers, marker);
    }
  }
  return { ...city, blocks, markers };
}

/** Commit the block edit and clear markers that lose eligibility or all local road support. */
export function placeCityBlock(
  city: CityDefinition,
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
  rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
  replace?: PlacedRoadBlock | null,
  height?: BlockHeight,
): CityDefinition | undefined {
  if (height === undefined && city.terrain?.length) {
    const placement = resolvePlacementHeight(city, { x: coord.x, z: coord.z, pieceId, rotation });
    if (!placement.height) return undefined;
    height = placement.height;
  }
  const blocks = placeBlockAt(city.blocks, pieceId, coord, rotation, replace, height);
  return blocks && applyBlockEdit(city, blocks);
}

/** Remove the targeted piece and clear markers that lose eligibility or all local road support. */
export function eraseCityBlock(
  city: CityDefinition,
  target: GridCoord | PlacedRoadBlock,
): CityDefinition | undefined {
  const blocks = eraseBlockAt(city.blocks, target);
  return blocks && applyBlockEdit(city, blocks);
}

/**
 * Headless check of grid integrity and race-marker prerequisites for a city:
 * - consistent positive cellSize matching `GRID_CELL_SIZE`
 * - non-empty grid of valid, non-overlapping modular pieces with at least one drivable road cell
 * - one Start / Finish checkpoint, >= 1 ordered route checkpoint, and >= 1 repair slot
 * - every marker occupies a distinct cell eligible for its type
 */
export function validateCityMarkerPrerequisites(city: CityDefinition): CityValidationResult {
  const errors: CityValidationError[] = [];

  if (!Number.isFinite(city.cellSize) || city.cellSize !== GRID_CELL_SIZE) {
    errors.push({
      code: 'invalid-cell-size',
      message: `Expected city cellSize to equal ${GRID_CELL_SIZE}, got ${String(city.cellSize)}.`,
    });
  }

  const usableBlocks: PlacedRoadBlock[] = [];
  const footprints: Array<{ block: PlacedRoadBlock; polygons: ReturnType<typeof getPlacedGroundPolygons> }> = [];
  let drivableCount = 0;

  for (const block of city.blocks) {
    const coord: GridCoord = { x: block.x, z: block.z };
    if (!isIntegerGridCoord(coord)) {
      errors.push({
        code: 'invalid-block-coord',
        message: `Block coordinate (${String(block.x)}, ${String(block.z)}) must use integer grid indices.`,
        coord,
      });
      continue;
    }

    const piece = getRoadBlockPiece(block.pieceId);
    if (!piece) {
      errors.push({
        code: 'unknown-block-piece',
        message: `Unknown Road Block Kit piece "${String(block.pieceId)}" at (${block.x}, ${block.z}).`,
        coord,
      });
    } else if (piece.drivable) {
      drivableCount += 1;
    }

    if (!isValidBlockRotation(block.rotation)) {
      errors.push({
        code: 'invalid-block-rotation',
        message: `Invalid block rotation ${String(block.rotation)} at (${block.x}, ${block.z}); expected 0, 90, 180, or 270.`,
        coord,
      });
      continue;
    }
    if (!piece) continue;
    if (!isValidBlockHeight(block, piece.drivable)) {
      errors.push({
        code: 'invalid-block-height',
        message: `Invalid block elevation or slope at (${coord.x}, ${coord.z}).`,
        coord,
      });
      continue;
    }

    const polygons = getPlacedGroundPolygons(block);
    const overlap = footprints.find((other) => sharesPlacementLayer(block, other.block)
      && groundPolygonsOverlap(other.polygons, polygons));
    if (overlap) {
      const sameAnchor = sameGridCoord(block, overlap.block);
      errors.push({
        code: sameAnchor ? 'duplicate-block-cell' : 'overlapping-block-footprint',
        message: `Placed block at (${block.x}, ${block.z}) overlaps the block at (${overlap.block.x}, ${overlap.block.z}).`,
        coord,
      });
    }
    footprints.push({ block, polygons });
    usableBlocks.push(block);
  }

  if (city.blocks.length === 0 || drivableCount === 0) {
    errors.push({
      code: 'empty-city-grid',
      message: 'City must contain at least one placed drivable road block.',
    });
  }

  if (city.markers.startFinish === null) {
    errors.push({
      code: 'missing-start-finish',
      message: 'City requires a Start / Finish checkpoint.',
    });
  }

  if (city.markers.routeCheckpoints.length === 0) {
    errors.push({
      code: 'missing-route-checkpoint',
      message: 'City requires at least one ordered route checkpoint.',
    });
  }

  if (city.markers.repairSlots.length === 0) {
    errors.push({
      code: 'missing-repair-slot',
      message: 'City requires at least one Repair slot.',
    });
  }

  const geometry = markerGeometry({ ...city, blocks: usableBlocks });
  const occupiedMarkerCells = new Set<string>();
  const placedMarkers = listCityMarkers(city.markers);

  for (const marker of placedMarkers) {
    const coord: GridCoord = { x: marker.x, z: marker.z };
    if (!isIntegerGridCoord(coord)) {
      errors.push({
        code: 'invalid-marker-coord',
        message: `Marker "${marker.type}" coordinate (${String(marker.x)}, ${String(marker.z)}) must use integer grid indices.`,
        coord,
      });
      continue;
    }

    const key = gridCoordKey(coord);
    if (geometry.isBridgeCell(coord)) {
      errors.push({
        code: 'marker-on-bridge-cell',
        message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) requires a single driving height.`,
        coord,
      });
    } else if (geometry.roadsInCell(coord).length === 0) {
      const occupied = getGroundBlockAt(usableBlocks, coord) !== undefined;
      errors.push({
        code: occupied ? 'marker-on-non-road-cell' : 'marker-on-empty-cell',
        message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) requires drivable road in its cell.`,
        coord,
      });
    } else if (!isEligible(geometry, coord, marker.type)) {
      errors.push({
        code: marker.type === 'start-finish' ? 'ineligible-start-finish' : 'ineligible-route-checkpoint',
        message: marker.type === 'start-finish'
          ? `Start / Finish at (${marker.x}, ${marker.z}) requires safe starting poses for every car choice.`
          : `Route checkpoint at (${marker.x}, ${marker.z}) requires usable road for car-centre entry.`,
        coord,
      });
    }

    if (occupiedMarkerCells.has(key)) {
      errors.push({
        code: 'duplicate-marker-cell',
        message: `Grid cell (${marker.x}, ${marker.z}) cannot hold more than one race marker.`,
        coord,
      });
    } else {
      occupiedMarkerCells.add(key);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function hasMarkerPrerequisites(city: CityDefinition): boolean {
  return validateCityMarkerPrerequisites(city).valid;
}

function sameOptionalCoord(a: GridCoord | null, b: GridCoord | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.x === b.x && a.z === b.z;
}

function sameCoordList(a: readonly GridCoord[], b: readonly GridCoord[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.x !== b[i]!.x || a[i]!.z !== b[i]!.z) {
      return false;
    }
  }
  return true;
}

export function areCityLayoutsEqual(a: CityDefinition, b: CityDefinition): boolean {
  if (a.id !== b.id || a.cellSize !== b.cellSize) {
    return false;
  }
  if (a.blocks.length !== b.blocks.length) {
    return false;
  }
  for (let i = 0; i < a.blocks.length; i += 1) {
    const blockA = a.blocks[i]!;
    const blockB = b.blocks[i]!;
    if (
      blockA.x !== blockB.x ||
      blockA.z !== blockB.z ||
      blockA.pieceId !== blockB.pieceId ||
      blockA.rotation !== blockB.rotation ||
      !sameBlockHeight(blockA, blockB)
    ) {
      return false;
    }
  }
  return (
    sameTerrain(a.terrain, b.terrain) &&
    sameOptionalCoord(a.markers.startFinish, b.markers.startFinish) &&
    sameCoordList(a.markers.routeCheckpoints, b.markers.routeCheckpoints) &&
    sameCoordList(a.markers.repairSlots, b.markers.repairSlots)
  );
}

export function areCityDefinitionsEqual(a: CityDefinition, b: CityDefinition): boolean {
  return a.name === b.name && areCityLayoutsEqual(a, b);
}
