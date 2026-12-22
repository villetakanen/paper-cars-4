import { CARDINAL_DIRECTIONS, type CardinalDirection } from './catalog.js';
import { worldUnits } from './scale.js';
import { LAUNCH_RAMP_ID, launchRampLocal, launchRampRise } from './launchRamp.js';
import type { PlacedRoadBlock } from './grid.js';

export const HEIGHT_STEP = worldUnits(1.5);
export const ROAD_CLEARANCE_STEPS = 4;

export interface RoadSlope {
  readonly highElevation: number;
  readonly uphill: CardinalDirection;
}

export interface BlockHeight {
  /** Height of a flat block, defaulting to zero, or the required low endpoint of a slope. */
  readonly elevation?: number;
  readonly slope?: RoadSlope;
}

export function isElevation(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 20;
}

export function isValidBlockHeight(height: unknown, drivable: boolean): height is BlockHeight {
  if (typeof height !== 'object' || height === null || Array.isArray(height)) return false;
  const { elevation, slope } = height as BlockHeight;
  if (elevation !== undefined && !isElevation(elevation)) return false;
  if (slope === undefined) return true;
  return drivable && elevation !== undefined && typeof slope === 'object' && slope !== null && !Array.isArray(slope)
    && isElevation(slope.highElevation) && slope.highElevation > elevation
    && CARDINAL_DIRECTIONS.includes(slope.uphill);
}

export function copyBlockHeight({ elevation, slope }: BlockHeight): BlockHeight {
  return {
    ...(elevation === undefined ? {} : { elevation: 0 + elevation }),
    ...(slope === undefined ? {} : { slope: { highElevation: slope.highElevation, uphill: slope.uphill } }),
  };
}

export function sameBlockHeight(a: BlockHeight, b: BlockHeight): boolean {
  return (a.elevation ?? 0) === (b.elevation ?? 0)
    && a.slope?.highElevation === b.slope?.highElevation
    && a.slope?.uphill === b.slope?.uphill;
}

export function roadHeightOffset(
  block: BlockHeight & Pick<PlacedRoadBlock, 'x' | 'z'> & Partial<Pick<PlacedRoadBlock, 'pieceId' | 'rotation'>>,
  cellSize: number, x: number, z: number,
): number {
  const low = block.elevation ?? 0;
  if (block.pieceId === LAUNCH_RAMP_ID && block.rotation !== undefined) {
    const { along } = launchRampLocal({ ...block, rotation: block.rotation }, cellSize, x, z);
    return low * HEIGHT_STEP + launchRampRise(along, cellSize);
  }
  if (!block.slope) return low * HEIGHT_STEP;
  const dx = x / cellSize - block.x;
  const dz = z / cellSize - block.z;
  const along = { north: -dz, east: dx, south: dz, west: -dx }[block.slope.uphill];
  const fraction = Math.min(1, Math.max(0, along + 0.5));
  return (low + (block.slope.highElevation - low) * fraction) * HEIGHT_STEP;
}
