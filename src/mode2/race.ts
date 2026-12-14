import {
  cloneCityDefinition,
  getBlockAt,
  getGridBounds,
  getPlacedBlockConnections,
  getRoadBlockPiece,
  gridCoordKey,
  gridCoordToWorldPosition,
  sameGridCoord,
  validateCityMarkerPrerequisites,
  type CityDefinition,
  type GridBounds,
  type GridCoord,
} from '../city/index.js';

export type PlayerIndex = 0 | 1;
export const PLAYERS = [0, 1] as const;

export interface DriveInput {
  readonly accelerate: boolean;
  readonly brake: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export interface RaceCar {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly speed: number;
  readonly checkpointsCleared: number;
}

export interface RaceState {
  readonly cars: readonly [RaceCar, RaceCar];
  readonly winner: PlayerIndex | null;
}

export interface RaceCourse {
  readonly city: CityDefinition;
  readonly start: GridCoord;
  readonly checkpoints: readonly GridCoord[];
  readonly bounds: GridBounds;
  readonly obstacles: ReadonlySet<string>;
}

export const MAX_FRAME_SECONDS = 0.1;
const MAX_STEP_SECONDS = 1 / 120;
const ROAD_EDGE_MARGIN = 0.75;

export function prepareRaceCourse(source: CityDefinition): RaceCourse {
  const city = cloneCityDefinition(source);
  const validation = validateCityMarkerPrerequisites(city);
  const start = city.markers.startFinish;
  const bounds = getGridBounds(city.blocks);
  if (!validation.valid || !start || !bounds) {
    throw new Error(validation.errors[0]?.message ?? 'This city is not race-ready.');
  }
  // Raised scenery stops a car; level terrain and gaps are not barriers.
  const obstacles = new Set(city.blocks.filter((block) => {
    const piece = getRoadBlockPiece(block.pieceId);
    return piece && !piece.drivable && piece.bounds.max[1] > 0.3;
  }).map(gridCoordKey));
  return { city, start, checkpoints: city.markers.routeCheckpoints, bounds, obstacles };
}

export function createRaceState(course: RaceCourse): RaceState {
  const tile = getBlockAt(course.city.blocks, course.start)!;
  const openings = getPlacedBlockConnections(tile);
  const heading = openings.includes('north') ? 0
    : openings.includes('east') ? Math.PI / 2
    : openings.includes('south') ? Math.PI : -Math.PI / 2;
  const start = gridCoordToWorldPosition(course.start, course.city.cellSize);
  function spawn(lane: number): RaceCar {
    return {
      x: start.x + Math.cos(heading) * lane,
      z: start.z + Math.sin(heading) * lane,
      heading,
      speed: 0,
      checkpointsCleared: 0,
    };
  }
  return { cars: [spawn(-0.12), spawn(0.12)], winner: null };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function cellAt(x: number, z: number, cellSize: number): GridCoord {
  return { x: Math.floor(x / cellSize + 0.5), z: Math.floor(z / cellSize + 0.5) };
}

function drive(course: RaceCourse, car: RaceCar, input: DriveInput, dt: number): RaceCar {
  const throttle = Number(input.accelerate) - Number(input.brake);
  const speed = throttle === 0
    ? car.speed * Math.exp(-3.5 * dt)
    : clamp(car.speed + throttle * (throttle * car.speed < 0 ? 8 : 3.8) * dt, -1.3, 3.2);
  const steering = Number(input.right) - Number(input.left);
  const heading = car.heading + steering * clamp(speed * 1.8, -2.6, 2.6) * dt;
  const { bounds, city } = course;
  const { cellSize } = city;
  const nextX = clamp(
    car.x + Math.sin(heading) * speed * dt,
    (bounds.minX - ROAD_EDGE_MARGIN) * cellSize, (bounds.maxX + ROAD_EDGE_MARGIN) * cellSize,
  );
  const nextZ = clamp(
    car.z - Math.cos(heading) * speed * dt,
    (bounds.minZ - ROAD_EDGE_MARGIN) * cellSize, (bounds.maxZ + ROAD_EDGE_MARGIN) * cellSize,
  );
  const x = course.obstacles.has(gridCoordKey(cellAt(nextX, car.z, cellSize))) ? car.x : nextX;
  const z = course.obstacles.has(gridCoordKey(cellAt(x, nextZ, cellSize))) ? car.z : nextZ;
  const cell = cellAt(x, z, cellSize);
  const nextCheckpoint = course.checkpoints[car.checkpointsCleared];
  const crossedCheckpoint = nextCheckpoint !== undefined
    && sameGridCoord(cell, nextCheckpoint)
    && !sameGridCoord(cell, cellAt(car.x, car.z, cellSize));

  return {
    x, z, heading,
    speed: x === car.x && z === car.z ? 0 : speed,
    checkpointsCleared: car.checkpointsCleared + Number(crossedCheckpoint),
  };
}

export function stepRace(
  course: RaceCourse,
  state: RaceState,
  inputs: readonly [DriveInput, DriveInput],
  elapsedSeconds: number,
): RaceState {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0 || state.winner !== null) return state;
  const elapsed = Math.min(elapsedSeconds, MAX_FRAME_SECONDS);
  const steps = Math.ceil(elapsed / MAX_STEP_SECONDS);
  const dt = elapsed / steps;
  let cars = state.cars;
  for (let step = 0; step < steps; step += 1) {
    const next = [drive(course, cars[0], inputs[0], dt), drive(course, cars[1], inputs[1], dt)] as const;
    for (const player of PLAYERS) {
      const car = next[player];
      const old = cars[player];
      if (car.checkpointsCleared === course.checkpoints.length
        && sameGridCoord(cellAt(car.x, car.z, course.city.cellSize), course.start)
        && !sameGridCoord(cellAt(old.x, old.z, course.city.cellSize), course.start)) {
        return { cars: next, winner: player };
      }
    }
    cars = next;
  }
  return { cars, winner: null };
}
