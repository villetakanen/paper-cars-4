import { getRoadBlockPiece, type RoadOpening } from './catalog.js';
import { HEIGHT_STEP, isElevation, isLargeBend, isValidBlockHeight, roadHeightOffset, sameBlockHeight } from './elevation.js';
import {
  cellOverlaps, getPlacedGroundPolygons, getPlacedRoadOpenings, isSingleCellFootprint, sameOpeningSegment,
} from './footprints.js';
import {
  blockOverlapReason, gridCoordKey, isDrivableBlock, oppositeCardinalDirection, sameGridCoord,
  type GridCoord, type PlacedRoadBlock,
} from './grid.js';
import { findRoadDecksCoveringPoint, getPlacedMarkingShapes, type PlacedMarking } from './markings.js';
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

export function translatedContents(contents: ReadonlySet<PlacedRoadBlock>, shift: number):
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
        // A propagated slope can have both ends above its original ground.
        // The restoration hint must not prevent a legal deck translation.
        ...(base === undefined ? {} : { automaticBaseElevation: isElevation(base + shift) ? base + shift : base }),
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
  return { moved, removed };
}

function openingElevation(block: PlacedRoadBlock, { from, to }: RoadOpening): number {
  return roadHeightOffset(block, 1, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2) / HEIGHT_STEP;
}

function alignedMouth(a: RoadOpening, b: RoadOpening): boolean {
  return oppositeCardinalDirection(a.direction) === b.direction && sameOpeningSegment(a, b);
}

interface Exit {
  road: PlacedRoadBlock;
  opening: RoadOpening;
  height: number;
}

/**
 * Rise and Lower change a connected exit by exactly one notch. Propagate
 * that change only when leaving the other end in place would break a join,
 * exceed the grade limit or close a gap. Each exit enters the queue once,
 * even when a street circles back or several branches meet.
 */
