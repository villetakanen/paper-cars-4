import {
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  isDrivableRoadBlockPieceId,
  isRoadBlockPieceId,
  type BlockRotation,
  type RoadBlockPieceId,
} from './catalog.js';
import { isElevation, isValidBlockHeight, type BlockHeight } from './elevation.js';
import {
  blockOverlapReason,
  copyNormalizedBlock,
  gridCoordKey,
  isIntegerGridCoord,
  isValidBlockRotation,
  normalizeGridCoord,
  type BlockPlacementPlan,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import {
  applyRaceMarkerEdit,
  areCityDefinitionsEqual,
  cloneNormalizedMarkers,
  eraseCityBlock,
  markerCoordKey,
  listCityMarkers,
  placeCityBlock,
  placeCityBlockPlan,
  placeRaceMarker,
  roadForMarker,
  type CityDefinition,
  type CityMarkers,
  type MarkerCoord,
  type RaceMarkerEditPlan,
  type RaceMarkerType,
} from './markers.js';
import {
  copyNormalizedMarking,
  eraseMarkingFromCity,
  isMarkingId,
  isValidMarkingSurface,
  placeMarkingInCity,
  sameMarking,
  type PlacedMarking,
} from './markings.js';
import { createStarterCity, STARTER_CITY_ID } from './starterCity.js';
import { planSculpt, type SculptPlan, type SculptStroke } from './sculpt.js';
import { isSceneryUse, paintScenery, type SceneryCell, type SceneryTool } from './scenery.js';
import {
  copyTerrainTile, editTerrainTile, isTerrainCorners, isTerrainPaint, paintTerrainTile,
  type TerrainCorners, type TerrainPaint, type TerrainTile,
} from './terrain.js';
import { findRoadsInCell } from '../mode2/courseGeometry.js';

export const CITY_LIBRARY_STORAGE_KEY = 'paper-cars-4.saved-cities';
const LEGACY_CITY_LIBRARY_FORMAT_VERSION = 1;
export const CITY_LIBRARY_FORMAT_VERSION = 2;

export interface CityLibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CityEdit {
  readonly before: CityDefinition;
  readonly after: CityDefinition;
}

export type CityEditAction =
  | {
      readonly kind: 'place';
      readonly pieceId: RoadBlockPieceId;
      readonly coord: GridCoord;
      readonly rotation: BlockRotation;
      readonly replace?: PlacedRoadBlock | null;
      readonly height?: BlockHeight;
    }
  | { readonly kind: 'place-plan'; readonly plan: BlockPlacementPlan; readonly expected: CityDefinition }
  | { readonly kind: 'terrain'; readonly coord: GridCoord; readonly corners: TerrainCorners }
  | { readonly kind: 'sculpt'; readonly stroke: SculptStroke }
  | { readonly kind: 'sculpt-plan'; readonly plan: SculptPlan; readonly expected: CityDefinition }
  | { readonly kind: 'paint'; readonly coord: GridCoord; readonly paint: TerrainPaint }
  | { readonly kind: 'paint-scenery'; readonly coord: GridCoord; readonly tool: SceneryTool }
  | { readonly kind: 'erase'; readonly target: GridCoord | PlacedRoadBlock }
  | { readonly kind: 'marker'; readonly type: RaceMarkerType; readonly coord: MarkerCoord }
  | { readonly kind: 'marker-plan'; readonly plan: RaceMarkerEditPlan; readonly expected: CityDefinition }
  | { readonly kind: 'place-marking'; readonly marking: PlacedMarking }
  | { readonly kind: 'erase-marking'; readonly target: PlacedMarking };

export interface CityLibrary {
  list(): readonly CityDefinition[];
  get(id: string): CityDefinition | undefined;
  create(id: string, name: string): CityDefinition;
  resetToDefaults(scope: 'starter' | 'all'): CityDefinition;
  /** Commit a changed layout and return the saved snapshots surrounding the edit. */
  applyEdit(id: string, action: CityEditAction): CityEdit | undefined;
  /** Restore a snapshot in place if its expected current save still matches. */
  restoreLayout(expected: CityDefinition, target: CityDefinition): CityDefinition | undefined;
  placeBlock(
    id: string,
    pieceId: RoadBlockPieceId,
    coord: GridCoord,
    rotation?: BlockRotation,
    replace?: PlacedRoadBlock | null,
    height?: BlockHeight,
  ): CityDefinition | undefined;
  eraseBlock(id: string, target: GridCoord | PlacedRoadBlock): CityDefinition | undefined;
  placeRoadBlock(
    id: string,
    pieceId: RoadBlockPieceId,
    coord: GridCoord,
  ): CityDefinition | undefined;
  placeMarker(id: string, type: RaceMarkerType, coord: MarkerCoord): CityDefinition | undefined;
}

export type CityLibraryHandle = CityLibrary;

export type CityLibraryErrorCode =
  | 'invalid-storage'
  | 'malformed-storage-data'
  | 'unsupported-storage-version'
  | 'unsupported-storage-piece'
  | 'invalid-city-id'
  | 'duplicate-city-id'
  | 'invalid-city-name';

export class CityLibraryError extends Error {
  readonly code: CityLibraryErrorCode;

  constructor(code: CityLibraryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CityLibraryError';
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cloneCityDefinition(city: CityDefinition): CityDefinition {
  return {
    id: city.id,
    name: city.name,
    cellSize: city.cellSize,
    blocks: city.blocks.map(copyNormalizedBlock),
    markers: cloneNormalizedMarkers(city.markers),
    ...(city.terrain === undefined ? {} : { terrain: city.terrain.map((tile) => copyTerrainTile(tile, tile.corners, tile.paint)) }),
    ...(city.scenery === undefined ? {} : { scenery: city.scenery.map(({ x, z, use }) => ({ x, z, use })) }),
    ...(city.scenerySeed === undefined ? {} : { scenerySeed: city.scenerySeed }),
    ...(city.markings === undefined ? {} : { markings: city.markings.map(copyNormalizedMarking) }),
  };
}

function parseGridCoord(value: unknown, context: string): GridCoord {
  if (!isRecord(value)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid grid coordinate for ${context}: expected an object.`,
    );
  }
  const candidate = { x: value['x'] as number, z: value['z'] as number };
  if (!isIntegerGridCoord(candidate)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid grid coordinate for ${context}: expected integer x and z.`,
    );
  }
  return normalizeGridCoord(candidate);
}

function parseMarkerCoord(value: unknown, context: string): MarkerCoord {
  const coord = parseGridCoord(value, context);
  const elevation = (value as Record<string, unknown>)['elevation'];
  if (elevation === undefined) return coord;
  if (!isElevation(elevation)) {
    throw new CityLibraryError('malformed-storage-data', `Invalid marker elevation for ${context}: expected an integer step from 0 to 20.`);
  }
  return { ...coord, elevation: 0 + elevation };
}

function parseMarkerCoordArray(value: unknown, context: string): MarkerCoord[] {
  if (!Array.isArray(value)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid ${context}: expected an array of grid coordinates.`,
    );
  }
  return value.map((item, index) => parseMarkerCoord(item, `${context}[${index}]`));
}

function parseTerrain(value: unknown, cityId: string): readonly TerrainTile[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new CityLibraryError('malformed-storage-data', `Invalid terrain in city "${cityId}": expected an array.`);
  }
  const tiles: TerrainTile[] = [];
  const coords = new Set<string>();
  for (const [index, rawTile] of value.entries()) {
    const context = `city "${cityId}" terrain[${index}]`;
    const coord = parseGridCoord(rawTile, context);
    const corners: unknown = rawTile.corners;
    if (!isTerrainCorners(corners)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid corners for ${context}: expected four integer heights from 0 to 20.`);
    }
    const paint: unknown = rawTile.paint;
    if (paint !== undefined && !isTerrainPaint(paint)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid paint for ${context}: expected a terrain material.`);
    }
    const key = gridCoordKey(coord);
    if (coords.has(key)) {
      throw new CityLibraryError('malformed-storage-data', `Multiple terrain tiles occupy cell (${coord.x}, ${coord.z}) in city "${cityId}".`);
    }
    coords.add(key);
    tiles.push(copyTerrainTile(coord, corners, paint));
  }
  return tiles;
}

function parseScenery(value: unknown, cityId: string): readonly SceneryCell[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new CityLibraryError('malformed-storage-data', `Invalid scenery in city "${cityId}": expected an array.`);
  }
  const coords = new Set<string>();
  return value.map((rawCell: unknown, index) => {
    const context = `city "${cityId}" scenery[${index}]`;
    const coord = parseGridCoord(rawCell, context);
    const use = (rawCell as Record<string, unknown>)['use'];
    const key = gridCoordKey(coord);
    if (!Number.isSafeInteger(coord.x) || !Number.isSafeInteger(coord.z) || !isSceneryUse(use) || coords.has(key)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid or duplicate scenery cell for ${context}.`);
    }
    coords.add(key);
    return { ...coord, use };
  });
}

