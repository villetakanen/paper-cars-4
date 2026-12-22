import { expect, test } from 'vitest';
import { STARTER_CITY } from '../city/index.js';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import { carCorners, resolveContacts, type CarBody } from './collision.js';
import { prepareRaceCourse } from './race.js';
import { sampleSuspensionSupport, stepSuspension, suspensionTraction, type SuspensionCar } from './suspension.js';
import type { SampleGround } from './surfaces.js';

const dt = 1 / 120;
const idle = { accelerate: false, brake: false };
const flat: SampleGround = () => ({ y: 0, surface: 'road' });

type TestCar = SuspensionCar & Pick<CarBody, 'impact' | 'angularVelocity'>;

function car(archetype: CarId, overrides: Partial<TestCar> = {}): TestCar {
  return { archetype, x: 0, y: 0, z: 0, heading: 0, vy: 0, grounded: true,
    surface: 'road', impact: 0, angularVelocity: 0, velocityX: 0, velocityZ: 0,
    pitch: 0, pitchRate: 0, roll: 0, compression: 0, landingLoad: 0, ...overrides };
}

function tick<T extends SuspensionCar>(previous: T, sample: SampleGround, pedals = idle,
  planar: Partial<Pick<SuspensionCar, 'velocityX' | 'velocityZ' | 'heading'>> = {}): T {
  const motion = { ...previous, ...planar };
  const next = { ...motion, x: motion.x + motion.velocityX * dt, z: motion.z + motion.velocityZ * dt };
  return { ...next, ...stepSuspension(previous, next, pedals, sample, dt) };
}

const crest = createHeightProfile({
  blocks: [], cellSize: 1,
  terrain: [
    { x: 0, z: 0, corners: { northwest: 3, northeast: 3, southwest: 0, southeast: 0 } },
    { x: 0, z: -1, corners: { northwest: 0, northeast: 0, southwest: 3, southeast: 3 } },
  ],
}).sampleGround;

test.each(['sports', 'truck'] as const)('%s launches at speed on a continuous 3-step crest, but not slowly', (archetype) => {
  const z = -0.22;
  const start = car(archetype, { z, y: crest(0, z).y, surface: 'grass' });
  let fast = { ...start, velocityZ: -2.25 };
  let slow = { ...start, velocityZ: -0.4 };
  let bestWheelClearance = 0;
  const { length, wheelbase } = CAR_ARCHETYPES[archetype];
  const axle = (wheelbase ?? length * 0.6) / 2;
  let airborne = false;
  for (let i = 0; i < 120; i++) {
    slow = tick(slow, crest);
    expect(slow.grounded).toBe(true);
    expect(slow.y).toBe(crest(slow.x, slow.z).y);
    if (!airborne || !fast.grounded) {
      fast = tick(fast, crest);
      airborne ||= !fast.grounded;
      if (!fast.grounded) {
        const front = fast.y + axle * Math.sin(fast.pitch) - crest(fast.x, fast.z - axle * Math.cos(fast.pitch)).y;
        const rear = fast.y - axle * Math.sin(fast.pitch) - crest(fast.x, fast.z + axle * Math.cos(fast.pitch)).y;
        bestWheelClearance = Math.max(bestWheelClearance, Math.min(front, rear));
      }
    }
  }
  expect(slow.z).toBeLessThan(-0.5);
  expect(airborne).toBe(true);
  expect(bestWheelClearance).toBeGreaterThan(0.015);
  expect(fast.velocityZ).toBe(-2.25);
  expect(fast.grounded).toBe(true);
  expect(fast.vy).toBe(0);
  expect(fast.landingLoad).toBeGreaterThan(0);
});

test.each(['sports', 'truck'] as const)('%s stays on the starter boulevard in both directions at top speed', (archetype) => {
  const { sampleGround } = prepareRaceCourse(STARTER_CITY);
  const { topSpeed } = CAR_ARCHETYPES[archetype];
  for (const direction of [-1, 1]) {
    const z = direction === -1 ? -1.42 : -2.58;
    let next = car(archetype, { z, y: sampleGround(0, z).y, heading: direction < 0 ? 0 : Math.PI,
      velocityZ: direction * topSpeed });
    for (let i = 0; i < 70; i++) {
      next = tick(next, sampleGround);
      expect(next.grounded).toBe(true);
      expect(next.vy).toBe(0);
      expect(next.y).toBeCloseTo(sampleGround(next.x, next.z).y);
    }
  }
});

test('committing suspension after contact keeps the car below the starter cliff face', () => {
  const course = prepareRaceCourse(STARTER_CITY);
  const cliffX = 3.5;
  const x = cliffX - 0.4;
  const z = 2;
  const speed = CAR_ARCHETYPES.sports.topSpeed;
  const ground = course.sampleGround(x, z);
  let previous = car('sports', { x, z, ...ground, heading: Math.PI / 2 });
  let impact = 0;
  for (let i = 0; i < 40; i++) {
    const next = { ...previous, x: previous.x + speed * dt, velocityX: speed };
    resolveContacts(course, [next], [previous], () => next);
    previous = { ...next, ...stepSuspension(previous, next, idle, course.sampleGround, dt) };
    expect(previous).toMatchObject({ grounded: true, y: ground.y, vy: 0 });
    expect(carCorners(previous).every(([cornerX]) => cornerX <= cliffX)).toBe(true);
    impact = Math.max(impact, previous.impact);
  }
  expect(impact).toBeGreaterThan(0.5);
});

