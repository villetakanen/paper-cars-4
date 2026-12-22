import { expect, test } from 'vitest';
import {
  createStarterCity,
  eraseCityBlock,
  hasMarkerPrerequisites,
  listCityMarkers,
  openCityLibrary,
  placeCityBlock,
  placeRaceMarker,
  validateCityMarkerPrerequisites,
  STARTER_CITY_ID,
  type CityDefinition,
} from './index.js';
import { createCourseGeometry } from '../mode2/courseGeometry.js';
import { prepareRaceCourse } from '../mode2/race.js';
import { CAR_IDS } from '../mode2/cars.js';
import { carCorners } from '../mode2/collision.js';
import { getPlacedRoadSurface, groundContainsPoint } from './footprints.js';

test('places the first Start / Finish on a draft road without requiring a race-ready city', () => {
  const draft: CityDefinition = {
    ...createStarterCity(),
    blocks: [{ pieceId: 'pavement-road', x: 0, z: 0, rotation: 0 }],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
  expect(placeRaceMarker(draft, 'start-finish', { x: 0, z: 0 })?.markers).toEqual({
    ...draft.markers, startFinish: { x: 0, z: 0 },
  });
  expect(draft.markers.startFinish).toBeNull();
  expect(placeRaceMarker(draft, 'repair-slot', { x: 1, z: 0 })).toBeUndefined();
});

test('moves the start, adds a pit, and autosaves without touching streets, routes, or another city', () => {
  let payload: string | null = null;
  const storage = {
    getItem: () => payload,
    setItem: (_key: string, value: string) => { payload = value; },
  };
  const writer = openCityLibrary(storage);
  const starter = writer.get(STARTER_CITY_ID)!;
  writer.create('other', 'Other city');
  const other = writer.placeRoadBlock('other', 'grass-road', { x: 0, z: 0 });

  const first = { x: -2, z: 3 };
  const second = { x: 1, z: 3 };
  const pit = { x: -3, z: 2 };
  expect(writer.placeMarker(starter.id, 'start-finish', first)?.markers.startFinish).toEqual(first);
  expect(writer.placeMarker(starter.id, 'start-finish', second)?.markers.startFinish).toEqual(second);
  writer.placeMarker(starter.id, 'repair-slot', pit);

  const saved = payload;
  expect(writer.placeMarker(starter.id, 'repair-slot', { x: 4, z: -1 })).toBeUndefined();
  expect(writer.placeMarker(starter.id, 'repair-slot', { x: -2, z: -2 })).toBeUndefined();
  expect(payload).toBe(saved);

  const reopened = openCityLibrary(storage);
  const city = reopened.get(starter.id)!;
  expect(city.blocks).toEqual(starter.blocks);
  expect(city.markers).toEqual({
    ...starter.markers,
    startFinish: second,
    repairSlots: [...starter.markers.repairSlots, pit],
  });
  const markers = listCityMarkers(city.markers);
  expect(markers.filter((marker) => marker.type === 'start-finish')).toHaveLength(1);
  expect(new Set(markers.map(({ x, z }) => `${x},${z}`)).size).toBe(markers.length);
  expect(reopened.get('other')).toEqual(other);
  expect(reopened.list()).toHaveLength(2);
});

test('saves an incomplete course as a draft and appends checkpoints across sessions', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
  const start = { x: 0, z: -2 };
  const pit = { x: 0, z: 1 };
  const first = { x: 0, z: 0 };
  const second = { x: 0, z: -1 };
  const writer = openCityLibrary(storage);
  writer.create('course', 'Checkpoint Course');
  for (const cell of [start, second, first, pit]) {
    writer.placeRoadBlock('course', 'pavement-road', cell);
  }
  writer.placeMarker('course', 'start-finish', start);
  const draft = writer.placeMarker('course', 'repair-slot', pit)!;
  let reopened = openCityLibrary(storage);
  expect(reopened.get('course')).toEqual(draft);
  expect(hasMarkerPrerequisites(reopened.get('course')!)).toBe(false);
  expect(reopened.placeMarker('course', 'route-checkpoint', { x: 0, z: 2 })).toBeUndefined();
  expect(reopened.placeMarker('course', 'route-checkpoint', first)?.markers.routeCheckpoints).toEqual([first]);

  reopened = openCityLibrary(storage);
  reopened.placeMarker('course', 'route-checkpoint', second);
  const ready = openCityLibrary(storage).get('course')!;
  expect(ready.blocks).toEqual(draft.blocks);
  expect(ready.markers).toEqual({ startFinish: start, repairSlots: [pit], routeCheckpoints: [first, second] });
  expect(hasMarkerPrerequisites(ready)).toBe(true);
  expect(openCityLibrary(storage).get(STARTER_CITY_ID)).toEqual(createStarterCity());
});

