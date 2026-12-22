import { Mesh, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { createStarterCity, ROAD_SURFACE_Y } from '../city/index.js';
import { rotateLocalPointXZ } from '../city/footprints.js';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { createCityTerrain } from '../render/cityTerrain.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow } from '../render/graphicStyle.js';
import {
  CAMERA_AIM_HEIGHT_ABOVE_ROAD,
  CAMERA_BACK_DISTANCE,
  CAMERA_CLOSE_FOV,
  CAMERA_FAST_FOV,
  CAMERA_HEIGHT_ABOVE_ROAD,
  CAMERA_MAX_LOOK_AHEAD,
  CAMERA_MAX_PULLBACK,
  createFollowCameraState,
  getFollowCameraPose,
  getRaceCameraPose,
  shortestAngleDelta,
  stepFollowCamera,
} from './camera.js';
import { createCarGrounding } from './carGrounding.js';
import { createCarModel } from './carModel.js';
import { createRaceState, prepareRaceCourse } from './race.js';

function motion(heading: number, speed: number, lateral = 0) {
  return {
    heading, speed,
    velocityX: speed * Math.sin(heading) + lateral * Math.cos(heading),
    velocityZ: -speed * Math.cos(heading) + lateral * Math.sin(heading),
  };
}

describe('Mode 2 follow camera math', () => {
  test('keeps the starter climb and cut in view in both directions', () => {
    const city = createStarterCity();
    const profile = createHeightProfile(city);
    const terrain = createCityTerrain(city, profile);
    const bend = city.blocks.find(({ x, z, pieceId }) => x === -12 && z === 1 && pieceId === 'road-curve')!;
    expect(profile.cutRoads.has(bend)).toBe(true);
    function cut(arc: number) {
      const local = rotateLocalPointXZ({ x: -0.5 + 1.5 * Math.sin(arc), z: 1.5 - 1.5 * Math.cos(arc) }, bend.rotation);
      return { x: bend.x + local.x, z: bend.z + local.z, y: 3 * HEIGHT_STEP };
    }
    function climb(x: number) {
      return { x, z: -3, y: profile.offset(x, -3) };
    }
    terrain.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(48, 0.8, 0.1, 80);
    const raycaster = new Raycaster();
    try {
      for (const [path, from, to, step] of [[cut, 0.25, 1.25, 0.125], [climb, -8, -4.75, 0.25]] as const) {
        for (let t = from; t <= to; t += step) {
          for (const direction of [-1, 1]) {
            const car = { ...path(t), impact: 0 };
            const tangent = path(t + 0.01 * direction);
            const heading = Math.atan2(tangent.x - car.x, car.z - tangent.z);
            for (const speed of [0, 0.3, 2.8]) {
              const driving = motion(heading, speed);
              const state = stepFollowCamera(createFollowCameraState(driving), driving, 4);
              const pose = getRaceCameraPose(state, car, profile.terrainOffset, profile.offset);
              camera.position.set(pose.position.x, pose.position.y, pose.position.z);
              camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
              camera.fov = pose.fov;
              camera.updateProjectionMatrix();
              camera.updateMatrixWorld();
              const ahead = path(t + 2 * step * direction);
              for (const point of [new Vector3(car.x, car.y + 0.17, car.z), new Vector3(ahead.x, ahead.y + 0.025, ahead.z)]) {
                const projected = point.clone().project(camera);
                const context = JSON.stringify({ car, heading, speed, point });
                expect(Math.max(Math.abs(projected.x), Math.abs(projected.y)), context).toBeLessThan(1);
                raycaster.set(camera.position, point.clone().sub(camera.position).normalize());
                raycaster.far = camera.position.distanceTo(point);
                // The authored wall faces are ray targets for the rock and
                // masonry detail, whose own picking is disabled.
                expect(raycaster.intersectObject(terrain, true).map(({ object }) => object.name), context).toEqual([]);
              }
            }
          }
        }
      }
    } finally {
      disposeObject3DResources([terrain]);
    }
  });

  test.each([0, 0.3, 0.6, 1.8])('keeps the family car and the upcoming crest in frame on the starter grass climb at speed %s', (speed) => {
    const city = createStarterCity();
    const { offset, terrainOffset } = createHeightProfile(city);
    const driving = motion(0, speed);
    const state = stepFollowCamera(createFollowCameraState(driving), driving, 4);
    const x = 5, z = 3.38;
    const spawned = createRaceState(prepareRaceCourse(city), ['family']).cars[0];
    const car = { ...spawned, ...driving, x, z, y: ROAD_SURFACE_Y + offset(x, z) };
    const pose = getRaceCameraPose(state, car, terrainOffset, offset);
    const model = createCarModel(0x295aab, car.archetype);
    const shadow = createCarContactShadow();
    try {
      createCarGrounding(model, shadow, offset)(car);
      model.updateMatrixWorld(true);
      const camera = new PerspectiveCamera(pose.fov, 960 / 600, 0.1, 80);
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld();
      const point = new Vector3();
      let bottom = 1;
      model.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        const vertices = part.geometry.getAttribute('position');
        for (let i = 0; i < vertices.count; i += 1) {
          point.fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld).project(camera);
          bottom = Math.min(bottom, point.y);
        }
      });
      expect(bottom).toBeGreaterThan(-0.9);
      const crestZ = 2.5;
      const crest = point.set(x, ROAD_SURFACE_Y + offset(x, crestZ), crestZ).project(camera);
      expect(crest.y).toBeGreaterThan(0);
      expect(crest.y).toBeLessThan(0.9);
    } finally {
      disposeObject3DResources([model, shadow]);
    }
  });

  test.each([0.6, 1.8, 2.8])('avoids a field-of-view spike while driving across the starter grass slope at speed %s', (speed) => {
    const { offset, terrainOffset } = createHeightProfile(createStarterCity());
    const driving = motion(0, speed);
    const state = stepFollowCamera(createFollowCameraState(driving), driving, 4);
    const x = 5;
    for (let z = 4.2; z >= 2.4; z -= speed / 60) {
      const car = { x, z, y: ROAD_SURFACE_Y + offset(x, z), impact: 0 };
      const pose = getRaceCameraPose(state, car, terrainOffset, offset);
      expect(pose.fov).toBeCloseTo(getFollowCameraPose(state, car).fov, 1);
    }
  });

  test('preserves flat framing and does not raise aim toward a cliff entering view', () => {
    const state = createFollowCameraState({ heading: 0 });
    const car = { x: 0, z: 0, y: ROAD_SURFACE_Y, impact: 0 };
    const flat = getRaceCameraPose(state, car);
    expect(getRaceCameraPose(state, car, () => 0)).toEqual(flat);
    expect(getRaceCameraPose(state, car, (_x, z) => z < -0.1 ? 0.8 : 0)).toEqual(flat);
  });

  test('applies a decaying impact kick exclusively to the followed car’s pane', () => {
    const follow = createFollowCameraState({ heading: 0 });
    const car = { x: 0, z: 0, y: 0.2, impact: 0 };
    const other = { ...car, x: 1 };
    const ordinary = getRaceCameraPose(follow, car);
    const otherOrdinary = getRaceCameraPose(follow, other);
    const hard = getRaceCameraPose(follow, { ...car, impact: 1 });
    const easing = getRaceCameraPose(follow, { ...car, impact: 0.5 });
    expect(hard.position.z).toBeGreaterThan(easing.position.z);
    expect(easing.position.z).toBeGreaterThan(ordinary.position.z);
    expect(hard.target.y).toBeLessThan(ordinary.target.y);
    expect(getRaceCameraPose(follow, other)).toEqual(otherOrdinary);
    expect(getRaceCameraPose(follow, car)).toEqual(ordinary);
  });

  test('initializes low and close behind each car, aligned with its heading', () => {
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
      expect(pose.fov).toBe(CAMERA_CLOSE_FOV);
      expect(pose.target).toEqual({ x: car.x, y: ROAD_SURFACE_Y + CAMERA_AIM_HEIGHT_ABOVE_ROAD, z: car.z });
      expect(pose.position.x).toBeCloseTo(expectedPosition.x, 10);
      expect(pose.position.y).toBeCloseTo(expectedPosition.y, 10);
      expect(pose.position.z).toBeCloseTo(expectedPosition.z, 10);

      const horizontalDistance = Math.hypot(
        pose.target.x - pose.position.x,
        pose.target.z - pose.position.z,
      );
      const pitchDegrees = (Math.atan2(pose.position.y - pose.target.y, horizontalDistance) * 180) / Math.PI;
      expect(pose.position.y - ROAD_SURFACE_Y).toBeLessThan(0.5);
      expect(horizontalDistance).toBeLessThan(1);
      expect(pitchDegrees).toBeGreaterThan(0);
      expect(pitchDegrees).toBeLessThan(25);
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
    expect(initial).toEqual({ yaw: heading, lookAhead: 0, speedFraming: 0 });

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
      expect(result.speedFraming).toBeCloseTo(at144Hz.speedFraming, 12);
    }
    for (const dt of [0, -1 / 60, Number.NaN]) {
      expect(stepFollowCamera(at144Hz, motion(0, 3.2), dt)).toBe(at144Hz);
    }
  });

  test('smoothly widens and pulls back from the car as forward speed grows, then returns to close framing', () => {
    const car = { x: 2, z: 3, heading: 0 };
    function frame(state: ReturnType<typeof createFollowCameraState>) {
      const pose = getFollowCameraPose(state, car);
      return { distance: pose.position.z - car.z, fov: pose.fov };
    }

    const initial = createFollowCameraState(car);
    const close = frame(initial);
    const moderate = frame(stepFollowCamera(initial, motion(car.heading, 1.4), 4));
    const racing = frame(stepFollowCamera(initial, motion(car.heading, 2.8), 4));
    expect(moderate.fov).toBeGreaterThan(close.fov);
    expect(moderate.fov).toBeLessThan(racing.fov);
    expect(moderate.distance).toBeGreaterThan(close.distance);
    expect(moderate.distance).toBeLessThan(racing.distance);

    const fast = motion(car.heading, 5);
    const first = stepFollowCamera(initial, fast, 1 / 60);
    expect(frame(first).distance).toBeGreaterThan(close.distance);
    expect(frame(first).distance).toBeLessThan(moderate.distance);
    expect(frame(first).fov).toBeGreaterThan(close.fov);
    expect(frame(first).fov).toBeLessThan(moderate.fov);
    const settled = stepFollowCamera(first, fast, 4);
    // Pullback is measured from the car even when look-ahead is present.
    expect(frame(settled).distance).toBeCloseTo(CAMERA_BACK_DISTANCE + CAMERA_MAX_PULLBACK, 7);
    expect(frame(settled).fov).toBeCloseTo(CAMERA_FAST_FOV, 7);
    expect(settled.lookAhead).toBeCloseTo(CAMERA_MAX_LOOK_AHEAD, 7);

    const stop = motion(car.heading, 0, 2);
    const braking = stepFollowCamera(settled, stop, 1 / 60);
    expect(frame(braking).distance).toBeGreaterThan(close.distance);
    expect(frame(braking).distance).toBeLessThan(frame(settled).distance);
    expect(frame(braking).fov).toBeGreaterThan(close.fov);
    expect(frame(braking).fov).toBeLessThan(frame(settled).fov);
    const stopped = stepFollowCamera(braking, stop, 4);
    expect(frame(stopped).distance).toBeCloseTo(close.distance, 7);
    expect(frame(stopped).fov).toBeCloseTo(close.fov, 7);

    const reverse = motion(car.heading, -1.2, 0.8);
    const reversing = stepFollowCamera(stopped, reverse, 1 / 60);
    expect(frame(reversing).distance).toBeCloseTo(close.distance, 7);
    expect(frame(reversing).fov).toBeCloseTo(close.fov, 7);
    expect(frame(stepFollowCamera(initial, reverse, 4))).toEqual(close);
  });

  test('keeps the other player’s settled framing unchanged through acceleration and stopping', () => {
    const car = { x: 3, z: 4, ...motion(Math.PI / 2, 1.2) };
    let other = stepFollowCamera(createFollowCameraState(car), car, 10);
    const otherPose = getFollowCameraPose(other, car);
    const firstCar = { x: 0, z: 0, heading: 0 };
    let state = createFollowCameraState(firstCar);
    const fovs = [getFollowCameraPose(state, firstCar).fov];
    for (const speed of [0.8, 1.4, 2.8, 1.2, 0]) {
      for (let frame = 0; frame < 60; frame += 1) {
        state = stepFollowCamera(state, motion(firstCar.heading, speed), 1 / 60);
        other = stepFollowCamera(other, car, 1 / 60);
        expect(getFollowCameraPose(other, car)).toEqual(otherPose);
      }
      fovs.push(getFollowCameraPose(state, firstCar).fov);
    }
    expect(Math.max(...fovs)).toBeGreaterThan(CAMERA_CLOSE_FOV);
    expect(fovs.at(-1)).toBeCloseTo(CAMERA_CLOSE_FOV, 1);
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
