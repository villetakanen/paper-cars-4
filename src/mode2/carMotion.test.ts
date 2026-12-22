import { describe, expect, it } from 'vitest';
import { createCarModel } from './carModel.js';
import { getCarRig } from './carRig.js';
import { resetCarMotion, updateCarMotion } from './carMotion.js';
import { CAR_IDS } from './cars.js';
import type { RaceCar } from './race.js';

const car: RaceCar = { x: 0, z: 0, heading: 0, steeringLevel: 0, corneringLoad: 0,
  speed: 0, velocityX: 0, velocityZ: 0, checkpointsCleared: 0, archetype: 'family',
  surface: 'road', surfaceGrip: 1, surfaceDrag: 0, impact: 0, angularVelocity: 0,
  y: 0.2, vy: 0, grounded: true, pitch: 0, pitchRate: 0, roll: 0, compression: 0, landingLoad: 0 };

describe('accepted wheel motion', () => {
  it('rolls from signed longitudinal displacement, not lateral movement or intent', () => {
    const model = createCarModel(0, 'family');
    const wheels = getCarRig(model)!.wheels;
    updateCarMotion(model, car, { ...car, z: -1 });
    for (const wheel of wheels) expect(wheel.spin.rotation.x).toBeCloseTo(-1 / wheel.radius);
    updateCarMotion(model, car, { ...car, z: 1 });
    updateCarMotion(model, car, { ...car, x: 2, speed: 10 });
    updateCarMotion(model, car, car);
    for (const wheel of wheels) expect(wheel.spin.rotation.x).toBeCloseTo(0);
  });
  it('uses the short midpoint across heading wrap', () => {
    const model = createCarModel(0, 'family');
    updateCarMotion(model, { ...car, heading: Math.PI - 0.1 }, { ...car, heading: -Math.PI + 0.1, z: 1 });
    const wheel = getCarRig(model)!.wheels[0]!;
    expect(wheel.spin.rotation.x).toBeCloseTo(-1 / wheel.radius);
  });
  it.each(CAR_IDS)('steers only front wheels independently and resets %s', archetype => {
    const model = createCarModel(0, archetype);
    const other = createCarModel(0, archetype);
    const wheels = getCarRig(model)!.wheels;
    const lock = { sports: 9, truck: 12, family: 20, jeep: 11, rally: 11 }[archetype] * Math.PI / 180;
    updateCarMotion(model, car, { ...car, archetype, steeringLevel: 1, z: -1 });
    for (const wheel of wheels) {
      if (wheel.steering) expect(wheel.steering.rotation.y).toBeCloseTo(-lock);
      else expect(wheel.spin.parent).toBe(model);
    }
    expect(getCarRig(other)!.wheels.every(w => w.spin.rotation.x === 0 && (!w.steering || w.steering.rotation.y === 0))).toBe(true);
    updateCarMotion(model, car, { ...car, archetype, steeringLevel: -0.5 });
    for (const wheel of wheels) if (wheel.steering) expect(wheel.steering.rotation.y).toBeCloseTo(lock / 2);
    resetCarMotion(model);
    for (const wheel of wheels) {
      expect(wheel.spin.rotation.x).toBe(0);
      if (wheel.steering) expect(wheel.steering.rotation.y).toBe(0);
    }
  });

  it('keeps impact squash and steering without adding a second load tilt for simulated suspension', () => {
    const model = createCarModel(0, 'sports');
    const rig = getCarRig(model)!;
    const sprung = { ...car, archetype: 'sports' as const, pitch: 0.04, roll: 0.03 };
    updateCarMotion(model, sprung, { ...sprung, velocityX: 0.2, velocityZ: -0.5,
      impact: 1, steeringLevel: 1 }, 0.05);
    expect(rig.pitch.rotation.x).toBe(0);
    expect(rig.roll.rotation.z).toBe(0);
    expect(rig.roll.scale.y).toBeCloseTo(0.82);
    expect(rig.wheels.some(({ steering }) => steering && steering.rotation.y !== 0)).toBe(true);
  });

  it.each(CAR_IDS)('clears residual body tilt on the first airborne frame for %s', archetype => {
    const model = createCarModel(0, archetype);
    const rig = getCarRig(model)!;
    rig.pitch.rotation.x = 0.1;
    rig.roll.rotation.z = -0.15;
    const before = { ...car, archetype };
    updateCarMotion(model, before, { ...before, grounded: false, pitch: 0.14, roll: -0.22, impact: 0.5 });
    expect(rig.pitch.rotation.x).toBe(0);
    expect(rig.roll.rotation.z).toBe(0);
    expect(rig.roll.scale.y).toBeCloseTo(1 - 0.18 * 0.5 ** 2);
  });

  it('pitches, rolls and recoils only on the sprung body of the affected car', () => {
    const model = createCarModel(0, 'family');
    const other = createCarModel(0, 'family');
    const rig = getCarRig(model)!;
    const moving = { ...car, velocityX: 0.2, velocityZ: -0.5 };
    updateCarMotion(model, car, moving, 0.05);
    expect(rig.pitch.rotation.x).toBeGreaterThan(0);
    expect(rig.roll.rotation.z).toBeGreaterThan(0);
    updateCarMotion(model, moving, { ...car, impact: 1 }, 0.05);
    expect(rig.pitch.rotation.x).toBeLessThan(0);
    expect(rig.roll.scale.y).toBeCloseTo(0.82);
    expect(model.scale.toArray()).toEqual([1, 1, 1]);
    expect(getCarRig(other)!.roll.scale.y).toBe(1);
    expect(rig.wheels.every(({ spin }) => spin.scale.y === 1)).toBe(true);
    updateCarMotion(model, car, car, 0.2);
    expect(rig.roll.scale.y).toBe(1);
    resetCarMotion(model);
    expect(rig.pitch.rotation.x).toBe(0);
    expect(rig.roll.rotation.z).toBe(0);
  });
});
