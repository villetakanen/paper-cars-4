import { PAVEMENT_HEIGHT } from '../city/profile.js';
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import type { DriveInput, RaceCar } from './race.js';
import type { GroundSample, SampleGround } from './surfaces.js';

export interface SuspensionState {
  /** Absolute body attitude in radians: positive is nose-up / right-side-up. */
  readonly pitch: number;
  readonly pitchRate: number;
  readonly roll: number;
  readonly rollRate?: number;
  /** Chassis compression in world units, zero at rest on a plane. */
  readonly compression: number;
  /** Transient 0–1 grip loss after touchdown. */
  readonly landingLoad: number;
}

type Pose = Pick<RaceCar, 'archetype' | 'x' | 'z' | 'heading'>;
type PlanarMotion = Pose & Pick<RaceCar, 'velocityX' | 'velocityZ'>;
type VerticalStep = SuspensionState & Pick<RaceCar, 'y' | 'vy' | 'grounded' | 'surface'>;
export type SuspensionCar = PlanarMotion & VerticalStep;
type Pedals = Pick<DriveInput, 'accelerate' | 'brake'>;

type SampleLanding = (x: number, z: number, previousY: number, nextY: number) => GroundSample | undefined;

interface WheelSupport extends GroundSample {
  readonly load: number;
}

export interface SuspensionSupport extends GroundSample {
  readonly pitch: number;
  readonly roll: number;
  readonly unevenness: number;
  readonly bump: number;
  /** Front left, front right, rear left, rear right. A missing patch cannot supply tyre force. */
  readonly wheels: readonly (WheelSupport | undefined)[];
}

const PROFILES = {
  sports: { travel: 0.022, pitchSpring: 185, pitchDamping: 23, transfer: 1,
    airTrim: 2.8, shock: 0.85, recovery: 0.26, compressionResponse: 24 },
  truck: { travel: 0.043, pitchSpring: 135, pitchDamping: 20, transfer: 0.8,
    airTrim: 1.15, shock: 0.5, recovery: 0.14, compressionResponse: 19 },
  ordinary: { travel: 0.030, pitchSpring: 155, pitchDamping: 21, transfer: 0.9,
    airTrim: 0, shock: 0.75, recovery: 0.20, compressionResponse: 22 },
};
type Profile = typeof PROFILES.sports;

const GRAVITY = 8; // World units per second squared, independent of handling mass.
const MAX_CONTINUOUS_GRADE = 0.85;
const MIN_CREST_GRADE_LOSS = 0.32;
const MIN_FALL_AWAY_SPEED = 0.65;
const LOCAL_PROBE = 0.003;
const EPSILON = 1e-8;

