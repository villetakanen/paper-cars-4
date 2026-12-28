import { expect, test } from 'vitest';
import {
  applyRaceMarkerEdit,
  createStarterCity,
  eraseCityBlock,
  hasMarkerPrerequisites,
  listCityMarkers,
  openCityLibrary,
  placeCityBlock,
  placeRaceMarker,
  planRaceMarkerEdit,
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
    blocks: [{ pieceId: 'road-straight', x: 0, z: 0, rotation: 0 }],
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
  const other = writer.placeRoadBlock('other', 'road-straight', { x: 0, z: 0 });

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
    writer.placeRoadBlock('course', 'road-straight', cell);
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

test.each([0, 90, 180, 270] as const)('keeps Start / Finish eligible on a road corner at %s degrees', (rotation) => {
  const corner = { ...origin, pieceId: 'road-bend', rotation } as const;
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
  const sweeping = { ...origin, pieceId: 'road-curve', rotation: 0 } as const;
  const city = draft([sweeping]);
  const overhang = { x: 1, z: 1 };
  const sliver = { x: 0, z: 1 };
  expect(placeRaceMarker(city, 'route-checkpoint', overhang)?.markers.routeCheckpoints).toEqual([overhang]);
  expect(placeRaceMarker(city, 'repair-slot', sliver)?.markers.repairSlots).toEqual([sliver]);
  expect(placeRaceMarker(city, 'route-checkpoint', sliver)?.markers.routeCheckpoints).toEqual([sliver]);
  expect(placeRaceMarker(city, 'start-finish', sliver)).toBeUndefined();
});

test('a rejected replacement changes nothing; a committed one rechecks all served cells atomically', () => {
  const sweeping = { ...origin, pieceId: 'road-curve', rotation: 0 } as const;
  const west = { x: -1, z: 0, pieceId: 'road-straight', rotation: 0 } as const;
  const overhang = { x: 1, z: 1 };
  const city = draft([sweeping, west], { ...emptyMarkers, routeCheckpoints: [overhang, origin] });
  expect(placeCityBlock(city, 'road-straight', west, 90, sweeping)).toBeUndefined();
  expect(city.blocks).toEqual([sweeping, west]);
  expect(city.markers.routeCheckpoints).toEqual([overhang, origin]);

  const replaced = placeCityBlock(city, 'road-straight', origin, 90, sweeping)!;
  expect(replaced.blocks).toEqual([{ ...origin, pieceId: 'road-straight', rotation: 90 }, west]);
  expect(listCityMarkers(replaced.markers)).toEqual([{ ...origin, type: 'route-checkpoint', order: 1 }]);
  expect(eraseCityBlock(city, sweeping)?.markers.routeCheckpoints).toEqual([]);
});

test('a road edit clears a newly unsupported start without deleting an old invalid marker', () => {
  const oldInvalid = { x: 50, z: 52 };
  const city = draft([
    { ...origin, pieceId: 'road-straight', rotation: 90 },
    { x: 0, z: -2, pieceId: 'road-straight', rotation: 180 },
    { x: 0, z: 2, pieceId: 'road-straight', rotation: 90 },
  ], { startFinish: origin, routeCheckpoints: [{ x: 0, z: -2 }], repairSlots: [{ x: 0, z: 2 }] });
  expect(hasMarkerPrerequisites(city)).toBe(true);
  const crossing = placeCityBlock(city, 'road-crossing', origin, 90)!;
  expect(crossing.markers).toEqual(city.markers);
  expect(hasMarkerPrerequisites(crossing)).toBe(true);
  const narrow = placeCityBlock(city, 'road-curve', { x: 0, z: -1 }, 0, city.blocks[0])!;
  expect(narrow.markers).toEqual({ ...city.markers, startFinish: null });
  expect(hasMarkerPrerequisites(narrow)).toBe(false);

  const olderSave = { ...city, markers: { ...city.markers, routeCheckpoints: [...city.markers.routeCheckpoints, oldInvalid] } };
  const edited = placeCityBlock(olderSave, 'road-curve', { x: 0, z: -1 }, 0, city.blocks[0])!;
  expect(edited.markers.routeCheckpoints).toEqual(olderSave.markers.routeCheckpoints);
  expect(validateCityMarkerPrerequisites({ ...narrow, markers: city.markers }).errors.map(({ code }) => code))
    .toContain('ineligible-start-finish');
});

test('clears an already-ineligible start only when an edit removes its last local road support', () => {
  const sweeping = { ...origin, pieceId: 'road-curve', rotation: 0 } as const;
  const start = { x: 0, z: 1 }; // Off-anchor cell with only a sliver of road.
  const checkpoint = { x: -3, z: 0 };
  const pit = { x: 3, z: 0 };
  const city = draft([
    sweeping,
    { ...checkpoint, pieceId: 'road-straight', rotation: 90 },
    { ...pit, pieceId: 'road-straight', rotation: 90 },
  ], { startFinish: start, routeCheckpoints: [checkpoint], repairSlots: [pit] });
  expect(validateCityMarkerPrerequisites(city).errors.map(({ code }) => code)).toEqual(['ineligible-start-finish']);

  const unrelatedEdit = placeCityBlock(city, 'road-straight', checkpoint, 90)!;
  expect(unrelatedEdit.markers).toEqual(city.markers);
  const expected = { ...city.markers, startFinish: null };
  expect(eraseCityBlock(city, sweeping)?.markers).toEqual(expected);
  expect(placeCityBlock(city, 'road-straight', origin, 90, sweeping)?.markers).toEqual(expected);
});

test('requires a selected deck for every marker type on stacked roads', () => {
  const start = { x: -3, z: 0 };
  const checkpoint = { x: 0, z: -3 };
  const repair = { x: 3, z: 0 };
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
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
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const city = { ...base, blocks: [lower, upper], markers: { ...base.markers, repairSlots: [origin] } };
  expect(library.restoreLayout(base, city)).toEqual(city);
  expect(openCityLibrary(storage).get(base.id)).toEqual(city);
  expect(validateCityMarkerPrerequisites(city).errors.map(({ code }) => code)).toContain('marker-on-bridge-cell');
});

test.each([0, 4])('keeps an existing checkpoint on step %i when another road is added, then clears only its deck', (elevation) => {
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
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
  const replaced = placeRaceMarker(both, 'repair-slot', firstCoord)!;
  expect(replaced.markers).toEqual({
    startFinish: null,
    routeCheckpoints: [secondCoord],
    repairSlots: [firstCoord],
  });
  expect(both.markers.routeCheckpoints).toEqual([firstCoord, secondCoord]);
  expect(eraseCityBlock(both, first)?.markers.routeCheckpoints).toEqual([secondCoord]);
  expect(eraseCityBlock(both, second)?.markers.routeCheckpoints).toEqual([firstCoord]);
});

function createCountingStorage() {
  const data = new Map<string, string>();
  let writes = 0;
  return {
    storage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        writes += 1;
        data.set(key, value);
      },
    },
    get writes() {
      return writes;
    },
  };
}

