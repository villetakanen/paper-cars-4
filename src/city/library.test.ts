import { describe, expect, it } from 'vitest';
import { createRaceState, prepareRaceCourse, stepRace, type DriveInput } from '../mode2/race.js';
import {
  BLOCK_ROTATIONS,
  BUILDING_BLOCK_PIECES,
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  CityLibraryError,
  DEFAULT_BLOCK_ROTATION,
  DRIVABLE_ROAD_BLOCK_PIECES,
  GRID_CELL_SIZE,
  ROAD_BLOCK_PIECES,
  SCENERY_BLOCK_PIECES,
  STARTER_CITY,
  STARTER_CITY_ID,
  STARTER_CITY_NAME,
  canPlaceRoadBlockAt,
  getBlockAt,
  getRoadBlockPiece,
  hasMarkerPrerequisites,
  isDrivableRoadBlockPieceId,
  listCityMarkers,
  openCityLibrary,
  placeRoadBlockAt,
  validateCityMarkerPrerequisites,
  type BlockRotation,
  type CityDefinition,
  type CityLibraryStorage,
  type GridCoord,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from './index.js';

interface MemoryStorage extends CityLibraryStorage {
  readonly data: Map<string, string>;
  getCalls: number;
  setCalls: number;
}

function createMemoryStorage(initialValue?: string): MemoryStorage {
  const data = new Map<string, string>();
  if (initialValue !== undefined) {
    data.set(CITY_LIBRARY_STORAGE_KEY, initialValue);
  }
  const storage: MemoryStorage = {
    data,
    getCalls: 0,
    setCalls: 0,
    getItem(key: string): string | null {
      storage.getCalls += 1;
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      storage.setCalls += 1;
      data.set(key, value);
    },
  };
  return storage;
}

describe('Headless editable grid & saved-city library', () => {
  it('preloads the race-ready starter city on empty storage without DOM, Three.js, or browser crypto', () => {
    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);

    expect(storage.getCalls).toBe(1);
    expect(storage.setCalls).toBe(0);

    const listed = library.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toEqual(STARTER_CITY);

    const starter = library.get(STARTER_CITY_ID);
    expect(starter).toBeDefined();
    expect(starter!.id).toBe(STARTER_CITY_ID);
    expect(starter!.name).toBe(STARTER_CITY_NAME);
    expect(starter!.cellSize).toBe(GRID_CELL_SIZE);
    expect(hasMarkerPrerequisites(starter!)).toBe(true);
    expect(listCityMarkers(starter!.markers)).toEqual(listCityMarkers(STARTER_CITY.markers));
  });

  it('migrates only legacy houses when reading an edited starter or custom city, including direct race entry', () => {
    const aliases = [
      ['building-type-a', 'building-rowhouse'], ['building-type-c', 'building-shopfront'],
      ['building-type-h', 'building-cottage'], ['building-type-i', 'building-corner-house'],
    ] as const;
    function props(legacy: boolean, x: number, z: number) {
      return aliases.map(([oldId, style], i) => ({
        x: x + i, z, pieceId: legacy ? oldId : style, rotation: BLOCK_ROTATIONS[i]!,
      }));
    }
    function starter(legacy: boolean) {
      return { ...STARTER_CITY, blocks: [
        ...STARTER_CITY.blocks.map((block) => getRoadBlockPiece(block.pieceId)?.generatedBuildingStyle
          ? { ...block, pieceId: 'terrain-sand-block', rotation: 0 } : block),
        ...props(legacy, 4, 0),
      ] };
    }
    const customRoads: CityDefinition = {
      id: 'legacy-custom', name: 'Legacy Custom', cellSize: GRID_CELL_SIZE,
      blocks: [-2, -1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'pavement-road', rotation: 0 })),
      markers: {
        startFinish: { x: 0, z: 0 }, routeCheckpoints: [{ x: 0, z: -2 }, { x: 0, z: -1 }],
        repairSlots: [{ x: 0, z: 1 }],
      },
    };
    function custom(legacy: boolean) {
      return { ...customRoads, blocks: [
        ...customRoads.blocks, ...props(legacy, 2, 0),
        { x: 2, z: 1, pieceId: 'terrain-sand-block', rotation: 270 },
        { x: 3, z: 1, pieceId: 'tree-oak-fall', rotation: 180 },
      ] };
    }
    const sibling = { ...customRoads, id: 'untouched' };
    const raw = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [starter(true), custom(true), sibling] });
    const storage = createMemoryStorage(raw);
    const library = openCityLibrary(storage);
    const expected = [starter(false), custom(false), sibling];
    expect(library.list()).toEqual(expected);
    expect(openCityLibrary(storage).list()).toEqual(expected);
    for (const [id] of aliases) expect(getRoadBlockPiece(id)).toBeUndefined();

    const starterCourse = prepareRaceCourse(library.get(STARTER_CITY_ID)!);
    expect(starterCourse.city).toEqual(expected[0]);
    expect(createRaceState(starterCourse, ['sports']).cars[0].z).toBe(3);
    expect(createRaceState(starterCourse, ['sports', 'jeep']).cars.map(({ x, z }) => ({
      x: Math.round(x), z: Math.round(z),
    }))).toEqual([STARTER_CITY.markers.startFinish, STARTER_CITY.markers.startFinish]);

    const course = prepareRaceCourse(library.get(customRoads.id)!);
    expect(course.city).toEqual(expected[1]);
    let run = createRaceState(course, ['sports']);
    const forward: DriveInput = { accelerate: true, brake: false, left: false, right: false };
    const reverse = { ...forward, accelerate: false, brake: true };
    for (let tick = 0; tick < 600 && run.finishSeconds === null; tick += 1) {
      run = stepRace(course, run, [run.cars[0].checkpointsCleared === 0 ? forward : reverse], 1 / 120);
    }
    expect(run.cars[0].checkpointsCleared).toBe(2);
    expect(run.finishSeconds).toBeGreaterThan(0);
    expect(storage.setCalls).toBe(0);
    expect(storage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(raw);

    const cell = { x: 2, z: 0 };
    const adjacent = { x: 3, z: 0, pieceId: 'building-shopfront', rotation: 90 };
    const replaced = library.placeBlock(customRoads.id, 'building-cottage', cell, 270)!;
    expect(getBlockAt(replaced.blocks, cell)).toEqual({ ...cell, pieceId: 'building-cottage', rotation: 270 });
    expect(getBlockAt(replaced.blocks, adjacent)).toEqual(adjacent);
    library.eraseBlock(customRoads.id, cell);
    const reopened = openCityLibrary(storage);
    const canonicalCustom = custom(false);
    expect(reopened.get(customRoads.id)).toEqual({
      ...canonicalCustom, blocks: canonicalCustom.blocks.filter(({ x, z }) => x !== cell.x || z !== cell.z),
    });
    expect(reopened.get(STARTER_CITY_ID)).toEqual(starter(false));
    expect(reopened.get(sibling.id)).toEqual(sibling);
    for (const [id] of aliases) expect(storage.getItem(CITY_LIBRARY_STORAGE_KEY)).not.toContain(id);
  });

  it('places all curated drivable road pieces at unbounded integer coordinates with default kit orientation (rotation 0)', () => {
    expect(DRIVABLE_ROAD_BLOCK_PIECES).toHaveLength(12);
    expect(BUILDING_BLOCK_PIECES.map((piece) => piece.id)).toEqual([
      'building-rowhouse',
      'building-shopfront',
      'building-cottage',
      'building-corner-house',
    ]);
    expect(SCENERY_BLOCK_PIECES.map((piece) => piece.id)).toEqual([
      'terrain-grass',
      'terrain-grass-block',
      'terrain-sand-block',
      'tree-oak-fall',
      'tree-detailed-fall',
      'tree-default-fall',
      'tree-fat-fall',
      'tree-simple-fall',
      'tree-small-fall',
      'tree-tall-fall',
      'tree-cone-fall',
    ]);
    expect(ROAD_BLOCK_PIECES).toHaveLength(
      DRIVABLE_ROAD_BLOCK_PIECES.length +
        BUILDING_BLOCK_PIECES.length +
        SCENERY_BLOCK_PIECES.length,
    );

    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);
    const created = library.create('custom-catalog-test', 'Catalog Test City');
    expect(created).toEqual({
      id: 'custom-catalog-test',
      name: 'Catalog Test City',
      cellSize: GRID_CELL_SIZE,
      blocks: [],
      markers: {
        startFinish: null,
        routeCheckpoints: [],
        repairSlots: [],
      },
    });

    const farCoords: GridCoord[] = [
      { x: -120, z: -85 },
      { x: -12, z: 0 },
      { x: -1, z: 1 },
      { x: 0, z: 0 },
      { x: 0, z: 1 },
      { x: 1, z: 0 },
      { x: 4, z: -7 },
      { x: 15, z: 22 },
      { x: 42, z: -99 },
      { x: 100, z: 100 },
      { x: -250, z: 310 },
      { x: 512, z: -512 },
    ];

    DRIVABLE_ROAD_BLOCK_PIECES.forEach((piece, index) => {
      expect(isDrivableRoadBlockPieceId(piece.id)).toBe(true);
      const coord = farCoords[index]!;
      const updated = library.placeRoadBlock('custom-catalog-test', piece.id, coord);
      expect(updated).toBeDefined();
      const placed = getBlockAt(updated!.blocks, coord);
      expect(placed).toEqual({
        x: coord.x,
        z: coord.z,
        pieceId: piece.id,
        rotation: DEFAULT_BLOCK_ROTATION,
      });
      expect(placed!.rotation).toBe(0);
    });

    // Normalizes -0 coordinates to +0.
    const negZeroLibrary = openCityLibrary(createMemoryStorage());
    negZeroLibrary.create('neg-zero', 'Negative Zero');
    const negZeroSnap = negZeroLibrary.placeRoadBlock('neg-zero', 'pavement-road', {
      x: -0,
      z: -0,
    });
    expect(negZeroSnap).toBeDefined();
    expect(Object.is(negZeroSnap!.blocks[0]!.x, 0)).toBe(true);
    expect(Object.is(negZeroSnap!.blocks[0]!.z, 0)).toBe(true);
  });

  it('maintains separate cities A and B, reopens across sessions, edits A then starter in place with all markers/order/rotations preserved and no duplicates', () => {
    const storage = createMemoryStorage();

    // Session 1: create separate cities A and B and author distinct road layouts.
    const session1 = openCityLibrary(storage);
    const cityACreated = session1.create('city-a', 'Harbor Sprint');
    const cityBCreated = session1.create('city-b', 'Parkway Loop');

    expect(cityACreated.id).toBe('city-a');
    expect(cityACreated.name).toBe('Harbor Sprint');
    expect(cityBCreated.id).toBe('city-b');
    expect(cityBCreated.name).toBe('Parkway Loop');

    session1.placeRoadBlock('city-a', 'pavement-road', { x: 0, z: 0 });
    session1.placeRoadBlock('city-a', 'pavement-road-corner', { x: 0, z: -1 });
    const cityASession1 = session1.placeRoadBlock('city-a', 'tunnel-open', { x: 1, z: -1 })!;

    session1.placeRoadBlock('city-b', 'grass-road', { x: -10, z: 5 });
    const cityBSession1 = session1.placeRoadBlock('city-b', 'grass-road-junction', {
      x: -10,
      z: 6,
    })!;

    expect(cityASession1.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
      { x: 0, z: -1, pieceId: 'pavement-road-corner', rotation: 0 },
      { x: 1, z: -1, pieceId: 'tunnel-open', rotation: 0 },
    ]);
    expect(cityBSession1.blocks).toEqual([
      { x: -10, z: 5, pieceId: 'grass-road', rotation: 0 },
      { x: -10, z: 6, pieceId: 'grass-road-junction', rotation: 0 },
    ]);
    // Starter city was untouched in session 1.
    expect(session1.get(STARTER_CITY_ID)).toEqual(STARTER_CITY);
    expect(session1.list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
      'city-b',
    ]);

    // Session 2: reopen from persisted storage in a new library instance.
    const session2 = openCityLibrary(storage);
    expect(session2.list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
      'city-b',
    ]);
    expect(session2.get(STARTER_CITY_ID)).toEqual(STARTER_CITY);
    expect(session2.get('city-a')).toEqual(cityASession1);
    expect(session2.get('city-b')).toEqual(cityBSession1);

    // Edit City A first, then edit the preloaded starter city in place.
    const cityASession2 = session2.placeRoadBlock('city-a', 'pavement-road-crossing', {
      x: 2,
      z: -1,
    })!;
    expect(cityASession2.blocks).toHaveLength(4);
    expect(getBlockAt(cityASession2.blocks, { x: 2, z: -1 })).toEqual({
      x: 2,
      z: -1,
      pieceId: 'pavement-road-crossing',
      rotation: 0,
    });

    session2.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: 4, z: 0 });
    const starterEdited = session2.placeRoadBlock(STARTER_CITY_ID, 'grass-road-corner', {
      x: -4,
      z: -3,
    })!;

    // Starter city updated in place: 49 original blocks (with rotations 0, 90, 180, 270) + 2 new blocks.
    expect(starterEdited.id).toBe(STARTER_CITY_ID);
    expect(starterEdited.name).toBe(STARTER_CITY_NAME);
    expect(starterEdited.blocks).toHaveLength(STARTER_CITY.blocks.length + 2);
    expect(starterEdited.blocks.slice(0, STARTER_CITY.blocks.length)).toEqual(STARTER_CITY.blocks);
    expect(getBlockAt(starterEdited.blocks, { x: 4, z: 0 })).toEqual({
      x: 4,
      z: 0,
      pieceId: 'pavement-road',
      rotation: 0,
    });
    expect(getBlockAt(starterEdited.blocks, { x: -4, z: -3 })).toEqual({
      x: -4,
      z: -3,
      pieceId: 'grass-road-corner',
      rotation: 0,
    });

    // Verify all non-zero block rotations and all starter markers + route checkpoint order remain intact.
    const starterRotations = new Set(starterEdited.blocks.map((block) => block.rotation));
    expect([...starterRotations].sort((a, b) => a - b)).toEqual([0, 90, 180, 270]);
    expect(starterEdited.markers).toEqual(STARTER_CITY.markers);
    expect(listCityMarkers(starterEdited.markers)).toEqual([
      { type: 'start-finish', x: -1, z: 3 },
      { type: 'route-checkpoint', x: -3, z: 1, order: 1 },
      { type: 'route-checkpoint', x: -1, z: -3, order: 2 },
      { type: 'route-checkpoint', x: 3, z: -1, order: 3 },
      { type: 'route-checkpoint', x: 0, z: 1, order: 4 },
      { type: 'repair-slot', x: 2, z: 3 },
      { type: 'repair-slot', x: 0, z: -1 },
    ]);
    expect(hasMarkerPrerequisites(starterEdited)).toBe(true);

    // No duplicate entries created; City A and City B remain intact.
    expect(session2.list()).toHaveLength(3);
    expect(session2.list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
      'city-b',
    ]);
    expect(session2.get('city-a')).toEqual(cityASession2);
    expect(session2.get('city-b')).toEqual(cityBSession1);

    // Session 3: reopen once more to verify full persisted round-trip of edited starter, edited A, and untouched B.
    const session3 = openCityLibrary(storage);
    expect(session3.list()).toEqual([starterEdited, cityASession2, cityBSession1]);
    expect(session3.get(STARTER_CITY_ID)).toEqual(starterEdited);
    expect(session3.get('city-a')).toEqual(cityASession2);
    expect(session3.get('city-b')).toEqual(cityBSession1);
  });

  it('returns isolated snapshots so mutating returned cities cannot corrupt library state', () => {
    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);
    const created = library.create('city-snap', 'Snapshot City');
    (created.blocks as PlacedRoadBlock[]).push({
      x: 99,
      z: 99,
      pieceId: 'pavement-road',
      rotation: 0,
    });
    expect(library.get('city-snap')!.blocks).toEqual([]);

    const afterPlace = library.placeRoadBlock('city-snap', 'pavement-road', { x: 1, z: 2 })!;
    (afterPlace.blocks[0] as { x: number }).x = 777;
    expect(library.get('city-snap')!.blocks).toEqual([
      { x: 1, z: 2, pieceId: 'pavement-road', rotation: 0 },
    ]);

    const starterSnap = library.get(STARTER_CITY_ID)!;
    (starterSnap.markers.routeCheckpoints as GridCoord[]).reverse();
    (starterSnap.markers.repairSlots as GridCoord[]).pop();
    expect(library.get(STARTER_CITY_ID)!.markers).toEqual(STARTER_CITY.markers);

    const listed = library.list() as CityDefinition[];
    listed.pop();
    expect(library.list()).toHaveLength(2);
  });

  it('rejects occupied cells, non-integer coordinates, non-drivable or unknown pieces, and unknown city IDs without writing storage', () => {
    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);
    library.create('city-a', 'City A');
    library.placeRoadBlock('city-a', 'pavement-road', { x: 0, z: 0 });
    const writesBaseline = storage.setCalls;

    // Occupied cell in user city (no replacement).
    expect(canPlaceRoadBlockAt(library.get('city-a')!.blocks, 'grass-road', { x: 0, z: 0 })).toBe(
      false,
    );
    expect(library.placeRoadBlock('city-a', 'grass-road', { x: 0, z: 0 })).toBeUndefined();

    // Occupied drivable road cell and occupied scenery cell in starter city (no replacement).
    expect(library.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: 0, z: 0 })).toBeUndefined();
    expect(
      library.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: -1, z: -1 }),
    ).toBeUndefined();

    // Non-integer coordinates.
    for (const badCoord of [
      { x: 0.5, z: 0 },
      { x: 0, z: -1.25 },
      { x: Number.NaN, z: 0 },
      { x: Number.POSITIVE_INFINITY, z: 0 },
      { x: 0, z: Number.NEGATIVE_INFINITY },
    ]) {
      expect(canPlaceRoadBlockAt([], 'pavement-road', badCoord)).toBe(false);
      expect(placeRoadBlockAt([], 'pavement-road', badCoord)).toBeUndefined();
      expect(library.placeRoadBlock('city-a', 'pavement-road', badCoord)).toBeUndefined();
    }

    // Non-drivable scenery pieces and unknown piece IDs.
    for (const nonDrivableId of [
      'terrain-grass',
      'terrain-grass-block',
      'terrain-sand-block',
      'unknown-piece' as RoadBlockPieceId,
    ] as const) {
      expect(canPlaceRoadBlockAt([], nonDrivableId, { x: 5, z: 5 })).toBe(false);
      expect(placeRoadBlockAt([], nonDrivableId, { x: 5, z: 5 })).toBeUndefined();
      expect(library.placeRoadBlock('city-a', nonDrivableId, { x: 5, z: 5 })).toBeUndefined();
    }

    // Unknown city ID.
    expect(library.placeRoadBlock('missing-city', 'pavement-road', { x: 5, z: 5 })).toBeUndefined();
    expect(library.get('missing-city')).toBeUndefined();

    // None of the rejected attempts touched storage or altered city state.
    expect(storage.setCalls).toBe(writesBaseline);
    expect(library.get('city-a')!.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    ]);
    expect(library.get(STARTER_CITY_ID)).toEqual(STARTER_CITY);
  });

  it('validates city creation IDs and names without overwriting existing entries or touching storage', () => {
    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);
    library.create('city-a', 'City A');
    const writesBaseline = storage.setCalls;

    expect(() => library.create('', 'Valid Name')).toThrowError(CityLibraryError);
    expect(() => library.create('   ', 'Valid Name')).toThrowError(CityLibraryError);
    expect(() => library.create('city-b', '')).toThrowError(CityLibraryError);
    expect(() => library.create('city-b', '   ')).toThrowError(CityLibraryError);

    // Duplicate IDs (both preloaded starter ID and existing custom ID).
    expect(() => library.create(STARTER_CITY_ID, 'Overwrite Starter')).toThrowError(
      CityLibraryError,
    );
    expect(() => library.create('city-a', 'Overwrite City A')).toThrowError(CityLibraryError);

    expect(storage.setCalls).toBe(writesBaseline);
    expect(library.get('city-a')!.name).toBe('City A');
    expect(library.get(STARTER_CITY_ID)!.name).toBe(STARTER_CITY_NAME);
  });

  it('refuses to silently overwrite stored data on malformed JSON, unsupported versions, or invalid city payloads', () => {
    const unsupportedFutureSave = JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION + 1,
      cities: [STARTER_CITY],
    });
    const futureStorage = createMemoryStorage(unsupportedFutureSave);
    expect(() => openCityLibrary(futureStorage)).toThrowError(CityLibraryError);
    try {
      openCityLibrary(futureStorage);
    } catch (error) {
      expect(error).toBeInstanceOf(CityLibraryError);
      expect((error as CityLibraryError).code).toBe('unsupported-storage-version');
    }
    expect(futureStorage.setCalls).toBe(0);
    expect(futureStorage.data.get(CITY_LIBRARY_STORAGE_KEY)).toBe(unsupportedFutureSave);

    const malformedPayloads: string[] = [
      '',
      '{not-valid-json',
      'null',
      '[]',
      JSON.stringify({ cities: [STARTER_CITY] }),
      JSON.stringify({ version: '1', cities: [STARTER_CITY] }),
      JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [] }),
      // Duplicate city IDs
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [STARTER_CITY, STARTER_CITY],
      }),
      // Invalid block piece
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'bad-piece',
            name: 'Bad Piece',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'not-a-piece', rotation: 0 }],
            markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
          },
        ],
      }),
      // Invalid block rotation
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'bad-rot',
            name: 'Bad Rotation',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 45 }],
            markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
          },
        ],
      }),
      // Duplicate block coordinate
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'dup-cell',
            name: 'Duplicate Cell',
            cellSize: GRID_CELL_SIZE,
            blocks: [
              { x: 1, z: 1, pieceId: 'pavement-road', rotation: 0 },
              { x: 1, z: 1, pieceId: 'grass-road', rotation: 90 },
            ],
            markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
          },
        ],
      }),
      // Marker on empty cell
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'bad-marker',
            name: 'Marker On Empty Cell',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
            markers: {
              startFinish: { x: 9, z: 9 },
              routeCheckpoints: [],
              repairSlots: [],
            },
          },
        ],
      }),
      // Marker on non-drivable scenery block
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'scenery-marker',
            name: 'Marker On Scenery',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'terrain-grass', rotation: 0 }],
            markers: {
              startFinish: { x: 0, z: 0 },
              routeCheckpoints: [],
              repairSlots: [],
            },
          },
        ],
      }),
      // Duplicate marker cell
      JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [
          {
            id: 'dup-marker',
            name: 'Duplicate Marker Cell',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
            markers: {
              startFinish: { x: 0, z: 0 },
              routeCheckpoints: [{ x: 0, z: 0 }],
              repairSlots: [],
            },
          },
        ],
      }),
    ];

    for (const payload of malformedPayloads) {
      const storage = createMemoryStorage(payload);
      expect(() => openCityLibrary(storage)).toThrowError(CityLibraryError);
      expect(storage.setCalls).toBe(0);
      expect(storage.data.get(CITY_LIBRARY_STORAGE_KEY)).toBe(payload);
    }
  });

  it('surfaces synchronous storage read/write failures and preserves consistent in-memory state on failed writes', () => {
    // 1. Storage read failure on openCityLibrary is not hidden.
    const unreadableStorage: CityLibraryStorage = {
      getItem(): string | null {
        throw new Error('SecurityError: storage read blocked');
      },
      setItem(): void {},
    };
    expect(() => openCityLibrary(unreadableStorage)).toThrow(
      'SecurityError: storage read blocked',
    );

    // 2. Storage write failure on create / placeRoadBlock rolls back in-memory mutation and preserves last valid save.
    let failWrites = false;
    const baseStorage = createMemoryStorage();
    const controllableStorage: CityLibraryStorage = {
      getItem(key: string): string | null {
        return baseStorage.getItem(key);
      },
      setItem(key: string, value: string): void {
        if (failWrites) {
          throw new Error('QuotaExceededError: storage full');
        }
        baseStorage.setItem(key, value);
      },
    };

    const library = openCityLibrary(controllableStorage);
    library.create('city-a', 'City A');
    library.placeRoadBlock('city-a', 'pavement-road', { x: 0, z: 0 });
    const lastValidPayload = baseStorage.data.get(CITY_LIBRARY_STORAGE_KEY);
    expect(lastValidPayload).toBeDefined();

    failWrites = true;

    expect(() => library.create('city-b', 'City B')).toThrow(
      'QuotaExceededError: storage full',
    );
    expect(library.get('city-b')).toBeUndefined();
    expect(library.list().map((city) => city.id)).toEqual([STARTER_CITY_ID, 'city-a']);

    expect(() =>
      library.placeRoadBlock('city-a', 'grass-road', { x: 1, z: 0 }),
    ).toThrow('QuotaExceededError: storage full');
    expect(library.get('city-a')!.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    ]);

    expect(() =>
      library.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: 4, z: 0 }),
    ).toThrow('QuotaExceededError: storage full');
    expect(library.get(STARTER_CITY_ID)).toEqual(STARTER_CITY);

    // Underlying last valid persisted snapshot was never corrupted.
    expect(baseStorage.data.get(CITY_LIBRARY_STORAGE_KEY)).toBe(lastValidPayload);
    expect(openCityLibrary(baseStorage).list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
    ]);
  });

  it('reloads latest storage state across two concurrently open library instances without clobbering other cities or bypassing duplicate/malformed checks', () => {
    const sharedStorage = createMemoryStorage();

    // Both tabs open while storage is still empty (lazy starter initialization, zero writes).
    const tabA = openCityLibrary(sharedStorage);
    const tabB = openCityLibrary(sharedStorage);
    expect(sharedStorage.setCalls).toBe(0);
    expect(tabA.list()).toEqual([STARTER_CITY]);
    expect(tabB.list()).toEqual([STARTER_CITY]);
    expect(sharedStorage.setCalls).toBe(0);

    // Tab A creates City A and places a road block.
    tabA.create('city-a', 'Harbor Loop');
    tabA.placeRoadBlock('city-a', 'pavement-road', { x: 0, z: 0 });

    // Tab B immediately sees City A on reads and rejects duplicate ID creation without writing.
    expect(tabB.list().map((city) => city.id)).toEqual([STARTER_CITY_ID, 'city-a']);
    expect(tabB.get('city-a')?.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    ]);

    const writesBeforeDuplicate = sharedStorage.setCalls;
    expect(() => tabB.create('city-a', 'Duplicate Harbor')).toThrowError(CityLibraryError);
    try {
      tabB.create('city-a', 'Duplicate Harbor');
    } catch (error) {
      expect(error).toBeInstanceOf(CityLibraryError);
      expect((error as CityLibraryError).code).toBe('duplicate-city-id');
    }
    expect(sharedStorage.setCalls).toBe(writesBeforeDuplicate);

    // Tab B creates City B, places blocks in City B, and extends Starter City without wiping City A.
    tabB.create('city-b', 'Summit Pass');
    tabB.placeRoadBlock('city-b', 'grass-road', { x: 2, z: -1 });
    tabB.placeRoadBlock(STARTER_CITY_ID, 'pavement-road-pedestrian', { x: 4, z: 0 });

    expect(tabA.list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
      'city-b',
    ]);
    expect(tabA.get('city-a')?.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    ]);
    expect(tabA.get('city-b')?.blocks).toEqual([
      { x: 2, z: -1, pieceId: 'grass-road', rotation: 0 },
    ]);

    // Sequential edits to the same city across both live handles preserve blocks from both tabs
    // and reject cells occupied by the other tab.
    const writesBeforeOccupied = sharedStorage.setCalls;
    expect(tabA.placeRoadBlock('city-b', 'tunnel-open', { x: 2, z: -1 })).toBeUndefined();
    expect(sharedStorage.setCalls).toBe(writesBeforeOccupied);

    tabA.placeRoadBlock('city-b', 'tunnel-open', { x: 3, z: -1 });
    tabB.placeRoadBlock('city-a', 'pavement-road-corner', { x: 1, z: 0 });

    const verifier = openCityLibrary(sharedStorage);
    expect(verifier.list().map((city) => city.id)).toEqual([
      STARTER_CITY_ID,
      'city-a',
      'city-b',
    ]);
    expect(verifier.get('city-a')?.blocks).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
      { x: 1, z: 0, pieceId: 'pavement-road-corner', rotation: 0 },
    ]);
    expect(verifier.get('city-b')?.blocks).toEqual([
      { x: 2, z: -1, pieceId: 'grass-road', rotation: 0 },
      { x: 3, z: -1, pieceId: 'tunnel-open', rotation: 0 },
    ]);
    expect(verifier.get(STARTER_CITY_ID)?.blocks).toHaveLength(STARTER_CITY.blocks.length + 1);
    expect(verifier.get(STARTER_CITY_ID)?.markers).toEqual(STARTER_CITY.markers);

    // If external malformed data is written while handles are live, mutations refuse to overwrite it.
    const corruptPayload = '{malformed-external-write';
    sharedStorage.data.set(CITY_LIBRARY_STORAGE_KEY, corruptPayload);
    const writesBeforeCorrupt = sharedStorage.setCalls;

    expect(() => tabA.list()).toThrowError(CityLibraryError);
    expect(() => tabB.get('city-a')).toThrowError(CityLibraryError);
    expect(() => tabA.create('city-c', 'Should Not Overwrite')).toThrowError(CityLibraryError);
    expect(() =>
      tabB.placeRoadBlock('city-a', 'pavement-road', { x: 5, z: 5 }),
    ).toThrowError(CityLibraryError);
    expect(sharedStorage.setCalls).toBe(writesBeforeCorrupt);
    expect(sharedStorage.data.get(CITY_LIBRARY_STORAGE_KEY)).toBe(corruptPayload);
  });

  it('serializes and round-trips every road, building, terrain, and autumn tree piece across all 0/90/180/270 rotations via placeBlock', () => {
    const storage = createMemoryStorage();
    const writer = openCityLibrary(storage);
    writer.create('full-catalog', 'Full Catalog Neighbourhood');

    ROAD_BLOCK_PIECES.forEach((piece, index) => {
      const rotation = BLOCK_ROTATIONS[index % BLOCK_ROTATIONS.length]!;
      const coord = { x: index - 10, z: (index % 5) - 2 };
      const snap = writer.placeBlock('full-catalog', piece.id, coord, rotation);
      expect(snap).toBeDefined();
      expect(getBlockAt(snap!.blocks, coord)).toEqual({
        x: coord.x,
        z: coord.z,
        pieceId: piece.id,
        rotation,
      });
    });

    // Default rotation (0) and -0 normalization when rotation argument is omitted.
    const defaultRotSnap = writer.placeBlock('full-catalog', 'building-rowhouse', {
      x: -0,
      z: 20,
    });
    expect(defaultRotSnap).toBeDefined();
    const atDefault = getBlockAt(defaultRotSnap!.blocks, { x: 0, z: 20 })!;
    expect(Object.is(atDefault.x, 0)).toBe(true);
    expect(atDefault.rotation).toBe(0);

    // Reject invalid rotations, unknown pieces, non-integer coordinates, and unknown cities without writing storage.
    const writesBeforeRejects = storage.setCalls;
    for (const badRot of [45, -90, 360, Number.NaN, null] as unknown as BlockRotation[]) {
      expect(
        writer.placeBlock('full-catalog', 'building-rowhouse', { x: 50, z: 50 }, badRot),
      ).toBeUndefined();
    }
    expect(
      writer.placeBlock(
        'full-catalog',
        'not-in-catalog' as RoadBlockPieceId,
        { x: 50, z: 50 },
        90,
      ),
    ).toBeUndefined();
    expect(
      writer.placeBlock('full-catalog', 'tree-oak-fall', { x: 1.5, z: 0 }, 90),
    ).toBeUndefined();
    expect(
      writer.placeBlock('unknown-city', 'tree-oak-fall', { x: 1, z: 1 }, 90),
    ).toBeUndefined();
    expect(storage.setCalls).toBe(writesBeforeRejects);

    // Legacy placeRoadBlock continues rejecting buildings, trees, and occupied cells.
    expect(
      writer.placeRoadBlock('full-catalog', 'building-shopfront', { x: 60, z: 60 }),
    ).toBeUndefined();
    expect(
      writer.placeRoadBlock('full-catalog', 'tree-oak-fall', { x: 61, z: 61 }),
    ).toBeUndefined();
    expect(
      writer.placeRoadBlock('full-catalog', 'pavement-road', { x: -10, z: -2 }),
    ).toBeUndefined();
    expect(storage.setCalls).toBe(writesBeforeRejects);

    // Reopen in a fresh session and confirm whole-snapshot envelope round-trip.
    const rawEnvelope = JSON.parse(storage.data.get(CITY_LIBRARY_STORAGE_KEY)!) as {
      version: number;
      cities: CityDefinition[];
    };
    expect(rawEnvelope.version).toBe(CITY_LIBRARY_FORMAT_VERSION);

    const reader = openCityLibrary(storage);
    const reloaded = reader.get('full-catalog')!;
    expect(reloaded.blocks).toHaveLength(ROAD_BLOCK_PIECES.length + 1);
    ROAD_BLOCK_PIECES.forEach((piece, index) => {
      const expectedRotation = BLOCK_ROTATIONS[index % BLOCK_ROTATIONS.length]!;
      const coord = { x: index - 10, z: (index % 5) - 2 };
      expect(getBlockAt(reloaded.blocks, coord)).toEqual({
        x: coord.x,
        z: coord.z,
        pieceId: piece.id,
        rotation: expectedRotation,
      });
    });
  });

  it('replaces occupied cells in place, preserves markers on drivable replacements, and clears markers while preserving checkpoint order on non-drivable replacements or eraseBlock', () => {
    const storage = createMemoryStorage();
    const library = openCityLibrary(storage);
    library.create('edit-course', 'Editable Autumn Course');

    const sfCell = { x: 0, z: 0 };
    const cp1Cell = { x: 1, z: 0 };
    const cp2Cell = { x: 2, z: 0 };
    const cp3Cell = { x: 3, z: 0 };
    const pit1Cell = { x: 0, z: 1 };
    const pit2Cell = { x: 1, z: 1 };
    const propCell = { x: 2, z: 1 };

    for (const cell of [sfCell, cp1Cell, cp2Cell, cp3Cell, pit1Cell, pit2Cell]) {
      library.placeBlock('edit-course', 'pavement-road', cell, 90);
    }
    library.placeBlock('edit-course', 'building-rowhouse', propCell, 180);

    library.placeMarker('edit-course', 'start-finish', sfCell);
    library.placeMarker('edit-course', 'route-checkpoint', cp1Cell);
    library.placeMarker('edit-course', 'route-checkpoint', cp2Cell);
    library.placeMarker('edit-course', 'route-checkpoint', cp3Cell);
    library.placeMarker('edit-course', 'repair-slot', pit1Cell);
    const initialCourse = library.placeMarker('edit-course', 'repair-slot', pit2Cell)!;
    expect(hasMarkerPrerequisites(initialCourse)).toBe(true);

    // 1. Drivable -> drivable replacement (piece and rotation change) preserves Start/Finish, checkpoint order, and repair slot.
    library.placeBlock('edit-course', 'grass-road-crossing' as RoadBlockPieceId, sfCell, 270); // invalid piece ignored
    expect(getBlockAt(library.get('edit-course')!.blocks, sfCell)?.pieceId).toBe('pavement-road');

    library.placeBlock('edit-course', 'pavement-road-crossing', sfCell, 270);
    library.placeBlock('edit-course', 'tunnel-open', cp2Cell, 0);
    const afterDrivableReplace = library.placeBlock(
      'edit-course',
      'pavement-road-parking',
      pit1Cell,
      180,
    )!;

    expect(afterDrivableReplace.blocks).toHaveLength(7);
    expect(getBlockAt(afterDrivableReplace.blocks, sfCell)).toEqual({
      ...sfCell,
      pieceId: 'pavement-road-crossing',
      rotation: 270,
    });
    expect(getBlockAt(afterDrivableReplace.blocks, cp2Cell)).toEqual({
      ...cp2Cell,
      pieceId: 'tunnel-open',
      rotation: 0,
    });
    expect(afterDrivableReplace.markers).toEqual({
      startFinish: sfCell,
      routeCheckpoints: [cp1Cell, cp2Cell, cp3Cell],
      repairSlots: [pit1Cell, pit2Cell],
    });
    expect(hasMarkerPrerequisites(afterDrivableReplace)).toBe(true);

    // 2. Replacing non-drivable prop cell in place across building -> autumn tree -> terrain without duplicating cell entries.
    library.placeBlock('edit-course', 'tree-detailed-fall', propCell, 270);
    expect(getBlockAt(library.get('edit-course')!.blocks, propCell)).toEqual({
      ...propCell,
      pieceId: 'tree-detailed-fall',
      rotation: 270,
    });
    expect(library.get('edit-course')!.blocks).toHaveLength(7);

    // 3. Drivable -> non-drivable replacement on checkpoint #2 clears ONLY checkpoint #2 and renumbers remaining [cp1, cp3] -> orders [1, 2].
    const afterTreeOnCp2 = library.placeBlock('edit-course', 'tree-oak-fall', cp2Cell, 90)!;
    expect(getBlockAt(afterTreeOnCp2.blocks, cp2Cell)).toEqual({
      ...cp2Cell,
      pieceId: 'tree-oak-fall',
      rotation: 90,
    });
    expect(afterTreeOnCp2.markers.routeCheckpoints).toEqual([cp1Cell, cp3Cell]);
    expect(
      listCityMarkers(afterTreeOnCp2.markers).filter((m) => m.type === 'route-checkpoint'),
    ).toEqual([
      { type: 'route-checkpoint', x: cp1Cell.x, z: cp1Cell.z, order: 1 },
      { type: 'route-checkpoint', x: cp3Cell.x, z: cp3Cell.z, order: 2 },
    ]);
    expect(hasMarkerPrerequisites(afterTreeOnCp2)).toBe(true);

    // 4. eraseBlock on checkpoint #1 removes both the road block and checkpoint #1, leaving [cp3] as order 1.
    const afterEraseCp1 = library.eraseBlock('edit-course', cp1Cell)!;
    expect(getBlockAt(afterEraseCp1.blocks, cp1Cell)).toBeUndefined();
    expect(afterEraseCp1.blocks).toHaveLength(6);
    expect(afterEraseCp1.markers.routeCheckpoints).toEqual([cp3Cell]);
    expect(
      listCityMarkers(afterEraseCp1.markers).filter((m) => m.type === 'route-checkpoint'),
    ).toEqual([{ type: 'route-checkpoint', x: cp3Cell.x, z: cp3Cell.z, order: 1 }]);
    expect(hasMarkerPrerequisites(afterEraseCp1)).toBe(true);

    // 5. eraseBlock on empty cell, non-integer coord, or unknown city returns undefined without writing storage.
    const writesBeforeEmptyErase = storage.setCalls;
    expect(library.eraseBlock('edit-course', cp1Cell)).toBeUndefined();
    expect(library.eraseBlock('edit-course', { x: 99, z: -99 })).toBeUndefined();
    expect(library.eraseBlock('edit-course', { x: 0.25, z: 0 })).toBeUndefined();
    expect(library.eraseBlock('missing-city', sfCell)).toBeUndefined();
    expect(storage.setCalls).toBe(writesBeforeEmptyErase);

    // 6. Replacing pit1 with a building clears pit1 while pit2 keeps the city race-ready; erasing pit2 drops race-readiness.
    const afterBuildingOnPit1 = library.placeBlock(
      'edit-course',
      'building-cottage',
      pit1Cell,
      180,
    )!;
    expect(afterBuildingOnPit1.markers.repairSlots).toEqual([pit2Cell]);
    expect(hasMarkerPrerequisites(afterBuildingOnPit1)).toBe(true);

    const afterErasePit2 = library.eraseBlock('edit-course', pit2Cell)!;
    expect(afterErasePit2.markers.repairSlots).toEqual([]);
    expect(hasMarkerPrerequisites(afterErasePit2)).toBe(false);
    expect(validateCityMarkerPrerequisites(afterErasePit2).errors.map((e) => e.code)).toEqual([
      'missing-repair-slot',
    ]);

    // 7. Replacing Start/Finish with terrain clears startFinish; reopened storage preserves valid draft state.
    const afterTerrainOnSf = library.placeBlock('edit-course', 'terrain-grass', sfCell, 0)!;
    expect(afterTerrainOnSf.markers.startFinish).toBeNull();
    expect(validateCityMarkerPrerequisites(afterTerrainOnSf).errors.map((e) => e.code)).toEqual([
      'missing-start-finish',
      'missing-repair-slot',
    ]);

    const reopened = openCityLibrary(storage);
    expect(reopened.get('edit-course')).toEqual(afterTerrainOnSf);

    // 8. Re-placing road tiles and missing markers restores race-readiness; a city with only buildings/trees fails with empty-city-grid.
    reopened.placeBlock('edit-course', 'pavement-road', sfCell, 90);
    reopened.placeBlock('edit-course', 'pavement-road-parking', pit2Cell, 0);
    reopened.placeMarker('edit-course', 'start-finish', sfCell);
    const restoredReady = reopened.placeMarker('edit-course', 'repair-slot', pit2Cell)!;
    expect(hasMarkerPrerequisites(restoredReady)).toBe(true);

    reopened.create('props-only', 'Props Only Diorama');
    reopened.placeBlock('props-only', 'building-corner-house', { x: 0, z: 0 }, 90);
    const propsOnly = reopened.placeBlock('props-only', 'tree-tall-fall', { x: 1, z: 0 }, 180)!;
    expect(hasMarkerPrerequisites(propsOnly)).toBe(false);
    expect(validateCityMarkerPrerequisites(propsOnly).errors.map((e) => e.code)).toContain(
      'empty-city-grid',
    );
  });
});