export function adjustConnectedRoads(
  city: CityDefinition, moved: Map<PlacedRoadBlock, PlacedRoadBlock>, step: number,
  rigid: ReadonlySet<PlacedRoadBlock>, restore: boolean,
): string | undefined {
  const roads = city.blocks.filter(isDrivableBlock);
  const exits = new Map<PlacedRoadBlock, Exit[]>();
  const borders = new Map<string, Exit[]>();
  // Twice the mouth midpoint is an integer on the half-tile grid.
  const borderKey = ({ from, to }: RoadOpening) =>
    `${Math.round(from[0] + to[0])},${Math.round(from[1] + to[1])}`;
  const pending = new Set<Exit>();
  const queue: Exit[] = [];
  function enqueue(end: Exit) {
    if (pending.has(end)) return;
    pending.add(end);
    queue.push(end);
  }
  const selected = new Set(moved.keys());
  for (const road of roads) {
    const ends = getPlacedRoadOpenings(road).map(opening => ({
      road, opening, height: openingElevation(road, opening),
    }));
    exits.set(road, ends);
    for (const end of ends) {
      const key = borderKey(end.opening);
      const group = borders.get(key) ?? [];
      group.push(end);
      borders.set(key, group);
      if (selected.has(road)) enqueue(end);
    }
  }

  const shifted = (end: Exit) => end.height + (pending.has(end) ? step : 0);
  let cursor = 0;
  for (;;) {
    while (cursor < queue.length) {
      const end = queue[cursor++]!;
      const { road, opening, height } = end;
      const ends = exits.get(road)!;
      const piece = getRoadBlockPiece(road.pieceId);
      const canGrade = !rigid.has(road) && ends.length === 2
        && (isLargeBend(piece) || (piece?.roadShape === 'straight' && isSingleCellFootprint(road)));
      const base = road.slope?.automaticBaseElevation;
      for (const other of ends) {
        if (pending.has(other)) continue;
        // Unwind a multi-tile automatic approach as its summit returns to base.
        const unwinding = restore && base !== undefined && (base - other.height) * step > 0
          && (other.height - height) * step > 0;
        if (!canGrade || Math.abs(shifted(end) - other.height) > 3 || unwinding) enqueue(other);
      }
      for (const neighbour of borders.get(borderKey(opening))!) {
        if (!alignedMouth(opening, neighbour.opening)) continue;
        const gap = (neighbour.height - height) * step;
        if (gap >= -1e-8 && gap <= 1 + 1e-8) enqueue(neighbour);
      }
      if (selected.has(road)) continue;
      const { slope, ...flat } = road;
      let updated: PlacedRoadBlock = { ...flat, elevation: (road.elevation ?? 0) + step };
      if (canGrade) {
        const a = ends[0]!, b = ends[1]!;
        const first = Math.round(shifted(a)), second = Math.round(shifted(b));
        updated = { ...flat, elevation: Math.min(first, second) };
        if (first !== second) updated = { ...updated, slope: {
          uphill: (first > second ? a : b).opening.direction,
          highElevation: Math.max(first, second),
          ...(slope && base === undefined ? {} : { automaticBaseElevation: base ?? road.elevation ?? 0 }),
        } };
      } else if (slope) {
        updated = { ...updated, slope: { ...slope, highElevation: slope.highElevation + step } };
      }
      if (!isValidBlockHeight(updated, true)) return 'Connected road heights must stay between steps 0 and 20.';
      moved.set(road, updated);
    }

    // A crossing may need to move the other deck as well. Recheck after
    // propagating to its approaches, using the exact overlap geometry.
    crossings: for (const [road, updated] of moved) {
      if (!isDrivableBlock(road)) continue;
      for (const other of roads) {
        if (road === other) continue;
        const reason = blockOverlapReason(updated, moved.get(other) ?? other);
        if (!reason) continue;
        const displaced = ((road.elevation ?? 0) - (other.elevation ?? 0)) * step < 0 ? other : road;
        // A sloped deck can still adjust its low end at the ceiling (or
        // its high end at ground level). Recheck the whole overlap afterward.
        for (const end of exits.get(displaced)!) {
          if (isElevation(Math.round(end.height) + step)) enqueue(end);
        }
        if (cursor === queue.length) return reason;
        break crossings;
      }
    }
    if (cursor === queue.length) return;
  }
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

function supportingRoadForMarking(
  blocks: readonly PlacedRoadBlock[],
  marking: PlacedMarking,
): PlacedRoadBlock | undefined {
  if (marking.surface.kind !== 'road') return undefined;
  const { elevation } = marking.surface;
  const atAnchor = findRoadDecksCoveringPoint(blocks, marking, elevation);
  const preferred = atAnchor.find(block => sameGridCoord(block, marking)) ?? atAnchor[0];
  if (preferred) return preferred;
  for (const poly of getPlacedMarkingShapes(marking)) {
    let cx = 0;
    let cz = 0;
    for (const [x, z] of poly) {
      cx += x;
      cz += z;
    }
    const hits = findRoadDecksCoveringPoint(blocks, { x: cx / poly.length, z: cz / poly.length }, elevation);
    if (hits.length > 0) return hits.find(block => sameGridCoord(block, marking)) ?? hits[0];
  }
  return undefined;
}

export function moveTileMarkings(
  city: CityDefinition,
  moved: ReadonlyMap<PlacedRoadBlock, PlacedRoadBlock>,
): CityDefinition['markings'] {
  const { markings } = city;
  if (!markings || markings.length === 0) return markings;
  let changed = false;
  const next = markings.map(marking => {
    if (marking.surface.kind !== 'road') return marking;
    const road = supportingRoadForMarking(city.blocks, marking);
    const updated = road && moved.get(road);
    const nextElevation = updated ? (updated.elevation ?? 0) : marking.surface.elevation;
    if (nextElevation === marking.surface.elevation) return marking;
    changed = true;
    return { ...marking, surface: { kind: 'road' as const, elevation: nextElevation } };
  });
  return changed ? next : markings;
}
