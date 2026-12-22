import type { GroundDrivetrain } from './handling.js';

export type ForwardGear = 1 | 2 | 3 | 4 | 5 | 6;

const PULL = [1.09, 1.10, 1.09, 1.03, 0.92, 0.81] as const;
const ENGINE_BRAKE = [1.16, 1.04, 0.93, 0.83, 0.74, 0.66] as const;

export function automaticDrive(profile: GroundDrivetrain, previous: ForwardGear, speed: number, topSpeed: number) {
  const ratio = Math.max(0, speed / topSpeed);
  let gear = previous - 1;
  // Separate up/down thresholds keep a held speed near a shift from hunting.
  while (gear < profile.shiftPoints.length && ratio >= profile.shiftPoints[gear]!) gear++;
  while (gear > 0 && ratio < profile.shiftPoints[gear - 1]! - 0.04) gear--;
  const low = profile.shiftPoints[gear - 1] ?? 0;
  const high = profile.shiftPoints[gear] ?? 1;
  const revs = Math.max(0, Math.min(1, (ratio - low) / (high - low)));
  return { gear: (gear + 1) as ForwardGear,
    pull: PULL[gear]! * (1 - 0.10 * revs), engineBrake: ENGINE_BRAKE[gear]! * (0.90 + 0.20 * revs) };
}

function ramp(value: number, from: number, to: number) {
  return Math.max(0, Math.min(1, (value - from) / (to - from)));
}

interface SlideBalance {
  steering: number;
  sideSpeed: number;
  speed: number;
  fastForward: number;
}

/** Rear drive can keep the tail out while the front wheels guide a powered slide.
 * Blend out at centre, at firm corrective lock, and before a sideslip is established. */
function powerslideYaw(profile: GroundDrivetrain, { steering, sideSpeed, speed, fastForward }: SlideBalance) {
  if (!profile.powerslideYaw || steering * sideSpeed <= 0 || fastForward <= 0) return 0;
  const lock = Math.abs(steering);
  const balance = ramp(lock, 0.08, 0.25) * (1 - ramp(lock, 0.45, 0.54));
  const slip = ramp(Math.abs(sideSpeed) / speed, 0.07, 0.115);
  return -Math.sign(sideSpeed) * profile.powerslideYaw * balance * slip * fastForward;
}

/** An arcade two-axle traction budget. Load moves rearward under drive or uphill,
 * and forward under braking. Each axle can spend only its own share of grip. */
export function tyreBudget(profile: GroundDrivetrain, surfaceGrip: number, grade: number,
  contact: number, throttle: number, braking: boolean, poweredCornerLoad: number,
  slide?: SlideBalance) {
  const grip = surfaceGrip * contact;
  const transfer = profile.loadTransfer * (throttle + grade);
  const rear = profile.staticRearLoad + transfer;
  const frontCapacity = (1 - rear) * grip;
  const rearCapacity = rear * grip;
  const rearRelease = profile.powerOversteer * poweredCornerLoad;
  const poweredRear = rearCapacity * (1 - rearRelease);
  const frontDrive = 1 - profile.rearBias;
  return {
    pull: Math.min(profile.rearBias, poweredRear * 2.2) + Math.min(frontDrive, frontCapacity * 2.2),
    // Brakes act on both axles and favour the front under deceleration.
    braking: Math.min(0.65, frontCapacity * 1.65) + Math.min(0.35, rearCapacity * 1.65),
    // Unloading the rear on the brakes helps turn-in without using the handbrake.
    lateralGrip: grip * (1 - rearRelease - (braking ? 0.5 * Math.max(0, -transfer) : 0)),
    slideYaw: slide ? grip * powerslideYaw(profile, slide) : 0,
  };
}
