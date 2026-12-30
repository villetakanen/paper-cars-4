import { expect, test } from 'vitest';
import {
  BUILDING_BLOCK_PIECES,
  DRIVABLE_ROAD_BLOCK_PIECES,
  ROAD_BLOCK_PIECES,
  SCENERY_BLOCK_PIECES,
  STARTER_CITY,
  eraseCityBlock,
  generateBuildingDescriptor,
  gridCoordKey,
  placeCityBlock,
  type CityDefinition,
  type PlacedRoadBlock,
} from '../city/index.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import { createBridgeSpans } from '../city/bridge.js';
import { HEIGHT_STEP } from '../city/profile.js';
import { generateScenery, sceneryTreeTrunkRadius, type SceneryCell } from '../city/scenery.js';
import { carCorners, isCarPoseClear, resolveContacts } from './collision.js';
import { carVolume, vertices } from './contactGeometry.js';
import { createCourseGeometry } from './courseGeometry.js';
import {
  createRaceState, getRaceStartCue, MAX_FRAME_SECONDS, prepareRaceCourse, stepRace,
  type DriveInput, type RaceCar, type RaceCourse, type RaceState,
} from './race.js';

const idle: DriveInput = { accelerate: false, brake: false, left: false, right: false };
const forward = { ...idle, accelerate: true };
const reverse = { ...idle, brake: true };
const forwardLeft = { ...forward, left: true };
const forwardRight = { ...forward, right: true };
const city: CityDefinition = {
  id: 'authored-course',
  name: 'Authored Course',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => ({ x: 8, z, pieceId: 'road-straight', rotation: 90 })),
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

test('the prepared race keeps the painted layout and contacts only its solid objects', () => {
  const scenery: SceneryCell[] = [
    { x: 7, z: 0, use: 'industrial' },
    { x: 9, z: 0, use: 'woodland' },
    { x: 12, z: -2, use: 'industrial' },
    { x: 12, z: 0, use: 'industrial' },
    { x: 12, z: 2, use: 'industrial' },
  ];
  const source = { ...city, scenery, scenerySeed: 12 };
  const expected = generateScenery(source);
  const course = prepareRaceCourse(source);
  scenery.splice(0);
  expect(course.city.scenery).toHaveLength(5);
  expect(course.city.scenerySeed).toBe(12);
  expect(course.paintedScenery).toEqual(expected);
  expect(course.board.maxX).toBe(12.5);

  const atGround = (x: number, y: number, z: number) => ({
    archetype: 'sports' as const, heading: Math.PI / 2, x, y, z, grounded: true,
  });
  const workshop = expected.find(({ kind }) => kind === 'workshop')!;
  const tree = expected.find(({ kind }) => kind === 'tree')!;
  expect(workshop).toBeDefined();
  expect(tree).toBeDefined();
  for (const { x, y, z, height } of [workshop, tree]) {
    expect(isCarPoseClear(course, atGround(x, y, z))).toBe(false);
    expect(isCarPoseClear(course, { ...atGround(x, y + height + 0.1, z), grounded: false })).toBe(true);
  }
  // The car overlaps the crown's plan but fits underneath and beside the trunk.
  const clearUnderCrown = expected.filter(object => object.kind === 'tree').some(object => {
    const gap = (sceneryTreeTrunkRadius(object) + object.width / 2) / 2;
    return [-1, 1].some(side => {
      const x = object.x + side * (gap + CAR_ARCHETYPES.sports.width / 2);
      return isCarPoseClear(course, { ...atGround(x, object.y, object.z), heading: 0 });
    });
  });
  expect(clearUnderCrown).toBe(true);

  const motion = { velocityX: -1, velocityZ: 0, angularVelocity: 0, impact: 0 };
  const doorstep = workshop.x + workshop.width / 2 + CAR_ARCHETYPES.sports.length / 2;
  const before = { ...atGround(doorstep + 0.015, workshop.y, workshop.z), ...motion };
  const proposed = { ...before, x: doorstep - 0.015 };
  resolveContacts(course, [proposed], [before], () => ({ ...proposed }));
  expect(proposed.velocityX).toBeGreaterThan(motion.velocityX);

  const decorative = expected.find(({ x, y, z, kind }) =>
    x > 11 && kind === 'gravel' && isCarPoseClear(course, atGround(x, y, z)))!;
  expect(decorative).toBeDefined();
  const acrossGravel = { ...atGround(decorative.x, decorative.y, decorative.z), ...motion };
  resolveContacts(course, [acrossGravel], [{ ...acrossGravel, x: decorative.x + 0.015 }], () => ({ ...acrossGravel }));
  expect(acrossGravel.velocityX).toBe(motion.velocityX);
  expect(acrossGravel.impact).toBe(0);
});

test.each(['time-trial', 'split-screen'])('%s requires a ready grid, countdown and ordered return to finish', mode => {
  const solo = mode === 'time-trial';
  expect(() => prepareRaceCourse({ ...city, blocks: [], markers: {
    startFinish: null, routeCheckpoints: [], repairSlots: [],
  } })).toThrow();
  expect(() => prepareRaceCourse({ ...city, markers: {
    startFinish: city.markers.startFinish, routeCheckpoints: [], repairSlots: [],
  } })).toThrow(/checkpoint/i);
  const course = prepareRaceCourse(city);
  let race: RaceState = createRaceState(course, solo ? ['sports'] : ['sports', 'sports']);
  expect(race.cars).toHaveLength(solo ? 1 : 2);
  for (const car of race.cars) expect(car).toMatchObject({ z: 0, speed: 0, heading: 0 });
  const grid = race.cars;
  for (const cue of [3, 2, 1]) {
    expect(getRaceStartCue(race)).toBe(cue);
    race = stepRace(course, race, [forward, forward], 1);
    expect(race.cars).toBe(grid);
  }
  expect(getRaceStartCue(race)).toBe('GO!');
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
  if (!solo) expect(race.cars[1]?.checkpointsCleared).toBe(0);
  expect(race.finishSeconds).toBeNull();
  driveUntil(reverse, (state) => state.finishSeconds !== null);
  expect(race.winner).toBe(solo ? null : 0);
  expect(stepRace(course, race, [forward, forward], 0.1)).toBe(race);
});

test('cars can cross gaps between road tiles without adding a readiness restriction', () => {
  const gap = { x: 8, z: -3 };
  const course = prepareRaceCourse({
    ...city,
    blocks: [...city.blocks.filter(({ z }) => z >= 0), { ...gap, pieceId: 'road-straight', rotation: 90 }],
    markers: { ...city.markers, routeCheckpoints: [gap] },
  });
  let race: RaceState = atGo(createRaceState(course));
  for (let i = 0; i < 120; i += 1) {
    race = stepRace(course, race, [forward, forward], 1 / 60);
  }
  expect(race.cars.map((car) => car?.checkpointsCleared)).toEqual([1, 1]);
  expect(race.winner).toBeNull();
});

