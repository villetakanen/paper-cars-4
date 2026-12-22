import { Vector3 } from 'three';
import { expect, test, vi } from 'vitest';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow } from '../render/graphicStyle.js';
import { createCarGrounding } from './carGrounding.js';
import { createCarModel } from './carModel.js';
import { getCarRig } from './carRig.js';
import { CAR_IDS } from './cars.js';

const tilted = { x: 0, y: 0.4, z: 0, heading: 0, grounded: true, pitch: 0.06, roll: 0.05, compression: 0.002 };

test.each(['sports', 'truck'] as const)('%s uses absolute pitch and local, bounded wheel travel', (archetype) => {
  const model = createCarModel(0, archetype);
  const shadow = createCarContactShadow();
  // Deliberately different from the simulated pitch, so double-adding the grade is detectable.
  const slope = (x: number, z: number) => tilted.y + 0.025 * x - 0.030 * z;
  const ground = createCarGrounding(model, shadow, slope);
  const wheels = getCarRig(model)!.wheels.map(({ steering, spin }) => {
    const pivot = steering ?? spin;
    return { pivot, restY: pivot.position.y };
  });
  try {
    ground({ ...tilted, archetype });
    expect(model.position.y).toBeCloseTo(tilted.y - tilted.compression, 8);
    expect(model.rotation.x).toBe(tilted.pitch);
    expect(model.rotation.z).toBe(tilted.roll);
    const travel = wheels.map(({ pivot, restY }) => pivot.position.y - restY);
    expect(Math.max(...travel)).toBeGreaterThan(0.003);
    expect(Math.min(...travel)).toBeLessThan(0);
    for (const { pivot, restY } of wheels) {
      const p = pivot.getWorldPosition(new Vector3());
      expect(p.y - restY).toBeCloseTo(slope(p.x, p.z), 3);
    }

    ground({ ...tilted, archetype, compression: 1 });
    expect(model.position.y).toBeGreaterThan(tilted.y - 0.011);
    expect(wheels.every(({ pivot, restY }) => pivot.position.y - restY < 0.011)).toBe(true);
  } finally {
    disposeObject3DResources([model, shadow]);
  }
});

test.each(CAR_IDS)('%s follows simulation in flight and tumble, then restores tyre and shadow contact', archetype => {
  const deck = vi.fn((_x: number, _z: number, refY?: number) => (refY ?? 0) > 0.6 ? 0.7 : 0.4);
  const droop = { sports: 0.010, truck: 0.022, family: 0, jeep: 0, rally: 0 }[archetype];
  const model = createCarModel(0, archetype);
  const shadow = createCarContactShadow();
  const ground = createCarGrounding(model, shadow, deck);
  const wheels = getCarRig(model)!.wheels.map(({ steering, spin, tire }) => {
    const pivot = steering ?? spin;
    return { pivot, tire, restY: pivot.position.y };
  });
  try {
    const flight = { ...tilted, archetype, grounded: false, y: 0.9, heading: 1, pitch: -0.15 };
    ground(flight);
    expect(model.position.y).toBe(flight.y);
    expect(model.rotation.toArray()).toEqual([flight.pitch, -flight.heading, flight.roll, 'YXZ']);
    expect(shadow.visible).toBe(false);
    for (const { pivot, tire, restY } of wheels) {
      expect(pivot.position.y).toBeCloseTo(restY - droop, 8);
      tire.updateWorldMatrix(true, false);
      const positions = tire.geometry.getAttribute('position');
      const point = new Vector3();
      let bottom = Infinity;
      for (let i = 0; i < positions.count; i++) {
        bottom = Math.min(bottom, point.fromBufferAttribute(positions, i).applyMatrix4(tire.matrixWorld).y);
      }
      expect(bottom).toBeGreaterThan(0.7);
    }

    const tumble = { ...flight, x: -0.5, y: 0.82, z: 1, heading: -1.2, pitch: -1.8, roll: 3.2, tumbleSeconds: 0.2 };
    ground(tumble);
    expect(model.position.toArray()).toEqual([tumble.x, tumble.y, tumble.z]);
    expect(model.rotation.toArray()).toEqual([tumble.pitch, -tumble.heading, tumble.roll, 'YXZ']);
    expect(shadow.visible).toBe(false);
    expect(deck).not.toHaveBeenCalled();

    const landed = { ...tilted, archetype, pitch: 0, roll: 0, y: 0.7, compression: 0.004 };
    ground(landed);
    expect(shadow.visible).toBe(true);
    expect(shadow.position.y).toBeCloseTo(landed.y + 0.002, 8);
    for (const { pivot, restY } of wheels) {
      expect(pivot.position.y).toBeCloseTo(restY + (droop > 0 ? landed.compression : 0), 8);
      expect(pivot.getWorldPosition(new Vector3()).y - restY).toBeCloseTo(landed.y, 8);
    }
    ground({ ...landed, compression: 0 });
    for (const { pivot, restY } of wheels) expect(pivot.position.y).toBeCloseTo(restY, 8);
  } finally {
    disposeObject3DResources([model, shadow]);
  }
});
