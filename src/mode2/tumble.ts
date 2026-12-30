import { CAR_ARCHETYPES } from './cars.js';
import { clearsRecoveryPose, type CarBody } from './collision.js';
import { carVolume, vertices, Y } from './contactGeometry.js';
import type { RaceCar, DrivingCourse } from './race.js';
import type { GroundSample } from './surfaces.js';

type ReachedSurface = GroundSample & { readonly x: number; readonly z: number };

const GRAVITY = 8;
const OVERTURN_RATE = 6;
const RECOVERY_SECONDS = 0.65;
const CONTACT_SLOP = 0.001;
const SETTLED_SPEED = 0.18;

type TumbleMotion = Pick<RaceCar, 'y' | 'vy' | 'pitch' | 'roll' | 'pitchRate' | 'rollRate' | 'grounded'>;

/** Predict the attitude used by the same tick's body contacts, without committing it. */
export function predictTumble(previous: RaceCar, dt: number): TumbleMotion {
  const pitch = previous.pitch + previous.pitchRate * dt;
  const roll = previous.roll + (previous.rollRate ?? 0) * dt;
  const halfHeight = CAR_ARCHETYPES[previous.archetype].height / 2;
  // The wheel-plane origin moves as the chassis pitches/rolls around its centre.
  const originShift = halfHeight * (upY(previous.pitch, previous.roll) - upY(pitch, roll));
  return { y: previous.y + (previous.vy - GRAVITY * dt / 2) * dt + originShift,
    vy: previous.vy - GRAVITY * dt, pitch, roll, pitchRate: previous.pitchRate,
    rollRate: previous.rollRate ?? 0, grounded: false };
}

const upY = (pitch: number, roll: number) => Math.cos(pitch) * Math.cos(roll);

function reached(course: DrivingCourse, x: number, z: number, upper: number, lower: number) {
  const ground = course.heightProfile.sampleLanding(x, z, upper + CONTACT_SLOP, lower - CONTACT_SLOP);
  return ground && ground.y <= upper + CONTACT_SLOP ? ground : undefined;
}

/** Test the moving hull against the first surfaces its bottom can physically reach. */
function surfaceContact(previous: RaceCar, next: CarBody, motion: TumbleMotion, course: DrivingCourse) {
  const before = carVolume(previous);
  const after = carVolume({ ...next, ...motion });
  const old = vertices(before), proposed = vertices(after);
  // Corner probes catch tilted roof/edge touches; the centre catches convex terrain under the hull.
  old.push({ x: before.center.x, y: before.span(Y)[0], z: before.center.z });
  proposed.push({ x: after.center.x, y: after.span(Y)[0], z: after.center.z });
  let depth = -CONTACT_SLOP;
  let ground: ReachedSurface | undefined;
  for (const [i, point] of proposed.entries()) {
    const from = old[i]!;
    if (point.y > from.y + CONTACT_SLOP) continue;
    const hit = reached(course, point.x, point.z, from.y, point.y);
    if (hit && hit.y - point.y > depth) {
      ground = { ...hit, x: point.x, z: point.z };
      depth = hit.y - point.y;
    }
  }
  return ground && { ground, depth: Math.max(0, depth) };
}