test('classifies buildings, autumn trees, and raised terrain as obstacles while keeping roads and lawn passable', () => {
  const placedCatalogBlocks = ROAD_BLOCK_PIECES.map((piece, index) => ({
    x: 20 + 4 * index,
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
    const key = gridCoordKey(coord);
    if (piece.id === 'overhead-lights') {
      expect(catalogCourse.obstacles.has(key)).toBe(false);
      expect([...catalogCourse.obstacles.keys()].filter((id) => id.startsWith(`${key}:`))).toHaveLength(2);
    } else {
      expect(catalogCourse.obstacles.has(key), piece.id).toBe(piece.id !== 'terrain-grass');
    }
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
      { x: 8, z: 1, pieceId: 'road-straight', rotation: 90 },
      { x: 8, z: 0, pieceId: 'road-straight', rotation: 90 },
      { x: 8, z: -2, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: {
      startFinish: { x: 8, z: 0 },
      routeCheckpoints: [{ x: 8, z: -2 }],
      repairSlots: [{ x: 8, z: 1 }],
    },
  };

  for (const blockerId of ['building-shopfront', 'tree-oak-fall'] as const) {
    const blockedCity = placeCityBlock(baseCourseCity, blockerId, { x: 8, z: -1 }, 180)!;
    const blockedCourse = prepareRaceCourse(blockedCity);
    expect(blockedCourse.obstacles.has('8,-1')).toBe(true);

    let blockedRace: RaceState = atGo(createRaceState(blockedCourse));
    for (let i = 0; i < 120; i += 1) {
      blockedRace = stepRace(blockedCourse, blockedRace, [forward, forward], 1 / 60);
    }
    const car = blockedRace.cars[0];
    const obstacle = blockedCourse.obstacles.get('8,-1')!;
    expect(car.z - extent(car, 'z')).toBeGreaterThanOrEqual(obstacle.maxZ - 1e-8);
    expect(blockedRace.cars[0].checkpointsCleared).toBe(0);
  }

  const lawnCity = placeCityBlock(baseCourseCity, 'terrain-grass', { x: 8, z: -1 }, 90)!;
  const lawnCourse = prepareRaceCourse(lawnCity);
  expect(lawnCourse.obstacles.has('8,-1')).toBe(false);
  let lawnRace: RaceState = atGo(createRaceState(lawnCourse));
  for (let i = 0; i < 120; i += 1) {
    lawnRace = stepRace(lawnCourse, lawnRace, [forward, forward], 1 / 60);
  }
  expect(lawnRace.cars.map((car) => car?.checkpointsCleared)).toEqual([1, 1]);

  const erasedCity = eraseCityBlock(
    placeCityBlock(baseCourseCity, 'building-rowhouse', { x: 8, z: -1 }, 270)!,
    { x: 8, z: -1 },
  )!;
  const erasedCourse = prepareRaceCourse(erasedCity);
  expect(erasedCourse.obstacles.has('8,-1')).toBe(false);

  // Erasing a required marker tile prevents the draft from launching.
  expect(placeCityBlock(baseCourseCity, 'tree-cone-fall', { x: 8, z: -2 }, 0)).toBeUndefined();
  const missingCheckpoint = eraseCityBlock(baseCourseCity, { x: 8, z: -2 })!;
  expect(() => prepareRaceCourse(missingCheckpoint)).toThrow(/route checkpoint/);
  const invalidatedByErase = eraseCityBlock(baseCourseCity, { x: 8, z: 0 })!;
  expect(() => prepareRaceCourse(invalidatedByErase)).toThrow(/Start \/ Finish/);
});

const openCity: CityDefinition = {
  ...city,
  blocks: [
    ...city.blocks,
    ...[{ x: 2, z: -6 }, { x: 14, z: 6 }].map((coord) => ({
      ...coord, pieceId: 'terrain-grass' as const, rotation: 0 as const,
    })),
  ],
};

function run(course: RaceCourse, state: RaceState, inputs: readonly DriveInput[], frames: number, dt = 1 / 120): RaceState {
  for (let frame = 0; frame < frames; frame += 1) state = stepRace(course, state, inputs, dt);
  return state;
}

// Set up an active driving fixture without adding a countdown bypass to the production API.
function atGo<T extends RaceState>(grid: T): T {
  return { ...grid, prestartRemainingSeconds: 0 };
}

test.each((['sports', 'truck'] as const).flatMap(archetype =>
  [0.3, CAR_ARCHETYPES[archetype].topSpeed].map(speed => [archetype, speed] as const),
))('%s stays grounded on the starter ramp and crest in both directions at speed %f', (archetype, speed) => {
    const course = prepareRaceCourse(STARTER_CITY);
    const grid = atGo(createRaceState(course, [archetype]));
    for (const direction of [-1, 1]) {
      const z = direction === -1 ? -1.42 : -2.58;
      const heading = direction === -1 ? 0 : Math.PI;
      const car = { ...grid.cars[0], x: 0, z, heading, y: course.sampleGround(0, z).y,
        velocityX: 0, velocityZ: direction * speed, speed };
      let race: RaceState = { ...grid, cars: [car] };
      for (let frame = 0; frame < 550 && Math.abs(race.cars[0].z - z) < 1.15; frame += 1) {
        const previous = race.cars[0];
        race = stepRace(course, race, [previous.speed <= speed ? forward : idle], 1 / 120);
        const next = race.cars[0];
        expect(next.y).toBeCloseTo(course.sampleGround(next.x, next.z).y, 10);
        expect(Math.abs(next.y - previous.y)).toBeLessThan(0.006);
        expect(next.grounded).toBe(true);
        expect(next.vy).toBe(0);
      }
      expect(direction * (race.cars[0].z - z)).toBeGreaterThan(1.15);
      expect(direction * (car.y - race.cars[0].y)).toBeCloseTo(HEIGHT_STEP, 6);
    }
  },
);

test.each(['sports', 'truck'] as const)('%s takes a traversable crest, scores on touchdown and regains grip', archetype => {
  const elevation = 4;
  const checkpoint = { x: 8, z: -1, elevation };
  const tile = (z: number, elevation: number) => ({
    x: 8, z, pieceId: 'road-straight', rotation: 90, elevation,
  } as const);
  const course = prepareRaceCourse({
    ...city,
    blocks: [
      tile(1, 0), tile(2, 0), ...[-1, -2, -3, -4].map(z => tile(z, elevation)),
    ],
    terrain: [
      { x: 8, z: 0, corners: { northwest: elevation, northeast: elevation, southwest: 0, southeast: 0 } },
      ...[-1, -2, -3, -4].map(z => ({ x: 8, z, corners: {
        northwest: elevation, northeast: elevation, southwest: elevation, southeast: elevation,
      } })),
    ],
    markers: { startFinish: { x: 8, z: 1 }, routeCheckpoints: [checkpoint], repairSlots: [{ x: 8, z: 2 }] },
  });
  const grid = atGo(createRaceState(course, [archetype]));
  const start = (speed: number, z: number): RaceState => ({ ...grid, cars: [{ ...grid.cars[0],
    x: 8, z, heading: 0, ...course.sampleGround(8, z), speed, velocityZ: -speed,
  }] });
  let slow = start(0.35, -0.22);
  for (let i = 0; i < 160 && slow.cars[0].checkpointsCleared === 0; i++) {
    slow = run(course, slow, [slow.cars[0].speed < 0.35 ? forward : idle], 1);
    expect(slow.cars[0].grounded).toBe(true);
  }
  expect(slow.cars[0].z).toBeLessThan(-0.5);
  expect(slow.cars[0].checkpointsCleared).toBe(1);

  // Cross far enough beyond the crest on the entry tick that the checkpoint is entered in flight.
  let flight = start(CAR_ARCHETYPES[archetype].topSpeed, -0.496);
  flight = run(course, flight, [forward], 1);
  const takeoff = flight.cars[0];
  expect(takeoff).toMatchObject({ grounded: false, checkpointsCleared: 0 });
  expect(takeoff.vy).toBeGreaterThan(0);
  expect(takeoff.z).toBeLessThan(-0.5);

  const straight = run(course, flight, [forward], 6).cars[0];
  flight = run(course, flight, [forwardRight], 6);
  expect(flight.cars[0]).toMatchObject({ grounded: false, checkpointsCleared: 0,
    heading: takeoff.heading, velocityX: takeoff.velocityX, velocityZ: takeoff.velocityZ,
    x: straight.x, y: straight.y, z: straight.z, vy: straight.vy });
  expect(flight.cars[0].steeringLevel).toBeGreaterThan(0);
  expect(flight.cars[0].y).toBeGreaterThan(course.sampleGround(takeoff.x, flight.cars[0].z).y);

  for (let i = 0; i < 80 && !flight.cars[0].grounded; i++) {
    expect(flight.cars[0].checkpointsCleared).toBe(0);
    flight = run(course, flight, [forward], 1);
  }
  const landed = flight.cars[0];
  expect(landed).toMatchObject({ grounded: true, checkpointsCleared: 1, vy: 0, y: elevation * HEIGHT_STEP });
  expect(landed.z).toBeGreaterThan(-1.5);
  expect(landed.landingLoad).toBeGreaterThan(0);
  const unloaded: RaceState = { ...flight, cars: [{ ...landed, landingLoad: 0 }] };
  const turn = run(course, flight, [{ ...idle, right: true }], 1).cars[0];
  const unladenTurn = run(course, unloaded, [{ ...idle, right: true }], 1).cars[0];
  expect(turn.heading).toBeGreaterThan(landed.heading);
  expect(turn.heading).toBeLessThan(unladenTurn.heading);
  const recovered = run(course, flight, [forward], 60).cars[0];
  expect(recovered).toMatchObject({ grounded: true, checkpointsCleared: 1, vy: 0 });
  expect(recovered.z).toBeLessThan(landed.z - 1);
  expect(recovered.landingLoad).toBeLessThan(landed.landingLoad * 0.16);
});

test('hits the starter cliff face from below without climbing it at top speed', () => {
  const course = prepareRaceCourse(STARTER_CITY);
  const grid = atGo(createRaceState(course, ['sports']));
  const speed = CAR_ARCHETYPES.sports.topSpeed;
  const cliffX = 3.5;
  const x = cliffX - 0.4;
  const z = 2;
  const ground = course.sampleGround(x, z);
  let race: RaceState = { ...grid, cars: [{ ...grid.cars[0], x, z, ...ground, heading: Math.PI / 2,
    velocityX: speed, velocityZ: 0, speed }] };
  let impact = 0;
  for (let frame = 0; frame < 40; frame += 1) {
    race = stepRace(course, race, [forward], 1 / 120);
    const car = race.cars[0];
    impact = Math.max(impact, car.impact);
    for (const [cornerX] of carCorners(car)) expect(cornerX).toBeLessThanOrEqual(cliffX);
    expect(car).toMatchObject({ grounded: true, y: ground.y, vy: 0 });
  }
  expect(impact).toBeGreaterThan(0.5);
});

test('drives off the upper starter cliff edge and falls onto the lower surface', () => {
  const course = prepareRaceCourse(STARTER_CITY);
  const grid = atGo(createRaceState(course, ['sports']));
  const speed = CAR_ARCHETYPES.sports.topSpeed;
  const cliffX = 3.5;
  const x = cliffX + 0.4;
  const z = 2;
  const upper = course.sampleGround(x, z);
  const lower = course.sampleGround(2.55, z); // Pavement in the lower runout.
  expect(upper.y).toBeGreaterThan(lower.y);
  let race: RaceState = { ...grid, cars: [{ ...grid.cars[0], x, z, ...upper, heading: -Math.PI / 2,
    velocityX: -speed, velocityZ: 0, speed }] };
  let lastAir: RaceCar | undefined;
  for (let frame = 0; frame < 60; frame += 1) {
    const previous = race.cars[0];
    race = stepRace(course, race, [forward], 1 / 120);
    const car = race.cars[0];
    expect(car.impact).toBe(0);
    if (car.grounded) {
      if (lastAir) break;
      expect(car.y).toBe(upper.y);
    } else {
      expect(car.x).toBeLessThan(cliffX);
      expect(car.y).toBeGreaterThan(lower.y);
      expect(car.y).toBeLessThan(previous.y);
      expect(car.vy).toBeLessThan(previous.vy);
      lastAir = car;
    }
  }
  expect(lastAir?.y).toBeLessThan((upper.y + lower.y) / 2);
  const landed = race.cars[0];
  expect(landed).toMatchObject({ grounded: true, vy: 0, ...lower });
  expect(course.sampleGround(landed.x, landed.z)).toEqual(lower);
  expect(landed.landingLoad).toBeGreaterThan(0);
  for (const [cornerX] of carCorners(landed)) expect(cornerX).toBeLessThan(cliffX);
});

const crossingCity: CityDefinition = {
  ...city,
  blocks: [...city.blocks,
    ...[-1, 0, 1].map((x) => ({ x, z: 0, pieceId: 'road-straight' as const, rotation: 180 as const, elevation: 3 })),
    ...[-1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'road-straight' as const, rotation: 90 as const, elevation: 7 })),
  ],
  terrain: [
    { x: 0, z: -1, step: 7 }, { x: 0, z: 1, step: 7 },
    ...[-1, 0, 1].map((x) => ({ x, z: 0, step: 3 })),
  ].map(({ x, z, step }) => ({
    x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step },
  })),
};

test.each([false, true])('crosses the starter bridge both ways above and below with reversed block order %s', (reversed) => {
  const course = prepareRaceCourse({
    ...STARTER_CITY,
    blocks: reversed ? [...STARTER_CITY.blocks].reverse() : STARTER_CITY.blocks,
  });
  const start = atGo(createRaceState(course, ['sports', 'jeep']));
  const crossingX = -9;
  for (const direction of [-1, 1]) {
    let race: RaceState = { ...start, cars: [
      { ...moving(start.cars[0], crossingX, -direction * 0.8, direction < 0 ? 0 : Math.PI, 2), y: 7 * HEIGHT_STEP },
      { ...moving(start.cars[1], crossingX - direction * 0.8, 0, direction * Math.PI / 2, 2), y: 3 * HEIGHT_STEP },
    ] };
    for (let tick = 0; tick < 87; tick += 1) {
      race = stepRace(course, race, [forward, forward], 1 / 120);
      for (const [index, y] of [7 * HEIGHT_STEP, 3 * HEIGHT_STEP].entries()) {
        const car = race.cars[index]!;
        expect(car.y).toBeCloseTo(y);
        expect(car.impact).toBe(0);
        expect(car.surface).toBe('road');
      }
    }
    expect(direction * race.cars[0].z).toBeGreaterThan(0.7);
    expect(direction * (race.cars[1]!.x - crossingX)).toBeGreaterThan(0.7);
  }
});

test.each([3, 7])('spawns every solo and split-screen car choice on the selected crossing step %s', (elevation) => {
  const marker = { x: 0, z: 0, elevation };
  const otherDeck = { ...marker, elevation: elevation === 3 ? 7 : 3 };
  const course = prepareRaceCourse({
    ...crossingCity,
    markers: { ...crossingCity.markers, startFinish: marker, routeCheckpoints: [otherDeck] },
  });
  for (const first of CAR_IDS) {
    for (const choices of [[first] as const, ...CAR_IDS.map((second) => [first, second] as const)]) {
      const state = atGo(createRaceState(course, choices));
      for (const car of state.cars) {
        expect(car).toMatchObject({ y: elevation * HEIGHT_STEP, grounded: true, surface: 'road' });
        expect(isCarPoseClear(course, car!)).toBe(true);
      }
      expect(stepRace(course, state, [], 1 / 120).cars).toEqual(state.cars);
    }
  }
});

