import {
  CARDINAL_DIRECTIONS, getRoadBlockPiece, type CardinalDirection, type GroundPoint,
  type RoadBlockPieceDefinition,
} from './catalog.js';
import { rotateCardinalDirection, rotateLocalPointXZ } from './footprints.js';
import { worldUnits } from './scale.js';
import { LAUNCH_RAMP_ID, launchRampLocal, launchRampRise } from './launchRamp.js';
import type { PlacedRoadBlock } from './grid.js';

export const HEIGHT_STEP = worldUnits(1.5);
export const ROAD_CLEARANCE_STEPS = 4;

export interface RoadSlope {
  readonly highElevation: number;
  readonly uphill: CardinalDirection;
  /** The flat deck height to restore when an automatic approach is no longer needed. */
  readonly automaticBaseElevation?: number;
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
    && (slope.automaticBaseElevation === undefined || isElevation(slope.automaticBaseElevation))
    && CARDINAL_DIRECTIONS.includes(slope.uphill);
}

export function copyBlockHeight({ elevation, slope }: BlockHeight): BlockHeight {
  return {
    ...(elevation === undefined ? {} : { elevation: 0 + elevation }),
    ...(slope === undefined ? {} : { slope: {
      highElevation: slope.highElevation, uphill: slope.uphill,
      ...(slope.automaticBaseElevation === undefined ? {} : { automaticBaseElevation: slope.automaticBaseElevation }),
    } }),
  };
}

export function sameBlockHeight(a: BlockHeight, b: BlockHeight): boolean {
  return (a.elevation ?? 0) === (b.elevation ?? 0)
    && a.slope?.highElevation === b.slope?.highElevation
    && a.slope?.uphill === b.slope?.uphill
    && a.slope?.automaticBaseElevation === b.slope?.automaticBaseElevation;
}

export function isLargeBend(piece: RoadBlockPieceDefinition | undefined): boolean {
  return piece?.roadShape === 'corner-large' || piece?.roadShape === 'corner-large-open';
}

/** Grade progress is constant along any ray perpendicular to the bend's centerline. */
export function largeBendFraction(origin: GroundPoint, x: number, z: number): number {
  const u = Math.max(0, x - origin[0]);
  const v = Math.max(0, origin[1] - z);
  return u || v ? Math.atan2(u, v) / (Math.PI / 2) : 0.5;
}

export function largeBendOrigin(piece: RoadBlockPieceDefinition | undefined): GroundPoint | undefined {
  if (!isLargeBend(piece)) return;
  const west = piece?.roadOpenings?.find(opening => opening.direction === 'west');
  const south = piece?.roadOpenings?.find(opening => opening.direction === 'south');
  return west && south ? [west.from[0], south.from[1]] : undefined;
}

/** Positive when the local south exit is higher, negative when the local west exit is higher. */
export function largeBendRise(block: BlockHeight & Pick<PlacedRoadBlock, 'rotation'>): number {
  const magnitude = (block.slope?.highElevation ?? 0) - (block.elevation ?? 0);
  return block.slope?.uphill === rotateCardinalDirection('south', block.rotation) ? magnitude : -magnitude;
}

function localPoint(
  block: Pick<PlacedRoadBlock, 'x' | 'z' | 'rotation'>, cellSize: number, x: number, z: number,
) {
  const inverse = { 0: 0, 90: 270, 180: 180, 270: 90 } as const;
  return rotateLocalPointXZ({ x: x / cellSize - block.x, z: z / cellSize - block.z }, inverse[block.rotation]);
}

function bendEdge(block: PlacedRoadBlock, cellSize: number, a: GroundPoint, b: GroundPoint) {
  const origin = block.slope && largeBendOrigin(getRoadBlockPiece(block.pieceId));
  if (!origin) return undefined;
  const start = localPoint(block, cellSize, ...a);
  const end = localPoint(block, cellSize, ...b);
  const u = start.x - origin[0], v = origin[1] - start.z;
  const du = end.x - start.x, dv = start.z - end.z;
  return {
    u, v, du, dv,
    transitions: [du ? -u / du : 0, dv ? -v / dv : 0],
    rate: largeBendRise(block) * HEIGHT_STEP * (v * du - u * dv) / (Math.PI / 2),
    radiusSquared: u * u + v * v,
    radialMotion: u * du + v * dv,
    lengthSquared: du * du + dv * dv,
  };
}

