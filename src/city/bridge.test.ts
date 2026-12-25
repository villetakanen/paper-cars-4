import { expect, test } from 'vitest';
import { createCourseGeometry } from '../mode2/courseGeometry.js';
import { isCarPoseClear } from '../mode2/collision.js';
import { createRaceState, prepareRaceCourse, stepRace, type RaceState } from '../mode2/race.js';
import { createBridgeSpans, isBridgePrism } from './bridge.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, groundContainsPoint, groundPolygonsOverlap } from './footprints.js';
import { type PlacedRoadBlock } from './grid.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from './profile.js';

test.each(['road-bend', 'road-intersection'] as const)(
  'an elevated %s follows the paved shape and leaves a joined opening clear',
  (pieceId) => {
    const upper: PlacedRoadBlock = { pieceId, x: 0, z: 0, rotation: 90, elevation: 4 };
    const opening = getPlacedRoadOpenings(upper)[0]!;
    const delta = {
      north: { x: 0, z: -1 }, east: { x: 1, z: 0 }, south: { x: 0, z: 1 }, west: { x: -1, z: 0 },
    }[opening.direction];
    const approach: PlacedRoadBlock = {
      ...delta, elevation: 4, pieceId: 'road-straight', rotation: delta.x ? 0 : 90,
    };
    const lower: PlacedRoadBlock = { pieceId: 'road-straight', x: 0, z: 0, rotation: 0 };
    const blocks = [upper, approach, lower];
    const profile = createHeightProfile({ blocks, cellSize: 1 });
    const span = createBridgeSpans(blocks, 1, profile).find(({ block }) => block === upper)!;
    expect(span.shapedDeck?.faces.length).toBeGreaterThan(1);
    const guardrails = span.guardrails.filter(isBridgePrism);
    if (pieceId === 'road-bend') {
      expect(guardrails.some(({ footprint: [a, b] }) =>
        a![0] !== b![0] && a![1] !== b![1])).toBe(true);
    }
    const lowerSurface = getPlacedRoadSurface(lower)!.polygons;
    for (const { minX, maxX, minZ, maxZ } of span.pillars) {
      expect(groundPolygonsOverlap(lowerSurface,
        [[[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]]])).toBe(false);
    }
    const [x, z] = [(opening.from[0] + opening.to[0]) / 2, (opening.from[1] + opening.to[1]) / 2];
    expect(guardrails.some(({ footprint }) => groundContainsPoint([footprint], { x, z }))).toBe(false);
    const field = createCourseGeometry(blocks, 1, 'bridge-shapes', profile).field!;
    const atOpening = { archetype: 'sports', x, z, y: 4 * HEIGHT_STEP, heading: delta.x ? Math.PI / 2 : 0 } as const;
    expect(isCarPoseClear(field, atOpening)).toBe(true);
    const atCrossingEdge = guardrails.map(({ footprint: [a, b] }) =>
      ({ ...atOpening, x: (a![0] + b![0]) / 2, z: (a![1] + b![1]) / 2 }))
      .find(pose => Math.abs(pose.z) <= 0.25 && isCarPoseClear(field, { ...pose, y: 0 }));
    expect(atCrossingEdge).toBeDefined();
    expect(isCarPoseClear(field, atCrossingEdge!)).toBe(false);
  },
);

test('a rotated three-step ramp carries its rail height through to the level landing', () => {
  const ramp: PlacedRoadBlock = {
    pieceId: 'road-straight', x: 0, z: 0, rotation: 0, elevation: 4,
    slope: { uphill: 'east', highElevation: 7 },
  };
  const blocks: PlacedRoadBlock[] = [ramp, { ...ramp, x: -1, slope: undefined },
    { ...ramp, x: 1, elevation: 7, slope: undefined }];
  const profile = createHeightProfile({ blocks, cellSize: 1 });
  const span = createBridgeSpans(blocks, 1, profile).find(({ block }) => block === ramp)!;
  expect(span.guardrails).toHaveLength(2);
  for (const rail of span.guardrails.filter(isBridgePrism)) {
    expect(rail.base(-0.5, 0)).toBeCloseTo(4 * HEIGHT_STEP);
    expect(rail.base(0.5, 0)).toBeCloseTo(7 * HEIGHT_STEP);
  }
  const field = createCourseGeometry(blocks, 1, 'bridge-ramp', profile).field!;
  for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const y = roadHeightOffset(ramp, 1, x, 0);
    const pose = { archetype: 'sports', x, z: 0, y, heading: Math.PI / 2 } as const;
    expect(isCarPoseClear(field, pose)).toBe(true);
    expect(isCarPoseClear(field, { ...pose, z: 0.37 })).toBe(false);
  }
});

