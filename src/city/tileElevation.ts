import { getRoadBlockPiece, type RoadOpening } from './catalog.js';
import { HEIGHT_STEP, isLargeBend, isValidBlockHeight, roadHeightOffset, sameBlockHeight } from './elevation.js';
import {
  cellOverlaps, getPlacedGroundPolygons, getPlacedRoadOpenings, isSingleCellFootprint, sameOpeningSegment,
} from './footprints.js';
import {
  blockOverlapReason, gridCoordKey, isDrivableBlock, oppositeCardinalDirection, sameGridCoord,
  type GridCoord, type PlacedRoadBlock,
} from './grid.js';
import { roadForMarker, type CityDefinition, type MarkerCoord } from './markers.js';

/** Roads move as a unit with their terrain. Scenery can come along when all of its tiles move. */
export function wholeTileContents(city: CityDefinition, cell: GridCoord) {
  const tiles = new Map([[gridCoordKey(cell), cell]]);
  const contents = new Set<PlacedRoadBlock>();
  const footprints = city.blocks.map(block => {
    if (isSingleCellFootprint(block)) return { block, cells: [{ x: block.x, z: block.z }] };
    const polygons = getPlacedGroundPolygons(block);
    const approachCells = getPlacedRoadOpenings(block).map(({ from, to, direction }) => {
      const step = 1e-8;
      const x = (from[0] + to[0]) / 2 + (Number(direction === 'east') - Number(direction === 'west')) * step;
      const z = (from[1] + to[1]) / 2 + (Number(direction === 'south') - Number(direction === 'north')) * step;
      return { x: Math.floor(x + 0.5), z: Math.floor(z + 0.5) };
    });
    const points = polygons.flat();
    const xs = points.map(([x]) => x + 0.5);
    const zs = points.map(([, z]) => z + 0.5);
    const cells: GridCoord[] = [{ x: block.x, z: block.z }];
    for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        const tile = { x, z };
        // A verge can protrude past an exit into the tile hosting its approach.
        if (sameGridCoord(block, tile) || approachCells.some(approach => sameGridCoord(approach, tile))) continue;
        if (cellOverlaps(polygons, tile)) cells.push(tile);
      }
    }
    return { block, cells };
  });
  for (const tile of tiles.values()) {
    for (const { block, cells } of footprints) {
      if (!isDrivableBlock(block) || contents.has(block) || !cells.some(occupied => sameGridCoord(occupied, tile))) continue;
      contents.add(block);
      for (const occupied of cells) {
        const key = gridCoordKey(occupied);
        if (!tiles.has(key)) tiles.set(key, occupied);
      }
    }
  }
  for (const { block, cells } of footprints) {
    if (!isDrivableBlock(block) && cells.every(tile => tiles.has(gridCoordKey(tile)))) contents.add(block);
  }
  return { tiles: [...tiles.values()], contents };
}

export function translatedContents(city: CityDefinition, contents: ReadonlySet<PlacedRoadBlock>, shift: number):
  | { moved: Map<PlacedRoadBlock, PlacedRoadBlock>; removed: Set<PlacedRoadBlock>; reason?: never }
  | { reason: string } {
  const moved = new Map<PlacedRoadBlock, PlacedRoadBlock>();
  const removed = new Set<PlacedRoadBlock>();
  for (const block of contents) {
    const { slope } = block;
    const base = slope?.automaticBaseElevation;
    const translated: PlacedRoadBlock = {
      ...block,
      elevation: (block.elevation ?? 0) + shift,
      ...(slope && { slope: {
        ...slope, highElevation: slope.highElevation + shift,
        ...(base === undefined ? {} : { automaticBaseElevation: base + shift }),
      } }),
    };
    const road = isDrivableBlock(block);
    if (!isValidBlockHeight(translated, road)) {
      if (road) return { reason: 'Road heights must stay between steps 0 and 20.' };
      removed.add(block);
      continue;
    }
    moved.set(block, translated);
  }
  for (const translated of moved.values()) {
    if (!isDrivableBlock(translated)) continue;
    for (const stationary of city.blocks) {
      if (!isDrivableBlock(stationary) || contents.has(stationary)) continue;
      const reason = blockOverlapReason(translated, stationary);
      if (reason) return { reason };
    }
  }
  return { moved, removed };
}

