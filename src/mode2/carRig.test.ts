import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_ARCHETYPES, CAR_IDS } from './cars.js';
import { createCarModel } from './carModel.js';
import { getCarRig } from './carRig.js';
import { createFamilyCar } from './familyCar.js';
import { createTruck } from './truck.js';
import { createSportsCar } from './sportsCar.js';
import { createRallyCar } from './rallyCar.js';
import { createJeepCar } from './jeepCar.js';

const builders = { family: createFamilyCar, sports: createSportsCar, truck: createTruck, jeep: createJeepCar, rally: createRallyCar };
const meshes = (root: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  root.traverse(object => { if (object instanceof THREE.Mesh) found.push(object); });
  return found;
};

describe('neutral car rig', () => {
  it.each(CAR_IDS)('preserves %s meshes and supplies independent centred pivots', id => {
    const { width, length, height } = CAR_ARCHETYPES[id];
    const raw = builders[id](0xabcdef, width, length, height);
    const model = createCarModel(0xabcdef, id);
    const other = createCarModel(0xabcdef, id);
    const rig = getCarRig(model)!;
    const otherRig = getCarRig(other)!;
    raw.updateMatrixWorld(true);
    model.updateMatrixWorld(true);
    const remaining = meshes(raw);
    const actual = meshes(model);
    expect(actual).toHaveLength(remaining.length);
    for (const mesh of actual) {
      const index = remaining.findIndex(candidate => candidate.name === mesh.name);
      expect(index).toBeGreaterThanOrEqual(0);
      const original = remaining.splice(index, 1)[0]!;
      mesh.matrixWorld.elements.forEach((value, i) => expect(value).toBeCloseTo(original.matrixWorld.elements[i]!, 10));
      expect(Object.keys(mesh.geometry.attributes).sort()).toEqual(Object.keys(original.geometry.attributes).sort());
      for (const name of Object.keys(mesh.geometry.attributes)) {
        expect(Array.from(mesh.geometry.getAttribute(name).array)).toEqual(Array.from(original.geometry.getAttribute(name).array));
      }
      expect(mesh.geometry.index?.array && Array.from(mesh.geometry.index.array)).toEqual(original.geometry.index?.array && Array.from(original.geometry.index.array));
      expect(mesh.geometry.groups).toEqual(original.geometry.groups);
      const materials = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]).map(material => material.toJSON());
      // UUIDs are per-instance rather than visual properties.
      const clean = (m: THREE.Mesh) => materials(m).map(({ uuid: _uuid, ...props }) => props);
      expect(clean(mesh)).toEqual(clean(original));
    }
    expect(rig.wheels).toHaveLength(4);
    expect(new Set(rig.wheels.map(w => w.spin)).size).toBe(4);
    expect(rig.wheels.filter(w => w.steering)).toHaveLength(2);
    expect(rig.pitch.parent).toBe(model);
    expect(rig.roll.parent).toBe(rig.pitch);
    expect(otherRig.pitch).not.toBe(rig.pitch);
    rig.wheels.forEach((wheel, i) => {
      expect(otherRig.wheels[i]!.spin).not.toBe(wheel.spin);
      const box = wheel.tire.geometry.boundingBox!;
      const center = box.getCenter(new THREE.Vector3()).applyMatrix4(wheel.tire.matrixWorld);
      const pivot = wheel.spin.getWorldPosition(new THREE.Vector3());
      expect(pivot.distanceTo(center)).toBeLessThan(1e-10);
      expect(wheel.radius).toBeCloseTo((box.max.y - box.min.y) / 2, 10);
      expect(box.max.z - box.min.z).toBeCloseTo(wheel.radius * 2, 6);
      expect(pivot.y).toBeCloseTo(wheel.radius, 6);
      expect(Boolean(wheel.steering)).toBe(center.z < 0);
      expect(wheel.spin.parent).toBe(wheel.steering ?? model);
      if (wheel.steering) expect(wheel.steering.parent).toBe(model);
      expect(wheel.tire.parent).toBe(wheel.spin);
    });
    const axles = model.getObjectByName('live-axles');
    if (id === 'jeep' || id === 'truck') expect(axles?.parent).toBe(model);
    if (id === 'jeep') {
      expect(model.getObjectByName('tailgate-spare')!.parent).toBe(rig.roll);
    }
    const matrix = (part: THREE.Object3D) => part.matrixWorld.toArray();
    const unsprung = [...rig.wheels.map(wheel => wheel.tire), ...(axles ? [axles] : [])];
    const sprung = rig.roll.children.map(matrix);
    const fixed = unsprung.map(matrix);
    rig.pitch.rotation.x = 0.1;
    rig.roll.rotation.z = 0.07;
    model.updateMatrixWorld(true);
    expect(unsprung.map(matrix)).toEqual(fixed);
    rig.roll.children.forEach((part, i) => expect(matrix(part)).not.toEqual(sprung[i]));
    for (const child of raw.children.filter(child => child.name !== 'tire' && child.name !== 'live-axles')) {
      expect(rig.roll.children.some(sprung => sprung.name === child.name)).toBe(true);
    }
  });
});