/** Interior points to check when comparing a graded bend with a plane along an edge. */
export function roadGradeCriticalPoints(
  block: PlacedRoadBlock, cellSize: number, a: GroundPoint, b: GroundPoint, rise: number,
): number[] {
  const edge = bendEdge(block, cellSize, a, b);
  if (!edge || !edge.lengthSquared) return [];
  const { u, v, du, dv, lengthSquared, radialMotion, rate, transitions: points } = edge;
  // The angular derivative along the edge is a constant divided by the squared
  // distance from the turn center. Solve for the radius where it equals the plane's.
  const wantedRadiusSquared = rate / rise;
  if (wantedRadiusSquared > 0 && Number.isFinite(wantedRadiusSquared)) {
    const closest = -radialMotion / lengthSquared;
    const minRadiusSquared = (u + du * closest) ** 2 + (v + dv * closest) ** 2;
    const distance = Math.sqrt((wantedRadiusSquared - minRadiusSquared) / lengthSquared);
    for (const t of [closest - distance, closest + distance]) {
      if (u + du * t > 0 && v + dv * t > 0) points.push(t);
    }
  }
  return points.filter(t => t > 0 && t < 1);
}

/** Where the difference between deck heights can reach an extremum along a shared edge. */
export function roadClearanceCriticalPoints(
  first: PlacedRoadBlock, second: PlacedRoadBlock, a: GroundPoint, b: GroundPoint,
): number[] {
  const firstBend = bendEdge(first, 1, a, b);
  const secondBend = bendEdge(second, 1, a, b);
  if (!firstBend && !secondBend) return [];
  if (!firstBend || !secondBend) {
    const bend = firstBend ? first : second;
    const plane = firstBend ? second : first;
    const planeRise = roadHeightOffset(plane, 1, ...b) - roadHeightOffset(plane, 1, ...a);
    return roadGradeCriticalPoints(bend, 1, a, b, planeRise);
  }

  // Equate both rates divided by their squared distances to the turn centers.
  const quadratic = firstBend.rate * secondBend.lengthSquared - secondBend.rate * firstBend.lengthSquared;
  const linear = 2 * (firstBend.rate * secondBend.radialMotion - secondBend.rate * firstBend.radialMotion);
  const constant = firstBend.rate * secondBend.radiusSquared - secondBend.rate * firstBend.radiusSquared;
  const points = [...firstBend.transitions, ...secondBend.transitions];
  if (quadratic === 0) {
    if (linear !== 0) points.push(-constant / linear);
  } else {
    const discriminant = linear * linear - 4 * quadratic * constant;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      const factor = -0.5 * (linear + (linear >= 0 ? root : -root));
      points.push(factor / quadratic, constant / factor);
    }
  }
  return points.filter(t => t > 0 && t < 1);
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
  const origin = block.pieceId && largeBendOrigin(getRoadBlockPiece(block.pieceId));
  if (origin && block.rotation !== undefined) {
    const placed = { ...block, rotation: block.rotation };
    const point = localPoint(placed, cellSize, x, z);
    const progress = largeBendFraction(origin, point.x, point.z);
    const rise = largeBendRise(placed);
    return (low + (rise > 0 ? progress : progress - 1) * rise) * HEIGHT_STEP;
  }
  const dx = x / cellSize - block.x;
  const dz = z / cellSize - block.z;
  const along = { north: -dz, east: dx, south: dz, west: -dx }[block.slope.uphill];
  const fraction = Math.min(1, Math.max(0, along + 0.5));
  return (low + (block.slope.highElevation - low) * fraction) * HEIGHT_STEP;
}
