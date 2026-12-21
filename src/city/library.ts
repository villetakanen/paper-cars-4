import {
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  isDrivableRoadBlockPieceId,
  isRoadBlockPieceId,
  type BlockRotation,
  type RoadBlockPieceId,
} from './catalog.js';
import { isValidBlockHeight, type BlockHeight } from './elevation.js';
import {
  copyNormalizedBlock,
  gridCoordKey,
  isIntegerGridCoord,
  isValidBlockRotation,
  normalizeGridCoord,
  planBlockPlacement,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import {
  areCityDefinitionsEqual,
  canPlaceMarkerAt,
  eraseCityBlock,
  listCityMarkers,
  placeCityBlock,
  placeRaceMarker,
  type CityDefinition,
  type CityMarkers,
  type RaceMarkerType,
} from './markers.js';
import { createStarterCity } from './starterCity.js';
import {
  copyTerrainTile, editTerrainTile, isTerrainCorners, isTerrainPaint, paintTerrainTile,
  type TerrainCorners, type TerrainPaint, type TerrainTile,
} from './terrain.js';

export const CITY_LIBRARY_STORAGE_KEY = 'paper-cars-4.saved-cities';
declare const __CITY_LIBRARY_SPEC_REVISION__: string;
export const CITY_LIBRARY_SPEC_REVISION = __CITY_LIBRARY_SPEC_REVISION__;
const LEGACY_CITY_LIBRARY_FORMAT_VERSION = 1;
export const CITY_LIBRARY_FORMAT_VERSION = 2;

export interface CityLibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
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
  | { readonly kind: 'terrain'; readonly coord: GridCoord; readonly corners: TerrainCorners }
  | { readonly kind: 'paint'; readonly coord: GridCoord; readonly paint: TerrainPaint }
  | { readonly kind: 'erase'; readonly target: GridCoord | PlacedRoadBlock }
  | { readonly kind: 'marker'; readonly type: RaceMarkerType; readonly coord: GridCoord };

export interface CityLibrary {
  list(): readonly CityDefinition[];
  get(id: string): CityDefinition | undefined;
  create(id: string, name: string): CityDefinition;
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
  placeMarker(id: string, type: RaceMarkerType, coord: GridCoord): CityDefinition | undefined;
}

export type CityLibraryHandle = CityLibrary;

export type CityLibraryErrorCode =
  | 'invalid-storage'
  | 'malformed-storage-data'
  | 'unsupported-storage-version'
  | 'stale-spec-revision'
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

type PersistedCityLibraryEnvelope = {
  readonly version: typeof CITY_LIBRARY_FORMAT_VERSION;
  readonly specRevision: string;
} & ({ readonly reset: true } | { readonly cities: readonly CityDefinition[] });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cloneCityDefinition(city: CityDefinition): CityDefinition {
  return {
    id: city.id,
    name: city.name,
    cellSize: city.cellSize,
    blocks: city.blocks.map(copyNormalizedBlock),
    markers: {
      startFinish:
        city.markers.startFinish === null ? null : normalizeGridCoord(city.markers.startFinish),
      routeCheckpoints: city.markers.routeCheckpoints.map((coord) => normalizeGridCoord(coord)),
      repairSlots: city.markers.repairSlots.map((coord) => normalizeGridCoord(coord)),
    },
    ...(city.terrain === undefined ? {} : { terrain: city.terrain.map((tile) => copyTerrainTile(tile, tile.corners, tile.paint)) }),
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

function parseCoordArray(value: unknown, context: string): GridCoord[] {
  if (!Array.isArray(value)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      `Invalid ${context}: expected an array of grid coordinates.`,
    );
  }
  return value.map((item, index) => parseGridCoord(item, `${context}[${index}]`));
}

function migrateStoredPieceId(value: unknown): unknown {
  switch (value) {
    case 'building-type-a': return 'building-rowhouse';
    case 'building-type-c': return 'building-shopfront';
    case 'building-type-h': return 'building-cottage';
    case 'building-type-i': return 'building-corner-house';
    default: return value;
  }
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
      throw new CityLibraryError('malformed-storage-data', `Invalid paint for ${context}: expected grass or pavement.`);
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
    // Canonicalize in memory so reads (including direct race entry) never need a write.
    const pieceId = migrateStoredPieceId(rawBlock['pieceId']);
    if (typeof pieceId !== 'string' || !isRoadBlockPieceId(pieceId)) {
      throw new CityLibraryError(
        'malformed-storage-data',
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
    const plan = planBlockPlacement(blocks, pieceId, coord, rotation, null, rawBlock);
    if (!plan) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Overlapping block at (${coord.x}, ${coord.z}) in city "${id}".`,
      );
    }
    blocks.push(plan.candidate);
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
      : parseGridCoord(rawStartFinish, `city "${id}" markers.startFinish`);
  const routeCheckpoints = parseCoordArray(
    rawMarkers['routeCheckpoints'],
    `city "${id}" markers.routeCheckpoints`,
  );
  const repairSlots = parseCoordArray(
    rawMarkers['repairSlots'],
    `city "${id}" markers.repairSlots`,
  );

  const markers: CityMarkers = {
    startFinish,
    routeCheckpoints,
    repairSlots,
  };

  const occupiedMarkerCells = new Set<string>();
  const noMarkers: CityMarkers = { startFinish: null, routeCheckpoints: [], repairSlots: [] };
  for (const marker of listCityMarkers(markers)) {
    const key = gridCoordKey(marker);
    // Legacy saves may lack today's type-specific clearance, but still need road support.
    if (!canPlaceMarkerAt(blocks, noMarkers, marker, 'repair-slot', id)) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Marker "${marker.type}" at (${marker.x}, ${marker.z}) in city "${id}" has no drivable road support.`,
      );
    }
    if (occupiedMarkerCells.has(key)) {
      throw new CityLibraryError(
        'malformed-storage-data',
        `Multiple markers occupy cell (${marker.x}, ${marker.z}) in city "${id}".`,
      );
    }
    occupiedMarkerCells.add(key);
  }

  const terrain = parseTerrain(rawCity['terrain'], id);
  return {
    id,
    name,
    cellSize,
    blocks,
    markers,
    ...(terrain === undefined ? {} : { terrain }),
  };
}

function parseStoredCities(raw: string): CityDefinition[] | undefined {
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

  if (parsed['specRevision'] !== CITY_LIBRARY_SPEC_REVISION) return undefined;

  const version = parsed['version'];
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new CityLibraryError(
      'malformed-storage-data',
      'Saved cities storage payload is missing an integer format version.',
    );
  }

  if (version !== CITY_LIBRARY_FORMAT_VERSION && version !== LEGACY_CITY_LIBRARY_FORMAT_VERSION) {
    throw new CityLibraryError(
      'unsupported-storage-version',
      `Unsupported saved cities storage version ${version}; expected ${LEGACY_CITY_LIBRARY_FORMAT_VERSION} or ${CITY_LIBRARY_FORMAT_VERSION}.`,
    );
  }

  const rawCities = parsed['cities'];
  // A reset claims this revision without saving a copy of the starter.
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
  return rawCities.map((rawCity, index) => parseStoredCity(rawCity, index, seenIds));
}

