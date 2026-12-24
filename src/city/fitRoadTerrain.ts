import type { CardinalDirection } from './catalog.js';
import { HEIGHT_STEP, ROAD_CLEARANCE_STEPS, roadHeightOffset } from './elevation.js';
import { cellOverlaps, getPlacedGroundPolygons, getPlacedRoadOpenings, includeGroundFootprints } from './footprints.js';
import { getGridBounds, gridCoordKey, isDrivableBlock, oppositeCardinalDirection, type GridCoord, type PlacedRoadBlock } from './grid.js';
import type { CityDefinition } from './markers.js';
import { copyTerrainTile, type TerrainCorners, type TerrainTile } from './terrain.js';

const CORNERS = {
  northwest: [-0.5, -0.5], northeast: [0.5, -0.5], southeast: [0.5, 0.5], southwest: [-0.5, 0.5],
} as const;
const EDGES: Record<CardinalDirection, readonly (keyof TerrainCorners)[]> = {
  north: ['northwest', 'northeast'], east: ['northeast', 'southeast'],
  south: ['southwest', 'southeast'], west: ['northwest', 'southwest'],
};
const CORNER_NAMES = Object.keys(CORNERS) as (keyof TerrainCorners)[];

/** Lower authored ground under the road and, when needed, just beyond its openings. */
export function fitRoadTerrain(
  city: CityDefinition, road: PlacedRoadBlock, retained: readonly PlacedRoadBlock[], trimMouths: boolean,
): readonly TerrainTile[] | undefined {
  const bounds = includeGroundFootprints(getGridBounds([road]), [road])!;
  const footprint = getPlacedGroundPolygons(road);
  const high = road.slope?.highElevation ?? road.elevation ?? 0;
  const occupied = retained.filter(isDrivableBlock).map(block => ({
    polygons: getPlacedGroundPolygons(block),
    upperDeck: (block.elevation ?? 0) - high >= ROAD_CLEARANCE_STEPS,
  }));
  const original = city.terrain ?? [];
  if (!original.length) return undefined;
  const tiles = new Map(original.map(tile => [gridCoordKey(tile), tile]));
  let changed = false;

  function trim(cell: GridCoord, corners: readonly (keyof TerrainCorners)[], belowDeck = false): void {
    // A clear upper deck can span the new cut. Other roads keep their ground.
    if (occupied.some(({ polygons, upperDeck }) => !(belowDeck && upperDeck) && cellOverlaps(polygons, cell))) return;
    const key = gridCoordKey(cell);
    const tile = tiles.get(key);
    if (!tile) return;
    const before = tile.corners;
    const after = { ...before };
    for (const corner of corners) {
      const [dx, dz] = CORNERS[corner];
      const height = roadHeightOffset(road, 1, cell.x + dx, cell.z + dz) / HEIGHT_STEP;
      after[corner] = Math.min(before[corner], Math.floor(height + 1e-8));
    }
    if (corners.every(corner => after[corner] === before[corner])) return;
    tiles.set(key, copyTerrainTile(cell, after, tile.paint));
    changed = true;
  }

  for (let dz = 0; dz < bounds.depth; dz += 1) {
    for (let dx = 0; dx < bounds.width; dx += 1) {
      const cell = { x: bounds.minX + dx, z: bounds.minZ + dz };
      if (cellOverlaps(footprint, cell)) trim(cell, CORNER_NAMES, true);
    }
  }
  if (trimMouths) {
    for (const { direction, from, to } of getPlacedRoadOpenings(road)) {
      const edge = oppositeCardinalDirection(direction);
      const alongX = direction === 'north' || direction === 'south';
      const axis = alongX ? 0 : 1;
      const side = from[1 - axis]! + (direction === 'east' || direction === 'south' ? 0.5 : -0.5);
      const min = Math.min(from[axis], to[axis]);
      const max = Math.max(from[axis], to[axis]);
      for (let along = Math.floor(min + 0.5 + 1e-8); along < Math.ceil(max + 0.5 - 1e-8); along += 1) {
        const cell = alongX ? { x: along, z: Math.round(side) } : { x: Math.round(side), z: along };
        trim(cell, EDGES[edge]);
      }
    }
  }
  return changed ? [...tiles.values()] : undefined;
}
