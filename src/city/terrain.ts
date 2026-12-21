import { isElevation } from './elevation.js';
import { isIntegerGridCoord, normalizeGridCoord, sameGridCoord, type GridCoord } from './grid.js';

export interface TerrainCorners {
  readonly northwest: number;
  readonly northeast: number;
  readonly southeast: number;
  readonly southwest: number;
}

export interface TerrainTile extends GridCoord {
  readonly corners: TerrainCorners;
  readonly paint?: TerrainPaint;
}

export type TerrainPaint = 'grass' | 'pavement';

const FLAT_TERRAIN_CORNERS: TerrainCorners = {
  northwest: 0, northeast: 0, southeast: 0, southwest: 0,
};

export function isTerrainPaint(value: unknown): value is TerrainPaint {
  return value === 'grass' || value === 'pavement';
}

export function isTerrainCorners(value: unknown): value is TerrainCorners {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const corners = value as Partial<TerrainCorners>;
  return isElevation(corners.northwest) && isElevation(corners.northeast)
    && isElevation(corners.southeast) && isElevation(corners.southwest);
}

export function copyTerrainTile(coord: GridCoord, corners: TerrainCorners, paint?: TerrainPaint): TerrainTile {
  return {
    ...normalizeGridCoord(coord),
    corners: {
      northwest: 0 + corners.northwest,
      northeast: 0 + corners.northeast,
      southeast: 0 + corners.southeast,
      southwest: 0 + corners.southwest,
    },
    ...(paint === undefined || paint === 'grass' ? {} : { paint }),
  };
}

function sameTerrainCorners(a: TerrainCorners, b: TerrainCorners): boolean {
  return a.northwest === b.northwest && a.northeast === b.northeast
    && a.southeast === b.southeast && a.southwest === b.southwest;
}

export function sameTerrain(a: readonly TerrainTile[] = [], b: readonly TerrainTile[] = []): boolean {
  return a.length === b.length && a.every((tile, index) => {
    const other = b[index]!;
    return sameGridCoord(tile, other) && sameTerrainCorners(tile.corners, other.corners)
      && (tile.paint ?? 'grass') === (other.paint ?? 'grass');
  });
}

export function editTerrainTile(
  terrain: readonly TerrainTile[],
  coord: GridCoord,
  corners: TerrainCorners,
): readonly TerrainTile[] | undefined {
  if (!isIntegerGridCoord(coord) || !isTerrainCorners(corners)) return undefined;
  const index = terrain.findIndex((tile) => sameGridCoord(tile, coord));
  const existing = terrain[index];
  if (existing && sameTerrainCorners(existing.corners, corners)) return undefined;
  const next = [...terrain];
  const tile = copyTerrainTile(coord, corners, existing?.paint);
  if (index === -1) {
    next.push(tile);
  } else {
    next[index] = tile;
  }
  return next;
}

export function paintTerrainTile(
  terrain: readonly TerrainTile[],
  coord: GridCoord,
  paint: TerrainPaint,
): readonly TerrainTile[] | undefined {
  if (!isIntegerGridCoord(coord) || !isTerrainPaint(paint)) return undefined;
  const index = terrain.findIndex((tile) => sameGridCoord(tile, coord));
  const existing = terrain[index];
  if ((existing?.paint ?? 'grass') === paint) return undefined;
  const next = [...terrain];
  const tile = copyTerrainTile(coord, existing?.corners ?? FLAT_TERRAIN_CORNERS, paint);
  if (!existing) next.push(tile);
  else if (paint === 'grass' && sameTerrainCorners(tile.corners, FLAT_TERRAIN_CORNERS)) next.splice(index, 1);
  else next[index] = tile;
  return next;
}
