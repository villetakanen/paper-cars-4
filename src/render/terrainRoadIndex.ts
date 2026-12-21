import type { GroundPolygon } from '../city/catalog.js';
import { getPlacedRoadSurface } from '../city/footprints.js';
import { gridCoordKey, type GridCoord, type PlacedRoadBlock } from '../city/grid.js';

export interface IndexedRoadPolygon {
  readonly block: PlacedRoadBlock;
  readonly polygon: GroundPolygon;
  readonly polygons: readonly GroundPolygon[];
}

export function indexRoads(blocks: readonly PlacedRoadBlock[]) {
  const index = new Map<string, { coord: GridCoord; clips: IndexedRoadPolygon[] }>();
  for (const block of blocks) {
    const polygons = getPlacedRoadSurface(block)?.polygons ?? [];
    for (const polygon of polygons) {
      const xs = polygon.map(([x]) => x + 0.5);
      const zs = polygon.map(([, z]) => z + 0.5);
      const entry = { block, polygon, polygons };
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
          const key = gridCoordKey({ x, z });
          const bucket = index.get(key);
          if (bucket) bucket.clips.push(entry);
          else index.set(key, { coord: { x, z }, clips: [entry] });
        }
      }
    }
  }
  return index;
}