function parseMarkings(value: unknown, cityId: string): readonly PlacedMarking[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new CityLibraryError('malformed-storage-data', `Invalid markings in city "${cityId}": expected an array.`);
  }
  const markings: PlacedMarking[] = [];
  for (const [index, rawMarking] of value.entries()) {
    const context = `city "${cityId}" markings[${index}]`;
    const coord = parseGridCoord(rawMarking, context);
    const id = (rawMarking as Record<string, unknown>)['id'];
    if (!isMarkingId(id)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid marking id "${String(id)}" for ${context}.`);
    }
    const rotation = (rawMarking as Record<string, unknown>)['rotation'];
    if (typeof rotation !== 'number' || !isValidBlockRotation(rotation)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid marking rotation ${String(rotation)} for ${context}.`);
    }
    const surface = (rawMarking as Record<string, unknown>)['surface'];
    if (!isValidMarkingSurface(surface)) {
      throw new CityLibraryError('malformed-storage-data', `Invalid marking surface for ${context}.`);
    }
    const normalized = copyNormalizedMarking({ ...coord, id, rotation, surface });
    if (markings.some((existing) => sameMarking(existing, normalized))) {
      throw new CityLibraryError('malformed-storage-data', `Duplicate marking at (${coord.x}, ${coord.z}) for ${context}.`);
    }
    markings.push(normalized);
  }
  return markings;
}

