import { expect, test } from 'vitest';
import {
  createStarterCity,
  hasMarkerPrerequisites,
  listCityMarkers,
  openCityLibrary,
  placeRaceMarker,
  STARTER_CITY_ID,
  type CityDefinition,
} from './index.js';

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
  expect(writer.placeMarker(starter.id, 'repair-slot', { x: 4, z: 0 })).toBeUndefined();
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
