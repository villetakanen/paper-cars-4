import { GRID_CELL_SIZE } from '../catalog.js';
import type { GridCoord, PlacedRoadBlock } from '../grid.js';
import { CITY_LIBRARY_FORMAT_VERSION, openCityLibrary } from '../library.js';
import { placeCityBlock, type CityDefinition } from '../markers.js';
import { paintScenery } from '../scenery.js';

export type FixtureId = 'bare' | 'bridge' | 'street' | 'corner' | 'road-first' | 'paint-first' | 'raised' | 'flat' | 'wide';

export const warehouseSculptCell: GridCoord = { x: 0, z: -2 };

function street(length: number): PlacedRoadBlock[] {
  return Array.from({ length }, (_, x) => ({ x, z: 1, pieceId: 'road-straight', rotation: 0 }));
}

function placeStreet(city: CityDefinition, blocks: readonly PlacedRoadBlock[]): CityDefinition {
  return blocks.reduce((layout, block) => {
    const next = placeCityBlock(layout, block.pieceId, block, block.rotation, null, block);
    if (!next) throw new Error(`Cannot place the district street at (${block.x}, ${block.z}).`);
    return next;
  }, city);
}

function paintDistrict(city: CityDefinition, length: number): CityDefinition {
  const lots = [-3, -2, -1, 0].flatMap(z => Array.from({ length }, (_, x) => ({ x, z })));
  return lots.reduce((layout, coord) => paintScenery(layout, coord, 'industrial'), city);
}

function warehouseAfterSculpt(city: CityDefinition, undo: boolean): CityDefinition {
  let data = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [city] });
  const library = openCityLibrary({
    getItem: () => data,
    setItem: (_key, value) => { data = value; },
  });
  const edit = library.applyEdit(city.id, {
    kind: 'sculpt', stroke: { tool: 'raise', cells: [warehouseSculptCell], height: 0 },
  });
  if (!edit) throw new Error('Cannot sculpt the district warehouse lot.');
  if (!undo) return edit.after;
  const restored = library.restoreLayout(edit.after, edit.before);
  if (!restored) throw new Error('Cannot restore the district warehouse lot.');
  return restored;
}

export function makeDistrict(id: FixtureId, seed: number): CityDefinition {
  const base: CityDefinition = {
    id: 'industrial-district',
    name: 'Industrial district',
    cellSize: GRID_CELL_SIZE,
    blocks: [],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    scenerySeed: seed,
  };

  switch (id) {
    case 'bare':
      return paintDistrict(base, 4);
    case 'bridge':
      return placeStreet(paintDistrict(base, 4), street(4).map(block => ({ ...block, elevation: 4 })));
    case 'street':
      return placeStreet(paintDistrict(base, 4), street(4));
    case 'corner': {
      const crossStreet: PlacedRoadBlock[] = [-1, -2, -3].map(z => ({
        x: -1, z, pieceId: 'road-straight', rotation: 90,
      }));
      return placeStreet(paintDistrict(base, 4), [...street(4), ...crossStreet]);
    }
    case 'road-first':
      return paintDistrict(placeStreet(base, street(2)), 2);
    case 'paint-first':
      return placeStreet(paintDistrict(base, 2), street(2));
    case 'raised':
    case 'flat':
      return warehouseAfterSculpt(paintDistrict(placeStreet(base, street(2)), 2), id === 'flat');
    case 'wide':
      return paintDistrict(placeStreet(base, street(16)), 16);
  }
}