test('plans and commits placement, same-type removal, and eligible replacement atomically across crossing decks', () => {
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const start = { x: -3, z: 0 };
  const lowerCoord = { ...origin, elevation: 0 };
  const upperCoord = { ...origin, elevation: 4 };
  const store = createCountingStorage();
  const library = openCityLibrary(store.storage);
  library.create('other', 'Other city');
  const otherCity = library.placeRoadBlock('other', 'road-straight', origin)!;
  const base = library.create('crossing-edit', 'Crossing Edit');
  const initial = library.restoreLayout(base, {
    ...base,
    blocks: [
      { ...start, pieceId: 'road-straight', rotation: 180 },
      lower,
      upper,
    ],
    markers: { startFinish: start, routeCheckpoints: [lowerCoord], repairSlots: [] },
  })!;

  const writesBeforeRejects = store.writes;
  const ambiguous = planRaceMarkerEdit(initial, 'repair-slot', origin);
  expect(ambiguous).toMatchObject({ state: 'incomplete', type: 'repair-slot', coord: origin });
  if (ambiguous.state !== 'ready') expect(ambiguous.reason).toMatch(/Choose a road height/);
  expect(applyRaceMarkerEdit(initial, ambiguous)).toBeUndefined();

  const missingDeck = planRaceMarkerEdit(initial, 'repair-slot', { ...origin, elevation: 2 });
  expect(missingDeck.state).toBe('blocked');
  expect(applyRaceMarkerEdit(initial, missingDeck)).toBeUndefined();
  expect(store.writes).toBe(writesBeforeRejects);
  expect(library.get('crossing-edit')).toEqual(initial);

  // Place Repair slot on the upper deck without touching the lower checkpoint.
  const placeProposal = planRaceMarkerEdit(initial, 'repair-slot', upperCoord);
  expect(placeProposal).toMatchObject({
    state: 'ready',
    operation: 'place',
    coord: upperCoord,
    road: upper,
    added: { ...upperCoord, type: 'repair-slot' },
    removed: [],
    markers: { startFinish: start, routeCheckpoints: [lowerCoord], repairSlots: [upperCoord] },
  });
  expect(placeProposal.state).toBe('ready');
  if (placeProposal.state !== 'ready') throw new Error('expected ready proposal');
  const placedEdit = library.applyEdit(initial.id, { kind: 'marker-plan', plan: placeProposal, expected: initial })!;
  expect(store.writes).toBe(writesBeforeRejects + 1);
  expect(placedEdit.after.blocks).toEqual(initial.blocks);
  expect(placedEdit.after.markers).toEqual(placeProposal.markers);
  expect(hasMarkerPrerequisites(placedEdit.after)).toBe(true);

  // Stale expected snapshot is rejected without writing storage.
  expect(library.applyEdit(initial.id, { kind: 'marker-plan', plan: placeProposal, expected: initial })).toBeUndefined();
  expect(store.writes).toBe(writesBeforeRejects + 1);

  // Same-type application removes the Repair slot from the upper deck only.
  const removeProposal = planRaceMarkerEdit(placedEdit.after, 'repair-slot', upperCoord);
  expect(removeProposal).toMatchObject({
    state: 'ready',
    operation: 'remove',
    added: null,
    removed: [{ ...upperCoord, type: 'repair-slot' }],
    markers: initial.markers,
  });
  if (removeProposal.state !== 'ready') throw new Error('expected ready proposal');
  const removedEdit = library.applyEdit(initial.id, { kind: 'marker-plan', plan: removeProposal, expected: placedEdit.after })!;
  expect(removedEdit.after.markers).toEqual(initial.markers);

  // Replace the upper Repair slot after placing it again: restore -> add -> replace with checkpoint #2.
  expect(library.restoreLayout(removedEdit.after, placedEdit.after)).toEqual(placedEdit.after);
  const replaceProposal = planRaceMarkerEdit(placedEdit.after, 'route-checkpoint', upperCoord);
  expect(replaceProposal).toMatchObject({
    state: 'ready',
    operation: 'replace',
    added: { ...upperCoord, type: 'route-checkpoint', order: 2 },
    removed: [{ ...upperCoord, type: 'repair-slot' }],
    markers: { startFinish: start, routeCheckpoints: [lowerCoord, upperCoord], repairSlots: [] },
  });
  if (replaceProposal.state !== 'ready') throw new Error('expected ready proposal');
  const replacedEdit = library.applyEdit(initial.id, { kind: 'marker-plan', plan: replaceProposal, expected: placedEdit.after })!;
  expect(replacedEdit.after.markers.routeCheckpoints).toEqual([lowerCoord, upperCoord]);

  // Undo and redo once restore both decks and checkpoint ordering cleanly.
  expect(library.restoreLayout(replacedEdit.after, placedEdit.after)).toEqual(placedEdit.after);
  expect(library.restoreLayout(placedEdit.after, replacedEdit.after)).toEqual(replacedEdit.after);
  const reopened = openCityLibrary(store.storage);
  expect(reopened.get(initial.id)).toEqual(replacedEdit.after);
  expect(reopened.get('other')).toEqual(otherCity);
});

