import { CARDINAL_DIRECTIONS, type CardinalDirection } from './catalog.js';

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
