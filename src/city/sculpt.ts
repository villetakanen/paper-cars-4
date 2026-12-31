import { BRIDGE_VEHICLE_CLEARANCE, createBridgeSpans, type BridgeSpan } from './bridge.js';
import { getRoadBlockPiece, type GroundPolygon } from './catalog.js';
import { HEIGHT_STEP, isElevation } from './elevation.js';
import { cellOverlaps, getPlacedGroundPolygons, getPlacedRoadSurface, isSingleCellFootprint } from './footprints.js';
import { gridCoordKey, isDrivableBlock, isIntegerGridCoord, sameGridCoord, type GridCoord, type PlacedRoadBlock } from './grid.js';
import { fitRoadTerrain } from './fitRoadTerrain.js';
import { listCityMarkers, roadForMarker, preservesMarkerSupport, type CityDefinition } from './markers.js';
import { cliffBlocksOpening, terrainAboveBlock } from './placementHeight.js';
import { createHeightProfile, PAVEMENT_HEIGHT, type HeightProfile } from './profile.js';
import { roadCutMouthRanges } from './roadCut.js';
import { copyTerrainTile, type TerrainCorners, type TerrainTile } from './terrain.js';
import { adjustConnectedRoads, moveTileMarkers, moveTileMarkings, translatedContents, wholeTileContents } from './tileElevation.js';

type TileElevationTool = 'elevate' | 'de-elevate';
export type SculptTool = 'raise' | 'lower' | 'flatten' | 'smooth' | TileElevationTool;

export function isTileElevationTool(tool: SculptTool): tool is TileElevationTool {
  return tool === 'elevate' || tool === 'de-elevate';
}

export interface SculptStroke {
  readonly tool: SculptTool;
  readonly cells: readonly GridCoord[];
  readonly height: number;
}

export interface SculptPlan {
  readonly terrain: readonly TerrainTile[];
  readonly blocks: CityDefinition['blocks'];
  readonly markers: CityDefinition['markers'];
  readonly markings?: CityDefinition['markings'];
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

function clipToFootprint(
  polygon: readonly TerrainVertex[], footprint: GroundPolygon,
): readonly TerrainVertex[] {
  const winding = Math.sign(footprint.reduce((area, [x, z], i) => {
    const [ex, ez] = footprint[(i + 1) % footprint.length]!;
    return area + x * ez - z * ex;
  }, 0));
  for (const [i, [x, z]] of footprint.entries()) {
    const [ex, ez] = footprint[(i + 1) % footprint.length]!;
    polygon = clipTerrain(polygon, point =>
      winding * ((ex - x) * (point.z - z) - (ez - z) * (point.x - x)));
  }
  return polygon;
}

function obstructsBridgeClearance(
  bridge: BridgeSpan, cellSize: number, { x, z }: GridCoord,
  before: HeightProfile, after: HeightProfile, verticalShift = 0,
): boolean {
  const { minX, maxX, minY, minZ, maxZ } = bridge.slab;
  if ((x + 0.5) * cellSize <= minX || (x - 0.5) * cellSize >= maxX
    || (z + 0.5) * cellSize <= minZ || (z - 0.5) * cellSize >= maxZ) return false;

  const oldTriangles = before.terrainTriangles(x, z);
  const faces = bridge.shapedDeck?.faces ?? [{
    footprint: [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]] as const,
    base: () => minY,
  }];
  const pavement = after.surfaceContours.regions(x, z)
    .filter(region => region.material === 'pavement')
    .map(({ polygon }) => polygon.map(([px, pz]) => [px * cellSize, pz * cellSize] as const));
  function exceedsClearance(
    underSlab: readonly TerrainVertex[], base: (x: number, z: number) => number, paintHeight: number,
  ): boolean {
    const aboveLimit = ({ x, y, z }: TerrainVertex) =>
      y - base(x, z) + BRIDGE_VEHICLE_CLEARANCE + paintHeight - epsilon;
    if (!underSlab.some(point => aboveLimit(point) > 0)) return false;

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
      if (!overlap.some(point => aboveLimit(point) > 0)) return false;

      // On the shared facet, both heights are affine. The rise below the slab
      // reaches its maximum at a vertex of the portion above the clearance limit.
      const tooHigh = clipTerrain(overlap, aboveLimit);
      return tooHigh.some(point => {
        const oldY = a.y + weightB(point) * (b.y - a.y) + weightC(point) * (c.y - a.y) + verticalShift;
        return point.y - oldY > epsilon;
      });
    });
  }
  return after.terrainTriangles(x, z).some(triangle => faces.some(({ footprint, base }) => {
    const underSlab = clipToFootprint(triangle, footprint);
    return exceedsClearance(underSlab, base, 0)
      || pavement.some(polygon => exceedsClearance(clipToFootprint(underSlab, polygon), base, PAVEMENT_HEIGHT));
  }));
}

