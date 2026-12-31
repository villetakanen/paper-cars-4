import { describe, expect, it } from 'vitest';
import {
  MARKING_IDS,
  MARKING_SURFACE_LIFT,
  type PlacedMarking,
  type TerrainTile,
} from '../city/index.js';
import { createHeightProfile, PAVEMENT_HEIGHT } from '../city/profile.js';
import { createGraphicStyle } from './graphicStyle.js';
import { createMarkingMesh } from './markings.js';

function flatCorners(height: number): TerrainTile['corners'] {
  return { northwest: height, northeast: height, southeast: height, southwest: height };
}

describe('createMarkingMesh terrain conformity', () => {
  it('clips every terrain marking against curved patch triangles so no ink dips beneath the surface', () => {
    // Isolated raised Asphalt tile surrounded by step-0 ground produces a nonplanar 4×4 curved patch.
    const terrain: TerrainTile[] = [];
    for (let x = -2; x <= 3; x += 1) {
      for (let z = -2; z <= 3; z += 1) {
        const raised = x === 0 && z === 0;
        terrain.push({
          x,
          z,
          paint: 'asphalt',
          corners: flatCorners(raised ? 2 : 0),
        });
      }
    }
    const city = { cellSize: 1, blocks: [], terrain };
    const profile = createHeightProfile(city);
    const style = createGraphicStyle();
    const expectedLift = MARKING_SURFACE_LIFT * city.cellSize;

    // Sanity-check that tile (0, 0) actually uses the subdivided nonplanar patch.
    expect(profile.terrainTriangles(0, 0).length).toBeGreaterThan(2);

    try {
      for (const id of MARKING_IDS) {
        const marking: PlacedMarking = {
          id,
          x: 0,
          z: 0,
          rotation: 0,
          surface: { kind: 'terrain' },
        };
        const mesh = createMarkingMesh(marking, city, profile, style);
        const pos = mesh.geometry.getAttribute('position');
        expect(pos.count, `${id} should produce clipped triangles`).toBeGreaterThan(0);
        expect(pos.count % 3).toBe(0);

        // Striped zone on a convex raised tile must be subdivided well beyond its 7 unclipped polygons
        // and cover its diagonal bands plus both north/south border bars at the exact terrain lift.
        if (id === 'striped-zone') {
          expect(pos.count / 3).toBeGreaterThan(30);
          for (const [tx, tz] of [[-0.08, 0], [0.2, 0], [0, -0.35], [0, 0.35]] as const) {
            let covered = false;
            for (let i = 0; i < pos.count; i += 3) {
              const ax = pos.getX(i), az = pos.getZ(i);
              const bx = pos.getX(i + 1), bz = pos.getZ(i + 1);
              const cx = pos.getX(i + 2), cz = pos.getZ(i + 2);
              const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
              if (Math.abs(area) <= 1e-12) continue;
              const u = ((bx - tx) * (cz - tz) - (bz - tz) * (cx - tx)) / area;
              const v = ((cx - tx) * (az - tz) - (cz - tz) * (ax - tx)) / area;
              const w = 1 - u - v;
              if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) {
                covered = true;
                break;
              }
            }
            expect(covered, `striped-zone mesh must cover (${tx}, ${tz})`).toBe(true);
          }
        }

        // Every vertex, edge midpoint, and centroid of every output triangle must sit above the curved terrain.
        for (let i = 0; i < pos.count; i += 3) {
          const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
          const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
          const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
          const samples: readonly (readonly [number, number, number])[] = [
            [ax, ay, az],
            [bx, by, bz],
            [cx, cy, cz],
            [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2],
            [(bx + cx) / 2, (by + cy) / 2, (bz + cz) / 2],
            [(cx + ax) / 2, (cy + ay) / 2, (cz + az) / 2],
            [(ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3],
          ];
          for (const [sx, sy, sz] of samples) {
            const terrainY = profile.terrainOffset(sx, sz);
            expect(sy - terrainY, `${id} sample (${sx.toFixed(3)}, ${sz.toFixed(3)})`).toBeCloseTo(expectedLift, 4);
          }
        }
        mesh.geometry.dispose();
      }
    } finally {
      style.dispose();
    }
  });

  it('follows pavement height lift across a bevelled pavement/asphalt contour', () => {
    const terrain: TerrainTile[] = [
      { x: 0, z: 0, paint: 'asphalt', corners: flatCorners(0) },
      { x: 1, z: 0, paint: 'pavement', corners: flatCorners(0) },
      { x: 0, z: 1, paint: 'pavement', corners: flatCorners(0) },
      { x: 1, z: 1, paint: 'asphalt', corners: flatCorners(0) },
    ];
    const city = { cellSize: 1, blocks: [], terrain };
    const profile = createHeightProfile(city);
    const style = createGraphicStyle();
    const lift = MARKING_SURFACE_LIFT * city.cellSize;

    try {
      const mesh = createMarkingMesh(
        { id: 'striped-zone', x: 0, z: 0, rotation: 0, surface: { kind: 'terrain' } },
        city,
        profile,
        style,
      );
      const pos = mesh.geometry.getAttribute('position');
      expect(pos.count).toBeGreaterThan(0);

      let sawPavement = false;
      let sawAsphalt = false;
      for (let i = 0; i < pos.count; i += 3) {
        const sx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
        const sy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
        const sz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
        const material = profile.surfaceContours.materialAt(sx, sz);
        const expected = profile.terrainOffset(sx, sz) + (material === 'pavement' ? PAVEMENT_HEIGHT : 0) + lift;
        expect(sy).toBeCloseTo(expected, 4);
        if (material === 'pavement') sawPavement = true;
        if (material === 'asphalt') sawAsphalt = true;
      }
      expect(sawAsphalt).toBe(true);
      expect(sawPavement).toBe(true);
      mesh.geometry.dispose();
    } finally {
      style.dispose();
    }
  });
});
