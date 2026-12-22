import {
  cloneCityDefinition,
  sameGridCoord,
  validateCityMarkerPrerequisites,
  type CityDefinition,
  type GridBounds,
  type GridCoord,
  type MarkerCoord,
} from '../city/index.js';
import { CAR_ARCHETYPES, DEFAULT_CAR, type CarId } from './cars.js';
import { createHeightProfile, type HeightProfile } from '../city/profile.js';
import { resolveContacts, type CollisionField } from './collision.js';
import { createCourseGeometry, type CarChoices } from './courseGeometry.js';
import { DEFAULT_TUNING, type RaceTuning } from './handling.js';
import type { SampleGround, Surface } from './surfaces.js';

export type PlayerIndex = 0 | 1;
export const PLAYERS = [0, 1] as const;

export interface DriveInput {
  readonly accelerate: boolean;
  readonly brake: boolean;
  readonly left: boolean;
  readonly right: boolean;
  /** Analog steering target from full left (-1) to full right (1). */
  readonly steer?: number;
  readonly handbrake?: boolean;
}

export interface RaceCar {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly y: number;
  readonly vy: number;
  readonly grounded: boolean;
  readonly surface: Surface;
  /** Filtered surface response, carried across material boundaries. */
  readonly surfaceGrip: number;
  readonly surfaceDrag: number;
  /** Recent contact intensity (0–1) and yaw speed imparted by contact (rad/s). */
  readonly impact: number;
  readonly angularVelocity: number;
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
  /** Wall time until GO; zero once driving is enabled. */
  readonly prestartRemainingSeconds: number;
  /** Wall time since GO, frozen at the finishing tick in either mode. */
  readonly elapsedSeconds: number;
  readonly finishSeconds: number | null;
  /** Unsimulated active time carried forward for the next fixed tick. */
  readonly stepRemainderSeconds: number;
}

export interface RaceCourse extends CollisionField {
  readonly city: CityDefinition;
  readonly start: MarkerCoord;
  readonly checkpoints: readonly MarkerCoord[];
  readonly bounds: GridBounds;
  readonly heightProfile: HeightProfile;
  readonly sampleGround: SampleGround;
  readonly resolveStart: ReturnType<ReturnType<typeof createCourseGeometry>['startResolver']>;
  readonly startContact: ReturnType<ReturnType<typeof createCourseGeometry>['markerContact']>;
  readonly checkpointContacts: readonly RaceCourse['startContact'][];
}

export const MAX_FRAME_SECONDS = 0.1;
const PRESTART_SECONDS = 3;
const GO_CUE_SECONDS = 0.6;
// Absorb floating-point residue at time boundaries without quantizing frame deltas.
const TIME_EPSILON = 1e-12;
// Even the fastest two cars closing head-on move < 0.048 world units relative to one
// another per tick, well below a car's half-width and the thinnest catalog collider.
const STEP_SECONDS = 1 / 120;
const STEERING_STEP = STEP_SECONDS / 0.1; // 100 ms from centre to lock.
const HIGH_SPEED_STEERING_LOSS = 0.25;
const SURFACE_RESPONSE_SECONDS = 0.12;
const IMPACT_SECONDS = 0.2;
const SPIN_DAMPING = 8;
const DEFAULT_UNPOWERED_DRAG = 3.5;
const IDLE: DriveInput = { accelerate: false, brake: false, left: false, right: false };

export function prepareRaceCourse(source: CityDefinition): RaceCourse {
  const city = cloneCityDefinition(source);
  const validation = validateCityMarkerPrerequisites(city);
  const start = city.markers.startFinish;
  if (!validation.valid || !start) {
    throw new Error(validation.errors[0]?.message ?? 'This city is not race-ready.');
  }
  const heightProfile = createHeightProfile(city);
  const { bounds, field, startResolver, markerContact } = createCourseGeometry(city.blocks, city.cellSize, city.id,
    heightProfile, city.terrain);
  if (!bounds || !field) throw new Error('This city is not race-ready.');
  return { city, start, checkpoints: city.markers.routeCheckpoints, bounds, ...field, heightProfile,
    sampleGround: heightProfile.sampleGround, resolveStart: startResolver(start),
    startContact: markerContact(start), checkpointContacts: city.markers.routeCheckpoints.map(markerContact) };
}

export function createRaceState(course: RaceCourse, choices?: readonly [CarId, CarId]):
  Omit<RaceState, 'cars'> & { readonly cars: readonly [RaceCar, RaceCar] };