function safetyReason(
  city: CityDefinition, proposal: CityDefinition, before: HeightProfile, after: HeightProfile,
  changed: readonly GridCoord[], cliffs: readonly Cliff[],
  moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
  translated: ReadonlySet<PlacedRoadBlock> | undefined, cellShift: number,
): string | undefined {
  const { cellSize, blocks } = city;
  for (const block of before.cutRoads) {
    const updated = moved.get(block) ?? block;
    const reason = 'This stroke would invalidate a hillside road cut.';
    if (!after.cutRoads.has(updated)) {
      const footprint = getPlacedRoadSurface(updated)?.polygons ?? [];
      if (!translated || !moved.has(block) || terrainAboveBlock(updated, footprint, cellSize, after)) return reason;
    }
    if (!translated) {
      const oldMouths = roadCutMouthRanges(block, cellSize, before.terrainTriangles);
      const newMouths = roadCutMouthRanges(updated, cellSize, after.terrainTriangles);
      if (newMouths.some(({ min, max }, i) => Math.abs(min - oldMouths[i]!.min) > epsilon
        || Math.abs(max - oldMouths[i]!.max) > epsilon)) return reason;
    }
  }

  const touched = blocks.filter((block) => {
    if (!isDrivableBlock(block)) return false;
    const footprint = getPlacedGroundPolygons(block);
    return changed.some(cell => cellOverlaps(footprint, cell));
  });
  const bridges = touched.length ? createBridgeSpans(blocks, cellSize, before) : [];
  let refittedSpans: readonly BridgeSpan[] | undefined;
  for (const block of touched) {
    const updated = moved.get(block);
    const bridge = bridges.find(span => span.block === block && !(translated && span.terrainSupported));
    if (updated) {
      const shift = translated?.has(block) ? cellShift * HEIGHT_STEP : 0;
      const roadSurface = getPlacedRoadSurface(updated)?.polygons;
      const footprint = roadSurface ?? getPlacedGroundPolygons(updated);
      if (!after.cutRoads.has(updated) && terrainAboveBlock(updated, footprint, cellSize, after)
        && !terrainAboveBlock(block, footprint, cellSize, before)) {
        return 'This edit would bury a road.';
      }
      if (bridge) {
        refittedSpans ??= createBridgeSpans(proposal.blocks, cellSize, after);
        const refitted = refittedSpans.find(span => span.block === updated);
        if (refitted && changed.some(cell => obstructsBridgeClearance(refitted, cellSize, cell, before, after, shift))) {
          return 'This edit would obstruct the space below a bridge.';
        }
        if (!refitted || refitted.pillars.length < bridge.pillars.length) {
          return 'This edit would leave a bridge without its supports.';
        }
      }
      continue;
    }
    if (!bridge) {
      if (translated) {
        const footprint = getPlacedRoadSurface(block)?.polygons ?? getPlacedGroundPolygons(block);
        if (!terrainAboveBlock(block, footprint, cellSize, after)
          || terrainAboveBlock(block, footprint, cellSize, before)) continue;
      }
      return 'This stroke would change the ground beneath a road.';
    }
    const blocksClearance = changed.some(cell => obstructsBridgeClearance(bridge, cellSize, cell, before, after));
    if (blocksClearance) return 'This stroke would obstruct the space below a bridge.';
    refittedSpans ??= createBridgeSpans(proposal.blocks, cellSize, after);
    const refitted = refittedSpans.find(span => span.block === block);
    if (!refitted || refitted.pillars.length < bridge.pillars.length) {
      return 'This stroke would leave a bridge without its supports.';
    }
  }

  if (!translated && blocks.some(block => isDrivableBlock(block) && cliffBlocksOpening(block, cellSize, cliffs))) {
    return 'This stroke would block a road opening with a cliff.';
  }
  return undefined;
}

