import { expect, test } from 'vitest';
import { STARTER_CITY } from '../city/index.js';
import { CAR_IDS, type CarId } from './cars.js';
import { DEFAULT_TUNING, type RaceTuning } from './handling.js';
import { createRaceState, prepareRaceCourse, stepRace, type DriveInput, type RaceCourse, type RaceState } from './race.js';

const tick = 1 / 120;
const idle: DriveInput = { accelerate: false, brake: false, left: false, right: false };
const turn = { ...idle, right: true };
const poweredTurn = { ...turn, accelerate: true };
const asphalt: RaceCourse = {
  ...prepareRaceCourse(STARTER_CITY),
  board: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
  obstacles: new Map(),
  sampleGround: () => ({ surface: 'road', y: 0.2 }),
};

function approach(course: RaceCourse, id: CarId): RaceState {
  const race = createRaceState(course, [id]);
  return { ...race, prestartRemainingSeconds: 0,
    cars: [{ ...race.cars[0], x: 0, z: 0, heading: 0, speed: 2.1, velocityZ: -2.1 }] };
}

function advance(course: RaceCourse, race: RaceState, input: DriveInput, ticks: number, tuning?: RaceTuning) {
  for (let frame = 0; frame < ticks; frame += 1) race = stepRace(course, race, [input], tick, tuning);
  return race;
}

test.each(CAR_IDS)('%s turns in further while lifting at the same entry speed', (id) => {
  const start = approach(asphalt, id);
  const powered = advance(asphalt, start, poweredTurn, 22).cars[0];
  const lifted = advance(asphalt, start, turn, 22).cars[0];
  expect(lifted.heading).toBeGreaterThan(powered.heading * 1.07);
  expect(lifted.speed).toBeGreaterThan(start.cars[0].speed * 0.64);
  expect(lifted.speed).toBeLessThan(powered.speed);
});

test('matched paved runs differ in when a slide builds and how long recovery takes', () => {
  function sample(id: CarId) {
    const start = approach(asphalt, id);
    const turning = advance(asphalt, start, poweredTurn, 30);
    const sliding = turning.cars[0];
    const slip = Math.atan2(Math.abs(sliding.velocityX * Math.cos(sliding.heading)
      + sliding.velocityZ * Math.sin(sliding.heading)), sliding.speed);
    const recovered = advance(asphalt, turning, { ...idle, accelerate: true }, 32).cars[0];
    return { slip, unhealedFraction: recovered.corneringLoad / sliding.corneringLoad };
  }
  const sports = sample('sports'), family = sample('family'), jeep = sample('jeep'), rally = sample('rally');
  expect(sample('truck')).toEqual(sports);
  expect(sports.slip).toBeGreaterThan(family.slip);
  expect(family.slip).toBeGreaterThan(rally.slip);
  expect(rally.slip).toBeGreaterThan(jeep.slip);
  expect(sports.unhealedFraction).toBeGreaterThan(family.unhealedFraction);
  expect(family.unhealedFraction).toBeGreaterThan(rally.unhealedFraction);
  expect(rally.unhealedFraction).toBeGreaterThan(jeep.unhealedFraction);
});

