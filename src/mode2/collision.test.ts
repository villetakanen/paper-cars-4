import { expect, test } from 'vitest';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { STARTER_CITY } from '../city/starterCity.js';
import { CAR_ARCHETYPES } from './cars.js';
import { createCollisionField, isCarPoseClear, resolveContacts, type CarBody, type CollisionField } from './collision.js';

const open: CollisionField = {
  board: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 },
  obstacles: new Map(),
};
const { width, length } = CAR_ARCHETYPES.family;

function body(overrides: Partial<CarBody>): CarBody {
  return {
    archetype: 'family', x: 0, z: 0, heading: 0,
    velocityX: 0, velocityZ: 0, angularVelocity: 0, impact: 0, ...overrides,
  };
}

function unexpectedRetry(): CarBody {
  throw new Error('Expected the proposed heading to fit');
}

test('a hillside cut keeps the bend clear and stops grounded cars on both sides of the new wall', () => {
  const block = { x: 0, z: 0, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
  const profile = createHeightProfile({
    blocks: [block], cellSize: 1,
    terrain: [{ x: 1, z: 0, corners: { northwest: 4, northeast: 4, southwest: 4, southeast: 4 } }],
  });
  const field = createCollisionField([block], { minX: -2, minZ: -2, maxX: 3, maxZ: 3, width: 6, depth: 6 }, 1,
    'cut', [...profile.cliffs, ...profile.cutWalls], [], profile.sampleGround);
  for (let i = 0; i <= 20; i += 1) {
    const heading = i / 20 * Math.PI / 2;
    const x = -0.5 + 1.5 * Math.sin(heading);
    const z = 1.5 - 1.5 * Math.cos(heading);
    expect(profile.sampleGround(x, z)).toEqual({ surface: 'road', y: 0 });
    expect(isCarPoseClear(field, body({ x, z, y: 0, grounded: true, heading: heading - Math.PI / 2 }))).toBe(true);
  }
  const wall = profile.cutWalls.find(w => {
    const x = (w.x1 + w.x2) / 2;
    const z = (w.z1 + w.z2) / 2;
    return x > 0.65 && x < 0.9 && z > 0.15 && z < 0.4;
  })!;
  expect(wall).toBeDefined();
  const x = (wall.x1 + wall.x2) / 2;
  const z = (wall.z1 + wall.z2) / 2;
  const dx = wall.x2 - wall.x1;
  const dz = wall.z2 - wall.z1;
  const t = 0.02 / Math.hypot(dx, dz);
  for (const side of [-1, 1]) {
    const pose = body({
      x: x - dz * t * side, z: z + dx * t * side,
      y: side > 0 ? 0 : Math.max(wall.b1, wall.b2), grounded: true,
    });
    expect(isCarPoseClear(field, pose)).toBe(false);
    const previous = { ...pose, x: x - dz * t * side * 8, z: z + dx * t * side * 8 };
    const crossed = {
      ...pose, x: x + dz * t * side * 2, z: z - dx * t * side * 2,
      velocityX: dz * side, velocityZ: -dx * side,
    };
    expect(isCarPoseClear(field, previous)).toBe(true);
    resolveContacts(field, [crossed], [previous], unexpectedRetry);
    expect(((crossed.z - z) * dx - (crossed.x - x) * dz) * side).toBeGreaterThan(0);
  }
});

test.each([
  { orientation: 'nose-first', heading: 0, z: length / 2 - 0.0075, turn: 1 },
  { orientation: 'left-side', heading: Math.PI / 2, z: width / 2 - 0.005, turn: 1 },
  { orientation: 'right-side', heading: -Math.PI / 2, z: width / 2 - 0.005, turn: -1 },
])('wall contacts preserve glancing speed and give $orientation square impacts rebound and spin', ({ heading, z, turn }) => {
  const field: CollisionField = {
    ...open,
    obstacles: new Map([['wall', { minX: -1, maxX: 1, minZ: -1, maxZ: 0 }]]),
  };
  const scrape = body({
    z: width / 2 - 0.005, heading: Math.PI / 2, velocityX: Math.sqrt(2.5 ** 2 - 0.4 ** 2), velocityZ: -0.4,
  });
  const square = body({ z, heading, velocityZ: -2.5 });
  expect(isCarPoseClear(field, scrape)).toBe(false);
  expect(isCarPoseClear(field, square)).toBe(false);

  resolveContacts(field, [scrape], [{ ...scrape, z: width / 2 + 0.005 }], unexpectedRetry);
  resolveContacts(field, [square], [{ ...square, z: z + 0.02 }], unexpectedRetry);

  expect(scrape.velocityX).toBeGreaterThan(2.35);
  expect(scrape.angularVelocity).toBe(0);
  expect(square.velocityZ).toBeCloseTo(0.5);
  expect(Math.hypot(square.velocityX, square.velocityZ)).toBeLessThan(0.75);
  expect(square.angularVelocity * turn).toBeGreaterThan(1);
  expect(square.impact).toBeGreaterThan(scrape.impact);
  expect(square.impact).toBeLessThanOrEqual(1);
  expect(isCarPoseClear(field, scrape)).toBe(true);
  expect(isCarPoseClear(field, square)).toBe(true);
});

test.each([-1, 1])('an off-centre hit transfers motion and spin to both cars at offset %s', (side) => {
  const contactX = -(width + length) / 2;
  const striker = body({ heading: Math.PI / 2, x: contactX + 0.01, z: side * length * 0.42, velocityX: 2.5 });
  const receiver = body({});
  expect(isCarPoseClear(open, striker, receiver)).toBe(false);

  resolveContacts(open, [striker, receiver], [{ ...striker, x: contactX - 0.01 }, { ...receiver }], unexpectedRetry);

  expect(striker.velocityX).toBeLessThan(2.5);
  expect(receiver.velocityX).toBeGreaterThan(0.5);
  expect(receiver.velocityX + striker.velocityX).toBeCloseTo(2.5);
  expect(receiver.angularVelocity * side).toBeLessThan(-0.2);
  expect(striker.angularVelocity * side).toBeLessThan(-0.05);
  expect(isCarPoseClear(open, striker, receiver)).toBe(true);
});

test('retry discards spin and impact from the rejected pose', () => {
  const slot = width + 0.01;
  const field: CollisionField = {
    board: { ...open.board, minX: 0 },
    obstacles: new Map([['slot wall', { minX: slot, maxX: 1, minZ: -1, maxZ: 1 }]]),
  };
  const previous = body({ x: slot / 2, angularVelocity: 0.4, impact: 0.2 });
  const noTurn = { ...previous, z: -0.01, velocityZ: -1 };
  const proposed = { ...noTurn, heading: 0.1, velocityX: -1.5 };
  expect(isCarPoseClear(field, proposed)).toBe(false);

  resolveContacts(field, [proposed], [previous], () => noTurn);

  expect(proposed).toEqual(noTurn);
  expect(isCarPoseClear(field, proposed)).toBe(true);
});

test('vertically stacked cars clear only when the lower car fits beneath the upper one', () => {
  const sports = body({ archetype: 'sports' });
  const jeep = body({ archetype: 'jeep' });
  const gap = 0.1;
  expect(isCarPoseClear(open, sports, { ...jeep, y: gap })).toBe(true);
  expect(isCarPoseClear(open, { ...jeep, y: gap }, sports)).toBe(true);
  expect(isCarPoseClear(open, jeep, { ...sports, y: gap })).toBe(false);
  expect(isCarPoseClear(open, { ...sports, y: gap }, jeep)).toBe(false);
});

test.each([2, 4])('Family cars make nose-to-nose contact on a %i-step west ramp', (rise) => {
  const { sampleGround } = createHeightProfile({
    ...STARTER_CITY,
    blocks: STARTER_CITY.blocks.map((block) => block.x === -6 && block.z === 0
      ? { ...block, slope: { highElevation: 1 + rise, uphill: 'west' } } : block),
  });
  const field = { ...open, board: { ...open.board, minX: -7 }, collisionGround: sampleGround };
  const at = (x: number, heading: number, velocityX: number) => body({
    x, heading, velocityX, y: sampleGround(x, 0).y, grounded: true,
  });
  const overlap = 0.001;
  const a = at(-6 - (length - overlap) / 2, Math.PI / 2, 1);
  const b = at(-6 + (length - overlap) / 2, -Math.PI / 2, -1);
  expect(a.y! - b.y!).toBeCloseTo((length - overlap) * rise * HEIGHT_STEP);
  expect(a.y! - b.y! > CAR_ARCHETYPES.family.height).toBe(rise === 4);
  expect(isCarPoseClear(field, a, b)).toBe(false);
  expect(isCarPoseClear(field, { ...a, grounded: false, y: a.y! + 0.2 }, b)).toBe(true);

  resolveContacts(field, [a, b], [at(a.x - overlap, a.heading, 1), at(b.x + overlap, b.heading, -1)],
    unexpectedRetry);

  expect(b.x - a.x).toBeGreaterThanOrEqual(length);
  expect(a.velocityX).toBeLessThan(0);
  expect(b.velocityX).toBeGreaterThan(0);
});

test('rollback rejects a sweep into a restored car on the starter west ramp', () => {
  const { sampleGround } = createHeightProfile(STARTER_CITY);
  const slot = width + 0.01;
  const field: CollisionField = {
    board: { ...open.board, minX: -7, minZ: 0 },
    obstacles: new Map([['slot wall', { minX: -7, maxX: -5, minZ: slot, maxZ: 1 }]]),
    collisionGround: sampleGround,
  };
  const at = (x: number) => body({ x, z: slot / 2, heading: Math.PI / 2,
    y: sampleGround(x, slot / 2).y, grounded: true });
  const parked = at(-6);
  const stuck = { ...at(-5.65), heading: parked.heading + 0.1 };
  const previous = at(-6.4);
  const proposed = at(-6.24);

  resolveContacts(field, [stuck, proposed], [parked, previous], () => ({ ...stuck }));

  expect(stuck.x).toBe(parked.x);
  expect(proposed.x).toBe(previous.x);
});

test.each([
  { jeepY: 0.1, sportsY: 0, expectedZ: -1.5 },
  { jeepY: 0, sportsY: 0.1, expectedZ: 1.5 },
])('keeps a clear sweep past a restored Jeep at height $jeepY', ({ jeepY, sportsY, expectedZ }) => {
  const slot = CAR_ARCHETYPES.jeep.width + 0.01;
  const field: CollisionField = {
    board: { ...open.board, minX: 0 },
    obstacles: new Map([['slot wall', { minX: slot, maxX: 1, minZ: -1, maxZ: 1 }]]),
  };
  const parked = body({ archetype: 'jeep', x: slot / 2, y: jeepY });
  const stuck = { ...parked, heading: 0.1 };
  const previous = body({ archetype: 'sports', x: slot / 2, z: 1.5, y: sportsY });
  const proposed = { ...previous, z: -1.5 };

  resolveContacts(field, [stuck, proposed], [parked, previous], () => ({ ...parked, heading: 0.1 }));

  expect(stuck).toMatchObject({ x: parked.x, z: parked.z, heading: parked.heading });
  expect(proposed.z).toBe(expectedZ);
});

test('bridge slab contact uses the height of the approaching car', () => {
  const field: CollisionField = {
    ...open,
    bridgeStructures: [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1, minY: 0.1, maxY: 0.15, deck: true }],
  };
  expect(isCarPoseClear(field, body({ archetype: 'sports' }))).toBe(true);
  expect(isCarPoseClear(field, body({ archetype: 'jeep' }))).toBe(false);
});

test('a grounded car overhanging a bridge still clears a car below the deck', () => {
  const field: CollisionField = {
    ...open,
    bridgeStructures: [{ minX: -1, maxX: 0, minZ: -1, maxZ: 1, minY: 0.125, maxY: 0.2, deck: true }],
    collisionGround: (x, _z, y = 0.2) => ({ surface: 'road', y: x <= 0 && y > 0.1 ? 0.2 : 0 }),
  };
  const upper = body({ x: -0.01, heading: Math.PI / 2, y: 0.2, grounded: true });
  const lower = body({ x: 0.1, heading: -Math.PI / 2, y: 0, grounded: true });
  expect(isCarPoseClear(field, upper, lower)).toBe(true);
  expect(isCarPoseClear(field, lower, upper)).toBe(true);
});
