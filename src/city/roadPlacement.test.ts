import { describe, expect, it } from 'vitest';
import { GRID_CELL_SIZE } from './catalog.js';
import {
  applyBlockPlacementPlan, getPlacedBlockConnections, validateRoadNetworkConnectivity,
  type PlacedRoadBlock,
} from './grid.js';
import { CITY_LIBRARY_FORMAT_VERSION, openCityLibrary } from './library.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile } from './profile.js';
import { applyCityBlockPlacementPlan, planCityBlockPlacement } from './roadPlacement.js';
import { createStarterCity } from './starterCity.js';

const straight = (x: number, z: number, rotation: PlacedRoadBlock['rotation'] = 0): PlacedRoadBlock =>
  ({ x, z, rotation, pieceId: 'empty-road' });
const roadEnd = (x: number, z: number, rotation: PlacedRoadBlock['rotation']): PlacedRoadBlock =>
  ({ x, z, rotation, pieceId: 'empty-road-end' });

function cityWith(...blocks: PlacedRoadBlock[]): CityDefinition {
  return {
    blocks, id: 'roads', name: 'Roads', cellSize: GRID_CELL_SIZE,
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
}

function place(city: CityDefinition, road: PlacedRoadBlock, target: PlacedRoadBlock | null = null) {
  return planCityBlockPlacement(city, road, {
    replace: target, height: road.elevation === undefined ? undefined : road, connectRoads: true,
  });
}

describe('Roads tool placement plans', () => {
  it('starts a street, caps its second tile, and reopens the existing end on extension', () => {
    expect(place(cityWith(), straight(0, 0))).toEqual({ plan: { candidate: straight(0, 0) } });
    const city = cityWith(straight(0, 0));
    const { plan } = place(city, straight(1, 0));
    expect(plan).toEqual({ candidate: roadEnd(1, 0, 0),
      neighbours: [{ target: straight(0, 0), candidate: roadEnd(0, 0, 180) }] });
    expect(city.blocks).toEqual([straight(0, 0)]);
    const twoTiles = cityWith(...applyBlockPlacementPlan(city.blocks, plan!)!);
    const extended = place(twoTiles, straight(2, 0)).plan!;
    expect(extended).toEqual({ candidate: roadEnd(2, 0, 0),
      neighbours: [{ target: roadEnd(1, 0, 0), candidate: straight(1, 0) }] });
  });

  it('reopens both facing tips to fill the gap between streets', () => {
    const city = cityWith(straight(-2, 0), roadEnd(-1, 0, 0), roadEnd(1, 0, 180), straight(2, 0));
    const { plan } = place(city, straight(0, 0));
    const roads = applyBlockPlacementPlan(city.blocks, plan!)!;
    expect(roads).toEqual([straight(-2, 0), straight(-1, 0), straight(1, 0, 180), straight(2, 0), straight(0, 0)]);
    expect(validateRoadNetworkConnectivity(roads).componentCount).toBe(1);
  });

  it('adds a T-junction and a crossing beside a street, and replaces the street when targeted', () => {
    const middle = straight(0, 0);
    const city = cityWith(middle, roadEnd(-1, 0, 180), roadEnd(1, 0, 0));
    const replaced = place(city, straight(0, 0, 90), middle).plan!;
    expect(replaced).toEqual({ candidate: straight(0, 0, 90), target: middle });

    const branch = place(city, straight(0, 1, 90)).plan!;
    expect(branch.candidate).toEqual(roadEnd(0, 1, 90));
    const junction = branch.neighbours?.[0]?.candidate;
    expect(junction?.pieceId).toBe('empty-road-junction');
    expect(getPlacedBlockConnections(junction!)).toEqual(expect.arrayContaining(['east', 'west', 'south']));

    const branchedCity = cityWith(...applyBlockPlacementPlan(city.blocks, branch)!);
    const cross = place(branchedCity, straight(0, -1, 90)).plan!;
    expect(cross.candidate).toEqual(roadEnd(0, -1, 270));
    expect(cross.neighbours).toEqual([{ target: junction, candidate: { ...junction, pieceId: 'empty-road-crossing' } }]);
  });

  it('branches off a starter avenue, extends the capped branch, and turns into a corner', () => {
    const city = createStarterCity();
    const avenue = { x: 3, z: -1, pieceId: 'road-straight', rotation: 90 } as const;
    const branch = { x: 4, z: -1, pieceId: 'road-straight', rotation: 0 } as const;
    const branchEnd = { ...branch, pieceId: 'road-end' } as const;
    const first = place(city, branch);
    expect(first.plan).toEqual({
      candidate: branchEnd,
      neighbours: [{ target: avenue, candidate: { ...avenue, pieceId: 'road-intersection', rotation: 270 } }],
    });
    const branched = { ...city, blocks: applyBlockPlacementPlan(city.blocks, first.plan!)! };

    const extension = { ...branch, x: 5 };
    const extensionEnd = { ...branchEnd, x: 5 };
    const second = place(branched, extension);
    expect(second.plan).toEqual({
      candidate: extensionEnd,
      neighbours: [{ target: branchEnd, candidate: branch }],
    });
    const extended = { ...city, blocks: applyBlockPlacementPlan(branched.blocks, second.plan!)! };
    expect(validateRoadNetworkConnectivity(extended.blocks)).toMatchObject({ valid: true });

    const corner = { ...branch, x: 6, pieceId: 'road-bend' } as const;
    const turn = place(extended, corner);
    expect(turn.plan).toEqual({ candidate: corner, neighbours: [{ target: extensionEnd, candidate: extension }] });
    const turned = applyBlockPlacementPlan(extended.blocks, turn.plan!)!;
    expect(validateRoadNetworkConnectivity(turned)).toMatchObject({
      componentCount: 1,
      disconnectedOpenings: [{ coord: { x: 6, z: -1 }, direction: 'south' }],
    });
  });

  it('fills the missing arm of a starter junction at its deck height', () => {
    const city = createStarterCity();
    const junction = { x: -9, z: 5, pieceId: 'road-intersection', rotation: 180, elevation: 3 } as const;
    const arm = { x: -9, z: 6, pieceId: 'road-straight', rotation: 90, elevation: 3 } as const;
    const result = place(city, arm);
    expect(result.plan).toEqual({
      candidate: { ...arm, pieceId: 'road-end' },
      neighbours: [{ target: junction, candidate: { ...junction, pieceId: 'road-crossroad' } }],
    });
    const blocks = applyBlockPlacementPlan(city.blocks, result.plan!)!;
    expect(validateRoadNetworkConnectivity(blocks).valid).toBe(true);
  });

  it('joins both mouths of a rotated sweeping bend and preserves the existing curve', () => {
    const bend = { ...straight(0, 0, 90), pieceId: 'empty-road-corner-large' } as const;
    const passingRoad = straight(0, -1);
    const curve = { ...straight(-2, 1, 180), pieceId: 'empty-road-corner' } as const;
    const city = cityWith(passingRoad, curve);
    const { plan } = place(city, bend);
    expect(plan?.candidate).toEqual(bend);
    expect(plan?.neighbours).toHaveLength(1);
    expect(plan?.neighbours?.[0]).toMatchObject({ target: passingRoad, candidate: { pieceId: 'empty-road-junction' } });
    expect(validateRoadNetworkConnectivity(applyBlockPlacementPlan(city.blocks, plan!)!).componentCount).toBe(1);
  });

  it('caps a straight beside the closed side of a curve without changing the curve', () => {
    const curve = { ...straight(2, 0, 180), pieceId: 'empty-road-corner' } as const;
    const city = cityWith(straight(0, 0), curve);
    const { plan } = place(city, straight(1, 0));
    expect(plan?.candidate).toEqual(roadEnd(1, 0, 0));
    expect(plan?.neighbours).toEqual([{ target: straight(0, 0), candidate: roadEnd(0, 0, 180) }]);
  });

  it('can place a hillside bend without changing the chosen shape or the ground paint', () => {
    const bend = { ...straight(0, 0), pieceId: 'empty-road-corner-large' } as const;
    const city = { ...cityWith(), terrain: [{ x: 1, z: 0, paint: 'rock' as const,
      corners: { northwest: 4, northeast: 4, southwest: 4, southeast: 4 } }] };
    const { plan } = place(city, bend);
    expect(plan).toEqual({ candidate: bend });
    const blocks = applyBlockPlacementPlan(city.blocks, plan!)!;
    const profile = createHeightProfile({ ...city, blocks });
    expect(profile.cutRoads.has(blocks[0]!)).toBe(true);
    expect(profile.sampleGround(GRID_CELL_SIZE, 0).surface).toBe('rock');
  });

  it('keeps an uphill deck graded, ignores the separate crossing, and grades a workable approach', () => {
    const lower = straight(0, 0);
    const unrelated = { ...lower, elevation: 4 };
    const ramp = { ...straight(1, 0), elevation: 0, slope: { uphill: 'east', highElevation: 1 } } as const;
    const { plan } = place(cityWith(lower, unrelated), ramp);
    expect(plan).toEqual({ candidate: ramp, neighbours: [{ target: lower, candidate: roadEnd(0, 0, 180) }] });
    const raised = { ...lower, elevation: 3 };
    const farther = { ...raised, x: -1 };
    const graded = place(cityWith(farther, raised), ramp).plan!;
    expect(graded.neighbours).toEqual([{ target: raised, candidate: {
      ...raised, elevation: 0, slope: { uphill: 'west', highElevation: 3, automaticBaseElevation: 3 },
    } }]);
    expect(graded.candidate).toEqual(ramp);
    expect(validateRoadNetworkConnectivity(applyBlockPlacementPlan([farther, raised], graded)!).componentCount).toBe(1);
  });

  it('displaces scenery throughout the rotated footprint and restores it with one undo', () => {
    let save: string | null = null;
    const storage = { getItem: () => save, setItem: (_: string, value: string) => { save = value; } };
    const library = openCityLibrary(storage);
    const { id } = library.create('roads', 'Roads');
    library.placeBlock(id, 'building-cottage', { x: 0, z: 0 });
    library.placeBlock(id, 'tree-oak-fall', { x: -1, z: 1 });
    library.placeBlock(id, 'building-shopfront', { x: 2, z: 0 });
    const city = library.get(id)!;
    const bend = { ...straight(0, 0, 90), pieceId: 'pavement-road-corner-large' } as const;
    const plan = place(city, bend).plan!;
    expect(plan.removed).toEqual(city.blocks.slice(0, 2));
    const preview = applyCityBlockPlacementPlan(city, plan);
    const edit = library.applyEdit(id, { kind: 'place-plan', plan, expected: city })!;
    expect(edit.after).toEqual(preview);
    expect(edit.after.blocks).toEqual([city.blocks[2], bend]);
    expect(library.restoreLayout(edit.after, edit.before)).toEqual(city);
  });

  it('locally grades an underpass and retains the upper route, markers and ground paint', () => {
    const upper = { ...straight(0, 0), elevation: 4 };
    const lower = { ...straight(0, 0, 90), elevation: 0 };
    const corners = (step: number) => ({ northwest: step, northeast: step, southwest: step, southeast: step });
    const streetTile = { x: 0, z: 0, corners: corners(4), paint: 'rock' as const };
    const remoteHill = { x: 4, z: 4, corners: corners(6) };
    const city = {
      ...cityWith(upper), terrain: [streetTile, remoteHill],
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [{ x: 0, z: 0, elevation: 4 }] },
    };
    const { plan } = place(city, lower);
    expect(plan?.terrain).toEqual([{ ...streetTile, corners: corners(0) }, remoteHill]);
    const crossed = applyCityBlockPlacementPlan(city, plan!)!;
    expect(crossed.blocks).toEqual([upper, lower]);
    expect(crossed.markers).toEqual(city.markers);
    expect(city.terrain[0]).toEqual(streetTile);
    expect(place(city, { ...lower, elevation: 1 }).reason).toMatch(/clearance/);
  });

  it('displaces a foundation just outside a road opening when it needs grading', () => {
    const road = { ...straight(0, 0), elevation: 0 };
    const shop = { x: 1, z: 0, pieceId: 'building-shopfront', rotation: 0, elevation: 4 } as const;
    const tree = { x: 1, z: 1, pieceId: 'tree-oak-fall', rotation: 0 } as const;
    const corners = { northwest: 4, northeast: 4, southwest: 4, southeast: 4 };
    const approach = { x: 1, z: 0, corners, paint: 'rock' as const };
    const verge = { x: 1, z: 1, corners };
    const city = { ...cityWith(shop, tree), terrain: [approach, verge] };
    const plan = place(city, road).plan!;
    expect(plan.removed).toEqual([shop]);
    expect(plan.terrain).toEqual([{ ...approach, corners: { ...corners, northwest: 0, southwest: 0 } }, verge]);
    expect(planCityBlockPlacement(city, road, { height: road, replace: null }).plan).toEqual(plan);
    const preview = applyCityBlockPlacementPlan(city, plan);
    expect(preview).toEqual({ ...city, blocks: [tree, road], terrain: plan.terrain });

    let save = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [city] });
    const library = openCityLibrary({ getItem: () => save, setItem: (_, value) => { save = value; } });
    const edit = library.applyEdit(city.id, { kind: 'place-plan', plan, expected: city })!;
    expect(edit.after).toEqual(preview);
    expect(library.restoreLayout(edit.after, edit.before)).toEqual(city);

    const existing = { ...straight(1, 0), elevation: 4 };
    expect(place({ ...city, blocks: [existing, tree] }, road).plan).toBeUndefined();
  });

  it('commits and restores the whole plan with one save, preserving paint and rejecting stale edits', () => {
    let save: string | null = null;
    let writes = 0;
    const storage = { getItem: () => save, setItem: (_: string, value: string) => { save = value; writes += 1; } };
    const library = openCityLibrary(storage);
    const { id } = library.create('roads', 'Roads');
    library.applyEdit(id, { kind: 'paint', coord: { x: 0, z: 0 }, paint: 'sand' });
    library.placeBlock(id, 'empty-road', { x: 0, z: 0 });
    library.placeMarker(id, 'repair-slot', { x: 0, z: 0 });
    const city = library.get(id)!;
    const { plan } = place(city, straight(1, 0));
    const beforeWrites = writes;
    const edit = library.applyEdit(id, { kind: 'place-plan', plan: plan!, expected: city })!;
    expect(writes).toBe(beforeWrites + 1);
    expect(edit.after.blocks).toEqual([roadEnd(0, 0, 180), roadEnd(1, 0, 0)]);
    expect(edit.after.terrain).toEqual(city.terrain);
    expect(edit.after.markers.repairSlots).toEqual([{ x: 0, z: 0 }]);
    expect(openCityLibrary(storage).get(id)).toEqual(edit.after);
    expect(library.applyEdit(id, { kind: 'place-plan', plan: plan!, expected: city })).toBeUndefined();
    expect(writes).toBe(beforeWrites + 1);
    expect(library.restoreLayout(edit.after, edit.before)).toEqual(city);
  });
});