function parseStoredCity(rawCity: unknown, index: number, seenIds: Set<string>): CityDefinition {
  if (!isRecord(rawCity)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city entry at index ${index}: expected an object.`,
    );
  }

  const id = rawCity['id'];
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city entry at index ${index}: id must be a non-empty string.`,
    );
  }
  if (seenIds.has(id)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Duplicate saved city id "${id}" in storage.`,
    );
  }
  seenIds.add(id);

  const name = rawCity['name'];
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city "${id}": name must be a non-empty string.`,
    );
  }

  const cellSize = rawCity['cellSize'];
  if (typeof cellSize !== 'number' || cellSize !== GRID_CELL_SIZE) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city "${id}": expected cellSize ${GRID_CELL_SIZE}, got ${String(cellSize)}.`,
    );
  }

  const rawBlocks = rawCity['blocks'];
  if (!Array.isArray(rawBlocks)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city "${id}": blocks must be an array.`,
    );
  }

  const blocks: PlacedRoadBlock[] = [];

  for (let blockIndex = 0; blockIndex < rawBlocks.length; blockIndex += 1) {
    const rawBlock = rawBlocks[blockIndex];
    if (!isRecord(rawBlock)) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Invalid block at index ${blockIndex} in city "${id}": expected an object.`,
      );
    }

    const coord = parseGridCoord(rawBlock, `city "${id}" block[${blockIndex}]`);
    const pieceId = rawBlock['pieceId'];
    if (typeof pieceId !== 'string' || !isRoadBlockPieceId(pieceId)) {
      throw new CityLibraryError(
        typeof pieceId === 'string' ? 'unsupported-storage-piece' : 'malformed-storage-data',
        `Unknown block piece "${String(pieceId)}" in city "${id}" at (${coord.x}, ${coord.z}).`,
      );
    }

    const rotation = rawBlock['rotation'];
    if (typeof rotation !== 'number' || !isValidBlockRotation(rotation)) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Invalid block rotation ${String(rotation)} in city "${id}" at (${coord.x}, ${coord.z}).`,
      );
    }

    if (!isValidBlockHeight(rawBlock, isDrivableRoadBlockPieceId(pieceId))) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Invalid elevation or slope for block at (${coord.x}, ${coord.z}) in city "${id}".`,
      );
    }
    const block = copyNormalizedBlock({ ...rawBlock, ...coord, pieceId, rotation });
    if (blocks.some(other => blockOverlapReason(block, other))) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Overlapping block at (${coord.x}, ${coord.z}) in city "${id}".`,
      );
    }
    blocks.push(block);
  }

  const rawMarkers = rawCity['markers'];
  if (!isRecord(rawMarkers)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid city "${id}": markers must be an object.`,
    );
  }

  const rawStartFinish = rawMarkers['startFinish'];
  const startFinish =
    rawStartFinish === null
      ? null
      : parseMarkerCoord(rawStartFinish, `city "${id}" markers.startFinish`);
  const routeCheckpoints = parseMarkerCoordArray(
    rawMarkers['routeCheckpoints'],
    `city "${id}" markers.routeCheckpoints`,
  );
  const repairSlots = parseMarkerCoordArray(
    rawMarkers['repairSlots'],
    `city "${id}" markers.repairSlots`,
  );

  const markers: CityMarkers = {
    startFinish,
    routeCheckpoints,
    repairSlots,
  };

  const occupiedMarkerCells = new Set<string>();
  for (const marker of listCityMarkers(markers)) {
    const road = roadForMarker({ blocks }, marker);
    const key = markerCoordKey(marker, road);
    // Keep unqualified legacy markers editable when they fail race eligibility.
    const supported = road !== undefined || (marker.elevation === undefined && findRoadsInCell(blocks, marker).length > 0);
    if (!supported) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Marker "${marker.type}" at (${marker.x}, ${marker.z}) in city "${id}" has no drivable road support.`,
      );
    }
    if (occupiedMarkerCells.has(key)) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Multiple markers occupy the same deck in cell (${marker.x}, ${marker.z}) in city "${id}".`,
      );
    }
    occupiedMarkerCells.add(key);
  }

  const terrain = parseTerrain(rawCity['terrain'], id);
  const scenery = parseScenery(rawCity['scenery'], id);
  const scenerySeed = rawCity['scenerySeed'];
  if (scenerySeed !== undefined && (typeof scenerySeed !== 'number' || !Number.isSafeInteger(scenerySeed))) {
    throw new CityLibraryError('malformed-storage-data', `Invalid scenery seed in city "${id}": expected an integer.`);
  }
  const markings = parseMarkings(rawCity['markings'], id);
  return {
    id,
    name,
    cellSize,
    blocks,
    markers,
    ...(terrain === undefined ? {} : { terrain }),
    ...(scenery === undefined ? {} : { scenery }),
    ...(scenerySeed === undefined ? {} : { scenerySeed: 0 + scenerySeed }),
    ...(markings === undefined ? {} : { markings }),
  };
}

function parseStoredCities(raw: string, opening = false): CityDefinition[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new CityLibraryError(
      'malformed-storage-data',
      'Saved cities storage contains malformed JSON.',
      { cause },
    );
  }

  if (!isRecord(parsed)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      'Saved cities storage root must be a JSON object.',
    );
  }

  const version = parsed['version'];
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      'Saved cities storage payload is missing an integer format version.',
    );
  }

  if (version !== CITY_LIBRARY_FORMAT_VERSION && version !== LEGACY_CITY_LIBRARY_FORMAT_VERSION) {
    if (opening) return [createStarterCity()];
    throw new CityLibraryError(
      'unsupported-storage-version',
      `Unsupported saved cities storage version ${version}; expected ${LEGACY_CITY_LIBRARY_FORMAT_VERSION} or ${CITY_LIBRARY_FORMAT_VERSION}.`,
    );
  }

  const rawCities = parsed['cities'];
  // Empty libraries from earlier builds have no saved cities yet.
  if (version === CITY_LIBRARY_FORMAT_VERSION && parsed['reset'] === true && rawCities === undefined) {
    return [createStarterCity()];
  }
  if (!Array.isArray(rawCities) || rawCities.length === 0) {
    throw new CityLibraryError(
      'malformed-storage-data',
      'Saved cities storage payload must contain a non-empty cities array.',
    );
  }

  const seenIds = new Set<string>();
  const cities: CityDefinition[] = [];
  for (const [index, rawCity] of rawCities.entries()) {
    try {
      cities.push(parseStoredCity(rawCity, index, seenIds));
    } catch (error) {
      // A retired piece makes only its own city incompatible.
      if (!opening || !(error instanceof CityLibraryError) || error.code !== 'unsupported-storage-piece') throw error;
      if (rawCity.id === STARTER_CITY_ID) cities.push(createStarterCity());
    }
  }
  return cities.length ? cities : [createStarterCity()];
}

function assertValidStorage(storage: CityLibraryStorage): void {
  if (
    typeof storage !== 'object' ||
    storage === null ||
    typeof storage.getItem !== 'function' ||
    typeof storage.setItem !== 'function'
  ) {
    throw new CityLibraryError(
      'invalid-storage',
      'openCityLibrary requires a synchronous storage object with getItem and setItem methods.',
    );
  }
}

/**
 * Opens a headless saved-cities library backed by synchronous key-value storage.
 *
 * Reads storage on every query and immediately before every mutation. Reuse
 * the opening layout only while the stored bytes match. Web Storage has
 * no cross-process atomic compare-and-swap transaction, so truly simultaneous writes
 * at the exact same instant remain last-write-wins at the browser storage layer.
 */
export function openCityLibrary(storage: CityLibraryStorage): CityLibrary {
  assertValidStorage(storage);

  // Only the library present at launch may fall back to a clean starter.
  // Never apply that fallback to a different payload written by another tab.
  const initial = storage.getItem(CITY_LIBRARY_STORAGE_KEY);
  let opened = initial === null ? undefined : { raw: initial, cities: parseStoredCities(initial, true) };

  function readLatestCities(): CityDefinition[] {
    const raw = storage.getItem(CITY_LIBRARY_STORAGE_KEY);
    if (opened && raw === opened.raw) return opened.cities.slice();
    opened = undefined;
    return raw === null ? [createStarterCity()] : parseStoredCities(raw);
  }

  function persist(cities: readonly CityDefinition[]): void {
    storage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities }));
    opened = undefined;
  }

  function editCity(
    id: string,
    edit: (city: CityDefinition) => CityDefinition | undefined,
  ): CityEdit | undefined {
    const cities = readLatestCities();
    const index = cities.findIndex((city) => city.id === id);
    if (index === -1) return undefined;
    const before = cities[index]!;
    const after = edit(before);
    if (!after || areCityDefinitionsEqual(before, after)) return undefined;
    cities[index] = after;
    persist(cities);
    return { before: cloneCityDefinition(before), after: cloneCityDefinition(after) };
  }

  function applyEdit(id: string, action: CityEditAction): CityEdit | undefined {
    return editCity(id, (city) => {
      function applySculptPlan({ terrain, blocks, markers, markings, reason }: SculptPlan): CityDefinition | undefined {
        if (reason || terrain.length === 0) return undefined;
        const nextMarkings = markings === undefined ? city.markings : markings;
        return nextMarkings === undefined
          ? { ...city, terrain, blocks, markers }
          : { ...city, terrain, blocks, markers, markings: nextMarkings };
      }

      switch (action.kind) {
        case 'place':
          return placeCityBlock(city, action.pieceId, action.coord, action.rotation, action.replace, action.height);
        case 'place-plan':
          return areCityDefinitionsEqual(city, action.expected) ? placeCityBlockPlan(city, action.plan) : undefined;
        case 'terrain': {
          const terrain = editTerrainTile(city.terrain ?? [], action.coord, action.corners);
          return terrain && { ...city, terrain };
        }
        case 'sculpt':
          return applySculptPlan(planSculpt(city, action.stroke));
        case 'sculpt-plan':
          return areCityDefinitionsEqual(city, action.expected) ? applySculptPlan(action.plan) : undefined;
        case 'paint': {
          const terrain = paintTerrainTile(city.terrain ?? [], action.coord, action.paint);
          return terrain && { ...city, terrain };
        }
        case 'paint-scenery':
          return paintScenery(city, action.coord, action.tool);
        case 'erase':
          return eraseCityBlock(city, action.target);
        case 'marker':
          return placeRaceMarker(city, action.type, action.coord);
        case 'marker-plan':
          return areCityDefinitionsEqual(city, action.expected) ? applyRaceMarkerEdit(city, action.plan) : undefined;
        case 'place-marking':
          return placeMarkingInCity(city, action.marking);
        case 'erase-marking':
          return eraseMarkingFromCity(city, action.target);
      }
    });
  }

  return {
    applyEdit,

    resetToDefaults(scope) {
      const cities = readLatestCities();
      const starter = createStarterCity();
      const index = cities.findIndex((city) => city.id === STARTER_CITY_ID);
      if (index < 0) cities.unshift(starter);
      else cities[index] = starter;
      persist(scope === 'all' ? [starter] : cities);
      return starter;
    },

    restoreLayout(expected, target) {
      return editCity(expected.id, (city) => {
        if (!areCityDefinitionsEqual(city, expected) || target.id !== city.id) return undefined;
        return parseStoredCity({
          ...city, blocks: target.blocks, markers: target.markers, terrain: target.terrain,
          scenery: target.scenery, scenerySeed: target.scenerySeed, markings: target.markings,
        }, 0, new Set());
      })?.after;
    },

    list(): readonly CityDefinition[] {
      return readLatestCities().map((city) => cloneCityDefinition(city));
    },

    get(id: string): CityDefinition | undefined {
      if (typeof id !== 'string') {
        return undefined;
      }
      const cities = readLatestCities();
      const found = cities.find((city) => city.id === id);
      return found ? cloneCityDefinition(found) : undefined;
    },

    create(id: string, name: string): CityDefinition {
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new CityLibraryError(
          'invalid-city-id',
          'City id must be a non-empty string.',
        );
      }
      const cities = readLatestCities();
      if (cities.some((city) => city.id === id)) {
        throw new CityLibraryError(
          'duplicate-city-id',
          `A saved city with id "${id}" already exists.`,
        );
      }
      if (typeof name !== 'string' || name.trim().length === 0) {
        throw new CityLibraryError(
          'invalid-city-name',
          'City name must be a non-empty string.',
        );
      }

      const created: CityDefinition = {
        id,
        name,
        cellSize: GRID_CELL_SIZE,
        blocks: [],
        markers: {
          startFinish: null,
          routeCheckpoints: [],
          repairSlots: [],
        },
      };

      persist([...cities, created]);
      return cloneCityDefinition(created);
    },

    placeBlock(
      id: string,
      pieceId: RoadBlockPieceId,
      coord: GridCoord,
      rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
      replace?: PlacedRoadBlock | null,
      height?: BlockHeight,
    ): CityDefinition | undefined {
      return applyEdit(id, { kind: 'place', pieceId, coord, rotation, replace, height })?.after;
    },

    eraseBlock(id: string, target: GridCoord | PlacedRoadBlock): CityDefinition | undefined {
      return applyEdit(id, { kind: 'erase', target })?.after;
    },

    placeRoadBlock(
      id: string,
      pieceId: RoadBlockPieceId,
      coord: GridCoord,
    ): CityDefinition | undefined {
      return isDrivableRoadBlockPieceId(pieceId)
        ? applyEdit(id, { kind: 'place', pieceId, coord, rotation: DEFAULT_BLOCK_ROTATION, replace: null })?.after
        : undefined;
    },

    placeMarker(id, type, coord) {
      return applyEdit(id, { kind: 'marker', type, coord })?.after;
    },
  };
}
