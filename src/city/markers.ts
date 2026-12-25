import {
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  getRoadBlockPiece,
  type BlockRotation,
  type RoadBlockPieceId,
} from './catalog.js';
import { isElevation, isValidBlockHeight, sameBlockHeight, type BlockHeight } from './elevation.js';
import {
  applyBlockPlacementPlan,
  blockFootprintOverlapReason,
  eraseBlockAt,
  getGroundBlockAt,
  gridCoordKey,
  isIntegerGridCoord,
  isValidBlockRotation,
  normalizeGridCoord,
  sameGridCoord,
  type BlockPlacementPlan,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import { createHeightProfile, type HeightProfile } from './profile.js';
import { planCityBlockPlacement } from './roadPlacement.js';
import { sameScenery, type SceneryCell } from './scenery.js';
import { sameTerrain, type TerrainTile } from './terrain.js';
import { createCourseGeometry, findMarkerRoads, findRoadsInCell, supportsEveryStart } from '../mode2/courseGeometry.js';

export type RaceMarkerType = 'start-finish' | 'route-checkpoint' | 'repair-slot';

export interface MarkerCoord extends GridCoord {
  /** Low elevation step of the selected road, including the low end of a ramp. */
  readonly elevation?: number;
}

export interface CityMarkers {
  readonly startFinish: MarkerCoord | null;
  readonly routeCheckpoints: readonly MarkerCoord[];
  readonly repairSlots: readonly MarkerCoord[];
}

export type PlacedRaceMarker = MarkerCoord & (
  | { readonly type: 'start-finish' }
  | {
      readonly type: 'route-checkpoint';
      /** 1-based checkpoint order preserved for Mode 2 racing. */
      readonly order: number;
    }
  | { readonly type: 'repair-slot' }
);

export interface CityDefinition {
  readonly id: string;
  readonly name: string;
  readonly cellSize: number;
  readonly blocks: readonly PlacedRoadBlock[];
  readonly markers: CityMarkers;
  /** Tiles absent from this list have four corners at height zero. */
  readonly terrain?: readonly TerrainTile[];
  readonly scenery?: readonly SceneryCell[];
  readonly scenerySeed?: number;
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
  const placed: PlacedRaceMarker[] = [];
  if (markers.startFinish !== null) {
    placed.push({ ...copyMarkerCoord(markers.startFinish), type: 'start-finish' });
  }
  markers.routeCheckpoints.forEach((coord, index) => {
    placed.push({ ...copyMarkerCoord(coord), type: 'route-checkpoint', order: index + 1 });
  });
  for (const coord of markers.repairSlots) {
    placed.push({ ...copyMarkerCoord(coord), type: 'repair-slot' });
  }
  return placed;
}

export function markerCoordKey(coord: MarkerCoord, road?: PlacedRoadBlock): string {
  const elevation = coord.elevation ?? (road ? road.elevation ?? 0 : '');
  return `${gridCoordKey(coord)}@${elevation}`;
}

function isMarkerCoord(coord: MarkerCoord): boolean {
  return isIntegerGridCoord(coord) && (coord.elevation === undefined || isElevation(coord.elevation));
}

function copyMarkerCoord({ x, z, elevation }: MarkerCoord): MarkerCoord {
  return { x, z, ...(elevation === undefined ? {} : { elevation }) };
}

function normalizeMarkerCoord(coord: MarkerCoord): MarkerCoord {
  return {
    ...normalizeGridCoord(coord),
    ...(coord.elevation === undefined ? {} : { elevation: 0 + coord.elevation }),
  };
}

function sameMarkerCoord(a: MarkerCoord, b: MarkerCoord): boolean {
  return sameGridCoord(a, b) && a.elevation === b.elevation;
}

export function getMarkerAt(
  markers: CityMarkers,
  coord: MarkerCoord,
  blocks?: readonly PlacedRoadBlock[],
): PlacedRaceMarker | undefined {
  const targetRoad = blocks && coord.elevation === undefined ? roadForMarker({ blocks }, coord) : undefined;
  return listCityMarkers(markers).find((marker) => sameGridCoord(marker, coord) && (
    sameMarkerCoord(marker, coord) || (blocks !== undefined && markerCoordKey(
      marker, marker.elevation === undefined ? roadForMarker({ blocks }, marker) : undefined,
    ) === markerCoordKey(coord, targetRoad))
  ));
}

type CourseGeometry = ReturnType<typeof createCourseGeometry>;

function markerGeometry(
  { id, blocks, terrain }: Pick<CityDefinition, 'id' | 'blocks' | 'terrain'>,
  profile = createHeightProfile({ blocks, cellSize: GRID_CELL_SIZE, terrain }),
) {
  return createCourseGeometry(blocks, GRID_CELL_SIZE, id, profile, terrain);
}

function preferredRoad(
  roads: ReturnType<typeof findMarkerRoads>, coord: MarkerCoord,
): PlacedRoadBlock | undefined {
  return (roads.find(({ block }) => sameGridCoord(block, coord)) ?? roads[0])?.block;
}

function resolvedRoad(geometry: CourseGeometry, coord: MarkerCoord): PlacedRoadBlock | undefined {
  return isMarkerCoord(coord) ? preferredRoad(geometry.markerRoads(coord), coord) : undefined;
}

export function roadForMarker(
  city: Pick<CityDefinition, 'blocks'>,
  coord: MarkerCoord,
): PlacedRoadBlock | undefined {
  return isMarkerCoord(coord) ? preferredRoad(findMarkerRoads(city.blocks, coord), coord) : undefined;
}

export function hasAmbiguousMarkerDecks(blocks: readonly PlacedRoadBlock[], coord: GridCoord): boolean {
  const roads = findRoadsInCell(blocks, coord);
  const firstStep = roads[0]?.block.elevation ?? 0;
  return roads.some(({ block }) => (block.elevation ?? 0) !== firstStep);
}

function isEligible(geometry: CourseGeometry, coord: MarkerCoord, type: RaceMarkerType): boolean {
  if (!resolvedRoad(geometry, coord)) return false;
  switch (type) {
    case 'start-finish': return supportsEveryStart(geometry.startResolver(coord));
    case 'route-checkpoint': return geometry.isCheckpointCell(coord);
    case 'repair-slot': return true;
  }
}

/** A layout translation must retain the supporting deck and usability of each existing marker. */
export function preservesMarkerSupport(
  before: CityDefinition, after: CityDefinition, beforeProfile: HeightProfile, afterProfile: HeightProfile,
  moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
): boolean {
  const original = listCityMarkers(before.markers);
  if (!original.length) return true;
  const updated = listCityMarkers(after.markers);
  const oldGeometry = markerGeometry(before, beforeProfile);
  const newGeometry = markerGeometry(after, afterProfile);
  return original.every((marker, index) => {
    const next = updated[index];
    if (!next) return false;
    const previousDeck = resolvedRoad(oldGeometry, marker);
    if (!previousDeck) return true;
    return resolvedRoad(newGeometry, next) === (moved.get(previousDeck) ?? previousDeck)
      && (!isEligible(oldGeometry, marker, marker.type) || isEligible(newGeometry, next, next.type));
  });
}

/** Untyped probes ask whether at least one marker type could use this cell. */
export function canPlaceMarkerAt(
  blocks: readonly PlacedRoadBlock[],
  markers: CityMarkers,
  coord: MarkerCoord,
  type: RaceMarkerType = 'repair-slot',
  cityId = '',
  terrain?: readonly TerrainTile[],
): boolean {
  return targetRoadForPlacement(blocks, markers, coord, type, cityId, terrain) !== undefined;
}

function targetRoadForPlacement(
  blocks: readonly PlacedRoadBlock[],
  markers: CityMarkers,
  coord: MarkerCoord,
  type: RaceMarkerType,
  cityId: string,
  terrain?: readonly TerrainTile[],
): PlacedRoadBlock | undefined {
  const road = roadForMarker({ blocks }, coord);
  if (!road) return undefined;
  const key = markerCoordKey(coord, road);
  const occupied = listCityMarkers(markers).some((marker) => {
    if (!sameGridCoord(marker, coord)) return false;
    const support = roadForMarker({ blocks }, marker);
    return (marker.elevation === undefined && !support) || markerCoordKey(marker, support) === key;
  });
  return !occupied && (type === 'repair-slot' || isEligible(markerGeometry({ blocks, id: cityId, terrain }), coord, type))
    ? road : undefined;
}

/** Place on an unmarked eligible cell, preserving existing route checkpoint order. */
export function placeRaceMarker(
  city: CityDefinition,
  type: RaceMarkerType,
  coord: MarkerCoord,
): CityDefinition | undefined {
  const road = targetRoadForPlacement(city.blocks, city.markers, coord, type, city.id, city.terrain);
  if (!road) return undefined;
  const elevation = coord.elevation ?? (road.slope || road.elevation ? road.elevation : undefined);
  const target = normalizeMarkerCoord({ ...coord, elevation });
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

export function cloneNormalizedMarkers(markers: CityMarkers): CityMarkers {
  return {
    startFinish: markers.startFinish === null ? null : normalizeMarkerCoord(markers.startFinish),
    routeCheckpoints: markers.routeCheckpoints.map(normalizeMarkerCoord),
    repairSlots: markers.repairSlots.map(normalizeMarkerCoord),
  };
}

/** Clears the marker at the supplied cell and elevation, preserving the remaining order. */
export function clearMarkerAt(markers: CityMarkers, coord: MarkerCoord): CityMarkers {
  if (!isMarkerCoord(coord)) return cloneNormalizedMarkers(markers);
  return cloneNormalizedMarkers({
    startFinish: markers.startFinish !== null && sameMarkerCoord(markers.startFinish, coord) ? null : markers.startFinish,
    routeCheckpoints: markers.routeCheckpoints.filter((checkpoint) => !sameMarkerCoord(checkpoint, coord)),
    repairSlots: markers.repairSlots.filter((slot) => !sameMarkerCoord(slot, coord)),
  });
}

function applyBlockEdit(
  city: CityDefinition, blocks: readonly PlacedRoadBlock[], terrain?: readonly TerrainTile[],
  neighbours: BlockPlacementPlan['neighbours'] = [],
): CityDefinition {
  const next = { ...city, blocks, ...(terrain ? { terrain } : {}) };
  const before = markerGeometry(city);
  const after = markerGeometry(next);

  function preserveMarker(coord: MarkerCoord, type: RaceMarkerType): MarkerCoord[] {
    const originalRoad = resolvedRoad(before, coord);
    const approach = originalRoad && neighbours.find(({ target }) => sameGridCoord(target, originalRoad)
      && target.pieceId === originalRoad.pieceId && target.rotation === originalRoad.rotation
      && sameBlockHeight(target, originalRoad));
    const moved = approach && (approach.target.elevation ?? 0) !== (approach.candidate.elevation ?? 0);
    const reference = moved ? { ...coord, elevation: approach.candidate.elevation ?? 0 } : coord;
    const bound = originalRoad && reference.elevation === undefined
      ? { ...reference, elevation: originalRoad.elevation ?? 0 } : reference;
    const retainedRoad = resolvedRoad(after, bound);
    // Compare the selected decks across the two snapshots. A second road must
    // neither steal an existing marker nor keep it alive after its deck is erased.
    const lostLegacySupport = coord.elevation === undefined && before.roadsInCell(coord).length > 0
      && after.roadsInCell(coord).length === 0;
    if (!retainedRoad && (originalRoad || lostLegacySupport)) return [];
    if (!isEligible(after, bound, type) && isEligible(before, coord, type)) return [];
    // Preserve legacy marker shape until a second road makes the old reference ambiguous.
    return [normalizeMarkerCoord(retainedRoad && resolvedRoad(after, reference) !== retainedRoad ? bound : reference)];
  }

  return {
    ...next,
    markers: {
      startFinish: city.markers.startFinish && (preserveMarker(city.markers.startFinish, 'start-finish')[0] ?? null),
      routeCheckpoints: city.markers.routeCheckpoints.flatMap((coord) => preserveMarker(coord, 'route-checkpoint')),
      repairSlots: city.markers.repairSlots.flatMap((coord) => preserveMarker(coord, 'repair-slot')),
    },
  };
}

export function placeCityBlockPlan(city: CityDefinition, plan: BlockPlacementPlan): CityDefinition | undefined {
  const blocks = applyBlockPlacementPlan(city.blocks, plan);
  return blocks && applyBlockEdit(city, blocks, plan.terrain, plan.neighbours);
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
  const { plan } = planCityBlockPlacement(city, { x: coord?.x, z: coord?.z, pieceId, rotation }, { replace, height });
  return plan && placeCityBlockPlan(city, plan);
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
 * - every marker occupies a distinct deck within a cell eligible for its type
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
  const footprints: PlacedRoadBlock[] = [];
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

    const overlap = footprints.find((other) => blockFootprintOverlapReason(block, other));
    if (overlap) {
      const sameAnchor = sameGridCoord(block, overlap);
      errors.push({
        code: sameAnchor ? 'duplicate-block-cell' : 'overlapping-block-footprint',
        message: `Placed block at (${block.x}, ${block.z}) overlaps the block at (${overlap.x}, ${overlap.z}).`,
        coord,
      });
    }
    footprints.push(block);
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
    const { x, z, elevation } = marker;
    const coord = { x, z, ...(elevation === undefined ? {} : { elevation }) };
    if (!isMarkerCoord(coord)) {
      errors.push({
        code: 'invalid-marker-coord',
        message: `Marker "${marker.type}" coordinate (${String(marker.x)}, ${String(marker.z)}) must use integer grid indices and a valid elevation step if supplied.`,
        coord,
      });
      continue;
    }

    const road = resolvedRoad(geometry, coord);
    const hasLocalRoad = geometry.roadsInCell(coord).length > 0;
    const key = markerCoordKey(coord, road);
    if (!road && hasLocalRoad && coord.elevation === undefined) {
      errors.push({
        code: 'marker-on-bridge-cell',
        message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) requires a single driving height or a selected road elevation.`,
        coord,
      });
    } else if (!road) {
      const occupied = getGroundBlockAt(usableBlocks, coord) !== undefined;
      errors.push({
        code: occupied ? 'marker-on-non-road-cell' : 'marker-on-empty-cell',
        message: `Marker "${marker.type}" at (${marker.x}, ${marker.z}) requires drivable road at its selected location.`,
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
        message: `Grid cell (${marker.x}, ${marker.z}) cannot hold more than one race marker on the same road deck.`,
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

function sameOptionalCoord(a: MarkerCoord | null, b: MarkerCoord | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return sameMarkerCoord(a, b);
}

function sameCoordList(a: readonly MarkerCoord[], b: readonly MarkerCoord[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!sameMarkerCoord(a[i]!, b[i]!)) {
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
    a.scenerySeed === b.scenerySeed &&
    sameScenery(a.scenery, b.scenery) &&
    sameOptionalCoord(a.markers.startFinish, b.markers.startFinish) &&
    sameCoordList(a.markers.routeCheckpoints, b.markers.routeCheckpoints) &&
    sameCoordList(a.markers.repairSlots, b.markers.repairSlots)
  );
}

export function areCityDefinitionsEqual(a: CityDefinition, b: CityDefinition): boolean {
  return a.name === b.name && areCityLayoutsEqual(a, b);
}
