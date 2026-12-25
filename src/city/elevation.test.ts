import { describe, expect, it } from 'vitest';
import type { PlacedRoadBlock } from './grid.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  CityLibraryError,
  openCityLibrary,
} from './library.js';
import type { CityDefinition } from './markers.js';
import { STARTER_CITY } from './starterCity.js';

function createStorage(initial?: string) {
  return new Map(initial === undefined ? [] : [[CITY_LIBRARY_STORAGE_KEY, initial]]);
}

function openLibrary(storage = createStorage()) {
  return openCityLibrary({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
  });
}

function savedCities(cities: readonly unknown[], version: number = CITY_LIBRARY_FORMAT_VERSION): string {
  return JSON.stringify({ version, cities });
}

const startFinish = { x: -4, z: 0 };
const routeCheckpoints = [{ x: -4, z: -1 }, { x: -4, z: -3 }];
const repairSlot = { x: -4, z: 1 };
const flatRoads: PlacedRoadBlock[] = [startFinish, ...routeCheckpoints, repairSlot]
  .map((coord) => ({ ...coord, pieceId: 'road-straight', rotation: 90 }));

const plateau = { northwest: 7, northeast: 7, southeast: 7, southwest: 7 };
const terrain = [
  { x: 0, z: 0, corners: plateau },
  { x: 1, z: 0, corners: { northwest: 0, northeast: 1, southeast: 2, southwest: 3 } },
  { x: 2, z: 0, corners: plateau },
  { x: 3, z: 0, corners: { northwest: 20, northeast: 20, southeast: 19, southwest: 19 } },
  { x: 3, z: -1, corners: { northwest: 20, northeast: 20, southeast: 20, southwest: 20 } },
  { x: 0, z: 1, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } },
  { x: 1, z: 1, corners: { northwest: 4, northeast: 4, southeast: 4, southwest: 4 } },
];
const lowerRoad: PlacedRoadBlock = { x: 1, z: 0, pieceId: 'road-straight', rotation: 90, elevation: 3 };
const bridge: PlacedRoadBlock[] = [0, 1, 2].map((x) => ({
  x, z: 0, pieceId: 'road-straight', rotation: 180, elevation: 7,
}));
const slope = {
  x: 3, z: 0, pieceId: 'road-straight', rotation: 90, elevation: 19,
  slope: { highElevation: 20, uphill: 'north' },
} satisfies PlacedRoadBlock;
const summit: PlacedRoadBlock = { x: 3, z: -1, pieceId: 'road-straight', rotation: 90, elevation: 20 };

function raisedCity(base: CityDefinition): CityDefinition {
  return {
    ...base,
    terrain,
    blocks: [...flatRoads, lowerRoad, ...bridge, slope, summit],
    markers: { startFinish, routeCheckpoints, repairSlots: [repairSlot] },
  };
}

