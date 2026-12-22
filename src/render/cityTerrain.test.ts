import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import { getPlacedRoadSurface } from '../city/footprints.js';
import { createHeightProfile, HEIGHT_STEP, PAVEMENT_HEIGHT, roadHeightOffset } from '../city/profile.js';
import { STARTER_CITY } from '../city/starterCity.js';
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
    expect(hit?.point.y).toBeCloseTo(profile.terrainOffset(x, 0), 5);
  }
  const across = new THREE.Raycaster(new THREE.Vector3(0.25, 2 * HEIGHT_STEP, -0.1), new THREE.Vector3(1, 0, 0));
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

  const frames = grid.getObjectByName('placement-free-cell-frames') as THREE.LineSegments;
  const framePositions = frames.geometry.getAttribute('position');
  for (let i = 0; i < framePositions.count; i += 2) {
    const x = (framePositions.getX(i) + framePositions.getX(i + 1)) / 2;
    const y = (framePositions.getY(i) + framePositions.getY(i + 1)) / 2;
    const z = (framePositions.getZ(i) + framePositions.getZ(i + 1)) / 2;
    expect(y).toBeCloseTo(profile.terrainOffset(x, z) + 0.0045, 5);
  }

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

it('cuts paving around a rotated street on a slope and restores the paint when the road is erased', () => {
  const city: CityDefinition = {
    id: 'paved-hill', name: 'Paved Hill', cellSize: 1,
    blocks: [{ x: 0, z: 0, rotation: 90, pieceId: 'pavement-road', elevation: 0,
      slope: { uphill: 'east', highElevation: 1 } }],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    terrain: [-1, 0, 1].flatMap((z) => [-1, 0, 1].map((x) => ({
      x,
      z,
      paint: x === 0 && z === 0 ? 'pavement' : undefined,
      corners: { northwest: x <= 0 ? 0 : 1, northeast: x < 0 ? 0 : 1,
        southeast: x < 0 ? 0 : 1, southwest: x <= 0 ? 0 : 1 },
    }))),
  };
  const profile = createHeightProfile(city);
  const terrain = createCityTerrain(city, profile);
  const paved = terrain.getObjectByName('terrain-pavement')!;
  const downAt = (x: number, z: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));
  expect(downAt(0.1, 0).intersectObject(paved)).toHaveLength(0);
  expect(downAt(0.1, 0.4).intersectObject(paved)[0]?.point.y)
    .toBeCloseTo(profile.terrainOffset(0.1, 0.4) + PAVEMENT_HEIGHT, 6);
  const curb = terrain.getObjectByName('terrain-pavement-curbs')!;
  const across = new THREE.Raycaster(
    new THREE.Vector3(0.1, profile.terrainOffset(0.1, 0) + PAVEMENT_HEIGHT / 2, 0),
    new THREE.Vector3(0, 0, 1),
  );
  expect(across.intersectObject(curb)[0]?.point.z).toBeCloseTo(0.25, 6);

  const erased = { ...city, blocks: [] };
  const erasedProfile = createHeightProfile(erased);
  const erasedTerrain = createCityTerrain(erased, erasedProfile);
  expect(downAt(0.1, 0).intersectObject(erasedTerrain.getObjectByName('terrain-pavement')!)[0]?.point.y)
    .toBeCloseTo(erasedProfile.terrainOffset(0.1, 0) + PAVEMENT_HEIGHT, 6);
});

it('retains the upper terrace beneath a large corner road beyond its anchor cell', () => {
  const terraceHeight = 4;
  const road = { x: 0, z: 0, rotation: 0, pieceId: 'pavement-road-corner-large', elevation: terraceHeight } as const;
  const city = {
    blocks: [road],
    cellSize: 1,
    terrain: [0, 1].flatMap((x) => [0, 1].map((z) => ({
      x,
      z,
      corners: { northwest: terraceHeight, northeast: terraceHeight, southeast: terraceHeight, southwest: terraceHeight },
    }))),
  } satisfies Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>;
  const terrain = createCityTerrain(city, createHeightProfile(city));
  const wall = terrain.getObjectByName('terrain-retaining-walls') as THREE.Mesh;
  expect(wall).toBeInstanceOf(THREE.Mesh);
  const face = wall.geometry.getAttribute('position');
  // The road's south mouth occupies cell (1, 1). Its anchor is at (0, 0).
  expect(Array.from({ length: face.count }, (_, i) => [face.getX(i), face.getZ(i)])).toContainEqual([1, 1.5]);
});