const emptyMarkers = { startFinish: null, routeCheckpoints: [], repairSlots: [] };
const origin = { x: 0, z: 0 };

function draft(blocks: CityDefinition['blocks'], markers = emptyMarkers as CityDefinition['markers']): CityDefinition {
  return { id: 'cell-markers', name: 'Cell markers', cellSize: 1, blocks, markers };
}

test('requires every ordered start choice, but accepts narrow roads for the other marker types', () => {
  const narrow = { ...origin, pieceId: 'grass-road-small', rotation: 0 } as const;
  const wide = { x: 0, z: -2, pieceId: 'pavement-road', rotation: 0 } as const;
  const city = draft([wide, narrow], { ...emptyMarkers, startFinish: { x: wide.x, z: wide.z } });
  const starts = createCourseGeometry(city.blocks, city.cellSize, city.id).startResolver(origin);
  expect(starts(['sports'])).toBeDefined();
  expect(starts(['family'])).toBeDefined();
  expect(starts(['jeep'])).toBeDefined();
  expect(starts(['jeep', 'jeep'])).toBeUndefined();
  expect(placeRaceMarker(city, 'start-finish', origin)).toBeUndefined();
  expect(city.markers.startFinish).toEqual({ x: 0, z: -2 });
  expect(placeRaceMarker(city, 'route-checkpoint', origin)?.markers.routeCheckpoints).toEqual([origin]);
  expect(placeRaceMarker(city, 'repair-slot', origin)?.markers.repairSlots).toEqual([origin]);
});

test.each([0, 90, 180, 270] as const)('keeps Start / Finish eligible on a pavement corner at %s degrees', (rotation) => {
  const corner = { ...origin, pieceId: 'pavement-road-corner', rotation } as const;
  const city = draft([corner]);
  const resolve = createCourseGeometry(city.blocks, city.cellSize, city.id).startResolver(origin);
  expect(placeRaceMarker(city, 'start-finish', origin)?.markers.startFinish).toEqual(origin);
  const { polygons } = getPlacedRoadSurface(corner)!;
  for (const first of CAR_IDS) {
    for (const choices of [[first] as const, ...CAR_IDS.map((second) => [first, second] as const)]) {
      const poses = resolve(choices)!;
      expect(poses).toHaveLength(choices.length);
      for (const pose of poses) {
        expect(carCorners(pose!).every(([x, z]) => groundContainsPoint(polygons, { x, z }))).toBe(true);
      }
    }
  }
});

