import { MathUtils, Vector3 } from 'three';
import { gridCoordKey } from '../city/grid.js';
import type { HeightProfile } from '../city/profile.js';

type SurfaceVertex = ReturnType<HeightProfile['terrainTriangles']>[number][number];
type SurfaceTriangle = ReturnType<HeightProfile['terrainTriangles']>[number];

const UP = new Vector3(0, 1, 0);

/** Reconstruct grass lighting from the heightfield before any road footprints cut it. */
export function createTerrainGrassNormals(profile: HeightProfile, cellSize: number) {
  const cliffs = new Set(profile.cliffs.map(({ x1, x2, cellX, cellZ }) =>
    `${gridCoordKey({ x: cellX, z: cellZ })}:${x1 === x2 ? 'east' : 'south'}`));
  const corners = new Map<string, readonly Vector3[]>();
  const cells = new Set(profile.terrainCells.map(gridCoordKey));

  // Around the corner, visit the four quadrants clockwise. Only follow edges
  // where the profile joins the surface. A cliff can taper to the same height.
  function atCorner(x: number, z: number, quadrant: number): Vector3 {
    const key = gridCoordKey({ x, z });
    const cached = corners.get(key);
    if (cached) return cached[quadrant]!;

    const nw = { x: x - 1, z: z - 1 };
    const ne = { x, z: z - 1 };
    const se = { x, z };
    const sw = { x: x - 1, z };
    const connected = [
      !cliffs.has(`${gridCoordKey(nw)}:east`), !cliffs.has(`${gridCoordKey(ne)}:south`),
      !cliffs.has(`${gridCoordKey(sw)}:east`), !cliffs.has(`${gridCoordKey(nw)}:south`),
    ];
    const slopes = [nw, ne, se, sw].map((cell, index) => {
      if (!cells.has(gridCoordKey(cell))) return undefined;
      const { northwest, northeast, southeast, southwest } = profile.terrainCorners(cell.x, cell.z);
      // The two edges at the corner define the local slope. Each quadrant
      // contributes equally, regardless of the triangle diagonal or a split edge.
      const dx = index === 0 || index === 1 ? southeast - southwest : northeast - northwest;
      const dz = index === 0 || index === 3 ? southeast - northeast : southwest - northwest;
      return new Vector3(-dx, cellSize, -dz);
    });

    const result: Vector3[] = [];
    for (let start = 0; start < 4; start += 1) {
      if (result[start]) continue;
      const component = [start];
      for (let step = 0; step < component.length; step += 1) {
        const index = component[step]!;
        const next = (index + 1) % 4;
        const prev = (index + 3) % 4;
        if (connected[index] && !component.includes(next)) component.push(next);
        if (connected[prev] && !component.includes(prev)) component.push(prev);
      }

      // Unedited ground outside the profile is the flat shared meadow.
      // Match its normal where an edited patch meets that plane.
      const normal = component.some((index) => !slopes[index]) ? UP : new Vector3();
      if (normal !== UP) {
        for (const index of component) normal.add(slopes[index]!);
        normal.normalize();
      }
      for (const index of component) result[index] = normal;
    }
    corners.set(key, result);
    return result[quadrant]!;
  }

  return (x: number, z: number) => {
    const nw = atCorner(x, z, 2);
    const ne = atCorner(x + 1, z, 3);
    const se = atCorner(x + 1, z + 1, 0);
    const sw = atCorner(x, z + 1, 1);
    const west = (x - 0.5) * cellSize;
    const north = (z - 0.5) * cellSize;

    return ([a, b, c]: SurfaceTriangle) => {
      const normalAt = (p: SurfaceVertex) => {
        const u = (p.x - west) / cellSize;
        const v = (p.z - north) / cellSize;
        return new Vector3(
          MathUtils.lerp(MathUtils.lerp(nw.x, ne.x, u), MathUtils.lerp(sw.x, se.x, u), v),
          MathUtils.lerp(MathUtils.lerp(nw.y, ne.y, u), MathUtils.lerp(sw.y, se.y, u), v),
          MathUtils.lerp(MathUtils.lerp(nw.z, ne.z, u), MathUtils.lerp(sw.z, se.z, u), v),
        ).normalize();
      };
      const na = normalAt(a);
      const nb = normalAt(b);
      const nc = normalAt(c);
      const bx = b.x - a.x;
      const bz = b.z - a.z;
      const cx = c.x - a.x;
      const cz = c.z - a.z;
      const area = bx * cz - bz * cx;

      return (p: SurfaceVertex, output: Vector3): Vector3 => {
        const x = p.x - a.x;
        const z = p.z - a.z;
        const wb = (x * cz - z * cx) / area;
        const wc = (bx * z - bz * x) / area;
        return output.copy(na).multiplyScalar(1 - wb - wc).addScaledVector(nb, wb).addScaledVector(nc, wc).normalize();
      };
    };
  };
}
