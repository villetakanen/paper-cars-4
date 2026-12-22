import { expect, test } from 'vitest';
import { getPlacedRoadOpenings, planBlockPlacement } from '../city/grid.js';
import { resolvePlacementHeight } from '../city/placementHeight.js';
import { canPlaceMarkerAt } from '../city/markers.js';
import { CAR_ARCHETYPES } from './cars.js';
import { isCarPoseClear } from './collision.js';
import { carVolume, separatingContact, X, Y, Z } from './contactGeometry.js';
import { JUMP_CITY } from './jump.fixture.js';
import { createRaceState, prepareRaceCourse, stepRace, type RaceCar, type RaceCourse, type RaceState } from './race.js';

const throttle = { accelerate: true, brake: false, left: false, right: false };
const dt = 1 / 120;

test('the rotated launch ramp occupies two tiles but joins only at the approach', { tags: ['geometry'] }, () => {
  const ramp = JUMP_CITY.blocks.at(-1)!;
  const city = { ...JUMP_CITY, blocks: JUMP_CITY.blocks.slice(0, -1) };
  expect(resolvePlacementHeight(city, ramp, undefined, { elevation: 0 }).reason).toBeUndefined();
  expect(getPlacedRoadOpenings(ramp)).toEqual([
    { direction: 'south', from: [0.4, 0.5], to: [-0.4, 0.5] },
  ]);
  expect(planBlockPlacement(JUMP_CITY.blocks, 'road-straight', { x: 0, z: -1 }, 90, null)).toBeNull();
  expect(planBlockPlacement(JUMP_CITY.blocks, 'road-straight', { x: 0, z: -2 }, 90, null)).not.toBeNull();
  for (const z of [0, -1]) {
    for (const marker of ['start-finish', 'route-checkpoint', 'repair-slot'] as const) {
      expect(canPlaceMarkerAt(JUMP_CITY.blocks, JUMP_CITY.markers, { x: 0, z }, marker)).toBe(false);
    }
  }
});

test.each(['sports', 'truck', 'family'] as const)('%s takes flight and clears the checkpoint only on touchdown', archetype => {
  const course = prepareRaceCourse(JUMP_CITY);
  let race = { ...createRaceState(course, [archetype]), prestartRemainingSeconds: 0 };
  const air: RaceCar[] = [];
  let touchdown: RaceCar | undefined;
  for (let i = 0; i < 600; i++) {
    race = stepRace(course, race, [throttle], dt);
    const car = race.cars[0];
    if (!car.grounded) air.push(car);
    else if (air.length) { touchdown = car; break; }
  }
  expect(air[0]).toMatchObject({ grounded: false, checkpointsCleared: 0 });
  expect(air[0]!.vy).toBeGreaterThan(0);
  expect(air.some(car => car.z < -2.5 && car.y > 0 && car.checkpointsCleared === 0)).toBe(true);
  expect(touchdown).toMatchObject({ grounded: true, vy: 0, y: 0, surface: 'road', checkpointsCleared: 1 });
  expect(touchdown!.z).toBeLessThan(-2.5);
  expect(air.at(-1)!.vy).toBeLessThan(0);
  expect(stepRace(course, race, [throttle], 0.1).cars[0].z).toBeLessThan(touchdown!.z);
});

function splitJump(parkedZ: number) {
  const course = prepareRaceCourse(JUMP_CITY);
  const start = createRaceState(course, ['sports', 'truck']);
  const parked = { ...start.cars[1], x: 0, z: parkedZ };
  const race: RaceState = { ...start, cars: [{ ...start.cars[0], x: 0 }, parked], prestartRemainingSeconds: 0 };
  return { course, race, parked };
}

function expectSeparated(course: RaceCourse, sports: RaceCar, truck: RaceCar) {
  expect(isCarPoseClear(course, sports, truck)).toBe(true);
  expect(isCarPoseClear(course, truck, sports)).toBe(true);
  expect(separatingContact(carVolume(sports), carVolume(truck))).toBeUndefined();
}

