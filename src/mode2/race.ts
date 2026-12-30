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
import { generateScenery, type SceneryObject } from '../city/scenery.js';
import { resolveContacts, type CarBody, type CarPose, type CollisionField } from './collision.js';
import { createCourseGeometry, type CarChoices } from './courseGeometry.js';
import { DEFAULT_TUNING, GROUND_DRIVETRAINS, surfaceTuning, type RaceTuning } from './handling.js';
import { automaticDrive, tyreBudget, type ForwardGear } from './drivetrain.js';
import type { GroundSample, SampleGround, Surface } from './surfaces.js';
import { sampleSuspensionSupport, stepSuspension, suspensionLoad } from './suspension.js';
import { predictTumble, stepTumble } from './tumble.js';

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
  readonly pitch: number;
  readonly pitchRate: number;
  readonly roll: number;
  readonly rollRate?: number;
  /** Time spent in impact-driven motion without usable tyre contact. */
  readonly tumbleSeconds?: number;
  readonly compression: number;
  /** Transient landing load (0–1) supplied and settled by vertical integration. */
  readonly landingLoad: number;
  /** The selected forward ratio on geared cars (1 when stopped or in reverse). */
  readonly gear?: ForwardGear;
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

export interface DrivingCourse extends CollisionField {
  readonly city: CityDefinition;
  readonly paintedScenery: readonly SceneryObject[];
  readonly bounds: GridBounds;
  readonly heightProfile: HeightProfile;
  readonly sampleGround: SampleGround;
}