test('legacy cell entry accepts level lawn while an explicitly marked road needs road contact', () => {
  const checkpoint = city.markers.routeCheckpoints[0]!;
  for (const elevation of [undefined, 0]) {
    const course = prepareRaceCourse({ ...city, markers: {
      ...city.markers, routeCheckpoints: [{ ...checkpoint, elevation }],
    } });
    const start = atGo(createRaceState(course, ['sports']));
    const car = moving(start.cars[0], checkpoint.x + 0.48, checkpoint.z + 0.56, 0, 1.5);
    const crossed = run(course, { ...start, cars: [car] }, [forward], 10).cars[0];
    expect(crossed.z).toBeLessThan(checkpoint.z + 0.5);
    expect(crossed.surface).toBe('grass');
    expect(crossed.checkpointsCleared).toBe(elevation === undefined ? 1 : 0);
  }
});

test('clears an explicit checkpoint and finishes when approaching their decks across the verge', () => {
  const startFinish = { x: 8, z: 0, elevation: 0 };
  const checkpoint = { x: 8, z: -1, elevation: 0 };
  const course = prepareRaceCourse({ ...openCity, markers: {
    ...openCity.markers, startFinish, routeCheckpoints: [checkpoint],
  } });
  const start = atGo(createRaceState(course, ['sports']));

  function enterVerge(state: RaceState, marker: typeof checkpoint): RaceState {
    const car = moving(state.cars[0], marker.x + 0.51, marker.z + 0.2, -Math.PI / 2, 1.5);
    const onLawn = run(course, { ...state, cars: [car] }, [forward], 3);
    expect(onLawn.cars[0].x).toBeLessThan(marker.x + 0.5);
    expect(onLawn.cars[0].surface).toBe('grass');
    expect(onLawn.cars[0].checkpointsCleared).toBe(car.checkpointsCleared);
    expect(onLawn.finishSeconds).toBeNull();
    return onLawn;
  }

  const cleared = run(course, enterVerge(start, checkpoint), [forward], 34);
  expect(cleared.cars[0].surface).toBe('road');
  expect(cleared.cars[0].checkpointsCleared).toBe(1);
  expect(cleared.finishSeconds).toBeNull();

  const onStart = { ...start.cars[0], checkpointsCleared: 1 };
  expect(stepRace(course, { ...start, cars: [onStart] }, [idle], 1 / 120).finishSeconds).toBeNull();

  const finished = run(course, enterVerge(cleared, startFinish), [forward], 34);
  expect(finished.cars[0].surface).toBe('road');
  expect(finished.finishSeconds).not.toBeNull();
});

test('spawns on a hillside at the local ramp height and follows it through GO', () => {
  const coord = { x: 0, z: -1 };
  const source: CityDefinition = {
    ...crossingCity,
    blocks: crossingCity.blocks.map((block) => block.x === coord.x && block.z === coord.z
      ? { ...block, elevation: 5, slope: { highElevation: 7, uphill: 'south' } } : block),
    terrain: crossingCity.terrain!.map((tile) => tile.x === coord.x && tile.z === coord.z
      ? { ...tile, corners: { northwest: 5, northeast: 5, southwest: 7, southeast: 7 } } : tile),
    markers: { ...crossingCity.markers, startFinish: coord },
  };
  for (const startFinish of [coord, { ...coord, elevation: 5 }]) {
    const course = prepareRaceCourse({ ...source, markers: { ...source.markers, startFinish } });
    const state = atGo(createRaceState(course, ['rally']));
    const first = state.cars[0];
    expect(first).toMatchObject({ ...coord, y: 6 * HEIGHT_STEP, grounded: true, surface: 'road' });
    const moved = run(course, state, [forward], 18).cars[0];
    expect(moved.z).toBeLessThan(first.z);
    expect(moved.y).toBeLessThan(first.y);
    expect(moved.y).toBeCloseTo((6 + 2 * (moved.z - coord.z)) * HEIGHT_STEP);

    const bank = 0.1;
    const bankedCourse: RaceCourse = { ...course, sampleGround(x, z, referenceY) {
      const ground = course.sampleGround(x, z, referenceY === undefined ? undefined : referenceY - bank * x);
      return { ...ground, y: ground.y + bank * x };
    } };
    const grid = createRaceState(bankedCourse, ['sports', 'truck']);
    const staged = stepRace(bankedCourse, grid, [forward, forward], 1);
    expect(staged.cars).toBe(grid.cars);
    const pitch = -Math.atan(2 * HEIGHT_STEP / source.cellSize);
    for (const car of grid.cars) {
      expect(car.pitch).toBeCloseTo(pitch);
      expect(car.roll).toBeCloseTo(Math.atan(bank));
      expect(car).toMatchObject({ grounded: true, vy: 0, pitchRate: 0 });
    }
  }
});

test('split-screen scores vertically aligned 3/7 checkpoints independently and in order', () => {
  const course = prepareRaceCourse({
    ...crossingCity,
    markers: { ...crossingCity.markers, routeCheckpoints: [
      { x: 0, z: 0, elevation: 7 }, { x: 0, z: 0, elevation: 3 },
    ] },
  });
  function approach(car: RaceCar, deck: 3 | 7): RaceCar {
    const upper = deck === 7;
    return { ...moving(car, upper ? 0 : -0.56, upper ? -0.56 : 0, upper ? Math.PI : Math.PI / 2, 1.5),
      y: deck * HEIGHT_STEP };
  }
  const start = atGo(createRaceState(course, ['sports', 'jeep']));
  const first = run(course, { ...start, cars: [approach(start.cars[0], 7), approach(start.cars[1], 3)] },
    [forward, forward], 40);
  expect(first.cars.map((car) => car?.checkpointsCleared)).toEqual([1, 0]);
  expect(first.cars.map((car) => car?.impact)).toEqual([0, 0]);
  const second = run(course, { ...first, cars: [approach(first.cars[0], 3), approach(first.cars[1]!, 7)] },
    [forward, forward], 40);
  expect(second.cars.map((car) => car?.checkpointsCleared)).toEqual([2, 1]);
  expect(second.cars.map((car) => car?.impact)).toEqual([0, 0]);
});

test('Time Trial finishes on the selected Start / Finish deck after the aligned checkpoint', () => {
  const startFinish = { x: 0, z: 0, elevation: 7 };
  const course = prepareRaceCourse({
    ...crossingCity,
    markers: { ...crossingCity.markers, startFinish, routeCheckpoints: [{ ...startFinish, elevation: 3 }] },
  });
  const start = atGo(createRaceState(course, ['sports']));
  function enter(state: RaceState, deck: 3 | 7) {
    const upper = deck === 7;
    const car = moving(state.cars[0], upper ? 0 : -0.56, upper ? -0.56 : 0, upper ? Math.PI : Math.PI / 2, 1.5);
    return run(course, { ...state, cars: [{ ...car, y: deck * HEIGHT_STEP }] }, [forward], 10);
  }
  const checkpoint = enter(start, 3);
  expect(checkpoint.cars[0].checkpointsCleared).toBe(1);
  expect(enter(checkpoint, 3).finishSeconds).toBeNull();
  const finish = enter(checkpoint, 7);
  expect(finish.finishSeconds).not.toBeNull();
  expect(finish.cars[0].y).toBe(7 * HEIGHT_STEP);
});

test('a five-level spiral keeps aligned checkpoints distinct and carries cars over the ramp joins', () => {
  const floors = [0, 4, 8, 12, 16];
  const markers = floors.map((elevation) => ({ x: 1, z: 0, elevation }));
  const blocks = floors.flatMap((elevation): PlacedRoadBlock[] => {
    const level: PlacedRoadBlock[] = [
      { pieceId: 'road-bend', rotation: 270, x: 0, z: 0, elevation },
      { pieceId: 'road-straight', rotation: 180, x: 1, z: 0, elevation },
    ];
    if (elevation === 16) return level;
    return [...level,
      { pieceId: 'road-bend', rotation: 0, x: 2, z: 0, elevation },
      { pieceId: 'road-straight', rotation: 270, x: 2, z: 1, elevation,
        slope: { highElevation: elevation + 2, uphill: 'south' } },
      { pieceId: 'road-bend', rotation: 90, x: 2, z: 2, elevation: elevation + 2 },
      { pieceId: 'road-straight', rotation: 180, x: 1, z: 2, elevation: elevation + 2 },
      { pieceId: 'road-bend', rotation: 180, x: 0, z: 2, elevation: elevation + 2 },
      { pieceId: 'road-straight', rotation: 90, x: 0, z: 1, elevation: elevation + 2,
        slope: { highElevation: elevation + 4, uphill: 'north' } },
    ];
  });
  const course = prepareRaceCourse({
    ...city, blocks,
    markers: {
      startFinish: markers[0]!, routeCheckpoints: markers.slice(1),
      repairSlots: [{ x: 1, z: 2, elevation: 2 }],
    },
  });
  const start = atGo(createRaceState(course, ['sports']));
  const approach = (race: RaceState, elevation: number) => run(course, { ...race, cars: [{
    ...moving(race.cars[0], 0.44, 0, Math.PI / 2, 1.5), y: elevation * HEIGHT_STEP,
  }] }, [forward], 10);
  let race = approach(start, 16);
  expect(race.cars[0].checkpointsCleared).toBe(0);
  for (const [index, elevation] of floors.slice(1).entries()) {
    race = approach(race, elevation);
    expect(race.cars[0]).toMatchObject({ y: elevation * HEIGHT_STEP, checkpointsCleared: index + 1 });
    // Sample both directions across a real ramp/high-corner join at each level.
    for (const uphill of [false, true]) {
      const z = uphill ? 0.56 : 0.44;
      const y = course.sampleGround(0, z, elevation * HEIGHT_STEP).y;
      const car = moving(race.cars[0], 0, z, uphill ? 0 : Math.PI, 1.5);
      const traversed = run(course, { ...race, cars: [{ ...car, y }] }, [forward], 10).cars[0];
      expect(traversed.impact).toBe(0);
      expect(traversed.grounded).toBe(true);
      expect(uphill ? traversed.z < 0.5 : traversed.z > 0.5).toBe(true);
      expect(traversed.y).toBeCloseTo((elevation - 2 * Math.max(0, traversed.z - 0.5)) * HEIGHT_STEP);
    }
  }
  expect(approach(race, 16).finishSeconds).toBeNull();
  expect(approach(race, 0).finishSeconds).not.toBeNull();
});

test('a grounded car keeps driving when the other deck has to roll back a blocked car', () => {
  const course = prepareRaceCourse(crossingCity);
  const start = createRaceState(course, ['jeep', 'sports']);
  const halfSlot = (CAR_ARCHETYPES.jeep.width + 0.01) / 2;
  const field = {
    ...course,
    board: { ...course.board, minX: -halfSlot },
    obstacles: new Map([['slot wall', { minX: halfSlot, maxX: 1, minZ: -1, maxZ: 1 }]]),
  };
  const parked = { ...start.cars[0], x: 0, z: 0, heading: 0, y: 7 * HEIGHT_STEP };
  const stuck = { ...parked, heading: 0.1 };
  const before = { ...start.cars[1], x: 0, z: 0.02, heading: 0, y: 3 * HEIGHT_STEP };
  const driving = { ...before, z: 0 };
  expect(isCarPoseClear(field, parked, before)).toBe(true);
  expect(isCarPoseClear(field, stuck)).toBe(false);
  expect(isCarPoseClear(field, driving, parked)).toBe(true);

  resolveContacts(field, [stuck, driving], [parked, before], () => ({ ...stuck }));

  expect(stuck).toMatchObject({ x: parked.x, z: parked.z, heading: parked.heading });
  expect(driving.z).toBe(0);
});