export function createRaceState(course: RaceCourse, choices: CarChoices): RaceState;
export function createRaceState(course: RaceCourse, choices: CarChoices = [DEFAULT_CAR, DEFAULT_CAR]): RaceState {
  const poses = course.resolveStart(choices);
  if (!poses) throw new Error('Start / Finish does not support these car choices.');
  const [first, second] = poses;
  function spawn(pose: typeof first): RaceCar {
    const { surface, y } = course.sampleGround(pose.x, pose.z, pose.y);
    const { grip, drag } = DEFAULT_TUNING.surfaces[surface];
    return { ...pose, y, vy: 0, grounded: true, surface, surfaceGrip: grip, surfaceDrag: drag,
      impact: 0, angularVelocity: 0, steeringLevel: 0, corneringLoad: 0,
      speed: 0, velocityX: 0, velocityZ: 0, checkpointsCleared: 0 };
  }
  return {
    cars: second === undefined ? [spawn(first)] : [spawn(first), spawn(second)],
    winner: null, prestartRemainingSeconds: PRESTART_SECONDS,
    elapsedSeconds: 0, finishSeconds: null, stepRemainderSeconds: 0,
  };
}

/** Current presentation cue, sampled after stepping; missed cues are not replayed. */
export function getRaceStartCue(state: RaceState): 3 | 2 | 1 | 'GO!' | null {
  if (state.finishSeconds !== null) return null;
  const remaining = state.prestartRemainingSeconds;
  if (remaining > 2 + TIME_EPSILON) return 3;
  if (remaining > 1 + TIME_EPSILON) return 2;
  if (remaining > 0) return 1;
  return state.elapsedSeconds < GO_CUE_SECONDS - TIME_EPSILON ? 'GO!' : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function cellAt(x: number, z: number, cellSize: number): GridCoord {
  return { x: Math.floor(x / cellSize + 0.5), z: Math.floor(z / cellSize + 0.5) };
}

function proposeDrive(car: RaceCar, input: DriveInput, tuning: RaceTuning) {
  const target = input.steer !== undefined && Number.isFinite(input.steer)
    ? clamp(input.steer, -1, 1)
    : Number(input.right) - Number(input.left);
  const delta = target - car.steeringLevel;
  // Snap away floating-point residue at lock and when crossing centre.
  const eased = Math.abs(delta) <= STEERING_STEP + 1e-12 ? target
    : car.steeringLevel + clamp(delta, -STEERING_STEP, STEERING_STEP);
  const steeringLevel = Math.abs(eased) < 1e-12 ? 0 : eased;
  return { ...car, ...drive(car, input, steeringLevel, tuning), steeringLevel };
}

// Integrate only the body so contact retries cannot overwrite this tick's steering level.
function drive(car: RaceCar, input: DriveInput, steeringLevel: number, tuning: RaceTuning, allowSpin = true) {
  const dt = STEP_SECONDS;
  const tune = CAR_ARCHETYPES[car.archetype];
  const handling = tuning.cars[car.archetype];
  const targetSurface = tuning.surfaces[car.surface];
  const surfaceBlend = 1 - Math.exp(-dt / SURFACE_RESPONSE_SECONDS);
  const surfaceGrip = car.surfaceGrip + (targetSurface.grip - car.surfaceGrip) * surfaceBlend;
  const surfaceDrag = car.surfaceDrag + (targetSurface.drag - car.surfaceDrag) * surfaceBlend;
  const throttle = Number(input.accelerate) - Number(input.brake);
  const drift = Boolean(input.handbrake);
  const pullingAway = throttle !== 0 && car.speed * throttle >= 0 && Math.abs(car.speed) < 0.35;
  const signedTurnSpeed = pullingAway ? throttle * 0.35 : car.speed;
  // Preserve the low-speed and reverse turn response; taper from half to full forward speed.
  const highSpeed = clamp(2 * car.speed / tune.topSpeed - 1, 0, 1);
  const lift = !input.accelerate && !input.brake && !drift;
  const fastForward = clamp((car.speed - 1.3) / (2.0 - 1.3), 0, 1);
  const turn = steeringLevel * tune.steering * clamp(signedTurnSpeed * 0.95, -1, 1)
    * (1 - HIGH_SPEED_STEERING_LOSS * highSpeed) * (drift ? 1.15 : 1)
    * (1 + (lift ? handling.liftRotation * fastForward : 0));
  const spinRetention = Math.exp(-SPIN_DAMPING * dt);
  const angularVelocity = car.angularVelocity * spinRetention;
  const spin = allowSpin ? car.angularVelocity * (1 - spinRetention) / SPIN_DAMPING : 0;
  const heading = car.heading + turn * dt + spin;
  const impact = Math.max(0, car.impact - dt / IMPACT_SECONDS);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  let longitudinal = car.velocityX * sin - car.velocityZ * cos;
  if (throttle === 0) {
    // Restore the unpowered damping near rest so a long coast does not leave a crawl.
    const coast = lift ? clamp(longitudinal / 0.3, 0, 1) : 0;
    const drag = DEFAULT_UNPOWERED_DRAG + (handling.coast - DEFAULT_UNPOWERED_DRAG) * coast;
    longitudinal *= Math.exp(-drag * dt);
  } else {
    const acceleration = longitudinal * throttle < 0 ? handling.braking : tune.acceleration;
    longitudinal = clamp(longitudinal + throttle * acceleration * dt, -1.2, tune.topSpeed);
  }
  longitudinal *= Math.exp(-(surfaceDrag + (drift ? 0.75 : 0)) * dt);
  // Load builds only from fast forward travel and hard steering. Use the actual turn
  // proposal, so a contact retry at the old heading unloads from the same prior state.
  const hardSteering = clamp((Math.abs(steeringLevel) - 0.45) / (0.9 - 0.45), 0, 1);
  const demand = fastForward * hardSteering;
  const timeConstant = demand > car.corneringLoad ? handling.slideOnset : handling.recovery;
  const corneringLoad = demand + (car.corneringLoad - demand) * Math.exp(-dt / timeConstant);
  // Recover through neutral on a reversal. Low speed (including reverse) limits the
  // effect of any residual load; the handbrake retains its separate damping response.
  const grip = drift ? tune.driftGrip
    : tune.grip + (tune.corneringGrip - tune.grip) * Math.min(corneringLoad, fastForward);
  const lateral = (car.velocityX * cos + car.velocityZ * sin) * Math.exp(-grip * surfaceGrip * dt);
  const limit = Math.max(1, Math.hypot(longitudinal, lateral) / tune.topSpeed);
  const velocityX = (longitudinal * sin + lateral * cos) / limit;
  const velocityZ = (-longitudinal * cos + lateral * sin) / limit;
  return { archetype: car.archetype, heading, velocityX, velocityZ, corneringLoad,
    surfaceGrip, surfaceDrag, impact, angularVelocity, y: car.y, grounded: car.grounded,
    x: car.x + velocityX * dt, z: car.z + velocityZ * dt };
}

export function stepRace(
  course: RaceCourse,
  state: RaceState,
  inputs: readonly DriveInput[],
  elapsedSeconds: number,
  tuning: RaceTuning = DEFAULT_TUNING,
): RaceState {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0
    || state.winner !== null || state.finishSeconds !== null) return state;
  const untilGo = state.prestartRemainingSeconds;
  if (untilGo > elapsedSeconds + TIME_EPSILON) {
    return { ...state, prestartRemainingSeconds: untilGo - elapsedSeconds };
  }
  // Split on wall time first, then cap only the active part for physics. A hitch
  // can skip a cue but cannot spend any of its physics budget before GO.
  const activeSeconds = elapsedSeconds - untilGo;
  if (untilGo > 0 && activeSeconds <= TIME_EPSILON) {
    return { ...state, prestartRemainingSeconds: 0 };
  }
  const solo = state.cars[1] === undefined;
  const clock = state.elapsedSeconds + activeSeconds;
  let remaining = state.stepRemainderSeconds + Math.min(activeSeconds, MAX_FRAME_SECONDS);
  let cars = state.cars;
  while (remaining + TIME_EPSILON >= STEP_SECONDS) {
    remaining = Math.max(0, remaining - STEP_SECONDS);
    const next: [ReturnType<typeof proposeDrive>, ReturnType<typeof proposeDrive>?] = cars[1]
      ? [proposeDrive(cars[0], inputs[0] ?? IDLE, tuning), proposeDrive(cars[1], inputs[1] ?? IDLE, tuning)]
      : [proposeDrive(cars[0], inputs[0] ?? IDLE, tuning)];
    resolveContacts(course, next, cars, (player) => drive(cars[player]!, inputs[player] ?? IDLE, 0, tuning, false));
    let winner: PlayerIndex | null = null;
    for (const player of PLAYERS) {
      const car = next[player];
      const old = cars[player];
      if (!car || !old) continue;
      const { surface, y } = course.sampleGround(car.x, car.z, old.y);
      car.surface = surface;
      car.y = y;
      car.vy = 0;
      car.grounded = true;
      car.speed = car.velocityX * Math.sin(car.heading) - car.velocityZ * Math.cos(car.heading);
      const cell = cellAt(car.x, car.z, course.city.cellSize);
      const checkpoint = course.checkpoints[car.checkpointsCleared];
      const target = checkpoint ?? course.start;
      if (!sameGridCoord(cell, target)) continue;
      const contact = checkpoint ? course.checkpointContacts[car.checkpointsCleared] : course.startContact;
      if (!contact?.(car)) continue;
      const oldCell = cellAt(old.x, old.z, course.city.cellSize);
      if (sameGridCoord(oldCell, target) && (target.elevation === undefined || contact(old))) continue;
      if (checkpoint) car.checkpointsCleared += 1;
      else winner ??= player;
    }
    cars = next;
    if (winner !== null) {
      // Charge hitch time even when movement is capped, and stop the wall clock at the
      // finishing tick rather than at the end of the animation frame.
      const finishSeconds = clock - remaining;
      return { cars, winner: solo ? null : winner, prestartRemainingSeconds: 0,
        elapsedSeconds: finishSeconds, finishSeconds, stepRemainderSeconds: 0 };
    }
  }
  return { ...state, cars, prestartRemainingSeconds: 0, elapsedSeconds: clock, stepRemainderSeconds: remaining };
}
