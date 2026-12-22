import { BRIDGE_VEHICLE_CLEARANCE, createBridgeSpans, type BridgeSpan } from './bridge.js';
import type { GroundPolygon } from './catalog.js';
import { isElevation } from './elevation.js';
import { getPlacedGroundPolygons, getPlacedRoadOpenings, groundPolygonsOverlap } from './footprints.js';
import { gridCoordKey, isDrivableBlock, isIntegerGridCoord, type GridCoord } from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile, PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from './profile.js';
import { copyTerrainTile, type TerrainCorners, type TerrainTile } from './terrain.js';

export type SculptTool = 'raise' | 'lower' | 'flatten' | 'smooth';

export interface SculptStroke {
  readonly tool: SculptTool;
  readonly cells: readonly GridCoord[];
  readonly height: number;
}

export interface SculptPlan {
  readonly terrain: readonly TerrainTile[];
  readonly affected: readonly GridCoord[];
  readonly reason?: string;
}

const flat = (height: number): TerrainCorners => ({
  northwest: height, northeast: height, southeast: height, southwest: height,
});
const zero = flat(0);
const epsilon = 1e-8;

export function smoothStrip(cells: readonly GridCoord[]): readonly GridCoord[] {
  const start = cells[0]!;
  const end = cells[cells.length - 1]!;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const distance = alongX ? dx : dz;
  return Array.from({ length: Math.abs(distance) + 1 }, (_, step) => ({
    x: start.x + (alongX ? Math.sign(distance) * step : 0),
    z: start.z + (alongX ? 0 : Math.sign(distance) * step),
  }));
}

type Cliff = HeightProfile['cliffs'][number];
type TerrainTriangle = ReturnType<HeightProfile['terrainTriangles']>[number];
type TerrainVertex = TerrainTriangle[number];

function cliffKey(cliff: Cliff): string {
  const { x1, z1, x2, z2, a1, a2, b1, b2 } = cliff;
  return [x1, z1, x2, z2, a1, a2, b1, b2].join(',');
}

function changedCliffs(before: HeightProfile, after: HeightProfile): readonly Cliff[] {
  const old = new Set(before.cliffs.map(cliffKey));
  return after.cliffs.filter((cliff) => !old.has(cliffKey(cliff)));
}

function cellsAtCliff({ x1, x2, cellX, cellZ }: Cliff): readonly [GridCoord, GridCoord] {
  return [{ x: cellX, z: cellZ }, { x: cellX + Number(x1 === x2), z: cellZ + Number(x1 !== x2) }];
}

function cellOverlaps(polygons: readonly GroundPolygon[], { x, z }: GridCoord): boolean {
  return groundPolygonsOverlap(polygons, [[
    [x - 0.5, z - 0.5], [x + 0.5, z - 0.5], [x + 0.5, z + 0.5], [x - 0.5, z + 0.5],
  ]]);
}

/** Compare the surface facets, including rounded interiors and tapered cliff edges. */
function surfaceChanged(before: HeightProfile, after: HeightProfile, { x, z }: GridCoord): boolean {
  const oldTriangles = before.terrainTriangles(x, z);
  const triangles = after.terrainTriangles(x, z);
  return triangles.length !== oldTriangles.length || triangles.some((triangle, index) =>
    triangle.some(({ x, y, z }, corner) => {
      const old = oldTriangles[index]![corner]!;
      return Math.abs(x - old.x) > epsilon || Math.abs(y - old.y) > epsilon || Math.abs(z - old.z) > epsilon;
    }));
}

function clipTerrain(
  polygon: readonly TerrainVertex[], distance: (point: TerrainVertex) => number,
): readonly TerrainVertex[] {
  const clipped: TerrainVertex[] = [];
  for (const [index, end] of polygon.entries()) {
    const start = polygon[(index + polygon.length - 1) % polygon.length]!;
    const from = distance(start);
    const to = distance(end);
    if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
      const t = from / (from - to);
      clipped.push({
        x: start.x + (end.x - start.x) * t,
        y: start.y + (end.y - start.y) * t,
        z: start.z + (end.z - start.z) * t,
      });
    }
    if (to >= 0) clipped.push(end);
  }
  return clipped;
}