test('a rising approach reaches the bridge across the terrain wall without hitting the slab', () => {
  const approach = ({ x, z }: { x: number; z: number }) => x === 0 && z === -1;
  const course = prepareRaceCourse({
    ...crossingCity,
    blocks: crossingCity.blocks.map((block) => approach(block)
      ? { ...block, elevation: 6, slope: { highElevation: 7, uphill: 'south' } } : block),
    terrain: crossingCity.terrain!.map((tile) => approach(tile)
      ? { ...tile, corners: { northwest: 6, northeast: 6, southwest: 7, southeast: 7 } } : tile),
  });
  const start = atGo(createRaceState(course, ['sports']));
  const z = -0.85;
  let race: RaceState = { ...start,
    cars: [{ ...moving(start.cars[0], 0, z, Math.PI, 1.5), y: course.heightProfile.offset(0, z) }],
  };
  for (let tick = 0; tick < 60; tick += 1) {
    race = stepRace(course, race, [forward], 1 / 120);
    expect(race.cars[0].impact).toBe(0);
  }
  expect(race.cars[0].z).toBeGreaterThan(0.1);
  expect(race.cars[0].y).toBeCloseTo(7 * HEIGHT_STEP);
});

test('bridge contacts protect the exposed edges, respect vertical separation, and retain the deck after rebound', () => {
  const blocks = crossingCity.blocks.filter(({ x, z }) => x !== 0 || z !== 1);
  const shoulders = [-1, 1].flatMap(x => [-1, 1].map(z => ({
    x, z, corners: { northwest: 3, northeast: 3, southeast: 3, southwest: 3 },
  })));
  const course = prepareRaceCourse({ ...crossingCity, blocks, terrain: [...crossingCity.terrain!, ...shoulders] });
  const spans = createBridgeSpans(blocks, course.city.cellSize, course.heightProfile);
  expect(spans.map(({ block }) => block.elevation)).toEqual([7]);
  const [span] = spans;
  expect(span?.guardrails).toHaveLength(3);
  // All four pillar footprints overlap the lower street at this crossing.
  expect(span?.pillars).toHaveLength(0);
  const start = atGo(createRaceState(course, ['sports', 'sports']));
  const upper = { ...moving(start.cars[0], 0, 0, Math.PI, 2), y: 7 * HEIGHT_STEP };
  const lower = { ...moving(start.cars[1], 0, 0, Math.PI / 2, 2), y: 3 * HEIGHT_STEP };
  const first = stepRace(course, { ...start, cars: [upper, lower] }, [forward, forward], 1 / 120);
  expect(first.cars.map((car) => car?.impact)).toEqual([0, 0]);
  expect(first.cars[0].y).toBeCloseTo(7 * HEIGHT_STEP);
  expect(first.cars[1]!.y).toBeCloseTo(3 * HEIGHT_STEP);
  let race: RaceState = first;
  let peakImpact = 0;
  for (let tick = 0; tick < 40; tick += 1) {
    race = stepRace(course, race, [forward, forward], 1 / 120);
    peakImpact = Math.max(peakImpact, race.cars[0].impact);
    expect(race.cars[0].y).toBeCloseTo(7 * HEIGHT_STEP);
    expect(race.cars[0].z + extent(race.cars[0], 'z')).toBeLessThan(0.461);
  }
  expect(peakImpact).toBeGreaterThan(0);
  expect(race.cars[1]!.x).toBeGreaterThan(0.65);

  const opponent = { ...moving(start.cars[1], 0, 0.4, 0, 2), y: 7 * HEIGHT_STEP };
  const sameDeck = run(course, { ...start, cars: [upper, opponent] }, [forward, forward], 8);
  expect(sameDeck.cars[0].impact).toBeGreaterThan(0);
  expect(sameDeck.cars[1]!.impact).toBeGreaterThan(0);

  const withoutLowerStreet = blocks.filter(({ x, z, elevation }) => x !== 0 || z !== 0 || elevation !== 3);
  const supported = prepareRaceCourse({ ...course.city, blocks: withoutLowerStreet });
  const [supportedSpan] = createBridgeSpans(withoutLowerStreet, supported.city.cellSize, supported.heightProfile);
  expect(supportedSpan?.pillars).toHaveLength(4);
  const post = supportedSpan!.pillars.find(({ minX, maxZ }) => minX > 0 && maxZ < 0)!;
  const supportApproach = moving(lower, (post.minX + post.maxX) / 2, 0, 0, 2);
  let under: RaceState = { ...start, cars: [supportApproach] };
  let postImpact = 0;
  for (let tick = 0; tick < 22; tick += 1) {
    under = stepRace(supported, under, [forward], 1 / 120);
    postImpact = Math.max(postImpact, under.cars[0].impact);
    expect(under.cars[0].y).toBeCloseTo(3 * HEIGHT_STEP);
  }
  expect(postImpact).toBeGreaterThan(0);
  expect(under.cars[0].z - extent(under.cars[0], 'z')).toBeGreaterThanOrEqual(post.maxZ - 1e-8);
});

test('two cars pinned against a bridge end rail roll back and back out along the upper deck', () => {
  const blocks = crossingCity.blocks.filter(({ x, z }) => x !== 0 || z !== 1);
  const course = prepareRaceCourse({ ...crossingCity, blocks });
  const start = atGo(createRaceState(course, ['jeep', 'sports']));
  const span = createBridgeSpans(blocks, course.city.cellSize, course.heightProfile)
    .find(({ block }) => block.x === 0 && block.z === 0 && block.elevation === 7);
  const endRail = span!.guardrails.find(({ minZ }) => minZ > 0)!;
  const height = span!.slab.maxY;
  // The Jeep presses the lighter Sports Car into the end rail. The two
  // contacts compete for space, even after retrying at the Jeep's old heading.
  const sports = { ...moving(start.cars[1], 0,
    endRail.minZ - CAR_ARCHETYPES.sports.length / 2 - 0.0001, Math.PI, 0), y: height };
  const jeep = { ...moving(start.cars[0], 0,
    sports.z - (CAR_ARCHETYPES.jeep.length + CAR_ARCHETYPES.sports.length) / 2 - 0.0001,
    Math.PI, CAR_ARCHETYPES.jeep.topSpeed), y: height, steeringLevel: 0.5 };
  expect(isCarPoseClear(course, jeep, sports)).toBe(true);
  expect(isCarPoseClear(course, sports)).toBe(true);
  const approach = { ...start, cars: [jeep, sports] } satisfies RaceState;
  const inputs = [forwardRight, idle];
  const free = stepRace(course, { ...approach, cars: [jeep] }, inputs, 1 / 120).cars[0];
  expect(free.heading).toBeGreaterThan(jeep.heading);
  expect(free.corneringLoad).toBeGreaterThan(0);
  let race = stepRace(course, approach, inputs, 1 / 120);
  for (const [index, before] of [jeep, sports].entries()) {
    expect(race.cars[index]).toMatchObject({
      x: before.x, z: before.z, heading: before.heading, grounded: true, y: height,
    });
    expect(race.cars[index]!.impact).toBeGreaterThan(0);
  }
  expect(race.cars[0].steeringLevel).toBeCloseTo(0.5 + 1 / 12, 10);
  expect(race.cars[0].corneringLoad).toBe(0);

  for (let tick = 0; tick < 240; tick += 1) {
    const rearZ = race.cars[0].z;
    race = stepRace(course, race, [rearZ > -0.95 ? reverse : idle, rearZ < -0.55 ? reverse : idle], 1 / 120);
    const [rear, front] = race.cars;
    expect(isCarPoseClear(course, rear, front)).toBe(true);
    expect(isCarPoseClear(course, front!)).toBe(true);
    for (const car of race.cars) expect(car).toMatchObject({ grounded: true, y: height, surface: 'road' });
    if (front!.z + extent(front!, 'z') < span!.slab.minZ) break;
  }
  for (const car of race.cars) expect(car!.z + extent(car!, 'z')).toBeLessThan(span!.slab.minZ);
});

test.each([
  ['Time Trial', ['sports']],
  ['split-screen', ['sports', 'jeep']],
] as const)('%s keeps the grid frozen through 3/2/1, then takes held input and clears GO', (_mode, choices) => {
  const course = prepareRaceCourse(openCity);
  const grid = createRaceState(course, choices);
  const held = [forwardLeft, { ...forwardRight, handbrake: true }];
  let race = grid;
  for (const cue of [3, 2, 1] as const) {
    expect(getRaceStartCue(race)).toBe(cue);
    // Use real frame-sized updates, with the last sample just before the cue changes.
    race = run(course, race, held, 143, 1 / 144);
    expect(getRaceStartCue(race)).toBe(cue);
    expect(race).toMatchObject({ cars: grid.cars, elapsedSeconds: 0, stepRemainderSeconds: 0,
      winner: null, finishSeconds: null });
    race = stepRace(course, race, held, 1 / 144);
  }
  expect(race).toMatchObject({ cars: grid.cars, elapsedSeconds: 0, stepRemainderSeconds: 0,
    prestartRemainingSeconds: 0, winner: null, finishSeconds: null });
  expect(getRaceStartCue(race)).toBe('GO!');
  const firstTick = stepRace(course, race, held, 1 / 120);
  expect(firstTick.cars[0]).toMatchObject({ steeringLevel: -1 / 12, checkpointsCleared: 0 });
  expect(firstTick.cars[0].speed).toBeGreaterThan(0);
  if (choices.length === 2) {
    expect(firstTick.cars[1]).toMatchObject({ steeringLevel: 1 / 12, checkpointsCleared: 0 });
    expect(firstTick.cars[1]!.speed).toBeGreaterThan(0);
  }

  const idleDuringGo = run(course, race, [], 71);
  expect(idleDuringGo.elapsedSeconds).toBeCloseTo(71 / 120, 10);
  expect(idleDuringGo.cars).toEqual(grid.cars);
  expect(getRaceStartCue(idleDuringGo)).toBe('GO!');
  expect(getRaceStartCue(stepRace(course, idleDuringGo, [], 1 / 120))).toBeNull();
  const late = stepRace(course, grid, held, 3.75);
  expect(late.elapsedSeconds).toBe(0.75);
  expect(getRaceStartCue(late)).toBeNull();
  expect(late.cars).toEqual(stepRace(course, race, held, MAX_FRAME_SECONDS).cars);
});