test('edits two crossing checkpoints independently and renumbers consecutively through undo, redo, and reload', () => {
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const lowerCoord = { ...origin, elevation: 0 };
  const upperCoord = { ...origin, elevation: 4 };
  const store = createCountingStorage();
  const library = openCityLibrary(store.storage);
  const base = library.create('crossing-order', 'Crossing Order');
  library.restoreLayout(base, { ...base, blocks: [lower, upper] });

  const cp1 = library.applyEdit(base.id, { kind: 'marker', type: 'route-checkpoint', coord: upperCoord })!;
  expect(listCityMarkers(cp1.after.markers)).toEqual([
    { ...upperCoord, type: 'route-checkpoint', order: 1 },
  ]);
  const cp2 = library.applyEdit(base.id, { kind: 'marker', type: 'route-checkpoint', coord: lowerCoord })!;
  expect(listCityMarkers(cp2.after.markers)).toEqual([
    { ...upperCoord, type: 'route-checkpoint', order: 1 },
    { ...lowerCoord, type: 'route-checkpoint', order: 2 },
  ]);

  const replacePlan = planRaceMarkerEdit(cp2.after, 'repair-slot', upperCoord);
  expect(replacePlan).toMatchObject({
    state: 'ready',
    operation: 'replace',
    added: { ...upperCoord, type: 'repair-slot' },
    removed: [{ ...upperCoord, type: 'route-checkpoint', order: 1 }],
  });
  if (replacePlan.state !== 'ready') throw new Error('expected ready proposal');
  const replaced = library.applyEdit(base.id, { kind: 'marker-plan', plan: replacePlan, expected: cp2.after })!;
  expect(listCityMarkers(replaced.after.markers)).toEqual([
    { ...lowerCoord, type: 'route-checkpoint', order: 1 },
    { ...upperCoord, type: 'repair-slot' },
  ]);

  // Undo once restores both checkpoints to their original decks and numbers.
  expect(library.restoreLayout(replaced.after, replaced.before)).toEqual(cp2.after);
  expect(listCityMarkers(library.get(base.id)!.markers)).toEqual([
    { ...upperCoord, type: 'route-checkpoint', order: 1 },
    { ...lowerCoord, type: 'route-checkpoint', order: 2 },
  ]);

  // Redo once restores the upper Repair slot and lower checkpoint 1 across reload.
  expect(library.restoreLayout(replaced.before, replaced.after)).toEqual(replaced.after);
  expect(listCityMarkers(openCityLibrary(store.storage).get(base.id)!.markers)).toEqual([
    { ...lowerCoord, type: 'route-checkpoint', order: 1 },
    { ...upperCoord, type: 'repair-slot' },
  ]);
});

