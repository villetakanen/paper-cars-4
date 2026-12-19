import { expect, test } from 'vitest';
import { getRoadBlockPiece } from '../city/catalog.js';
import { getPlacedRoadSurface } from '../city/footprints.js';
import { createGroundSampler } from './surfaces.js';

test('uses rotated road polygons and preserves verge and level lawn materials', () => {
  const paved = { x: 2, z: 1, pieceId: 'pavement-road', rotation: 90 } as const;
  const dirt = { x: -1, z: 4, pieceId: 'dirt-path-straight', rotation: 90 } as const;
  const grassRoad = { x: 0, z: 0, pieceId: 'grass-road-crossing', rotation: 270 } as const;
  const lawn = { x: 3, z: 0, pieceId: 'terrain-grass', rotation: 0 } as const;
  const raised = { x: 3, z: -1, pieceId: 'terrain-sand-block', rotation: 0 } as const;
  const sample = createGroundSampler([paved, dirt, grassRoad, lawn, raised], 1);
  expect(sample(2.4, 1)).toMatchObject({ surface: 'road', y: 0.2 });
  expect(sample(2, 1.4)).toMatchObject({ surface: 'pavement', y: 0.21 });
  expect(sample(-0.6, 4)).toMatchObject({ surface: 'dirt', y: getPlacedRoadSurface(dirt)!.y });
  expect(sample(-1, 4.4)).toMatchObject({ surface: 'grass', y: 0.18333 });
  expect(sample(0, 0).surface).toBe('road');
  expect(sample(0.43, 0.43)).toMatchObject({ surface: 'grass', y: 0.18333 });
  expect(sample(3, 0)).toMatchObject({ surface: 'grass', y: getRoadBlockPiece(lawn.pieceId)!.bounds.max[1] });
  expect(sample(3, -1)).toMatchObject({ surface: 'grass', y: 0 });
  expect(sample(1.4, 1.6)).toMatchObject({ surface: 'grass', y: 0 });
});

test('samples the verge-free road edge and the open gap beyond its footprint', () => {
  const block = { x: 0, z: 0, pieceId: 'empty-road', rotation: 0 } as const;
  const sample = createGroundSampler([block], 1);
  expect(sample(0.04, 0.2)).toMatchObject({ surface: 'road', y: 0.2 });
  expect(sample(0.04, 0.32)).toMatchObject({ surface: 'grass', y: 0.21 });
  expect(sample(0.04, 0.4)).toEqual({ surface: 'grass', y: 0 });
});

test('covers the portion of a transformed road beyond its anchor cell', () => {
  const block = { x: 3, z: 2, pieceId: 'empty-road-corner-large', rotation: 90 } as const;
  const surface = getPlacedRoadSurface(block)!;
  const center = surface.polygons.map((poly) => poly.reduce(([x, z], [px, pz]) =>
    [x + px / poly.length, z + pz / poly.length], [0, 0] as [number, number]))
    .find(([x, z]) => Math.abs(x - block.x) > 0.5 || Math.abs(z - block.z) > 0.5);
  expect(center).toBeDefined();
  const sample = createGroundSampler([block], 1);
  expect(sample(...center!)).toMatchObject({ surface: 'road', y: surface.y });
});
