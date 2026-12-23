import { expect, test } from 'vitest';
import { STARTER_CITY, type PlacedRoadBlock } from '../city/index.js';
import { createHeightProfile } from '../city/profile.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import { isCarPoseClear } from './collision.js';
import { carVolume, vertices } from './contactGeometry.js';
import { DEFAULT_TUNING, surfaceTuning, type RaceTuning } from './handling.js';
import { createRaceState, prepareRaceCourse, stepRace, type DriveInput, type RaceCourse, type RaceState } from './race.js';
import { sampleSuspensionSupport, suspensionTraction } from './suspension.js';

const tick = 1 / 120;
const idle: DriveInput = { accelerate: false, brake: false, left: false, right: false };
const turn = { ...idle, right: true };
const poweredTurn = { ...turn, accelerate: true };
const asphalt: RaceCourse = {
  ...prepareRaceCourse(STARTER_CITY),
  board: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
  obstacles: new Map(),
  sampleGround: () => ({ surface: 'road', y: 0.2 }),
};

function approach(course: RaceCourse, id: CarId): RaceState {
  const race = createRaceState(course, [id]);
  return { ...race, prestartRemainingSeconds: 0,
    cars: [{ ...race.cars[0], x: 0, z: 0, heading: 0, speed: 2.1, velocityZ: -2.1 }] };
}

function advance(course: RaceCourse, race: RaceState, input: DriveInput, ticks: number, tuning?: RaceTuning) {
  for (let frame = 0; frame < ticks; frame += 1) race = stepRace(course, race, [input], tick, tuning);
  return race;
}

test.each(CAR_IDS)('%s turns in further while lifting at the same entry speed', (id) => {
  const start = approach(asphalt, id);
  const powered = advance(asphalt, start, poweredTurn, 22).cars[0];
  const lifted = advance(asphalt, start, turn, 22).cars[0];
  expect(lifted.heading).toBeGreaterThan(powered.heading * 1.07);
  expect(lifted.speed).toBeGreaterThan(start.cars[0].speed * 0.64);
  expect(lifted.speed).toBeLessThan(powered.speed);
});

test('matched paved runs differ in when a slide builds and how long recovery takes', () => {
  function sample(id: CarId) {
    const start = approach(asphalt, id);
    const turning = advance(asphalt, start, poweredTurn, 30);
    const sliding = turning.cars[0];
    const slip = Math.atan2(Math.abs(sliding.velocityX * Math.cos(sliding.heading)
      + sliding.velocityZ * Math.sin(sliding.heading)), sliding.speed);
    const recovered = advance(asphalt, turning, { ...idle, accelerate: true }, 32).cars[0];
    return { slip, unhealedFraction: recovered.corneringLoad / sliding.corneringLoad };
  }
  const sports = sample('sports'), family = sample('family'), jeep = sample('jeep'), rally = sample('rally');
  const truck = sample('truck');
  expect(truck.slip).toBeLessThan(sports.slip);
  expect(truck.unhealedFraction).toBeLessThan(sports.unhealedFraction);
  expect(sports.slip).toBeGreaterThan(family.slip);
  expect(family.slip).toBeGreaterThan(rally.slip);
  expect(rally.slip).toBeGreaterThan(jeep.slip);
  expect(sports.unhealedFraction).toBeGreaterThan(family.unhealedFraction);
  expect(family.unhealedFraction).toBeGreaterThan(rally.unhealedFraction);
  expect(rally.unhealedFraction).toBeGreaterThan(jeep.unhealedFraction);
});