function profileFor(archetype: CarId): Profile {
  return archetype === 'sports' || archetype === 'truck' ? PROFILES[archetype] : PROFILES.ordinary;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function ease(value: number, target: number, rate: number, dt: number): number {
  return target + (value - target) * Math.exp(-rate * dt);
}

function halfWheelbase(archetype: CarId): number {
  const { length, wheelbase } = CAR_ARCHETYPES[archetype];
  return (wheelbase ?? length * 0.6) / 2;
}

function wheelPositions(pose: Pose, pitch = 0, roll = 0) {
  const fore = halfWheelbase(pose.archetype);
  const side = CAR_ARCHETYPES[pose.archetype].width * 0.38;
  const sin = Math.sin(pose.heading);
  const cos = Math.cos(pose.heading);
  const sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
  const sinRoll = Math.sin(roll), cosRoll = Math.cos(roll);
  return [[fore, -side], [fore, side], [-fore, -side], [-fore, side]].map(([along, across]) => {
    const u = along! * cosPitch - across! * sinRoll * sinPitch;
    const v = across! * cosRoll;
    return { x: pose.x + u * sin + v * cos, z: pose.z - u * cos + v * sin,
      dy: along! * sinPitch + across! * sinRoll * cosPitch, along: along!, across: across! };
  });
}

function localGrade(sample: SampleGround, x: number, z: number, { y }: GroundSample, ux: number, uz: number) {
  const f = (sample(x + ux * LOCAL_PROBE, z + uz * LOCAL_PROBE, y).y - y) / LOCAL_PROBE;
  const b = (y - sample(x - ux * LOCAL_PROBE, z - uz * LOCAL_PROBE, y).y) / LOCAL_PROBE;
  if (Math.abs(f) <= MAX_CONTINUOUS_GRADE && Math.abs(b) <= MAX_CONTINUOUS_GRADE) return (f + b) / 2;
  if (Math.abs(b) <= MAX_CONTINUOUS_GRADE) return b;
  return Math.abs(f) <= MAX_CONTINUOUS_GRADE ? f : 0;
}

/** Fit the support plane on the entered deck. At an open edge the centre can
 * already be over empty space while the last wheels still carry the car. */
export function sampleSuspensionSupport(sample: SampleGround, pose: Pose, referenceY: number,
  centreReach = PAVEMENT_HEIGHT): SuspensionSupport {
  const { x, z, heading, archetype } = pose;
  const centre = sample(x, z, referenceY);
  const followsCentre = Math.abs(centre.y - referenceY) <= centreReach + EPSILON;
  const planeY = followsCentre ? centre.y : referenceY;
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const patches = wheelPositions(pose).map((wheel) => {
    const hit = sample(wheel.x, wheel.z, planeY);
    const range = MAX_CONTINUOUS_GRADE * Math.hypot(wheel.along, wheel.across) + PAVEMENT_HEIGHT;
    return Math.abs(hit.y - planeY) <= range ? { ...wheel, ...hit } : undefined;
  });
  const [fl, fr, rl, rr] = patches;
  const supported = patches.flatMap(patch => patch ? [patch] : []);
  const slope = (pairs: readonly (number | undefined)[], ux: number, uz: number) => {
    const slopes = pairs.filter(value => value !== undefined);
    if (slopes.length) return slopes.reduce((sum, value) => sum + value, 0) / slopes.length;
    return supported.reduce((sum, p) => sum + localGrade(sample, p.x, p.z, p, ux, uz), 0) / (supported.length || 1);
  };
  const difference = (a: typeof fl, b: typeof fl, axis: 'along' | 'across') =>
    a && b ? (a.y - b.y) / (a[axis] - b[axis]) : undefined;
  const foreGrade = slope([difference(fl, rl, 'along'), difference(fr, rr, 'along')], sin, -cos);
  const sideGrade = slope([difference(fr, fl, 'across'), difference(rr, rl, 'across')], cos, sin);
  const projectedY = (patch: NonNullable<typeof fl>) => patch.y - foreGrade * patch.along - sideGrade * patch.across;
  const y = followsCentre ? centre.y
    : supported.length ? supported.reduce((sum, p) => sum + projectedY(p), 0) / supported.length : referenceY;
  const surface = followsCentre ? centre.surface : supported[0]?.surface ?? centre.surface;
  const mean = supported.reduce((sum, p) => sum + p.y - y, 0) / (supported.length || 1);
  const twist = fl && fr && rl && rr ? Math.abs(fl.y + rr.y - fr.y - rl.y) / 4 : 0;
  const travel = profileFor(archetype).travel;
  const high = Math.max(y, ...supported.map(projectedY));
  const wheels = patches.map(p => {
    if (!p) return undefined;
    // The highest patch carries load first; a wheel dangling beyond its usable
    // travel contributes nothing. Small differences fade rather than toggling grip.
    const load = 1 - clamp((high - projectedY(p) - PAVEMENT_HEIGHT) / (2 * travel), 0, 1);
    return load > 0 ? { y: p.y, surface: p.surface, load } : undefined;
  });
  return { y, surface, wheels, pitch: Math.atan(foreGrade), roll: Math.atan(sideGrade),
    unevenness: Math.abs(mean) + twist, bump: Math.max(0, mean + twist) };
}

/** Common suspension multiplier, before the tyre budget apportions local patch loads. */
export function suspensionLoad(car: SuspensionCar, support: SuspensionSupport): number {
  if (!car.grounded) return 0;
  const profile = profileFor(car.archetype);
  const normalLoad = Math.cos(support.pitch) * Math.cos(support.roll);
  const contact = 1 - 0.24 * clamp(support.unevenness / profile.travel, 0, 1);
  return normalLoad * contact * (1 - 0.65 * clamp(car.landingLoad, 0, 1));
}

export function suspensionTraction(car: SuspensionCar, support: SuspensionSupport): number {
  return suspensionLoad(car, support) * support.wheels.reduce((sum, patch) => sum + (patch?.load ?? 0), 0) / 4;
}

function compressionForLoad(profile: Profile, load: number): number {
  return profile.travel * load / (1 + load);
}

/** Compare incoming road velocity with the receding road at a convex crest.
 * Continuous shallow grades remain followable; vertical edges use last-wheel
 * departure instead. Speed alone, or the identity of a piece, cannot launch. */
function crestVelocity(previous: SuspensionCar, next: PlanarMotion, ground: SuspensionSupport,
  sample: SampleGround, dt: number): number | undefined {
  const dx = next.x - previous.x, dz = next.z - previous.z;
  const distance = Math.hypot(dx, dz);
  if (distance < EPSILON) return;
  const ux = dx / distance, uz = dz / distance;
  const speed = Math.min(distance / dt, next.velocityX * ux + next.velocityZ * uz);
  if (speed * 2 * MAX_CONTINUOUS_GRADE < MIN_FALL_AWAY_SPEED) return;
  const span = halfWheelbase(previous.archetype);
  const back = sample(previous.x - ux * span, previous.z - uz * span, previous.y).y;
  const ahead = sample(next.x + ux * span, next.z + uz * span, ground.y).y;
  const incoming = (previous.y - back) / span;
  const outgoing = (ahead - ground.y) / span;
  const crossing = (ground.y - previous.y) / distance;
  if (Math.abs(incoming) > MAX_CONTINUOUS_GRADE || Math.abs(outgoing) > MAX_CONTINUOUS_GRADE
    || incoming - outgoing < MIN_CREST_GRADE_LOSS) return;
  if (crossing < outgoing - EPSILON || crossing > incoming + EPSILON
    || speed * (incoming - crossing) < MIN_FALL_AWAY_SPEED) return;
  const vy = speed * incoming;
  if (previous.y + (vy - GRAVITY * dt / 2) * dt <= ground.y + EPSILON) return;
  return vy;
}

function edgeVelocity(previous: SuspensionCar, next: PlanarMotion, sample: SampleGround, dt: number) {
  const dx = next.x - previous.x, dz = next.z - previous.z;
  const distance = Math.hypot(dx, dz);
  if (distance < EPSILON) return 0;
  const ux = dx / distance, uz = dz / distance;
  const support = sampleSuspensionSupport(sample, previous, previous.y);
  const sin = Math.sin(previous.heading), cos = Math.cos(previous.heading);
  // Use the last supporting plane's tangent, not the height of the deck below.
  const grade = (ux * sin - uz * cos) * Math.tan(support.pitch) + (ux * cos + uz * sin) * Math.tan(support.roll);
  const approach = Math.max(0, Math.min(distance / dt, next.velocityX * ux + next.velocityZ * uz));
  // Use the vertical component of travel along the departure tangent.
  return approach * grade / Math.hypot(1, grade);
}

function landingSupport(previous: SuspensionCar, next: PlanarMotion, air: VerticalStep,
  sample: SampleGround, sampleLanding?: SampleLanding) {
  if (Math.cos(air.pitch) * Math.cos(air.roll) <= 0) return;
  const before = wheelPositions(previous, previous.pitch, previous.roll);
  const after = wheelPositions(next, air.pitch, air.roll);
  let first: { time: number; hit: GroundSample } | undefined;
  for (const [i, wheel] of after.entries()) {
    const old = before[i]!;
    const bottom = air.y + wheel.dy;
    const priorBottom = previous.y + old.dy;
    const priorGround = sample(old.x, old.z, priorBottom);
    const hit = sampleLanding?.(wheel.x, wheel.z, priorBottom, bottom)
      ?? sample(wheel.x, wheel.z, priorBottom);
    // Allow a rising slope to meet a moving wheel, but never climb to an overhead deck.
    const distance = Math.hypot(wheel.x - old.x, wheel.z - old.z);
    const continuous = priorBottom >= priorGround.y - EPSILON
      && Math.abs(hit.y - priorGround.y) <= MAX_CONTINUOUS_GRADE * distance + EPSILON;
    if (bottom > hit.y + EPSILON || (priorBottom < hit.y - EPSILON && !continuous)) continue;
    const oldGap = Math.max(0, priorBottom - (continuous ? priorGround.y : hit.y));
    const time = oldGap / Math.max(EPSILON, oldGap + hit.y - bottom);
    if (!first || time < first.time) first = { time, hit };
  }
  if (!first) return;
  return sampleSuspensionSupport(sample, next, first.hit.y,
    PAVEMENT_HEIGHT + MAX_CONTINUOUS_GRADE * Math.hypot(halfWheelbase(next.archetype), CAR_ARCHETYPES[next.archetype].width * 0.38));
}

/** Pure preview/commit from the previous tick and the accepted planar motion. */
export function stepSuspension(previous: SuspensionCar, next: PlanarMotion, input: Pedals,
  sample: SampleGround, dt: number, options: { sampleLanding?: SampleLanding } = {}): VerticalStep {
  const profile = profileFor(previous.archetype);
  const { heading, velocityX, velocityZ } = next;
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const distance = Math.hypot(next.x - previous.x, next.z - previous.z);
  const load = previous.landingLoad * Math.exp(-dt / profile.recovery);
  const landingLoad = load < 1e-4 ? 0 : load;
  const ground = previous.grounded ? sampleSuspensionSupport(sample, next, previous.y,
    PAVEMENT_HEIGHT + MAX_CONTINUOUS_GRADE * distance) : undefined;
  const initialVy = ground ? ground.wheels.some(Boolean)
    ? crestVelocity(previous, next, ground, sample, dt) : edgeVelocity(previous, next, sample, dt) : previous.vy;
  if (initialVy !== undefined) {
    const vy = initialVy - GRAVITY * dt;
    const y = previous.y + (initialVy + vy) * dt / 2;
    const trim = previous.grounded ? 0 : (Number(input.accelerate) - Number(input.brake)) * profile.airTrim;
    const rate = previous.grounded ? clamp(previous.pitchRate, -0.65, 0.65) : previous.pitchRate;
    const pitchRate = ease(rate, trim, 2, dt);
    const angle = previous.pitch + (rate + pitchRate) * dt / 2;
    const pitch = clamp(angle, -0.85, 0.85);
    const rollRate = ease(previous.rollRate ?? 0, 0, 4, dt);
    const roll = previous.roll + ((previous.rollRate ?? 0) + rollRate) * dt / 2;
    const air: VerticalStep = { y, vy, pitch, pitchRate: pitch === angle ? pitchRate : 0, roll,
      ...(rollRate ? { rollRate } : {}), landingLoad, grounded: false, surface: previous.surface,
      compression: ease(previous.compression, 0, 14, dt) };
    const landing = !previous.grounded && vy <= 0 && landingSupport(previous, next, air, sample, options.sampleLanding);
    if (!landing) return air;
    const surfaceVy = (velocityX * sin - velocityZ * cos) * Math.tan(landing.pitch)
      + (velocityX * cos + velocityZ * sin) * Math.tan(landing.roll);
    const closing = Math.max(0, surfaceVy - vy) * Math.cos(landing.pitch) * Math.cos(landing.roll);
    const speed = Math.hypot(velocityX, velocityZ);
    const sideways = speed < EPSILON ? 0 : clamp(1 - (velocityX * sin - velocityZ * cos) / speed, 0, 1);
    const mismatch = 2.5 * Math.abs(pitch - landing.pitch) + 0.8 * Math.abs(roll - landing.roll) + sideways;
    const shock = closing * (0.6 + mismatch) + 0.24 * mismatch;
    return { ...air, y: landing.y, surface: landing.surface, grounded: true, vy: 0, pitchRate: air.pitchRate * 0.2,
      compression: Math.max(previous.compression, compressionForLoad(profile, 1.8 * closing + mismatch)),
      landingLoad: Math.max(landingLoad, -Math.expm1(-profile.shock * shock)) };
  }

  const support = ground!;
  const ax = (velocityX - previous.velocityX) / dt;
  const az = (velocityZ - previous.velocityZ) / dt;
  const pitchTarget = support.pitch + profile.transfer * clamp((ax * sin - az * cos) * 0.018, -0.135, 0.135);
  const rollTarget = support.roll + profile.transfer * clamp((ax * cos + az * sin) * 0.018, -0.14, 0.14);
  const pitchRate = (previous.pitchRate + (pitchTarget - previous.pitch) * profile.pitchSpring * dt)
    * Math.exp(-profile.pitchDamping * dt);
  const rollRate = ((previous.rollRate ?? 0) + (rollTarget - previous.roll) * profile.pitchSpring * dt)
    * Math.exp(-profile.pitchDamping * dt);
  return { y: support.y, surface: support.surface, vy: 0, grounded: true, pitch: previous.pitch + pitchRate * dt,
    pitchRate, roll: previous.roll + rollRate * dt,
    ...(rollRate || previous.rollRate !== undefined ? { rollRate } : {}), landingLoad,
    compression: ease(previous.compression, compressionForLoad(profile, support.bump / profile.travel),
      profile.compressionResponse, dt) };
}