export interface RaceCourse extends DrivingCourse {
  readonly start: MarkerCoord;
  readonly checkpoints: readonly MarkerCoord[];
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

const suspensionSamplers = new WeakMap<SampleGround, SampleGround>();

function reuseGroundSamples(sample: SampleGround): SampleGround {
  // The next tick's grip probes revisit the wheel positions just accepted by
  // suspension. Bound the cache to recent probes and include the deck reference.
  const recent: { x: number; z: number; referenceY: number | undefined; hit: GroundSample }[] = [];
  let cursor = 0;
  return (x, z, referenceY) => {
    for (let i = 0; i < recent.length; i += 1) {
      const entry = recent[i]!;
      if (Object.is(entry.x, x) && Object.is(entry.z, z) && Object.is(entry.referenceY, referenceY)) return entry.hit;
    }
    const hit = sample(x, z, referenceY);
    recent[cursor] = { x, z, referenceY, hit };
    cursor = (cursor + 1) % 32;
    return hit;
  };
}

export function prepareRaceCourse(source: CityDefinition): RaceCourse {
  const city = cloneCityDefinition(source);
  const validation = validateCityMarkerPrerequisites(city);
  const start = city.markers.startFinish;
  if (!validation.valid || !start) {
    throw new Error(validation.errors[0]?.message ?? 'This city is not race-ready.');
  }
  const { course, startResolver, markerContact } = prepareDrivingCourse(city);
  return { ...course, start, checkpoints: city.markers.routeCheckpoints, resolveStart: startResolver(start),
    startContact: markerContact(start), checkpointContacts: city.markers.routeCheckpoints.map(markerContact) };
}

/** Build contacts for an owned city snapshot, independently of race readiness. */
export function prepareDrivingCourse(city: CityDefinition) {
  const heightProfile = createHeightProfile(city);
  const paintedScenery = generateScenery(city);
  const { bounds, field, startResolver, markerContact } = createCourseGeometry(city.blocks, city.cellSize, city.id,
    heightProfile, city.terrain, { cells: city.scenery ?? [], objects: paintedScenery });
  if (!bounds || !field) throw new Error('This city has no driving area.');
  // Only a prepared snapshot's sampler is known to be stable between ticks.
  const { sampleGround } = heightProfile;
  suspensionSamplers.set(sampleGround, reuseGroundSamples(sampleGround));
  const course: DrivingCourse = { city, paintedScenery, bounds, ...field, heightProfile, sampleGround };
  return { course, startResolver, markerContact };
}

export function createRaceState(course: RaceCourse, choices?: readonly [CarId, CarId]):
  Omit<RaceState, 'cars'> & { readonly cars: readonly [RaceCar, RaceCar] };
export function createRaceState(course: RaceCourse, choices: CarChoices): RaceState;
export function createRaceState(course: RaceCourse, choices: CarChoices = [DEFAULT_CAR, DEFAULT_CAR]): RaceState {
  const poses = course.resolveStart(choices);
  if (!poses) throw new Error('Start / Finish does not support these car choices.');
  const [first, second] = poses;
  const spawn = (pose: CarPose) => spawnCar(course, pose);
  return {
    cars: second === undefined ? [spawn(first)] : [spawn(first), spawn(second)],
    winner: null, prestartRemainingSeconds: PRESTART_SECONDS,
    elapsedSeconds: 0, finishSeconds: null, stepRemainderSeconds: 0,
  };
}

export function spawnCar(course: DrivingCourse, pose: CarPose): RaceCar {
  const staged = course.sampleGround(pose.x, pose.z, pose.y);
  const { surface, y, pitch, roll } = sampleSuspensionSupport(course.sampleGround, pose, staged.y);
  const { grip, drag } = surfaceTuning(DEFAULT_TUNING, surface);
  return { ...pose, y, vy: 0, grounded: true, surface, surfaceGrip: grip, surfaceDrag: drag,
    pitch, pitchRate: 0, roll, compression: 0, landingLoad: 0,
    ...(GROUND_DRIVETRAINS[pose.archetype] ? { gear: 1 as const } : {}),
    impact: 0, angularVelocity: 0, steeringLevel: 0, corneringLoad: 0,
    speed: 0, velocityX: 0, velocityZ: 0, checkpointsCleared: 0 };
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

// Sample the current pose once; retries reuse its signed grade and available contact.
function driveSupport(sampleGround: SampleGround, car: RaceCar, tuning: RaceTuning) {
  if (!car.grounded || car.tumbleSeconds !== undefined) return;
  const support = sampleSuspensionSupport(sampleGround, car, car.y);
  const load = suspensionLoad(car, support);
  const patches = support.wheels.flatMap(wheel => wheel ? [wheel] : []);
  const meanGrip = patches.reduce((sum, wheel) => sum + surfaceTuning(tuning, wheel.surface).grip, 0) / (patches.length || 1);
  // The aggregate material response is still filtered. Within that budget, each
  // axle gets only the supported patches' share, weighted by their local grip.
  const wheelGrip = support.wheels.map(wheel => wheel ? wheel.load * (
    meanGrip > 0 ? surfaceTuning(tuning, wheel.surface).grip / meanGrip : 1) : 0);
  const front = (wheelGrip[0]! + wheelGrip[1]!) / 2;
  const rear = (wheelGrip[2]! + wheelGrip[3]!) / 2;
  const fallback = surfaceTuning(tuning, car.surface);
  const grip = patches.length ? meanGrip : fallback.grip;
  const drag = patches.length ? patches.reduce((sum, wheel) => sum + surfaceTuning(tuning, wheel.surface).drag, 0) / patches.length
    : fallback.drag;
  const frontLoad = ((support.wheels[0]?.load ?? 0) + (support.wheels[1]?.load ?? 0)) / 2;
  const rearLoad = ((support.wheels[2]?.load ?? 0) + (support.wheels[3]?.load ?? 0)) / 2;
  return { grade: clamp(Math.tan(support.pitch), -0.5, 0.5), load, front, rear, frontLoad, rearLoad, grip, drag };
}

type DriveSupport = ReturnType<typeof driveSupport>;

function proposeDrive(car: RaceCar, input: DriveInput, tuning: RaceTuning, support: DriveSupport) {
  const target = input.steer !== undefined && Number.isFinite(input.steer)
    ? clamp(input.steer, -1, 1)
    : Number(input.right) - Number(input.left);
  const delta = target - car.steeringLevel;
  // Snap away floating-point residue at lock and when crossing centre.
  const eased = Math.abs(delta) <= STEERING_STEP + 1e-12 ? target
    : car.steeringLevel + clamp(delta, -STEERING_STEP, STEERING_STEP);
  const steeringLevel = Math.abs(eased) < 1e-12 ? 0 : eased;
  return { ...car, ...drive(car, input, steeringLevel, tuning, support, true), steeringLevel };
}

// Integrate only the body so contact retries cannot overwrite this tick's steering level.
function drive(car: RaceCar, input: DriveInput, steeringLevel: number, tuning: RaceTuning, support: DriveSupport, allowSpin: boolean) {
  const dt = STEP_SECONDS;
  const { pitch, roll, pitchRate, rollRate, tumbleSeconds } = car;
  const attitude = { pitch, roll, pitchRate, rollRate, tumbleSeconds, verticalContact: undefined as CarBody['verticalContact'] };
  if (!car.grounded || tumbleSeconds !== undefined) {
    // No tyre forces in air. Contact-induced yaw is angular momentum, not steering.
    const { archetype, velocityX, velocityZ, y, vy, angularVelocity } = car;
    return { ...attitude, archetype, heading: car.heading + (allowSpin ? angularVelocity * dt : 0),
      velocityX, velocityZ, y, vy, grounded: false, angularVelocity,
      impact: Math.max(0, car.impact - dt / IMPACT_SECONDS), x: car.x + velocityX * dt, z: car.z + velocityZ * dt };
  }
  const tune = CAR_ARCHETYPES[car.archetype];
  const handling = tuning.cars[car.archetype];
  const targetSurface = support ?? surfaceTuning(tuning, car.surface);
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
  const drivetrain = GROUND_DRIVETRAINS[car.archetype];
  const gearbox = drivetrain && automaticDrive(drivetrain, car.gear ?? 1, car.speed, tune.topSpeed);
  const driving = throttle > 0 && car.speed >= 0;
  const braking = car.speed * throttle < 0;
  // Use the actual turn proposal, so a contact retry unloads from the same prior state.
  const hardSteering = clamp((Math.abs(steeringLevel) - 0.45) / (0.9 - 0.45), 0, 1);
  const demand = fastForward * hardSteering;
  const timeConstant = demand > car.corneringLoad ? handling.slideOnset : handling.recovery;
  const corneringLoad = demand + (car.corneringLoad - demand) * Math.exp(-dt / timeConstant);
  const rearSlip = Math.min(corneringLoad, fastForward);
  const { grade = 0, load = 1, front = 1, rear = 1, frontLoad = 1, rearLoad = 1 } = support ?? {};
  const contact = (front + rear) / 2;
  const rearBias = drivetrain?.rearBias ?? 0.5;
  // Better local grip can reclaim available torque, not the torque of a wheel
  // that isn't carrying load. Braking likewise can't tap an unloaded axle.
  const drivenContact = (1 - rearBias) * Math.min(front, frontLoad) + rearBias * Math.min(rear, rearLoad);
  const brakeContact = 0.65 * Math.min(front, frontLoad) + 0.35 * Math.min(rear, rearLoad);
  const sideSpeed = car.velocityX * Math.cos(car.heading) + car.velocityZ * Math.sin(car.heading);
  const slide = drivetrain?.powerslideYaw && allowSpin && driving && !drift
    ? { steering: steeringLevel, sideSpeed, speed: car.speed, fastForward } : undefined;
  const tyres = drivetrain && tyreBudget(drivetrain, surfaceGrip, grade, load, throttle, braking, driving ? rearSlip : 0, slide);
  const powerYaw = driving ? (drivetrain?.powerOversteer ?? 0) * rearSlip : 0;
  const turn = steeringLevel * tune.steering * clamp(signedTurnSpeed * 0.95, -1, 1)
    * (1 - HIGH_SPEED_STEERING_LOSS * highSpeed) * (drift ? 1.15 : 1)
    * (1 + (lift ? handling.liftRotation * fastForward : 0) + powerYaw) * front * load;
  // Driven front tyres help pull the nose towards travel when the driver countersteers
  // or unwinds, without fighting turn-in or sneaking a yaw into a collision retry.
  const frontRecovery = allowSpin && drivetrain && tyres && driving && !drift
    && steeringLevel * sideSpeed >= 0
    ? (1 - drivetrain.rearBias) * tyres.lateralGrip * front * 2 * clamp(sideSpeed, -1, 1) : 0;
  const spinRetention = Math.exp(-SPIN_DAMPING * dt);
  const angularVelocity = car.angularVelocity * spinRetention;
  const spin = allowSpin ? car.angularVelocity * (1 - spinRetention) / SPIN_DAMPING : 0;
  const heading = car.heading + (turn + frontRecovery + (tyres?.slideYaw ?? 0) * rear) * dt + spin;
  const impact = Math.max(0, car.impact - dt / IMPACT_SECONDS);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  let longitudinal = car.velocityX * sin - car.velocityZ * cos;
  if (throttle === 0) {
    // Restore the unpowered damping near rest so a long coast does not leave a crawl.
    const coast = lift ? clamp(longitudinal / 0.3, 0, 1) : 0;
    const engineDrag = handling.coast * (gearbox?.engineBrake ?? 1);
    const drag = DEFAULT_UNPOWERED_DRAG + (engineDrag - DEFAULT_UNPOWERED_DRAG) * coast;
    longitudinal *= Math.exp(-drag * drivenContact * dt);
  } else {
    const gripLimited = longitudinal * throttle < 0
      ? handling.braking * (tyres?.braking ?? load) * brakeContact
      : tune.acceleration * (tyres?.pull ?? load) * drivenContact * (throttle > 0 ? gearbox?.pull ?? 1 : 1);
    longitudinal += throttle * gripLimited * dt;
  }
  if (drivetrain) {
    // Grade acts along the nose, but won't roll a neutral car through a stop.
    const gravity = 2.8 * grade * dt;
    if (throttle === 0) {
      const moving = clamp(Math.abs(longitudinal) / 0.5, 0, 1);
      longitudinal = Math.sign(longitudinal) * Math.max(0, Math.abs(longitudinal) - Math.sign(longitudinal) * gravity * moving);
    } else {
      longitudinal -= gravity;
    }
  }
  if (throttle !== 0 || drivetrain) longitudinal = clamp(longitudinal, -1.2, tune.topSpeed);
  longitudinal *= Math.exp(-(surfaceDrag * (drivetrain?.rollingResistance ?? 1) + (drift ? 0.75 : 0)) * contact * dt);
  const grip = drift ? tune.driftGrip : tune.grip + (tune.corneringGrip - tune.grip) * rearSlip;
  const lateral = (car.velocityX * cos + car.velocityZ * sin) * Math.exp(-grip * (tyres?.lateralGrip ?? surfaceGrip * load) * contact * dt);
  const limit = Math.max(1, Math.hypot(longitudinal, lateral) / tune.topSpeed);
  const velocityX = (longitudinal * sin + lateral * cos) / limit;
  const velocityZ = (-longitudinal * cos + lateral * sin) / limit;
  return { ...attitude, archetype: car.archetype, heading, velocityX, velocityZ, corneringLoad, ...(gearbox ? { gear: gearbox.gear } : {}),
    surfaceGrip, surfaceDrag, impact, angularVelocity, y: car.y, vy: car.vy, grounded: car.grounded,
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
  return stepDriving(course, state, inputs, activeSeconds, tuning);
}

/** Shared fixed ticks. Only a race course has marker contacts and a running clock. */
export function stepDriving(
  course: DrivingCourse | RaceCourse,
  state: RaceState,
  inputs: readonly DriveInput[],
  activeSeconds: number,
  tuning: RaceTuning = DEFAULT_TUNING,
): RaceState {
  if (!Number.isFinite(activeSeconds) || activeSeconds <= 0) return state;
  const solo = state.cars[1] === undefined;
  const clock = 'start' in course ? state.elapsedSeconds + activeSeconds : 0;
  let remaining = state.stepRemainderSeconds + Math.min(activeSeconds, MAX_FRAME_SECONDS);
  let cars = state.cars;
  const sampleGround = suspensionSamplers.get(course.sampleGround) ?? course.sampleGround;
  while (remaining + TIME_EPSILON >= STEP_SECONDS) {
    remaining = Math.max(0, remaining - STEP_SECONDS);
    const support = [driveSupport(sampleGround, cars[0], tuning),
      cars[1] && driveSupport(sampleGround, cars[1], tuning)] as const;
    const next: [ReturnType<typeof proposeDrive>, ReturnType<typeof proposeDrive>?] = cars[1]
      ? [proposeDrive(cars[0], inputs[0] ?? IDLE, tuning, support[0]), proposeDrive(cars[1], inputs[1] ?? IDLE, tuning, support[1])]
      : [proposeDrive(cars[0], inputs[0] ?? IDLE, tuning, support[0])];
    // Contacts can change which wheels find support. Predict from the previous
    // tick and commit once at the accepted pose; tumble owns its separate path.
    type Preview = Pick<CarBody, 'x' | 'z' | 'heading' | 'velocityX' | 'velocityZ'> & {
      vertical: ReturnType<typeof stepSuspension>;
    };
    const previews: [Preview?, Preview?] = [];
    const suspensionAt = (player: PlayerIndex, car: CarBody) => {
      const { x, z, heading, velocityX, velocityZ } = car;
      const cached = previews[player];
      if (cached?.x === x && cached.z === z && cached.heading === heading
        && cached.velocityX === velocityX && cached.velocityZ === velocityZ) return cached.vertical;
      const vertical = stepSuspension(cars[player]!, car, inputs[player] ?? IDLE, sampleGround, STEP_SECONDS,
        { sampleLanding: course.heightProfile.sampleLanding });
      previews[player] = { x, z, heading, velocityX, velocityZ, vertical };
      return vertical;
    };
    const verticalAt = (player: PlayerIndex, car: CarBody) =>
      cars[player]!.tumbleSeconds === undefined ? suspensionAt(player, car) : predictTumble(cars[player]!, STEP_SECONDS);
    const acceptVertical = resolveContacts(course, next, cars,
      (player) => drive(cars[player]!, inputs[player] ?? IDLE, 0, tuning, support[player], false), verticalAt);
    let winner: PlayerIndex | null = null;
    for (const player of PLAYERS) {
      const car = next[player];
      const old = cars[player];
      if (!car || !old) continue;
      const tumble = stepTumble(old, car, course, STEP_SECONDS);
      if (tumble) Object.assign(car, tumble);
      else if (acceptVertical) {
        const vertical = suspensionAt(player, car);
        // A smaller impact need not start a tumble, but still changes spin.
        const pitchImpulse = car.pitchRate - old.pitchRate;
        const rollImpulse = (car.rollRate ?? 0) - (old.rollRate ?? 0);
        Object.assign(car, vertical, { pitchRate: vertical.pitchRate + pitchImpulse,
          rollRate: rollImpulse ? (vertical.rollRate ?? 0) + rollImpulse : vertical.rollRate });
      }
      delete (car as CarBody).verticalContact;
      if (car.tumbleSeconds !== undefined) car.grounded = false;
      car.speed = car.velocityX * Math.sin(car.heading) - car.velocityZ * Math.cos(car.heading);
      if (tumble || !('start' in course)) continue;
      const cell = cellAt(car.x, car.z, course.city.cellSize);
      const checkpoint = course.checkpoints[car.checkpointsCleared];
      const target = checkpoint ?? course.start;
      if (!car.grounded || !sameGridCoord(cell, target)) continue;
      const contact = checkpoint ? course.checkpointContacts[car.checkpointsCleared] : course.startContact;
      if (!contact?.(car)) continue;
      const oldCell = cellAt(old.x, old.z, course.city.cellSize);
      if (old.grounded && sameGridCoord(oldCell, target) && (target.elevation === undefined || contact(old))) continue;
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
