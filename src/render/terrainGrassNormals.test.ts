import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { createHeightProfile, type HeightProfile } from '../city/profile.js';
import { createTerrainGrassNormals } from './terrainGrassNormals.js';

const flatTile = (x: number, z: number, step: number) => ({
  x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step },
});

function samplePatch(profile: HeightProfile, cellSize: number) {
  const normals = createTerrainGrassNormals(profile, cellSize);
  return (cellX: number, cellZ: number, x: number, z: number) => {
    const patch = normals(cellX, cellZ);
    return profile.terrainTriangles(cellX, cellZ)
      .filter((triangle) => triangle.every((a, i) => {
        const b = triangle[(i + 1) % 3]!;
        return (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x) <= 1e-10;
      }))
      .map((triangle) => patch(triangle)({ x, y: 0, z }, new Vector3()));
  };
}

it('shares grass normals between facets and graded neighbours and fades to the flat meadow', () => {
  const cellSize = 1.3;
  const profile = createHeightProfile({
    blocks: [], cellSize,
    terrain: [-2, -1, 0, 1, 2].flatMap((z) => [flatTile(0, z, 1), flatTile(1, z, 2)]),
  });
  const sample = samplePatch(profile, cellSize);
  const diagonal = sample(0, 0, 0, 0);
  expect(diagonal.length).toBeGreaterThan(1);
  expect(diagonal[0]!.x).toBeLessThan(0);
  for (const normal of diagonal) expect(normal.distanceTo(diagonal[0]!)).toBeLessThan(1e-8);

  for (const fraction of [-0.5, -0.375, -0.25, 0, 0.125, 0.25, 0.5]) {
    const from = sample(0, 0, cellSize / 2, fraction * cellSize);
    const to = sample(1, 0, cellSize / 2, fraction * cellSize);
    expect(from.length).toBeGreaterThan(0);
    expect(to.length).toBeGreaterThan(0);
    for (const normal of [...from, ...to]) expect(normal.distanceTo(from[0]!)).toBeLessThan(1e-8);
  }

  expect(sample(-1, 0, -1.5 * cellSize, 0)[0]).toEqual(new Vector3(0, 1, 0));
});

it('matches normals where a rounded patch meets an undivided terrain plane', () => {
  const cellSize = 1.3;
  const profile = createHeightProfile({
    blocks: [], cellSize,
    terrain: [-2, -1, 0, 1, 2].flatMap((z) =>
      [-3, -2, -1, 0, 1, 2, 3].map((x) => flatTile(x, z, x === 0 && z === 0 ? 2 : 1))),
  });
  expect(profile.terrainTriangles(1, 0).length).toBeGreaterThan(2);
  expect(profile.terrainTriangles(2, 0)).toHaveLength(2);
  const sample = samplePatch(profile, cellSize);
  const edge = 1.5 * cellSize;
  for (const fraction of [-0.5, -0.375, -0.25, 0, 0.125, 0.25, 0.5]) {
    const [coarse] = sample(2, 0, edge, fraction * cellSize);
    const [fine] = sample(1, 0, edge, fraction * cellSize);
    expect(fine!.distanceTo(coarse!)).toBeLessThan(1e-8);
  }
});

it('shades the slopes of an isolated rounded hill beneath its level crest', () => {
  const profile = createHeightProfile({ blocks: [], cellSize: 1, terrain: [flatTile(0, 0, 3)] });
  const sample = samplePatch(profile, 1);
  expect(sample(0, 0, 0, 0)[0]!.y).toBeCloseTo(1);
  expect(sample(0, 0, -0.25, 0)[0]!.x).toBeLessThan(0);
  expect(sample(0, 0, 0.25, 0)[0]!.x).toBeGreaterThan(0);
  expect(sample(0, 0, 0, -0.25)[0]!.z).toBeLessThan(0);
  expect(sample(0, 0, 0, 0.25)[0]!.z).toBeGreaterThan(0);
});

it('keeps cliff sides separate in the grass lighting field', () => {
  const profile = createHeightProfile({
    blocks: [], cellSize: 1,
    terrain: [-1, 0, 1].flatMap((z) => [
      flatTile(-1, z, 1), flatTile(0, z, 0), flatTile(1, z, 4), flatTile(2, z, 4),
    ]),
  });
  const sample = samplePatch(profile, 1);
  expect(sample(0, 0, 0.5, 0)[0]!.x).toBeGreaterThan(0);
  expect(sample(1, 0, 0.5, 0)[0]!.toArray()).toEqual([0, 1, 0]);
});
