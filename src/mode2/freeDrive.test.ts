import { expect, test } from 'vitest';
import { AIRFIELD_CITY, type CityDefinition, type MarkerCoord } from '../city/index.js';
import { HEIGHT_STEP, createHeightProfile } from '../city/profile.js';
import { CAR_IDS } from './cars.js';
import { createCourseGeometry } from './courseGeometry.js';
import { createFreeDrive } from './freeDrive.js';
import { createRaceState, prepareRaceCourse, stepDriving, stepRace } from './race.js';

const gas = { accelerate: true, brake: false, left: false, right: false };
const reverse = { ...gas, accelerate: false, brake: true };

function painted(paint: 'asphalt' | 'sand'): CityDefinition {
  return {
    id: 'pad', name: 'Pad', cellSize: 1,
    blocks: [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 0 }],
    markers: { startFinish: { x: 0, z: 0 }, routeCheckpoints: [], repairSlots: [] },
    terrain: Array.from({ length: 7 }, (_, index) => ({
      x: index + 1, z: 0, paint, corners: { northwest: 0, northeast: 0, southwest: 0, southeast: 0 },
    })),
  };
}

const crossingCity: CityDefinition = {
  id: 'crossing-drive', name: 'Crossing Drive', cellSize: 1,
  blocks: [
    ...[-1, 0, 1].map((x) => ({ x, z: 0, pieceId: 'road-straight' as const, rotation: 180 as const, elevation: 3 })),
    ...[-1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'road-straight' as const, rotation: 90 as const, elevation: 7 })),
  ],
  terrain: [
    { x: 0, z: -1, step: 7 }, { x: 0, z: 1, step: 7 },
    ...[-1, 0, 1].map((x) => ({ x, z: 0, step: 3 })),
  ].map(({ x, z, step }) => ({
    x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step },
  })),
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};