function orientedArea(a: TerrainVertex, b: TerrainVertex, c: TerrainVertex): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function obstructsBridgeClearance(
  bridge: BridgeSpan, cellSize: number, { x, z }: GridCoord,
  before: HeightProfile, after: HeightProfile, paintHeight: number,
): boolean {
  const { minX, maxX, minY, minZ, maxZ } = bridge.slab;
  if ((x + 0.5) * cellSize <= minX || (x - 0.5) * cellSize >= maxX
    || (z + 0.5) * cellSize <= minZ || (z - 0.5) * cellSize >= maxZ) return false;

  const heightLimit = minY - BRIDGE_VEHICLE_CLEARANCE - paintHeight + epsilon;
  const oldTriangles = before.terrainTriangles(x, z);
  return after.terrainTriangles(x, z).some((triangle) => {
    let underSlab = clipTerrain(triangle, point => point.x - minX);
    underSlab = clipTerrain(underSlab, point => maxX - point.x);
    underSlab = clipTerrain(underSlab, point => point.z - minZ);
    underSlab = clipTerrain(underSlab, point => maxZ - point.z);
    if (!underSlab.some(point => point.y > heightLimit)) return false;

    return oldTriangles.some(([a, b, c]) => {
      // Rounded cells have more facets. Skip disjoint pairs before clipping.
      if (underSlab.every(({ x }) => x < Math.min(a.x, b.x, c.x))
        || underSlab.every(({ x }) => x > Math.max(a.x, b.x, c.x))
        || underSlab.every(({ z }) => z < Math.min(a.z, b.z, c.z))
        || underSlab.every(({ z }) => z > Math.max(a.z, b.z, c.z))) return false;
      const area = orientedArea(a, b, c);
      const weightA = (point: TerrainVertex) => orientedArea(b, c, point) / area;
      const weightB = (point: TerrainVertex) => orientedArea(c, a, point) / area;
      const weightC = (point: TerrainVertex) => orientedArea(a, b, point) / area;
      let overlap = clipTerrain(underSlab, weightA);
      overlap = clipTerrain(overlap, weightB);
      overlap = clipTerrain(overlap, weightC);
      if (!overlap.some(point => point.y > heightLimit)) return false;

      // On the shared facet, both heights are affine. The rise below the slab
      // reaches its maximum at a vertex of the portion above the clearance limit.
      const tooHigh = clipTerrain(overlap, point => point.y - heightLimit);
      return tooHigh.some(point => {
        const oldY = a.y + weightB(point) * (b.y - a.y) + weightC(point) * (c.y - a.y);
        return point.y - oldY > epsilon;
      });
    });
  });
}

function safetyReason(
  city: CityDefinition, terrain: readonly TerrainTile[], before: HeightProfile, after: HeightProfile,
  changed: readonly GridCoord[], cliffs: readonly Cliff[],
): string | undefined {
  const { cellSize, blocks } = city;
  for (const block of before.cutRoads) {
    if (!after.cutRoads.has(block)) return 'This stroke would invalidate a hillside road cut.';
  }

  const touched = blocks.filter((block) => {
    const footprint = getPlacedGroundPolygons(block);
    return changed.some(cell => cellOverlaps(footprint, cell));
  });
  const bridges = touched.some(isDrivableBlock) ? createBridgeSpans(blocks, cellSize, before) : [];
  let refittedSpans: readonly BridgeSpan[] | undefined;
  const paint = new Set(terrain.filter(tile => tile.paint === 'pavement').map(gridCoordKey));
  for (const block of touched) {
    const bridge = bridges.find(span => span.block === block);
    if (!bridge) {
      return isDrivableBlock(block) ? 'This stroke would change the ground beneath a road.'
        : 'This stroke would disturb an existing piece’s foundation.';
    }
    const blocksClearance = changed.some((cell) => {
      const paintHeight = paint.has(gridCoordKey(cell)) ? PAVEMENT_HEIGHT : 0;
      return obstructsBridgeClearance(bridge, cellSize, cell, before, after, paintHeight);
    });
    if (blocksClearance) return 'This stroke would obstruct the space below a bridge.';
    refittedSpans ??= createBridgeSpans(blocks, cellSize, after);
    const refitted = refittedSpans.find(span => span.block === block);
    if (!refitted || refitted.pillars.length < bridge.pillars.length) {
      return 'This stroke would leave a bridge without its supports.';
    }
  }

  for (const block of blocks.filter(isDrivableBlock)) {
    const openings = getPlacedRoadOpenings(block);
    for (const { x1, z1, x2, z2, a1, a2, b1, b2 } of cliffs) {
      const alongZ = x1 === x2;
      for (const { from, to } of openings) {
        const axis = alongZ ? 0 : 1;
        const face = alongZ ? x1 : z1;
        if (Math.abs(from[axis]! * cellSize - face) > epsilon
          || Math.abs(to[axis]! * cellSize - face) > epsilon) continue;
        const start = alongZ ? z1 : x1;
        const end = alongZ ? z2 : x2;
        const low = Math.max(start, Math.min(from[1 - axis]!, to[1 - axis]!) * cellSize);
        const high = Math.min(end, Math.max(from[1 - axis]!, to[1 - axis]!) * cellSize);
        if (high - low <= epsilon) continue;
        const obstructed = [low, high].some((point) => {
          const t = (point - start) / (end - start);
          const height = Math.max(a1 + (a2 - a1) * t, b1 + (b2 - b1) * t);
          return height > roadHeightOffset(block, cellSize, alongZ ? face : point, alongZ ? point : face) + epsilon;
        });
        if (obstructed) return 'This stroke would block a road opening with a cliff.';
      }
    }
  }
  return undefined;
}

