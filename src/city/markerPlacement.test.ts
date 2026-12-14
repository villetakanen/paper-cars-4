import { expect, test } from 'vitest';
import {
  createStarterCity,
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
