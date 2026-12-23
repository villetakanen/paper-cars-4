import { expect, test } from 'vitest';
import { GRID_CELL_SIZE } from '../city/catalog.js';
import { HEIGHT_STEP } from '../city/elevation.js';
import type { PlacedRoadBlock } from '../city/grid.js';
import { placeCityBlock, type CityDefinition } from '../city/markers.js';
import { createRaceState, prepareRaceCourse, stepRace, type RaceCar } from './race.js';

const bend = { x: 0, z: 0, rotation: 0 } as const;
const west = { x: -1, z: 0, elevation: 4 };
const south = { x: 1, z: 2, elevation: 6 };
const repair = { x: -2, z: 0, elevation: 4 };
const approaches: PlacedRoadBlock[] = [
  { ...west, pieceId: 'empty-road', rotation: 0 },
  { ...south, pieceId: 'empty-road', rotation: 90 },
  { ...repair, pieceId: 'empty-road', rotation: 0 },
];

function hillside(ascending: boolean): CityDefinition {
  // Extend the placement fixture's level mouths along the straight approaches.
  const stepAt = (x: number, z: number) => {
    if (x <= -0.5 && Math.abs(z) === 0.5) return west.elevation;
    if (z >= 1.5 && Math.abs(x - 1) === 0.5) return south.elevation;
    return 10;
  };
  const terrain = [];
  for (let z = -2; z <= 3; z += 1) {
    for (let x = -3; x <= 2; x += 1) {
      terrain.push({ x, z, corners: {
        northwest: stepAt(x - 0.5, z - 0.5),
        northeast: stepAt(x + 0.5, z - 0.5),
        southwest: stepAt(x - 0.5, z + 0.5),
        southeast: stepAt(x + 0.5, z + 0.5),
      } });
    }
  }
  return {
    id: 'graded-bend', name: 'Graded bend', cellSize: GRID_CELL_SIZE, blocks: approaches, terrain,
    markers: {
      startFinish: ascending ? west : south,
      routeCheckpoints: [ascending ? south : west],
      repairSlots: [repair],
    },
  };
}

const radius = 1.5;
const arcLength = radius * Math.PI / 2;

function lanePoint(distance: number): readonly [number, number] {
  if (distance < 0) return [distance - 0.5, 0];
  if (distance > arcLength) return [1, 1.5 + distance - arcLength];
  const angle = distance / radius;
  return [-0.5 + radius * Math.sin(angle), 1.5 - radius * Math.cos(angle)];
}

function steerTowardsExit(car: RaceCar, direction: number): number {
  // Aim a short distance ahead along the centreline, including both straights.
  const x = car.x / GRID_CELL_SIZE, z = car.z / GRID_CELL_SIZE;
  let progress = radius * Math.atan2(x + 0.5, 1.5 - z);
  if (z >= 1.5) progress = arcLength + z - 1.5;
  else if (x <= -0.5) progress = x + 0.5;
  const [targetX, targetZ] = lanePoint(progress + direction * 0.45);
  const delta = Math.atan2(targetX - x, z - targetZ) - car.heading;
  return Math.max(-1, Math.min(1, 2 * Math.atan2(Math.sin(delta), Math.cos(delta))));
}

test.each([
  ['empty-road-corner-large', 'uphill'],
  ['empty-road-corner-large', 'downhill'],
  ['empty-road-corner-large-open', 'uphill'],
  ['empty-road-corner-large-open', 'downhill'],
] as const)('drives %s %s through a hillside cut without a collision', (pieceId, direction) => {
  const ascending = direction === 'uphill';
  const city = placeCityBlock(hillside(ascending), pieceId, bend, bend.rotation)!;
  const road = city.blocks.find(block => block.pieceId === pieceId)!;
  expect(road).toMatchObject({ elevation: 4, slope: { uphill: 'south', highElevation: 6 } });

  const course = prepareRaceCourse(city);
  const raceBend = course.city.blocks.find(block => block.pieceId === pieceId)!;
  expect(course.heightProfile.cutRoads.has(raceBend)).toBe(true);
  let race = { ...createRaceState(course, ['family']), prestartRemainingSeconds: 0 };

  for (let tick = 0; tick < 1200 && race.cars[0].checkpointsCleared === 0; tick += 1) {
    const car = race.cars[0];
    race = stepRace(course, race, [{
      accelerate: car.speed < 0.8,
      brake: car.speed > 0.9,
      left: false,
      right: false,
      steer: steerTowardsExit(car, ascending ? 1 : -1),
    }], 1 / 120);
    expect(race.cars[0], `after tick ${tick + 1}`).toMatchObject({
      impact: 0, grounded: true, surface: 'road',
    });
  }
  expect(race.cars[0].checkpointsCleared).toBe(1);
  expect(race.cars[0].y).toBeCloseTo((ascending ? south : west).elevation * HEIGHT_STEP);
});