test('split-screen clears a parked Truck when the whole Sports Car passes overhead', () => {
  const { course, race: start, parked } = splitJump(-1.9);
  const parkedBody = carVolume(parked);
  let race = start;
  let passedOverTruck = false;
  for (let i = 0; i < 600; i++) {
    race = stepRace(course, race, [throttle], dt);
    const [sports, truck] = race.cars;
    expectSeparated(course, sports, truck!);
    expect(truck).toMatchObject({ x: parked.x, y: parked.y, z: parked.z, vy: 0, pitchRate: 0, impact: 0 });
    const body = carVolume(sports);
    if ([X, Z].every(axis => {
      const [min, max] = body.span(axis);
      const [parkedMin, parkedMax] = parkedBody.span(axis);
      return min < parkedMax && max > parkedMin;
    })) {
      expect(sports.grounded).toBe(false);
      expect(body.span(Y)[0]).toBeGreaterThan(parkedBody.span(Y)[1]);
      passedOverTruck = true;
    }
    if (passedOverTruck && sports.grounded) break;
  }
  expect(passedOverTruck).toBe(true);
  expect(race.cars[0]).toMatchObject({ grounded: true, checkpointsCleared: 1 });
});

test('split-screen transfers a descending roof strike to the parked Truck without penetration', () => {
  const { course, race: start } = splitJump(-3);
  let race = start;
  let struckRoof = false;
  for (let i = 0; i < 600; i++) {
    const before = race.cars[0];
    race = stepRace(course, race, [throttle], dt);
    const sports = race.cars[0];
    const truck = race.cars[1]!;
    expectSeparated(course, sports, truck);
    if (!struckRoof && truck.impact > 0) {
      expect(before.grounded).toBe(false);
      expect(before.vy).toBeLessThan(0);
      expect(sports.vy).toBeGreaterThan(0);
      // A hit from above pitches the Truck without necessarily pushing it along the road.
      expect(Math.abs(truck.pitchRate)).toBeGreaterThan(0);
      struckRoof = true;
    }
    if (struckRoof && sports.grounded) break;
  }
  expect(struckRoof).toBe(true);
  expect(race.cars[0].grounded).toBe(true);
});

test('touchdown scores the accepted pose after contact, not the proposed entry', () => {
  const course = prepareRaceCourse(JUMP_CITY);
  const start = createRaceState(course, ['sports', 'truck']);
  const sports = { ...start.cars[0], x: 0, z: -2.48, y: 0.005, vy: -1, grounded: false, velocityZ: -3 };
  const halfLengthSum = (CAR_ARCHETYPES.sports.length + CAR_ARCHETYPES.truck.length) / 2;
  const truck = { ...start.cars[1], x: 0, z: -2.486 - halfLengthSum };
  const state = { ...start, prestartRemainingSeconds: 0 };
  expect(isCarPoseClear(course, sports, truck)).toBe(true);
  const unobstructed = stepRace(course, { ...state, cars: [sports, { ...truck, x: 0.7 }] }, [], dt);
  expect(unobstructed.cars[0]).toMatchObject({ grounded: true, checkpointsCleared: 1 });
  const blocked = stepRace(course, { ...state, cars: [sports, truck] }, [], dt);
  expect(blocked.cars[0]).toMatchObject({ grounded: true, checkpointsCleared: 0 });
  expect(blocked.cars[0].z).toBeGreaterThan(-2.5);
  expect(isCarPoseClear(course, blocked.cars[0], blocked.cars[1])).toBe(true);
});

test('a slow car falls short without gaining tyre traction from steering in flight', () => {
  const course = prepareRaceCourse(JUMP_CITY);
  const start = createRaceState(course, ['family']);
  const move = { accelerate: false, brake: false, left: false, right: false };
  const z = -1.45;
  const y = course.heightProfile.offset(0, z);
  let race: ReturnType<typeof stepRace> = { ...start,
    cars: [{ ...start.cars[0], z, y, speed: 0.6, velocityZ: -0.6 }], prestartRemainingSeconds: 0 };
  // Support stays on the ramp until the trailing tyres reach its lip.
  for (let i = 0; i < 55 && race.cars[0].grounded; i++) race = stepRace(course, race, [move], dt);
  const takeoff = race.cars[0];
  expect(takeoff.grounded).toBe(false);
  race = stepRace(course, race, [{ ...throttle, right: true }], 0.1);
  expect(race.cars[0]).toMatchObject({ grounded: false, heading: takeoff.heading,
    velocityX: takeoff.velocityX, velocityZ: takeoff.velocityZ });
  for (let i = 0; i < 80 && !race.cars[0].grounded; i++) race = stepRace(course, race, [move], dt);
  expect(race.cars[0]).toMatchObject({ grounded: true, y: 0, surface: 'grass', checkpointsCleared: 0 });
  expect(race.cars[0].z).toBeGreaterThan(-2.5);
});
