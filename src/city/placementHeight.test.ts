import { describe, expect, it } from 'vitest';
import { openCityLibrary } from './library.js';
import { resolvePlacementHeight } from './placementHeight.js';
import { eraseCityBlock, placeCityBlock } from './markers.js';
import { createHeightProfile, HEIGHT_STEP } from './profile.js';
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
    expect(library.placeBlock(city.id, 'road-straight', road, 0)).toBeUndefined();
    expect(save).toBe(lastGood);
    const rebuilt = library.placeBlock(city.id, 'road-straight', road, 90)!;
    expect(rebuilt.blocks.at(-1)).toEqual(road);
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

describe('Large sweeping corner cuts', () => {
  const bend = { x: 0, z: 0, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
  const base = { ...createStarterCity(), blocks: [], markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] } };
  const tile = (x: number, z: number, step: number) => ({
    x, z, corners: { northwest: step, northeast: step, southwest: step, southeast: step },
    paint: 'pavement' as const,
  });

  it.each([1, 4])('cuts a step %i hill under the road and restores the authored hillside on erase', (step) => {
    const city = { ...base, terrain: [tile(1, 0, step)] };
    const before = createHeightProfile(city);
    const placed = placeCityBlock(city, bend.pieceId, bend, bend.rotation)!;
    expect(placed.blocks).toEqual([bend]);
    expect(placed.terrain).toEqual(city.terrain);
    const profile = createHeightProfile(placed);
    expect(profile.cutRoads.has(placed.blocks[0]!)).toBe(true);
    expect(profile.cutWalls.length).toBeGreaterThan(0);
    const x = city.cellSize * 0.75;
    const z = city.cellSize * 0.31;
    expect(before.terrainOffset(x, z)).toBeGreaterThan(0);
    expect(profile.terrainOffset(x, z)).toBe(0);
    expect(profile.sampleGround(x, z)).toEqual({ surface: 'road', y: 0 });
    expect(profile.sampleGround(city.cellSize, 0).surface).toBe('pavement');
    const erased = eraseCityBlock(placed, bend)!;
    expect(createHeightProfile(erased).terrainOffset(x, z)).toBe(before.terrainOffset(x, z));
    if (step === 4) {
      expect(profile.cliffs.length).toBeGreaterThan(0);
      expect(profile.sampleGround(city.cellSize, 0).y).toBeGreaterThanOrEqual(4 * HEIGHT_STEP);
    }
  });

  it.each(['empty', 'pavement'] as const)('leaves the %s open corner clear across its internal seam', (surface) => {
    const city = { ...base, terrain: [tile(1, 0, 4)] };
    const placed = placeCityBlock(city, `${surface}-road-corner-large-open`, bend, bend.rotation)!;
    const profile = createHeightProfile(placed);
    const size = city.cellSize;
    const seam = size * 0.5;
    expect(profile.cutWalls.length).toBeGreaterThan(0);
    expect(profile.sampleGround(seam - size * 0.01, size * 0.3)).toEqual({ surface: 'road', y: 0 });
    expect(profile.sampleGround(seam + size * 0.01, size * 0.3)).toEqual({ surface: 'road', y: 0 });
    expect(profile.cutWalls.filter(({ x1, z1, x2, z2 }) =>
      Math.abs(x1 - seam) < 1e-8 && Math.abs(x2 - seam) < 1e-8
      && Math.min(z1, z2) < size * 0.4 && Math.max(z1, z2) > size * 0.2,
    )).toEqual([]);
  });

  it('rejects a partial mouth slope or unequal mouth levels', () => {
    expect(resolvePlacementHeight({ ...base, terrain: [tile(1, 0, 4), tile(-1, -1, 2)] }, bend).reason).toBeDefined();
    expect(resolvePlacementHeight({ ...base, terrain: [tile(1, 0, 4), tile(1, 2, 4)] }, bend).reason).toBeDefined();
  });

  it('cuts at a shared elevated mouth height and rejects a dip under the curve', () => {
    const terrace = Array.from({ length: 25 }, (_, i) => {
      const x = i % 5 - 2;
      const z = Math.floor(i / 5) - 2;
      return tile(x, z, x === 1 && z === 0 ? 8 : 4);
    });
    expect(resolvePlacementHeight({ ...base, terrain: terrace }, bend).height).toEqual({ elevation: 4 });
    const dip = terrace.map(t => t.x === 1 && t.z === 1 ? tile(1, 1, 0) : t);
    expect(resolvePlacementHeight({ ...base, terrain: dip }, bend).reason).toBeDefined();
  });
});