function serializeCities(cities: readonly CityDefinition[] | null): string {
  const envelope: PersistedCityLibraryEnvelope = {
    version: CITY_LIBRARY_FORMAT_VERSION,
    specRevision: CITY_LIBRARY_SPEC_REVISION,
    ...(cities === null ? { reset: true } : { cities: cities.map((city) => cloneCityDefinition(city)) }),
  };
  return JSON.stringify(envelope);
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
 * Reads and validates the latest persisted envelope on every query and immediately
 * before every mutation so multiple open tabs or library handles do not clobber
 * each other's saved cities with a stale cached envelope. Note that Web Storage has
 * no cross-process atomic compare-and-swap transaction, so truly simultaneous writes
 * at the exact same instant remain last-write-wins at the browser storage layer.
 */
export function openCityLibrary(storage: CityLibraryStorage): CityLibrary {
  assertValidStorage(storage);

  let stale = false;

  function readLatestCities(): CityDefinition[] {
    if (!stale) {
      const raw = storage.getItem(CITY_LIBRARY_STORAGE_KEY);
      if (raw === null) return [createStarterCity()];
      const cities = parseStoredCities(raw);
      if (cities !== undefined) return cities;
      stale = true;
    }
    throw new CityLibraryError(
      'stale-spec-revision',
      'Another version of the game has opened saved cities. Reload the page to continue.',
    );
  }

  function persist(nextCities: readonly CityDefinition[]): void {
    const payload = serializeCities(nextCities);
    storage.setItem(CITY_LIBRARY_STORAGE_KEY, payload);
  }

  // Only initialization may replace a different revision. Keep a revision marker
  // after a reset so older open handles see the change before the first new save.
  const initial = storage.getItem(CITY_LIBRARY_STORAGE_KEY);
  if (initial !== null && parseStoredCities(initial) === undefined) {
    storage.setItem(CITY_LIBRARY_STORAGE_KEY, serializeCities(null));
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
      switch (action.kind) {
        case 'place':
          return placeCityBlock(city, action.pieceId, action.coord, action.rotation, action.replace, action.height);
        case 'terrain': {
          const terrain = editTerrainTile(city.terrain ?? [], action.coord, action.corners);
          return terrain && { ...city, terrain };
        }
        case 'paint': {
          const terrain = paintTerrainTile(city.terrain ?? [], action.coord, action.paint);
          return terrain && { ...city, terrain };
        }
        case 'erase':
          return eraseCityBlock(city, action.target);
        case 'marker':
          return placeRaceMarker(city, action.type, action.coord);
      }
    });
  }

  return {
    applyEdit,

    restoreLayout(expected, target) {
      return editCity(expected.id, (city) => {
        if (!areCityDefinitionsEqual(city, expected) || target.id !== city.id) return undefined;
        return parseStoredCity({
          ...city, blocks: target.blocks, markers: target.markers, terrain: target.terrain,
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
