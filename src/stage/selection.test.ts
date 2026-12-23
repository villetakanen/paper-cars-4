import { expect, it } from 'vitest';
import { selectCells } from './selection.js';

const anchor = { x: -3, z: 2 };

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
