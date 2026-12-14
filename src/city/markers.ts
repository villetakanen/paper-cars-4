import { GRID_CELL_SIZE, getRoadBlockPiece } from './catalog.js';
import {
  gridCoordKey,
  isIntegerGridCoord,
  isOccupiedRoadCell,
  isValidBlockRotation,
  normalizeGridCoord,
  sameGridCoord,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';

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
}

export type CityValidationErrorCode =
  | 'invalid-cell-size'
  | 'empty-city-grid'
  | 'invalid-block-coord'
  | 'unknown-block-piece'
  | 'invalid-block-rotation'
  | 'duplicate-block-cell'
  | 'missing-start-finish'
  | 'missing-route-checkpoint'
  | 'missing-repair-slot'
  | 'invalid-marker-coord'
  | 'marker-on-empty-cell'
  | 'marker-on-non-road-cell'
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

export function canPlaceMarkerAt(
  blocks: readonly PlacedRoadBlock[],
  markers: CityMarkers,
  coord: GridCoord,
): boolean {
  if (!isIntegerGridCoord(coord)) {
    return false;
  }
  if (!isOccupiedRoadCell(blocks, coord)) {
    return false;
  }
  return getMarkerAt(markers, coord) === undefined;
}

/** Place on an unmarked road cell, preserving existing route checkpoint order. */
export function placeRaceMarker(
  city: CityDefinition,
  type: RaceMarkerType,
  coord: GridCoord,
): CityDefinition | undefined {
  if (!canPlaceMarkerAt(city.blocks, city.markers, coord)) {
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

/**
 * Headless check of grid integrity and race-marker prerequisites for a city:
 * - consistent positive cellSize matching `GRID_CELL_SIZE`
 * - non-empty grid of valid, non-overlapping modular pieces with at least one drivable road cell
 * - one Start / Finish checkpoint, >= 1 ordered route checkpoint, and >= 1 repair slot
 * - every marker sits on a distinct cell containing a drivable road block
 */
export function validateCityMarkerPrerequisites(city: CityDefinition): CityValidationResult {
  const errors: CityValidationError[] = [];

  if (!Number.isFinite(city.cellSize) || city.cellSize !== GRID_CELL_SIZE) {
    errors.push({
      code: 'invalid-cell-size',
      message: `Expected city cellSize to equal ${GRID_CELL_SIZE}, got ${String(city.cellSize)}.`,
    });
  }

  const blockByKey = new Map<string, PlacedRoadBlock>();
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
    }

    const key = gridCoordKey(coord);
    if (blockByKey.has(key)) {
      errors.push({
        code: 'duplicate-block-cell',
        message: `Multiple blocks occupy grid cell (${block.x}, ${block.z}).`,
        coord,
      });
    } else {
      blockByKey.set(key, block);
    }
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
    const block = blockByKey.get(key);
    if (!block) {
      errors.push({
        code: 'marker-on-empty-cell',
        message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) cannot be placed on an empty grid cell.`,
        coord,
      });
    } else {
      const piece = getRoadBlockPiece(block.pieceId);
      if (!piece?.drivable) {
        errors.push({
          code: 'marker-on-non-road-cell',
          message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) must occupy a drivable road block, not "${block.pieceId}".`,
          coord,
        });
      }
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
