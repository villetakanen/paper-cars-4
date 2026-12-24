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

  it('protects a road from changes to its resolved ground', () => {
    const city: CityDefinition = { ...empty, blocks: [{ ...at(1), pieceId: 'pavement-road', rotation: 90 }] };
    const affected = planSculpt(city, { tool: 'raise', cells: [at(0), at(-2)], height: 0 });
    expect(affected.reason).toMatch(/road/);
    expect(affected.affected).toEqual(expect.arrayContaining([at(1), at(-2)]));
    expect(affected.terrain).toEqual([tile(0, 1), tile(-2, 1)]);
  });

  it.each(['building-cottage', 'overhead-lights'] as const)(
    'clears %s when sculpting changes its resolved ground',
    (pieceId) => {
      const city: CityDefinition = { ...empty, blocks: [{ ...at(1), pieceId, rotation: 90 }] };
      const affected = planSculpt(city, { tool: 'raise', cells: [at(0), at(-2)], height: 0 });
      expect(affected.reason).toBeUndefined();
      expect(affected.blocks).toEqual([]);
      expect(affected.affected).toEqual(expect.arrayContaining([at(1), at(-2)]));
      expect(affected.terrain).toEqual([tile(0, 1), tile(-2, 1)]);
    },
  );

  it('keeps scenery when a road conflict blocks the same stroke', () => {
    const city = { ...empty, blocks: [
      { ...at(0), pieceId: 'building-cottage', rotation: 0 },
      { ...at(5), pieceId: 'pavement-road', rotation: 0 },
    ] } satisfies CityDefinition;
    const plan = planSculpt(city, { tool: 'raise', cells: [at(0), at(5)], height: 0 });
    expect(plan.reason).toMatch(/road/);
    expect(plan.blocks).toBe(city.blocks);
  });

  describe('around a hillside road cut', () => {
    const bend = { ...at(0), pieceId: 'empty-road-corner-large', rotation: 0, elevation: 4 } as const;
    const terrace = [-2, -1, 0, 1, 2];
    const city = {
      ...empty, blocks: [bend],
      terrain: terrace.flatMap(z => terrace.map(x => tile(x, x === 1 && z === 0 ? 8 : 4, z))),
    };

    it.each([['elevate', 5], ['de-elevate', 3]] as const)('moves the existing cut with %s', (tool, elevation) => {
      const plan = planSculpt(city, { tool, cells: [at(0)], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.blocks).toEqual([{ ...bend, elevation }]);
      const profile = createHeightProfile({ ...city, blocks: plan.blocks, terrain: plan.terrain });
      expect(profile.cutRoads.has(plan.blocks[0]!)).toBe(true);
      expect(profile.cutWalls.length).toBeGreaterThan(0);
      expect(profile.terrainOffset(0.75, 0.31)).toBe(elevation * HEIGHT_STEP);
    });

    it.each([[-1, 0], [1, 2]])('rejects flattening the approach tile at (%i, %i)', (x, z) => {
      const plan = planSculpt(city, { tool: 'flatten', cells: [at(x, z)], height: 0 });
      expect(plan.reason).toMatch(/hillside road cut/);
    });

    it.each([[-2, 0], [2, 2]])('allows flattening nearby terrain at (%i, %i)', (x, z) => {
      const plan = planSculpt(city, { tool: 'flatten', cells: [at(x, z)], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.terrain).toContainEqual(tile(x, 0, z));
      expect(createHeightProfile({ ...city, terrain: plan.terrain }).cutRoads.has(bend)).toBe(true);
    });
  });

  it('raises the West Ridge bend and restores it when lowered', () => {
    const cell = at(-12, 1);
    const before = createHeightProfile(STARTER_CITY);
    const bend = STARTER_CITY.blocks.find(block => block.pieceId === 'road-curve' && block.x === cell.x && block.z === cell.z)!;
    const index = STARTER_CITY.blocks.indexOf(bend);
    expect(before.cutRoads.has(bend)).toBe(true);
    const rise = planSculpt(STARTER_CITY, { tool: 'elevate', cells: [cell], height: 0 });
    expect(rise.reason).toBeUndefined();
    const raisedCity = { ...STARTER_CITY, ...rise };
    const raised = createHeightProfile(raisedCity);
    expect(rise.blocks[index]).toEqual({ ...bend, elevation: 4 });
    expect(raised.cutRoads.has(rise.blocks[index]!)).toBe(true);
    expect(raised.cutWalls.some(wall => wall.a1 === 4 * HEIGHT_STEP)).toBe(true);
    const lower = planSculpt(raisedCity, { tool: 'de-elevate', cells: [cell], height: 0 });
    expect(lower.reason).toBeUndefined();
    expect(lower.blocks[index]).toEqual(bend);
    expect(lower.terrain).toEqual(STARTER_CITY.terrain);
    expect(createHeightProfile({ ...STARTER_CITY, ...lower }).cutRoads.has(lower.blocks[index]!)).toBe(true);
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

describe('whole-tile elevation', () => {
  const crossing: CityDefinition = {
    ...empty,
    blocks: [
      { ...at(0), pieceId: 'pavement-road', rotation: 0 },
      { ...at(0), pieceId: 'pavement-road', rotation: 90, elevation: 4 },
      { ...at(4), pieceId: 'pylon', rotation: 270 },
    ],
    markers: {
      startFinish: null,
      routeCheckpoints: [{ ...at(0), elevation: 4 }],
      repairSlots: [{ ...at(0), elevation: 0 }],
    },
    terrain: [{ ...tile(0, 0), paint: 'pavement' }],
  };

  it('moves both decks and preserves their markers, order, pavement and untouched pieces', () => {
    const plan = planSculpt(crossing, { tool: 'elevate', cells: [at(0)], height: 20 });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toEqual([{ ...tile(0, 1), paint: 'pavement' }]);
    expect(plan.blocks).toEqual([
      { ...crossing.blocks[0], elevation: 1 },
      { ...crossing.blocks[1], elevation: 5 },
      crossing.blocks[2],
    ]);
    expect(plan.blocks[2]).toBe(crossing.blocks[2]);
    expect(plan.markers).toEqual({
      startFinish: null,
      routeCheckpoints: [{ ...at(0), elevation: 5 }],
      repairSlots: [{ ...at(0), elevation: 1 }],
    });

    const lowered = planSculpt({ ...crossing, ...plan }, { tool: 'de-elevate', cells: [at(0)], height: 20 });
    expect(lowered.reason).toBeUndefined();
    expect(lowered.blocks.map(block => block.elevation ?? 0)).toEqual([0, 4, 0]);
    expect(lowered.terrain).toEqual(crossing.terrain);
    expect(lowered.markers.repairSlots).toEqual([{ ...at(0), elevation: 0 }]);
  });

  it('translates a ramp’s two endpoints and an isolated prop without changing rotation', () => {
    const ramp = {
      ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 2,
      slope: { uphill: 'north', highElevation: 4 },
    } as const;
    const prop = { ...at(4), pieceId: 'pylon', rotation: 270 } as const;
    const terrain = { ...at(0), corners: { northwest: 4, northeast: 4, southeast: 2, southwest: 2 } };
    const city = { ...empty, blocks: [ramp, prop], terrain: [terrain] };
    const translated = planSculpt(city, { tool: 'de-elevate', cells: [at(0)], height: 0 });
    expect(translated.reason).toBeUndefined();
    expect(translated.blocks).toEqual([{ ...ramp, elevation: 1, slope: { ...ramp.slope, highElevation: 3 } }, prop]);
    expect(translated.terrain).toEqual([
      { ...at(0), corners: { northwest: 3, northeast: 3, southeast: 1, southwest: 1 } },
    ]);
    const raisedProp = planSculpt(city, { tool: 'elevate', cells: [at(4)], height: 0 });
    expect(raisedProp.reason).toBeUndefined();
    expect(raisedProp.blocks).toEqual([ramp, { ...prop, elevation: 1 }]);
  });

  it('moves an expanded launch ramp from either occupied tile', () => {
    const city = {
      ...empty, blocks: [{ ...at(0), pieceId: 'road-launch-ramp', rotation: 0 }] as const,
    };
    for (const cell of [at(0), at(0, 1)]) {
      const plan = planSculpt(city, { tool: 'elevate', cells: [cell], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.blocks).toEqual([{ ...city.blocks[0], elevation: 1 }]);
      expect(plan.terrain).toEqual(expect.arrayContaining([tile(0, 1), tile(0, 1, 1)]));
    }
  });

  it('raises a road beneath a gantry without raising the unselected tiles under its feet', () => {
    const road = { ...at(0), pieceId: 'pavement-road', rotation: 0 } as const;
    const gantry = { ...at(0), pieceId: 'overhead-lights', rotation: 0 } as const;
    const plan = planSculpt({ ...empty, blocks: [road, gantry] }, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toEqual([tile(0, 1)]);
    expect(plan.blocks).toEqual([{ ...road, elevation: 1 }]);
  });

  it('clears scenery when its own height limit would prevent moving the terrain', () => {
    const building = { ...at(0), pieceId: 'building-cottage', rotation: 0, elevation: 20 } as const;
    const plan = planSculpt({ ...empty, blocks: [building] }, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.terrain).toEqual([tile(0, 1)]);
    expect(plan.blocks).toEqual([]);
  });

  it('grades both immediate approaches through three notches, leaves a gap at four and restores both', () => {
    const street = {
      ...empty,
      blocks: [-2, -1, 0, 1, 2].map(z => ({ ...at(0, z), pieceId: 'pavement-road', rotation: 0 } as const)),
    };
    let city: CityDefinition = street;
    for (const [tool, height] of [
      ['elevate', 1], ['elevate', 2], ['elevate', 3], ['elevate', 4],
      ['de-elevate', 3], ['de-elevate', 2], ['de-elevate', 1], ['de-elevate', 0],
    ] as const) {
      const plan = planSculpt(city, { tool, cells: [at(0)], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.blocks[0]).toBe(street.blocks[0]);
      expect(plan.blocks[4]).toBe(street.blocks[4]);
      expect(plan.blocks[2]).toEqual({ ...street.blocks[2], elevation: height });
      const graded = height > 0 && height < 4;
      expect(plan.blocks[1]?.slope).toEqual(graded
        ? { highElevation: height, uphill: 'south', automaticBaseElevation: 0 } : undefined);
      expect(plan.blocks[3]?.slope).toEqual(graded
        ? { highElevation: height, uphill: 'north', automaticBaseElevation: 0 } : undefined);
      city = { ...city, ...plan };
    }
  });

  it('leaves a cliff at aligned road ends when the adjoining piece cannot supply a ramp', () => {
    const city = {
      ...empty,
      blocks: [
        { ...at(0), pieceId: 'empty-road', rotation: 90 },
        { ...at(0, 1), pieceId: 'empty-road-end', rotation: 90 },
      ] as const,
    };
    const plan = planSculpt(city, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.blocks).toEqual([{ ...city.blocks[0], elevation: 1 }, city.blocks[1]]);
    const profile = createHeightProfile({ ...city, ...plan });
    expect(profile.cliffs).toContainEqual(expect.objectContaining({ cellX: 0, cellZ: 0, z1: 0.5, z2: 0.5 }));
  });

  it('leaves an approach open when grading it would reduce crossing clearance', () => {
    const groundRoad = { ...at(0, 1), pieceId: 'pavement-road', rotation: 0 } as const;
    const upperRoad = { ...groundRoad, rotation: 90, elevation: 4 } as const;
    const city = { ...empty, blocks: [{ ...groundRoad, z: 0 }, groundRoad, upperRoad] };
    const plan = planSculpt(city, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.blocks[0]?.elevation).toBe(1);
    expect(plan.blocks[1]).toBe(groundRoad);
    expect(plan.blocks[2]).toBe(upperRoad);
  });

  it('keeps a manually authored approach when its neighbouring road changes height', () => {
    const manual = {
      ...at(0, 1), pieceId: 'pavement-road', rotation: 0, elevation: 0,
      slope: { uphill: 'north', highElevation: 2 },
    } as const;
    const city = {
      ...empty,
      terrain: [tile(0, 2)],
      blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 2 }, manual],
    } satisfies CityDefinition;
    const plan = planSculpt(city, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toBeUndefined();
    expect(plan.blocks[0]?.elevation).toBe(3);
    expect(plan.blocks[1]).toBe(manual);
  });

  it.each(([
    { pieceId: 'pavement-road-roundabout-assembled-grid', exits: 4 },
    { pieceId: 'pavement-road-roundabout-assembled-grid-three', exits: 3 },
  ] as const).flatMap(piece => [
    { ...piece, tool: 'elevate', height: 2 } as const,
    { ...piece, tool: 'de-elevate', height: 0 } as const,
  ]))(
    'changes the $exits-exit roundabout and grades only its approaches with $tool',
    ({ pieceId, exits, tool, height }) => {
      const roundabout = { ...at(0), pieceId, rotation: 90, elevation: 1 } as const;
      const approaches = [
        { ...at(0, -1), pieceId: 'empty-road', rotation: 90, elevation: 1 },
        { ...at(1), pieceId: 'empty-road', rotation: 0, elevation: 1 },
        { ...at(0, 1), pieceId: 'empty-road', rotation: 90, elevation: 1 },
        { ...at(-1), pieceId: 'empty-road', rotation: 0, elevation: 1 },
      ] as const;
      const city: CityDefinition = {
        ...empty,
        terrain: [-2, -1, 0, 1, 2].flatMap(z => [-2, -1, 0, 1, 2].map(x => tile(x, 1, z))),
        blocks: [roundabout, ...approaches],
      };
      const plan = planSculpt(city, { tool, cells: [at(0)], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.blocks[0]).toEqual({ ...roundabout, elevation: height });
      for (const [index, approach] of approaches.entries()) {
        const directions = tool === 'elevate' ? ['south', 'west', 'north', 'east'] : ['north', 'east', 'south', 'west'];
        if (exits === 3 && index === 1) {
          expect(plan.blocks[index + 1]?.slope).toBeUndefined();
          continue;
        }
        expect(plan.blocks[index + 1]).toEqual({
          ...approach,
          elevation: Math.min(1, height),
          slope: { highElevation: Math.max(1, height), uphill: directions[index], automaticBaseElevation: 1 },
        });
        expect(plan.terrain).toContainEqual(tile(approach.x, 1, approach.z));
      }
      expect(plan.terrain).toContainEqual(tile(1, height, 1));
      expect(plan.terrain).toContainEqual(tile(1, 1, 2));
    },
  );

  it('rejects out-of-range decks and terrain atomically', () => {
    const tall: CityDefinition = {
      ...crossing,
      blocks: [{ ...at(0), pieceId: 'pavement-road', rotation: 0, elevation: 18, slope: { uphill: 'north', highElevation: 20 } }],
    };
    const plan = planSculpt(tall, { tool: 'elevate', cells: [at(0)], height: 0 });
    expect(plan.reason).toMatch(/between steps 0 and 20/);
    expect(plan.blocks).toBe(tall.blocks);
    expect(plan.terrain).toBe(tall.terrain);
    expect(plan.markers).toBe(tall.markers);
    expect(planSculpt(crossing, { tool: 'de-elevate', cells: [at(0)], height: 0 }).reason).toMatch(/Terrain/);
    expect(planSculpt(crossing, { tool: 'elevate', cells: [at(0), at(1)], height: 0 }).reason).toMatch(/one tile/);
  });
});
