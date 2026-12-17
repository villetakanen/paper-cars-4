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
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import {
  boardFootprint,
  placedFootprint,
  resolveContacts,
  type CollisionField,
  type Footprint,
} from './collision.js';

export type PlayerIndex = 0 | 1;
export const PLAYERS = [0, 1] as const;

export interface DriveInput {
  readonly accelerate: boolean;
  readonly brake: boolean;
  readonly left: boolean;
  readonly right: boolean;
  readonly handbrake?: boolean;
}

export interface RaceCar {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** Steering from full left (-1) through centre (0) to full right (1). */
  readonly steeringLevel: number;
  /** Recent high-speed cornering load, from 0 (unloaded) to 1 (sustained hard turn). */
  readonly corneringLoad: number;
  /** Signed longitudinal speed (world units per second). */
  readonly speed: number;
  readonly velocityX: number;
  readonly velocityZ: number;
  readonly checkpointsCleared: number;
  readonly archetype: CarId;
}

export interface RaceState {
  readonly cars: readonly [RaceCar, RaceCar?];
  readonly winner: PlayerIndex | null;
  readonly elapsedSeconds: number;
  readonly finishSeconds: number | null;
  /** Unsimulated remainder of a fixed tick, not part of the Time Trial clock. */
  readonly stepRemainderSeconds: number;
}

export interface RaceCourse extends CollisionField {
  readonly city: CityDefinition;
  readonly start: GridCoord;
  readonly checkpoints: readonly GridCoord[];
  readonly bounds: GridBounds;
}

export const MAX_FRAME_SECONDS = 0.1;
// Even the fastest two cars closing head-on move < 0.048 world units relative to one
// another per tick, well below a car's half-width and the thinnest catalog collider.
const STEP_SECONDS = 1 / 120;
const STEERING_STEP = STEP_SECONDS / 0.1; // 100 ms from centre to lock.
const HIGH_SPEED_STEERING_LOSS = 0.25;
const CORNER_LOAD_BUILD = 4;
const CORNER_LOAD_RELEASE = 12;
const FORWARD_COAST_DRAG = 2;
const DEFAULT_UNPOWERED_DRAG = 3.5;
const IDLE: DriveInput = { accelerate: false, brake: false, left: false, right: false };

type CarChoices = readonly [CarId] | readonly [CarId, CarId];

export function prepareRaceCourse(source: CityDefinition): RaceCourse {
  const city = cloneCityDefinition(source);
  const validation = validateCityMarkerPrerequisites(city);
  const start = city.markers.startFinish;
  const bounds = getGridBounds(city.blocks);
  if (!validation.valid || !start || !bounds) {
    throw new Error(validation.errors[0]?.message ?? 'This city is not race-ready.');
  }
  const obstacles = new Map<string, Footprint>();
  for (const block of city.blocks) {
    const piece = getRoadBlockPiece(block.pieceId);
    // Keep lawn, gaps, and drivable pieces (including the covered underpass) open.
    if (piece && !piece.drivable && (piece.generatedBuildingStyle || piece.bounds.max[1] > 0.3)) {
      obstacles.set(gridCoordKey(block), placedFootprint(block, piece, city.cellSize, city.id));
    }
  }
  return { city, start, checkpoints: city.markers.routeCheckpoints, bounds, obstacles,
    board: boardFootprint(bounds, city.cellSize) };
}

export function createRaceState(course: RaceCourse, choices?: readonly [CarId, CarId]):
  Omit<RaceState, 'cars'> & { readonly cars: readonly [RaceCar, RaceCar] };