test.each([2, 3])('drives across consecutive %i-step bridge ramps in both directions', (rise) => {
  const road = { pieceId: 'road-straight', z: 0, rotation: 0 } as const;
  const blocks: PlacedRoadBlock[] = [
    { ...road, x: -1, elevation: 0 },
    { ...road, x: 0, elevation: 0, slope: { uphill: 'east', highElevation: rise } },
    { ...road, x: 1, elevation: rise, slope: { uphill: 'east', highElevation: 2 * rise } },
    { ...road, x: 2, elevation: 2 * rise },
    ...[0, 1, 2, 3].map(z => ({ ...road, x: -3, z, rotation: 90 as const })),
  ];
  const course = prepareRaceCourse({
    id: 'consecutive-bridge-ramps', name: 'Consecutive bridge ramps', cellSize: 1, blocks,
    markers: {
      startFinish: { x: -3, z: 0 },
      routeCheckpoints: [{ x: -3, z: 1 }, { x: -3, z: 2 }],
      repairSlots: [{ x: -3, z: 3 }],
    },
  });
  const startingRace = createRaceState(course, ['sports']);
  const forward = { accelerate: true, brake: false, left: false, right: false };
  for (const direction of [1, -1]) {
    const x = direction === 1 ? -0.8 : 1.8;
    const heading = direction * Math.PI / 2;
    let race: RaceState = {
      ...startingRace, prestartRemainingSeconds: 0,
      cars: [{ ...startingRace.cars[0], x, z: 0, heading, velocityX: direction,
        y: direction === 1 ? 0 : 2 * rise * HEIGHT_STEP }],
    };
    const targetX = direction === 1 ? 1.8 : -0.8;
    for (let tick = 0; tick < 240 && direction * (race.cars[0].x - targetX) < 0; tick += 1) {
      race = stepRace(course, race, [forward], 1 / 120);
      const car = race.cars[0];
      expect(car.impact).toBe(0);
      expect(direction * car.velocityX).toBeGreaterThan(0);
      expect(car.grounded).toBe(true);
      expect(car.surface).toBe('road');
      expect(car.y).toBeCloseTo(Math.max(0, Math.min(2, car.x + 0.5)) * rise * HEIGHT_STEP);
    }
    expect(direction * (race.cars[0].x - targetX)).toBeGreaterThanOrEqual(0);
  }
});

test('drives beneath a three-step bridge ramp without changing decks', () => {
  const ramp: PlacedRoadBlock = {
    pieceId: 'road-straight', x: 0, z: 0, rotation: 0, elevation: 4,
    slope: { uphill: 'east', highElevation: 7 },
  };
  const blocks: PlacedRoadBlock[] = [
    ramp, ...[-2, -1, 0, 1, 2].map(z => ({ pieceId: 'road-straight' as const, x: 0, z, rotation: 90 as const })),
  ];
  const course = prepareRaceCourse({
    id: 'sloped-underpass', name: 'Sloped underpass', cellSize: 1, blocks,
    markers: {
      startFinish: { x: 0, z: 2 },
      routeCheckpoints: [{ x: 0, z: 1 }, { x: 0, z: -1 }],
      repairSlots: [{ x: 0, z: -2 }],
    },
  });
  let race = { ...createRaceState(course, ['jeep']), prestartRemainingSeconds: 0 };
  const forward = { accelerate: true, brake: false, left: false, right: false };
  for (let tick = 0; tick < 240 && race.cars[0].z > -0.8; tick += 1) {
    race = stepRace(course, race, [forward], 1 / 120);
    const car = race.cars[0];
    expect(car.impact).toBe(0);
    expect(car.y).toBe(0);
    expect(car.surface).toBe('road');
  }
  expect(race.cars[0].z).toBeLessThanOrEqual(-0.8);
});