function recoveryPose(course: DrivingCourse, car: CarBody, ground: ReachedSurface) {
  const { width, length, wheelbase } = CAR_ARCHETYPES[car.archetype];
  const fore = (wheelbase ?? length * 0.6) / 2;
  const side = width * 0.38;
  const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
  const gradeLimit = 0.85;
  function sameSurface(x: number, z: number) {
    // Trace short, continuous support from the real hull touch point. This
    // admits a slope but cannot switch to an overhead deck or cross a void.
    const dx = x - ground.x, dz = z - ground.z;
    const rise = 0.004 + Math.hypot(dx, dz) * gradeLimit / 4;
    let support: GroundSample = ground;
    for (let i = 1; i <= 4; i++) {
      const sample = reached(course, ground.x + i * dx / 4, ground.z + i * dz / 4,
        support.y + rise, support.y - rise);
      if (!sample) return;
      support = sample;
    }
    return support;
  }
  function candidate(x: number, z: number) {
    const support = sameSurface(x, z);
    if (!support) return;
    const wheel = (a: number, b: number) => {
      const groundAtWheel = course.sampleGround(x + a * sin + b * cos, z - a * cos + b * sin, support.y);
      return Math.abs(groundAtWheel.y - support.y) <= Math.hypot(a, b) * gradeLimit + CONTACT_SLOP
        ? groundAtWheel.y : undefined;
    };
    const fl = wheel(fore, -side), fr = wheel(fore, side), rl = wheel(-fore, -side), rr = wheel(-fore, side);
    if (fl === undefined || fr === undefined || rl === undefined || rr === undefined) return;
    const pitch = Math.atan2(fl + fr - rl - rr, 4 * fore);
    const roll = Math.atan2(fr + rr - fl - rl, 4 * side);
    const pose = { x, z, y: support.y, pitch, roll, grounded: true } as const;
    if (clearsRecoveryPose(course, car, { ...car, ...pose })) return { ...pose, surface: support.surface };
  }
  const inPlace = candidate(car.x, car.z);
  if (inPlace) return inPlace;
  // Make room for the upright footprint near a wall/board edge. Never move
  // farther than half a body width or to a different vertical support.
  for (const radius of [width / 4, width / 2]) {
    for (let i = 0; i < 8; i++) {
      const angle = car.heading + i * Math.PI / 4;
      const dx = radius * Math.cos(angle), dz = radius * Math.sin(angle);
      const pose = candidate(car.x + dx, car.z + dz);
      if (pose) return pose;
    }
  }
}

/** Commit overturn/recovery on the contact solver's accepted path, without touching race progress. */
export function stepTumble(previous: RaceCar, next: CarBody, course: DrivingCourse, dt: number): Partial<RaceCar> | undefined {
  const vertical = next.verticalContact;
  const pitchRate = next.pitchRate ?? previous.pitchRate;
  const rollRate = next.rollRate ?? previous.rollRate ?? 0;
  if (previous.tumbleSeconds === undefined) {
    const impulse = Math.hypot(pitchRate - previous.pitchRate, rollRate - (previous.rollRate ?? 0));
    const overturned = upY(vertical?.pitch ?? previous.pitch, vertical?.roll ?? previous.roll) < 0.35;
    if (!overturned && impulse < OVERTURN_RATE) {
      return vertical && { ...vertical, grounded: false, pitchRate, rollRate, compression: 0 };
    }
    return { y: vertical?.y ?? next.y ?? previous.y, pitch: vertical?.pitch ?? previous.pitch,
      roll: vertical?.roll ?? previous.roll, pitchRate, rollRate, grounded: false, tumbleSeconds: 0,
      vy: vertical?.vy ?? (previous.grounded ? Math.min(1.05, 0.25 + 0.055 * impulse) : previous.vy),
      compression: 0, landingLoad: 0 };
  }

  const motion = { ...predictTumble(previous, dt), ...vertical };
  const contact = surfaceContact(previous, next, motion, course);
  const time = previous.tumbleSeconds + dt;
  if (!contact) return { ...motion, tumbleSeconds: time, pitchRate, rollRate, compression: 0 };

  const drag = Math.exp(-8 * dt);
  const velocityX = next.velocityX * drag, velocityZ = next.velocityZ * drag;
  const rebound = motion.vy < -0.5 ? -motion.vy * 0.16 : 0;
  const angularDrag = Math.exp(-6 * dt);
  if (time >= RECOVERY_SECONDS && rebound <= 0.08 && Math.hypot(velocityX, velocityZ) < SETTLED_SPEED
    && Math.hypot(pitchRate, rollRate) < 2) {
    const safe = recoveryPose(course, next, contact.ground);
    if (safe) return { ...safe, vy: 0, pitchRate: 0, rollRate: 0, angularVelocity: 0,
      velocityX: 0, velocityZ: 0, speed: 0, compression: 0, landingLoad: 0, tumbleSeconds: undefined };
  }
  return { ...motion, y: motion.y + contact.depth, vy: Math.max(motion.vy, rebound), tumbleSeconds: time,
    velocityX, velocityZ, angularVelocity: next.angularVelocity * angularDrag,
    pitchRate: pitchRate * angularDrag, rollRate: rollRate * angularDrag, compression: 0 };
}
