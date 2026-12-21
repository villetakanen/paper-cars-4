import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import { createHeightProfile, HEIGHT_STEP, type HeightProfile } from '../city/profile.js';
import { addTerrainCliffs } from './terrainCliffs.js';
import { indexRoads } from './terrainRoadIndex.js';

type TerrainCity = Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>;
const EMPTY_CITY: TerrainCity = { blocks: [], cellSize: 1 };
const CLIFF = { x1: 0.5, z1: -0.5, x2: 0.5, z2: 0.5, a1: 0, a2: 0, b1: 0.8, b2: 0.8, cellX: 0, cellZ: 0 };
const LOW_ROAD = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0, elevation: 0 } as const;
const PAVEMENT = {
  x: 1, z: 0, paint: 'pavement',
  corners: { northwest: 4, northeast: 4, southeast: 4, southwest: 4 },
} as const;

function render(city: TerrainCity, cliffs: HeightProfile['cliffs'] = [CLIFF]): THREE.Group {
  const group = new THREE.Group();
  addTerrainCliffs(group, city, { ...createHeightProfile(city), cliffs }, indexRoads(city.blocks));
  group.updateMatrixWorld(true);
  return group;
}

function contents(mesh: THREE.Object3D, attribute: string): ArrayLike<number> {
  expect(mesh).toBeInstanceOf(THREE.Mesh);
  return (mesh as THREE.Mesh).geometry.getAttribute(attribute).array;
}

it('keeps cliff targeting on the authored face and all rock relief on the bank side', () => {
  const terrain = render(EMPTY_CITY);
  const reopened = render(EMPTY_CITY);
  expect(terrain.children.map(({ name }) => name)).toEqual([
    'terrain-cliff-target', 'terrain-cliff-rock', 'terrain-cliff-soil',
  ]);
  const [target, stone, crown] = terrain.children;
  expect((target as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.visible).toBe(false);
  for (const [i, mesh] of [stone!, crown!].entries()) {
    const positions = contents(mesh, 'position');
    expect(positions).toEqual(contents(reopened.children[i + 1]!, 'position'));
    expect(contents(mesh, 'color')).toEqual(contents(reopened.children[i + 1]!, 'color'));
    const xs = Array.from(positions).filter((_, j) => j % 3 === 0);
    expect(Math.max(...xs)).toBeGreaterThan(0.52);
    expect(Math.min(...xs)).toBe(0.5);
    expect(Math.max(...xs)).toBeLessThan(0.62);
  }

  for (const [x, dx] of [[0, 1], [1, -1]] as const) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 0.37, 0.12), new THREE.Vector3(dx, 0, 0));
    const hits = ray.intersectObject(terrain, true);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.object).toBe(target);
    expect(hits[0]?.point.x).toBeCloseTo(0.5, 6);
  }
});

it('tapers in both directions at a crossing and joins the neighboring wall at the shared edge', () => {
  const crossing = { ...CLIFF, a1: 0.8, b1: 0 };
  const joined = { ...CLIFF, z1: 0.5, z2: 1.5, cellZ: 1 };
  const terrain = render({ ...EMPTY_CITY, terrain: [PAVEMENT] }, [crossing, joined]);
  const across = (y: number, z: number) =>
    new THREE.Raycaster(new THREE.Vector3(0, y, z), new THREE.Vector3(1, 0, 0)).intersectObject(terrain, true);

  for (const z of [-0.25, 0.25]) {
    expect(across(0.4, z)[0]?.point.x).toBeCloseTo(0.5, 6);
    expect(across(0.1, z)).toHaveLength(0);
  }
  expect(across(0.39, 0)).toHaveLength(0);
  expect(across(0.37, 0.5)[0]?.point.x).toBeCloseTo(0.5, 6);

  for (const mesh of terrain.children.slice(1)) {
    const values = contents(mesh, 'position');
    for (let i = 0; i < values.length; i += 3) {
      const [x, y, z] = [values[i]!, values[i + 1]!, values[i + 2]!];
      if (z === 0) expect([x, y]).toEqual([0.5, expect.closeTo(0.4, 6)]);
      if (z === 0.5) expect(x).toBe(0.5);
    }
  }
});

it('winds facets toward the lower cell on either axis, including opposite sides of a crossing', () => {
  for (const axis of ['x', 'z'] as const) {
    const crossing = axis === 'x'
      ? { ...CLIFF, a1: 0.8, b1: 0 }
      : { ...CLIFF, x1: -0.5, z1: 0.5, a1: 0.8, b1: 0 };
    const terrain = render(EMPTY_CITY, [crossing]);
    for (const child of terrain.children.slice(1)) {
      const positions = contents(child, 'position');
      const normals = contents(child, 'normal');
      for (let i = 0; i < positions.length; i += 9) {
        const along = i + Number(axis === 'x') * 2;
        const midpoint = (positions[along]! + positions[along + 3]! + positions[along + 6]!) / 3;
        const outward = midpoint < 0 ? 1 : -1;
        const normal = normals[i + Number(axis === 'z') * 2]!;
        expect(normal * outward).toBeGreaterThan(0);
      }
    }
  }
});