describe('Saved city elevation', () => {
  it('restores independent plateau and valley corners, a bridge over a lower road, and a slope', () => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('valley', 'Valley Crossing');
    const target = raisedCity(base);

    expect(library.restoreLayout(base, target)).toEqual(target);
    const reopened = openLibrary(storage);
    expect(reopened.get(base.id)).toEqual(target);
    expect(reopened.list()).toEqual([STARTER_CITY, target]);

    expect(reopened.restoreLayout(target, base)).toEqual(base);
    expect(openLibrary(storage).get(base.id)).toEqual(base);
    expect(reopened.restoreLayout(base, target)).toEqual(target);

    const building = { x: -3, z: 0, pieceId: 'building-rowhouse', rotation: 90 } as const;
    const edit = reopened.applyEdit(base.id, {
      kind: 'place', coord: building, pieceId: building.pieceId, rotation: building.rotation,
    });
    expect(edit?.before).toEqual(target);
    expect(edit?.after).toEqual({ ...target, blocks: [...target.blocks, building] });
    expect(openLibrary(storage).eraseBlock(base.id, building)).toEqual(target);
    expect(openLibrary(storage).list()).toEqual([STARTER_CITY, target]);
  });

  it('edits one terrain tile and one road deck without changing their neighbours', () => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('decks', 'Road Decks');
    const target = raisedCity(base);
    expect(library.restoreLayout(base, target)).toEqual(target);

    const coord = { x: 1, z: 0 };
    const corners = { northwest: 3, northeast: 3, southeast: 3, southwest: 3 };
    const terrainEdit = library.applyEdit(base.id, { kind: 'terrain', coord, corners });
    const editedTerrain = [terrain[0], { ...coord, corners }, ...terrain.slice(2)];
    expect(terrainEdit?.after).toEqual({ ...target, terrain: editedTerrain });

    const survivor = bridge[1]!;
    const remaining = target.blocks.filter((block) => block !== lowerRoad);
    expect(library.eraseBlock(base.id, lowerRoad)).toEqual({
      ...target, blocks: remaining, terrain: editedTerrain,
    });
    const reopened = openLibrary(storage);
    expect(reopened.get(base.id)?.blocks.filter((block) => block.x === coord.x && block.z === coord.z))
      .toEqual([survivor]);

    const groundRoad = { ...lowerRoad, x: -2, elevation: 0 };
    const placement = reopened.applyEdit(base.id, {
      kind: 'place', coord: groundRoad, pieceId: groundRoad.pieceId, rotation: groundRoad.rotation,
      replace: null, height: { elevation: groundRoad.elevation },
    });
    expect(placement?.after).toEqual({
      ...target, blocks: [...remaining, groundRoad], terrain: editedTerrain,
    });
    expect(openLibrary(storage).get(base.id)).toEqual(placement?.after);
  });

  it('erases only the upper of two otherwise identical road decks', () => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('stacked-roads', 'Stacked Roads');
    const lower = { x: 1, z: 0, pieceId: 'road-straight', rotation: 180, elevation: 3 } as const;
    const upper = { ...lower, elevation: 7 };

    for (const deck of [lower, upper]) {
      expect(library.applyEdit(base.id, {
        kind: 'place', coord: deck, pieceId: deck.pieceId, rotation: deck.rotation,
        height: { elevation: deck.elevation },
      })?.after.blocks).toContainEqual(deck);
    }
    expect(openLibrary(storage).get(base.id)?.blocks).toEqual([lower, upper]);

    expect(library.eraseBlock(base.id, upper)).toEqual({ ...base, blocks: [lower] });
    expect(openLibrary(storage).get(base.id)).toEqual({ ...base, blocks: [lower] });
  });

  it('treats a terrain-only or slope-only change as a new snapshot', () => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('ridge', 'Ridge');
    const target = raisedCity(base);
    expect(library.restoreLayout(base, target)).toEqual(target);
    const terrainEdit: CityDefinition = {
      ...target,
      terrain: terrain.map((tile) => tile.x === 1 && tile.z === 0
        ? { ...tile, corners: { ...tile.corners, northwest: 1 } }
        : tile),
    };
    expect(library.restoreLayout(target, terrainEdit)).toEqual(terrainEdit);
    expect(library.restoreLayout(target, base)).toBeUndefined();

    const slopeEdit: CityDefinition = {
      ...terrainEdit,
      blocks: terrainEdit.blocks.map((block) => block.slope
        ? { ...block, slope: { ...block.slope, uphill: 'south' } }
        : block),
    };
    expect(library.restoreLayout(terrainEdit, slopeEdit)).toEqual(slopeEdit);
    expect(library.restoreLayout(terrainEdit, base)).toBeUndefined();
    expect(openLibrary(storage).get(base.id)).toEqual(slopeEdit);
  });

  it.each([
    ['terrain below zero', { terrain: [{ ...terrain[0], corners: { ...plateau, northwest: -1 } }] }],
    ['terrain above twenty', { terrain: [{ ...terrain[0], corners: { ...plateau, southeast: 21 } }] }],
    ['fractional terrain height', { terrain: [{ ...terrain[0], corners: { ...plateau, southwest: 0.5 } }] }],
    ['missing terrain corner', { terrain: [{ ...terrain[0], corners: { northwest: 7, northeast: 7, southeast: 7 } }] }],
    ['duplicate terrain tiles', { terrain: [terrain[0], terrain[0]] }],
    ['unknown terrain paint', { terrain: [{ ...terrain[0], paint: 'mud' }] }],
    ['road below zero', { blocks: [...flatRoads, { ...lowerRoad, elevation: -1 }] }],
    ['road above twenty', { blocks: [...flatRoads, { ...summit, elevation: 21 }] }],
    ['fractional road height', { blocks: [...flatRoads, { ...lowerRoad, elevation: 3.5 }] }],
    ['missing slope low endpoint', { blocks: [...flatRoads, { ...slope, elevation: undefined }] }],
    ['slope above twenty', { blocks: [...flatRoads, { ...slope, slope: { ...slope.slope, highElevation: 21 } }] }],
    ['fractional slope endpoint', { blocks: [...flatRoads, { ...slope, slope: { ...slope.slope, highElevation: 19.5 } }] }],
    ['reversed slope endpoints', { blocks: [...flatRoads, { ...slope, slope: { ...slope.slope, highElevation: 18 } }] }],
    ['invalid uphill direction', { blocks: [...flatRoads, { ...slope, slope: { ...slope.slope, uphill: 'up' } }] }],
  ])('rejects %s without replacing a valid save', (_reason, invalidFields) => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('crossing', 'Crossing');
    const target = raisedCity(base);
    expect(library.restoreLayout(base, target)).toEqual(target);
    const goodSave = storage.get(CITY_LIBRARY_STORAGE_KEY);
    // Persisted records and restore targets can carry runtime data outside the TypeScript types.
    const invalid = { ...target, ...invalidFields } as CityDefinition;

    expect(() => library.restoreLayout(target, invalid)).toThrow(CityLibraryError);
    expect(storage.get(CITY_LIBRARY_STORAGE_KEY)).toBe(goodSave);
    expect(openLibrary(storage).get(base.id)).toEqual(target);
    expect(() => openLibrary(createStorage(savedCities([STARTER_CITY, invalid])))).toThrow(CityLibraryError);
  });

  it('opens flat roads and houses at zero while keeping their city and checkpoint order', () => {
    const house = { x: -3, z: 0, pieceId: 'building-shopfront', rotation: 270 } as const;
    const legacy = {
      id: 'legacy-valley',
      name: 'Old Valley',
      cellSize: STARTER_CITY.cellSize,
      blocks: [...flatRoads, house],
      markers: { startFinish, routeCheckpoints, repairSlots: [repairSlot] },
    };
    const storedStarter = {
      ...legacy,
      id: STARTER_CITY.id,
      name: STARTER_CITY.name,
      blocks: [...flatRoads, { x: -3, z: 0, pieceId: 'building-rowhouse', rotation: 90 }],
    };
    const raw = savedCities([storedStarter, legacy], 1);
    const storage = createStorage(raw);
    const library = openLibrary(storage);
    expect(library.list()).toEqual([storedStarter, legacy]);
    const opened = library.get(legacy.id)!;
    expect(opened.blocks.map(({ elevation }) => elevation ?? 0)).toEqual([0, 0, 0, 0, 0]);
    expect(storage.get(CITY_LIBRARY_STORAGE_KEY)).toBe(raw);
    const replacement = { ...house, pieceId: 'building-cottage', rotation: 180 } as const;
    expect(library.placeBlock(legacy.id, replacement.pieceId, replacement, replacement.rotation))
      .toEqual({ ...legacy, blocks: [...flatRoads, replacement] });
    expect(JSON.parse(storage.get(CITY_LIBRARY_STORAGE_KEY)!).version).toBe(CITY_LIBRARY_FORMAT_VERSION);
    expect(openLibrary(storage).get(STARTER_CITY.id)).toEqual(storedStarter);
  });
});

