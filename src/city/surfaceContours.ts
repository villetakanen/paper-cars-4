import type { GroundPoint, GroundPolygon } from './catalog.js';
import { groundContainsPoint } from './footprints.js';
import { gridCoordKey, type GridCoord } from './grid.js';
import { TERRAIN_PAINTS, type TerrainPaint, type TerrainTile } from './terrain.js';

export interface SurfaceRegion {
  readonly material: TerrainPaint;
  readonly polygon: GroundPolygon;
}

export interface SurfaceContours {
  /** Integer cell centre in grid units. Regions partition its square. */
  regions(x: number, z: number): readonly SurfaceRegion[];
  /** Continuous position in grid units. */
  materialAt(x: number, z: number): TerrainPaint;
}

// NW, NE, SE, SW. The directional bevel sizes give isolated patches a slightly
// asymmetric shape, with the same geometry for every material and location.
const CORNERS = [
  { dx: -1, dz: -1, cutX: 8 / 32, cutZ: 10 / 32, zFirst: true },
  { dx: 1, dz: -1, cutX: 10 / 32, cutZ: 8 / 32, zFirst: false },
  { dx: 1, dz: 1, cutX: 8 / 32, cutZ: 9 / 32, zFirst: true },
  { dx: -1, dz: 1, cutX: 9 / 32, cutZ: 8 / 32, zFirst: false },
] as const;

const JUNCTION_CELLS = [
  { x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }, { x: 0, z: 1 },
] as const;

interface CellClips extends GridCoord {
  readonly corners: (TerrainPaint | undefined)[];
}

function diagonalMaterial(nw: TerrainPaint, ne: TerrainPaint, se: TerrainPaint, sw: TerrainPaint) {
  if (nw !== se) return ne === sw ? ne : undefined;
  if (ne !== sw || nw === ne) return nw;
  return TERRAIN_PAINTS.indexOf(nw) <= TERRAIN_PAINTS.indexOf(ne) ? nw : ne;
}

function cellRegions(x: number, z: number, material: TerrainPaint, clips: CellClips['corners'] = []): SurfaceRegion[] {
  const centre: GroundPoint[] = [];
  const corners: SurfaceRegion[] = [];
  for (const [i, { dx, dz, cutX, cutZ, zFirst }] of CORNERS.entries()) {
    const cx = x + dx / 2;
    const cz = z + dz / 2;
    const vertex: GroundPoint = [cx, cz];
    const clip = clips[i];
    if (clip === undefined) {
      centre.push(vertex);
      continue;
    }

    const alongX: GroundPoint = [cx - dx * cutX, cz];
    const alongZ: GroundPoint = [cx, cz - dz * cutZ];
    const [before, after] = zFirst ? [alongZ, alongX] : [alongX, alongZ];
    centre.push(before, after);
    corners.push({ material: clip, polygon: [before, vertex, after] });
  }
  return [{ material, polygon: centre }, ...corners];
}

export function createSurfaceContours(terrain: readonly TerrainTile[]): SurfaceContours {
  const paint = new Map<string, TerrainPaint>();
  const junctions = new Map<string, GridCoord>();
  for (const { x, z, paint: material } of terrain) {
    if (material === undefined || material === 'grass') continue;
    paint.set(gridCoordKey({ x, z }), material);
    for (const { x: dx, z: dz } of JUNCTION_CELLS) {
      const junction = { x: x - dx, z: z - dz };
      junctions.set(gridCoordKey(junction), junction);
    }
  }
  const paintAt = (x: number, z: number) => paint.get(gridCoordKey({ x, z })) ?? 'grass';

  // Each junction is owned by its NW cell. A matching diagonal extends
  // through the junction by clipping the corners of the cells it differs from.
  const clips = new Map<string, CellClips>();
  for (const { x, z } of junctions.values()) {
    const nw = paintAt(x, z);
    const ne = paintAt(x + 1, z);
    const se = paintAt(x + 1, z + 1);
    const sw = paintAt(x, z + 1);
    const material = diagonalMaterial(nw, ne, se, sw);
    if (material === undefined) continue;

    for (const [i, cellMaterial] of [nw, ne, se, sw].entries()) {
      if (cellMaterial === material) continue;
      const offset = JUNCTION_CELLS[i]!;
      const cell = { x: x + offset.x, z: z + offset.z };
      const key = gridCoordKey(cell);
      const clip = clips.get(key) ?? { ...cell, corners: [] };
      clip.corners[(i + 2) % 4] = material;
      clips.set(key, clip);
    }
  }

  const clipped = new Map<string, readonly SurfaceRegion[]>();
  for (const [key, { x, z, corners }] of clips) {
    clipped.set(key, cellRegions(x, z, paintAt(x, z), corners));
  }

  return {
    regions(x, z) {
      return clipped.get(gridCoordKey({ x, z })) ?? cellRegions(x, z, paintAt(x, z));
    },
    materialAt(x, z) {
      const cellX = Math.floor(x + 0.5);
      const cellZ = Math.floor(z + 0.5);
      const regions = clipped.get(gridCoordKey({ x: cellX, z: cellZ }));
      // The centre comes first to give the anchored material the exact bevel
      // edge. Exact tile edges belong to the cell on the positive side.
      return regions?.find(({ polygon }) => groundContainsPoint([polygon], { x, z }))?.material
        ?? paintAt(cellX, cellZ);
    },
  };
}