test('relocates Start / Finish atomically, replacing target markers and rejecting ineligible targets', () => {
  const startCell = { x: -3, z: 0 };
  const unmarkedCell = { x: 0, z: -3 };
  const pitCell = { x: 3, z: 0 };
  const cp1Cell = { x: 6, z: 0 };
  const cp2Cell = { x: 9, z: 0 };
  const sliverCell = { x: 0, z: 1 }; // Off-anchor sliver of road-curve at (0, 0).
  const store = createCountingStorage();
  const library = openCityLibrary(store.storage);
  const base = library.create('relocate', 'Relocate Start');
  const initial = library.restoreLayout(base, {
    ...base,
    blocks: [
      { ...startCell, pieceId: 'road-straight', rotation: 90 },
      { ...unmarkedCell, pieceId: 'road-straight', rotation: 90 },
      { ...pitCell, pieceId: 'road-straight', rotation: 90 },
      { ...cp1Cell, pieceId: 'road-straight', rotation: 90 },
      { ...cp2Cell, pieceId: 'road-straight', rotation: 90 },
      { ...origin, pieceId: 'road-curve', rotation: 0 },
    ],
    markers: {
      startFinish: startCell,
      routeCheckpoints: [cp1Cell, cp2Cell],
      repairSlots: [pitCell],
    },
  })!;

  // Add a Repair slot on the ineligible sliver, then try relocating Start / Finish there.
  const withSliverPit = library.applyEdit(base.id, { kind: 'marker', type: 'repair-slot', coord: sliverCell })!.after;
  const writesBeforeReject = store.writes;
  const blocked = planRaceMarkerEdit(withSliverPit, 'start-finish', sliverCell);
  expect(blocked.state).toBe('blocked');
  expect(library.applyEdit(base.id, { kind: 'marker', type: 'start-finish', coord: sliverCell })).toBeUndefined();
  expect(store.writes).toBe(writesBeforeReject);
  expect(library.get(base.id)).toEqual(withSliverPit);
  expect(library.restoreLayout(withSliverPit, initial)).toEqual(initial);

  // Move Start / Finish from startCell to unmarkedCell.
  const moveToEmpty = planRaceMarkerEdit(initial, 'start-finish', unmarkedCell);
  expect(moveToEmpty).toMatchObject({
    state: 'ready',
    operation: 'place',
    added: { ...unmarkedCell, type: 'start-finish' },
    removed: [{ ...startCell, type: 'start-finish' }],
    markers: { ...initial.markers, startFinish: unmarkedCell },
  });
  const movedEmpty = library.applyEdit(base.id, { kind: 'marker', type: 'start-finish', coord: unmarkedCell })!;
  expect(movedEmpty.after.markers).toEqual({ ...initial.markers, startFinish: unmarkedCell });
  expect(library.restoreLayout(movedEmpty.after, movedEmpty.before)).toEqual(initial);
  expect(library.restoreLayout(movedEmpty.before, movedEmpty.after)).toEqual(movedEmpty.after);

  // Move Start / Finish from unmarkedCell onto cp1Cell, closing the checkpoint gap.
  const moveToCp1 = planRaceMarkerEdit(movedEmpty.after, 'start-finish', cp1Cell);
  expect(moveToCp1).toMatchObject({
    state: 'ready',
    operation: 'replace',
    added: { ...cp1Cell, type: 'start-finish' },
    removed: [
      { ...unmarkedCell, type: 'start-finish' },
      { ...cp1Cell, type: 'route-checkpoint', order: 1 },
    ],
    markers: { startFinish: cp1Cell, routeCheckpoints: [cp2Cell], repairSlots: [pitCell] },
  });
  if (moveToCp1.state !== 'ready') throw new Error('expected ready proposal');
  const movedCp1 = library.applyEdit(base.id, { kind: 'marker-plan', plan: moveToCp1, expected: movedEmpty.after })!;
  expect(listCityMarkers(movedCp1.after.markers)).toEqual([
    { ...cp1Cell, type: 'start-finish' },
    { ...cp2Cell, type: 'route-checkpoint', order: 1 },
    { ...pitCell, type: 'repair-slot' },
  ]);
  expect(library.restoreLayout(movedCp1.after, movedCp1.before)).toEqual(movedEmpty.after);
  expect(library.restoreLayout(movedCp1.before, movedCp1.after)).toEqual(movedCp1.after);
  expect(openCityLibrary(store.storage).get(base.id)).toEqual(movedCp1.after);

  // Move Start / Finish onto pitCell in one atomic edit.
  const moveToPit = planRaceMarkerEdit(movedCp1.after, 'start-finish', pitCell);
  expect(moveToPit).toMatchObject({
    state: 'ready',
    operation: 'replace',
    added: { ...pitCell, type: 'start-finish' },
    removed: [
      { ...cp1Cell, type: 'start-finish' },
      { ...pitCell, type: 'repair-slot' },
    ],
    markers: { startFinish: pitCell, routeCheckpoints: [cp2Cell], repairSlots: [] },
  });
  const movedPit = applyRaceMarkerEdit(movedCp1.after, moveToPit)!;
  expect(movedPit.markers).toEqual({ startFinish: pitCell, routeCheckpoints: [cp2Cell], repairSlots: [] });
  expect(hasMarkerPrerequisites(movedPit)).toBe(false);

  // Same-type application removes Start / Finish itself.
  const removeStart = planRaceMarkerEdit(movedPit, 'start-finish', pitCell);
  expect(removeStart).toMatchObject({
    state: 'ready',
    operation: 'remove',
    added: null,
    removed: [{ ...pitCell, type: 'start-finish' }],
    markers: { startFinish: null, routeCheckpoints: [cp2Cell], repairSlots: [] },
  });
  expect(applyRaceMarkerEdit(movedPit, removeStart)?.markers).toEqual({
    startFinish: null,
    routeCheckpoints: [cp2Cell],
    repairSlots: [],
  });
});

