import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { createHeightProfile } from '../city/profile.js';
import { createTerrainGrassNormals } from './terrainGrassNormals.js';

const flatTile = (x: number, z: number, step: number) => ({
  x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step },
});

it('shares grass normals between facets and graded neighbours and fades to the flat meadow', () => {
  const cellSize = 1.3;
  const profile = createHeightProfile({
    blocks: [], cellSize,
    terrain: [-2, -1, 0, 1, 2].flatMap((z) => [flatTile(0, z, 1), flatTile(1, z, 2)]),
  });
  const normals = createTerrainGrassNormals(profile, cellSize);
  const [a, b] = profile.terrainTriangles(0, 0);
  const [c] = profile.terrainTriangles(1, 0);
  const p = a![2];
  const n = normals(0, 0)(a!)(p, new Vector3());
  expect(n.distanceTo(new Vector3(-0.05, cellSize, 0).normalize())).toBeLessThan(1e-8);
  const diagonal = { x: 0, y: 0, z: 0 };
  const eastEdge = { x: cellSize / 2, y: 0, z: 0 };
  expect(normals(0, 0)(a!)(diagonal, new Vector3())
    .distanceTo(normals(0, 0)(b!)(diagonal, new Vector3()))).toBeLessThan(1e-8);
  expect(normals(0, 0)(b!)(eastEdge, new Vector3())
    .distanceTo(normals(1, 0)(c!)(eastEdge, new Vector3()))).toBeLessThan(1e-8);

  const [meadowEdge] = profile.terrainTriangles(-1, 0);
  expect(normals(-1, 0)(meadowEdge!)(meadowEdge![0], new Vector3())).toEqual(new Vector3(0, 1, 0));
});

it('keeps cliff sides separate in the grass lighting field', () => {
  const profile = createHeightProfile({
    blocks: [], cellSize: 1,
    terrain: [-1, 0, 1].flatMap((z) => [
      flatTile(-1, z, 1), flatTile(0, z, 0), flatTile(1, z, 4), flatTile(2, z, 4),
    ]),
  });
  const normals = createTerrainGrassNormals(profile, 1);
  const [lower] = profile.terrainTriangles(0, 0);
  const [upper] = profile.terrainTriangles(1, 0);
  const below = normals(0, 0)(lower!)(lower![2], new Vector3());
  const above = normals(1, 0)(upper!)(upper![0], new Vector3());
  expect(below.x).toBeGreaterThan(0.09);
  expect(above.toArray()).toEqual([0, 1, 0]);
});
