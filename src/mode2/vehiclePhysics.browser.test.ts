// @module-tag gameplay-driving

import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { CityDefinition } from '../city/index.js';
import { HEIGHT_STEP } from '../city/profile.js';
import { getCarRig } from './carRig.js';
import { mountMode2 } from './mountMode2.js';

const CREST_STEPS = 5;

// Same road and line, with either a short uphill start or room to accelerate.
// This is an ordinary climb, crest and descent made from straight road pieces.
function bumpCity(fast: boolean): CityDefinition {
  const tiles = Array.from({ length: 14 }, (_, i) => i - 7);
  return {
    id: 'vehicle-physics-bump', name: 'Road Bump', cellSize: 1,
    blocks: tiles.map(z => {
      return { x: 0, z, pieceId: 'road-straight', rotation: 90,
        elevation: z === -1 || z === -2 ? CREST_STEPS : 0,
        ...(z === 0 || z === -3 ? { slope: { highElevation: CREST_STEPS, uphill: z === 0 ? 'north' : 'south' } } : {}) };
    }),
    // Put the asphalt directly on the hill so the test doesn't exercise bridge rails.
    terrain: tiles.flatMap(z => [-1, 0, 1].map(x => {
      const north = z >= -2 && z <= 0 ? CREST_STEPS : 0;
      const south = z >= -3 && z <= -1 ? CREST_STEPS : 0;
      return { x, z, corners: { northwest: north, northeast: north, southwest: south, southeast: south } };
    })),
    markers: { startFinish: { x: 0, z: fast ? 5 : 0 }, routeCheckpoints: [{ x: 0, z: -5 }], repairSlots: [{ x: 0, z: 6 }] },
  };
}

function minimumTyreClearance(model: THREE.Group): number {
  const point = new THREE.Vector3();
  let clearance = Infinity;
  for (const { tire } of getCarRig(model)!.wheels) {
    tire.updateWorldMatrix(true, false);
    const vertices = tire.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(tire.matrixWorld);
      // Test only samples whose tyres are over the level part of the crest.
      if (point.z > -0.5 || point.z < -2.5) return -Infinity;
      clearance = Math.min(clearance, point.y - CREST_STEPS * HEIGHT_STEP);
    }
  }
  return clearance;
}

for (const mode of ['time-trial', 'split-screen'] as const) {
  test.each(['slow', 'fast'] as const)(`${mode}: crosses an ordinary road bump at %s speed`, { timeout: 25_000 }, async speed => {
    const fast = speed === 'fast';
    await page.viewport(1024, 600);
    const root = document.createElement('div');
    document.body.append(root);
    const realNow = performance.now.bind(performance);
    let countdownOffset = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + countdownOffset);
    const errors = vi.spyOn(console, 'error');
    const storage = { getItem: () => null, setItem: () => {} };
    const race = mountMode2(root, bumpCity(fast), { mode, storage, onLeave: () => {} });
    let sawFlight = false;
    let maxGap = -Infinity;
    let poseError = 0;
    let sawContactInFlight = false;
    let sawContactAfterCrossing = false;
    let sawFlightShadow = false;
    let hookedCaster = false;
    const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
      if (!renderer.domElement.matches('.mode2__canvas')) return;
      const model = scene.getObjectByName('paper-car-sports') as THREE.Group | undefined;
      const shadow = scene.getObjectByName('car-contact-shadow');
      if (!model || !shadow) return;
      if (!hookedCaster) {
        getCarRig(model)!.wheels[0]!.tire.onBeforeShadow = () => {
          sawFlightShadow ||= !race.getRaceState().cars[0].grounded;
        };
        hookedCaster = true;
      }
      const car = race.getRaceState().cars[0];
      if (!car.grounded) {
        sawFlight = true;
        maxGap = Math.max(maxGap, minimumTyreClearance(model));
        poseError = Math.max(poseError, Math.abs(model.position.y - car.y),
          Math.abs(model.rotation.x - car.pitch), Math.abs(model.rotation.z - car.roll),
          Math.abs(model.rotation.y + car.heading));
        sawContactInFlight ||= shadow.visible;
      } else if (car.z < -1.2) {
        sawContactAfterCrossing ||= shadow.visible;
      }
    });
    try {
      await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
      expect(await race.ready).toBe(true);
      const line = race.getRaceState().cars[0].x;
      await userEvent.keyboard('[KeyW>]');
      countdownOffset = 3000;
      await expect.poll(() => sawContactAfterCrossing, { timeout: 11_000 }).toBe(true);
      expect(sawFlight).toBe(fast);
      expect(race.getRaceState().cars[0].x).toBeCloseTo(line, 5);
      if (fast) {
        expect(maxGap).toBeGreaterThan(0.01);
        expect(poseError).toBeLessThan(1e-8);
        expect(sawContactInFlight).toBe(false);
        expect(sawFlightShadow).toBe(true);
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      await userEvent.keyboard('[/KeyW]');
      draw.mockRestore();
      clock.mockRestore();
      errors.mockRestore();
      race.dispose();
      root.remove();
      await page.viewport(1280, 800);
    }
  });
}
