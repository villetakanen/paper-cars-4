import { describe, expect, test } from 'vitest';
import { ROAD_SURFACE_Y } from '../city/index.js';
import {
  CAMERA_BACK_DISTANCE,
  CAMERA_HEIGHT_ABOVE_ROAD,
  CAMERA_MAX_LOOK_AHEAD,
  createFollowCameraState,
  getFollowCameraPose,
  normalizeAngle,
  shortestAngleDelta,
  stepFollowCamera,
} from './camera.js';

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

  test('smoothly follows across +/-pi and 2*pi wraparound along the shortest angular path', () => {
    // Clockwise across +pi -> -pi (both wrapped and unwrapped target representations)
    for (const targetHeading of [-Math.PI + 0.12, Math.PI + 0.12]) {
      let state = createFollowCameraState({ heading: Math.PI - 0.12 });
      let totalTravel = 0;
      for (let i = 0; i < 45; i += 1) {
        const next = stepFollowCamera(state, { heading: targetHeading, speed: 2 }, 1 / 60);
        const stepDelta = shortestAngleDelta(state.yaw, next.yaw);
        expect(stepDelta).toBeGreaterThanOrEqual(0);
        expect(stepDelta).toBeLessThan(0.25);
        // Camera stays near South (+/-pi) and never swings near North (0).
        expect(Math.abs(next.yaw)).toBeGreaterThan(Math.PI - 0.25);
        totalTravel += stepDelta;
        state = next;
      }
      expect(totalTravel).toBeLessThan(0.25);
      expect(Math.abs(shortestAngleDelta(state.yaw, targetHeading))).toBeLessThan(0.01);
    }

    // Counter-clockwise across -pi -> +pi
    let ccwState = createFollowCameraState({ heading: -Math.PI + 0.1 });
    for (let i = 0; i < 45; i += 1) {
      const next = stepFollowCamera(ccwState, { heading: Math.PI - 0.1, speed: 2 }, 1 / 60);
      const stepDelta = shortestAngleDelta(ccwState.yaw, next.yaw);
      expect(stepDelta).toBeLessThanOrEqual(0);
      expect(Math.abs(next.yaw)).toBeGreaterThan(Math.PI - 0.21);
      ccwState = next;
    }
    expect(Math.abs(shortestAngleDelta(ccwState.yaw, Math.PI - 0.1))).toBeLessThan(0.01);

    // Across 0 <-> 2*pi
    let tauState = createFollowCameraState({ heading: 0.08 });
    tauState = stepFollowCamera(tauState, { heading: Math.PI * 2 - 0.08, speed: 1.5 }, 0.05);
    expect(tauState.yaw).toBeLessThan(0.08);
    expect(tauState.yaw).toBeGreaterThan(-0.08);
  });

  test('damping is frame-rate-independent and ignores non-positive or non-finite deltas', () => {
    const initial = createFollowCameraState({ heading: Math.PI - 0.15 });
    const car = { heading: -Math.PI + 0.15, speed: 2.5 };

    function runFor(totalSeconds: number, steps: number) {
      let state = initial;
      const dt = totalSeconds / steps;
      for (let i = 0; i < steps; i += 1) {
        state = stepFollowCamera(state, car, dt);
      }
      return state;
    }

    const at120Hz = runFor(0.3, 36);
    const at60Hz = runFor(0.3, 18);
    const at30Hz = runFor(0.3, 9);
    const singleStep = runFor(0.3, 1);

    expect(at60Hz.yaw).toBeCloseTo(at120Hz.yaw, 12);
    expect(at30Hz.yaw).toBeCloseTo(at120Hz.yaw, 12);
    expect(singleStep.yaw).toBeCloseTo(at120Hz.yaw, 12);
    expect(at60Hz.lookAhead).toBeCloseTo(at120Hz.lookAhead, 12);
    expect(at30Hz.lookAhead).toBeCloseTo(at120Hz.lookAhead, 12);
    expect(singleStep.lookAhead).toBeCloseTo(at120Hz.lookAhead, 12);

    expect(stepFollowCamera(at60Hz, { heading: 0, speed: 3.2 }, 0)).toBe(at60Hz);
    expect(stepFollowCamera(at60Hz, { heading: 0, speed: 3.2 }, -1 / 60)).toBe(at60Hz);
    expect(stepFollowCamera(at60Hz, { heading: 0, speed: 3.2 }, Number.NaN)).toBe(at60Hz);
  });

  test('shifts aim modestly ahead in proportion to forward speed, settles on stop, and does not flip in reverse', () => {
    const heading = Math.PI / 2; // Facing East (+X)
    let slowCam = createFollowCameraState({ heading });
    let fastCam = createFollowCameraState({ heading });

    for (let i = 0; i < 60; i += 1) {
      slowCam = stepFollowCamera(slowCam, { heading, speed: 1.2 }, 1 / 60);
      fastCam = stepFollowCamera(fastCam, { heading, speed: 2.4 }, 1 / 60);
    }

    expect(slowCam.lookAhead).toBeGreaterThan(0.15);
    expect(fastCam.lookAhead).toBeGreaterThan(slowCam.lookAhead);
    expect(fastCam.lookAhead / slowCam.lookAhead).toBeCloseTo(2, 2);
    expect(fastCam.lookAhead).toBeLessThanOrEqual(CAMERA_MAX_LOOK_AHEAD);

    const car = { x: 3, z: -1 };
    const fastPose = getFollowCameraPose(fastCam, car);
    expect(fastPose.target.x).toBeGreaterThan(car.x);
    expect(fastPose.target.z).toBeCloseTo(car.z, 10);
    // Camera eye remains behind the car while aiming ahead of it.
    expect(fastPose.position.x).toBeLessThan(car.x);

    // Slowing to a stop settles look-ahead back toward the car.
    let settling = fastCam;
    for (let i = 0; i < 45; i += 1) {
      settling = stepFollowCamera(settling, { heading, speed: 0 }, 1 / 60);
    }
    expect(settling.lookAhead).toBeLessThan(0.05);

    // Reversing keeps settling toward zero look-ahead and does not flip camera orientation around.
    let reversing = settling;
    for (let i = 0; i < 60; i += 1) {
      reversing = stepFollowCamera(reversing, { heading, speed: -1.3 }, 1 / 60);
    }
    expect(reversing.lookAhead).toBeGreaterThanOrEqual(0);
    expect(reversing.lookAhead).toBeLessThan(0.005);
    expect(normalizeAngle(reversing.yaw)).toBeCloseTo(heading, 10);
    const reversePose = getFollowCameraPose(reversing, car);
    expect(reversePose.position.x).toBeLessThan(car.x);
    expect(reversePose.target.x).toBeCloseTo(car.x, 2);
  });
});