test.each([
  ['Time Trial', ['sports']],
  ['split-screen', ['sports', 'jeep']],
] as const)('%s runs the same active ticks when a frame straddles GO', (_mode, choices) => {
  const course = prepareRaceCourse(openCity);
  const grid = createRaceState(course, choices);
  const held = [forwardLeft, forwardRight];
  const tick = 1 / 120;
  const before = run(course, grid, held, 89, 1 / 30);
  expect(getRaceStartCue(before)).toBe(1);
  const onGo = stepRace(course, before, held, 1 / 30);
  expect(onGo.elapsedSeconds).toBeCloseTo(0, 12);
  expect(onGo.cars).toEqual(grid.cars);
  const across = stepRace(course, before, held, 1 / 30 + 2.5 * tick);
  const split = stepRace(course, onGo, held, 2.5 * tick);
  expect(getRaceStartCue(onGo)).toBe('GO!');
  expect(getRaceStartCue(across)).toBe(getRaceStartCue(split));
  expect(across.elapsedSeconds).toBeCloseTo(2.5 * tick, 12);
  expect(across.elapsedSeconds).toBeCloseTo(split.elapsedSeconds, 12);
  expect(across.cars).toEqual(run(course, onGo, held, 2).cars);
  expect(across.cars).toEqual(split.cars);
  expect(across.stepRemainderSeconds).toBeCloseTo(tick / 2, 12);
  expect(stepRace(course, across, held, tick / 2).cars).toEqual(run(course, onGo, held, 3).cars);

  // Even a capped wall-time interval runs every tick when its active tail fits the cap.
  const hitch = stepRace(course, grid, held, 3 + 6 * tick);
  expect(hitch.elapsedSeconds).toBeCloseTo(6 * tick, 12);
  expect(hitch.cars).toEqual(run(course, onGo, held, 6).cars);
});

function moving(car: RaceCar, x: number, z: number, heading: number, speed: number): RaceCar {
  return { ...car, x, z, heading, speed, velocityX: speed * Math.sin(heading), velocityZ: -speed * Math.cos(heading) };
}

function extent(car: RaceCar, axis: 'x' | 'z'): number {
  const { width, length } = CAR_ARCHETYPES[car.archetype];
  const sin = Math.abs(Math.sin(car.heading));
  const cos = Math.abs(Math.cos(car.heading));
  return axis === 'x' ? (width * cos + length * sin) / 2 : (width * sin + length * cos) / 2;
}

test('preserves established starts for every archetype pairing at the new body sizes', () => {
  const course = prepareRaceCourse(city);
  expect(createRaceState(course).cars.map((car) => car.archetype)).toEqual(['sports', 'sports']);
  const establishedLanes: Record<string, number> = {
    'sports+sports': 0.11, 'family+sports': 0.11125, 'jeep+sports': 0.1175,
    'family+family': 0.1125, 'family+jeep': 0.11875,
  };
  for (const first of CAR_IDS) {
    const solo = createRaceState(course, [first]);
    expect(solo.cars).toHaveLength(1);
    expect(solo.cars[0]).toMatchObject({ ...course.start, archetype: first });
    for (const second of CAR_IDS) {
      const [a, b] = createRaceState(course, [first, second]).cars;
      const lane = establishedLanes[[first, second].sort().join('+')] ?? 0.125;
      expect(a).toMatchObject({ ...course.start, x: course.start.x - lane });
      expect(b).toMatchObject({ ...course.start, x: course.start.x + lane });
      expect(a.x + extent(a, 'x')).toBeLessThan(b.x - extent(b, 'x'));
      expect(a.x - extent(a, 'x')).toBeGreaterThan(course.board.minX);
      expect(b.x + extent(b, 'x')).toBeLessThan(course.board.maxX);
      expect([a.archetype, b.archetype]).toEqual([first, second]);
    }
  }
});

