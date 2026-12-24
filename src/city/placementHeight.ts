import { getRoadBlockPiece, type CardinalDirection, type GroundPolygon, type RoadOpening } from './catalog.js';
import {
  copyBlockHeight, isElevation, isValidBlockHeight, ROAD_CLEARANCE_STEPS, roadHeightOffset, type BlockHeight,
} from './elevation.js';
import {
  getPlacedGroundPolygons, getPlacedRoadOpenings, getPlacedRoadSurface, groundPolygonsOverlap,
  intersectGroundPolygons, intersectOpeningSegments, isSingleCellFootprint, sameOpeningSegment,
} from './footprints.js';
import {
  blockOverlapReason, findMatchingBlock, getGroundBlockAt, getPlacedBlockConnections, isDrivableBlock,
  oppositeCardinalDirection, sameGridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile, HEIGHT_STEP, type HeightProfile } from './profile.js';
import { roadCutFootprint, roadCutMouthRanges, roadCutMouthsMatch, supportsRoadCut } from './roadCut.js';

type PlacementHeight = { height: BlockHeight; reason?: never } | { reason: string; height?: never };
const EPSILON = 1e-8;

export function terrainAboveBlock(
  block: PlacedRoadBlock, polygons: readonly GroundPolygon[], cellSize: number, profile: HeightProfile,
): boolean {
  if (block.slope && supportsRoadCut(block)) {
    return roadCutFootprint(block, cellSize, profile.terrainTriangles)?.higher ?? false;
  }
  for (const polygon of polygons) {
    const xs = polygon.map(([x]) => x + 0.5);
    const zs = polygon.map(([, z]) => z + 0.5);
    for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        for (const triangle of profile.terrainTriangles(x, z)) {
          const facet = triangle.map(point => [point.x / cellSize, point.z / cellSize] as const);
          const overlap = intersectGroundPolygons(polygon, facet);
          const [a, b, c] = triangle;
          const determinant = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
          if (overlap.some(([px, pz]) => {
            const dx = px * cellSize - a.x;
            const dz = pz * cellSize - a.z;
            const u = (dx * (c.z - a.z) - dz * (c.x - a.x)) / determinant;
            const v = ((b.x - a.x) * dz - (b.z - a.z) * dx) / determinant;
            const terrain = a.y + u * (b.y - a.y) + v * (c.y - a.y);
            return terrain > roadHeightOffset(block, cellSize, px * cellSize, pz * cellSize) + EPSILON;
          })) return true;
        }
      }
    }
  }
  return false;
}

export function cliffBlocksOpening(
  road: PlacedRoadBlock, cellSize: number, cliffs: HeightProfile['cliffs'],
): boolean {
  const openings = getPlacedRoadOpenings(road);
  return cliffs.some(({ x1, z1, x2, z2, a1, a2, b1, b2 }) => {
    const alongZ = x1 === x2;
    const axis = alongZ ? 0 : 1;
    const face = alongZ ? x1 : z1;
    const start = alongZ ? z1 : x1;
    const end = alongZ ? z2 : x2;
    return openings.some(({ from, to }) => {
      if (Math.abs(from[axis]! * cellSize - face) > EPSILON
        || Math.abs(to[axis]! * cellSize - face) > EPSILON) return false;
      const low = Math.max(start, Math.min(from[1 - axis]!, to[1 - axis]!) * cellSize);
      const high = Math.min(end, Math.max(from[1 - axis]!, to[1 - axis]!) * cellSize);
      if (high - low <= EPSILON) return false;
      return [low, high].some(point => {
        const t = (point - start) / (end - start);
        const height = Math.max(a1 + (a2 - a1) * t, b1 + (b2 - b1) * t);
        return height > roadHeightOffset(road, cellSize, alongZ ? face : point, alongZ ? point : face) + EPSILON;
      });
    });
  });
}

function placementTarget(
  blocks: CityDefinition['blocks'], road: PlacedRoadBlock, replace?: PlacedRoadBlock | null,
): PlacedRoadBlock | undefined {
  if (replace) return findMatchingBlock(blocks, replace);
  if (replace !== undefined || !isSingleCellFootprint(road)) return undefined;
  const owner = getGroundBlockAt(blocks, road, road.elevation ?? 0);
  return owner && sameGridCoord(owner, road) && isSingleCellFootprint(owner) ? owner : undefined;
}

export function roadOpeningConflict(
  road: PlacedRoadBlock, blocks: CityDefinition['blocks'], target: PlacedRoadBlock | undefined,
  requireAlignedWidths: boolean, openings: readonly RoadOpening[] = getPlacedRoadOpenings(road),
): string | undefined {
  if (!openings.length) return undefined;
  const neighbors = blocks.flatMap(block => {
    if (block === target || (!requireAlignedWidths && !road.slope && !block.slope
      && (block.elevation ?? 0) === (road.elevation ?? 0))) return [];
    return getPlacedRoadOpenings(block).map(mouth => ({ block, mouth }));
  });
  const clearance = ROAD_CLEARANCE_STEPS * HEIGHT_STEP - EPSILON;
  const reason = 'Align the road openings and bring them to the same height.';
  for (const opening of openings) {
    const opposite = oppositeCardinalDirection(opening.direction);
    let levelNeighbor = false;
    let alignedNeighbor = false;
    for (const { block, mouth } of neighbors) {
      if (mouth.direction !== opposite) continue;
      const overlap = intersectOpeningSegments(opening, mouth);
      if (!overlap.length) continue;
      const gaps = overlap.map(([x, z]) => roadHeightOffset(block, 1, x, z) - roadHeightOffset(road, 1, x, z));
      if (gaps.every(gap => Math.abs(gap) < EPSILON)) {
        levelNeighbor = true;
        alignedNeighbor ||= sameOpeningSegment(opening, mouth);
      } else if (Math.min(...gaps) < clearance && Math.max(...gaps) > -clearance) {
        return reason;
      }
    }
    if (requireAlignedWidths && levelNeighbor && !alignedNeighbor) return reason;
  }
  return undefined;
}

