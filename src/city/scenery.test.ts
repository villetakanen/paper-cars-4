import { describe, expect, it } from 'vitest';
import {
  areCityLayoutsEqual, CITY_LIBRARY_STORAGE_KEY, openCityLibrary, placeCityBlock,
  type CityDefinition, type GridCoord, type PlacedRoadBlock,
} from './index.js';
import { createHeightProfile } from './profile.js';
import { generateScenery, paintScenery, sceneryBlocked, type SceneryTool } from './scenery.js';

const a = { x: 0, z: 0 };
const city: CityDefinition = {
  id: 'scenery-test', name: 'Scenery test', cellSize: 1, blocks: [],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};
const street: PlacedRoadBlock[] = [0, 1, 2, 3].map(x => ({
  x, z: 1, pieceId: 'road-straight', rotation: 0,
}));
const blockOfLots = [0, -1, -2, -3].flatMap(z => [0, 1, 2, 3].map(x => ({ x, z })));

function paint(base: CityDefinition, cells: readonly GridCoord[], tool: SceneryTool): CityDefinition {
  return cells.reduce((layout, cell) => paintScenery(layout, cell, tool), base);
}

function saved(layout: CityDefinition) {
  let data = JSON.stringify({ version: 2, cities: [layout] });
  let writes = 0;
  const storage = {
    getItem: (key: string) => key === CITY_LIBRARY_STORAGE_KEY ? data : null,
    setItem: (key: string, value: string) => {
      expect(key).toBe(CITY_LIBRARY_STORAGE_KEY);
      data = value;
      writes += 1;
    },
  };
  return { storage, library: openCityLibrary(storage), get writes() { return writes; } };
}