test('rejects missing and invalid Start / Finish markers without falling back', () => {
  const base = painted('asphalt');
  const blockedRoad: CityDefinition = {
    ...base,
    blocks: [
      ...base.blocks,
      { x: 0, z: 0, pieceId: 'tree-detailed-fall', rotation: 0 },
    ],
  };
  const nonRoad: CityDefinition = {
    ...base,
    blocks: [...base.blocks, { x: 2, z: 2, pieceId: 'building-shopfront', rotation: 0 }],
    markers: { startFinish: { x: 2, z: 2 }, routeCheckpoints: [], repairSlots: [] },
  };
  const launchRamp: CityDefinition = {
    ...base,
    blocks: [...base.blocks, { x: 3, z: 0, pieceId: 'road-launch-ramp', rotation: 0 }],
    markers: { startFinish: { x: 3, z: 0 }, routeCheckpoints: [], repairSlots: [] },
  };
  const cases: readonly [string, CityDefinition, RegExp][] = [
    ['missing', { ...base, markers: { ...base.markers, startFinish: null } }, /Start \/ Finish/],
    ['empty cell', { ...base, markers: { ...base.markers, startFinish: { x: 5, z: 5 } } }, /drivable road/],
    ['non-road cell', nonRoad, /drivable road/],
    ['launch ramp', launchRamp, /drivable road/],
    ['invalid coord', { ...base, markers: { ...base.markers, startFinish: { x: 0.5, z: 0 } } }, /integer/],
    ['ambiguous crossing', { ...crossingCity, markers: { ...crossingCity.markers, startFinish: { x: 0, z: 0 } } }, /driving height|elevation/],
    ['missing crossing deck', { ...crossingCity, markers: { ...crossingCity.markers, startFinish: { x: 0, z: 0, elevation: 5 } } }, /drivable road/],
    ['overlapping block', blockedRoad, /overlaps/],
  ];
  for (const [label, city, pattern] of cases) {
    expect(() => createFreeDrive(city), label).toThrow(pattern);
  }

  const narrowStart: CityDefinition = {
    ...base,
    blocks: [
      { x: 0, z: 0, pieceId: 'road-curve', rotation: 0 },
      { x: 1, z: 2, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: { startFinish: { x: 0, z: 1 }, routeCheckpoints: [], repairSlots: [] },
  };
  expect(() => createFreeDrive(narrowStart)).toThrow(/Start \/ Finish.*safe starting poses/);
});

test('spawns a stationary Rally Car from a sole Start / Finish marker and drives on the first tick', () => {
  const city = painted('asphalt');
  const { course, initial } = createFreeDrive(city);
  expect(course.city.terrain).not.toBe(city.terrain);
  expect(course.city.blocks).not.toBe(city.blocks);
  expect(initial.cars).toEqual([expect.objectContaining({
    x: 0, z: 0, y: 0, heading: Math.PI / 2,
    archetype: 'rally', speed: 0, velocityX: 0, velocityZ: 0, grounded: true, surface: 'road',
  })]);
  expect(initial.prestartRemainingSeconds).toBe(0);
  const moved = stepDriving(course, initial, [gas], 1 / 120);
  expect(moved.cars[0].x).toBeGreaterThan(0);
  expect(moved.cars[0].z).toBeCloseTo(0);
});

test.each(CAR_IDS)('spawns %s stationary at the shared Airfield start and drives on the first tick', (archetype) => {
  const { course, initial } = createFreeDrive(AIRFIELD_CITY, archetype);
  expect(initial).toMatchObject({
    cars: [{ archetype, x: 0, z: 3, y: 0, heading: 0, speed: 0, grounded: true, surface: 'road' }],
    prestartRemainingSeconds: 0, elapsedSeconds: 0, winner: null, finishSeconds: null,
  });
  expect(stepDriving(course, initial, [gas], 1 / 120).cars[0].z).toBeLessThan(3);
});

test.each([
  [{ x: 0, z: 0, elevation: 3 }, Math.PI / 2, 3 * HEIGHT_STEP],
  [{ x: 0, z: 0, elevation: 7 }, 0, 7 * HEIGHT_STEP],
] as const)('spawns on the selected crossing deck %o with its marker heading and height', (startFinish: MarkerCoord, heading, y) => {
  const source: CityDefinition = {
    ...crossingCity,
    markers: { startFinish, routeCheckpoints: [], repairSlots: [] },
  };
  const { initial } = createFreeDrive(source);
  expect(initial.cars).toEqual([expect.objectContaining({
    x: 0, z: 0, y, heading, archetype: 'rally', speed: 0, grounded: true, surface: 'road',
  })]);
});

test('matches the shared Mode 2 start resolver for a nontrivial curved-road heading', () => {
  const start: MarkerCoord = { x: 1, z: 0 };
  const source: CityDefinition = {
    id: 'curve-start', name: 'Curve Start', cellSize: 1,
    blocks: [
      { x: 0, z: 0, pieceId: 'road-curve', rotation: 0 },
      { x: -1, z: 0, pieceId: 'road-straight', rotation: 0 },
      { x: 1, z: 2, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: { startFinish: start, routeCheckpoints: [], repairSlots: [] },
  };
  const profile = createHeightProfile(source);
  const expected = createCourseGeometry(source.blocks, source.cellSize, source.id, profile).startResolver(start)(['rally'])![0];
  const { initial } = createFreeDrive(source);
  expect(initial.cars[0]).toMatchObject({
    x: expected.x, z: expected.z, y: expected.y, heading: expected.heading,
    archetype: 'rally', speed: 0, grounded: true, surface: 'road',
  });
  expect(expected.heading).not.toBeCloseTo(0);
  expect(expected.heading % (Math.PI / 2)).not.toBeCloseTo(0);
});

test('the same throttle produces less grip and speed on sand than asphalt', () => {
  function drive(paint: 'asphalt' | 'sand') {
    const { course, initial } = createFreeDrive(painted(paint));
    let state = initial;
    for (let i = 0; i < 12; i++) state = stepDriving(course, state, [gas], 0.1);
    return state.cars[0];
  }
  const road = drive('asphalt');
  const sand = drive('sand');
  expect(road.x).toBeGreaterThan(1);
  expect(sand.x).toBeGreaterThan(1);
  expect(sand.surface).toBe('sand');
  expect(sand.surfaceGrip).toBeLessThan(road.surfaceGrip);
  expect(sand.speed).toBeLessThan(road.speed);
});

test('crossing the ordered route and finish never scores or stops exploration', () => {
  const city: CityDefinition = {
    ...painted('asphalt'), terrain: [],
    blocks: [-3, -2, -1, 0, 1].map(z => ({ x: 8, z, pieceId: 'road-straight', rotation: 90 })),
    markers: { startFinish: { x: 8, z: 0 }, routeCheckpoints: [{ x: 8, z: -1 }, { x: 8, z: -2 }],
      repairSlots: [{ x: 8, z: 1 }] },
  };
  const { course, initial } = createFreeDrive(city);
  expect(course.city.markers).toEqual({ startFinish: null, routeCheckpoints: [], repairSlots: [] });
  expect(prepareRaceCourse(city).checkpoints).toHaveLength(2);
  expect(initial.cars[0]).toMatchObject({ x: 8, z: 0, heading: 0, speed: 0 });
  let state = initial;
  for (let i = 0; i < 120 && state.cars[0].z > -1.8; i++) state = stepDriving(course, state, [gas], 1 / 60);
  expect(state.cars[0].z).toBeLessThanOrEqual(-1.8);
  for (let i = 0; i < 360 && state.cars[0].z < 0.6; i++) state = stepDriving(course, state, [reverse], 1 / 60);
  expect(state.cars[0].z).toBeGreaterThanOrEqual(0.6);
  expect(state.cars[0].checkpointsCleared).toBe(0);
  expect(state).toMatchObject({ winner: null, elapsedSeconds: 0, finishSeconds: null });
});

test.each(['time-trial', 'split-screen'] as const)('%s rejects start-only cities and preserves countdown and completion on race-ready cities', (mode) => {
  const startOnly = painted('asphalt');
  expect(() => createFreeDrive(startOnly)).not.toThrow();
  expect(() => prepareRaceCourse(startOnly)).toThrow(/route checkpoint|Repair slot/);

  const ready: CityDefinition = {
    ...painted('asphalt'),
    terrain: [],
    blocks: [0, 1, 2, 3, 4].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 1, z: 0 }],
      repairSlots: [{ x: 2, z: 0 }],
    },
  };
  const course = prepareRaceCourse(ready);
  const choices = mode === 'time-trial' ? ['rally'] as const : ['rally', 'jeep'] as const;
  let state = createRaceState(course, choices);
  expect(state.prestartRemainingSeconds).toBeGreaterThan(0);

  const inputs = choices.map(() => gas);
  // Advance past countdown and across checkpoint 1, then reverse back over Start / Finish.
  const startPositions = state.cars.map((car) => car?.x);
  state = stepRace(course, state, inputs, 0.25);
  expect(state.cars.map((car) => car?.x)).toEqual(startPositions);
  expect(state.prestartRemainingSeconds).toBeGreaterThan(0);

  for (let i = 0; i < 60 && state.prestartRemainingSeconds > 0; i++) {
    state = stepRace(course, state, inputs, 0.1);
  }
  expect(state.prestartRemainingSeconds).toBe(0);
  for (let i = 0; i < 120 && state.cars[0].checkpointsCleared < 1; i++) {
    state = stepRace(course, state, inputs, 1 / 60);
  }
  expect(state.cars[0].checkpointsCleared).toBe(1);
  const reverseInputs = choices.map(() => reverse);
  for (let i = 0; i < 360 && state.finishSeconds === null; i++) {
    state = stepRace(course, state, reverseInputs, 1 / 60);
  }
  expect(state.finishSeconds).not.toBeNull();
  if (mode === 'split-screen') expect(state.winner).toBe(0);
  else expect(state.winner).toBeNull();
});
