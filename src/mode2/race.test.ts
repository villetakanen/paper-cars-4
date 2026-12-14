import { expect, test } from 'vitest';
import { STARTER_CITY, type CityDefinition } from '../city/index.js';
import { createRaceState, prepareRaceCourse, stepRace, type DriveInput, type RaceState } from './race.js';

const idle: DriveInput = { accelerate: false, brake: false, left: false, right: false };
const forward = { ...idle, accelerate: true };
const reverse = { ...idle, brake: true };
const city: CityDefinition = {
  id: 'authored-course',
  name: 'Authored Course',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => ({ x: 8, z, pieceId: 'pavement-road', rotation: 0 })),
  markers: {
    startFinish: { x: 8, z: 0 },
    routeCheckpoints: [{ x: 8, z: -2 }, { x: 8, z: -1 }],
    repairSlots: [{ x: 8, z: 1 }],
  },
};

test('takes an independent snapshot of the supplied city and refuses drafts', () => {
  const blocks = [...city.blocks];
  const course = prepareRaceCourse({ ...city, blocks });
  blocks.reverse();
  expect(course.city.blocks).toEqual(city.blocks);
  expect(course.checkpoints).toEqual(city.markers.routeCheckpoints);
  expect(course.city.markers.repairSlots).toEqual(city.markers.repairSlots);
  expect(createRaceState(course).cars.map(({ z }) => z)).toEqual([0, 0]);
  expect(() => prepareRaceCourse({ ...city, markers: { ...city.markers, repairSlots: [] } })).toThrow(/Repair slot/);
  expect(prepareRaceCourse(STARTER_CITY).checkpoints).toEqual(STARTER_CITY.markers.routeCheckpoints);
});

test('scores entries per player in course order and only finishes on re-entering Start / Finish', () => {
  const course = prepareRaceCourse(city);
  let race = createRaceState(course);
  function driveUntil(input: DriveInput, done: (state: RaceState) => boolean): void {
    for (let i = 0; i < 400 && !done(race); i += 1) {
      race = stepRace(course, race, [input, idle], 1 / 60);
    }
    expect(done(race)).toBe(true);
  }

  expect(race.winner).toBeNull();
  driveUntil(forward, (state) => state.cars[0].z < -0.65);
  expect(race.cars[0].checkpointsCleared).toBe(0);
  driveUntil(reverse, (state) => state.cars[0].z > -0.5);
  expect(race.winner).toBeNull();

  driveUntil(forward, (state) => state.cars[0].checkpointsCleared === 1);
  driveUntil(reverse, (state) => state.cars[0].checkpointsCleared === 2);
  expect(race.cars[1].checkpointsCleared).toBe(0);
  expect(race.winner).toBeNull();
  driveUntil(reverse, (state) => state.winner === 0);
  expect(stepRace(course, race, [forward, forward], 0.1)).toBe(race);
});

test('cars can cross gaps between road tiles without adding a readiness restriction', () => {
  const gap = { x: 8, z: -3 };
  const course = prepareRaceCourse({
    ...city,
    blocks: [...city.blocks.filter(({ z }) => z >= 0), { ...gap, pieceId: 'pavement-road', rotation: 0 }],
    markers: { ...city.markers, routeCheckpoints: [gap] },
  });
  let race = createRaceState(course);
  for (let i = 0; i < 120; i += 1) {
    race = stepRace(course, race, [forward, forward], 1 / 60);
  }
  expect(race.cars.map((car) => car.checkpointsCleared)).toEqual([1, 1]);
  expect(race.winner).toBeNull();
});