test.each(['grass', 'sand', 'dirt'] as const)('eases into %s and recovers on returning to asphalt', (surface) => {
  const course: RaceCourse = {
    ...asphalt,
    sampleGround: (_x, z) => ({ surface: z < -0.15 && z > -0.75 ? surface : 'road', y: 0.2 }),
  };
  let race = approach(course, 'family');
  let reference = approach(asphalt, 'family');
  let entered = false;
  let returned = false;
  let leadingTyresResponded = false;
  let maximumSlip = 0;
  let looseGroundDrag = 0;
  const loose = DEFAULT_TUNING.surfaces[surface];
  const turn = { ...idle, right: true, accelerate: true };
  for (let frame = 0; frame < 88; frame += 1) {
    const previous = race.cars[0];
    race = stepRace(course, race, [turn], tick);
    reference = stepRace(asphalt, reference, [turn], tick);
    const car = race.cars[0];
    expect(Math.abs(car.heading - previous.heading)).toBeLessThan(0.03);
    expect(Math.abs(car.speed - previous.speed)).toBeLessThan(0.05);
    // A tyre can enter or leave before the chassis centre. In either direction
    // the local response must blend, not snap to the new material.
    expect(Math.abs(car.surfaceGrip - previous.surfaceGrip)).toBeLessThan((1 - loose.grip) * 0.08);
    expect(Math.abs(car.surfaceDrag - previous.surfaceDrag)).toBeLessThan(loose.drag * 0.08);
    if (!entered && car.surface === 'road' && car.surfaceGrip < 1) leadingTyresResponded = true;
    if (car.surface === surface) {
      entered = true;
      expect(car.surfaceGrip).toBeGreaterThan(loose.grip);
      expect(car.surfaceDrag).toBeGreaterThan(0);
      maximumSlip = Math.max(maximumSlip,
        Math.abs(car.velocityX * Math.cos(car.heading) + car.velocityZ * Math.sin(car.heading)));
      looseGroundDrag = Math.max(looseGroundDrag, car.surfaceDrag);
      if (frame > 18) expect(car.speed).toBeLessThan(reference.cars[0].speed);
    } else if (entered && previous.surface === surface) {
      returned = true;
      expect(car.surfaceGrip).toBeLessThan(1);
      expect(car.surfaceDrag).toBeGreaterThan(0);
    } else if (returned && car.z < -0.85) {
      expect(car.surfaceGrip).toBeGreaterThan(previous.surfaceGrip);
      expect(car.surfaceDrag).toBeLessThan(previous.surfaceDrag);
    }
  }
  expect(leadingTyresResponded && entered && returned).toBe(true);
  expect(race.cars[0].surfaceDrag).toBeLessThan(looseGroundDrag * 0.1);
  expect(maximumSlip).toBeGreaterThan(0.25);
});

test('samples Rock and Grass at individual tyres inside one terrain cell', () => {
  const { sampleGround } = createHeightProfile({
    blocks: [], cellSize: 2,
    terrain: [{ x: 0, z: 0, paint: 'rock', corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } }],
  });
  const support = sampleSuspensionSupport(sampleGround, { x: 0.7, z: 0.7, heading: 0, archetype: 'family' }, 0);
  expect(support.surface).toBe('rock');
  expect(support.wheels.map(wheel => wheel?.surface)).toEqual(['rock', 'rock', 'rock', 'grass']);
  expect(surfaceTuning(DEFAULT_TUNING, 'rock')).toEqual(DEFAULT_TUNING.surfaces.pavement);
});

const gas = { ...idle, accelerate: true };
const brake = { ...idle, brake: true };
const gearedCars = ['sports', 'truck'] as const;

function entry(course: RaceCourse, id: CarId, speed = 0): RaceState {
  const start = approach(course, id);
  const { y, surface } = course.sampleGround(0, 0);
  const { grip, drag } = surfaceTuning(DEFAULT_TUNING, surface);
  return { ...start, cars: [{ ...start.cars[0], y, surface, surfaceGrip: grip, surfaceDrag: drag, speed, velocityZ: -speed }] };
}

function slipAngle({ heading, velocityX, velocityZ, speed }: RaceState['cars'][0]) {
  return Math.atan2(velocityX * Math.cos(heading) + velocityZ * Math.sin(heading), speed);
}

test.each(gearedCars)('%s shifts through all six gears and changes pull and engine braking', (id) => {
  let state = entry(asphalt, id);
  expect(state.cars[0]).toMatchObject({ gear: 1, pitch: 0, pitchRate: 0, roll: 0, compression: 0, landingLoad: 0 });
  const observed: number[] = [];
  let lowPull = 0;
  let highPull = 0;
  let lowCoastDrag = 0;
  let highCoastDrag = 0;
  for (let frame = 0; frame < 210; frame++) {
    const before = state.cars[0];
    const next = advance(asphalt, state, gas, 1);
    const after = next.cars[0];
    if (after.gear !== undefined && !observed.includes(after.gear)) observed.push(after.gear);
    if ((after.gear === 2 || after.gear === 6) && after.gear !== before.gear) {
      const coast = advance(asphalt, state, idle, 1).cars[0];
      const stopped = advance(asphalt, state, brake, 1).cars[0];
      expect(stopped.speed).toBeLessThan(coast.speed);
      const pull = (after.speed - before.speed) / tick;
      const coastDrag = Math.log(before.speed / coast.speed) / tick;
      if (after.gear === 2) { lowPull = pull; lowCoastDrag = coastDrag; }
      else { highPull = pull; highCoastDrag = coastDrag; }
    }
    state = next;
  }
  expect(observed).toEqual([1, 2, 3, 4, 5, 6]);
  expect(lowPull).toBeGreaterThan(highPull * 1.15);
  expect(highPull).toBeGreaterThan(0);
  expect(lowCoastDrag).toBeGreaterThan(highCoastDrag * 1.25);
  expect(highCoastDrag).toBeGreaterThan(0);
  expect(state.cars[0].speed).toBeCloseTo(CAR_ARCHETYPES[id].topSpeed);
  expect(advance(asphalt, state, idle, 300).cars[0].gear).toBe(1);
});

