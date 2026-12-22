import { describe, expect, test } from 'vitest';
import { CAR_ARCHETYPES, CAR_IDS } from '../mode2/cars.js';
import { ENGINE_IDLE, ENGINE_VOICES, engineTone, type EngineCar } from './engineTone.js';

const car = (overrides: Partial<EngineCar> = {}): EngineCar =>
  ({ speed: 0, grounded: true, archetype: 'sports', ...overrides });
const sportsAt = (ratio: number, gear: EngineCar['gear']) =>
  car({ speed: ratio * CAR_ARCHETYPES.sports.topSpeed, gear });

describe('engine tone', () => {
  test('a stopped car idles without load', () => {
    expect(engineTone(car(), false)).toEqual({ rpm: ENGINE_IDLE, load: 0 });
  });

  test('revs climb with speed inside a gear and drop on the upshift', () => {
    const early = engineTone(sportsAt(0.10, 1), true).rpm;
    const late = engineTone(sportsAt(0.25, 1), true).rpm;
    const shifted = engineTone(sportsAt(0.27, 2), true).rpm;
    expect(late).toBeGreaterThan(early);
    expect(shifted).toBeLessThan(late);
    expect(shifted).toBeGreaterThan(ENGINE_IDLE);
  });

  test('cars without a modelled gearbox still shift by speed', () => {
    const topSpeed = CAR_ARCHETYPES.rally.topSpeed;
    const before = engineTone(car({ archetype: 'rally', speed: 0.29 * topSpeed }), true).rpm;
    const after = engineTone(car({ archetype: 'rally', speed: 0.31 * topSpeed }), true).rpm;
    expect(after).toBeLessThan(before);
  });

  test('lifting off keeps the revs and removes the load', () => {
    const driving = engineTone(sportsAt(0.5, 3), true);
    const coasting = engineTone(sportsAt(0.5, 3), false);
    expect(coasting.rpm).toBe(driving.rpm);
    expect(driving.load).toBe(1);
    expect(coasting.load).toBe(0);
  });

  test('the engine flares when the car is airborne under throttle', () => {
    const grounded = engineTone(sportsAt(0.5, 3), true);
    const airborne = engineTone({ ...sportsAt(0.5, 3), grounded: false }, true);
    expect(airborne.rpm).toBeGreaterThan(grounded.rpm);
    expect(airborne.load).toBeLessThan(grounded.load);
  });

  test('reversing and top speed stay within the rev range', () => {
    for (const archetype of CAR_IDS) {
      for (const speed of [-1.2, 0, CAR_ARCHETYPES[archetype].topSpeed * 1.3]) {
        const { rpm } = engineTone(car({ archetype, speed }), true);
        expect(rpm).toBeGreaterThanOrEqual(ENGINE_IDLE);
        expect(rpm).toBeLessThanOrEqual(1);
      }
    }
  });

  test('the driver can rev on the grid during the countdown', () => {
    expect(engineTone(car(), true, true).rpm).toBeGreaterThan(engineTone(car(), false, true).rpm);
  });

  test('every car has its own voice, with the Truck lowest', () => {
    const idles = CAR_IDS.map((id) => ENGINE_VOICES[id].idleHz);
    expect(new Set(idles).size).toBe(CAR_IDS.length);
    expect(Math.min(...idles)).toBe(ENGINE_VOICES.truck.idleHz);
  });
});
