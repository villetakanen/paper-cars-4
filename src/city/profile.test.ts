import { describe, expect, it } from 'vitest';
import { createBridgeSpans } from './bridge.js';
import type { PlacedRoadBlock } from './grid.js';
import { createHeightProfile, HEIGHT_STEP, PAVEMENT_HEIGHT } from './profile.js';
import { METRES_PER_WORLD_UNIT } from './scale.js';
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

  it.each([1, 2, 3])('rounds an isolated %i-step raise into a hill', (height) => {
    const profile = createHeightProfile({ blocks: [], cellSize: 1, terrain: [flatTile(0, 0, height)] });
    const center = profile.terrainOffset(0, 0);
    const shoulder = profile.terrainOffset(0.25, 0);
    const edge = profile.terrainOffset(0.5, 0);
    expect(center).toBeGreaterThan(shoulder);
    expect(shoulder).toBeGreaterThan(edge);
    expect(center - shoulder).toBeLessThan(shoulder - edge);
    expect(edge).toBeGreaterThan(profile.terrainOffset(0.75, 0));
    expect(profile.terrainOffset(0.5 - 1e-7, 0.25)).toBeCloseTo(profile.terrainOffset(0.5 + 1e-7, 0.25), 6);
    expect(profile.terrainOffset(1.5, 0)).toBe(0);
    expect(profile.cliffs).toEqual([]);
  });

  it('preserves a matching authored ramp and level foundations', () => {
    const profile = createHeightProfile({
      blocks: [],
      cellSize: 1,
      terrain: [-1, 0, 1].flatMap(x => [
        flatTile(x, -1, 0),
        { x, z: 0, corners: { northwest: 0, northeast: 0, southeast: 1, southwest: 1 } },
        flatTile(x, 1, 1), flatTile(x, 2, 1),
      ]),
    });
    const faces = profile.terrainTriangles(0, 0);
    expect(faces).toHaveLength(2);
    expect(profile.terrainOffset(0, -0.25)).toBeCloseTo(HEIGHT_STEP / 4);
    expect(profile.terrainOffset(0, 0.25)).toBeCloseTo(3 * HEIGHT_STEP / 4);
    expect(profile.terrainTriangles(0, 1).flat().every(point => point.y === HEIGHT_STEP)).toBe(true);
  });

  it('keeps the two sides of a four-step edge at different heights', () => {
    const profile = createHeightProfile({ blocks: [], cellSize: 2, terrain: [flatTile(1, 0, 4)] });
    expect(profile.cliffs).toContainEqual(expect.objectContaining({ x1: 1, z1: -1, x2: 1, z2: 1 }));
    expect(profile.terrainOffset(1 - 1e-6, 0)).toBe(0);
    expect(profile.terrainOffset(1 + 1e-6, 0) * METRES_PER_WORLD_UNIT).toBe(6);
  });

  it.each([1, 2, 3])('forms a cliff at a road’s side and open end at %i notches', (step) => {
    const upper = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 90, elevation: step } as const;
    const lower = { x: 1, z: 0, pieceId: 'pavement-road', rotation: 90 } as const;
    const profile = createHeightProfile({ blocks: [upper, lower], cellSize: 1, terrain: [flatTile(0, 0, step)] });
    expect(profile.cliffs).toContainEqual(expect.objectContaining({
      x1: 0.5, z1: -0.5, x2: 0.5, z2: 0.5, a1: step * HEIGHT_STEP, b1: 0,
    }));
    expect(profile.cliffs).toContainEqual(expect.objectContaining({
      x1: -0.5, z1: 0.5, x2: 0.5, z2: 0.5, a1: step * HEIGHT_STEP, b1: 0,
    }));
    expect(profile.sampleGround(0.499, 0)).toEqual({ surface: 'road', y: step * HEIGHT_STEP });
    expect(profile.sampleGround(0.501, 0)).toEqual({ surface: 'road', y: 0 });
    expect(profile.sampleLanding(0.501, 0, step * HEIGHT_STEP, HEIGHT_STEP / 2)).toBeUndefined();
    expect(profile.sampleLanding(0.501, 0, HEIGHT_STEP / 2, -HEIGHT_STEP / 2)).toEqual({ surface: 'road', y: 0 });
    expect(createBridgeSpans([upper, lower], 1, profile)).toEqual([]);
  });

  it.each([1, 2, 3])('builds a continuous %i-notch approach while keeping cliffs along the sides', (step) => {
    const blocks: PlacedRoadBlock[] = [
      { x: -1, z: 0, pieceId: 'pavement-road', rotation: 90 },
      {
        x: 0, z: 0, pieceId: 'pavement-road', rotation: 90, elevation: 0,
        slope: { highElevation: step, uphill: 'east', automaticBaseElevation: 0 },
      },
      { x: 1, z: 0, pieceId: 'pavement-road', rotation: 90, elevation: step },
    ];
    const profile = createHeightProfile({ blocks, cellSize: 1, terrain: [flatTile(1, 0, step)] });
    expect(profile.cliffs.some(({ x1, x2, cellX, cellZ }) => x1 === x2 && cellZ === 0 && cellX < 1))
      .toBe(false);
    for (const x of [-0.499, -0.25, 0, 0.25, 0.499]) {
      expect(profile.terrainOffset(x, 0)).toBeCloseTo((x + 0.5) * step * HEIGHT_STEP);
      expect(profile.offset(x, 0)).toBeCloseTo(profile.terrainOffset(x, 0));
    }
    expect(profile.terrainOffset(0.25, 0.5 - 1e-6)).toBeCloseTo(0.75 * step * HEIGHT_STEP, 6);
    expect(profile.terrainOffset(0.25, 0.5 + 1e-6)).toBeCloseTo(0, 6);
  });

  it.each([[1, 0], [0, 1]])('joins a roundabout at notch %i to its approach at notch %i', (center, ground) => {
    const blocks: PlacedRoadBlock[] = [
      { x: 0, z: 0, pieceId: 'pavement-road-roundabout-assembled-grid', rotation: 90, elevation: center },
      {
        x: 1, z: 0, pieceId: 'pavement-road', rotation: 90, elevation: 0,
        slope: { highElevation: 1, uphill: center > ground ? 'west' : 'east', automaticBaseElevation: ground },
      },
    ];
    const terrain = [-2, -1, 0, 1, 2].flatMap(x => [-2, -1, 0, 1, 2].map(z => flatTile(x, z,
      (x === 0 && z === 0) || (Math.abs(x) === 1 && Math.abs(z) === 1) ? center : ground,
    )));
    const profile = createHeightProfile({ blocks, cellSize: 1, terrain });
    expect(profile.offset(0.499, 0)).toBeCloseTo(center * HEIGHT_STEP);
    expect(profile.offset(0.501, 0)).toBeCloseTo(center * HEIGHT_STEP, 3);
    expect(profile.terrainOffset(0.499999, 0)).toBeCloseTo(profile.terrainOffset(0.500001, 0), 6);
    expect(profile.cliffs).toContainEqual(expect.objectContaining({
      x1: 1.5, z1: 0.5, x2: 1.5, z2: 1.5, a1: center * HEIGHT_STEP, b1: ground * HEIGHT_STEP,
    }));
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
    expect(corners.northeast).toBeCloseTo(HEIGHT_STEP / 4);
    expect(corners.southeast).toBeCloseTo(3 * HEIGHT_STEP / 4);
    expect(corners.southwest).toBeCloseTo(HEIGHT_STEP / 2);
    const triangles = profile.terrainTriangles(0, 0);
    expect(triangles.length).toBeGreaterThan(2);
    for (const [a, b, c] of triangles) {
      const x = (a.x + b.x + c.x) / 3;
      const z = (a.z + b.z + c.z) / 3;
      expect(profile.terrainOffset(x, z)).toBeCloseTo((a.y + b.y + c.y) / 3, 10);
    }
    expect(profile.terrainCorners(1, 1).northwest).toBeCloseTo(corners.southeast);
  });

  it('uses the rigid lawn seating over nonplanar corners and keeps outside terrain intact', () => {
    const lawn = { x: 0, z: 0, pieceId: 'terrain-grass', rotation: 90 } as const;
    const profile = createHeightProfile({
      blocks: [lawn],
      cellSize: 1,
      terrain: [{ x: 0, z: 0, corners: { northwest: 0, northeast: 1, southeast: 3, southwest: 0 } }],
    });

    const seat = profile.terrainOffset(0, 0);
    expect(profile.terrainOffset(0.25, 0.25)).toBeGreaterThan(seat);
    expect(profile.offset(-0.25, -0.25)).toBeCloseTo(seat);
    expect(profile.offset(0.25, 0.25)).toBeCloseTo(seat);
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

  it('changes ground and landing material at the clipped Rock corner within the same cell', () => {
    const profile = createHeightProfile({
      cellSize: 2, blocks: [], terrain: [{ ...flatTile(0, 0, 0), paint: 'rock' }],
    });
    expect(profile.sampleGround(0.7, 0.7)).toEqual({ y: 0, surface: 'rock' });
    expect(profile.sampleGround(0.96, 0.96)).toEqual({ y: 0, surface: 'grass' });
    expect(profile.sampleLanding(0.7, 0.7, 1, -0.1)?.surface).toBe('rock');
    expect(profile.sampleLanding(0.96, 0.96, 1, -0.1)?.surface).toBe('grass');
  });

  it('uses the rotated Dirt road footprint above a Pavement verge', () => {
    const profile = createHeightProfile({
      cellSize: 1,
      blocks: [{ x: 0, z: 0, pieceId: 'dirt-path-straight', rotation: 90 }],
      terrain: [{ ...flatTile(0, 0, 0), paint: 'pavement' }],
    });
    expect(profile.sampleGround(0.45, 0).surface).toBe('dirt');
    expect(profile.sampleGround(0, 0.45).surface).toBe('pavement');
    expect(profile.sampleLanding(0.45, 0, 1, -0.1)?.surface).toBe('dirt');
    expect(profile.sampleLanding(0, 0.45, 1, -0.1)?.surface).toBe('pavement');
  });

  it('resolves Sand and Asphalt at different levels of the same horizontal point', () => {
    const profile = createHeightProfile({
      cellSize: 1,
      blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0, elevation: 4 }],
      terrain: [{ ...flatTile(0, 0, 0), paint: 'sand' }],
    });
    const deck = 4 * HEIGHT_STEP;
    expect(profile.sampleGround(0, 0, deck)).toEqual({ y: deck, surface: 'road' });
    expect(profile.sampleGround(0, 0, 0)).toEqual({ y: 0, surface: 'sand' });
    expect(profile.sampleLanding(0, 0, deck - HEIGHT_STEP, -0.1)?.surface).toBe('sand');
  });

  it.each([0, 3])('clears a truck above step %i and preserves paint and road materials under the span', (base) => {
    const upper = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0, elevation: base + 4 } as const;
    const lower = { x: 0, z: 0, pieceId: 'dirt-path-straight', rotation: 90, elevation: base } as const;
    const terrain = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => ({
      ...flatTile(x, z, base), paint: 'pavement' as const,
    })));
    const span = createHeightProfile({ blocks: [upper], cellSize: 1, terrain });
    const lowerHeight = base * HEIGHT_STEP;
    const upperHeight = (base + 4) * HEIGHT_STEP;
    const paint = span.sampleGround(0, 0, lowerHeight);
    expect(paint.surface).toBe('pavement');
    expect(paint.y).toBeCloseTo(lowerHeight + PAVEMENT_HEIGHT);
    expect(span.sampleGround(0, 0, upperHeight).surface).toBe('road');
    for (const blocks of [[upper, lower], [lower, upper]]) {
      const crossing = createHeightProfile({ blocks, cellSize: 1, terrain });
      expect(crossing.sampleGround(0, 0, lowerHeight).surface).toBe('dirt');
      expect(crossing.offset(0, 0, lowerHeight)).toBeCloseTo(lowerHeight);
      expect(crossing.sampleGround(0, 0, (lowerHeight + upperHeight + PAVEMENT_HEIGHT) / 2).surface).toBe('road');
      expect(crossing.offset(0, 0)).toBeCloseTo(upperHeight);
      const bridge = createBridgeSpans(blocks, 1, crossing).find(({ block }) => block === upper)!;
      const clearance = bridge.slab.minY - crossing.offset(0, 0, lowerHeight);
      expect(clearance * METRES_PER_WORLD_UNIT).toBeCloseTo(4.8);
    }
  });
});
