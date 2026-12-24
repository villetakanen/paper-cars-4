import { describe, expect, it } from 'vitest';
import { isCarPoseClear } from '../mode2/collision.js';
import { createCourseGeometry } from '../mode2/courseGeometry.js';
import type { BlockHeight } from './elevation.js';
import { getPlacedRoadOpenings } from './footprints.js';
import { validateRoadNetworkConnectivity, type PlacedRoadBlock } from './grid.js';
import { openCityLibrary } from './library.js';
import { resolvePlacementHeight } from './placementHeight.js';
import { eraseCityBlock, placeCityBlock } from './markers.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from './profile.js';
import { planSculpt } from './sculpt.js';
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
    expect(library.placeBlock(city.id, 'road-straight', road, 0, null,
      { elevation: road.elevation, slope: road.slope })).toBeUndefined();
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

  it('rejects a partial opening slope or a four-notch rise', () => {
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

  it.each(['empty-road-corner-large', 'empty-road-corner-large-open'] as const)(
    'cuts %s from notch 4 to 6 in both placement modes', (pieceId) => {
      const stepAt = (x: number, z: number) => {
        if (x === -0.5 && Math.abs(z) === 0.5) return 4;
        if (Math.abs(x - 1) === 0.5 && z === 1.5) return 6;
        return 10;
      };
      const terrain = Array.from({ length: 25 }, (_, i) => {
        const x = i % 5 - 2, z = Math.floor(i / 5) - 2;
        return { ...tile(x, z, 0), corners: {
          northwest: stepAt(x - 0.5, z - 0.5), northeast: stepAt(x + 0.5, z - 0.5),
          southwest: stepAt(x - 0.5, z + 0.5), southeast: stepAt(x + 0.5, z + 0.5),
        } };
      });
      const city = { ...base, terrain };
      const block = { ...bend, pieceId };
      const height = { elevation: 4, slope: { highElevation: 6, uphill: 'south' } } as const;
      expect(resolvePlacementHeight(city, block)).toEqual({ height });
      expect(resolvePlacementHeight(city, block, undefined, height)).toEqual({ height });
      const placed = placeCityBlock(city, pieceId, bend, bend.rotation)!;
      const road = placed.blocks[0]!;
      const profile = createHeightProfile(placed);
      const before = createHeightProfile(city);
      const size = city.cellSize;
      const field = createCourseGeometry(placed.blocks, size, city.id, profile, terrain).field!;
      expect(profile.cutRoads.has(road)).toBe(true);
      expect(profile.cutWalls.some(({ a1, a2 }) => Math.abs(a1 - a2) > 1e-8)).toBe(true);
      for (const { x1, z1, x2, z2, a1, a2 } of profile.cutWalls) {
        expect(a1).toBeCloseTo(roadHeightOffset(road, size, x1, z1));
        expect(a2).toBeCloseTo(roadHeightOffset(road, size, x2, z2));
      }
      for (const { from, to, direction } of getPlacedRoadOpenings(road)) {
        for (const [x, z] of [from, to]) {
          expect(profile.sampleGround(x * size, z * size).y).toBeCloseTo((direction === 'south' ? 6 : 4) * HEIGHT_STEP);
        }
      }
      for (let i = 1; i < 12; i += 1) {
        const angle = i * Math.PI / 24;
        const x = (-0.5 + 1.5 * Math.sin(angle)) * size;
        const z = (1.5 - 1.5 * Math.cos(angle)) * size;
        const deck = roadHeightOffset(road, size, x, z);
        expect(before.terrainOffset(x, z)).toBeGreaterThan(deck);
        expect(profile.terrainOffset(x, z)).toBeCloseTo(deck);
        expect(profile.sampleGround(x, z)).toEqual({ surface: 'road', y: deck });
        for (const heading of [angle - Math.PI / 2, angle + Math.PI / 2]) {
          expect(isCarPoseClear(field, { x, y: deck, z, heading, grounded: true, archetype: 'family' })).toBe(true);
        }
      }
      const rise = planSculpt(placed, { tool: 'elevate', cells: [bend], height: 0 });
      expect(rise.reason).toBeUndefined();
      const raised = rise.blocks[0]!;
      expect(raised).toMatchObject({ elevation: 5, slope: { highElevation: 7, uphill: 'south' } });
      expect(createHeightProfile({ ...placed, ...rise }).cutRoads.has(raised)).toBe(true);
      const lower = planSculpt({ ...placed, ...rise }, { tool: 'de-elevate', cells: [bend], height: 0 });
      expect(lower.reason).toBeUndefined();
      expect(lower.blocks).toEqual(placed.blocks);
      expect(lower.terrain).toEqual(terrain);
      expect(eraseCityBlock(placed, road)?.terrain).toEqual(terrain);
      const cliff = { ...city, terrain: terrain.map(t => ({ ...t, corners: Object.fromEntries(
        Object.entries(t.corners).map(([corner, step]) => [corner, step === 6 ? 8 : step]),
      ) as typeof t.corners })) };
      expect(resolvePlacementHeight(cliff, block).reason).toMatch(/cliff/);
      const dip = { ...city, terrain: terrain.map(t => t.x === 1 && t.z === 0 ? tile(1, 0, 0) : t) };
      expect(resolvePlacementHeight(dip, block).reason).toMatch(/dip/);
      expect(resolvePlacementHeight(dip, block, undefined, height).reason).toBeDefined();
    },
  );
});