test('Truck reaches the end of a sandy straight and a rough loose climb sooner than Sports', () => {
  const sand: RaceCourse = { ...asphalt, sampleGround: () => ({ surface: 'sand', y: 1 }) };
  const climb: RaceCourse = { ...asphalt, sampleGround: (_x, z) => ({
    surface: z % 0.36 < -0.18 ? 'sand' : 'dirt', y: 1 - 0.34 * z + 0.006 * Math.sin(13 * z),
  }) };
  function crossing(course: RaceCourse, id: CarId) {
    let state = entry(course, id);
    for (let i = 1; i <= 420; i++) {
      state = advance(course, state, gas, 1);
      if (state.cars[0].z <= -1.6) return i;
    }
    throw new Error(`${id} did not reach the end of the section`);
  }
  for (const [section, course] of [['sand', sand], ['climb', climb]] as const) {
    expect(crossing(course, 'truck'), section).toBeLessThan(crossing(course, 'sports') * 0.95);
  }
});

test('Truck climbs authored grass terrain faster than Sports from the same road approach', () => {
  const road = (x: number, z: number): PlacedRoadBlock => ({ x, z, pieceId: 'road-straight', rotation: 90 });
  const climb = prepareRaceCourse({
    id: 'grass-climb', name: 'Grass climb', cellSize: 1,
    blocks: [road(0, 0), road(0, 1), road(2, -6)],
    markers: { startFinish: { x: 0, z: 0 }, repairSlots: [{ x: 0, z: 1 }], routeCheckpoints: [{ x: 2, z: -6 }] },
    terrain: [-1, -2, -3, -4, -5, -6, -7].flatMap(z => [-1, 0, 1].map(x => {
      const high = Math.min(-3 * z, 18);
      const low = Math.min(-3 * (z + 1), 18);
      return { x, z, corners: { northwest: high, northeast: high, southwest: low, southeast: low } };
    })),
  });
  function climbTicks(id: CarId) {
    let state: RaceState = { ...createRaceState(climb, [id]), prestartRemainingSeconds: 0 };
    let entered: { frame: number; y: number } | undefined;
    for (let frame = 1; frame <= 480; frame++) {
      state = advance(climb, state, gas, 1);
      const car = state.cars[0];
      expect(car.grounded).toBe(true);
      expect(car.impact).toBe(0);
      if (car.z > -1) continue;
      expect(car.surface).toBe('grass');
      entered ??= { frame, y: car.y };
      if (car.z <= -6) {
        expect(car.y - entered.y).toBeGreaterThan(1.3);
        return frame - entered.frame;
      }
    }
    throw new Error(`${id} did not reach the top of the grass climb`);
  }
  expect(climbTicks('truck')).toBeLessThan(climbTicks('sports') * 0.97);
});

test('Sports sheds more rear grip under power than Truck', () => {
  function rearRelease(id: CarId) {
    const start = entry(asphalt, id, 2.1);
    const sliding = { ...start.cars[0], corneringLoad: 1, velocityX: -0.5 };
    const state: RaceState = { ...start, cars: [sliding] };
    const rolled = advance(asphalt, state, idle, 1).cars[0];
    const powered = advance(asphalt, state, gas, 1).cars[0];
    return Math.hypot(powered.velocityX, powered.velocityZ) * Math.sin(Math.abs(slipAngle(powered)))
      - Math.hypot(rolled.velocityX, rolled.velocityZ) * Math.sin(Math.abs(slipAngle(rolled)));
  }
  expect(rearRelease('sports')).toBeGreaterThan(0.004);
  expect(rearRelease('sports')).toBeGreaterThan(rearRelease('truck'));
});

