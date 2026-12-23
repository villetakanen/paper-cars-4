import { describe, expect, it } from 'vitest';
import type { GroundPoint, GroundPolygon } from './catalog.js';
import { groundContainsPoint, groundPolygonsOverlap } from './footprints.js';
import { createSurfaceContours } from './surfaceContours.js';
import type { TerrainPaint, TerrainTile } from './terrain.js';

function tile(x: number, z: number, paint: TerrainPaint): TerrainTile {
  return { x, z, paint, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } };
}

function area(polygon: GroundPolygon): number {
  return polygon.reduce((sum, [x, z], i) => {
    const [nx, nz] = polygon[(i + 1) % polygon.length]!;
    return sum + x * nz - z * nx;
  }, 0) / 2;
}

describe('terrain surface contours', () => {
  it('clips an isolated patch into an asymmetric octagon and queries the displayed edge', () => {
    const contours = createSurfaceContours([tile(-2, 1, 'rock')]);
    const [centre, ...corners] = contours.regions(-2, 1);
    expect(centre?.polygon).toHaveLength(8);
    expect(corners).toHaveLength(4);
    expect(new Set(corners.map(({ polygon }) => area(polygon))).size).toBeGreaterThan(1);
    expect(contours.materialAt(-2, 1)).toBe('rock');
    expect(contours.materialAt(-2.2, 0.8)).toBe('rock');
    expect(contours.materialAt(-2.48, 0.52)).toBe('grass');
  });

  it('slopes both shoulders out from a cardinal strip toward a protruding tile', () => {
    const contours = createSurfaceContours([
      tile(0, -1, 'asphalt'), tile(0, 0, 'asphalt'), tile(0, 1, 'asphalt'), tile(1, 0, 'asphalt'),
    ]);
    expect([-1, 0, 1].map((z) => [0, 1, 2].map((x) => contours.materialAt(x, z)))).toEqual([
      ['asphalt', 'grass', 'grass'],
      ['asphalt', 'asphalt', 'grass'],
      ['asphalt', 'grass', 'grass'],
    ]);
    for (const direction of [-1, 1]) {
      expect(contours.materialAt(0.6, direction * 0.7)).toBe('grass');
      expect(contours.materialAt(0.6, direction * 0.6)).toBe('asphalt');
      expect(contours.materialAt(0.8, direction * 0.6)).toBe('grass');
    }
  });

  it('gives a diagonal run positive width through each junction', () => {
    const contours = createSurfaceContours([tile(0, 0, 'dirt'), tile(1, 1, 'dirt'), tile(2, 2, 'dirt')]);
    for (const corner of [0.5, 1.5]) {
      expect(contours.materialAt(corner - 0.04, corner + 0.04)).toBe('dirt');
      expect(contours.materialAt(corner + 0.04, corner - 0.04)).toBe('dirt');
    }
  });

  it.each([
    ['pavement', 'asphalt'],
    ['asphalt', 'rock'],
    ['rock', 'dirt'],
    ['dirt', 'sand'],
    ['sand', 'grass'],
    ['pavement', 'grass'],
  ] as const)('connects %s across a competing diagonal of %s in either orientation', (higher, lower) => {
    for (const direction of [-1, 1]) {
      const terrain = [tile(0, 0, lower), tile(1, 0, higher), tile(0, direction, higher), tile(1, direction, lower)];
      const contours = createSurfaceContours(terrain);
      const reverse = createSurfaceContours(terrain.toReversed());
      for (const x of [0.46, 0.54]) {
        for (const z of [0.46, 0.54]) expect(contours.materialAt(x, z * direction)).toBe(higher);
      }
      for (const { x, z, paint } of terrain) {
        expect(contours.materialAt(x, z)).toBe(paint);
        expect(contours.regions(x, z)).toEqual(reverse.regions(x, z));
      }
    }
  });

  it('connects an uncontested diagonal regardless of priority', () => {
    const contours = createSurfaceContours([tile(0, 0, 'pavement'), tile(1, 1, 'sand')]);
    expect(contours.materialAt(0.46, 0.46)).toBe('grass');
    expect(contours.materialAt(0.54, 0.54)).toBe('grass');
  });

  it('partitions a multi-material junction after a local repaint', () => {
    const terrain = [tile(0, 0, 'pavement'), tile(0, 1, 'pavement'), tile(1, 0, 'sand'), tile(8, 8, 'rock')];
    const before = createSurfaceContours(terrain);
    const after = createSurfaceContours(terrain.map((entry) => entry.paint === 'sand' ? tile(1, 0, 'dirt') : entry));
    expect(after.regions(8, 8)).toEqual(before.regions(8, 8));
    expect(after.materialAt(1, 0)).toBe('dirt');

    for (const x of [0, 1]) {
      for (const z of [0, 1]) {
        const regions = after.regions(x, z);
        expect(regions.reduce((sum, { polygon }) => sum + area(polygon), 0)).toBe(1);
        for (const [i, { polygon, material }] of regions.entries()) {
          expect(area(polygon)).toBeGreaterThan(0);
          expect(groundPolygonsOverlap([polygon], regions.slice(i + 1).map((region) => region.polygon))).toBe(false);
          const [px, pz] = polygon.reduce<GroundPoint>(([sx, sz], [vx, vz]) => [
            sx + vx / polygon.length, sz + vz / polygon.length,
          ], [0, 0]);
          expect(groundContainsPoint([polygon], { x: px, z: pz })).toBe(true);
          expect(after.materialAt(px, pz)).toBe(material);
        }
      }
    }
  });
});