export function planSculpt(city: CityDefinition, { tool, cells, height }: SculptStroke): SculptPlan {
  const terrain = city.terrain ?? [];
  if (!cells.length) return { terrain, affected: [] };
  if (!cells.every(cell => isIntegerGridCoord(cell) && Number.isSafeInteger(cell.x) && Number.isSafeInteger(cell.z))) {
    return { terrain, affected: [], reason: 'Choose a valid grid cell.' };
  }
  const strip = tool === 'smooth' ? smoothStrip(cells) : [...new Map(cells.map(cell => [gridCoordKey(cell), cell])).values()];
  if (tool === 'flatten' && !isElevation(height)) {
    return { terrain, affected: strip, reason: 'Choose a height from step 0 through step 20.' };
  }

  const original = new Map(terrain.map(tile => [gridCoordKey(tile), tile]));
  const cornersAt = (cell: GridCoord) => original.get(gridCoordKey(cell))?.corners ?? zero;
  const mean = (cell: GridCoord) => Object.values(cornersAt(cell)).reduce((sum, step) => sum + step, 0) / 4;
  const start = tool === 'smooth' ? mean(strip[0]!) : 0;
  const end = tool === 'smooth' ? mean(strip[strip.length - 1]!) : 0;
  const edits = new Map<string, TerrainTile>();
  const outOfBounds: GridCoord[] = [];
  for (const [index, cell] of strip.entries()) {
    const initial = cornersAt(cell);
    let next: TerrainCorners;
    if (tool === 'smooth') {
      if (index === 0 || index === strip.length - 1) continue;
      next = flat(Math.round(start + (end - start) * index / (strip.length - 1)));
    } else if (tool === 'flatten') {
      next = flat(height);
    } else {
      const step = tool === 'raise' ? 1 : -1;
      next = {
        northwest: initial.northwest + step, northeast: initial.northeast + step,
        southeast: initial.southeast + step, southwest: initial.southwest + step,
      };
      if (!Object.values(next).every(isElevation)) {
        outOfBounds.push(cell);
        continue;
      }
    }
    if (initial.northwest === next.northwest && initial.northeast === next.northeast
      && initial.southeast === next.southeast && initial.southwest === next.southwest) continue;
    const key = gridCoordKey(cell);
    edits.set(key, copyTerrainTile(cell, next, original.get(key)?.paint));
  }

  const candidate = new Map(original);
  for (const [key, tile] of edits) candidate.set(key, tile);
  const proposed = edits.size ? [...candidate.values()] : terrain;
  const before = createHeightProfile(city);
  const after = edits.size ? createHeightProfile({ ...city, terrain: proposed }) : before;
  const affected = new Map<string, GridCoord>();
  const changed = new Map<string, GridCoord>();
  for (const tile of edits.values()) {
    const { x, z } = tile;
    changed.set(gridCoordKey(tile), { x, z });
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cell = { x: x + dx, z: z + dz };
        if (surfaceChanged(before, after, cell)) changed.set(gridCoordKey(cell), cell);
      }
    }
  }
  for (const [key, cell] of changed) affected.set(key, cell);
  const cliffs = changedCliffs(before, after);
  for (const cliff of [...cliffs, ...changedCliffs(after, before)]) {
    for (const cell of cellsAtCliff(cliff)) affected.set(gridCoordKey(cell), cell);
  }

  if (outOfBounds.length) {
    for (const cell of outOfBounds) affected.set(gridCoordKey(cell), cell);
    return { terrain: proposed, affected: [...affected.values()], reason: 'Terrain must stay between steps 0 and 20.' };
  }
  if (tool === 'smooth') {
    const stripIndices = new Map(strip.map((cell, index) => [gridCoordKey(cell), index]));
    const uphillCliff = after.cliffs.some((cliff) => {
      const [a, b] = cellsAtCliff(cliff);
      const indexA = stripIndices.get(gridCoordKey(a));
      const indexB = stripIndices.get(gridCoordKey(b));
      return indexA !== undefined && indexB !== undefined && Math.abs(indexA - indexB) === 1;
    });
    if (strip.length < 2 || uphillCliff) {
      for (const cell of strip) affected.set(gridCoordKey(cell), cell);
      return { terrain: proposed, affected: [...affected.values()], reason: 'Drag farther to smooth this approach without a cliff.' };
    }
  }
  const reason = safetyReason(city, proposed, before, after, [...changed.values()], cliffs);
  return { terrain: proposed, affected: [...affected.values()], ...(reason ? { reason } : {}) };
}
