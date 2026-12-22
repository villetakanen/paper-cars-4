import { expect, test } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import { HEIGHT_STEP } from '../city/profile.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import {
  createRaceState, prepareRaceCourse, stepRace, type DriveInput, type RaceCar, type RaceCourse, type RaceState,
} from './race.js';
import { sampleSuspensionSupport } from './suspension.js';

const dt = 1 / 120;
const idle: DriveInput = { accelerate: false, brake: false, left: false, right: false };
const gas = { ...idle, accelerate: true };
const brake = { ...idle, brake: true };
const road = (z: number, elevation = 0) => ({ x: 0, z, elevation, pieceId: 'road-straight', rotation: 90 } as const);
const flatCity: CityDefinition = {
  id: 'physics-integration', name: 'Vehicle Physics', cellSize: 1,
  blocks: [3, 2, 1, 0, -1, -2, -3, -4].map(z => road(z)),
  markers: { startFinish: { x: 0, z: 2, elevation: 0 }, routeCheckpoints: [{ x: 0, z: -2, elevation: 0 }],
    repairSlots: [{ x: 0, z: 3 }] },
};

function start(course: RaceCourse, archetype: CarId, pose: Partial<RaceCar>): RaceState {
  const grid = createRaceState(course, [archetype]);
  return { ...grid, prestartRemainingSeconds: 0, cars: [{ ...grid.cars[0], ...pose }] };
}

const bumpCity: CityDefinition = {
  ...flatCity,
  blocks: flatCity.blocks.map(block => block.z === 0 || block.z === -1 ? { ...block,
    slope: { highElevation: 3, uphill: block.z === 0 ? 'north' : 'south' },
  } : block),
  terrain: [-1, 0, 1].flatMap(x => [
    { x, z: 0, corners: { northwest: 3, northeast: 3, southwest: 0, southeast: 0 } },
    { x, z: -1, corners: { northwest: 0, northeast: 0, southwest: 3, southeast: 3 } },
  ]),
};

function wheelClearance(course: RaceCourse, car: RaceCar): number {
  const { wheelbase, length, width } = CAR_ARCHETYPES[car.archetype];
  const axle = (wheelbase ?? length * 0.6) / 2;
  return Math.min(...[-axle, axle].flatMap(along => [-width * 0.38, width * 0.38].map(across => {
    const wheelY = car.y + Math.sin(car.pitch) * along + Math.sin(car.roll) * across;
    return wheelY - course.sampleGround(car.x + across, car.z - Math.cos(car.pitch) * along, wheelY).y;
  })));
}

test.each(CAR_IDS)('%s follows an ordinary road bump slowly and clears all four wheels at speed', archetype => {
  const course = prepareRaceCourse(bumpCity);
  function crossing(speed: number) {
    const z = -0.15;
    const ground = sampleSuspensionSupport(course.sampleGround, { archetype, x: 0, z, heading: 0 }, course.sampleGround(0, z).y);
    let state = start(course, archetype, { z, y: ground.y, surface: ground.surface, pitch: ground.pitch,
      heading: 0, speed, velocityZ: -speed });
    const trace: RaceCar[] = [];
    for (let tick = 0; tick < 650 && state.cars[0].z > -1.7; ++tick) {
      state = stepRace(course, state, [state.cars[0].speed <= speed ? gas : idle], dt);
      trace.push(state.cars[0]);
    }
    expect(state.cars[0].z).toBeLessThan(-1.7);
    return trace;
  }
  expect(crossing(0.35).every(car => car.grounded && car.vy === 0)).toBe(true);
  const fast = crossing(CAR_ARCHETYPES[archetype].topSpeed);
  const departure = fast.findIndex(car => !car.grounded);
  expect(departure).toBeGreaterThan(0);
  const touchdown = fast.findIndex((car, index) => index > departure && car.grounded);
  expect(touchdown).toBeGreaterThan(departure + 4);
  const flight = fast.slice(departure, touchdown);
  expect(flight[0]!.vy).toBeGreaterThan(0);
  expect(Math.max(...flight.map(car => wheelClearance(course, car)))).toBeGreaterThan(0.025);
  expect(flight.at(-1)!.vy).toBeLessThan(0);
  expect(fast[touchdown]!.landingLoad).toBeGreaterThan(0);
});

