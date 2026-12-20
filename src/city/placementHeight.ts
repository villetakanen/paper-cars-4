import type { CardinalDirection } from './catalog.js';
import { copyBlockHeight, type BlockHeight } from './elevation.js';
import { getPlacedGroundPolygons, isSingleCellFootprint } from './footprints.js';
import {
  getPlacedBlockConnections, isDrivableBlock, oppositeCardinalDirection,
  type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile, HEIGHT_STEP, type HeightProfile } from './profile.js';

type PlacementHeight = { height: BlockHeight; reason?: never } | { reason: string; height?: never };

/** Builder tools follow the ground. Explicit deck edits have their own stored profile. */
export function resolvePlacementHeight(
  city: CityDefinition, candidate: PlacedRoadBlock, cachedProfile?: HeightProfile,
): PlacementHeight {
  if (!city.terrain?.length) return { height: copyBlockHeight(candidate) };
  const profile = cachedProfile ?? createHeightProfile(city);
  const { x, z } = candidate;
  const { northwest: nw, northeast: ne, southwest: sw, southeast: se } = profile.terrainCorners(x, z);
  const low = Math.min(nw, ne, sw, se);
  const high = Math.max(nw, ne, sw, se);
  const elevation = Math.round(low / HEIGHT_STEP);
  const onStep = Math.abs(low - elevation * HEIGHT_STEP) < 1e-8;
  const flat = high - low < 1e-8;
  const levelOnly = { reason: 'Choose level ground for this piece.' };
  if (!isSingleCellFootprint(candidate)) {
    // Check overhangs inside their occupied tiles, not across a shared cliff edge.
    for (const polygon of getPlacedGroundPolygons(candidate)) {
      for (const [px, pz] of polygon) {
        const height = profile.terrainOffset((px + (x - px) * 1e-6) * city.cellSize,
          (pz + (z - pz) * 1e-6) * city.cellSize);
        if (Math.abs(height - low) > 1e-6) return levelOnly;
      }
    }
  }
  if (isDrivableBlock(candidate)) {
    const openings = getPlacedBlockConnections(candidate);
    for (const { cellX, cellZ, x1, x2 } of profile.cliffs) {
      // A wall may taper at its ends and have two segments on the same border.
      let direction: CardinalDirection;
      if (x1 === x2 && cellZ === z && (cellX === x || cellX + 1 === x)) {
        direction = cellX === x ? 'east' : 'west';
      } else if (x1 !== x2 && cellX === x && (cellZ === z || cellZ + 1 === z)) {
        direction = cellZ === z ? 'south' : 'north';
      } else continue;
      if (openings.includes(direction)) return { reason: 'Roads cannot join across a cliff.' };
    }
    if (!flat) {
      const uphill: CardinalDirection | undefined = nw === ne && sw === se ? (nw > sw ? 'north' : 'south')
        : nw === sw && ne === se ? (nw > ne ? 'west' : 'east') : undefined;
      if (!onStep || Math.abs(high - low - HEIGHT_STEP) > 1e-8 || !uphill || !isSingleCellFootprint(candidate)) {
        return { reason: 'Choose a level tile or a straight one-step slope.' };
      }
      if (openings.length !== 2 || !openings.includes(uphill) || !openings.includes(oppositeCardinalDirection(uphill))) {
        return { reason: 'Align a straight road with the slope.' };
      }
      return { height: { elevation, slope: { uphill, highElevation: elevation + 1 } } };
    }
  }
  if (!flat || !onStep) return levelOnly;
  return { height: elevation ? { elevation } : {} };
}
