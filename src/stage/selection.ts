import type { BlockRotation } from '../city/catalog.js';
import type { GridCoord } from '../city/grid.js';

export type SelectionState = 'ready' | 'blocked' | 'incomplete' | 'unchanged';
export type SelectionModel = 'single-cell' | '2×2';

export interface Selection {
  readonly anchor: GridCoord;
  readonly cells: readonly GridCoord[];
}

export function selectCells(model: SelectionModel, { x, z }: GridCoord, rotation: BlockRotation): Selection {
  const anchor = { x, z };
  if (model === 'single-cell') return { anchor, cells: [anchor] };

  const west = rotation === 90 || rotation === 180 ? x - 1 : x;
  const north = rotation === 180 || rotation === 270 ? z - 1 : z;
  return {
    anchor,
    cells: [
      { x: west, z: north }, { x: west + 1, z: north },
      { x: west, z: north + 1 }, { x: west + 1, z: north + 1 },
    ],
  };
}