it('joins the rock crown and retaining trim to their faces without open interior edges', () => {
  for (const city of [EMPTY_CITY, { ...EMPTY_CITY, terrain: [PAVEMENT] }, { ...EMPTY_CITY, blocks: [LOW_ROAD] }]) {
    const edges = new Map<string, { count: number; onPerimeter: boolean }>();
    for (const child of render(city).children.slice(1)) {
      const positions = contents(child, 'position');
      for (let i = 0; i < positions.length; i += 9) {
        const points = [0, 3, 6].map((j) => [positions[i + j]!, positions[i + j + 1]!, positions[i + j + 2]!]);
        for (const [j, a] of points.entries()) {
          const b = points[(j + 1) % 3]!;
          const key = [a.join(','), b.join(',')].sort().join('/');
          const edge = edges.get(key);
          if (edge) edge.count += 1;
          else {
            const onPerimeter = a[0] === 0.5 && b[0] === 0.5 &&
              ((a[1] === b[1] && (a[1] === 0 || a[1] === Math.fround(0.8))) ||
                (a[2] === b[2] && Math.abs(a[2]!) === 0.5));
            edges.set(key, { count: 1, onPerimeter });
          }
        }
      }
    }
    for (const { count, onPerimeter } of edges.values()) {
      expect(count).toBe(onPerimeter ? 1 : 2);
    }
  }
});

it('matches every rock and soil edge segment on a shared cliff panel boundary', () => {
  const adjacent = { ...CLIFF, z1: 0.5, z2: 1.5, cellZ: 1 };
  const seam = new Map<string, number>();
  for (const child of render(EMPTY_CITY, [CLIFF, adjacent]).children.slice(1)) {
    const positions = contents(child, 'position');
    for (let i = 0; i < positions.length; i += 9) {
      for (const [a, b] of [[i, i + 3], [i + 3, i + 6], [i + 6, i]] as const) {
        if (positions[a + 2] !== 0.5 || positions[b + 2] !== 0.5) continue;
        const key = [positions[a + 1], positions[b + 1]].sort().join('/');
        seam.set(key, (seam.get(key) ?? 0) + 1);
      }
    }
  }
  expect([...seam.values()]).toEqual([2, 2, 2, 2, 2, 2]);
});

it('uses concrete for an upper terrace or supported road beside a cliff', () => {
  const retaining = (city: TerrainCity) => render(city, [{ ...CLIFF, b1: 4 * HEIGHT_STEP, b2: 4 * HEIGHT_STEP }])
    .getObjectByName('terrain-retaining-walls');
  const upperRoad = { ...LOW_ROAD, x: 1, elevation: 4 };
  expect(retaining({ ...EMPTY_CITY, terrain: [PAVEMENT] })).toBeDefined();
  expect(retaining({ ...EMPTY_CITY, blocks: [{ ...upperRoad, pieceId: 'building-rowhouse' }] })).toBeDefined();
  expect(retaining({ ...EMPTY_CITY, blocks: [upperRoad] })).toBeDefined();
  expect(retaining({ ...EMPTY_CITY, blocks: [{ ...upperRoad, elevation: 6 }] })).toBeUndefined();
  expect(retaining({
    ...EMPTY_CITY, terrain: [{ ...PAVEMENT, x: 0, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } }],
  })).toBeUndefined();
});

it('keeps the cliff rocky above grounded roadside concrete and skips concrete under a suspended road', () => {
  const terrain = render({ ...EMPTY_CITY, blocks: [LOW_ROAD] });
  const footing = terrain.getObjectByName('terrain-retaining-walls')!;
  const rock = terrain.getObjectByName('terrain-cliff-rock')!;
  const heightValues = (mesh: THREE.Object3D) => Array.from(contents(mesh, 'position')).filter((_, i) => i % 3 === 1);
  const footingHeights = heightValues(footing);
  expect(Math.min(...footingHeights)).toBe(0);
  expect(Math.max(...footingHeights)).toBeCloseTo(CLIFF.b1 * 0.23);
  expect(Math.min(...heightValues(rock))).toBeCloseTo(Math.max(...footingHeights));
  const suspended = render({ ...EMPTY_CITY, blocks: [{ ...LOW_ROAD, elevation: 1 }] });
  expect(suspended.getObjectByName(footing.name)).toBeUndefined();
  expect(Math.min(...heightValues(suspended.getObjectByName(rock.name)!))).toBe(0);
});

it('recognizes a grounded wide corner across a grass shoulder', () => {
  const corner = { ...LOW_ROAD, pieceId: 'pavement-road-corner-large' } as const;
  const cliff = { ...CLIFF, x1: 1.5, x2: 1.5, z1: 0.5, z2: 1.5, cellX: 1, cellZ: 1 };
  const terrain = render({ ...EMPTY_CITY, blocks: [corner] }, [cliff]);
  expect(terrain.getObjectByName('terrain-cliff-rock')).toBeDefined();
  expect(terrain.getObjectByName('terrain-retaining-walls')).toBeDefined();
});
