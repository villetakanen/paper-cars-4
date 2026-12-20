import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { createPlacementGridContent } from '../stage/placementGrid3d.js';
import { createCityTerrain } from './cityTerrain.js';

it('renders and guides placement along a mixed cliff even when its corners blend', () => {
  const city: CityDefinition = {
    id: 'mixed-cliff',
    name: 'Mixed Cliff',
    cellSize: 1,
    blocks: [],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    terrain: ([
      [0, -1, 1], [1, -1, 3],
      [0, 0, 0], [1, 0, 4],
      [0, 1, 1], [1, 1, 3],
    ] as const).map(([x, z, step]) => ({
      x,
      z,
      corners: { northwest: step, northeast: step, southeast: step, southwest: step },
    })),
  };
  const profile = createHeightProfile(city);
  const meadow = new THREE.MeshLambertMaterial({ color: 0x4b7454 });
  const terrain = createCityTerrain(city, profile, meadow);
  terrain.updateMatrixWorld(true);
  const turf = terrain.getObjectByName('terrain-grass-facets') as THREE.Mesh;
  expect(turf.material).toBe(meadow);
  for (const x of [0.49, 0.51]) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 2, 0), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObject(turf)[0];
    expect(hit?.point.y).toBeCloseTo(profile.terrainOffset(x, 0) - 0.003, 5);
  }
  const across = new THREE.Raycaster(new THREE.Vector3(0.25, 0.4, -0.1), new THREE.Vector3(1, 0, 0));
  const wallHit = across.intersectObject(terrain, true).find(({ object }) => object.name.startsWith('terrain-cliff'));
  expect(wallHit?.point.x).toBeCloseTo(0.5);

  const bounds = { minX: 0, maxX: 1, minZ: 0, maxZ: 0, width: 2, depth: 1 };
  const grid = createPlacementGridContent(bounds, [], 1, profile);
  grid.updateMatrixWorld(true);
  const pads = grid.getObjectByName('placement-free-cell-pads') as THREE.Mesh;
  const padSurface = new THREE.Mesh(pads.geometry, pads.material);
  const intoPad = new THREE.Raycaster(new THREE.Vector3(0.6, 2, 0.01), new THREE.Vector3(0, -1, 0));
  expect(intoPad.intersectObject(padSurface)[0]?.point.y).toBeCloseTo(
    profile.terrainOffset(0.6, 0.01) + 0.0022, 5,
  );

  const guides = grid.getObjectByName('placement-grid-lines') as THREE.LineSegments;
  const positions = guides.geometry.getAttribute('position');
  const midpointHeights: number[] = [];
  for (let i = 0; i < positions.count; i += 1) {
    if (positions.getX(i) === 0.5 && positions.getZ(i) === 0) midpointHeights.push(positions.getY(i));
  }
  expect(midpointHeights.sort((a, b) => a - b)).toEqual([
    expect.closeTo(0.003), expect.closeTo(0.003),
    expect.closeTo(4 * HEIGHT_STEP + 0.003), expect.closeTo(4 * HEIGHT_STEP + 0.003),
  ]);
});
