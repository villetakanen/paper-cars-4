import { describe, expect, it } from 'vitest';
import { createHeightProfile, HEIGHT_STEP } from './profile.js';
import type { TerrainTile } from './terrain.js';

function flatTile(x: number, z: number, step: number): TerrainTile {
  return { x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step } };
}

describe('city height profile', () => {
  it('leaves legacy flat layouts at the original reference plane', () => {
    const profile = createHeightProfile({
      blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
      cellSize: 1,
    });
    expect(profile.offset(0, 0)).toBe(0);
    expect(profile.offset(0.9, 0.9)).toBe(0);
    expect(profile.cliffs).toEqual([]);
    expect(profile.terrainCells).toEqual([]);
  });

  it.each([1, 2, 3])('blends a %i-step join at both ends of a shared edge', (step) => {
    const profile = createHeightProfile({
      blocks: [],
      cellSize: 2,
      terrain: [flatTile(0, 0, 0), flatTile(1, 0, step)],
    });
    const west = profile.terrainCorners(0, 0);
    const east = profile.terrainCorners(1, 0);
    expect(west.northeast).toBeCloseTo(east.northwest);
    expect(west.southeast).toBeCloseTo(east.southwest);
    expect(west.northeast).toBeGreaterThan(0);
    expect(profile.terrainOffset(1 - 1e-6, 0)).toBeCloseTo(profile.terrainOffset(1 + 1e-6, 0), 5);
    expect(profile.cliffs).toEqual([]);
  });

  it('keeps the two sides of a four-step edge at different heights', () => {
    const profile = createHeightProfile({ blocks: [], cellSize: 2, terrain: [flatTile(1, 0, 4)] });
    expect(profile.cliffs).toContainEqual(expect.objectContaining({ x1: 1, z1: -1, x2: 1, z2: 1 }));
    expect(profile.terrainOffset(1 - 1e-6, 0)).toBe(0);
    expect(profile.terrainOffset(1 + 1e-6, 0)).toBe(4 * HEIGHT_STEP);
  });

  it('keeps a visible cliff midpoint between corners blended from both ends', () => {
    const profile = createHeightProfile({
      blocks: [],
      cellSize: 1,
      terrain: [
        flatTile(0, -1, 1), flatTile(1, -1, 3),
        flatTile(0, 0, 0), flatTile(1, 0, 4),
        flatTile(0, 1, 1), flatTile(1, 1, 3),
      ],
    });
    const west = profile.terrainCorners(0, 0);
    const east = profile.terrainCorners(1, 0);
    expect(west.northeast).toBe(east.northwest);
    expect(west.southeast).toBe(east.southwest);
    expect(profile.cliffs).toContainEqual(expect.objectContaining({
      x1: 0.5, z1: -0.5, x2: 0.5, z2: 0, a2: 0, b2: 4 * HEIGHT_STEP,
    }));
    expect(profile.cliffs).toContainEqual(expect.objectContaining({
      x1: 0.5, z1: 0, x2: 0.5, z2: 0.5, a1: 0, b1: 4 * HEIGHT_STEP,
    }));
    expect(profile.terrainTriangles(0, 0).flat()).toContainEqual({ x: 0.5, y: 0, z: 0 });
    expect(profile.terrainTriangles(1, 0).flat()).toContainEqual({ x: 0.5, y: 4 * HEIGHT_STEP, z: 0 });
    expect(profile.terrainOffset(0.5 - 1e-6, 0)).toBeCloseTo(0, 5);
    expect(profile.terrainOffset(0.5 + 1e-6, 0)).toBeCloseTo(4 * HEIGHT_STEP, 5);
  });

  it('samples mixed corners on the same triangles as the ground mesh', () => {
    const profile = createHeightProfile({
      blocks: [],
      cellSize: 1,
      terrain: [{ x: 0, z: 0, corners: { northwest: 0, northeast: 1, southeast: 3, southwest: 2 } }],
    });
    const corners = profile.terrainCorners(0, 0);
    expect(corners.northwest).toBe(0);
    expect(corners.northeast).toBeCloseTo(0.05);
    expect(corners.southeast).toBeCloseTo(0.15);
    expect(corners.southwest).toBeCloseTo(0.1);
    expect(profile.terrainOffset(-0.25, -0.25)).toBeCloseTo((corners.northeast + corners.southwest) / 4);
    expect(profile.terrainOffset(0.25, 0.25)).toBeCloseTo(
      corners.southeast / 2 + (corners.northeast + corners.southwest) / 4,
    );
    expect(profile.terrainCorners(1, 1).northwest).toBeCloseTo(corners.southeast);
  });

  it('uses the rigid lawn seating over nonplanar corners and keeps outside terrain intact', () => {
    const lawn = { x: 0, z: 0, pieceId: 'terrain-grass', rotation: 90 } as const;
    const profile = createHeightProfile({
      blocks: [lawn],
      cellSize: 1,
      terrain: [{ x: 0, z: 0, corners: { northwest: 0, northeast: 1, southeast: 3, southwest: 0 } }],
    });

    expect(profile.terrainOffset(0.25, 0.25)).toBeCloseTo(0.0875);
    expect(profile.offset(-0.25, -0.25)).toBeCloseTo(0.025);
    expect(profile.offset(0.25, 0.25)).toBeCloseTo(0.025);
    expect(profile.offset(0.75, 0.25)).toBeCloseTo(profile.terrainOffset(0.75, 0.25));
  });

  it('honors an explicitly elevated lawn on flat terrain', () => {
    const profile = createHeightProfile({
      blocks: [{ x: -1, z: 1, pieceId: 'terrain-grass', rotation: 180, elevation: 3 }],
      cellSize: 1,
    });

    expect(profile.offset(-1.25, 1.25)).toBeCloseTo(3 * HEIGHT_STEP);
    expect(profile.terrainOffset(-1.25, 1.25)).toBe(0);
    expect(profile.offset(-0.75, 1.75)).toBe(0);
  });

  it('samples the sloped deck along a rotated road and uses terrain outside the road polygons', () => {
    const profile = createHeightProfile({
      cellSize: 2,
      blocks: [{
        x: 1, z: -1, pieceId: 'pavement-road', rotation: 90,
        elevation: 3, slope: { highElevation: 4, uphill: 'east' },
      }],
    });
    expect(profile.offset(1, -2)).toBeCloseTo(3 * HEIGHT_STEP);
    expect(profile.offset(2, -2)).toBeCloseTo(3.5 * HEIGHT_STEP);
    expect(profile.offset(3, -2)).toBeCloseTo(4 * HEIGHT_STEP);
    expect(profile.offset(2, -1.02)).toBe(0);
    expect(profile.terrainOffset(2, -2)).toBe(0);
  });

  it('keeps paint and lower road materials available to a car below a span', () => {
    const upper = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0, elevation: 7 } as const;
    const lower = { x: 0, z: 0, pieceId: 'dirt-path-straight', rotation: 90, elevation: 3 } as const;
    const terrain = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => ({
      ...flatTile(x, z, 3), paint: 'pavement' as const,
    })));
    const span = createHeightProfile({ blocks: [upper], cellSize: 1, terrain });
    const paint = span.sampleGround(0, 0, 0.6);
    expect(paint.surface).toBe('pavement');
    expect(paint.y).toBeCloseTo(0.61);
    expect(span.sampleGround(0, 0, 1.4).surface).toBe('road');
    for (const blocks of [[upper, lower], [lower, upper]]) {
      const crossing = createHeightProfile({ blocks, cellSize: 1, terrain });
      expect(crossing.sampleGround(0, 0, 0.6).surface).toBe('dirt');
      expect(crossing.offset(0, 0, 0.6)).toBeCloseTo(0.6);
      expect(crossing.offset(0, 0)).toBeCloseTo(1.4);
    }
  });
});
