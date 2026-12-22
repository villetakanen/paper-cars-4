import { expect, test } from 'vitest';
import { CAR_ARCHETYPES } from '../mode2/cars.js';
import { createRaceState, prepareRaceCourse, stepRace, type RaceCourse, type RaceState } from '../mode2/race.js';
import { validateRoadNetworkConnectivity, type PlacedRoadBlock } from './grid.js';
import { openCityLibrary } from './library.js';
import { HEIGHT_STEP } from './profile.js';

const floors = [0, 4, 8, 12, 16];
const alignedMarkers = floors.map(elevation => ({ x: 1, z: 0, elevation }));

function spiralBlocks(): PlacedRoadBlock[] {
  return floors.flatMap((elevation): PlacedRoadBlock[] => {
    const level: PlacedRoadBlock[] = [
      { pieceId: elevation === 0 ? 'pavement-road' : 'pavement-road-corner',
        rotation: elevation === 0 ? 90 : 0, x: 0, z: 0, elevation },
      { pieceId: 'pavement-road', rotation: 90, x: 1, z: 0, elevation },
    ];
    if (elevation === 16) return [...level,
      { pieceId: 'pavement-road', rotation: 90, x: 2, z: 0, elevation },
    ];
    return [...level,
      { pieceId: 'pavement-road-corner', rotation: 90, x: 2, z: 0, elevation },
      { pieceId: 'pavement-road', rotation: 180, x: 2, z: 1, elevation,
        slope: { highElevation: elevation + 2, uphill: 'south' } },
      { pieceId: 'pavement-road-corner', rotation: 180, x: 2, z: 2, elevation: elevation + 2 },
      { pieceId: 'pavement-road', rotation: 90, x: 1, z: 2, elevation: elevation + 2 },
      { pieceId: 'pavement-road-corner', rotation: 270, x: 0, z: 2, elevation: elevation + 2 },
      { pieceId: 'pavement-road', rotation: 0, x: 0, z: 1, elevation: elevation + 2,
        slope: { highElevation: elevation + 4, uphill: 'north' } },
    ];
  });
}

type Point = readonly [x: number, z: number];

function driveway(): Point[] {
  const waypoints: Point[] = [[1, 0]];
  function lineTo(x: number, z: number) {
    const [fromX, fromZ] = waypoints.at(-1)!;
    const steps = Math.ceil(Math.hypot(x - fromX, z - fromZ) / 0.1);
    for (let step = 1; step <= steps; step += 1) {
      waypoints.push([fromX + (x - fromX) * step / steps, fromZ + (z - fromZ) * step / steps]);
    }
  }

  for (const _ of floors.slice(1)) {
    const corners = [[1.5, 0.5], [1.5, 1.5], [0.5, 1.5], [0.5, 0.5]] as const;
    for (const [index, [x, z]] of corners.entries()) {
      // The centre of each lane follows a half-cell radius between its mouths.
      for (let step = 0; step <= 8; step += 1) {
        const angle = (index - 1 + step / 8) * Math.PI / 2;
        lineTo(x + 0.5 * Math.cos(angle), z + 0.5 * Math.sin(angle));
      }
    }
  }
  lineTo(2, 0);
  return waypoints;
}