test('checks whether off-anchor road can support each marker type', () => {
  const sweeping = { ...origin, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
  const city = draft([sweeping]);
  const overhang = { x: 1, z: 1 };
  const sliver = { x: 0, z: 1 };
  expect(placeRaceMarker(city, 'route-checkpoint', overhang)?.markers.routeCheckpoints).toEqual([overhang]);
  expect(placeRaceMarker(city, 'repair-slot', sliver)?.markers.repairSlots).toEqual([sliver]);
  expect(placeRaceMarker(city, 'route-checkpoint', sliver)?.markers.routeCheckpoints).toEqual([sliver]);
  expect(placeRaceMarker(city, 'start-finish', sliver)).toBeUndefined();
});

test('a rejected replacement changes nothing; a committed one rechecks all served cells atomically', () => {
  const sweeping = { ...origin, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
  const west = { x: -1, z: 0, pieceId: 'empty-road', rotation: 0 } as const;
  const overhang = { x: 1, z: 1 };
  const city = draft([sweeping, west], { ...emptyMarkers, routeCheckpoints: [overhang, origin] });
  expect(placeCityBlock(city, 'pavement-road', west, 90, sweeping)).toBeUndefined();
  expect(city.blocks).toEqual([sweeping, west]);
  expect(city.markers.routeCheckpoints).toEqual([overhang, origin]);

  const replaced = placeCityBlock(city, 'pavement-road', origin, 90, sweeping)!;
  expect(replaced.blocks).toEqual([{ ...origin, pieceId: 'pavement-road', rotation: 90 }, west]);
  expect(listCityMarkers(replaced.markers)).toEqual([{ ...origin, type: 'route-checkpoint', order: 1 }]);
  expect(eraseCityBlock(city, sweeping)?.markers.routeCheckpoints).toEqual([]);
});

test('a road edit clears a newly unsupported start without deleting an old invalid marker', () => {
  const oldInvalid = { x: 50, z: 52 };
  const city = draft([
    { ...origin, pieceId: 'pavement-road', rotation: 0 },
    { x: 0, z: -2, pieceId: 'grass-road', rotation: 90 },
    { x: 0, z: 2, pieceId: 'pavement-road', rotation: 0 },
  ], { startFinish: origin, routeCheckpoints: [{ x: 0, z: -2 }], repairSlots: [{ x: 0, z: 2 }] });
  expect(hasMarkerPrerequisites(city)).toBe(true);
  const underpass = placeCityBlock(city, 'tunnel-open', origin, 90)!;
  expect(underpass.markers).toEqual(city.markers);
  expect(hasMarkerPrerequisites(underpass)).toBe(true);
  const narrow = placeCityBlock(city, 'grass-road-small', origin, 0)!;
  expect(narrow.markers).toEqual({ ...city.markers, startFinish: null });
  expect(hasMarkerPrerequisites(narrow)).toBe(false);

  const olderSave = { ...city, markers: { ...city.markers, routeCheckpoints: [...city.markers.routeCheckpoints, oldInvalid] } };
  const edited = placeCityBlock(olderSave, 'grass-road-small', origin, 0)!;
  expect(edited.markers.routeCheckpoints).toEqual(olderSave.markers.routeCheckpoints);
  expect(validateCityMarkerPrerequisites({ ...narrow, markers: city.markers }).errors.map(({ code }) => code))
    .toContain('ineligible-start-finish');
});

test('clears an already-ineligible start only when an edit removes its last local road support', () => {
  const sweeping = { ...origin, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
  const start = { x: 0, z: 1 }; // Off-anchor cell with only a sliver of road.
  const checkpoint = { x: -3, z: 0 };
  const pit = { x: 3, z: 0 };
  const city = draft([
    sweeping,
    { ...checkpoint, pieceId: 'pavement-road', rotation: 0 },
    { ...pit, pieceId: 'pavement-road', rotation: 0 },
  ], { startFinish: start, routeCheckpoints: [checkpoint], repairSlots: [pit] });
  expect(validateCityMarkerPrerequisites(city).errors.map(({ code }) => code)).toEqual(['ineligible-start-finish']);

  const unrelatedEdit = placeCityBlock(city, 'pavement-road', checkpoint, 90)!;
  expect(unrelatedEdit.markers).toEqual(city.markers);
  const expected = { ...city.markers, startFinish: null };
  expect(eraseCityBlock(city, sweeping)?.markers).toEqual(expected);
  expect(placeCityBlock(city, 'pavement-road', origin, 90, sweeping)?.markers).toEqual(expected);
});

test('requires a selected deck for every marker type on stacked roads', () => {
  const start = { x: -3, z: 0 };
  const checkpoint = { x: 0, z: -3 };
  const repair = { x: 3, z: 0 };
  const lower = { ...origin, pieceId: 'pavement-road', rotation: 90 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const city = draft([
    ...[start, checkpoint, repair].map((coord) => ({ ...upper, ...coord, elevation: 0 })),
    lower, upper,
  ], { startFinish: start, routeCheckpoints: [checkpoint], repairSlots: [repair] });
  expect(hasMarkerPrerequisites(city)).toBe(true);

  const invalidMarkers = [
    { type: 'start-finish', markers: { ...city.markers, startFinish: origin } },
    { type: 'route-checkpoint', markers: { ...city.markers, routeCheckpoints: [origin] } },
    { type: 'repair-slot', markers: { ...city.markers, repairSlots: [origin] } },
  ] as const;
  for (const { type, markers } of invalidMarkers) {
    expect(placeRaceMarker(city, type, origin)).toBeUndefined();
    for (const elevation of [0, 4]) {
      const qualified = placeRaceMarker(city, type, { ...origin, elevation });
      expect(qualified && hasMarkerPrerequisites(qualified)).toBe(true);
    }
    const invalid = { ...city, markers };
    expect(validateCityMarkerPrerequisites(invalid).errors).toMatchObject([
      { code: 'marker-on-bridge-cell', coord: origin },
    ]);
    expect(() => prepareRaceCourse(invalid)).toThrow('requires a single driving height');
  }
});

test('preserves an existing ambiguous marker on reload so its race readiness can be reported', () => {
  let payload: string | null = null;
  const storage = {
    getItem: () => payload,
    setItem: (_key: string, value: string) => { payload = value; },
  };
  const library = openCityLibrary(storage);
  const base = library.create('bridge-marker', 'Bridge Marker');
  const lower = { ...origin, pieceId: 'pavement-road', rotation: 90 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const city = { ...base, blocks: [lower, upper], markers: { ...base.markers, repairSlots: [origin] } };
  expect(library.restoreLayout(base, city)).toEqual(city);
  expect(openCityLibrary(storage).get(base.id)).toEqual(city);
  expect(validateCityMarkerPrerequisites(city).errors.map(({ code }) => code)).toContain('marker-on-bridge-cell');
});

test.each([0, 4])('keeps an existing checkpoint on step %i when another road is added, then clears only its deck', (elevation) => {
  const lower = { ...origin, pieceId: 'pavement-road', rotation: 90 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const first = elevation === 0 ? lower : upper;
  const second = elevation === 0 ? upper : lower;
  const firstCoord = { ...origin, elevation };
  const secondCoord = { ...origin, elevation: second === upper ? 4 : 0 };
  // An unqualified checkpoint from before the crossing existed still has a known road.
  const legacy = draft([first], { startFinish: null, routeCheckpoints: [origin], repairSlots: [] });
  const stacked = placeCityBlock(legacy, second.pieceId, origin, second.rotation, null, { elevation: secondCoord.elevation })!;
  expect(stacked.markers.routeCheckpoints).toEqual([firstCoord]);
  const both = placeRaceMarker(stacked, 'route-checkpoint', secondCoord)!;
  expect(both.markers.routeCheckpoints).toEqual([firstCoord, secondCoord]);
  expect(placeRaceMarker(both, 'repair-slot', firstCoord)).toBeUndefined();
  expect(eraseCityBlock(both, first)?.markers.routeCheckpoints).toEqual([secondCoord]);
  expect(eraseCityBlock(both, second)?.markers.routeCheckpoints).toEqual([firstCoord]);
});