test('newly supported starts launch with the same deterministic poses used for validation', () => {
  const start = { x: 1, z: 1 };
  const sweeping = { x: 0, z: 0, pieceId: 'road-curve', rotation: 0 } as const;
  const source: CityDefinition = {
    ...city,
    blocks: [sweeping,
      { x: -1, z: 0, pieceId: 'road-straight', rotation: 0 },
      { x: 1, z: 2, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: { startFinish: start, routeCheckpoints: [{ x: -1, z: 0 }], repairSlots: [{ x: 1, z: 2 }] },
  };
  const validated = createCourseGeometry(source.blocks, source.cellSize, source.id).startResolver(start);
  const course = prepareRaceCourse(source);
  for (const first of CAR_IDS) {
    for (const choices of [[first] as const, ...CAR_IDS.map((second) => [first, second] as const)]) {
      const spawned = () => createRaceState(course, choices).cars.map((car) => {
        const { x, z, heading, archetype, y, grounded } = car!;
        expect({ x: Math.floor(x + 0.5), z: Math.floor(z + 0.5) }).toEqual(start);
        return { x, z, heading, archetype, y, grounded };
      });
      const expected = validated(choices);
      expect(spawned()).toEqual(expected);
      expect(createRaceState(prepareRaceCourse(source), choices)).toEqual(createRaceState(course, choices));
      const race = atGo(createRaceState(course, choices));
      const firstTick = stepRace(course, race, [], 1 / 120);
      expect(firstTick.elapsedSeconds).toBe(1 / 120);
      for (const [index, car] of firstTick.cars.entries()) {
        expect(car).toMatchObject(expected![index]!);
      }
    }
  }
});

test('keeps exact legacy start positions and heading on a quarter-turned road', () => {
  const turned = placeCityBlock(city, 'road-straight', city.markers.startFinish!, 0)!;
  const course = prepareRaceCourse(turned);
  const heading = Math.PI / 2;
  expect(createRaceState(course, ['jeep']).cars[0]).toMatchObject({ x: 8, z: 0, heading });
  expect(createRaceState(course, ['sports', 'jeep']).cars.map(({ x, z, heading }) => ({ x, z, heading })))
    .toEqual([{ x: 8, z: -0.11750000000000001, heading }, { x: 8, z: 0.11750000000000001, heading }]);
});

test.each([0, 90] as const)('drives through a gantry and contacts either isolated post at %s degrees', (rotation) => {
  const turned = rotation === 90;
  const transform = (x: number, z: number) => turned ? { x: -z, z: x } : { x, z };
  const blocks = [-1, 0, 1, 2].map((z) => ({ ...transform(0, z), pieceId: 'road-straight' as const,
    rotation: (turned ? 0 : 90) as 0 | 90 }));
  const source: CityDefinition = {
    ...city,
    blocks,
    markers: { startFinish: transform(0, 1), routeCheckpoints: [transform(0, -1)], repairSlots: [transform(0, 2)] },
  };
  const withGantry = placeCityBlock(source, 'overhead-lights', { x: 0, z: 0 }, rotation, null)!;
  expect(withGantry.markers).toEqual(source.markers);
  expect(withGantry.blocks).toHaveLength(blocks.length + 1);
  const course = prepareRaceCourse(withGantry);
  const original = atGo(createRaceState(course, ['sports']));
  const heading = turned ? Math.PI / 2 : 0;
  const through = run(course, original, [forward], 120).cars[0];
  expect(through.checkpointsCleared).toBe(1);
  for (const offset of [-0.565, 0.565]) {
    const from = transform(offset, 0.7);
    const car = moving(original.cars[0], from.x, from.z, heading, CAR_ARCHETYPES.sports.topSpeed);
    const stopped = run(course, { ...original, cars: [car] }, [forward], 90).cars[0];
    expect(turned ? -stopped.x : stopped.z).toBeGreaterThanOrEqual(0.095 + CAR_ARCHETYPES.sports.length / 2 - 1e-8);
    expect(stopped.checkpointsCleared).toBe(0);
  }
});

function openAsphalt(): RaceCourse {
  return { ...prepareRaceCourse(openCity), sampleGround: () => ({ surface: 'road', y: 0.2 }) };
}

test('the handling profiles differ in acceleration, speed and handbrake slip', () => {
  const course = openAsphalt();
  function speeds(id: CarId) {
    const start = atGo(createRaceState(course, [id]));
    const early = run(course, start, [forward], 30);
    const settled = run(course, early, [forward], 115);
    return [early.cars[0].speed, settled.cars[0].speed] as const;
  }
  const sports = speeds('sports');
  expect(speeds('truck')[1]).toBeLessThan(sports[1]);
  const family = speeds('family');
  const rally = speeds('rally');
  expect(rally[0]).toBeGreaterThan(sports[0]);
  expect(rally[1]).toBeGreaterThan(family[1]);
  expect(rally[1]).toBeLessThan(sports[1]);
  const jeep = speeds('jeep');
  for (const column of [0, 1] as const) {
    expect(sports[column]).toBeGreaterThan(family[column]);
    expect(family[column]).toBeGreaterThan(jeep[column]);
  }
  expect(sports[1]).toBeLessThan(3.2);
  expect(sports[0] / 0.25).toBeLessThan(3.8);

  function corner(id: CarId, handbrake: boolean) {
    const straight = run(course, atGo(createRaceState(course, [id])), [forward], 84);
    const { heading, velocityX, velocityZ } = run(course, straight,
      [{ ...forward, right: true, handbrake }], 42).cars[0];
    return { heading, slip: Math.abs(velocityX * Math.cos(heading) + velocityZ * Math.sin(heading)) };
  }
  const sportsDrift = corner('sports', true);
  expect(corner('truck', true).slip).toBeLessThan(sportsDrift.slip);
  const familyDrift = corner('family', true);
  const jeepDrift = corner('jeep', true);
  expect(sportsDrift.slip).toBeGreaterThan(familyDrift.slip);
  expect(familyDrift.slip).toBeGreaterThan(jeepDrift.slip);
  expect(sportsDrift.slip).toBeGreaterThan(corner('sports', false).slip * 1.5);
  expect(jeepDrift.heading).toBeGreaterThan(0.7);
});

// Clear flat lane with the same fast, attainable entry speed for all cars.
const fastEntrySpeed = 2.1;
const noticeableSlip = 10 * Math.PI / 180;

function fastEntry(course: RaceCourse, id: CarId): RaceState {
  const start = atGo(createRaceState(course, [id]));
  return { ...start, cars: [moving(start.cars[0], 7, 0, 0, fastEntrySpeed)] };
}

function lateralSpeed(car: RaceCar, heading = car.heading): number {
  return car.velocityX * Math.cos(heading) + car.velocityZ * Math.sin(heading);
}

function slipAngle(car: RaceCar): number {
  return Math.atan2(Math.abs(lateralSpeed(car)), car.speed);
}

test('brief taps track a gentle bend while matched sustained steering starts a slide', () => {
  const course = openAsphalt();
  const start = fastEntry(course, 'sports');
  let tapped = start;
  let peakSlip = 0;
  const ticks = 72;
  for (let tick = 0; tick < ticks; tick += 1) {
    tapped = run(course, tapped, [tick % 12 < 4 ? forwardRight : forward], 1);
    peakSlip = Math.max(peakSlip, slipAngle(tapped.cars[0]));
  }
  expect(tapped.cars[0].heading - start.cars[0].heading).toBeGreaterThan(noticeableSlip / 2);
  expect(peakSlip).toBeLessThan(noticeableSlip / 2);
  expect(slipAngle(run(course, start, [forwardRight], ticks).cars[0])).toBeGreaterThan(noticeableSlip);
});

test.each(CAR_IDS)('%s countersteers out of actual slip better than continuing the turn', (id) => {
  const course = openAsphalt();
  const sliding = run(course, fastEntry(course, id), [forwardRight], 72);
  const initialSlip = slipAngle(sliding.cars[0]);
  expect(initialSlip).toBeGreaterThan(noticeableSlip);
  // Allow the steering to pass centre, but not enough time to establish an opposite slide.
  const countered = run(course, sliding, [forwardLeft], 20).cars[0];
  const held = run(course, sliding, [forwardRight], 20).cars[0];
  expect(slipAngle(countered)).toBeLessThan(initialSlip / 2);
  expect(slipAngle(countered)).toBeLessThan(slipAngle(held) / 2);
});

test('the handling profiles cross the same noticeable slip angle in order', () => {
  const course = openAsphalt();
  function onsetTick(id: CarId): number {
    let state = fastEntry(course, id);
    for (let tick = 1; tick <= 120; tick += 1) {
      state = run(course, state, [forwardRight], 1);
      if (slipAngle(state.cars[0]) >= noticeableSlip) return tick;
    }
    throw new Error(`${id} did not reach noticeable slip`);
  }
  const sports = onsetTick('sports');
  const family = onsetTick('family');
  const jeep = onsetTick('jeep');
  expect(sports).toBeLessThan(family);
  const rally = onsetTick('rally');
  expect(family).toBeLessThan(rally);
  expect(rally).toBeLessThan(jeep);
});

test('the handbrake starts a slide within a short bend that otherwise tracks', () => {
  const course = openAsphalt();
  const start = fastEntry(course, 'jeep');
  const bendTicks = 20;
  const normal = run(course, start, [forwardRight], bendTicks).cars[0];
  const handbraked = run(course, start, [{ ...forwardRight, handbrake: true }], bendTicks).cars[0];
  expect(slipAngle(normal)).toBeLessThan(noticeableSlip * 0.7);
  expect(slipAngle(handbraked)).toBeGreaterThan(noticeableSlip);
});

test('lateral damping progressively falls at matched full lock and forward speed, then recovers', () => {
  const course = openAsphalt();
  const start = fastEntry(course, 'family');
  const dt = 1 / 120;
  function measure(car: RaceCar) {
    // Reset heading, speed and lateral velocity before every tick. Only the load history
    // persists: neither steering buildup nor a larger incoming slip can explain lower damping.
    const before = { ...moving(car, 7, 0, 0, fastEntrySpeed), steeringLevel: 1, velocityX: -0.25 };
    const state = run(course, { ...start, cars: [before] }, [forwardRight], 1);
    const after = state.cars[0];
    // The planar cap must be inactive or it would also scale the lateral component.
    expect(Math.hypot(after.velocityX, after.velocityZ)).toBeLessThan(CAR_ARCHETYPES.family.topSpeed);
    const lateralRetention = lateralSpeed(after) / lateralSpeed(before, after.heading);
    return { state, damping: -Math.log(lateralRetention) / dt };
  }
  let loaded = start;
  const damping = Array.from({ length: 36 }, () => {
    const sample = measure(loaded.cars[0]);
    loaded = sample.state;
    return sample.damping;
  });
  for (let i = 1; i < damping.length; i += 1) expect(damping[i]).toBeLessThan(damping[i - 1]!);
  expect(damping[12]).toBeLessThan(damping[0]! * 0.9);
  expect(damping[35]).toBeLessThan(damping[12]! * 0.9);
  const released = run(course, loaded, [forward], 36).cars[0];
  expect(measure(released).damping).toBeGreaterThan(damping[12]!);
});

test.each(CAR_IDS)('%s preserves the planar cap and the separate reverse limit in a slide', (id) => {
  const course = openAsphalt();
  const start = fastEntry(course, id);
  const top = CAR_ARCHETYPES[id].topSpeed;
  const loaded = run(course, start, [forwardRight], 72).cars[0];
  // Give the proposal enough lateral velocity to reach the planar limit even after damping.
  const ahead = { ...moving(loaded, 7, 0, 0, top), velocityX: 0.7 };
  const capped = run(course, { ...start, cars: [ahead] }, [forwardRight], 1).cars[0];
  expect(Math.hypot(capped.velocityX, capped.velocityZ)).toBeCloseTo(top, 10);
  expect(capped.speed).toBeLessThan(top);
  expect(Math.abs(lateralSpeed(capped))).toBeGreaterThan(0.5);

  const behind = { ...moving(loaded, 7, 0, 0, -1.2), velocityX: 0.4 };
  const backed = run(course, { ...start, cars: [behind] }, [{ ...reverse, right: true }], 1).cars[0];
  expect(backed.heading).toBeLessThan(behind.heading);
  expect(backed.speed).toBeCloseTo(-1.2, 10);
  expect(lateralSpeed(backed) / lateralSpeed(behind, backed.heading))
    .toBeCloseTo(Math.exp(-CAR_ARCHETYPES[id].grip / 120), 10);
});

test.each(CAR_IDS)('%s carries more momentum off throttle without weakening braking', (id) => {
  const course = openAsphalt();
  const start = atGo(createRaceState(course, [id]));
  // Use a clear lane away from the board edges and route markers.
  const car = moving(start.cars[0], 7, 0, 0, CAR_ARCHETYPES[id].topSpeed);
  const initial: RaceState = { ...start, cars: [car] };
  const coast = run(course, initial, [idle], 60);
  // Unobstructed 60-tick distances from e5de5bc, rounded up to six decimals.
  // The newer rally model must at least beat the old Family Car baseline.
  const parentDistance = { sports: 0.663021, truck: 0.663021, family: 0.581597, jeep: 0.523438, rally: 0.581597 };
  expect(car.z - coast.cars[0].z).toBeGreaterThan(parentDistance[id]);
  for (const hz of [30, 60]) {
    expect(run(course, initial, [idle], hz / 2, 1 / hz).cars).toEqual(coast.cars);
  }
  expect(run(course, initial, [forward], 12).cars[0].speed).toBe(car.speed);

  expect(stepRace(course, initial, [reverse], 1 / 120).cars[0].speed)
    .toBeLessThan(stepRace(course, initial, [idle], 1 / 120).cars[0].speed);
  const coasting = run(course, initial, [idle], 24).cars[0];
  const braking = run(course, initial, [reverse], 24);
  expect(braking.cars[0].speed).toBeGreaterThan(0);
  expect(braking.cars[0].speed).toBeLessThan(coasting.speed);
  expect(run(course, braking, [reverse], 96).cars[0].speed).toBe(-1.2);

  let settling = initial;
  for (let tick = 0; tick < 480; tick += 1) {
    const next = stepRace(course, settling, [idle], 1 / 120);
    expect(next.cars[0].speed).toBeGreaterThanOrEqual(0);
    expect(next.cars[0].z).toBeLessThanOrEqual(settling.cars[0].z);
    settling = next;
  }
  // Settling means negligible speed and travel, not an exact stop.
  const settled = settling.cars[0];
  expect(settled.speed).toBeLessThan(0.001);
  const later = run(course, settling, [idle], 120).cars[0];
  expect(later.z).toBeLessThanOrEqual(settled.z);
  expect(settled.z - later.z).toBeLessThan(0.001);
});

test('reverse release, opposing pedals and handbrake-only retain their previous damping', () => {
  const course = openAsphalt();
  const start = atGo(createRaceState(course, ['family']));
  const opposing = { ...forward, brake: true };
  function speedAfter(speed: number, input: DriveInput) {
    const car = moving(start.cars[0], 7, 0, 0, speed);
    return run(course, { ...start, cars: [car] }, [input], 24).cars[0].speed;
  }
  const oldDecay = Math.exp(-3.5 * 0.2);
  expect(speedAfter(-1.2, idle)).toBeCloseTo(-1.2 * oldDecay, 10);
  expect(speedAfter(-1.2, opposing)).toBeCloseTo(-1.2 * oldDecay, 10);
  expect(speedAfter(2, opposing)).toBeCloseTo(2 * oldDecay, 10);
  expect(speedAfter(2, { ...idle, handbrake: true })).toBeCloseTo(2 * oldDecay * Math.exp(-0.75 * 0.2), 10);
});

test.each([false, true])('fixed ticks produce the same driving and progress at 30 Hz and 144 Hz (handbrake: %s)', (handbrake) => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['sports']));
  const inputs = [{ ...forwardRight, handbrake }];
  const low = run(course, start, inputs, 60, 1 / 30);
  const high = run(course, start, inputs, 288, 1 / 144);
  expect(high.cars).toEqual(low.cars);
  expect(high.elapsedSeconds).toBeCloseTo(low.elapsedSeconds, 10);
});

test('a steering tap turns less than immediate lock, and release centres steering without restoring heading', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['family']));
  const car = moving(start.cars[0], 8, 0, 0, 1.25);
  expect(car.steeringLevel).toBe(0);
  const tapped = run(course, { ...start, cars: [car] }, [forwardLeft], 3);
  const immediate = run(course, { ...start, cars: [{ ...car, steeringLevel: -1 }] }, [forwardLeft], 3);
  expect(tapped.cars[0].heading).toBeLessThan(car.heading);
  expect(tapped.cars[0].heading).toBeGreaterThan(immediate.cars[0].heading);

  const easingBack = run(course, tapped, [forward], 1);
  expect(easingBack.cars[0].steeringLevel).toBeGreaterThan(tapped.cars[0].steeringLevel);
  expect(easingBack.cars[0].steeringLevel).toBeLessThan(0);
  const released = run(course, easingBack, [forward], 12);
  expect(released.cars[0].steeringLevel).toBe(0);
  expect(released.cars[0].heading).toBeLessThan(tapped.cars[0].heading);
  expect(run(course, released, [forward], 1).cars[0].heading).toBe(released.cars[0].heading);
});

test('holding steering reaches lock in 100 ms and reversing crosses centre before the opposite lock', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['family']));
  const building = run(course, start, [forwardLeft], 11);
  expect(building.cars[0].steeringLevel).toBeGreaterThan(-1);
  expect(building.cars[0].steeringLevel).toBeLessThan(0);
  const locked = run(course, building, [forwardLeft], 1);
  expect(locked.cars[0].steeringLevel).toBe(-1);
  expect(run(course, locked, [forwardLeft], 4).cars[0].steeringLevel).toBe(-1);

  const reversing = run(course, locked, [forwardRight], 11);
  expect(reversing.cars[0].steeringLevel).toBeLessThan(0);
  const neutral = run(course, reversing, [forwardRight], 1);
  expect(neutral.cars[0].steeringLevel).toBe(0);
  expect(neutral.cars[0].heading).toBe(reversing.cars[0].heading);
  expect(run(course, neutral, [forwardRight], 1).cars[0].steeringLevel).toBeGreaterThan(0);
  expect(run(course, neutral, [forwardRight], 12).cars[0].steeringLevel).toBe(1);
});

test('analog input eases toward partial lock and takes precedence over arrows', () => {
  const course = prepareRaceCourse(city);
  const start = atGo(createRaceState(course, ['family']));
  const input = { ...forwardLeft, steer: 0.4 };
  expect(run(course, start, [input], 1).cars[0].steeringLevel).toBeCloseTo(1 / 12);
  const settled = run(course, start, [input], 12);
  expect(settled.cars[0].steeringLevel).toBe(0.4);
  expect(run(course, settled, [{ ...input, steer: 0 }], 12).cars[0].steeringLevel).toBe(0);
  expect(run(course, start, [{ ...input, steer: 5 }], 12).cars[0].steeringLevel).toBe(1);
});

