import { expect, test } from 'vitest';
import { CAR_ARCHETYPES } from './cars.js';
import { isCarPoseClear } from './collision.js';
import { JUMP_CITY } from './jump.fixture.js';
import { createRaceState, prepareRaceCourse, stepRace, type RaceCourse } from './race.js';

const dt = 1 / 120;
const idle = { accelerate: false, brake: false, left: false, right: false };

test('a fast off-centre strike on a low obstacle overturns the body without damage', () => {
  const course: RaceCourse = { ...prepareRaceCourse(JUMP_CITY),
    obstacles: new Map([['sill', { minX: 0.18, maxX: 0.28, minZ: 5.035, maxZ: 5.12 }]]),
    obstacleHeights: new Map([['sill', { minY: 0, maxY: 0.025 }]]),
  };
  const initial = createRaceState(course, ['family']);
  const car = { ...initial.cars[0], x: 0.03, z: 5, heading: Math.PI / 2,
    speed: 2.5, velocityX: 2.5, checkpointsCleared: 1 };
  let race = stepRace(course, { ...initial, prestartRemainingSeconds: 0, cars: [car] }, [idle], dt);
  expect(race.cars[0]).toMatchObject({ tumbleSeconds: 0, grounded: false, checkpointsCleared: 1 });
  expect(race.cars[0].velocityX).toBeLessThan(0);
  expect(Math.abs(race.cars[0].pitchRate)).toBeGreaterThan(2);
  expect(Math.abs(race.cars[0].angularVelocity)).toBeGreaterThan(0.1);
  let overturned = false;
  for (let i = 0; i < 180 && race.cars[0].tumbleSeconds !== undefined; i++) {
    race = stepRace(course, race, [idle], dt);
    const active = race.cars[0];
    expect(isCarPoseClear(course, active)).toBe(true);
    overturned ||= Math.cos(active.pitch) * Math.cos(active.roll) < 0;
  }
  expect(overturned).toBe(true);
  expect(race.cars[0]).toMatchObject({ grounded: true, checkpointsCleared: 1, archetype: 'family' });
  expect(race.finishSeconds).toBeNull();
});

test('an inverted car recovers on the lower surface it reached, not onto an overhead deck or through a marker', () => {
  const base = prepareRaceCourse(JUMP_CITY);
  const upper = 0.4;
  const sampleGround: RaceCourse['heightProfile']['sampleGround'] = (_x, _z, y = 0) =>
    ({ surface: 'road', y: y > upper / 2 ? upper : 0 });
  const course: RaceCourse = { ...base, sampleGround, collisionGround: sampleGround,
    bridgeStructures: [{ minX: -0.5, maxX: 0.5, minZ: 4.5, maxZ: 5.5, minY: upper - 0.075, maxY: upper, deck: true }],
    heightProfile: { ...base.heightProfile, sampleGround, sampleLanding: (_x, _z, before, after) => {
      if (before >= upper && after <= upper) return { surface: 'road', y: upper };
      if (before >= 0 && after <= 0) return { surface: 'road', y: 0 };
    } },
  };
  const initial = createRaceState(course, ['family']);
  const roof = { ...initial.cars[0], y: CAR_ARCHETYPES.family.height, roll: Math.PI,
    grounded: false, tumbleSeconds: 0, checkpointsCleared: 1 };
  let race: ReturnType<typeof stepRace> = { ...initial, prestartRemainingSeconds: 0, cars: [roof] };
  for (let i = 0; i < 100; i++) {
    race = stepRace(course, race, [idle], dt);
    if (race.cars[0].grounded) break;
    expect(race.cars[0].y).toBeLessThan(upper / 2);
  }
  expect(race.cars[0]).toMatchObject({ x: roof.x, z: roof.z, grounded: true, y: 0, roll: 0, checkpointsCleared: 1 });
  expect(race.cars[0].tumbleSeconds).toBeUndefined();
  expect(race.finishSeconds).toBeNull();
  expect(race.elapsedSeconds).toBeGreaterThan(0.6);
  race = stepRace(course, race, [{ ...idle, accelerate: true }], dt);
  expect(race.cars[0].speed).toBeGreaterThan(0);
  expect(race.finishSeconds).toBeNull();
});

test('contains the rotating hull at the board edge throughout an airborne impact', () => {
  const course = prepareRaceCourse(JUMP_CITY);
  const initial = createRaceState(course, ['family']);
  const start = { ...initial.cars[0], x: course.board.minX + 0.18, y: 1.4, rollRate: 9,
    angularVelocity: 1.1, velocityX: -2, vy: 0.2, grounded: false, tumbleSeconds: 0 };
  let race: ReturnType<typeof stepRace> = { ...initial, prestartRemainingSeconds: 0, cars: [start] };
  let hit = false;
  for (let i = 0; i < 40; ++i) {
    race = stepRace(course, race, [idle], dt);
    expect(isCarPoseClear(course, race.cars[0])).toBe(true);
    hit ||= race.cars[0].impact > 0 && race.cars[0].velocityX > 0;
  }
  expect(hit).toBe(true);
  expect(race.cars[0].grounded).toBe(false);
});