function openingElevation(block: PlacedRoadBlock, { from, to }: RoadOpening): number {
  return roadHeightOffset(block, 1, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2) / HEIGHT_STEP;
}

function alignedMouth(a: RoadOpening, b: RoadOpening): boolean {
  return oppositeCardinalDirection(a.direction) === b.direction && sameOpeningSegment(a, b);
}

/** Approach grades are derived from immediate opening matches, without extending them down the street. */
export function automaticApproaches(
  city: CityDefinition, moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
): ReadonlyMap<PlacedRoadBlock, { readonly ramp: PlacedRoadBlock; readonly flat: PlacedRoadBlock }> {
  const changed = new Map<PlacedRoadBlock, { ramp: PlacedRoadBlock; flat: PlacedRoadBlock }>();
  if (!moved.size) return changed;
  const mouths = city.blocks.flatMap(block => getPlacedRoadOpenings(block).map(opening => ({
    opening, block, moved: moved.get(block),
  })));
  const movedMouths = mouths.flatMap(({ opening, moved }) => moved ? [{ opening, moved }] : []);
  for (const block of city.blocks) {
    const priorBase = block.slope?.automaticBaseElevation;
    const piece = getRoadBlockPiece(block.pieceId);
    const bend = isLargeBend(piece);
    if (moved.has(block) || (block.slope && priorBase === undefined)
      || (!bend && (piece?.roadShape !== 'straight' || !isSingleCellFootprint(block)))) continue;
    const openings = getPlacedRoadOpenings(block);
    if (openings.length !== 2
      || (!bend && openings[0]!.direction !== oppositeCardinalDirection(openings[1]!.direction))) continue;
    const targets = openings.map(opening => movedMouths.filter(mouth => alignedMouth(opening, mouth.opening)));
    if (targets.every(matches => matches.length === 0)) continue;
    const base = priorBase ?? block.elevation ?? 0;
    const ends = openings.map((opening, index) => {
      const current = openingElevation(block, opening);
      if (bend && targets[index]!.length === 0) return Math.round(current);
      if (mouths.some(mouth => !mouth.moved && alignedMouth(opening, mouth.opening)
        && Math.abs(openingElevation(mouth.block, mouth.opening) - current) < 1e-8)) return Math.round(current);
      const steps = targets[index]!.map(({ moved, opening }) => openingElevation(moved, opening))
        .filter(height => Math.abs(height - Math.round(height)) < 1e-8)
        .map(Math.round)
        .filter(height => bend || Math.abs(height - base) <= 3);
      const reference = bend ? current : base;
      return steps.sort((a, b) => Math.abs(a - reference) - Math.abs(b - reference))[0] ?? base;
    });
    const [first, second] = [ends[0]!, ends[1]!];
    const { slope: _slope, ...level } = block;
    const restoresOpposite = !bend || ends.every((height, index) => targets[index]!.length || height === base);
    const flat = priorBase === undefined || !restoresOpposite ? block : { ...level, elevation: base };
    const rise = Math.abs(first - second);
    if (bend && rise === 0) {
      const ramp = { ...level, elevation: first };
      if (!sameBlockHeight(block, ramp)) changed.set(block, { flat, ramp });
      continue;
    }
    if (rise === 0 || rise > 3) {
      if (priorBase !== undefined) changed.set(block, { flat, ramp: flat });
      continue;
    }
    const ramp = {
      ...level,
      elevation: Math.min(first, second),
      slope: {
        highElevation: Math.max(first, second),
        uphill: openings[first > second ? 0 : 1]!.direction,
        automaticBaseElevation: base,
      },
    };
    if (!sameBlockHeight(block, ramp)) changed.set(block, { flat, ramp });
  }
  return changed;
}

export function moveTileMarkers(
  city: CityDefinition, moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
): CityDefinition['markers'] {
  const translate = (marker: MarkerCoord): MarkerCoord => {
    const road = roadForMarker(city, marker);
    const updated = road && moved.get(road);
    return updated && (updated.elevation ?? 0) !== (road.elevation ?? 0)
      ? { ...marker, elevation: updated.elevation ?? 0 } : marker;
  };
  const { startFinish, routeCheckpoints, repairSlots } = city.markers;
  return {
    startFinish: startFinish && translate(startFinish),
    routeCheckpoints: routeCheckpoints.map(translate),
    repairSlots: repairSlots.map(translate),
  };
}
