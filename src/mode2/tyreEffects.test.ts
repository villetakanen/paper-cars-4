import * as THREE from 'three';
import { expect, test } from 'vitest';
import { STARTER_CITY } from '../city/index.js';
import { attachCarRig } from './carRig.js';
import { createRaceState, prepareRaceCourse } from './race.js';
import type { HeightOffset, SampleGround, Surface } from './surfaces.js';
import { createTyreEffects } from './tyreEffects.js';

const initial = {
  ...createRaceState(prepareRaceCourse(STARTER_CITY)).cars[0],
  x: 0, z: 0, heading: 0, velocityX: 0, velocityZ: 0, grounded: true,
};

function setup(
  surface: Surface,
  offset: HeightOffset = () => 0,
  sampleGround: SampleGround = (x, z) => ({ surface, y: 0.2 + offset(x, z) }),
) {
  const scene = new THREE.Scene();
  const model = new THREE.Group();
  for (const z of [-0.15, 0.15]) {
    for (const x of [-0.10, 0.10]) {
      const wheel = new THREE.Mesh(new THREE.SphereGeometry(0.03));
      wheel.name = 'tire';
      wheel.position.set(x, 0.03, z);
      model.add(wheel);
    }
  }
  attachCarRig(model);
  const effects = createTyreEffects(scene, [model], sampleGround, offset);
  const puffs = scene.getObjectByName('tyre-puff-clouds') as THREE.InstancedMesh;
  const skids = scene.getObjectByName('tyre-skid-strips') as THREE.InstancedMesh;
  return { effects, puffs, skids };
}

test('asphalt smoke and skid strips follow a gradient', () => {
  const { effects, puffs, skids } = setup('road', (x) => x * 0.2);
  const slip = { ...initial, x: 1, velocityX: 0.8 };
  const next = { ...slip, x: 1.04 };
  effects.step([initial], [slip], 1 / 60, 1 / 60);
  effects.step([slip], [next], 1 / 60, 1 / 60);
  const matrix = new THREE.Matrix4();
  puffs.getMatrixAt(0, matrix);
  expect(new THREE.Vector3().setFromMatrixPosition(matrix).y).toBeGreaterThan(0.38);
  expect(skids.count).toBe(2);
  skids.getMatrixAt(0, matrix);
  const start = new THREE.Vector3(0, 0, -0.5).applyMatrix4(matrix);
  const end = new THREE.Vector3(0, 0, 0.5).applyMatrix4(matrix);
  expect(start.y).toBeCloseTo(0.202 + start.x * 0.2, 6);
  expect(end.y).toBeCloseTo(0.202 + end.x * 0.2, 6);
});