describe('Saved race marker decks', () => {
  it('round-trips a hillside start and two vertically aligned checkpoints through an edit restore and reload', () => {
    const storage = createStorage();
    const library = openLibrary(storage);
    const base = library.create('marker-decks', 'Marker Decks');
    const start = { x: slope.x, z: slope.z, elevation: slope.elevation };
    const lower = { x: lowerRoad.x, z: lowerRoad.z, elevation: lowerRoad.elevation };
    const upper = { ...lower, elevation: 7 };
    const city = {
      ...raisedCity(base),
      markers: { startFinish: start, routeCheckpoints: [upper, lower], repairSlots: [repairSlot] },
    };

    expect(library.restoreLayout(base, city)).toEqual(city);
    expect(openLibrary(storage).get(base.id)).toEqual(city);

    const swap = { ...city, markers: { ...city.markers, routeCheckpoints: [lower, upper] } };
    expect(library.restoreLayout(city, swap)).toEqual(swap);
    const reopened = openLibrary(storage);
    expect(reopened.get(base.id)).toEqual(swap);
    expect(reopened.restoreLayout(swap, city)).toEqual(city);

    const edited = reopened.eraseBlock(city.id, lowerRoad);
    expect(edited?.markers).toEqual({ ...city.markers, routeCheckpoints: [upper] });
    expect(openLibrary(storage).get(base.id)).toEqual(edited);
  });

  it.each([-1, 21, 3.5, '7', null, 8])('does not open a city with an invalid or unsupported marker deck (%s)', (elevation) => {
    const base = { ...STARTER_CITY, id: 'invalid-marker-deck' };
    const fixture = raisedCity(base);
    const target = {
      ...fixture,
      markers: { ...fixture.markers, routeCheckpoints: [{ x: lowerRoad.x, z: lowerRoad.z, elevation }] },
    };
    const raw = savedCities([STARTER_CITY, target]);
    const storage = createStorage(raw);
    expect(() => openLibrary(storage)).toThrow(CityLibraryError);
    expect(storage.get(CITY_LIBRARY_STORAGE_KEY)).toBe(raw);
  });
});
