import { getRoadBlockPiece, type GroundPolygon, type RoadOpening } from './catalog.js';
import { HEIGHT_STEP, roadHeightOffset } from './elevation.js';
import {
  getPlacedGroundPolygons, getPlacedRoadOpenings, groundPolygonsOverlap, intersectGroundPolygons, sameOpeningSegment,
} from './footprints.js';
import type { PlacedRoadBlock } from './grid.js';

const EPSILON = 1e-8;

function reservation(block: PlacedRoadBlock): GroundPolygon | undefined {
  const size = getRoadBlockPiece(block.pieceId)?.roadReservationSize;
  if (size === undefined) return undefined;
  const half = size / 2;
  const { x, z } = block;
  return [[x - half, z - half], [x + half, z - half], [x + half, z + half], [x - half, z + half]];
}

function isAlignedApproach(
  exit: RoadOpening, other: PlacedRoadBlock, insideSquare: readonly GroundPolygon[],
): boolean {
  const along = exit.direction === 'north' || exit.direction === 'south' ? 1 : 0;
  const across = along === 1 ? 0 : 1;
  const center = (exit.from[across] + exit.to[across]) / 2;
  const sign = exit.direction === 'north' || exit.direction === 'west' ? -1 : 1;
  const approach = insideSquare.every(polygon => polygon.every(point =>
    Math.abs(point[across] - center) <= 0.5 + EPSILON
    && (point[along] - exit.from[along]) * sign >= -EPSILON));
  if (!approach) return false;

  // An inward opening must match the exit segment, or its translation by whole tiles.
  return getPlacedRoadOpenings(other).some(opening => {
    if (opening.direction === exit.direction
      || (opening.direction === 'north' || opening.direction === 'south') !== (along === 1)) return false;
    const distance = opening.from[along] - exit.from[along];
    const tiles = Math.round(distance);
    if (tiles * sign < 0 || Math.abs(distance - tiles) > EPSILON) return false;
    const dx = along === 0 ? tiles : 0;
    const dz = along === 1 ? tiles : 0;
    return sameOpeningSegment(opening, {
      direction: exit.direction,
      from: [exit.from[0] + dx, exit.from[1] + dz],
      to: [exit.to[0] + dx, exit.to[1] + dz],
    });
  });
}

export function roadReservationConflict(owner: PlacedRoadBlock, other: PlacedRoadBlock): boolean {
  const square = reservation(owner);
  if (!square || !getRoadBlockPiece(other.pieceId)?.drivable) return false;
  const step = owner.elevation ?? 0;
  const low = other.elevation ?? 0;
  if (step < low || step > (other.slope?.highElevation ?? low)) return false;

  const otherSquare = reservation(other);
  if (otherSquare) return groundPolygonsOverlap([square], [otherSquare]);

  const insideSquare = getPlacedGroundPolygons(other)
    .map(polygon => intersectGroundPolygons(polygon, square)).filter(polygon => polygon.length > 0);
  if (!insideSquare.length) return false;
  if (other.slope) {
    const height = step * HEIGHT_STEP;
    const points = insideSquare.flat();
    const heights = points.map(([x, z]) => roadHeightOffset(other, 1, x, z));
    if (height < Math.min(...heights) - EPSILON || height > Math.max(...heights) + EPSILON) return false;
  }
  return !getPlacedRoadOpenings(owner).some(exit => isAlignedApproach(exit, other, insideSquare));
}