export function roadTerrainConflict(
  road: PlacedRoadBlock, cellSize: number, profile: HeightProfile,
): string | undefined {
  const cut = supportsRoadCut(road) && roadCutMouthsMatch(road, cellSize, profile.terrainTriangles)
    && roadCutFootprint(road, cellSize, profile.terrainTriangles);
  if (cut && cut.higher && !cut.lower) return undefined;
  if (cliffBlocksOpening(road, cellSize, profile.cliffs)) {
    return 'Roads cannot join across a cliff that reaches their opening.';
  }
  if (terrainAboveBlock(road, getPlacedRoadSurface(road)?.polygons ?? [], cellSize, profile)) {
    return 'Terrain would bury the road at this height.';
  }
  return undefined;
}

export function roadHeightConflict(road: PlacedRoadBlock): string | undefined {
  const drivable = isDrivableBlock(road);
  if (!isValidBlockHeight(road, drivable)) return 'Choose road heights from step 0 through step 20.';
  if (!drivable) return 'Use automatic ground placement for this piece.';
  if (getRoadBlockPiece(road.pieceId)?.roadShape === 'jump' && (road.elevation ?? 0) !== 0) {
    return 'Place the launch ramp at ground step 0.';
  }
  if (road.slope) {
    const directions = getPlacedBlockConnections(road);
    const bend = supportsRoadCut(road);
    const straight = getRoadBlockPiece(road.pieceId)?.roadShape === 'straight'
      && directions.includes(oppositeCardinalDirection(road.slope.uphill));
    if ((!bend && !straight) || !directions.includes(road.slope.uphill)
      || road.slope.highElevation - (road.elevation ?? 0) > 3) {
      return 'A ramp needs a straight road or large bend aligned with an uphill exit one to three steps higher.';
    }
  }
  return undefined;
}

function resolveExplicitHeight(
  city: CityDefinition, candidate: PlacedRoadBlock, height: BlockHeight, profile: HeightProfile,
  replace?: PlacedRoadBlock | null,
): PlacementHeight {
  const road = { ...candidate, elevation: height.elevation, slope: height.slope };
  const heightReason = roadHeightConflict(road);
  if (heightReason) return { reason: heightReason };
  const target = placementTarget(city.blocks, road, replace);
  if (replace && (!target || (isDrivableBlock(target) && (target.elevation ?? 0) !== (road.elevation ?? 0)))) {
    return { reason: 'Choose the occupied deck at the active step to replace it.' };
  }
  const rest = city.blocks.filter(block => block !== target && isDrivableBlock(block));
  for (const block of rest) {
    const reason = blockOverlapReason(road, block);
    if (reason) return { reason };
  }
  const reason = roadTerrainConflict(road, city.cellSize, profile)
    ?? roadOpeningConflict(road, rest, undefined, true);
  return reason ? { reason } : { height: copyBlockHeight(height) };
}

/** Resolve the automatic terrain profile or validate the road profile chosen by the player. */
export function resolvePlacementHeight(
  city: CityDefinition, candidate: PlacedRoadBlock, cachedProfile?: HeightProfile,
  explicitHeight?: BlockHeight, replace?: PlacedRoadBlock | null,
): PlacementHeight {
  if (explicitHeight !== undefined || getRoadBlockPiece(candidate.pieceId)?.roadShape === 'jump') {
    return resolveExplicitHeight(city, candidate, explicitHeight ?? candidate, cachedProfile ?? createHeightProfile(city), replace);
  }
  const placement = city.terrain?.length
    ? resolveTerrainHeight(city, candidate, cachedProfile ?? createHeightProfile(city))
    : { height: copyBlockHeight(candidate) };
  if (!placement.height || !isDrivableBlock(candidate)) return placement;
  const road = { ...candidate, elevation: placement.height.elevation, slope: placement.height.slope };
  const target = placementTarget(city.blocks, road, replace);
  for (const block of city.blocks) {
    if (block === target || !isDrivableBlock(block)) continue;
    const reason = blockOverlapReason(road, block);
    if (reason) return { reason };
  }
  const reason = roadOpeningConflict(road, city.blocks, target, false);
  return reason ? { reason } : placement;
}

function resolveTerrainHeight(city: CityDefinition, candidate: PlacedRoadBlock, profile: HeightProfile): PlacementHeight {
  if (supportsRoadCut(candidate)) {
    const mouths = roadCutMouthRanges(candidate, city.cellSize, profile.terrainTriangles)
      .map(mouth => ({ ...mouth, step: Math.round(mouth.min / HEIGHT_STEP) }))
      .sort((a, b) => a.step - b.step);
    const [low, high] = mouths;
    if (!low || !high || mouths.some(({ min, max, step }) => !isElevation(step)
      || max - min >= EPSILON || Math.abs(min - step * HEIGHT_STEP) >= EPSILON)) {
      return { reason: 'Both ends of this corner need level ground across the full opening.' };
    }
    if (high.step - low.step > 3) return { reason: 'The bend cannot connect across a cliff of four or more steps.' };
    const height: BlockHeight = high.step === low.step ? (low.step ? { elevation: low.step } : {})
      : { elevation: low.step, slope: { highElevation: high.step, uphill: high.direction } };
    const cut = roadCutFootprint({ ...candidate, elevation: height.elevation, slope: height.slope }, city.cellSize,
      profile.terrainTriangles);
    if (!cut || cut.lower) return { reason: 'This corner would cross a dip below road level.' };
    return { height };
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