test('rejects launch ramps for all marker types and blocks edits when a legacy marker is ambiguous', () => {
  const lower = { ...origin, pieceId: 'road-straight', rotation: 180 } as const;
  const upper = { ...lower, rotation: 0, elevation: 4 } as const;
  const rampCell = { x: 4, z: 0 };
  const city = draft(
    [lower, upper, { ...rampCell, pieceId: 'road-launch-ramp', rotation: 0 }],
    { startFinish: null, routeCheckpoints: [], repairSlots: [origin] },
  );

  for (const type of ['start-finish', 'route-checkpoint', 'repair-slot'] as const) {
    expect(planRaceMarkerEdit(city, type, rampCell).state).toBe('blocked');
    expect(placeRaceMarker(city, type, rampCell)).toBeUndefined();
    expect(planRaceMarkerEdit(city, type, { ...origin, elevation: 4 }).state).toBe('blocked');
    expect(placeRaceMarker(city, type, { ...origin, elevation: 4 })).toBeUndefined();
  }

  // Single-deck legacy marker without recorded elevation still toggles and replaces cleanly.
  const singleDeck = draft([upper], { startFinish: null, routeCheckpoints: [origin], repairSlots: [] });
  const replaced = placeRaceMarker(singleDeck, 'repair-slot', { ...origin, elevation: 4 })!;
  expect(replaced.markers).toEqual({ startFinish: null, routeCheckpoints: [], repairSlots: [{ ...origin, elevation: 4 }] });
  const removed = placeRaceMarker(singleDeck, 'route-checkpoint', origin)!;
  expect(removed.markers).toEqual(emptyMarkers);
});