export function createRaceState(course: RaceCourse, choices: CarChoices): RaceState;
export function createRaceState(course: RaceCourse, choices: CarChoices = ['family', 'family']): RaceState {
  const tile = getBlockAt(course.city.blocks, course.start)!;
  const openings = getPlacedBlockConnections(tile);
  const heading = openings.includes('north') ? 0
    : openings.includes('east') ? Math.PI / 2
    : openings.includes('south') ? Math.PI : -Math.PI / 2;
  const start = gridCoordToWorldPosition(course.start, course.city.cellSize);
  function spawn(archetype: CarId, lane: number): RaceCar {
    return {
      x: start.x + Math.cos(heading) * lane,
      z: start.z + Math.sin(heading) * lane,
      heading, archetype, steeringLevel: 0, corneringLoad: 0,
      speed: 0, velocityX: 0, velocityZ: 0, checkpointsCleared: 0,
    };
  }
  const [first, second] = choices;
  const lane = second === undefined ? 0
    : (CAR_ARCHETYPES[first].width + CAR_ARCHETYPES[second].width) / 4 + 0.02;
  return {
    cars: second === undefined ? [spawn(first, 0)] : [spawn(first, -lane), spawn(second, lane)],
    winner: null, elapsedSeconds: 0, finishSeconds: null, stepRemainderSeconds: 0,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function cellAt(x: number, z: number, cellSize: number): GridCoord {
  return { x: Math.floor(x / cellSize + 0.5), z: Math.floor(z / cellSize + 0.5) };
}

function proposeDrive(car: RaceCar, input: DriveInput) {
  const target = Number(input.right) - Number(input.left);
  const delta = target - car.steeringLevel;
  // Snap away floating-point residue at lock and when crossing centre.
  const eased = Math.abs(delta) <= STEERING_STEP + 1e-12 ? target
    : car.steeringLevel + clamp(delta, -STEERING_STEP, STEERING_STEP);
  const steeringLevel = Math.abs(eased) < 1e-12 ? 0 : eased;
  return { ...car, ...drive(car, input, steeringLevel), steeringLevel };
}

// Integrate only the body so contact retries cannot overwrite this tick's steering level.
function drive(car: RaceCar, input: DriveInput, steeringLevel: number) {
  const dt = STEP_SECONDS;
  const tune = CAR_ARCHETYPES[car.archetype];
  const throttle = Number(input.accelerate) - Number(input.brake);
  const drift = Boolean(input.handbrake);
  const pullingAway = throttle !== 0 && car.speed * throttle >= 0 && Math.abs(car.speed) < 0.35;
  const signedTurnSpeed = pullingAway ? throttle * 0.35 : car.speed;
  // Preserve the low-speed and reverse turn response; taper from half to full forward speed.
  const highSpeed = clamp(2 * car.speed / tune.topSpeed - 1, 0, 1);
  const turn = steeringLevel * tune.steering * clamp(signedTurnSpeed * 0.95, -1, 1)
    * (1 - HIGH_SPEED_STEERING_LOSS * highSpeed) * (drift ? 1.15 : 1);
  const heading = car.heading + turn * dt;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  let longitudinal = car.velocityX * sin - car.velocityZ * cos;
  if (throttle === 0) {
    const coastingForward = longitudinal > 0 && !input.accelerate && !input.brake && !drift;
    longitudinal *= Math.exp(-(coastingForward ? FORWARD_COAST_DRAG : DEFAULT_UNPOWERED_DRAG) * dt);
  } else {
    const acceleration = longitudinal * throttle < 0 ? 7 : tune.acceleration;
    longitudinal = clamp(longitudinal + throttle * acceleration * dt, -1.2, tune.topSpeed);
  }
  if (drift) longitudinal *= Math.exp(-0.75 * dt);
  // Load builds only from fast forward travel and hard steering. Use the actual turn
  // proposal, so a contact retry at the old heading unloads from the same prior state.
  const fastForward = clamp((car.speed - 1.3) / (2.0 - 1.3), 0, 1);
  const hardSteering = clamp((Math.abs(steeringLevel) - 0.45) / (0.9 - 0.45), 0, 1);
  const demand = fastForward * hardSteering;
  const rate = demand > car.corneringLoad ? CORNER_LOAD_BUILD : CORNER_LOAD_RELEASE;
  const corneringLoad = demand + (car.corneringLoad - demand) * Math.exp(-rate * dt);
  // Recover through neutral on a reversal. Low speed (including reverse) limits the
  // effect of any residual load; the handbrake retains its separate damping response.
  const grip = drift ? tune.driftGrip
    : tune.grip + (tune.corneringGrip - tune.grip) * Math.min(corneringLoad, fastForward);
  const lateral = (car.velocityX * cos + car.velocityZ * sin) * Math.exp(-grip * dt);
  const limit = Math.max(1, Math.hypot(longitudinal, lateral) / tune.topSpeed);
  const velocityX = (longitudinal * sin + lateral * cos) / limit;
  const velocityZ = (-longitudinal * cos + lateral * sin) / limit;
  return { archetype: car.archetype, heading, velocityX, velocityZ, corneringLoad,
    x: car.x + velocityX * dt, z: car.z + velocityZ * dt };
}

export function stepRace(
  course: RaceCourse,
  state: RaceState,
  inputs: readonly DriveInput[],
  elapsedSeconds: number,
): RaceState {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0
    || state.winner !== null || state.finishSeconds !== null) return state;
  const elapsed = Math.min(elapsedSeconds, MAX_FRAME_SECONDS);
  const solo = state.cars[1] === undefined;
  const clock = solo ? state.elapsedSeconds + elapsedSeconds : 0;
  let remaining = state.stepRemainderSeconds + elapsed;
  let cars = state.cars;
  while (remaining + 1e-12 >= STEP_SECONDS) {
    remaining = Math.max(0, remaining - STEP_SECONDS);
    const next: [ReturnType<typeof proposeDrive>, ReturnType<typeof proposeDrive>?] = cars[1]
      ? [proposeDrive(cars[0], inputs[0] ?? IDLE), proposeDrive(cars[1], inputs[1] ?? IDLE)]
      : [proposeDrive(cars[0], inputs[0] ?? IDLE)];
    resolveContacts(course, next, cars, (player) => drive(cars[player]!, inputs[player] ?? IDLE, 0));
    let winner: PlayerIndex | null = null;
    for (const player of PLAYERS) {
      const car = next[player];
      const old = cars[player];
      if (!car || !old) continue;
      car.speed = car.velocityX * Math.sin(car.heading) - car.velocityZ * Math.cos(car.heading);
      const cell = cellAt(car.x, car.z, course.city.cellSize);
      if (sameGridCoord(cell, cellAt(old.x, old.z, course.city.cellSize))) continue;
      const target = course.checkpoints[car.checkpointsCleared];
      if (target && sameGridCoord(cell, target)) car.checkpointsCleared += 1;
      if (!target && sameGridCoord(cell, course.start)) winner ??= player;
    }
    cars = next;
    if (winner !== null) {
      // Charge hitch time even when movement is capped, and stop the wall clock at the
      // finishing tick rather than at the end of the animation frame.
      const finishSeconds = solo ? clock - remaining : null;
      return { cars, winner: solo ? null : winner, elapsedSeconds: finishSeconds ?? 0,
        finishSeconds, stepRemainderSeconds: 0 };
    }
  }
  return { ...state, cars, elapsedSeconds: clock, stepRemainderSeconds: remaining };
}