test.each(CAR_IDS)('%s turns less per tick at high forward speed than at mid speed with settled steering', (id) => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, [id]));
  const locked = run(course, start, [{ ...idle, right: true }], 12);
  const top = CAR_ARCHETYPES[id].topSpeed;
  function turnAt(speed: number) {
    const car = moving(locked.cars[0], 8, 0, 0, speed);
    const turned = run(course, { ...locked, cars: [car] }, [forwardRight], 1).cars[0];
    expect(turned.steeringLevel).toBe(1);
    return turned.heading - car.heading;
  }
  const mid = turnAt(top * 0.5);
  const high = turnAt(top);
  expect(high).toBeGreaterThan(0);
  expect(high).toBeLessThan(mid);
  expect(turnAt(0.5)).toBeCloseTo(CAR_ARCHETYPES[id].steering * 0.5 * 0.95 / 120, 10);
});

test('steering alone does not pivot at rest, but can turn when pulling away or reversing', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['family']));
  const right = { ...idle, right: true };
  const still = run(course, start, [right], 12);
  expect(still.cars[0]).toMatchObject({ ...start.cars[0], steeringLevel: 1 });
  const pullingAway = run(course, still, [forwardRight], 1).cars[0];
  expect(pullingAway.speed).toBeGreaterThan(0);
  expect(pullingAway.heading).toBeGreaterThan(still.cars[0].heading);
  const backingAway = run(course, still, [{ ...reverse, right: true }], 1).cars[0];
  expect(backingAway.speed).toBeLessThan(0);
  expect(backingAway.heading).toBeLessThan(still.cars[0].heading);

  const ahead = moving(still.cars[0], 8, 0, 0, 1);
  const behind = moving(still.cars[0], 8, 0, 0, -1);
  const aheadTurn = run(course, { ...still, cars: [ahead] }, [right], 1).cars[0].heading;
  const behindTurn = run(course, { ...still, cars: [behind] }, [right], 1).cars[0].heading;
  expect(aheadTurn).toBeGreaterThan(0);
  expect(behindTurn).toBeCloseTo(-aheadTurn, 10);

  const slowReverse = moving(still.cars[0], 8, 0, 0, -0.2);
  const braking = run(course, { ...still, cars: [slowReverse] }, [forwardRight], 1).cars[0];
  expect(braking.speed).toBeLessThan(0);
  expect(braking.heading).toBeLessThan(slowReverse.heading);
});

test('tick-aligned taps, holds, reversals and releases yield identical poses at 30, 60 and 120 Hz', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['sports']));
  const initial: RaceState = { ...start, cars: [moving(start.cars[0], 8, 0, 0, 1.5)] };
  const schedule = [forwardLeft, forward, ...Array<DriveInput>(5).fill(forwardRight),
    ...Array<DriveInput>(6).fill(forwardLeft), ...Array<DriveInput>(4).fill(forward)];
  function posesAt(hz: number) {
    let race = initial;
    // Each input block is four simulation ticks, so the input changes land on the same ticks.
    return schedule.map((input) => {
      race = run(course, race, [input], hz / 30, 1 / hz);
      const { x, z, heading, steeringLevel } = race.cars[0];
      return { x, z, heading, steeringLevel };
    });
  }
  const fixedTickPoses = posesAt(120);
  expect(fixedTickPoses.at(-1)!.z).toBeLessThan(initial.cars[0].z);
  expect(posesAt(30)).toEqual(fixedTickPoses);
  expect(posesAt(60)).toEqual(fixedTickPoses);
});

test('Player 2 steering and pose are independent of Player 1 steering without contact', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course));
  const [a, b] = start.cars;
  let left: RaceState = { ...start, cars: [moving(a, 5, 0, 0, 1), moving(b, 11, 0, 0, 1)] };
  let right = left;
  for (let tick = 0; tick < 60; tick += 1) {
    const p2 = tick < 20 ? forwardRight : tick < 48 ? forwardLeft : forward;
    left = run(course, left, [forwardLeft, p2], 1);
    right = run(course, right, [forwardRight, p2], 1);
    expect(left.cars[1]).toEqual(right.cars[1]);
    expect(left.winner).toBeNull();
    expect(right.winner).toBeNull();
    if (tick === 19) {
      expect(left.cars[1]!.steeringLevel).toBe(1);
      expect(left.cars[1]!.heading).toBeGreaterThan(0);
    }
  }
  expect(left.cars[0].heading).toBeLessThan(right.cars[0].heading);
});

test('quarter-turn footprints preserve unequal axes and an off-center catalog pivot', () => {
  const tree = { x: 9, z: -1, pieceId: 'tree-detailed-fall' as const, rotation: 90 as const };
  const footprint = prepareRaceCourse({ ...openCity, blocks: [...openCity.blocks, tree] }).obstacles.get('9,-1')!;
  expect(footprint.minX).toBeCloseTo(9 - 0.3895, 10);
  expect(footprint.maxX).toBeCloseTo(9 + 0.3721, 10);
  expect(footprint.minZ).toBeCloseTo(-1 - 0.4325, 10);
  expect(footprint.maxZ).toBeCloseTo(-1 + 0.4146, 10);
});

test('drives inside an obstacle cell outside its footprint, but hits when rotation brings the body into contact', () => {
  function pass(rotation: 0 | 90) {
    const course = prepareRaceCourse({ ...openCity, blocks: [...openCity.blocks.filter(({ x, z }) => x !== 8 || z !== -1),
      { x: 8, z: -1, pieceId: 'tree-simple-fall', rotation }],
      markers: { ...openCity.markers, routeCheckpoints: [{ x: 8, z: -2 }] } });
    const start = atGo(createRaceState(course, ['sports']));
    const car = moving(start.cars[0], 8.23, 0, 0, CAR_ARCHETYPES.sports.topSpeed);
    return run(course, { ...start, cars: [car] }, [forward], 100).cars[0];
  }
  const clear = pass(0);
  const blocked = pass(90);
  expect(clear.z).toBeLessThan(-1.5);
  expect(clear.checkpointsCleared).toBe(1);
  expect(blocked.z).toBeGreaterThanOrEqual(-1 + 0.1773 + CAR_ARCHETYPES.sports.length / 2 - 1e-8);
  expect(blocked.checkpointsCleared).toBe(0);
});

test('generated wall footprint rotates exactly and blocks only the turned driving line', () => {
  const block = { x: 8, z: -1, pieceId: 'building-cottage' } as const;
  const { minX, maxX, minZ, maxZ } = generateBuildingDescriptor(openCity.id, block, block.pieceId).footprint;
  function courseAt(rotation: 0 | 90 | 180 | 270) {
    return prepareRaceCourse({ ...openCity,
      blocks: [...openCity.blocks.filter(({ x, z }) => x !== block.x || z !== block.z), { ...block, rotation }],
      markers: { ...openCity.markers, routeCheckpoints: [{ x: 8, z: -2 }] },
    });
  }
  const unturned = courseAt(0);
  const turned = courseAt(90);
  expect(unturned.obstacles.get('8,-1')).toEqual({ minX: 8 + minX, maxX: 8 + maxX, minZ: -1 + minZ, maxZ: -1 + maxZ });
  expect(turned.obstacles.get('8,-1')).toEqual({ minX: 8 - maxZ, maxX: 8 - minZ, minZ: -1 + minX, maxZ: -1 + maxX });
  expect(courseAt(180).obstacles.get('8,-1')).toEqual({ minX: 8 - maxX, maxX: 8 - minX, minZ: -1 - maxZ, maxZ: -1 - minZ });
  expect(courseAt(270).obstacles.get('8,-1')).toEqual({ minX: 8 + minZ, maxX: 8 + maxZ, minZ: -1 - maxX, maxZ: -1 - minX });
  const halfWidth = CAR_ARCHETYPES.sports.width / 2;
  const x = 8.40;
  expect(x - halfWidth).toBeGreaterThan(8 + maxX);
  expect(x - halfWidth).toBeLessThan(8 - minZ);
  function drive(course: RaceCourse) {
    const start = atGo(createRaceState(course, ['sports']));
    const car = moving(start.cars[0], x, 0, 0, CAR_ARCHETYPES.sports.topSpeed);
    return run(course, { ...start, cars: [car] }, [forward], 100).cars[0];
  }
  expect(drive(unturned).checkpointsCleared).toBe(1);
  const stopped = drive(turned);
  expect(stopped.z - CAR_ARCHETYPES.sports.length / 2).toBeGreaterThanOrEqual(-1 + maxX - 1e-8);
  expect(stopped.checkpointsCleared).toBe(0);
});

test('glancing contact slides along a building and does not pin the car to its face', () => {
  const course = prepareRaceCourse({ ...openCity, blocks: [...openCity.blocks,
    { x: 9, z: 0, pieceId: 'building-shopfront', rotation: 0 }] });
  const wall = course.obstacles.get('9,0')!;
  let race = atGo(createRaceState(course, ['sports']));
  const approach = moving(race.cars[0], wall.minX - 0.28, wall.minZ + 0.08, 3 * Math.PI / 4, CAR_ARCHETYPES.sports.topSpeed);
  race = { ...race, cars: [approach] };
  let slid = false;
  for (let step = 0; step < 100; step += 1) {
    race = stepRace(course, race, [forward], 1 / 120);
    const car = race.cars[0];
    if (car.z + extent(car, 'z') < wall.maxZ) {
      expect(car.x + extent(car, 'x')).toBeLessThanOrEqual(wall.minX + 1e-8);
    }
    if (car.velocityX <= 0 && car.z < wall.maxZ) {
      expect(car.velocityZ).toBeGreaterThan(0.7);
      slid = true;
    }
  }
  expect(slid).toBe(true);
  expect(race.cars[0].z).toBeGreaterThan(0.75);
  expect(race.cars[0].x).toBeGreaterThan(8.6);
});

function expectHullInsideBoard(course: RaceCourse, car: RaceCar) {
  const { minX, maxX, minZ, maxZ } = course.board;
  for (const { x, z } of vertices(carVolume(car))) {
    expect(x).toBeGreaterThanOrEqual(minX - 1e-8);
    expect(x).toBeLessThanOrEqual(maxX + 1e-8);
    expect(z).toBeGreaterThanOrEqual(minZ - 1e-8);
    expect(z).toBeLessThanOrEqual(maxZ + 1e-8);
  }
}

test('a fast direct board-edge impact rebounds lightly, stays contained, and can steer away', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['sports']));
  const car = moving(start.cars[0], 8, course.board.minZ + 0.34, 0, CAR_ARCHETYPES.sports.topSpeed);
  let race: RaceState = { ...start, cars: [car] };
  let rebound = 0;
  for (let i = 0; i < 80; i += 1) {
    race = stepRace(course, race, [forward], 1 / 120);
    const active = race.cars[0];
    expectHullInsideBoard(course, active);
    rebound = Math.max(rebound, active.velocityZ);
  }
  expect(rebound).toBeGreaterThan(0.35);
  expect(rebound).toBeLessThan(0.75);
  for (let i = 0; i < 260; i += 1) {
    race = stepRace(course, race, [forwardRight], 1 / 120);
    expectHullInsideBoard(course, race.cars[0]);
  }
  expect(Math.min(...vertices(carVolume(race.cars[0])).map(v => v.z))).toBeGreaterThan(course.board.minZ + 0.25);
});

