import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import { CAR_COLORS, createCarModel } from './scene.js';

const boundsOf = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object, true);

function pointsOf(mesh: THREE.Mesh): THREE.Vector3[] {
  const positions = mesh.geometry.getAttribute('position');
  return Array.from({ length: positions.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(positions, i));
}

function readProfile(id: CarId) {
  const car = createCarModel(CAR_COLORS[0], id);
  const cabin = pointsOf(car.getObjectByName('folded-cabin') as THREE.Mesh);
  const chassis = pointsOf(car.getObjectByName('folded-chassis') as THREE.Mesh);
  const { length } = CAR_ARCHETYPES[id];
  const roofY = Math.max(...cabin.map(({ y }) => y));
  const roof = cabin.filter(({ y }) => y === roofY);
  const roofStart = Math.min(...roof.map(({ z }) => z));
  const roofEnd = Math.max(...roof.map(({ z }) => z));
  return {
    roofY,
    roofLength: (roofEnd - roofStart) / length,
    windshieldRake: (roofStart - Math.min(...cabin.map(({ z }) => z))) / length,
    noseHeight: Math.max(...chassis.filter(({ z }) => z < -length * 0.49).map(({ y }) => y)),
    tailHeight: Math.max(...chassis.filter(({ z }) => z > length * 0.49).map(({ y }) => y)),
    tireDiameter: boundsOf(car.getObjectByName('tire')!).getSize(new THREE.Vector3()).y,
  };
}

// Closed, outward-wound shells leave real vertices to deform in a future version.
function expectCleanShell(mesh: THREE.Mesh) {
  const points = pointsOf(mesh);
  const index = mesh.geometry.getIndex()!;
  const edgeUse = new Map<string, { count: number; direction: number }>();
  let signedVolume = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    expect(q.clone().sub(p).cross(r.clone().sub(p)).lengthSq()).toBeGreaterThan(0);
    signedVolume += p.dot(q.clone().cross(r)) / 6;
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      const edge = edgeUse.get(key) ?? { count: 0, direction: 0 };
      edge.count++;
      edge.direction += from < to ? 1 : -1;
      edgeUse.set(key, edge);
    }
  }
  expect(signedVolume).toBeGreaterThan(0);
  expect([...edgeUse.values()].every(({ count, direction }) => count === 2 && direction === 0)).toBe(true);
}

describe('Mode 2 folded car models', () => {
  it.each(CAR_IDS)('fits the %s collider envelope including tires, ink and trim', (id) => {
    const model = createCarModel(CAR_COLORS[0], id);
    const { width, length } = CAR_ARCHETYPES[id];
    const bounds = boundsOf(model);
    expect(bounds.min.x).toBeCloseTo(-width / 2, 6);
    expect(bounds.max.x).toBeCloseTo(width / 2, 6);
    expect(bounds.min.z).toBeCloseTo(-length / 2, 6);
    expect(bounds.max.z).toBeCloseTo(length / 2, 6);
    expect(bounds.min.y).toBeCloseTo(-0.001, 6);
    const tires = model.children.filter(({ name }) => name === 'tire');
    expect(tires).toHaveLength(4);
    for (const tire of tires) expect(boundsOf(tire).min.y).toBeCloseTo(bounds.min.y, 6);
  });

  it.each(CAR_IDS)('makes %s from closed card shells with depth-tested ink creases', (id) => {
    const model = createCarModel(CAR_COLORS[0], id);
    for (const name of ['folded-chassis', 'folded-cabin']) {
      const shell = model.getObjectByName(name) as THREE.Mesh;
      expectCleanShell(shell);
      const ink = shell.getObjectByName('ink-creases') as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
      expect(ink.geometry.getAttribute('position').count).toBeGreaterThan(0);
      expect(ink.material.depthTest).toBe(true);
    }
  });

  it('raises the rally shell over larger tyres and carries a wing and four driving lamps', () => {
    const rally = createCarModel(CAR_COLORS[0], 'rally');
    const family = createCarModel(CAR_COLORS[0], 'family');
    const clearance = (car: THREE.Group) => boundsOf(car.getObjectByName('folded-chassis')!).min.y;
    expect(clearance(rally)).toBeGreaterThan(clearance(family) + 0.01);
    expect(readProfile('rally').tireDiameter).toBeGreaterThan(readProfile('family').tireDiameter);
    expect(rally.getObjectsByProperty('name', 'rally-lamp')).toHaveLength(4);
    expect(rally.getObjectByName('wing')).toBeDefined();
  });

  it('makes a low forward wedge, mid-height wagon, and upright chunky jeep', () => {
    const sports = readProfile('sports');
    const family = readProfile('family');
    const jeep = readProfile('jeep');
    expect(sports.noseHeight).toBeLessThan(sports.tailHeight); // Low nose points along -Z.
    expect(sports.roofY).toBeLessThan(family.roofY - 0.025);
    expect(family.roofY).toBeLessThan(jeep.roofY - 0.025);
    expect(sports.roofLength).toBeLessThan(family.roofLength - 0.15);
    expect(family.roofLength).toBeLessThan(jeep.roofLength - 0.1);
    expect(jeep.windshieldRake).toBeLessThan(family.windshieldRake * 0.5);
    expect(jeep.tireDiameter).toBeGreaterThan(family.tireDiameter * 1.2);
  });

  it.each(CAR_IDS)('keeps player colors on both of the %s primary card surfaces', (id) => {
    for (const color of CAR_COLORS) {
      const car = createCarModel(color, id);
      for (const name of ['folded-chassis', 'folded-cabin']) {
        const { material } = car.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
        expect(material.some((paper) => paper.color.getHex() === color && paper.roughness >= 0.8)).toBe(true);
      }
    }
  });

  it('keeps the legacy one-argument call on the family profile', () => {
    const legacy = createCarModel(CAR_COLORS[0]);
    const family = createCarModel(CAR_COLORS[0], 'family');
    expect(boundsOf(legacy)).toEqual(boundsOf(family));
    expect(readProfile('family').roofY).toBeCloseTo(boundsOf(legacy).max.y, 6);
  });
});