describe('Scenery paint', () => {
  it.each(['woodland', 'industrial'] as const)('generates the same %s regardless of paint order', tool => {
    const base = { ...city, blocks: street, scenerySeed: 172 };
    const forward = paint(base, blockOfLots, tool);
    const reverse = paint(base, blockOfLots.toReversed(), tool);
    const objects = generateScenery(forward);
    expect(objects.length).toBeGreaterThan(0);
    expect(generateScenery(reverse)).toEqual(objects);
    expect(areCityLayoutsEqual(forward, { ...reverse, scenery: reverse.scenery?.toReversed() })).toBe(true);
    expect(generateScenery({ ...forward, scenerySeed: 173 })).not.toEqual(objects);
  });

  it('develops the same industrial area whether the ground road or paint comes first', () => {
    const lots = blockOfLots.filter(cell => cell.x < 2);
    const addStreet = (layout: CityDefinition) => street.slice(0, 2).reduce((current, block) =>
      placeCityBlock(current, block.pieceId, block, block.rotation)!, layout);
    const roadFirst = paint(addStreet(city), lots, 'industrial');
    const paintFirst = addStreet(paint(city, lots, 'industrial'));
    expect(areCityLayoutsEqual(roadFirst, paintFirst)).toBe(true);
    expect(generateScenery(paintFirst)).toEqual(generateScenery(roadFirst));
    expect(generateScenery(paintFirst).some(obj => obj.kind === 'warehouse')).toBe(true);
  });

  it('lets a road cover painted woodland and restores the trees after erasing it', () => {
    const lots = [{ x: 0, z: -1 }, a, { x: 0, z: 1 }, { x: 10, z: 10 }];
    const original = paint(city, lots, 'woodland');
    const save = saved(original);
    const { library } = save;
    const road = library.applyEdit(city.id, {
      kind: 'place', pieceId: 'road-straight', coord: a, rotation: 0,
    })!;
    expect(save.writes).toBe(1);
    expect(road.after.scenery).toEqual(original.scenery);
    expect(sceneryBlocked(road.after, a)).toBe(true);
    for (const tool of ['woodland', 'industrial', 'clear-scenery'] as const) {
      expect(paintScenery(road.after, a, tool)).toBe(road.after);
      expect(library.applyEdit(city.id, { kind: 'paint-scenery', coord: a, tool })).toBeUndefined();
    }
    const before = generateScenery(original);
    expect(before.some(obj => obj.kind === 'tree' && Math.round(obj.x) === 0 && Math.round(obj.z) === 0)).toBe(true);
    const aroundRoad = generateScenery(road.after);
    expect(aroundRoad.every(obj => Math.round(obj.x) !== 0 || Math.round(obj.z) !== 0)).toBe(true);
    expect(aroundRoad.filter(obj => obj.x > 5)).toEqual(before.filter(obj => obj.x > 5));
    const erased = library.applyEdit(city.id, { kind: 'erase', target: a })!;
    expect(generateScenery(erased.after)).toEqual(before);
    expect(save.writes).toBe(2);
  });

  it('keeps individual placements and reacts to a change in exposed terrain materials', () => {
    const props = [{ ...a, pieceId: 'building-cottage', rotation: 90 }] as const;
    const planted = paint({ ...city, blocks: props }, [a, { x: 1, z: 0 }], 'woodland');
    expect(generateScenery(planted).every(obj => obj.x - obj.width / 2 >= 0.5)).toBe(true);
    expect(paintScenery(planted, a, 'clear-scenery').blocks).toBe(props);
    const corners = { northwest: 0, northeast: 0, southwest: 0, southeast: 0 };
    const changed = { ...planted, terrain: [{ x: 2, z: 0, paint: 'rock', corners }] } as const;
    const original = generateScenery(planted);
    const next = generateScenery(changed);
    expect(next.filter(obj => obj.kind === 'tree')).toEqual(original.filter(obj => obj.kind === 'tree'));
    expect(next.filter(obj => obj.kind === 'rock' || obj.kind === 'shrub')).not.toEqual(
      original.filter(obj => obj.kind === 'rock' || obj.kind === 'shrub'),
    );
  });

  it('faces workshops towards ground-level streets and keeps warehouses behind the frontage', () => {
    const industrial = paint(city, blockOfLots, 'industrial');
    const sparse = generateScenery(industrial);
    expect(sparse.some(obj => obj.kind === 'gravel')).toBe(true);
    expect(sparse.every(obj => obj.kind !== 'workshop' && obj.kind !== 'warehouse')).toBe(true);
    const underBridge = generateScenery({
      ...industrial, blocks: street.map(block => ({ ...block, elevation: 4 })),
    });
    expect(underBridge.some(obj => obj.kind === 'gravel')).toBe(true);
    expect(underBridge.every(obj => obj.kind !== 'workshop' && obj.kind !== 'warehouse')).toBe(true);
    const served = generateScenery({ ...industrial, blocks: street });
    const workshops = served.filter(obj => obj.kind === 'workshop');
    for (const { x } of street) {
      expect(workshops.filter(obj => Math.abs(obj.x - x) < obj.width / 2)).toHaveLength(1);
    }
    expect(workshops.every(obj => obj.yaw === 0 && Math.round(obj.z) === 0 && obj.solid)).toBe(true);
    expect(served.some(obj => obj.kind === 'warehouse' && obj.width > 1 && obj.depth > 1 && obj.z < -1)).toBe(true);
    const crossStreet: PlacedRoadBlock[] = [-1, -2, -3].map(z => ({
      x: -1, z, pieceId: 'road-straight', rotation: 90,
    }));
    const extended = generateScenery({ ...industrial, blocks: [...street, ...crossStreet] });
    for (const { z } of crossStreet) {
      expect(extended.filter(obj => obj.kind === 'workshop' && obj.yaw === -Math.PI / 2
        && Math.abs(obj.z - z) < obj.depth / 2)).toHaveLength(1);
    }
  });

  it('uses distinct catalog buildings on compact, wide and deep parcels without overlaps', () => {
    const blocks = Array.from({ length: 16 }, (_, x) => ({ ...street[0]!, x }));
    const lots = [0, -1, -2, -3].flatMap(z => blocks.map(({ x }) => ({ x, z })));
    const buildings = generateScenery(paint({ ...city, blocks, scenerySeed: 11 }, lots, 'industrial'))
      .filter(({ kind }) => kind === 'workshop' || kind === 'warehouse');
    const fronts = buildings.filter(({ kind }) => kind === 'workshop');
    expect(new Set(fronts.map(({ buildingStyle }) => buildingStyle)).size).toBeGreaterThanOrEqual(4);
    expect(fronts.some(({ width, depth }) => width > 1 && depth < 1)).toBe(true);
    expect(fronts.some(({ width, depth }) => width < 1 && depth < 1)).toBe(true);
    expect(buildings.some(({ width, depth }) => width > 1 && depth > 1)).toBe(true);
    expect(buildings.some(({ buildingStyle }) => buildingStyle === 'building-signal' || buildingStyle === 'building-water')).toBe(true);
    for (const [i, a] of buildings.entries()) {
      expect(buildings.slice(i + 1).some(b =>
        Math.abs(a.x - b.x) < (a.width + b.width) / 2 &&
        Math.abs(a.z - b.z) < (a.depth + b.depth) / 2)).toBe(false);
    }
  });

  it('builds across an eligible frontage pair when the competing pair is occupied', () => {
    const lots = blockOfLots.filter(({ x, z }) => x < 3 && z === 0);
    const industrial = paint({ ...city, blocks: street.slice(0, 3) }, lots, 'industrial');
    const wideWorkshops = (layout: CityDefinition) => generateScenery(layout)
      .filter(obj => obj.kind === 'workshop' && obj.width > 1);
    expect(wideWorkshops(industrial)).toEqual([expect.objectContaining({ x: 1.5 })]);

    const occupied = placeCityBlock(industrial, 'building-cottage', { x: 2, z: 0 }, 0)!;
    expect(wideWorkshops(occupied)).toEqual([expect.objectContaining({ x: 0.5 })]);
  });

  it('recomputes warehouse footprints when a sculpted cell rises and restores them on undo', () => {
    const initial = paint({ ...city, blocks: street.slice(0, 2) }, blockOfLots.filter(cell => cell.x < 2), 'industrial');
    const { library } = saved(initial);
    const before = generateScenery(initial);
    expect(before.find(obj => obj.kind === 'warehouse')?.depth).toBeGreaterThan(1);
    const edit = library.applyEdit(city.id, {
      kind: 'sculpt', stroke: { tool: 'raise', cells: [{ x: 0, z: -2 }], height: 0 },
    })!;
    expect(edit.after.scenery).toEqual(initial.scenery);
    const after = generateScenery(edit.after);
    expect(after.every(obj => obj.kind !== 'warehouse' || obj.depth < 1)).toBe(true);
    const profile = createHeightProfile(edit.after);
    expect(after.every(obj => obj.y === profile.terrainOffset(obj.x, obj.z))).toBe(true);
    expect(generateScenery(library.restoreLayout(edit.after, edit.before)!)).toEqual(before);
  });

  it('saves and restores changed land use with its seed and surrounding layout', () => {
    const { library, storage } = saved({ ...city, scenerySeed: -141 });
    const neighbor = { x: 1, z: 0 };
    library.applyEdit(city.id, { kind: 'paint', coord: a, paint: 'dirt' });
    library.applyEdit(city.id, { kind: 'paint-scenery', coord: a, tool: 'woodland' });
    library.applyEdit(city.id, { kind: 'paint-scenery', coord: neighbor, tool: 'woodland' });
    const preview = paintScenery(library.get(city.id)!, a, 'industrial');
    const edit = library.applyEdit(city.id, { kind: 'paint-scenery', coord: a, tool: 'industrial' })!;
    expect(edit.after).toEqual(preview);
    expect(edit.after.scenery).toEqual([{ ...a, use: 'industrial' }, { ...neighbor, use: 'woodland' }]);
    expect(edit.after.scenerySeed).toBe(-141);
    expect(edit.after.terrain).toEqual(edit.before.terrain);
    expect(edit.after.markers).toEqual(edit.before.markers);
    expect(library.restoreLayout(edit.after, edit.before)).toEqual(edit.before);
    expect(library.restoreLayout(edit.before, edit.after)).toEqual(edit.after);
    const reloaded = openCityLibrary(storage).get(city.id)!;
    expect(reloaded).toEqual(edit.after);
    expect(generateScenery(reloaded)).toEqual(generateScenery(preview));
  });
});
