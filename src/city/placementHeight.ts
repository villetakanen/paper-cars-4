import type { CardinalDirection } from './catalog.js';
import { copyBlockHeight, isElevation, type BlockHeight } from './elevation.js';
import { getPlacedGroundPolygons, groundPolygonsOverlap, isSingleCellFootprint } from './footprints.js';
import {
  getPlacedBlockConnections, isDrivableBlock, oppositeCardinalDirection,
  type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile, HEIGHT_STEP, type HeightProfile } from './profile.js';
import { roadCutMouthHeight, roadCutPolygons, supportsRoadCut } from './roadCut.js';

type PlacementHeight = { height: BlockHeight; reason?: never } | { reason: string; height?: never };

/** Builder tools follow the ground. Explicit deck edits have their own stored profile. */
export function resolvePlacementHeight(
  city: CityDefinition, candidate: PlacedRoadBlock, cachedProfile?: HeightProfile,
): PlacementHeight {
  if (!city.terrain?.length) return { height: copyBlockHeight(candidate) };
  const profile = cachedProfile ?? createHeightProfile(city);
  if (supportsRoadCut(candidate)) {
    const height = roadCutMouthHeight(candidate, city.cellSize, profile.terrainTriangles);
    const step = Math.round((height ?? NaN) / HEIGHT_STEP);
    if (height === undefined || !isElevation(step) || Math.abs(height - step * HEIGHT_STEP) >= 1e-8) {
      return { reason: 'Both ends of this corner need level ground at the same height.' };
    }
    if (roadCutPolygons(candidate, city.cellSize, profile.terrainTriangles, height)) {
      return { height: step ? { elevation: step } : {} };
    }
  }
  const { x, z } = candidate;
  const { northwest: nw, northeast: ne, southwest: sw, southeast: se } = profile.terrainCorners(x, z);
  const low = Math.min(nw, ne, sw, se);
  const high = Math.max(nw, ne, sw, se);
  const elevation = Math.round(low / HEIGHT_STEP);
  const onStep = Math.abs(low - elevation * HEIGHT_STEP) < 1e-8;
  const triangles = profile.terrainTriangles(x, z);
  const flat = triangles.every(triangle => triangle.every(point => Math.abs(point.y - low) < 1e-8));
  const levelOnly = { reason: 'Choose level ground for this piece.' };
  if (!isSingleCellFootprint(candidate)) {
    for (const polygon of getPlacedGroundPolygons(candidate)) {
      const xs = polygon.map(([px]) => px + 0.5);
      const zs = polygon.map(([, pz]) => pz + 0.5);
      for (let cz = Math.floor(Math.min(...zs)); cz < Math.ceil(Math.max(...zs)); cz += 1) {
        for (let cx = Math.floor(Math.min(...xs)); cx < Math.ceil(Math.max(...xs)); cx += 1) {
          if (cx === x && cz === z) continue;
          for (const triangle of profile.terrainTriangles(cx, cz)) {
            if (triangle.every(point => Math.abs(point.y - low) < 1e-8)) continue;
            const facet = triangle.map(point => [point.x / city.cellSize, point.z / city.cellSize] as const);
            if (groundPolygonsOverlap([polygon], [facet])) return levelOnly;
          }
        }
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
      const dx = ne - nw;
      const dz = sw - nw;
      const liesOnGrade = triangles.every(triangle => triangle.every(point => {
        const u = point.x / city.cellSize - x + 0.5;
        const v = point.z / city.cellSize - z + 0.5;
        return Math.abs(point.y - (nw + dx * u + dz * v)) < 1e-8;
      }));
      if (!onStep || Math.abs(high - low - HEIGHT_STEP) > 1e-8 || !uphill
        || !isSingleCellFootprint(candidate) || !liesOnGrade) {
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
