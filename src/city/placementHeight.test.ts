import { describe, expect, it } from 'vitest';
import { openCityLibrary } from './library.js';
import { resolvePlacementHeight } from './placementHeight.js';
import { createStarterCity } from './starterCity.js';

describe('Builder edits on the starter hills', () => {
  it('keeps the approach aligned through erase, rebuild, undo and reload', () => {
    let save: string | null = null;
    const storage = { getItem: () => save, setItem: (_: string, value: string) => { save = value; } };
    const library = openCityLibrary(storage);
    const city = createStarterCity();
    const road = city.blocks.find(b => b.x === 3 && b.z === -2)!;
    const erased = library.eraseBlock(city.id, road)!;
    const lastGood = save;
    expect(library.placeBlock(city.id, 'building-shopfront', road)).toBeUndefined();
    expect(library.placeBlock(city.id, 'grass-road', road, 90)).toBeUndefined();
    expect(save).toBe(lastGood);
    const rebuilt = library.placeBlock(city.id, 'grass-road', road, 0)!;
    expect(rebuilt.blocks.at(-1)).toEqual({ ...road, pieceId: 'grass-road' });
    expect(openCityLibrary(storage).get(city.id)).toEqual(rebuilt);
    expect(library.restoreLayout(rebuilt, erased)).toEqual(erased);
    expect(library.restoreLayout(erased, rebuilt)).toEqual(rebuilt);
  });

  it('identifies the unsafe edge and permits the parallel road beside it', () => {
    const city = createStarterCity();
    const road = { x: 3, z: 2, pieceId: 'pavement-road', rotation: 90 } as const;
    expect(resolvePlacementHeight(city, road).reason).toMatch(/cliff/);
    expect(resolvePlacementHeight(city, { ...road, rotation: 0 }).height).toEqual({});
  });
});
