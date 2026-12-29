import { expect, it } from 'vitest';
import { planRaceMarkerEdit, type CityDefinition } from '../city/index.js';
import { assessMarkerSelection, selectCells } from './selection.js';

const anchor = { x: -3, z: 2 };

function cityWith(blocks: CityDefinition['blocks'], markers: CityDefinition['markers']): CityDefinition {
  return { id: 'selection-test', name: 'Selection Test', cellSize: 1, blocks, markers };
}

it('keeps single-cell selections on the anchor', () => {
  expect(selectCells('single-cell', anchor, 90)).toEqual({ anchor, cells: [anchor] });
});

it.each([
  [0, -3, 2], [90, -4, 2], [180, -4, 1], [270, -3, 1],
] as const)('rotates a square about its anchor at %i degrees', (rotation, x, z) => {
  expect(selectCells('2×2', anchor, rotation)).toEqual({
    anchor, cells: [{ x, z }, { x: x + 1, z }, { x, z: z + 1 }, { x: x + 1, z: z + 1 }],
  });
});

it('requires an explicit deck choice at an ambiguous crossing without losing selection', () => {
  const cell = { x: 0, z: 0 };
  const city = cityWith(
    [
      { ...cell, pieceId: 'road-straight', rotation: 180, elevation: 3 },
      { ...cell, pieceId: 'road-straight', rotation: 0, elevation: 7 },
    ],
    { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  );
  const selected = selectCells('single-cell', cell, 0);
  const incomplete = assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', selected.anchor));
  expect(incomplete).toMatchObject({ state: 'incomplete', toolMark: 'plus' });
  expect(incomplete.plan).toBeUndefined();
  expect(incomplete.feedback).toMatch(/Choose a road height/);

  const chosen = assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', { ...selected.anchor, elevation: 7 }));
  expect(chosen).toMatchObject({ state: 'ready', toolMark: 'plus', feedback: 'Click to place Route checkpoint 1' });
  expect(chosen.plan?.coord).toEqual({ ...cell, elevation: 7 });
});

it('assesses place, remove, replace, prospective checkpoint order, and touch wording', () => {
  const cp1 = { x: 0, z: 0 };
  const cp2 = { x: 2, z: 0 };
  const pit = { x: 4, z: 0 };
  const open = { x: 6, z: 0 };
  const city = cityWith(
    [cp1, cp2, pit, open].map((coord) => ({ ...coord, pieceId: 'road-straight', rotation: 90 as const })),
    { startFinish: null, routeCheckpoints: [cp1, cp2], repairSlots: [pit] },
  );

  const place = assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', open));
  expect(place).toMatchObject({ state: 'ready', feedback: 'Click to place Route checkpoint 3', toolMark: 'plus' });
  expect(assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', open), true).feedback)
    .toBe('Tap again to place Route checkpoint 3');

  const remove = assessMarkerSelection(planRaceMarkerEdit(city, 'repair-slot', pit));
  expect(remove).toMatchObject({ state: 'ready', feedback: 'Removes Repair slot', toolMark: 'x' });
  expect(assessMarkerSelection(planRaceMarkerEdit(city, 'repair-slot', pit), true).feedback)
    .toBe('Tap again to remove Repair slot');

  const replace = assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', pit));
  expect(replace).toMatchObject({
    state: 'ready',
    feedback: 'Click to replace Repair slot with Route checkpoint 3',
    toolMark: 'plus',
  });
  expect(assessMarkerSelection(planRaceMarkerEdit(city, 'route-checkpoint', pit), true).feedback)
    .toBe('Tap again to replace Repair slot with Route checkpoint 3');
});

it('describes both ends of Start / Finish relocation and blocks ineligible replacements', () => {
  const start = { x: -2, z: 0 };
  const empty = { x: 0, z: 0 };
  const pit = { x: 2, z: 0 };
  const curve = { x: 4, z: 0 };
  const sliver = { x: 4, z: 1 };
  const city = cityWith(
    [
      { ...start, pieceId: 'road-straight', rotation: 90 },
      { ...empty, pieceId: 'road-straight', rotation: 90 },
      { ...pit, pieceId: 'road-straight', rotation: 90 },
      { ...curve, pieceId: 'road-curve', rotation: 0 },
    ],
    { startFinish: start, routeCheckpoints: [], repairSlots: [pit, sliver] },
  );

  const moveEmpty = assessMarkerSelection(planRaceMarkerEdit(city, 'start-finish', empty));
  expect(moveEmpty).toMatchObject({
    state: 'ready',
    feedback: 'Click to place Start / Finish · Removes Start / Finish at (-2, 0)',
    toolMark: 'plus',
  });

  const moveReplace = assessMarkerSelection(planRaceMarkerEdit(city, 'start-finish', pit));
  expect(moveReplace).toMatchObject({
    state: 'ready',
    feedback: 'Click to replace Repair slot with Start / Finish · Removes Start / Finish at (-2, 0)',
    toolMark: 'plus',
  });

  const blocked = assessMarkerSelection(planRaceMarkerEdit(city, 'start-finish', sliver));
  expect(blocked.state).toBe('blocked');
  expect(blocked.plan).toBeUndefined();
  expect(blocked.feedback).toMatch(/safe starting poses/i);
});