test('asphalt slip emits short-lived smoke and leaves dark skid strips on the ground', () => {
  const { effects, puffs, skids } = setup('road');
  const slip = { ...initial, x: 1, velocityX: 0.8 };
  effects.step([initial], [slip], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(6);
  expect(skids.count).toBe(0);
  const matrix = new THREE.Matrix4();
  puffs.getMatrixAt(0, matrix);
  expect(new THREE.Vector3().setFromMatrixPosition(matrix).z).toBeCloseTo(0.15);
  const opacity = puffs.geometry.getAttribute('puffOpacity');
  const freshOpacity = opacity.getX(0);
  const next = { ...slip, x: 1.02 };
  effects.step([slip], [next], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(6);
  expect(skids.count).toBe(2);
  skids.getMatrixAt(0, matrix);
  expect(new THREE.Vector3().setFromMatrixPosition(matrix).y).toBeCloseTo(0.202);

  effects.step([next], [next], 0.22, 0);
  expect(opacity.getX(0)).toBeLessThan(freshOpacity / 4);
  effects.step([next], [next], 0.1, 0);
  expect(puffs.count).toBe(0);
  expect(skids.count).toBe(2);
  effects.step([next], [next], 5, 0);
  expect(skids.count).toBe(0);
});

test.each(['grass', 'dirt', 'sand'] as const)('slip on %s raises tinted dust without skid strips', (surface) => {
  const { effects, puffs, skids } = setup(surface);
  const slip = { ...initial, x: 0.02, velocityX: 0.18, velocityZ: -0.5 };
  effects.step([initial], [slip], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(6);
  const dust = new THREE.Color();
  puffs.getColorAt(0, dust);
  expect(dust.r).toBeGreaterThan(dust.b);
  const next = { ...slip, x: 0.04 };
  effects.step([slip], [next], 1 / 60, 1 / 60);
  expect(skids.count).toBe(0);
  effects.step([next], [next], 0.35, 0);
  expect(puffs.count).toBe(0);
});

test('airborne wheels emit no cues and reset clears pools, cooldowns and skid continuity', () => {
  let groundSamples = 0;
  const { effects, puffs, skids } = setup('road', () => 0, () => {
    groundSamples++;
    return { surface: 'road', y: 0.2 };
  });
  const sliding = { ...initial, velocityX: 0.8 };
  effects.step([initial], [sliding], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(6);
  const airborne = { ...sliding, x: 0.04, grounded: false };
  groundSamples = 0;
  effects.step([sliding], [airborne], 1 / 60, 1 / 60);
  expect(groundSamples).toBe(0);
  expect(puffs.count).toBe(6); // Existing puffs persist, but none are emitted in flight.
  expect(skids.count).toBe(0);

  const landed = { ...airborne, x: 0.08, grounded: true };
  effects.step([airborne], [landed], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(12);
  expect(skids.count).toBe(0); // No strip connects the takeoff and landing points.
  const next = { ...landed, x: 0.12 };
  effects.step([landed], [next], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(12);
  expect(skids.count).toBe(2);

  effects.reset();
  expect(puffs.count).toBe(0);
  expect(skids.count).toBe(0);
  effects.step([next], [{ ...next, x: 0.16 }], 1 / 60, 1 / 60);
  expect(puffs.count).toBe(6);
  expect(skids.count).toBe(0);
});

test.each([60, 240])('rear slip uses the simulated tick duration at %i Hz', (refreshRate) => {
  const { effects, puffs } = setup('road');
  const simulatedElapsed = 1 / 120;
  const heading = 1.2 * simulatedElapsed;
  const turning = { ...initial, heading, velocityX: Math.sin(heading), velocityZ: -Math.cos(heading) };
  effects.step([initial], [turning], 1 / refreshRate, simulatedElapsed);
  expect(puffs.count).toBe(0);

  const sliding = { ...turning, velocityX: turning.velocityX - 0.15 };
  effects.step([initial], [sliding], 1 / refreshRate, simulatedElapsed);
  expect(puffs.count).toBe(6);
});

test('tyre effects stay on the car’s deck and do not join skid strips across levels', () => {
  const offset: HeightOffset = (_x, _z, height) => (height ?? 1.4) > 1 ? 1.4 : 0.6;
  const { effects, puffs, skids } = setup('road', offset,
    (x, z, height) => ({ surface: 'road', y: offset(x, z, height) }));
  const lower = { ...initial, x: -0.02, y: 0.6, velocityX: 0.8 };
  effects.step([initial], [lower], 1 / 60, 1 / 60);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  puffs.getMatrixAt(0, matrix);
  expect(point.setFromMatrixPosition(matrix).y).toBeGreaterThan(lower.y);
  expect(point.y).toBeLessThan(0.7);
  const lowerNext = { ...lower, x: 0 };
  effects.step([lower], [lowerNext], 1 / 60, 1 / 60);
  skids.getMatrixAt(0, matrix);
  expect(point.setFromMatrixPosition(matrix).y).toBeCloseTo(0.602);
  expect(skids.count).toBe(2);

  const upper = { ...lowerNext, x: 0.02, y: 1.4 };
  effects.step([lowerNext], [upper], 1 / 60, 1 / 60);
  expect(skids.count).toBe(2);
  effects.step([upper], [{ ...upper, x: 0.04 }], 1 / 60, 1 / 60);
  expect(skids.count).toBe(4);
  skids.getMatrixAt(2, matrix);
  expect(point.setFromMatrixPosition(matrix).y).toBeCloseTo(1.402);
});
