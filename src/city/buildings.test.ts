import { expect, test } from 'vitest';
import {
  BLOCK_ROTATIONS, BUILDING_BLOCK_PIECES, generateBuildingDescriptor, rotateLocalPointXZ,
} from './index.js';

test('derives reproducible building variation from city identity, both coordinates, and style', () => {
  const coord = { x: -7, z: 12 };
  const descriptor = generateBuildingDescriptor('harbor', coord, 'building-shopfront');
  for (const rotation of BLOCK_ROTATIONS) {
    // The full placement is also a valid input: rotation is ignored by generation.
    const placed = { ...coord, rotation };
    expect(generateBuildingDescriptor('harbor', placed, 'building-shopfront')).toEqual(descriptor);
  }
  for (const variant of [
    generateBuildingDescriptor('another-city', coord, 'building-shopfront'),
    generateBuildingDescriptor('harbor', { ...coord, x: -6 }, 'building-shopfront'),
    generateBuildingDescriptor('harbor', { ...coord, z: 13 }, 'building-shopfront'),
    generateBuildingDescriptor('harbor', coord, 'building-rowhouse'),
  ]) {
    expect(variant.footprint).not.toEqual(descriptor.footprint);
  }
  expect(generateBuildingDescriptor('harbor', { x: -0, z: 0 }, 'building-shopfront')).toEqual(
    generateBuildingDescriptor('harbor', { x: 0, z: 0 }, 'building-shopfront'),
  );
});

test('named building styles have no asset dependency and vary within one cell at every quarter-turn', () => {
  const storeyCounts = new Set<number>();
  const roofForms = new Set<string>();
  const windowRhythms = new Set<number>();
  const streetDetails = new Set<string>();
  for (const piece of BUILDING_BLOCK_PIECES) {
    expect(piece.generatedBuildingStyle).toBe(piece.id);
    expect(piece).toMatchObject({ modelUrl: '', textureUrl: null, drivable: false });
    expect(piece.groundOffsetY).toBeUndefined();
    for (let x = -20; x <= 20; x += 1) {
      const descriptor = generateBuildingDescriptor('harbor', { x, z: 2 * x }, piece.generatedBuildingStyle!);
      storeyCounts.add(descriptor.storeys);
      roofForms.add(descriptor.roof.form);
      windowRhythms.add(descriptor.windowBays);
      streetDetails.add(descriptor.streetDetail);
      const { minX, maxX, minZ, maxZ } = descriptor.footprint;
      expect(maxX).toBeGreaterThan(minX);
      expect(maxZ).toBeGreaterThan(minZ);
      for (const rotation of BLOCK_ROTATIONS) {
        for (const x of [minX, maxX]) {
          for (const z of [minZ, maxZ]) {
            const corner = rotateLocalPointXZ({ x, z }, rotation);
            expect(Math.max(Math.abs(corner.x), Math.abs(corner.z))).toBeLessThan(0.5);
          }
        }
      }
    }
  }
  expect(storeyCounts.size).toBeGreaterThan(2);
  expect(roofForms.size).toBeGreaterThan(2);
  expect(windowRhythms.size).toBeGreaterThan(2);
  expect(streetDetails.size).toBeGreaterThan(2);
});
