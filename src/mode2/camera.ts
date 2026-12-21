import { ROAD_SURFACE_Y, type WorldPoint3D } from '../city/index.js';
import { worldUnits } from '../city/scale.js';
import type { RaceCar } from './race.js';
import type { HeightOffset } from './surfaces.js';

/** Fixed eye height and close horizontal distance behind the car, in world units. */
export const CAMERA_HEIGHT_ABOVE_ROAD = worldUnits(4.25);
export const CAMERA_BACK_DISTANCE = worldUnits(9.2);
/** Aim near roof height to keep the car below center and leave street ahead in view. */
export const CAMERA_AIM_HEIGHT_ABOVE_ROAD = worldUnits(1.8);
/** Additional horizontal distance behind the car at full forward-speed framing. */
export const CAMERA_MAX_PULLBACK = worldUnits(2.7);
/** Close and full-speed vertical fields of view, in degrees. */
export const CAMERA_CLOSE_FOV = 48;
export const CAMERA_FAST_FOV = 56;
export const CAMERA_YAW_DAMPING = 7.5;
export const CAMERA_LOOK_AHEAD_DAMPING = 5.5;
export const CAMERA_LOOK_AHEAD_PER_SPEED = 0.2;
export const CAMERA_MAX_LOOK_AHEAD = 0.64;

const TAU = Math.PI * 2;
const CAMERA_FULL_TRAVEL_SPEED = 1.3; // Longitudinal world units per second.
const CAMERA_FULL_FRAMING_SPEED = 2.8; // Forward world units per second for full pullback and widening.
const CAMERA_FRAMING_DAMPING = 5; // Exponential response rate per second, shared by distance and FOV.
const CAMERA_CLIMB_SAMPLE_DISTANCE = worldUnits(5);
const CAMERA_FULL_CLIMB_GRADE = 0.35;
const CAMERA_CLIMB_FADE_SPEED = 0.6; // Forward world units per second.
const CAMERA_MAX_CLIMB_AIM_LIFT = worldUnits(0.32);
const CAMERA_MAX_CLIMB_FOV_GAIN = 4;

export interface FollowCameraState {
  /** Smoothed camera heading in radians (`[-Math.PI, Math.PI)`), where `0` faces North (`-Z`) and `+Math.PI / 2` faces East (`+X`). */
  readonly yaw: number;
  /** Smoothed forward look-ahead distance in world units (`>= 0`). */
  readonly lookAhead: number;
  /** Smoothed blend from close framing (0) to full-speed framing (1). */
  readonly speedFraming: number;
}

export interface FollowCameraPose {
  readonly position: WorldPoint3D;
  readonly target: WorldPoint3D;
  /** Vertical field of view in degrees, matching Three.js PerspectiveCamera.fov. */
  readonly fov: number;
}

function cleanZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function normalizeAngle(angleRadians: number): number {
  const wrapped = ((angleRadians + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return cleanZero(wrapped);
}

export function shortestAngleDelta(fromRadians: number, toRadians: number): number {
  return normalizeAngle(toRadians - fromRadians);
}

export function computeTargetLookAhead(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return Math.min(CAMERA_MAX_LOOK_AHEAD, speed * CAMERA_LOOK_AHEAD_PER_SPEED);
}

export function createFollowCameraState(car: Pick<RaceCar, 'heading'>): FollowCameraState {
  return {
    yaw: normalizeAngle(car.heading),
    lookAhead: 0,
    speedFraming: 0,
  };
}

type CameraMotion = Pick<RaceCar, 'heading' | 'speed' | 'velocityX' | 'velocityZ'>;

function targetFollowYaw(car: CameraMotion): number {
  if (car.speed <= 0) return car.heading;
  // Fade by signed longitudinal speed, not total speed: a fast sideways slide
  // near zero forward speed should still leave the camera pointing along the nose.
  const t = Math.min(1, car.speed / CAMERA_FULL_TRAVEL_SPEED);
  const travelWeight = smoothstep(t);
  const travelYaw = Math.atan2(car.velocityX, -car.velocityZ);
  return car.heading + shortestAngleDelta(car.heading, travelYaw) * travelWeight;
}

export function stepFollowCamera(
  state: FollowCameraState,
  car: CameraMotion,
  elapsedSeconds: number,
): FollowCameraState {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) {
    return state;
  }
  const yawAlpha = 1 - Math.exp(-CAMERA_YAW_DAMPING * elapsedSeconds);
  const lookAheadAlpha = 1 - Math.exp(-CAMERA_LOOK_AHEAD_DAMPING * elapsedSeconds);
  const yaw = normalizeAngle(state.yaw + shortestAngleDelta(state.yaw, targetFollowYaw(car)) * yawAlpha);
  const targetLookAhead = computeTargetLookAhead(car.speed);
  const lookAhead = cleanZero(
    Math.max(0, state.lookAhead + (targetLookAhead - state.lookAhead) * lookAheadAlpha),
  );
  const framingAlpha = 1 - Math.exp(-CAMERA_FRAMING_DAMPING * elapsedSeconds);
  const targetFraming = Number.isFinite(car.speed)
    ? Math.max(0, Math.min(1, car.speed / CAMERA_FULL_FRAMING_SPEED))
    : 0;
  const speedFraming = state.speedFraming + (targetFraming - state.speedFraming) * framingAlpha;
  return { yaw, lookAhead, speedFraming };
}

export function getFollowCameraPose(
  state: FollowCameraState,
  car: Pick<RaceCar, 'x' | 'z'>,
  surfaceY: number = ROAD_SURFACE_Y,
): FollowCameraPose {
  const forwardX = Math.sin(state.yaw);
  const forwardZ = -Math.cos(state.yaw);
  // Measure pullback from the car, not the aim point: look-ahead must not dolly the eye forward.
  const backDistance = CAMERA_BACK_DISTANCE + CAMERA_MAX_PULLBACK * state.speedFraming;
  return {
    position: {
      x: cleanZero(car.x - forwardX * backDistance),
      y: cleanZero(surfaceY + CAMERA_HEIGHT_ABOVE_ROAD),
      z: cleanZero(car.z - forwardZ * backDistance),
    },
    target: {
      x: cleanZero(car.x + forwardX * state.lookAhead),
      y: cleanZero(surfaceY + CAMERA_AIM_HEIGHT_ABOVE_ROAD),
      z: cleanZero(car.z + forwardZ * state.lookAhead),
    },
    fov: CAMERA_CLOSE_FOV + (CAMERA_FAST_FOV - CAMERA_CLOSE_FOV) * state.speedFraming,
  };
}

/** Compose the followed car's own impact after calculating ordinary chase framing. */
export function getRaceCameraPose(
  state: FollowCameraState,
  car: Pick<RaceCar, 'x' | 'y' | 'z' | 'impact'>,
  terrainOffset?: HeightOffset,
  roadOffset: HeightOffset | undefined = terrainOffset,
): FollowCameraPose {
  const { position, target, fov } = getFollowCameraPose(state, car, car.y);
  // Keep the eye above a crest behind the car, including when descending at speed.
  let eyeLift = 0;
  let climbFraming = 0;
  if (terrainOffset) {
    const ground = Math.max(car.y, terrainOffset(car.x, car.z));
    const dx = (position.x - car.x) / 4;
    const dz = (position.z - car.z) / 4;
    for (const t of [1, 2, 3, 4]) {
      const behind = terrainOffset(car.x + dx * t, car.z + dz * t);
      eyeLift = Math.max(eyeLift, behind - ground);
    }
    const lowSpeedWeight = 1 - smoothstep(Math.min(1,
      state.speedFraming * CAMERA_FULL_FRAMING_SPEED / CAMERA_CLIMB_FADE_SPEED));
    if (roadOffset && lowSpeedWeight > 0) {
      const deck = roadOffset(car.x, car.z, car.y);
      const sampleX = Math.sin(state.yaw) * CAMERA_CLIMB_SAMPLE_DISTANCE;
      const sampleZ = -Math.cos(state.yaw) * CAMERA_CLIMB_SAMPLE_DISTANCE;
      const behind = roadOffset(car.x - sampleX, car.z - sampleZ, car.y);
      const ahead = roadOffset(car.x + sampleX, car.z + sampleZ, car.y);
      // Require a rise on both sides to distinguish a climb from a height step and
      // blend gradually where the sampling window straddles a slope join.
      const rise = Math.max(0, Math.min(deck - behind, ahead - deck));
      const gradeWeight = smoothstep(Math.min(1, rise / (CAMERA_CLIMB_SAMPLE_DISTANCE * CAMERA_FULL_CLIMB_GRADE)));
      // Speed already pulls back and leads the car. Extra climb framing is for the close view.
      climbFraming = gradeWeight * lowSpeedWeight;
    }
  }
  const kick = car.impact ** 2;
  return {
    position: {
      x: position.x - Math.sin(state.yaw) * 0.055 * kick,
      y: position.y + eyeLift + 0.035 * kick,
      z: position.z + Math.cos(state.yaw) * 0.055 * kick,
    },
    target: { ...target, y: target.y + CAMERA_MAX_CLIMB_AIM_LIFT * climbFraming - 0.019 * kick },
    fov: fov + CAMERA_MAX_CLIMB_FOV_GAIN * climbFraming,
  };
}
