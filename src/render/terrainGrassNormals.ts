import { Vector3 } from 'three';
import { gridCoordKey, type GridCoord } from '../city/grid.js';
import type { HeightProfile } from '../city/profile.js';

type SurfaceVertex = ReturnType<HeightProfile['terrainTriangles']>[number][number];
type SurfaceTriangle = ReturnType<HeightProfile['terrainTriangles']>[number];

const UP = new Vector3(0, 1, 0);
const vertexKey = ({ x, z }: Pick<SurfaceVertex, 'x' | 'z'>) => `${x},${z}`;

/** Reconstruct grass lighting from the heightfield before any road footprints cut it. */
export function createTerrainGrassNormals(profile: HeightProfile, cellSize: number) {
  const cliffs = new Set(profile.cliffs.map(({ x1, x2, cellX, cellZ }) =>
    `${gridCoordKey({ x: cellX, z: cellZ })}:${x1 === x2 ? 'east' : 'south'}`));
  const cells = new Set(profile.terrainCells.map(gridCoordKey));
  const slopes = new Map<string, ReadonlyMap<string, Vector3>>();

  function cellSlopes(cell: GridCoord): ReadonlyMap<string, Vector3> {
    const key = gridCoordKey(cell);
    const cached = slopes.get(key);
    if (cached) return cached;
    const vertices = new Map<string, Vector3>();
    if (cells.has(key)) {
      for (const [a, b, c] of profile.terrainTriangles(cell.x, cell.z)) {
        const ab = new Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
        const ac = new Vector3(c.x - a.x, c.y - a.y, c.z - a.z);
        const face = ab.cross(ac);
        for (const point of [a, b, c]) {
          const key = vertexKey(point);
          const normal = vertices.get(key);
          if (normal) normal.add(face);
          else vertices.set(key, face.clone());
        }
      }
    }
    slopes.set(key, vertices);
    return vertices;
  }

  function bounds({ x, z }: GridCoord) {
    return { west: (x - 0.5) * cellSize, east: (x + 0.5) * cellSize,
      north: (z - 0.5) * cellSize, south: (z + 0.5) * cellSize };
  }

  function neighbours(cell: GridCoord, point: Pick<SurfaceVertex, 'x' | 'z'>): GridCoord[] {
    const { west, east, north, south } = bounds(cell);
    const result: GridCoord[] = [];
    if (point.x === west) {
      const other = { x: cell.x - 1, z: cell.z };
      if (!cliffs.has(`${gridCoordKey(other)}:east`)) result.push(other);
    }
    if (point.x === east && !cliffs.has(`${gridCoordKey(cell)}:east`)) result.push({ x: cell.x + 1, z: cell.z });
    if (point.z === north) {
      const other = { x: cell.x, z: cell.z - 1 };
      if (!cliffs.has(`${gridCoordKey(other)}:south`)) result.push(other);
    }
    if (point.z === south && !cliffs.has(`${gridCoordKey(cell)}:south`)) result.push({ x: cell.x, z: cell.z + 1 });
    return result;
  }

  return (x: number, z: number) => {
    const cell = { x, z };
    const cache = new Map<string, Vector3>();
    const { west, east, north, south } = bounds(cell);

    function normalAt(point: Pick<SurfaceVertex, 'x' | 'z'>): Vector3 {
      const key = vertexKey(point);
      const cached = cache.get(key);
      if (cached) return cached;
      const normal = sharedNormal(point, key);
      cache.set(key, normal);
      return normal;
    }

    function sharedNormal(point: Pick<SurfaceVertex, 'x' | 'z'>, key: string): Vector3 {
      // A tessellated patch can meet an undivided terrain plane. Follow the
      // coarser triangle's interpolation along that edge.
      for (const other of neighbours(cell, point)) {
        if (!cells.has(gridCoordKey(other))) return UP;
        if (cellSlopes(other).has(key)) continue;
        if (x !== other.x) {
          return normalAt({ x: point.x, z: north }).clone()
            .lerp(normalAt({ x: point.x, z: south }), (point.z - north) / cellSize);
        }
        return normalAt({ x: west, z: point.z }).clone()
          .lerp(normalAt({ x: east, z: point.z }), (point.x - west) / cellSize);
      }

      // At a corner, collect only the cells reachable through continuous edges.
      const linked = [cell];
      const seen = new Set([gridCoordKey(cell)]);
      const normal = new Vector3();
      for (const current of linked) {
        const slope = cellSlopes(current).get(key);
        if (!slope) return UP;
        normal.add(slope);
        for (const next of neighbours(current, point)) {
          const nextKey = gridCoordKey(next);
          if (seen.has(nextKey)) continue;
          seen.add(nextKey);
          linked.push(next);
        }
      }
      return normal.normalize();
    }

    return ([a, b, c]: SurfaceTriangle) => {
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
