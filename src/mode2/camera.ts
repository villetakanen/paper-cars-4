import { ROAD_SURFACE_Y, type WorldPoint3D } from '../city/index.js';
import type { RaceCar } from './race.js';

export const CAMERA_HEIGHT_ABOVE_ROAD = 4.0;
export const CAMERA_BACK_DISTANCE = 2.4;
export const CAMERA_YAW_DAMPING = 7.5;
export const CAMERA_LOOK_AHEAD_DAMPING = 5.5;
export const CAMERA_LOOK_AHEAD_PER_SPEED = 0.2;
export const CAMERA_MAX_LOOK_AHEAD = 0.64;

const TAU = Math.PI * 2;
const CAMERA_FULL_TRAVEL_SPEED = 1.3; // Longitudinal world units per second.

export interface FollowCameraState {
  /** Smoothed camera heading in radians (`[-Math.PI, Math.PI)`), where `0` faces North (`-Z`) and `+Math.PI / 2` faces East (`+X`). */
  readonly yaw: number;
  /** Smoothed forward look-ahead distance in world units (`>= 0`). */
  readonly lookAhead: number;
}

export interface FollowCameraPose {
  readonly position: WorldPoint3D;
  readonly target: WorldPoint3D;
}

function cleanZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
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
  };
}

type CameraMotion = Pick<RaceCar, 'heading' | 'speed' | 'velocityX' | 'velocityZ'>;

function targetFollowYaw(car: CameraMotion): number {
  if (car.speed <= 0) return car.heading;
  // Fade by signed longitudinal speed, not total speed: a fast sideways slide
  // near zero forward speed should still leave the camera pointing along the nose.
  const t = Math.min(1, car.speed / CAMERA_FULL_TRAVEL_SPEED);
  const travelWeight = t * t * (3 - 2 * t);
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
  return { yaw, lookAhead };
}

export function getFollowCameraPose(
  state: FollowCameraState,
  car: Pick<RaceCar, 'x' | 'z'>,
  surfaceY: number = ROAD_SURFACE_Y,
): FollowCameraPose {
  const forwardX = Math.sin(state.yaw);
  const forwardZ = -Math.cos(state.yaw);
  const targetX = cleanZero(car.x + forwardX * state.lookAhead);
  const targetZ = cleanZero(car.z + forwardZ * state.lookAhead);
  return {
    position: {
      x: cleanZero(targetX - forwardX * CAMERA_BACK_DISTANCE),
      y: cleanZero(surfaceY + CAMERA_HEIGHT_ABOVE_ROAD),
      z: cleanZero(targetZ - forwardZ * CAMERA_BACK_DISTANCE),
    },
    target: {
      x: targetX,
      y: cleanZero(surfaceY),
      z: targetZ,
    },
  };
}