test('appends a route checkpoint at the end of the sequence when replacing a Repair slot', () => {
  const cp1 = { x: 0, z: 0 };
  const cp2 = { x: 2, z: 0 };
  const pit = { x: 4, z: 0 };
  const city = draft(
    [cp1, cp2, pit].map((coord) => ({ ...coord, pieceId: 'road-straight', rotation: 90 as const })),
    { startFinish: null, routeCheckpoints: [cp1, cp2], repairSlots: [pit] },
  );
  const proposal = planRaceMarkerEdit(city, 'route-checkpoint', pit);
  expect(proposal).toMatchObject({
    state: 'ready',
    operation: 'replace',
    added: { ...pit, type: 'route-checkpoint', order: 3 },
    removed: [{ ...pit, type: 'repair-slot' }],
    markers: { startFinish: null, routeCheckpoints: [cp1, cp2, pit], repairSlots: [] },
  });
});

test('rejects cross-city and stale ready marker plans without writing storage', () => {
  const start = { x: -3, z: 0 };
  const target = { x: 0, z: 0 };
  const pit = { x: 3, z: 0 };
  const store = createCountingStorage();
  const library = openCityLibrary(store.storage);

  const baseA = library.create('city-a', 'City A');
  const cityA = library.restoreLayout(baseA, {
    ...baseA,
    blocks: [
      { ...start, pieceId: 'road-straight', rotation: 90 },
      { ...target, pieceId: 'road-straight', rotation: 90 },
      { ...pit, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: { startFinish: start, routeCheckpoints: [target], repairSlots: [] },
  })!;

  const baseB = library.create('city-b', 'City B');
  const cityB = library.restoreLayout(baseB, {
    ...baseB,
    blocks: [
      { ...start, pieceId: 'road-straight', rotation: 90 },
      { ...origin, pieceId: 'road-curve', rotation: 0 },
    ],
    markers: { startFinish: start, routeCheckpoints: [], repairSlots: [{ x: 0, z: 1 }] },
  })!;

  const planFromA = planRaceMarkerEdit(cityA, 'repair-slot', target);
  expect(planFromA.state).toBe('ready');
  if (planFromA.state !== 'ready') throw new Error('expected ready proposal');

  // Cross-city reuse paired with city B's current snapshot must fail with zero writes.
  const writesBeforeCrossCity = store.writes;
  expect(applyRaceMarkerEdit(cityB, planFromA)).toBeUndefined();
  expect(library.applyEdit(cityB.id, { kind: 'marker-plan', plan: planFromA, expected: cityB })).toBeUndefined();
  expect(store.writes).toBe(writesBeforeCrossCity);
  expect(library.get(cityB.id)).toEqual(cityB);

  // Stale plan paired with a fresh expected snapshot after an intervening edit must fail with zero writes.
  const updatedA = library.applyEdit(cityA.id, { kind: 'marker', type: 'repair-slot', coord: pit })!.after;
  const writesBeforeStale = store.writes;
  expect(applyRaceMarkerEdit(updatedA, planFromA)).toBeUndefined();
  expect(library.applyEdit(cityA.id, { kind: 'marker-plan', plan: planFromA, expected: updatedA })).toBeUndefined();
  expect(store.writes).toBe(writesBeforeStale);
  expect(library.get(cityA.id)).toEqual(updatedA);

  // Unbound copied plans are rejected even when paired with the matching snapshot.
  const freshPlan = planRaceMarkerEdit(updatedA, 'repair-slot', target);
  expect(freshPlan.state).toBe('ready');
  if (freshPlan.state !== 'ready') throw new Error('expected ready proposal');
  const copiedPlan = { ...freshPlan };
  expect(applyRaceMarkerEdit(updatedA, copiedPlan)).toBeUndefined();
  expect(library.applyEdit(cityA.id, { kind: 'marker-plan', plan: copiedPlan, expected: updatedA })).toBeUndefined();
  expect(store.writes).toBe(writesBeforeStale);
});