function drive(course: RaceCourse, initial: RaceState, waypoints: readonly Point[], reversing = false) {
  let race = initial;
  let next = 0;
  let ticks = 0;
  let peakImpact = 0;
  let maxHeightChange = 0;
  let allOnRoad = true;
  const checkpointHeights: number[] = [];
  while (ticks < 10_000 && race.finishSeconds === null) {
    const car = race.cars[0];
    const distance = ([x, z]: Point) => Math.hypot(x - car.x, z - car.z);
    while (next < waypoints.length - 1 && distance(waypoints[next]!) < 0.25) next += 1;
    const target = waypoints[next]!;
    if (next === waypoints.length - 1 && distance(target) < 0.1) break;
    const travelHeading = car.heading + (reversing ? Math.PI : 0);
    const targetHeading = Math.atan2(target[0] - car.x, car.z - target[1]);
    const curvature = 2 * Math.sin(targetHeading - travelHeading) / distance(target);
    const powered = Math.abs(car.speed) < 0.55;
    race = stepRace(course, race, [{
      accelerate: powered && !reversing, brake: powered && reversing, left: false, right: false,
      steer: curvature / (0.95 * CAR_ARCHETYPES.jeep.steering) * (reversing ? -1 : 1),
    }], 1 / 120);
    peakImpact = Math.max(peakImpact, race.cars[0].impact);
    maxHeightChange = Math.max(maxHeightChange, Math.abs(race.cars[0].y - car.y));
    allOnRoad &&= race.cars[0].surface === 'road' && race.cars[0].grounded;
    if (race.cars[0].checkpointsCleared > car.checkpointsCleared) {
      checkpointHeights.push(race.cars[0].y / HEIGHT_STEP);
    }
    ticks += 1;
  }
  expect(ticks, `waypoint ${next}, car at (${race.cars[0].x}, ${race.cars[0].z})`).toBeLessThan(10_000);
  expect(peakImpact).toBe(0);
  expect(maxHeightChange).toBeLessThan(HEIGHT_STEP / 10);
  expect(allOnRoad).toBe(true);
  return { race, checkpointHeights };
}

test('builds, edits, reloads and drives a five-level spiral with aligned markers', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const writer = openCityLibrary(storage);
  const { id } = writer.create('spiral', 'Spiral Garage');
  const blocks = spiralBlocks();
  for (const { pieceId, x, z, rotation, elevation, slope } of blocks) {
    expect(writer.placeBlock(id, pieceId, { x, z }, rotation, null, { elevation, slope }),
      `${pieceId} (${x}, ${z}) at step ${elevation}`).toBeDefined();
  }
  expect(writer.placeMarker(id, 'start-finish', alignedMarkers[0]!)).toBeDefined();
  for (const marker of alignedMarkers.slice(1)) {
    expect(writer.placeMarker(id, 'route-checkpoint', marker), `checkpoint at step ${marker.elevation}`).toBeDefined();
  }
  expect(writer.placeMarker(id, 'repair-slot', { x: 1, z: 2, elevation: 2 })).toBeDefined();

  const checkpointDeck = blocks.find(block => block.x === 1 && block.z === 0 && block.elevation === 4)!;
  const erase = writer.applyEdit(id, { kind: 'erase', target: checkpointDeck })!;
  expect(erase.after.markers.startFinish).toEqual(alignedMarkers[0]);
  expect(erase.after.markers.routeCheckpoints).toEqual(alignedMarkers.slice(2));
  expect(erase.after.blocks).toHaveLength(blocks.length - 1);
  expect(writer.restoreLayout(erase.after, erase.before)).toEqual(erase.before);
  expect(writer.restoreLayout(erase.before, erase.after)).toEqual(erase.after);
  expect(writer.restoreLayout(erase.after, erase.before)).toEqual(erase.before);

  const reloaded = openCityLibrary(storage).get(id)!;
  expect(reloaded).toEqual(erase.before);
  expect(validateRoadNetworkConnectivity(reloaded.blocks)).toMatchObject({
    componentCount: 1,
    disconnectedOpenings: [
      { coord: { x: 0, z: 0 }, direction: 'west' },
      { coord: { x: 2, z: 0 }, direction: 'east' },
    ],
  });
  const course = prepareRaceCourse(reloaded);
  expect(course.start).toEqual(alignedMarkers[0]);
  expect(course.checkpoints).toEqual(alignedMarkers.slice(1));
  const grid = createRaceState(course, ['jeep']);
  expect(grid.cars[0]).toMatchObject({ x: 1, z: 0, y: 0, grounded: true });
  const waypoints = driveway();
  const { race: summit, checkpointHeights } = drive(course, stepRace(course, grid, [], 3), waypoints);
  expect(checkpointHeights).toEqual(floors.slice(1));
  expect(summit.cars[0]).toMatchObject({ y: 16 * HEIGHT_STEP, checkpointsCleared: 4 });
  expect(summit.finishSeconds).toBeNull();

  // Brake into reverse and follow the same road back downhill to the start.
  const { race: finish } = drive(course, summit, [...waypoints].reverse(), true);
  expect(finish.cars[0]).toMatchObject({ y: 0, checkpointsCleared: 4 });
  expect(finish.finishSeconds).not.toBeNull();
});