function sceneryConflicts(
  block: PlacedRoadBlock, moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
  changed: readonly GridCoord[], cellSize: number, before: HeightProfile, after: HeightProfile,
): boolean {
  const updated = moved.get(block);
  const footprint = getPlacedGroundPolygons(block);
  if (!changed.some(cell => sameGridCoord(cell, block) || cellOverlaps(footprint, cell))) return false;
  if (updated) {
    return terrainAboveBlock(updated, footprint, cellSize, after) && !terrainAboveBlock(block, footprint, cellSize, before);
  }
  // Loose unpinned scenery can reseat on the resolved terrain.
  const role = getRoadBlockPiece(block.pieceId)?.graphicRole;
  return block.elevation !== undefined || (role !== 'foliage' && role !== 'prop');
}

export function planSculpt(city: CityDefinition, { tool, cells, height }: SculptStroke): SculptPlan {
  const terrain = city.terrain ?? [];
  const current = {
    terrain,
    blocks: city.blocks,
    markers: city.markers,
    ...(city.markings === undefined ? {} : { markings: city.markings }),
  };
  if (!cells.length) return { ...current, affected: [] };
  if (!cells.every(cell => isIntegerGridCoord(cell) && Number.isSafeInteger(cell.x) && Number.isSafeInteger(cell.z))) {
    return { ...current, affected: [], reason: 'Choose a valid grid cell.' };
  }
  const wholeTile = isTileElevationTool(tool);
  if (wholeTile && cells.length !== 1) {
    return { ...current, affected: cells, reason: 'Choose one tile to change its elevation.' };
  }
  const step = tool === 'raise' || tool === 'elevate' ? 1 : -1;
  const whole = wholeTile ? wholeTileContents(city, cells[0]!) : undefined;
  const strip = whole?.tiles ?? (tool === 'smooth' ? smoothStrip(cells)
    : [...new Map(cells.map(cell => [gridCoordKey(cell), cell])).values()]);
  if (tool === 'flatten' && !isElevation(height)) {
    return { ...current, affected: strip, reason: 'Choose a height from step 0 through step 20.' };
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
  let proposed = edits.size ? [...candidate.values()] : terrain;
  if (wholeTile && outOfBounds.length) {
    return { ...current, affected: strip, reason: 'Terrain must stay between steps 0 and 20.' };
  }
  const content = whole
    ? translatedContents(whole.contents, step)
    : { moved: new Map<PlacedRoadBlock, PlacedRoadBlock>(), removed: new Set<PlacedRoadBlock>() };
  if (content.reason !== undefined) return { ...current, affected: strip, reason: content.reason };
  const { moved, removed } = content;
  const before = createHeightProfile(city);
  const resolveCity = () => ({
    ...city,
    terrain: proposed,
    blocks: moved.size || removed.size
      ? city.blocks.filter(block => !removed.has(block)).map(block => moved.get(block) ?? block) : city.blocks,
    markers: moved.size ? moveTileMarkers(city, moved) : city.markers,
    ...(city.markings === undefined ? {} : {
      markings: moved.size ? moveTileMarkings(city, moved) : city.markings,
    }),
  });
  let nextCity: CityDefinition;
  let after: HeightProfile;
  if (whole && [...moved.keys()].some(isDrivableBlock)) {
    const selected = new Map(moved);
    const rigid = new Set<PlacedRoadBlock>();
    let restore = true;
    solve: for (;;) {
      moved.clear();
      for (const [block, updated] of selected) moved.set(block, updated);
      const reason = adjustConnectedRoads(city, moved, step, rigid, restore);
      if (reason) {
        if (restore) { restore = false; continue; }
        return { ...current, affected: strip, reason };
      }
      const fitted = new Map(candidate);
      for (const [road, updated] of moved) {
        if (selected.has(road) || updated.slope || !isDrivableBlock(road) || !isSingleCellFootprint(road)
          || (updated.elevation ?? 0) === (road.elevation ?? 0)) continue;
        const key = gridCoordKey(road);
        const tile = original.get(key);
        if (Object.values(tile?.corners ?? zero).every(h => h === (road.elevation ?? 0))) {
          fitted.set(key, copyTerrainTile(road, flat(updated.elevation ?? 0), tile?.paint));
        }
      }
      proposed = [...fitted.values()];
      nextCity = resolveCity();
      after = createHeightProfile(nextCity);
      for (const [road, updated] of moved) {
        if (!isDrivableBlock(road) || selected.has(road) || after.cutRoads.has(updated)) continue;
        const footprint = getPlacedRoadSurface(updated)?.polygons ?? [];
        const blocked = cliffBlocksOpening(updated, city.cellSize, after.cliffs);
        if (!blocked && !terrainAboveBlock(updated, footprint, city.cellSize, after)) continue;
        const terrainFit = fitRoadTerrain(nextCity, updated, nextCity.blocks.filter(b => b !== updated), blocked);
        if (terrainFit) {
          proposed = terrainFit;
          nextCity = resolveCity();
          after = createHeightProfile(nextCity);
        }
        // If a grade would still run into the bank, carry this whole
        // approach and let the next road absorb the change.
        if (updated.slope && !rigid.has(road) && !after.cutRoads.has(updated)
          && terrainAboveBlock(updated, footprint, city.cellSize, after)
          && !terrainAboveBlock(road, footprint, city.cellSize, before)) {
          rigid.add(road);
          continue solve;
        }
      }
      if (preservesMarkerSupport(city, nextCity, before, after, moved)) break;
      const previous = rigid.size;
      for (const marker of listCityMarkers(city.markers)) {
        const road = roadForMarker(city, marker);
        if (road && moved.has(road) && !selected.has(road)) rigid.add(road);
      }
      if (rigid.size === previous) return { ...current, affected: strip,
        reason: 'This edit would leave a race marker without usable road support.' };
    }
    for (const tile of proposed) {
      const key = gridCoordKey(tile);
      if (original.get(key) !== tile) edits.set(key, tile);
    }
  } else {
    nextCity = resolveCity();
    after = edits.size ? createHeightProfile(nextCity) : before;
  }
  const affected = new Map<string, GridCoord>();
  const changed = new Map<string, GridCoord>();
  for (const tile of edits.values()) {
    const { x, z } = tile;
    changed.set(gridCoordKey(tile), { x, z });
  }
  const nearby = [...edits.values(), ...moved.keys()];
  for (const { x, z } of nearby) {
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
    return { ...current, terrain: proposed, affected: [...affected.values()], reason: 'Terrain must stay between steps 0 and 20.' };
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
      return { ...current, terrain: proposed, affected: [...affected.values()], reason: 'Drag farther to smooth this approach without a cliff.' };
    }
  }
  const changedCells = [...changed.values()];
  for (const block of city.blocks) {
    if (!isDrivableBlock(block) && sceneryConflicts(block, moved, changedCells, city.cellSize, before, after)) {
      removed.add(block);
    }
  }
  if (removed.size) {
    nextCity = resolveCity();
    after = createHeightProfile(nextCity);
  }
  const reason = safetyReason(city, nextCity, before, after, changedCells, cliffs, moved, whole?.contents, step)
    ?? (wholeTile && !preservesMarkerSupport(city, nextCity, before, after, moved)
      ? 'This edit would leave a race marker without usable road support.' : undefined);
  if (!reason) {
    for (const { x, z } of removed) affected.set(gridCoordKey({ x, z }), { x, z });
  }
  if (reason) return { ...current, terrain: wholeTile ? terrain : proposed, affected: [...affected.values()], reason };
  const { blocks, markers, markings } = nextCity;
  return {
    terrain: proposed,
    blocks,
    markers,
    ...(markings === undefined ? {} : { markings }),
    affected: [...affected.values()],
  };
}
