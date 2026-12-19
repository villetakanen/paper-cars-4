import { expect, test } from 'vitest';
import { isCarPoseClear, resolveContacts, type CarBody, type CollisionField } from './collision.js';

const open: CollisionField = {
  board: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 },
  obstacles: new Map(),
};

function body(overrides: Partial<CarBody>): CarBody {
  return {
    archetype: 'family', x: 0, z: 0, heading: 0,
    velocityX: 0, velocityZ: 0, angularVelocity: 0, impact: 0, ...overrides,
  };
}

function unexpectedRetry(): CarBody {
  throw new Error('Expected the proposed heading to fit');
}

test.each([
  { orientation: 'nose-first', heading: 0, z: 0.18, turn: 1 },
  { orientation: 'left-side', heading: Math.PI / 2, z: 0.07, turn: 1 },
  { orientation: 'right-side', heading: -Math.PI / 2, z: 0.07, turn: -1 },
])('wall contacts preserve glancing speed and give $orientation square impacts rebound and spin', ({ heading, z, turn }) => {
  const field: CollisionField = {
    ...open,
    obstacles: new Map([['wall', { minX: -1, maxX: 1, minZ: -1, maxZ: 0 }]]),
  };
  const scrape = body({ z: 0.07, heading: Math.PI / 2, velocityX: Math.sqrt(2.5 ** 2 - 0.4 ** 2), velocityZ: -0.4 });
  const square = body({ z, heading, velocityZ: -2.5 });
  expect(isCarPoseClear(field, scrape)).toBe(false);
  expect(isCarPoseClear(field, square)).toBe(false);

  resolveContacts(field, [scrape], [{ ...scrape, z: 0.08 }], unexpectedRetry);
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
  const striker = body({ heading: Math.PI / 2, x: -0.255, z: side * 0.16, velocityX: 2.5 });
  const receiver = body({});
  expect(isCarPoseClear(open, striker, receiver)).toBe(false);

  resolveContacts(open, [striker, receiver], [{ ...striker, x: -0.275 }, { ...receiver }], unexpectedRetry);

  expect(striker.velocityX).toBeLessThan(2.5);
  expect(receiver.velocityX).toBeGreaterThan(0.5);
  expect(receiver.velocityX + striker.velocityX).toBeCloseTo(2.5);
  expect(receiver.angularVelocity * side).toBeLessThan(-0.2);
  expect(striker.angularVelocity * side).toBeLessThan(-0.05);
  expect(isCarPoseClear(open, striker, receiver)).toBe(true);
});

test('retry discards spin and impact from the rejected pose', () => {
  const field: CollisionField = {
    board: { ...open.board, minX: 0 },
    obstacles: new Map([['slot wall', { minX: 0.16, maxX: 1, minZ: -1, maxZ: 1 }]]),
  };
  const previous = body({ x: 0.08, angularVelocity: 0.4, impact: 0.2 });
  const noTurn = { ...previous, z: -0.01, velocityZ: -1 };
  const proposed = { ...noTurn, heading: 0.1, velocityX: -1.5 };
  expect(isCarPoseClear(field, proposed)).toBe(false);

  resolveContacts(field, [proposed], [previous], () => noTurn);

  expect(proposed).toEqual(noTurn);
  expect(isCarPoseClear(field, proposed)).toBe(true);
});