test.each([-1, 1])('Truck balances a powered slide and drives out without lifting (turn %i)', direction => {
  const start = entry(asphalt, 'truck', 2.1);
  const bend = advance(asphalt, start, { ...gas, steer: direction * 0.85 }, 64);
  const signedSlip = (car: RaceState['cars'][0]) => -direction * slipAngle(car);
  expect(signedSlip(bend.cars[0])).toBeGreaterThan(0.17);

  const correction = advance(asphalt, bend, { ...gas, steer: -direction }, 20).cars[0];
  expect(Math.abs(slipAngle(correction))).toBeLessThan(signedSlip(bend.cars[0]) * 0.5);

  let slide = bend;
  const countersteer = { ...gas, steer: -direction * 0.45 };
  for (let frame = 1; frame <= 90; frame++) {
    slide = advance(asphalt, slide, countersteer, 1);
    expect(signedSlip(slide.cars[0])).toBeGreaterThan(0.12);
    expect(signedSlip(slide.cars[0])).toBeLessThan(0.26);
    expect(slide.cars[0].speed).toBeGreaterThan(2.3);
  }
  const held = slide.cars[0];
  expect(direction * (held.heading - bend.cars[0].heading)).toBeGreaterThan(0.6);

  const exit = advance(asphalt, slide, gas, 40).cars[0];
  expect(Math.abs(slipAngle(exit))).toBeLessThan(0.04);
  expect(exit.speed).toBeGreaterThan(held.speed);
});

test('Truck can balance a slide with keyboard countersteering taps', () => {
  const bend = advance(asphalt, entry(asphalt, 'truck', 2.1), poweredTurn, 64);
  const left = { ...gas, left: true };
  // Cross centre, then pulse the key to keep the eased steering near partial lock.
  let state = advance(asphalt, bend, left, 18);
  for (let frame = 0; frame < 90; frame++) {
    state = advance(asphalt, state, frame % 10 < 5 ? gas : left, 1);
    expect(slipAngle(state.cars[0])).toBeLessThan(-0.12);
    expect(slipAngle(state.cars[0])).toBeGreaterThan(-0.22);
  }
  const exit = advance(asphalt, state, gas, 40).cars[0];
  expect(Math.abs(slipAngle(exit))).toBeLessThan(0.04);
});

test.each(gearedCars)('%s responds to grade and to transient landing load', (id) => {
  const slope: RaceCourse = { ...asphalt, sampleGround: (_x, z) => ({ surface: 'road', y: 0.2 - 0.36 * z }) };
  const level = approach(asphalt, id);
  const uphill = approach(slope, id);
  const downhill: RaceState = { ...uphill, cars: [{ ...uphill.cars[0], heading: Math.PI, velocityZ: 2.1 }] };
  expect(advance(slope, uphill, gas, 16).cars[0].speed).toBeLessThan(advance(asphalt, level, gas, 16).cars[0].speed);
  expect(advance(slope, downhill, brake, 16).cars[0].speed).toBeGreaterThan(advance(asphalt, level, brake, 16).cars[0].speed);

  const sliding = { ...level.cars[0], velocityX: 0.4 };
  const normal: RaceState = { ...level, cars: [sliding] };
  const landing: RaceState = { ...level, cars: [{ ...sliding, landingLoad: 1 }] };
  const after = advance(asphalt, landing, gas, 1).cars[0];
  expect(after.speed).toBeLessThan(advance(asphalt, normal, gas, 1).cars[0].speed);
  expect(after.velocityX).toBeGreaterThan(advance(asphalt, normal, gas, 1).cars[0].velocityX);
  expect(advance(asphalt, landing, brake, 1).cars[0].speed).toBeGreaterThan(advance(asphalt, normal, brake, 1).cars[0].speed);
});

