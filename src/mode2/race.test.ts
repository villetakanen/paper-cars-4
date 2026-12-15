import { expect, test } from 'vitest';
import {
  BUILDING_BLOCK_PIECES,
  DRIVABLE_ROAD_BLOCK_PIECES,
  ROAD_BLOCK_PIECES,
  SCENERY_BLOCK_PIECES,
  STARTER_CITY,
  eraseCityBlock,
  gridCoordKey,
  placeCityBlock,
  type CityDefinition,
} from '../city/index.js';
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

test('classifies buildings, autumn trees, and raised terrain as obstacles while keeping roads, tunnels, and lawn passable', () => {
  const placedCatalogBlocks = ROAD_BLOCK_PIECES.map((piece, index) => ({
    x: 20 + index,
    z: 0,
    pieceId: piece.id,
    rotation: 90 as const,
  }));
  const catalogCourse = prepareRaceCourse({
    ...city,
    blocks: [...city.blocks, ...placedCatalogBlocks],
  });

  for (const piece of BUILDING_BLOCK_PIECES) {
    const coord = placedCatalogBlocks.find((b) => b.pieceId === piece.id)!;
    expect(catalogCourse.obstacles.has(gridCoordKey(coord)), piece.id).toBe(true);
  }

  for (const piece of SCENERY_BLOCK_PIECES) {
    const coord = placedCatalogBlocks.find((b) => b.pieceId === piece.id)!;
    const expectedObstacle = piece.id !== 'terrain-grass';
    expect(catalogCourse.obstacles.has(gridCoordKey(coord)), piece.id).toBe(expectedObstacle);
  }

  for (const piece of DRIVABLE_ROAD_BLOCK_PIECES) {
    const coord = placedCatalogBlocks.find((b) => b.pieceId === piece.id)!;
    expect(catalogCourse.obstacles.has(gridCoordKey(coord)), piece.id).toBe(false);
  }

  // A building or autumn tree placed between start (z = 0) and checkpoint (z = -2) stops forward travel;
  // replacing it with level lawn or erasing it opens the shortcut.
  const baseCourseCity: CityDefinition = {
    id: 'obstacle-test',
    name: 'Obstacle Test',
    cellSize: 1,
    blocks: [
      { x: 8, z: 1, pieceId: 'pavement-road', rotation: 0 },
      { x: 8, z: 0, pieceId: 'pavement-road', rotation: 0 },
      { x: 8, z: -2, pieceId: 'pavement-road', rotation: 0 },
    ],
    markers: {
      startFinish: { x: 8, z: 0 },
      routeCheckpoints: [{ x: 8, z: -2 }],
      repairSlots: [{ x: 8, z: 1 }],
    },
  };

  for (const blockerId of ['building-type-c', 'tree-oak-fall'] as const) {
    const blockedCity = placeCityBlock(baseCourseCity, blockerId, { x: 8, z: -1 }, 180)!;
    const blockedCourse = prepareRaceCourse(blockedCity);
    expect(blockedCourse.obstacles.has('8,-1')).toBe(true);

    let blockedRace = createRaceState(blockedCourse);
    for (let i = 0; i < 120; i += 1) {
      blockedRace = stepRace(blockedCourse, blockedRace, [forward, forward], 1 / 60);
    }
    expect(blockedRace.cars[0].z).toBeGreaterThanOrEqual(-0.5);
    expect(blockedRace.cars[0].checkpointsCleared).toBe(0);
  }

  const lawnCity = placeCityBlock(baseCourseCity, 'terrain-grass', { x: 8, z: -1 }, 90)!;
  const lawnCourse = prepareRaceCourse(lawnCity);
  expect(lawnCourse.obstacles.has('8,-1')).toBe(false);
  let lawnRace = createRaceState(lawnCourse);
  for (let i = 0; i < 120; i += 1) {
    lawnRace = stepRace(lawnCourse, lawnRace, [forward, forward], 1 / 60);
  }
  expect(lawnRace.cars.map((car) => car.checkpointsCleared)).toEqual([1, 1]);

  const erasedCity = eraseCityBlock(
    placeCityBlock(baseCourseCity, 'building-type-a', { x: 8, z: -1 }, 270)!,
    { x: 8, z: -1 },
  )!;
  const erasedCourse = prepareRaceCourse(erasedCity);
  expect(erasedCourse.obstacles.has('8,-1')).toBe(false);

  // Replacing or erasing a required marker tile prevents prepareRaceCourse from launching the draft.
  const invalidatedByReplace = placeCityBlock(baseCourseCity, 'tree-cone-fall', { x: 8, z: -2 }, 0)!;
  expect(() => prepareRaceCourse(invalidatedByReplace)).toThrow(/route checkpoint/);
  const invalidatedByErase = eraseCityBlock(baseCourseCity, { x: 8, z: 0 })!;
  expect(() => prepareRaceCourse(invalidatedByErase)).toThrow(/Start \/ Finish/);
});