test('suspension carries the car over the starter cliff lip until the last wheels leave it', () => {
  const course = prepareRaceCourse(STARTER_CITY);
  const cliffX = 3.5;
  const x = cliffX + 0.4;
  const z = 2;
  const speed = CAR_ARCHETYPES.sports.topSpeed;
  const upper = course.sampleGround(x, z);
  const lower = course.sampleGround(2.55, z); // Pavement in the lower runout.
  expect(upper.y).toBeGreaterThan(lower.y);
  let next = car('sports', { x, z, ...upper, heading: -Math.PI / 2, velocityX: -speed });
  let supportedPastEdge = false;
  let lastAir: TestCar | undefined;
  for (let i = 0; i < 60; i++) {
    const previous = next;
    next = { ...previous, x: previous.x + previous.velocityX * dt };
    resolveContacts(course, [next], [previous], () => next);
    next = { ...next, ...stepSuspension(previous, next, idle, course.sampleGround, dt) };
    expect(next.impact).toBe(0);
    if (next.grounded) {
      if (lastAir) break;
      expect(next.y).toBe(upper.y);
      supportedPastEdge ||= next.x < cliffX;
    } else {
      if (!lastAir) {
        expect(sampleSuspensionSupport(course.sampleGround, next, upper.y).wheels.every(wheel => !wheel)).toBe(true);
      }
      expect(next.y).toBeGreaterThan(lower.y);
      expect(next.y).toBeLessThan(previous.y);
      expect(next.vy).toBeLessThan(previous.vy);
      lastAir = next;
    }
  }
  expect(supportedPastEdge).toBe(true);
  expect(lastAir?.y).toBeLessThan((upper.y + lower.y) / 2);
  expect(next).toMatchObject({ grounded: true, vy: 0, ...lower });
  expect(course.sampleGround(next.x, next.z)).toEqual(lower);
  expect(next.landingLoad).toBeGreaterThan(0);
});

test('pedal trim is bounded, weaker on the Truck, and does not change gravity or translation', () => {
  const air = { y: 4, vy: 0.4, grounded: false, velocityZ: -2 };
  const fly = (archetype: CarId, pedals: typeof idle) => {
    let next = car(archetype, air);
    for (let i = 0; i < 50; i++) next = tick(next, flat, pedals);
    return next;
  };
  const neutral = fly('sports', idle);
  const gas = { accelerate: true, brake: false };
  const brake = { accelerate: false, brake: true };
  expect(fly('sports', gas).pitch).toBeGreaterThan(fly('truck', gas).pitch);
  expect(fly('truck', gas).pitch).toBeGreaterThan(neutral.pitch);
  expect(fly('sports', brake).pitch).toBeLessThan(fly('truck', brake).pitch);
  expect(fly('truck', brake).pitch).toBeLessThan(neutral.pitch);
  expect(neutral.vy).toBeLessThan(0);
  for (const archetype of ['sports', 'truck'] as const) {
    for (const pedals of [idle, gas, brake, { accelerate: true, brake: true }]) {
      expect(fly(archetype, pedals)).toMatchObject({ y: neutral.y, vy: neutral.vy, heading: 0,
        velocityX: 0, velocityZ: -2, grounded: false });
    }
  }
});

test('touchdown favours pitch relative to the receiving slope and heading relative to travel', () => {
  const slope: SampleGround = (_, z) => ({ y: z * 0.28, surface: 'grass' });
  const slopePitch = -Math.atan(0.28);
  function land(archetype: CarId, pitch: number, heading = 0) {
    const pose = car(archetype, { y: 0.05, vy: -2.4, velocityZ: -2, grounded: false, pitch, heading });
    const { roll } = sampleSuspensionSupport(slope, pose, 0);
    let result = { ...pose, roll };
    for (let i = 0; i < 10 && !result.grounded; i++) result = tick(result, slope);
    expect(result.grounded).toBe(true);
    expect(result.y).toBeCloseTo(slope(result.x, result.z).y);
    expect(result.vy).toBe(0);
    return result;
  }
  const aligned = land('sports', slopePitch);
  const high = land('sports', slopePitch + 0.27);
  const low = land('sports', slopePitch - 0.27);
  const sideways = land('sports', 0, Math.PI / 2);
  const truck = land('truck', slopePitch);
  const traction = (c: SuspensionCar) => suspensionTraction(c, sampleSuspensionSupport(slope, c, c.y));
  for (const mismatch of [high, low, sideways]) {
    expect(mismatch.landingLoad).toBeGreaterThan(aligned.landingLoad);
    expect(mismatch.compression).toBeGreaterThan(aligned.compression);
    expect(traction(mismatch)).toBeLessThan(traction(aligned));
  }
  expect(truck.landingLoad).toBeLessThan(aligned.landingLoad);
  expect(truck.compression).toBeGreaterThan(aligned.compression);
  const recover = (start: SuspensionCar) => {
    let next = start;
    let i = 0;
    while (next.landingLoad > 0.05 && i < 120) { next = tick(next, slope); i++; }
    expect(next.landingLoad).toBeLessThanOrEqual(0.05);
    return i;
  };
  expect(recover(high)).toBeGreaterThan(recover(aligned));
  expect(recover(truck)).toBeLessThan(recover(aligned));
});