it.each(['grass', 'pavement'] as const)('joins a %s bank to a cut bend without terrain above the lane', (paint) => {
  const hill = { x: 1, z: 0, paint,
    corners: { northwest: 4, northeast: 4, southeast: 4, southwest: 4 } } as const;
  const road = { x: 0, z: 0, rotation: 0, pieceId: 'pavement-road-corner-large', elevation: 0 } as const;
  const city = { blocks: [road], cellSize: 1, terrain: [hill] };
  const profile = createHeightProfile(city);
  const cutTerrain = createCityTerrain(city, profile);
  const downAt = (x: number, z: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));
  const lane = { x: 0.85, z: 0.45 };
  const top = paint === 'grass' ? 'terrain-grass-facets' : 'terrain-pavement';
  const high = 4 * HEIGHT_STEP + (paint === 'pavement' ? PAVEMENT_HEIGHT : 0);
  expect(downAt(lane.x, lane.z).intersectObject(cutTerrain)).toHaveLength(0);
  const shoulder = downAt(1.3, 0).intersectObject(cutTerrain.getObjectByName(top)!)[0];
  expect(shoulder?.point.y).toBeCloseTo(high, 6);

  const segment = profile.cutWalls.find(({ cellX, cellZ, b1, b2 }) =>
    cellX === hill.x && cellZ === hill.z && b1 > HEIGHT_STEP && b2 > HEIGHT_STEP)!;
  const midpoint = new THREE.Vector3(
    (segment.x1 + segment.x2) / 2, (segment.a1 + segment.a2 + segment.b1 + segment.b2) / 4,
    (segment.z1 + segment.z2) / 2,
  );
  const inward = new THREE.Vector3(segment.z2 - segment.z1, 0, segment.x1 - segment.x2).normalize();
  const across = new THREE.Raycaster(midpoint.clone().addScaledVector(inward, -0.003), inward, 0, 0.006);
  const wall = across.intersectObject(cutTerrain)[0];
  expect(wall?.object.name).toBe('terrain-cliff-target');
  expect(wall?.point.distanceTo(midpoint)).toBeCloseTo(0, 6);
  expect(cutTerrain.getObjectByName('terrain-retaining-walls')).toBeDefined();

  const erased = { ...city, blocks: [] };
  const restored = createCityTerrain(erased, createHeightProfile(erased));
  const restoredLane = downAt(lane.x, lane.z).intersectObject(restored.getObjectByName(top)!)[0];
  expect(restoredLane?.point.y).toBeCloseTo(high, 6);
});

it('matches the starter bend and checkpoint approach to the terrain at their road edges', () => {
  const { blocks, cellSize } = STARTER_CITY;
  const profile = createHeightProfile(STARTER_CITY);
  for (const z of [-3, -2]) {
    const block = blocks.find(({ x, z: row }) => x === 3 && row === z)!;
    for (const [gridX, gridZ] of getPlacedRoadSurface(block)!.polygons.flat()) {
      // Sample just inside the tile so a shared edge resolves to the same facet.
      const x = THREE.MathUtils.lerp(gridX, block.x, 1e-6) * cellSize;
      const z = THREE.MathUtils.lerp(gridZ, block.z, 1e-6) * cellSize;
      expect(profile.terrainOffset(x, z)).toBeCloseTo(roadHeightOffset(block, cellSize, x, z), 6);
    }
  }
});

it('keeps the grass shoulder at the same grade when a sloped road cuts through the facets', () => {
  const city = {
    blocks: [{ x: 0, z: 0, rotation: 90, pieceId: 'pavement-road', elevation: 0,
      slope: { uphill: 'east', highElevation: 1 } }],
    cellSize: 1,
    terrain: [-1, 0, 1].flatMap((z) => [-1, 0, 1].map((x) => ({
      x,
      z,
      corners: { northwest: x <= 0 ? 0 : 1, northeast: x < 0 ? 0 : 1,
        southeast: x < 0 ? 0 : 1, southwest: x <= 0 ? 0 : 1 },
    }))),
  } satisfies Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>;
  const noRoad = { ...city, blocks: [] };
  const profile = createHeightProfile(city);
  const grass = (layout: typeof city | typeof noRoad, heightProfile: typeof profile) =>
    createCityTerrain(layout, heightProfile).getObjectByName('terrain-grass-facets')!;
  const clipped = grass(city, profile);
  const whole = grass(noRoad, createHeightProfile(noRoad));
  const downAt = (x: number, z: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));
  expect(downAt(0.1, 0).intersectObject(clipped)).toHaveLength(0);
  const shoulder = downAt(0.1, 0.4).intersectObject(clipped)[0]!;
  const before = downAt(0.1, 0.4).intersectObject(whole)[0]!;
  expect(shoulder.point.y).toBeCloseTo(profile.terrainOffset(0.1, 0.4), 6);
  expect(shoulder.normal!.normalize().dot(before.normal!.normalize())).toBeCloseTo(1, 6);
});

it('seats the gravel shoulder on a starter slope and replaces it with a painted curb', () => {
  const profile = createHeightProfile(STARTER_CITY);
  const terrain = createCityTerrain(STARTER_CITY, profile);
  const down = (x: number) => new THREE.Raycaster(new THREE.Vector3(x, 2, -2), new THREE.Vector3(0, -1, 0));
  const gravel = terrain.getObjectByName('terrain-gravel')!;
  expect(down(3.39).intersectObject(gravel)).toHaveLength(0);
  expect(down(3.41).intersectObject(gravel)[0]?.point.y).toBeCloseTo(HEIGHT_STEP / 2, 6);
  expect(down(3.44).intersectObject(gravel)).toHaveLength(0);
  const paved = { ...STARTER_CITY, terrain: STARTER_CITY.terrain!.map(tile =>
    tile.x === 3 && tile.z === -2 ? { ...tile, paint: 'pavement' as const } : tile) };
  const repainted = createCityTerrain(paved, createHeightProfile(paved));
  expect(down(3.41).intersectObject(repainted.getObjectByName('terrain-gravel')!)).toHaveLength(0);
  expect(down(3.41).intersectObject(repainted.getObjectByName('terrain-pavement')!)[0]?.point.y)
    .toBeCloseTo(HEIGHT_STEP / 2 + PAVEMENT_HEIGHT, 6);
});