test.each(['cliff', 'bridge'] as const)('drives off an open %s, then lands on the marked lower road', kind => {
  const elevation = 7;
  const high = { northwest: elevation, northeast: elevation, southwest: elevation, southeast: elevation };
  const source: CityDefinition = { ...flatCity, ...(kind === 'bridge' ? {
    blocks: [...flatCity.blocks, road(0, elevation), road(1, elevation)],
  } : {
    blocks: flatCity.blocks.filter(block => block.z < 0 || block.z > 1),
    terrain: [{ x: 0, z: 0, corners: high }, { x: 0, z: 1, corners: high }],
  }), markers: { ...flatCity.markers, routeCheckpoints: [{ x: 0, z: -1, elevation: 0 }] } };
  const prepared = prepareRaceCourse(source);
  // Use the real slab and terrain; this fixture exposes the northern mouth
  // rather than the standard authored bridge's automatically generated end rail.
  const course = kind === 'bridge' ? { ...prepared, bridgeStructures: prepared.bridgeStructures?.filter(
    shape => shape.deck || shape.minY < elevation * HEIGHT_STEP,
  ) } : prepared;
  const top = elevation * HEIGHT_STEP;
  let state = start(course, 'family', { x: 0, z: -0.15, y: top, heading: 0, speed: 0.9, velocityZ: -0.9 });
  let bridgedEdge = false;
  for (let tick = 0; tick < 120 && state.cars[0].grounded; ++tick) {
    state = stepRace(course, state, [state.cars[0].speed < 0.9 ? gas : idle], dt);
    const car = state.cars[0];
    if (car.grounded) {
      expect(car.y).toBeCloseTo(top, 8);
      bridgedEdge ||= car.z < -0.5;
    }
  }
  const airborne = state.cars[0];
  expect(bridgedEdge).toBe(true);
  expect(airborne).toMatchObject({ grounded: false, checkpointsCleared: 0 });
  expect(airborne.y).toBeGreaterThan(top - 0.01);
  expect(airborne.vy).toBeLessThan(0);
  expect(airborne.z).toBeLessThan(-0.5);
  // The tail can still touch the bridge slab immediately after the wheels
  // leave. Check ballistic motion once the whole body clears the lip.
  for (let tick = 0; tick < 25 && state.cars[0].z > -0.66; ++tick) state = stepRace(course, state, [idle], dt);
  const clear = state.cars[0];
  expect(clear.z).toBeLessThan(-0.66);
  const steered = stepRace(course, state, [{ ...brake, right: true, handbrake: true }], 6 * dt).cars[0];
  expect(steered).toMatchObject({ grounded: false, checkpointsCleared: 0, heading: airborne.heading,
    velocityX: airborne.velocityX, velocityZ: airborne.velocityZ });
  expect(steered.steeringLevel).toBeGreaterThan(0);
  expect(steered.vy).toBeCloseTo(clear.vy - 8 * 6 * dt);
  for (let tick = 0; tick < 120 && !state.cars[0].grounded; ++tick) state = stepRace(course, state, [gas], dt);
  expect(state.cars[0]).toMatchObject({ y: 0, vy: 0, grounded: true, surface: 'road', checkpointsCleared: 1 });
});

test('rear-drive pull disappears when the rear tyres lack support, but some tyre braking remains', () => {
  const prepared = prepareRaceCourse(flatCity);
  function withSurface(cut: 'front' | 'rear' | 'neither'): RaceCourse {
    const sampleGround: RaceCourse['sampleGround'] = (_x, z) => ({ surface: 'road',
      y: cut === 'front' && z < -0.045 || cut === 'rear' && z > 0.045 ? -0.7 : 0 });
    return { ...prepared, sampleGround };
  }
  const move = (cut: Parameters<typeof withSurface>[0], input: DriveInput) => {
    const course = withSurface(cut);
    const initial = start(course, 'sports', { z: 0, y: 0, heading: 0, speed: 1, velocityZ: -1 });
    return stepRace(course, initial, [input], dt).cars[0];
  };
  expect(move('neither', gas).speed).toBeGreaterThan(1);
  expect(move('rear', gas)).toMatchObject({ grounded: true, speed: 1 });
  expect(move('front', gas).speed).toBeGreaterThan(1);
  expect(move('rear', brake).speed).toBeLessThan(1);
  expect(move('rear', brake).speed).toBeGreaterThan(move('neither', brake).speed);
  const wheels = sampleSuspensionSupport(withSurface('rear').sampleGround, move('rear', gas), 0).wheels;
  expect(wheels.map(wheel => wheel?.load ?? 0)).toEqual([1, 1, 0, 0]);
});