test('two cars closing head-on collide without crossing each other even on a capped frame', () => {
  const course = prepareRaceCourse(openCity);
  const start = atGo(createRaceState(course, ['sports', 'jeep']));
  let race: RaceState = { ...start, cars: [
    moving(start.cars[0], 8.7, 0.36, 0, CAR_ARCHETYPES.sports.topSpeed),
    moving(start.cars[1], 8.7, -0.36, Math.PI, CAR_ARCHETYPES.jeep.topSpeed),
  ] };
  race = stepRace(course, race, [forward, forward], 2);
  const [a, b] = race.cars;
  expect(b).toBeDefined();
  expect(a.z - extent(a, 'z')).toBeGreaterThanOrEqual(b!.z + extent(b!, 'z') - 1e-8);
  expect(a.velocityZ).toBeGreaterThan(0.3);
  expect(b!.velocityZ).toBeLessThanOrEqual(0.15);
  race = run(course, race, [forward, forward], 120);
  expect(race.cars[0].z).toBeGreaterThan(race.cars[1]!.z);
});

test('a car pressed against the board by another car can drive away along the edge', () => {
  const course = openAsphalt();
  const start = atGo(createRaceState(course));
  const edge = course.board.maxZ;
  let race: RaceState = { ...start, cars: [
    moving(start.cars[0], 8.7, edge - 0.6, Math.PI, 2.5),
    moving(start.cars[1], 8.7, edge - CAR_ARCHETYPES.family.width / 2, Math.PI / 2, 0),
  ] };
  let shove = 0;
  for (let frame = 0; frame < 180; frame += 1) {
    race = stepRace(course, race, [forward, frame < 80 ? idle : forward], 1 / 120);
    const [a, b] = race.cars;
    for (const car of [a, b!]) expectHullInsideBoard(course, car);
    expect(isCarPoseClear(course, a, b)).toBe(true);
    if (frame < 80) shove = Math.max(shove, b!.impact);
  }
  expect(shove).toBeGreaterThan(0);
  expect(race.cars[1]!.x).toBeGreaterThan(9.6);
});

test('a Jeep pinched between two trees can retry driving without stopping an uninvolved car', () => {
  const startFinish = { x: 0, z: 0 };
  const checkpoint = { x: 0, z: 4 };
  const repair = { x: 2, z: -4 };
  const course = prepareRaceCourse({
    ...city,
    blocks: [
      ...[startFinish, checkpoint, repair].map((coord) => ({
        ...coord, pieceId: 'road-straight' as const, rotation: 90 as const,
      })),
      ...[0, 1].map((x) => ({ x, z: 1, pieceId: 'tree-detailed-fall' as const, rotation: 0 as const })),
    ],
    markers: { startFinish, routeCheckpoints: [checkpoint], repairSlots: [repair] },
  });
  const start = atGo(createRaceState(course, ['jeep', 'sports']));
  // At this heading the Jeep fits between the trees, but turning farther right doesn't.
  const jeep = { ...moving(start.cars[0], 0.4896, 1, 0.155, 2.23), steeringLevel: 0.5, corneringLoad: 0.6 };
  const sports = moving(start.cars[1], 2, 0, 0, 1);
  let race: RaceState = { ...start, cars: [jeep, sports] };
  let solo: RaceState = { ...start, cars: [sports] };
  const free = run({ ...course, obstacles: new Map() }, race, [forwardRight, forward], 1).cars[0];
  const straight = run(course, { ...start, cars: [{ ...jeep, steeringLevel: 0 }, sports] },
    [forward, forward], 1).cars[0];
  expect(free.heading).toBeGreaterThan(jeep.heading);
  expect(straight.z).toBeLessThan(jeep.z);
  for (let tick = 0; tick < 120; tick += 1) {
    race = stepRace(course, race, [forwardRight, forward], 1 / 120);
    solo = stepRace(course, solo, [forward], 1 / 120);
    if (tick === 0) {
      // The unturned translation succeeded (not rollback). Its load updates from the
      // original state just once, without the rejected turn, while steering still advances.
      expect(straight.corneringLoad).toBeLessThan(free.corneringLoad);
      expect(race.cars[0]).toEqual({ ...straight, steeringLevel: free.steeringLevel });
      expect(free.steeringLevel).toBeCloseTo(0.5 + 1 / 12, 10);
    }
    expect(race.cars[1]).toEqual(solo.cars[0]);
    for (const car of race.cars) {
      if (!car) continue;
      expect(car.x - extent(car, 'x')).toBeGreaterThanOrEqual(course.board.minX - 1e-8);
      expect(car.x + extent(car, 'x')).toBeLessThanOrEqual(course.board.maxX + 1e-8);
      expect(car.z - extent(car, 'z')).toBeGreaterThanOrEqual(course.board.minZ - 1e-8);
      expect(car.z + extent(car, 'z')).toBeLessThanOrEqual(course.board.maxZ + 1e-8);
      for (const tree of course.obstacles.values()) {
        const { width, length } = CAR_ARCHETYPES[car.archetype];
        const cos = Math.cos(car.heading);
        const sin = Math.sin(car.heading);
        const dx = car.x - (tree.minX + tree.maxX) / 2;
        const dz = car.z - (tree.minZ + tree.maxZ) / 2;
        const rx = (tree.maxX - tree.minX) / 2;
        const rz = (tree.maxZ - tree.minZ) / 2;
        const separated = Math.abs(dx) >= rx + extent(car, 'x') - 1e-8
          || Math.abs(dz) >= rz + extent(car, 'z') - 1e-8
          || Math.abs(dx * cos + dz * sin) >= width / 2 + rx * Math.abs(cos) + rz * Math.abs(sin) - 1e-8
          || Math.abs(-dx * sin + dz * cos) >= length / 2 + rx * Math.abs(sin) + rz * Math.abs(cos) - 1e-8;
        expect(separated).toBe(true);
      }
    }
  }
  expect(race.cars[0].z).toBeLessThan(0.5);
  expect(race.cars[1]!.z).toBeLessThan(-1.9);
});

test('partial rollback keeps only motion that clears the stalled car’s restored pose', () => {
  const base = prepareRaceCourse(openCity);
  const edge = base.board.minX;
  // The slot beside the obstacle is 0.005 narrower than the Jeep. On entry the
  // solver alternates sideways corrections against the obstacle and board edge.
  const { width, length } = CAR_ARCHETYPES.jeep;
  const course: RaceCourse = { ...base, obstacles: new Map([
    ['slot wall', { minX: edge + width - 0.005, maxX: edge + 0.8, minZ: -1, maxZ: 0 }],
  ]) };
  const start = atGo(createRaceState(course, ['jeep', 'sports']));
  const jeep = moving(start.cars[0], edge + width / 2, length / 2 + 0.001, 0, 2.23);
  const followerZ = jeep.z + (length + CAR_ARCHETYPES.sports.length) / 2 + 0.002;
  const following = moving(start.cars[1], jeep.x, followerZ, 0, 1.5);
  const distant = { ...following, x: edge + 2 };
  const coupled = stepRace(course, { ...start, cars: [jeep, following] }, [forwardRight, forward], 1 / 120);
  const independent = stepRace(course, { ...start, cars: [jeep, distant] }, [forwardRight, forward], 1 / 120);
  for (const race of [coupled, independent]) {
    expect(race.cars[0]).toMatchObject({ x: jeep.x, z: jeep.z, heading: jeep.heading });
    expect(race.cars[0].steeringLevel).toBeCloseTo(1 / 12, 10);
  }
  // The follower's proposed pose would clear the Jeep's proposed pose, but not
  // the restored Jeep. Do not mix those two poses even if no pair impulse ran.
  expect(coupled.cars[1]!.z - extent(following, 'z')).toBeGreaterThanOrEqual(jeep.z + extent(jeep, 'z'));
  expect(independent.cars[1]!.z).toBeLessThan(distant.z);
});

test('split-screen keeps Player 1 priority for a same-tick finish, otherwise the first finisher wins', () => {
  const course = prepareRaceCourse(city);
  const start = atGo(createRaceState(course));
  const [a, b] = start.cars.map((car) => ({
    ...moving(car, car.x, -0.506, 0, -1.2), checkpointsCleared: course.checkpoints.length,
  }));
  const tied = stepRace(course, { ...start, cars: [a!, b!] }, [reverse, reverse], 1 / 120);
  expect(tied.winner).toBe(0);
  const secondFirst = stepRace(course, { ...start, cars: [start.cars[0], b!] }, [idle, reverse], 1 / 60);
  expect(secondFirst.winner).toBe(1);
  expect(secondFirst.finishSeconds).toBeCloseTo(1 / 120, 12);
  expect(secondFirst.elapsedSeconds).toBe(secondFirst.finishSeconds);
  expect(stepRace(course, secondFirst, [idle, reverse], 2)).toBe(secondFirst);
});

test('marker entry uses the center, not the nose of the vehicle', () => {
  const course = prepareRaceCourse(city);
  const start = atGo(createRaceState(course, ['sports']));
  const approaching = moving(start.cars[0], 8, -1.42, 0, 1);
  const race = stepRace(course, { ...start, cars: [approaching] }, [forward], 1 / 120);
  expect(race.cars[0].z - extent(race.cars[0], 'z')).toBeLessThan(-1.5);
  expect(race.cars[0].z).toBeGreaterThan(-1.5);
  expect(race.cars[0].checkpointsCleared).toBe(0);
  expect(run(course, race, [forward], 18).cars[0].checkpointsCleared).toBe(1);
});

test('Time Trial counts raw idle and hitch time, clears ordered checkpoints, and freezes the result', () => {
  const course = prepareRaceCourse(city);
  const start = createRaceState(course, ['family']);
  for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(stepRace(course, start, [], dt)).toBe(start);
  }
  const wait = stepRace(course, stepRace(course, start, [], 3), [], 0.001);
  expect(wait.elapsedSeconds).toBe(0.001);
  expect(wait.finishSeconds).toBeNull();
  expect(wait.cars).toEqual(start.cars);
  let race = stepRace(course, wait, [forward], 3);
  expect(race.elapsedSeconds).toBeCloseTo(3.001, 10);
  expect(race.cars).toEqual(stepRace(course, wait, [forward], MAX_FRAME_SECONDS).cars);
  function until(input: DriveInput, done: (state: RaceState) => boolean) {
    for (let frame = 0; frame < 360 && !done(race); frame += 1) race = stepRace(course, race, [input], 1 / 60);
    expect(done(race)).toBe(true);
  }
  // The nearer marker is second in this city; crossing it on the outward leg doesn't score it.
  until(forward, (state) => state.cars[0].z < -0.75);
  expect(race.cars[0].checkpointsCleared).toBe(0);
  until(forward, (state) => state.cars[0].checkpointsCleared === 1);
  until(reverse, (state) => state.cars[0].checkpointsCleared === 2);
  expect(race.finishSeconds).toBeNull();
  until(reverse, (state) => state.cars[0].z > -0.56);
  const beforeFinish = race.elapsedSeconds;
  race = stepRace(course, race, [reverse], 2);
  expect(race.finishSeconds).toBeGreaterThan(beforeFinish + 1.9);
  expect(race.finishSeconds).toBeLessThanOrEqual(beforeFinish + 2);
  expect(race.elapsedSeconds).toBe(race.finishSeconds);
  expect(race.winner).toBeNull();
  expect(stepRace(course, race, [forward], 3)).toBe(race);
});
