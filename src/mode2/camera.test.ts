import { describe, expect, test } from 'vitest';
import { ROAD_SURFACE_Y } from '../city/index.js';
import {
  CAMERA_BACK_DISTANCE,
  CAMERA_HEIGHT_ABOVE_ROAD,
  CAMERA_MAX_LOOK_AHEAD,
  createFollowCameraState,
  getFollowCameraPose,
  shortestAngleDelta,
  stepFollowCamera,
} from './camera.js';

function motion(heading: number, speed: number, lateral = 0) {
  return {
    heading, speed,
    velocityX: speed * Math.sin(heading) + lateral * Math.cos(heading),
    velocityZ: -speed * Math.cos(heading) + lateral * Math.sin(heading),
  };
}

describe('Mode 2 follow camera math', () => {
  test('initializes behind each car heading at a high top-down angle', () => {
    const cases = [
      {
        label: 'north (-Z)',
        car: { x: 2, z: 5, heading: 0, speed: 0 },
        expectedPosition: { x: 2, y: ROAD_SURFACE_Y + CAMERA_HEIGHT_ABOVE_ROAD, z: 5 + CAMERA_BACK_DISTANCE },
      },
      {
        label: 'east (+X)',
        car: { x: -1, z: 3, heading: Math.PI / 2, speed: 0 },
        expectedPosition: { x: -1 - CAMERA_BACK_DISTANCE, y: ROAD_SURFACE_Y + CAMERA_HEIGHT_ABOVE_ROAD, z: 3 },
      },
      {
        label: 'south (+Z)',
        car: { x: 4, z: -2, heading: Math.PI, speed: 0 },
        expectedPosition: { x: 4, y: ROAD_SURFACE_Y + CAMERA_HEIGHT_ABOVE_ROAD, z: -2 - CAMERA_BACK_DISTANCE },
      },
      {
        label: 'west (-X)',
        car: { x: 0, z: 0, heading: -Math.PI / 2, speed: 0 },
        expectedPosition: { x: CAMERA_BACK_DISTANCE, y: ROAD_SURFACE_Y + CAMERA_HEIGHT_ABOVE_ROAD, z: 0 },
      },
    ];

    for (const { car, expectedPosition } of cases) {
      const state = createFollowCameraState(car);
      const pose = getFollowCameraPose(state, car);
      expect(state.lookAhead).toBe(0);
      expect(pose.target).toEqual({ x: car.x, y: ROAD_SURFACE_Y, z: car.z });
      expect(pose.position.x).toBeCloseTo(expectedPosition.x, 10);
      expect(pose.position.y).toBeCloseTo(expectedPosition.y, 10);
      expect(pose.position.z).toBeCloseTo(expectedPosition.z, 10);

      const horizontalDistance = Math.hypot(
        pose.target.x - pose.position.x,
        pose.target.z - pose.position.z,
      );
      const pitchDegrees = (Math.atan2(pose.position.y - pose.target.y, horizontalDistance) * 180) / Math.PI;
      expect(pitchDegrees).toBeGreaterThan(50);
      expect(pitchDegrees).toBeLessThan(80);
    }
  });

  test.each([1, -1])('takes the short arc when only travel crosses the wrap seam (direction %i)', (direction) => {
    const heading = direction * (Math.PI - 0.35);
    const targetTravel = -direction * (Math.PI - 0.12);
    const before = motion(heading, 2, 2 * Math.tan(direction * 0.23));
    const after = motion(heading, 2, 2 * Math.tan(direction * 0.47));
    let state = stepFollowCamera(createFollowCameraState(before), before, 2);
    expect(state.yaw).toBeCloseTo(direction * (Math.PI - 0.12), 5);

    let other = createFollowCameraState({ heading: 0 });
    let crossed = false;
    for (let i = 0; i < 60; i += 1) {
      const next = stepFollowCamera(state, after, 1 / 60);
      const step = direction * shortestAngleDelta(state.yaw, next.yaw);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.04);
      expect(Math.abs(next.yaw)).toBeGreaterThan(Math.PI - 0.13);
      crossed ||= Math.sign(next.yaw) !== Math.sign(state.yaw);
      state = next;
      other = stepFollowCamera(other, motion(0, 2), 1 / 60);
      expect(other.yaw).toBe(0);
    }
    expect(crossed).toBe(true);
    expect(shortestAngleDelta(state.yaw, targetTravel)).toBeCloseTo(0, 3);
  });

  test('settles toward sustained forward travel, leads along the view axis, then settles when aligned', () => {
    const heading = 0;
    const sliding = motion(heading, 2, -1.5);
    const travelYaw = Math.atan2(-1.5, 2);
    const initial = createFollowCameraState(sliding);
    expect(initial).toEqual({ yaw: heading, lookAhead: 0 });

    const first = stepFollowCamera(initial, sliding, 1 / 60);
    expect(first.yaw).toBeLessThan(heading);
    expect(first.yaw).toBeGreaterThan(travelYaw);
    const settled = stepFollowCamera(first, sliding, 1.5);
    expect(settled.yaw).toBeCloseTo(travelYaw, 3);
    expect(settled.lookAhead).toBeCloseTo(0.4, 3); // Forward speed is 2, total speed is 2.5.
    const { target } = getFollowCameraPose(settled, { x: 0, z: 0 });
    expect(Math.atan2(target.x, -target.z)).toBeCloseTo(settled.yaw, 10);

    const recovering = stepFollowCamera(settled, motion(heading, 2), 1 / 60);
    expect(recovering.yaw).toBeGreaterThan(settled.yaw);
    expect(recovering.yaw).toBeLessThan(heading);
    expect(stepFollowCamera(recovering, motion(heading, 2), 1.5).yaw).toBeCloseTo(heading, 3);
  });

  test('fades toward the nose as forward speed dwindles even with fast sideways motion', () => {
    const heading = 0.4;
    let state = stepFollowCamera(createFollowCameraState({ heading }), motion(heading, 1.5, 2), 1.5);
    expect(state.yaw - heading).toBeGreaterThan(0.8);
    for (const speed of [0.8, 0.5, 0.2, 0.01]) {
      const next = stepFollowCamera(state, motion(heading, speed, 2), 1.5);
      expect(next.yaw).toBeGreaterThan(heading);
      expect(next.yaw).toBeLessThan(state.yaw);
      state = next;
    }
    expect(state.yaw).toBeCloseTo(heading, 3);
    expect(state.lookAhead).toBeLessThan(0.003);
    // Tiny forward components on either side of zero must not chase noisy velocity bearings.
    for (const lateral of [2, -2, 0.0001, -0.0001]) {
      for (const speed of [0.0001, 0, -0.0001]) {
        state = stepFollowCamera(state, motion(heading, speed, lateral), 1 / 60);
        expect(state.yaw).toBeCloseTo(heading, 3);
      }
    }

    const stopped = stepFollowCamera(state, motion(heading, 0), 1.5);
    expect(stopped.yaw).toBeCloseTo(heading, 7);
    expect(stopped.lookAhead).toBeCloseTo(0, 5);
    const reversing = stepFollowCamera(stopped, motion(heading + 0.2, -1, 2), 1.5);
    expect(reversing.yaw).toBeCloseTo(heading + 0.2, 4);
    expect(reversing.lookAhead).toBeCloseTo(0, 7);
  });

  test('damping is frame-rate-independent and ignores non-positive or non-finite deltas', () => {
    const initial = createFollowCameraState({ heading: Math.PI - 0.15 });
    const car = motion(-Math.PI + 0.15, 2.5, 0.8);

    function runFor(totalSeconds: number, steps: number) {
      let state = initial;
      const dt = totalSeconds / steps;
      for (let i = 0; i < steps; i += 1) {
        state = stepFollowCamera(state, car, dt);
      }
      return state;
    }

    const at144Hz = runFor(1 / 3, 48);
    for (const steps of [10, 20, 1]) {
      const result = runFor(1 / 3, steps);
      expect(result.yaw).toBeCloseTo(at144Hz.yaw, 12);
      expect(result.lookAhead).toBeCloseTo(at144Hz.lookAhead, 12);
    }
    for (const dt of [0, -1 / 60, Number.NaN]) {
      expect(stepFollowCamera(at144Hz, motion(0, 3.2), dt)).toBe(at144Hz);
    }
  });

  test('shifts aim modestly ahead in proportion to forward speed, settles on stop, and does not flip in reverse', () => {
    const heading = Math.PI / 2; // Facing East (+X)
    let slowCam = createFollowCameraState({ heading });
    let fastCam = createFollowCameraState({ heading });

    for (let i = 0; i < 60; i += 1) {
      slowCam = stepFollowCamera(slowCam, motion(heading, 1.2), 1 / 60);
      fastCam = stepFollowCamera(fastCam, motion(heading, 2.4), 1 / 60);
    }

    expect(slowCam.lookAhead).toBeGreaterThan(0.15);
    expect(fastCam.lookAhead).toBeGreaterThan(slowCam.lookAhead);
    expect(fastCam.lookAhead / slowCam.lookAhead).toBeCloseTo(2, 2);
    expect(stepFollowCamera(fastCam, motion(heading, 5), 2).lookAhead).toBeCloseTo(CAMERA_MAX_LOOK_AHEAD, 5);

    const car = { x: 3, z: -1 };
    const fastPose = getFollowCameraPose(fastCam, car);
    expect(fastPose.target.x).toBeGreaterThan(car.x);
    expect(fastPose.target.z).toBeCloseTo(car.z, 10);
    // Camera eye remains behind the car while aiming ahead of it.
    expect(fastPose.position.x).toBeLessThan(car.x);

    // Slowing to a stop settles look-ahead back toward the car.
    let settling = fastCam;
    for (let i = 0; i < 45; i += 1) {
      settling = stepFollowCamera(settling, motion(heading, 0), 1 / 60);
    }
    expect(settling.lookAhead).toBeLessThan(0.05);

    // Reversing keeps settling toward zero look-ahead and does not flip camera orientation around.
    let reversing = settling;
    for (let i = 0; i < 60; i += 1) {
      reversing = stepFollowCamera(reversing, motion(heading, -1.3), 1 / 60);
    }
    expect(reversing.lookAhead).toBeGreaterThanOrEqual(0);
    expect(reversing.lookAhead).toBeLessThan(0.005);
    expect(reversing.yaw).toBeCloseTo(heading, 10);
    const reversePose = getFollowCameraPose(reversing, car);
    expect(reversePose.position.x).toBeLessThan(car.x);
    expect(reversePose.target.x).toBeCloseTo(car.x, 2);
  });
});
