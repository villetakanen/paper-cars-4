import { describe, expect, it } from 'vitest';
import { CAR_ARCHETYPES } from '../mode2/cars.js';
import { BRIDGE_VEHICLE_CLEARANCE, createBridgeSpans } from './bridge.js';
import { createHeightProfile, HEIGHT_STEP, type HeightProfile } from './profile.js';
import type { CityDefinition } from './markers.js';
import { planSculpt } from './sculpt.js';
import { STARTER_CITY } from './starterCity.js';
import type { TerrainTile } from './terrain.js';

const at = (x: number, z = 0) => ({ x, z });
const flat = (height: number) => ({
  northwest: height, northeast: height, southeast: height, southwest: height,
});
const tile = (x: number, height: number, z = 0): TerrainTile => ({ ...at(x, z), corners: flat(height) });
const empty: CityDefinition = {
  id: 'test', name: 'Test', cellSize: 1, blocks: [],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};

describe('terrain sculpting', () => {
  it('moves each mixed corner once and keeps pavement', () => {
    const painted: TerrainTile = {
      ...at(0), corners: { northwest: 0, northeast: 1, southeast: 2, southwest: 3 }, paint: 'pavement',
    };
    const plan = planSculpt({ ...empty, terrain: [painted] }, {
      tool: 'raise', cells: [at(0), at(1), at(0)], height: 0,
    });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toEqual([
      { ...painted, corners: { northwest: 1, northeast: 2, southeast: 3, southwest: 4 } }, tile(1, 1),
    ]);
    const lowered = planSculpt({ ...empty, terrain: plan.terrain }, {
      tool: 'lower', cells: [at(0), at(1)], height: 0,
    });
    expect(lowered.terrain).toEqual([painted, tile(1, 0)]);
  });

  it('keeps bounded corners and includes both safe and blocked cells in an invalid preview', () => {
    const plan = planSculpt({ ...empty, terrain: [tile(0, 20)] }, {
      tool: 'raise', cells: [at(0), at(2)], height: 0,
    });
    expect(plan.reason).toMatch(/steps 0 and 20/);
    expect(plan.terrain).toEqual([tile(0, 20), tile(2, 1)]);
    expect(plan.affected).toEqual(expect.arrayContaining([at(0), at(2)]));
    expect(planSculpt(empty, { tool: 'flatten', cells: [at(0)], height: 1.5 }).reason).toMatch(/height/);
    expect(planSculpt(empty, { tool: 'lower', cells: [at(0)], height: 0 }).reason).toMatch(/steps 0 and 20/);
  });

  it('sets only the snapped strip to rounded steps between fixed tiles and previews adjacent surfaces', () => {
    const city = { ...empty, terrain: [tile(4, 4), tile(4, 4, 1), tile(0, 0)] };
    const plan = planSculpt(city, { tool: 'smooth', cells: [at(0), at(2, -1), at(4, 1)], height: 20 });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toEqual([...city.terrain, tile(1, 1), tile(2, 2), tile(3, 3)]);
    expect(plan.affected).toEqual(expect.arrayContaining([at(2, -1), at(3, 1)]));
    const reverse = planSculpt(city, { tool: 'smooth', cells: [at(4), at(0)], height: 0 });
    expect(reverse.terrain).toEqual(expect.arrayContaining([...plan.terrain]));
    expect(planSculpt({ ...empty, terrain: [tile(2, 8)] }, {
      tool: 'smooth', cells: [at(0), at(2)], height: 0,
    }).reason).toMatch(/drag farther/i);
  });

  it('previews both sides of a new cliff even where resolved ground height stays put', () => {
    const plan = planSculpt(empty, { tool: 'flatten', cells: [at(0)], height: 20 });
    expect(plan.terrain).toEqual([tile(0, 20)]);
    expect(plan.affected).toEqual(expect.arrayContaining([at(0), at(1), at(0, 1), at(-1), at(0, -1)]));
  });

  it.each(['pavement-road', 'building-cottage', 'overhead-lights'] as const)(
    'protects %s from changes to its occupied or resolved ground',
    (pieceId) => {
      const city: CityDefinition = { ...empty, blocks: [{ ...at(1), pieceId, rotation: 90 }] };
      const affected = planSculpt(city, { tool: 'raise', cells: [at(0), at(-2)], height: 0 });
      expect(affected.reason).toMatch(/road|foundation/);
      expect(affected.affected).toEqual(expect.arrayContaining([at(1), at(-2)]));
      expect(affected.terrain).toEqual([tile(0, 1), tile(-2, 1)]);
    },
  );

  describe('around a hillside road cut', () => {
    const bend = { ...at(0), pieceId: 'empty-road-corner-large', rotation: 0, elevation: 4 } as const;
    const terrace = [-2, -1, 0, 1, 2];
    const city = {
      ...empty, blocks: [bend],
      terrain: terrace.flatMap(z => terrace.map(x => tile(x, x === 1 && z === 0 ? 8 : 4, z))),
    };

    it.each([[-1, 0], [1, 2]])('rejects flattening the approach tile at (%i, %i)', (x, z) => {
      const before = createHeightProfile(city);
      expect(before.cutRoads.has(bend)).toBe(true);
      const plan = planSculpt(city, { tool: 'flatten', cells: [at(x, z)], height: 0 });
      const proposed = createHeightProfile({ ...city, terrain: plan.terrain });
      expect(proposed.cutRoads.has(bend)).toBe(false);
      expect(proposed.terrainOffset(0.75, 0.31)).toBeGreaterThan(before.terrainOffset(0.75, 0.31));
      expect(plan.reason).toMatch(/hillside road cut/);
    });

    it.each([[-2, 0], [2, 2]])('allows flattening nearby terrain at (%i, %i)', (x, z) => {
      const plan = planSculpt(city, { tool: 'flatten', cells: [at(x, z)], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.terrain).toContainEqual(tile(x, 0, z));
      expect(createHeightProfile({ ...city, terrain: plan.terrain }).cutRoads.has(bend)).toBe(true);
    });
  });

  it('refits starter bridge supports and preserves both deck contacts', () => {
    const cell = at(-10, -2);
    const plan = planSculpt(STARTER_CITY, { tool: 'flatten', cells: [cell], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.affected).toContainEqual(at(-9, -1));
    expect(plan.terrain.find(({ x, z }) => x === cell.x && z === cell.z)).toEqual(tile(-10, 0, -2));

    const before = createHeightProfile(STARTER_CITY);
    const after = createHeightProfile({ ...STARTER_CITY, terrain: plan.terrain });
    const spansBefore = createBridgeSpans(STARTER_CITY.blocks, 1, before);
    const spansAfter = createBridgeSpans(STARTER_CITY.blocks, 1, after);
    expect(spansAfter.map(span => span.slab)).toEqual(spansBefore.map(span => span.slab));
    const findBases = (spans: typeof spansBefore) => spans.find(span => span.block.z === -1)!.pillars.map(pillar => pillar.minY);
    expect(Math.min(...findBases(spansBefore))).toBeCloseTo(3 * HEIGHT_STEP);
    expect(Math.min(...findBases(spansAfter))).toBeCloseTo(2.21 * HEIGHT_STEP);

    for (const deck of [3 * HEIGHT_STEP, 7 * HEIGHT_STEP]) {
      expect(after.sampleGround(-9, 0, deck)).toEqual(before.sampleGround(-9, 0, deck));
    }
    expect(planSculpt(STARTER_CITY, { tool: 'raise', cells: [at(-9, 0)], height: 0 }).reason).toMatch(/road/);
  });

  it('rejects inadequate clearance below a bridge even when its centre still classifies it as suspended', () => {
    expect(BRIDGE_VEHICLE_CLEARANCE).toBe(Math.max(...Object.values(CAR_ARCHETYPES).map(({ height }) => height)));
    const city: CityDefinition = {
      ...empty, blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 4 }],
    };
    const cells = [-1, 0, 1].flatMap(x => [-1, 0, 1].map(z => at(x, z)));
    const plan = planSculpt(city, { tool: 'flatten', cells, height: 3 });
    expect(plan.reason).toMatch(/space below a bridge/);

    const legacy = { ...city, terrain: [tile(0, 1)] };
    expect(planSculpt(legacy, { tool: 'lower', cells: [at(0)], height: 0 }).reason).toBeUndefined();
  });

  it('allows a raise when only terrain outside the bridge slab exceeds its clearance', () => {
    const city: CityDefinition = {
      ...empty, blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 5 }],
      terrain: [-1, 0, 1].flatMap(z => [-1, 0, 1].map(x => tile(x, x === 1 && z === 1 ? 4 : 2, z))),
    };
    const plan = planSculpt(city, { tool: 'raise', cells: [at(1)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toContainEqual(tile(1, 3));
  });

  it('protects bridge clearance when lowering a tile removes a tapered cliff', () => {
    const city: CityDefinition = {
      ...empty, blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 4 }],
      terrain: [[5, 5, 3], [2, 1, 3], [0, 2, 5]].flatMap((row, z) =>
        row.map((height, x) => tile(x - 1, height, z - 1))),
    };
    const plan = planSculpt(city, { tool: 'lower', cells: [at(0, -1)], height: 0 });
    expect(plan.reason).toMatch(/space below a bridge/);
    expect(plan.terrain).toContainEqual(tile(0, 4, -1));
    const before = createHeightProfile(city);
    const after = createHeightProfile({ ...city, terrain: plan.terrain });
    const [bridge] = createBridgeSpans(city.blocks, 1, before);
    const clearanceLimit = bridge!.slab.minY - BRIDGE_VEHICLE_CLEARANCE;
    const atNorthEdge = ({ cellX, cellZ, x1, x2 }: HeightProfile['cliffs'][number]) =>
      cellX === 0 && cellZ === -1 && x1 !== x2;
    expect(before.cliffs.filter(atNorthEdge)).toHaveLength(2);
    expect(after.cliffs.filter(atNorthEdge)).toHaveLength(0);
    expect(before.terrainOffset(0, -0.499999)).toBeLessThan(clearanceLimit);
    expect(after.terrainOffset(0, -0.499999)).toBeGreaterThan(clearanceLimit);
  });

  it('rejects a clearance loss inside the slab with all bridge pillars intact', () => {
    const mixed = (x: number, z: number, northwest: number, northeast: number,
      southeast: number, southwest: number): TerrainTile => ({
      ...at(x, z), corners: { northwest, northeast, southeast, southwest },
    });
    const city: CityDefinition = {
      ...empty, blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 4 }],
      terrain: [
        mixed(0, 0, 0, 0, 0, 3), mixed(-1, 0, 0, 0, 3, 0), mixed(-1, 1, 0, 3, 0, 0),
        mixed(0, 1, 3, 3, 0, 0), mixed(1, 0, 0, 0, 0, 3),
      ],
    };
    const plan = planSculpt(city, { tool: 'flatten', cells: [at(1, 1)], height: 3 });
    expect(plan.reason).toMatch(/space below a bridge/);
    const before = createHeightProfile(city);
    const after = createHeightProfile({ ...city, terrain: plan.terrain });
    const [bridge] = createBridgeSpans(city.blocks, 1, before);
    expect(before.terrainOffset(-0.2, 0.49)).toBeGreaterThan(bridge!.slab.minY - BRIDGE_VEHICLE_CLEARANCE);
    expect(after.terrainOffset(-0.2, 0.49)).toBeGreaterThan(before.terrainOffset(-0.2, 0.49));
    expect(before.cliffs).toHaveLength(0);
    expect(after.cliffs).toHaveLength(0);
    expect(createBridgeSpans(city.blocks, 1, before)[0]?.pillars).toHaveLength(4);
    expect(createBridgeSpans(city.blocks, 1, after)[0]?.pillars).toHaveLength(4);
  });
});