test('an overhead deck cannot catch a car from underneath', () => {
  const overhang: SampleGround = (_, z) => ({ y: z < 0 ? 4 * HEIGHT_STEP : 0, surface: 'road' });
  const previous = car('truck', { z: 0.005, y: 0.1, vy: -0.5, velocityZ: -2, grounded: false });
  const next = tick(previous, overhang);
  expect(next.grounded).toBe(false);
  expect(next.y).toBeLessThan(previous.y);
  expect(suspensionTraction(next, sampleSuspensionSupport(overhang, next, next.y))).toBe(0);
});

test('touchdown uses the deck crossed before a lower overlapping surface', () => {
  const ground: SampleGround = (_x, _z, height) => ({ y: height === 0.52 ? 0.52 : 0.46, surface: 'road' });
  const inbound = car('sports', { grounded: false, y: 0.524, vy: -0.75 });
  const landed = stepSuspension(inbound, inbound, idle, ground, dt, {
    sampleLanding: (_x, _z, before, after) => before >= 0.52 && after <= 0.52 ? ground(0, 0, 0.52) : undefined,
  });
  expect(landed).toMatchObject({ grounded: true, y: 0.52, vy: 0 });
  expect(landed.landingLoad).toBeGreaterThan(0);
});

test.each(['sports', 'truck'] as const)('%s transfers chassis weight under acceleration, braking and cornering', (archetype) => {
  const rest = car(archetype);
  expect(tick(rest, flat)).toEqual(rest);
  const gas = tick(rest, flat, idle, { velocityZ: -3 * dt });
  const braking = tick({ ...rest, velocityZ: -2 }, flat, idle, { velocityZ: -2 + 5 * dt });
  const turning = tick(rest, flat, idle, { velocityX: 4 * dt });
  expect(gas.pitch).toBeGreaterThan(0);
  expect(braking.pitch).toBeLessThan(0);
  expect(turning.roll).toBeGreaterThan(0);
  expect([gas, braking, turning].every((c) => c.grounded && c.y === 0 && c.vy === 0)).toBe(true);
  let settled = gas;
  for (let i = 0; i < 150; i++) settled = tick(settled, flat);
  expect(settled.pitch).toBeCloseTo(0, 4);
});

test('Truck spring yields less travel on each successive equal load increment and damps on flat ground', () => {
  function load(height: number, archetype: CarId) {
    const bump: SampleGround = (x, z) => ({ y: Math.min(1, Math.hypot(x, z) / 0.05) * height, surface: 'grass' });
    let next = car(archetype);
    for (let i = 0; i < 120; i++) next = tick(next, bump);
    expect(suspensionTraction(next, sampleSuspensionSupport(bump, next, next.y))).toBeLessThan(1);
    return next;
  }
  const light = load(0.015, 'truck');
  const medium = load(0.03, 'truck');
  const hard = load(0.045, 'truck');
  expect(light.compression).toBeGreaterThan(medium.compression - light.compression);
  expect(medium.compression - light.compression).toBeGreaterThan(hard.compression - medium.compression);
  expect(hard.compression).toBeGreaterThan(load(0.045, 'sports').compression);
  let settled = hard;
  for (let i = 0; i < 100; i++) {
    const next = tick(settled, flat);
    expect(next.compression).toBeGreaterThanOrEqual(0);
    expect(next.compression).toBeLessThan(settled.compression);
    settled = next;
  }
  expect(settled.compression).toBeCloseTo(0, 5);
  expect(suspensionTraction(settled, sampleSuspensionSupport(flat, settled, settled.y))).toBe(1);
});

test('ground traction reflects the signed grade and bank without changing decks', () => {
  const upper = 7 * HEIGHT_STEP;
  const stackedSlope: SampleGround = (x, z, referenceY = 0) => ({ surface: 'road',
    y: (referenceY >= 5 * HEIGHT_STEP ? upper : 3 * HEIGHT_STEP) - 0.2 * z + 0.1 * x });
  const start = car('sports', { y: upper });
  const support = sampleSuspensionSupport(stackedSlope, start, start.y);
  expect(support.y).toBe(upper);
  expect(support.pitch).toBeCloseTo(Math.atan(0.2));
  expect(support.roll).toBeCloseTo(Math.atan(0.1));
  expect(sampleSuspensionSupport(stackedSlope, { ...start, heading: Math.PI }, start.y).pitch).toBeCloseTo(-support.pitch);
  expect(suspensionTraction(start, support)).toBeLessThan(1);
});