test.each(['grass', 'sand', 'dirt'] as const)('eases into %s and recovers on returning to asphalt', (surface) => {
  const course: RaceCourse = {
    ...asphalt,
    sampleGround: (_x, z) => ({ surface: z < -0.15 && z > -0.75 ? surface : 'road', y: 0.2 }),
  };
  let race = approach(course, 'family');
  let reference = approach(asphalt, 'family');
  let entered = false;
  let returned = false;
  let maximumSlip = 0;
  let looseGroundDrag = 0;
  const turn = { ...idle, right: true, accelerate: true };
  for (let frame = 0; frame < 88; frame += 1) {
    const previous = race.cars[0];
    race = stepRace(course, race, [turn], tick);
    reference = stepRace(asphalt, reference, [turn], tick);
    const car = race.cars[0];
    expect(Math.abs(car.heading - previous.heading)).toBeLessThan(0.03);
    expect(Math.abs(car.speed - previous.speed)).toBeLessThan(0.05);
    if (car.surface === surface && previous.surface === 'road') {
      entered = true;
      expect(car.surfaceGrip).toBe(1);
      expect(car.surfaceDrag).toBe(0);
    } else if (car.surface === surface) {
      expect(car.surfaceGrip).toBeLessThan(previous.surfaceGrip);
      expect(car.surfaceGrip).toBeGreaterThan(DEFAULT_TUNING.surfaces[surface].grip);
      expect(car.surfaceDrag).toBeGreaterThan(previous.surfaceDrag);
      maximumSlip = Math.max(maximumSlip,
        Math.abs(car.velocityX * Math.cos(car.heading) + car.velocityZ * Math.sin(car.heading)));
      looseGroundDrag = car.surfaceDrag;
      if (frame > 18) expect(car.speed).toBeLessThan(reference.cars[0].speed);
    } else if (entered && previous.surface === surface) {
      returned = true;
      expect(car.surfaceGrip).toBeLessThan(1);
      expect(car.surfaceDrag).toBeGreaterThan(0);
    } else if (returned) {
      expect(car.surfaceGrip).toBeGreaterThan(previous.surfaceGrip);
      expect(car.surfaceDrag).toBeLessThan(previous.surfaceDrag);
    }
  }
  expect(entered && returned).toBe(true);
  expect(race.cars[0].surfaceDrag).toBeLessThan(looseGroundDrag * 0.1);
  expect(maximumSlip).toBeGreaterThan(0.25);
});

test('applies live tuning to the next tick without modifying defaults', () => {
  const tuning = structuredClone(DEFAULT_TUNING);
  const defaults = structuredClone(DEFAULT_TUNING);
  const start = approach(asphalt, 'family');
  const brake = { ...idle, brake: true };
  const defaultCoast = advance(asphalt, start, turn, 16).cars[0];
  const defaultBrake = advance(asphalt, start, brake, 16).cars[0];
  tuning.cars.family.coast = 0.3;
  tuning.cars.family.liftRotation = 0.6;
  tuning.cars.family.braking = 10;
  expect(advance(asphalt, start, turn, 16, tuning).cars[0].speed).toBeGreaterThan(defaultCoast.speed);
  expect(advance(asphalt, start, turn, 16, tuning).cars[0].heading).toBeGreaterThan(defaultCoast.heading);
  expect(advance(asphalt, start, brake, 16, tuning).cars[0].speed).toBeLessThan(defaultBrake.speed);

  tuning.cars.family.slideOnset = 0.05;
  const loaded = advance(asphalt, start, poweredTurn, 20, tuning);
  expect(loaded.cars[0].corneringLoad).toBeGreaterThan(
    advance(asphalt, start, poweredTurn, 20).cars[0].corneringLoad);
  tuning.cars.family.recovery = 0.6;
  expect(advance(asphalt, loaded, idle, 20, tuning).cars[0].corneringLoad).toBeGreaterThan(
    advance(asphalt, loaded, idle, 20).cars[0].corneringLoad);
  tuning.surfaces.road = { grip: 0.3, drag: 2 };
  const loose = advance(asphalt, start, poweredTurn, 20, tuning).cars[0];
  expect(loose.surfaceDrag).toBeGreaterThan(1);
  expect(loose.surfaceGrip).toBeLessThan(0.6);
  expect(DEFAULT_TUNING).toEqual(defaults);
});

test('decays impact and spin while the flat car keeps its support height', () => {
  const initial = approach(asphalt, 'family');
  const start: RaceState = {
    ...initial, cars: [{ ...initial.cars[0], impact: 1, angularVelocity: 3 }],
  };
  const early = advance(asphalt, start, idle, 12).cars[0];
  const late = advance(asphalt, start, idle, 25).cars[0];
  expect(early.impact).toBeCloseTo(0.5);
  expect(early.heading).toBeGreaterThan(0.1);
  expect(early.angularVelocity).toBeLessThan(3);
  expect(late.angularVelocity).toBeLessThan(early.angularVelocity);
  expect(late).toMatchObject({ impact: 0, grounded: true, vy: 0, y: 0.2 });
});
