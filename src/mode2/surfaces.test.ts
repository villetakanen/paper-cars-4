import { expect, test } from 'vitest';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { getPlacedRoadSurface } from '../city/footprints.js';
import { STARTER_CITY } from '../city/starterCity.js';
import { worldUnits } from '../city/scale.js';
import { carCorners } from './collision.js';

test('an ordinary straight gives a sliding coupé a full 6.4-metre lane on each side', () => {
  const street = { x: 0, z: 0, pieceId: 'road-straight', rotation: 90 } as const;
  const { sampleGround } = createHeightProfile({ blocks: [street], cellSize: 1 });
  for (const side of [-1, 1]) {
    expect(sampleGround(side * worldUnits(6.39), 0).surface).toBe('road');
    expect(sampleGround(side * worldUnits(6.41), 0).surface).not.toBe('road');
    const corners = carCorners({ archetype: 'sports', x: side * worldUnits(2), z: 0, heading: Math.PI / 6 });
    for (const [x, z] of corners) {
      expect(side * x).toBeGreaterThan(0);
      expect(sampleGround(x, z).surface).toBe('road');
    }
  }
});

test('uses rotated road polygons and samples independent ground paint', () => {
  const paved = { x: 2, z: 1, pieceId: 'road-straight', rotation: 180 } as const;
  const dirt = { x: -1, z: 4, pieceId: 'road-straight', rotation: 90 } as const;
  const crossroads = { x: 0, z: 0, pieceId: 'road-crossroad', rotation: 270 } as const;
  const flat = { northwest: 0, northeast: 0, southwest: 0, southeast: 0 };
  const terrain = [
    { x: 2, z: 1, paint: 'pavement' as const, corners: flat },
    { x: -1, z: 4, paint: 'dirt' as const, corners: flat },
  ];
  const blocks = [paved, dirt, crossroads];
  const sample = createHeightProfile({ blocks, cellSize: 1, terrain }).sampleGround;
  expect(sample(2.4, 1)).toEqual({ surface: 'road', y: 0 });
  expect(sample(2, 1.45)).toEqual({ surface: 'pavement', y: 0.01 });
  expect(sample(-1, 4.45)).toEqual({ surface: 'road', y: 0 });
  expect(sample(-0.55, 4)).toEqual({ surface: 'dirt', y: 0 });
  expect(sample(0, 0).surface).toBe('road');
  expect(sample(0.43, 0.43)).toEqual({ surface: 'grass', y: 0 });
  expect(createHeightProfile({ blocks, cellSize: 1 }).sampleGround(2, 1.45))
    .toEqual({ surface: 'grass', y: 0 });
  expect(createHeightProfile({ blocks: [], cellSize: 1, terrain }).sampleGround(2.4, 1))
    .toEqual({ surface: 'pavement', y: 0.01 });
});

test('the checkpoint 2 climb stays flush when crossing onto grass and back', () => {
  const { sampleGround } = createHeightProfile(STARTER_CITY);
  for (const z of [-1.51, -2, -2.49]) {
    const road = sampleGround(3, z);
    expect(road.surface).toBe('road');
    expect(road.y).toBeCloseTo((-1.5 - z) * HEIGHT_STEP);
    for (const x of [2.61, 3.39]) expect(sampleGround(x, z)).toEqual(road);
    for (const x of [2.59, 3.41]) {
      const shoulder = sampleGround(x, z);
      expect(shoulder.surface).toBe('grass');
      expect(shoulder.y).toBeCloseTo(road.y, 8);
    }
  }
});

test('samples the asphalt edge, gravel shoulder and exposed terrain', () => {
  const block = { x: 0, z: 0, pieceId: 'road-straight', rotation: 0 } as const;
  const sample = createHeightProfile({ blocks: [block], cellSize: 1 }).sampleGround;
  expect(sample(0.04, 0.399)).toEqual({ surface: 'road', y: 0 });
  expect(sample(0.04, 0.41)).toEqual({ surface: 'grass', y: 0 });
  expect(sample(0.04, 0.45)).toEqual({ surface: 'grass', y: 0 });
});

test('covers the portion of a transformed road beyond its anchor cell', () => {
  const block = { x: 3, z: 2, pieceId: 'road-curve', rotation: 90 } as const;
  const surface = getPlacedRoadSurface(block)!;
  const center = surface.polygons.map((poly) => poly.reduce(([x, z], [px, pz]) =>
    [x + px / poly.length, z + pz / poly.length], [0, 0] as [number, number]))
    .find(([x, z]) => Math.abs(x - block.x) > 0.5 || Math.abs(z - block.z) > 0.5);
  expect(center).toBeDefined();
  const sample = createHeightProfile({ blocks: [block], cellSize: 1 }).sampleGround;
  expect(sample(...center!)).toMatchObject({ surface: 'road', y: 0 });
});