test.each(gearedCars)('%s uses suspension contact for steering and retains it on a collision retry', id => {
  const bank: RaceCourse = { ...asphalt, sampleGround: x => ({ surface: 'road', y: 0.2 + 0.5 * x }) };
  const start = entry(bank, id, 1);
  const car = { ...start.cars[0], landingLoad: 0.85 };
  const state: RaceState = { ...start, cars: [car] };
  const bankTurn = advance(bank, state, poweredTurn, 1).cars[0];
  const flatTurn = advance(asphalt, state, poweredTurn, 1).cars[0];
  const contact = (course: RaceCourse) => suspensionTraction(car, sampleSuspensionSupport(course.sampleGround, car, car.y));
  expect(bankTurn.heading / flatTurn.heading).toBeCloseTo(contact(bank) / contact(asphalt), 10);

  const straight = advance(bank, state, gas, 1).cars[0];
  // Allow the straight hull to lean with suspension, but leave too little
  // width for the turned hull, no matter how far sideways it is projected.
  const lateral = [car, straight].flatMap(pose => vertices(carVolume(pose)).map(v => v.x));
  const left = Math.min(...lateral) - 0.00001;
  const right = Math.max(...lateral) + 0.00001;
  const turned = vertices(carVolume(bankTurn)).map(v => v.x);
  expect(Math.max(...turned) - Math.min(...turned)).toBeGreaterThan(right - left);
  const slot = { ...bank, obstacles: new Map([
    ['left', { minX: -1, maxX: left, minZ: -1, maxZ: 1 }],
    ['right', { minX: right, maxX: 1, minZ: -1, maxZ: 1 }],
  ]) };
  expect(isCarPoseClear(slot, car)).toBe(true);
  expect(isCarPoseClear(slot, straight)).toBe(true);
  const retried = advance(slot, state, poweredTurn, 1).cars[0];
  expect(straight.z).toBeLessThan(car.z);
  expect(straight.speed).toBeLessThan(advance(asphalt, state, gas, 1).cars[0].speed);
  expect(bankTurn.heading).toBeGreaterThan(car.heading);
  expect(retried).toEqual({ ...straight, steeringLevel: bankTurn.steeringLevel });
});

test('applies live tuning to the next tick without modifying defaults', () => {
  const tuning = structuredClone(DEFAULT_TUNING);
  const defaults = structuredClone(DEFAULT_TUNING);
  const start = approach(asphalt, 'family');
  const brake = { ...idle, brake: true };
  const defaultCoast = advance(asphalt, start, turn, 16).cars[0];
  const defaultBrake = advance(asphalt, start, brake, 16).cars[0];
  tuning.cars.family.coast = 0.3;
  tuning.cars.family.liftRotation = 0.6;
  tuning.cars.family.braking = 10;
  expect(advance(asphalt, start, turn, 16, tuning).cars[0].speed).toBeGreaterThan(defaultCoast.speed);
  expect(advance(asphalt, start, turn, 16, tuning).cars[0].heading).toBeGreaterThan(defaultCoast.heading);
  expect(advance(asphalt, start, brake, 16, tuning).cars[0].speed).toBeLessThan(defaultBrake.speed);

  tuning.cars.family.slideOnset = 0.05;
  const loaded = advance(asphalt, start, poweredTurn, 20, tuning);
  expect(loaded.cars[0].corneringLoad).toBeGreaterThan(
    advance(asphalt, start, poweredTurn, 20).cars[0].corneringLoad);
  tuning.cars.family.recovery = 0.6;
  expect(advance(asphalt, loaded, idle, 20, tuning).cars[0].corneringLoad).toBeGreaterThan(
    advance(asphalt, loaded, idle, 20).cars[0].corneringLoad);
  tuning.surfaces.road = { grip: 0.3, drag: 2 };
  const loose = advance(asphalt, start, poweredTurn, 20, tuning).cars[0];
  expect(loose.surfaceDrag).toBeGreaterThan(1);
  expect(loose.surfaceGrip).toBeLessThan(0.6);
  expect(DEFAULT_TUNING).toEqual(defaults);
});

test('decays impact and spin while the flat car keeps its support height', () => {
  const initial = approach(asphalt, 'family');
  const start: RaceState = {
    ...initial, cars: [{ ...initial.cars[0], impact: 1, angularVelocity: 3 }],
  };
  const early = advance(asphalt, start, idle, 12).cars[0];
  const late = advance(asphalt, start, idle, 25).cars[0];
  expect(early.impact).toBeCloseTo(0.5);
  expect(early.heading).toBeGreaterThan(0.1);
  expect(early.angularVelocity).toBeLessThan(3);
  expect(late.angularVelocity).toBeLessThan(early.angularVelocity);
  expect(late).toMatchObject({ impact: 0, grounded: true, vy: 0, y: 0.2 });
});