test('an aligned slope landing settles sooner than a misaligned landing in the race loop', () => {
  const course = prepareRaceCourse(bumpCity);
  const z = -0.91;
  const ground = course.sampleGround(0, z);
  const slope = -Math.atan(3 * HEIGHT_STEP);
  function land(pitch: number) {
    let state = start(course, 'family', { z, y: ground.y + 0.06, heading: 0, speed: 1.5,
      velocityZ: -1.5, pitch, vy: -2, grounded: false });
    for (let tick = 0; tick < 40 && !state.cars[0].grounded; ++tick) state = stepRace(course, state, [idle], dt);
    expect(state.cars[0]).toMatchObject({ grounded: true, vy: 0, surface: 'road' });
    expect(state.cars[0].y).toBeCloseTo(course.sampleGround(0, state.cars[0].z).y);
    return state;
  }
  const aligned = land(slope);
  const misaligned = land(slope + 0.35);
  expect(aligned.cars[0].pitch).toBeCloseTo(slope);
  expect(misaligned.cars[0].pitch).toBeCloseTo(slope + 0.35);
  expect(misaligned.cars[0].landingLoad).toBeGreaterThan(aligned.cars[0].landingLoad);
  function settle(state: RaceState) {
    let ticks = 0;
    while (state.cars[0].landingLoad > 0.075 && ticks < 80) {
      state = stepRace(course, state, [idle], dt);
      expect(state.cars[0].grounded).toBe(true);
      ticks++;
    }
    expect(state.cars[0].landingLoad).toBeLessThanOrEqual(0.075);
    return ticks;
  }
  expect(settle(aligned)).toBeLessThan(settle(misaligned));
});

test('air carries existing yaw and translation while steering changes only the steering level', () => {
  const course = prepareRaceCourse(flatCity);
  let state = start(course, 'rally', { z: 0, heading: 0, y: 1.5, grounded: false,
    speed: 1.6, velocityZ: -1.6, angularVelocity: 1.8, vy: 0.4 });
  const neutral = stepRace(course, state, [idle], 12 * dt).cars[0];
  state = stepRace(course, state, [{ ...gas, right: true, handbrake: true }], 12 * dt);
  expect(state.cars[0]).toMatchObject({ grounded: false, velocityX: 0, velocityZ: -1.6,
    heading: neutral.heading, y: neutral.y, z: neutral.z, vy: neutral.vy, steeringLevel: 1 });
  expect(neutral.heading).toBeCloseTo(1.8 * 12 * dt);
  expect(neutral.z).toBeCloseTo(-1.6 * 12 * dt);
});

test.each(['checkpoint', 'finish'] as const)('roof recovery cannot trigger the %s or interrupt the timed run', target => {
  const course = prepareRaceCourse({ ...flatCity, markers: { ...flatCity.markers,
    routeCheckpoints: [{ x: 0, z: -1, elevation: 0 }, { x: 0, z: -2, elevation: 0 }],
  } });
  const cleared = target === 'checkpoint' ? 1 : 2;
  let state = { ...start(course, 'jeep', { z: target === 'checkpoint' ? -2 : 2,
    grounded: false, y: CAR_ARCHETYPES.jeep.height, roll: Math.PI, tumbleSeconds: 0,
    checkpointsCleared: cleared }), elapsedSeconds: 13 };
  let recovered = false;
  for (let tick = 0; tick < 480; ++tick) {
    state = stepRace(course, state, [idle], dt);
    const car = state.cars[0];
    expect(car.checkpointsCleared).toBe(cleared);
    expect(state.finishSeconds).toBeNull();
    if (car.tumbleSeconds !== undefined) expect(car.grounded).toBe(false);
    else if (car.grounded) { recovered = true; break; }
  }
  expect(recovered).toBe(true);
  expect(state.elapsedSeconds).toBeGreaterThan(13);
  expect(state.cars[0]).toMatchObject({ archetype: 'jeep', grounded: true, vy: 0, checkpointsCleared: cleared });
  const before = state.cars[0];
  const driven = stepRace(course, state, [gas], 0.1).cars[0];
  expect(Math.hypot(driven.x - before.x, driven.z - before.z)).toBeGreaterThan(0.005);
});