describe('Explicit road elevations', () => {
  const city = { ...createStarterCity(), blocks: [], terrain: [], markers: {
    startFinish: null, routeCheckpoints: [], repairSlots: [],
  } };
  const road = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 } as const;
  const cross = { ...road, rotation: 90 } as const;
  const ramp = (elevation: number, highElevation: number, uphill: 'east' | 'west') =>
    ({ elevation, slope: { highElevation, uphill } });

  it.each([1, 2, 3, 4, 5])('checks a step %i opposing opening in both placement modes', elevation => {
    const neighbor = { ...cross, x: -1, elevation };
    const initial = { ...city, blocks: [neighbor] };
    for (const height of [undefined, { elevation: 0 }]) {
      const preview = resolvePlacementHeight(initial, cross, undefined, height, null);
      const placed = placeCityBlock(initial, cross.pieceId, cross, cross.rotation, null, height);
      if (elevation < 4) {
        expect(preview.reason).toMatch(/same height/);
        if (height) expect(placed).toBeUndefined();
        else expect(placed?.blocks.at(-1)).toMatchObject(ramp(0, elevation, 'west'));
      } else {
        expect(preview.height).toBeDefined();
        expect(placed?.blocks).toHaveLength(2);
      }
    }
  });

  it('uses the ramp exit height on flat ground and preserves different-width automatic joins', () => {
    const ground = { ...city, terrain: [
      { x: 0, z: 0, corners: { northwest: 0, northeast: 0, southwest: 0, southeast: 0 } },
    ] };
    const wide = { ...road, pieceId: 'road-straight' } as const;
    const left = { ...cross, x: -1 };
    const uphillByExit = { ...ground, blocks: [{ ...left, ...ramp(0, 2, 'east') }] };
    expect(resolvePlacementHeight(uphillByExit, wide).reason).toMatch(/same height/);
    expect(placeCityBlock(uphillByExit, wide.pieceId, wide, wide.rotation)).toBeUndefined();

    const downhillByExit = { ...ground, blocks: [{ ...left, ...ramp(0, 2, 'west') }] };
    expect(resolvePlacementHeight(downhillByExit, wide).height).toEqual({});
    expect(placeCityBlock(downhillByExit, wide.pieceId, wide, wide.rotation)?.blocks).toContainEqual(wide);
    expect(resolvePlacementHeight(downhillByExit, wide, undefined, { elevation: 0 }).reason).toMatch(/Align/);
  });

  it('keeps the existing deck height when automatically replacing a road without terrain', () => {
    const height = ramp(2, 4, 'east');
    const target = { ...cross, ...height };
    const neighbor = { ...cross, x: -1, elevation: 2 };
    const replacement = { ...target, pieceId: 'dirt-path-straight' } as const;
    const initial = { ...city, blocks: [neighbor, target] };
    expect(resolvePlacementHeight(initial, replacement, undefined, undefined, target).height).toEqual(height);
    expect(placeCityBlock(initial, replacement.pieceId, replacement, replacement.rotation, target)?.blocks)
      .toEqual([neighbor, replacement]);
  });

  it.each([0, 3])('checks four steps of crossing clearance above step %i in either order', elevation => {
    for (const [first, second] of [[road, cross], [cross, road]] as const) {
      for (const [one, two] of [[elevation, elevation + 3], [elevation + 3, elevation]]) {
        expect(resolvePlacementHeight({ ...city, blocks: [{ ...first, elevation: one }] },
          second, undefined, { elevation: two }).reason).toMatch(/four steps/);
      }
      for (const [one, two] of [[elevation, elevation + 4], [elevation + 4, elevation]]) {
        expect(resolvePlacementHeight({ ...city, blocks: [{ ...first, elevation: one }] },
          second, undefined, { elevation: two }).height).toEqual({ elevation: two });
      }
    }
  });

  it('checks the edges of overlap for rotated ramps in both placement orders', () => {
    const height: BlockHeight = { elevation: 0, slope: { highElevation: 3, uphill: 'south' } };
    expect(resolvePlacementHeight({ ...city, blocks: [{ ...road, ...height }] },
      cross, undefined, { elevation: 6 }).reason).toMatch(/clearance/);
    expect(resolvePlacementHeight({ ...city, blocks: [{ ...cross, elevation: 6 }] },
      road, undefined, height).reason).toMatch(/clearance/);
    expect(resolvePlacementHeight({ ...city, blocks: [{ ...road, ...height }] },
      cross, undefined, { elevation: 7 }).height).toEqual({ elevation: 7 });
    expect(resolvePlacementHeight({ ...city, blocks: [{ ...cross, elevation: 7 }] },
      road, undefined, height).height).toEqual(height);
  });

  it('validates grades, terrain cliffs and foundations while allowing incomplete roads', () => {
    const plateau = { x: 1, z: 0, corners: { northwest: 4, northeast: 4, southwest: 4, southeast: 4 } };
    const valley = { ...city, terrain: [plateau] };
    expect(resolvePlacementHeight(valley, cross, undefined, { elevation: 0 }).reason).toMatch(/cliff/);
    expect(resolvePlacementHeight(valley, cross, undefined, { elevation: 4 }).height).toEqual({ elevation: 4 });
    const terrace = { ...city, terrain: Array.from({ length: 9 }, (_, i) =>
      ({ ...plateau, x: i % 3, z: Math.floor(i / 3) - 1 })) };
    expect(resolvePlacementHeight(terrace, { ...road, x: 1 }, undefined, { elevation: 3 }).reason).toMatch(/bury/);
    expect(resolvePlacementHeight(city, cross, undefined, ramp(0, 4, 'east')).reason).toMatch(/one to three/);
    expect(resolvePlacementHeight(city, road, undefined, ramp(0, 2, 'east')).reason).toMatch(/aligned/);
    expect(resolvePlacementHeight(city, cross, undefined, ramp(19, 21, 'east')).reason).toMatch(/0 through step 20/);
    expect(resolvePlacementHeight(city, cross, undefined, ramp(0, 2, 'east')).height).toEqual(ramp(0, 2, 'east'));
    const building = { ...road, pieceId: 'building-cottage' } as const;
    expect(resolvePlacementHeight({ ...city, blocks: [building] }, cross, undefined, { elevation: 4 })
      .height).toEqual({ elevation: 4 });
  });

  it('extends one floor above two connected roads on a lower floor', () => {
    const lower = [{ ...cross }, { ...cross, x: 1 }];
    const initial = { ...city, blocks: lower };
    const upperLeft = placeCityBlock(initial, cross.pieceId, cross, cross.rotation, null, { elevation: 4 })!;
    const right = { ...cross, x: 1 };
    const upperRight = placeCityBlock(upperLeft, right.pieceId, right, right.rotation, null, { elevation: 4 })!;
    expect(upperRight.blocks).toHaveLength(4);
    expect(validateRoadNetworkConnectivity(upperRight.blocks).componentCount).toBe(2);
  });

  it('saves an ascent, level crossing and descent, and undoes edits to a selected deck', () => {
    let save: string | null = null;
    const storage = { getItem: () => save, setItem: (_: string, value: string) => { save = value; } };
    const library = openCityLibrary(storage);
    const base = library.create('bridge', 'Bridge');
    const place = (block: PlacedRoadBlock, height: BlockHeight, replace?: PlacedRoadBlock) =>
      library.placeBlock(base.id, block.pieceId, block, block.rotation, replace ?? null, height);
    expect(place({ ...cross, x: -2 }, ramp(0, 2, 'east'))).toBeDefined();
    const lastGood = save;
    expect(place({ ...cross, x: -1 }, { elevation: 1 })).toBeUndefined();
    expect(save).toBe(lastGood);
    expect(place({ ...cross, x: -1 }, ramp(2, 4, 'east'))).toBeDefined();
    const upper = { ...cross, elevation: 4 };
    expect(place(upper, upper)).toBeDefined();
    expect(place({ ...cross, x: 1 }, ramp(2, 4, 'west'))).toBeDefined();
    expect(place({ ...cross, x: 2 }, ramp(0, 2, 'west'))).toBeDefined();
    const lower = { ...road, elevation: 0 };
    expect(place(lower, lower)).toBeDefined();
    const painted = library.applyEdit(base.id, { kind: 'paint', coord: road, paint: 'pavement' })!.after;
    expect(validateRoadNetworkConnectivity(painted.blocks).componentCount).toBe(2);
    expect(openCityLibrary(storage).get(base.id)).toEqual(painted);
    const erase = library.applyEdit(base.id, { kind: 'erase', target: upper })!;
    expect(erase.after.terrain).toEqual(painted.terrain);
    expect(erase.after.blocks).toContainEqual(lower);
    expect(library.restoreLayout(erase.after, erase.before)).toEqual(painted);
    expect(library.restoreLayout(erase.before, erase.after)).toEqual(erase.after);
    expect(library.restoreLayout(erase.after, erase.before)).toEqual(painted);
    const replacement = { ...lower, pieceId: 'dirt-path-straight' } as const;
    expect(place(replacement, replacement, lower)?.blocks).toContainEqual(upper);
    expect(library.get(base.id)?.blocks).toContainEqual(replacement);
  });
});
