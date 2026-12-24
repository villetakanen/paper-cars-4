import {
  BLOCK_ROTATIONS, DRIVABLE_ROAD_BLOCK_PIECES, getRoadBlockPiece,
  type RoadOpening, type RoadShape,
} from './catalog.js';
import { copyBlockHeight, HEIGHT_STEP, isElevation, isLargeBend, roadHeightOffset, sameBlockHeight, type BlockHeight } from './elevation.js';
import { fitRoadTerrain } from './fitRoadTerrain.js';
import { cellOverlaps, getPlacedGroundPolygons, getPlacedRoadOpenings, sameOpeningSegment } from './footprints.js';
import {
  blockOverlapReason, canPlaceBlockAt, findMatchingBlock, gridCoordKey, isDrivableBlock, oppositeCardinalDirection,
  planBlockPlacement, sameGridCoord, stepGridCoord,
  type BlockPlacementPlan, type GridCoord, type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { resolvePlacementHeight, roadHeightConflict, roadOpeningConflict, roadTerrainConflict, terrainAboveBlock } from './placementHeight.js';
import { createHeightProfile, type HeightProfile } from './profile.js';
import { sameTerrain } from './terrain.js';
import { automaticApproaches } from './tileElevation.js';

export { placeCityBlockPlan as applyCityBlockPlacementPlan } from './markers.js';

type RoadPlacement = { plan: BlockPlacementPlan; reason?: never } | { reason: string; plan?: never };
type RoadMouths = { readonly block: PlacedRoadBlock; readonly openings: readonly RoadOpening[] };
type NeighbourEdit = NonNullable<BlockPlacementPlan['neighbours']>[number];

const HEIGHT_TOLERANCE = 1e-8;

interface CityBlockPlacementOptions {
  readonly profile?: HeightProfile;
  readonly height?: BlockHeight;
  readonly replace?: PlacedRoadBlock | null;
  readonly connectRoads?: boolean;
}

/** Plan a single edit shared by Builder preview, confirmation and saved-city placement. */
export function planCityBlockPlacement(
  city: CityDefinition, candidate: PlacedRoadBlock, options: CityBlockPlacementOptions = {},
): RoadPlacement {
  if (!canPlaceBlockAt(candidate.pieceId, candidate, candidate.rotation)) return { reason: 'Choose a valid grid cell.' };
  const { replace, height, connectRoads } = options;
  const profile = options.profile ?? createHeightProfile(city);
  const target = replace && findMatchingBlock(city.blocks, replace);
  if (replace && !target) return { reason: 'The selected piece has changed.' };
  const drivable = isDrivableBlock(candidate);
  const swap = drivable && target && !isDrivableBlock(target) ? null : replace;
  if (!drivable && target && isDrivableBlock(target)) return { reason: 'A road occupies this space.' };

  const selected: PlacedRoadBlock = {
    ...candidate, elevation: swap?.elevation ?? candidate.elevation,
    slope: drivable ? swap?.slope ?? candidate.slope : undefined,
  };
  const initial = resolvePlacementHeight(city, selected, profile, height, swap);
  const first = initial.height && finish(initial.height);
  if (first?.plan) return first;
  const reason = first?.reason ?? initial.reason ?? 'This piece does not fit here.';
  if (!drivable || getRoadBlockPiece(candidate.pieceId)?.roadShape === 'jump') return { reason };

  if (height && swap && (swap.elevation ?? 0) !== (height.elevation ?? 0)) {
    return { reason: 'Choose the occupied deck at the active step to replace it.' };
  }
  const anchorGround = Math.min(...Object.values(profile.terrainCorners(candidate.x, candidate.z)));
  const base = swap?.elevation ?? Math.round(anchorGround / HEIGHT_STEP);
  const grades = height ? [height] : automaticRoadGrades(city, selected, swap || undefined, base, initial.height);
  for (const grade of grades) {
    const road = { ...selected, elevation: grade.elevation, slope: grade.slope };
    if (roadHeightConflict(road)) continue;
    for (const trimMouths of [false, true]) {
      const placement = finish(grade, trimMouths);
      if (placement.plan) return placement;
    }
  }
  return { reason };

  function finish(grade: BlockHeight, trimMouths?: boolean): RoadPlacement {
    const plan = planBlockPlacement(city.blocks, candidate.pieceId, candidate, candidate.rotation, swap, grade);
    if (!plan) {
      const road = { ...selected, elevation: grade.elevation, slope: grade.slope };
      return { reason: city.blocks.filter(block => block !== target)
        .map(block => blockOverlapReason(road, block)).find(Boolean) ?? 'This piece does not fit here.' };
    }
    if (!drivable) return { plan };
    const retained = city.blocks.filter(block => block !== plan.target && !plan.removed?.includes(block));
    const terrain = trimMouths === undefined ? undefined : fitRoadTerrain(city, plan.candidate, retained, trimMouths);
    const proposed = terrain ? { ...plan, terrain } : plan;
    if (connectRoads) {
      const placement = planRoadPlacement(city, proposed, profile);
      if (placement.plan) return placement;

      const roads = [...retained.filter(isDrivableBlock), plan.candidate];
      const approaches = automaticApproaches({ ...city, blocks: roads }, new Map([[plan.candidate, plan.candidate]]));
      const neighbours = [...approaches].map(([target, { ramp }]) => ({ target, candidate: ramp }));
      if (!neighbours.length) return placement;
      const withApproaches = { ...proposed, neighbours };
      const connected = planRoadPlacement(city, withApproaches, profile);
      if (connected.plan || trimMouths === undefined) return connected;
      let approachTerrain = terrain;
      for (const approach of neighbours) {
        const otherBlocks = [...retained.filter(block => block !== approach.target), plan.candidate];
        approachTerrain = fitRoadTerrain({ ...city, terrain: approachTerrain ?? city.terrain },
          approach.candidate, otherBlocks, trimMouths) ?? approachTerrain;
      }
      if (approachTerrain === terrain) return connected;
      return planRoadPlacement(city, { ...withApproaches, terrain: approachTerrain }, profile);
    }
    const blocks = [...retained, plan.candidate];
    const resultingProfile = city.terrain?.length || terrain ? createHeightProfile({ ...city, terrain: terrain ?? city.terrain, blocks }) : profile;
    const reason = roadTerrainConflict(plan.candidate, city.cellSize, resultingProfile)
      ?? roadOpeningConflict(plan.candidate, blocks, plan.candidate, height !== undefined)
      ?? (terrain ? terrainEditConflict(city, retained.filter(isDrivableBlock), profile, resultingProfile) : undefined);
    if (reason) return { reason };
    if (!terrain) return { plan: proposed };
    const graded = gradedCells(city, terrain);
    const displaced = retained.filter(block => !isDrivableBlock(block)
      && foundationDisturbed(city, block, graded, profile, resultingProfile));
    return { plan: displaced.length ? { ...proposed, removed: [...(plan.removed ?? []), ...displaced] } : proposed };
  }
}

function automaticRoadGrades(
  city: CityDefinition, road: PlacedRoadBlock, target: PlacedRoadBlock | undefined, base: number,
  initial: BlockHeight | undefined,
): BlockHeight[] {
  const baseGrade = target ? copyBlockHeight(target) : base ? { elevation: base } : {};
  const grades = [baseGrade];
  if (initial && !sameBlockHeight(initial, baseGrade)) grades.unshift(initial);
  const piece = getRoadBlockPiece(road.pieceId);
  const mouths = getPlacedRoadOpenings(road);
  if (!mouths.length) return grades;
  const levels = mouths.flatMap(opening => {
    const candidates = city.blocks
      .filter(block => block !== target)
      .flatMap(block => getPlacedRoadOpenings(block)
        .filter(mouth => mouth.direction === oppositeCardinalDirection(opening.direction) && sameOpeningSegment(opening, mouth))
        .map(() => roadHeightOffset(block, 1, ...opening.from) / HEIGHT_STEP))
      .filter(step => isElevation(step) && Math.abs(step - base) <= 3)
      .sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
    return candidates.length ? [{ direction: opening.direction, step: candidates[0]! }] : [];
  });
  if (!levels.length) return grades;
  if (levels.every(level => level.step === levels[0]!.step)) grades.unshift({ elevation: levels[0]!.step });
  if (mouths.length === 2) {
    const ends = mouths.map(mouth => levels.find(level => level.direction === mouth.direction)?.step ?? base);
    const [a, b] = [ends[0]!, ends[1]!];
    if (a !== b && Math.abs(a - b) <= 3 && (piece?.roadShape === 'straight' || isLargeBend(piece))) {
      grades.unshift({ elevation: Math.min(a, b), slope: {
        highElevation: Math.max(a, b), uphill: mouths[a > b ? 0 : 1]!.direction,
      } });
    }
  }
  return grades;
}

function terrainEditConflict(
  city: CityDefinition, roads: readonly PlacedRoadBlock[], before: HeightProfile, after: HeightProfile,
): string | undefined {
  for (const road of roads) {
    if (roadTerrainConflict(road, city.cellSize, after) && !roadTerrainConflict(road, city.cellSize, before)) {
      return 'Grading this ground would block an existing road.';
    }
  }
  return undefined;
}

function gradedCells(city: CityDefinition, terrain: NonNullable<BlockPlacementPlan['terrain']>): GridCoord[] {
  const original = new Map(city.terrain?.map(tile => [gridCoordKey(tile), tile]));
  return terrain.filter(tile => {
    const before = original.get(gridCoordKey(tile));
    return !before || !sameTerrain([before], [tile]);
  });
}

function foundationDisturbed(
  city: CityDefinition, block: PlacedRoadBlock, graded: readonly GridCoord[], before: HeightProfile, after: HeightProfile,
): boolean {
  const role = getRoadBlockPiece(block.pieceId)?.graphicRole;
  // Loose, unpinned scenery follows the terrain under its anchor.
  if (block.elevation === undefined && (role === 'foliage' || role === 'prop')) return false;
  const footprint = getPlacedGroundPolygons(block);
  return graded.some(cell => sameGridCoord(block, cell) || cellOverlaps(footprint, cell))
    || (terrainAboveBlock(block, footprint, city.cellSize, after)
      && !terrainAboveBlock(block, footprint, city.cellSize, before));
}

function roadMouths(block: PlacedRoadBlock): RoadMouths {
  return { block, openings: getPlacedRoadOpenings(block) };
}

function sameMouth(a: RoadOpening, b: RoadOpening): boolean {
  return a.direction === b.direction && sameOpeningSegment(a, b);
}

function openingJoins(a: PlacedRoadBlock, opening: RoadOpening, b: RoadMouths): boolean {
  return b.openings.some(other => other.direction === oppositeCardinalDirection(opening.direction)
    && sameOpeningSegment(opening, other))
    && [opening.from, opening.to].every(point =>
      Math.abs(roadHeightOffset(a, 1, ...point) - roadHeightOffset(b.block, 1, ...point)) < HEIGHT_TOLERANCE);
}

function fittingVariant(
  road: RoadMouths, shape: RoadShape, fits: (variant: RoadMouths) => boolean,
): RoadMouths | undefined {
  const { block } = road;
  const currentPiece = getRoadBlockPiece(block.pieceId);
  if (!currentPiece) return undefined;
  const rotations = [block.rotation, ...BLOCK_ROTATIONS.filter(rotation => rotation !== block.rotation)];
  for (const piece of DRIVABLE_ROAD_BLOCK_PIECES) {
    if (piece.roadShape !== shape || piece.verge !== currentPiece.verge || piece.surface !== currentPiece.surface) continue;
    for (const rotation of rotations) {
      const variant = roadMouths({ ...block, pieceId: piece.id, rotation });
      if (fits(variant)) return variant;
    }
  }
  return undefined;
}

function addOpening(road: RoadMouths, approaching: PlacedRoadBlock, opening: RoadOpening): RoadMouths | undefined {
  if (road.block.slope) return undefined;
  const shape = getRoadBlockPiece(road.block.pieceId)?.roadShape;
  let replacement: RoadShape;
  switch (shape) {
    case 'end':
      // Reopen the closed tip along the existing axis.
      if (road.openings[0]?.direction !== opening.direction) return undefined;
      replacement = 'straight';
      break;
    case 'straight':
      replacement = 'junction';
      break;
    case 'junction':
      replacement = 'crossing';
      break;
    default:
      return undefined;
  }
  return fittingVariant(road, replacement, variant => variant.openings.length === road.openings.length + 1
    && road.openings.every(existing => variant.openings.some(mouth => sameMouth(existing, mouth)))
    && openingJoins(approaching, opening, variant));
}

function facingCell({ direction, from, to }: RoadOpening) {
  // Mouths on sweeping corners can lie more than one tile from the anchor.
  const outward = stepGridCoord({ x: 0, z: 0 }, direction);
  return {
    x: Math.round((from[0] + to[0] + outward.x) / 2),
    z: Math.round((from[1] + to[1] + outward.z) / 2),
  };
}

function roadEnd(road: RoadMouths, layout: readonly RoadMouths[]): PlacedRoadBlock | undefined {
  // A regular end has a level deck and cannot carry the selected ramp profile.
  if (road.block.slope || getRoadBlockPiece(road.block.pieceId)?.roadShape !== 'straight') return undefined;
  const connected = road.openings.filter(opening => layout.some(other => other !== road
    && openingJoins(road.block, opening, other)));
  if (connected.length !== 1) return undefined;
  return fittingVariant(road, 'end', variant => variant.openings.length === 1
    && sameMouth(connected[0]!, variant.openings[0]!))?.block;
}

/** Extend a validated placement to include automatic changes to the adjacent roads. */
export function planRoadPlacement(city: CityDefinition, plan: BlockPlacementPlan, profile: HeightProfile): RoadPlacement {
  const { target } = plan;
  let candidate = roadMouths(plan.candidate);
  const neighbours = new Map(plan.neighbours?.map(({ target, candidate }) => [target, roadMouths(candidate)]));
  const roads = city.blocks.filter(block => block !== target && isDrivableBlock(block)).map(roadMouths);
  const scenery = city.blocks.filter(block => block !== target && !isDrivableBlock(block));
  const terrain = plan.terrain ?? city.terrain;

  for (const opening of candidate.openings) {
    if (roads.some(road => openingJoins(candidate.block, opening, neighbours.get(road.block) ?? road))) continue;
    const cell = facingCell(opening);
    for (const road of roads) {
      if (!sameGridCoord(road.block, cell)) continue;
      const replacement = addOpening(neighbours.get(road.block) ?? road, candidate.block, opening);
      if (!replacement) continue;
      neighbours.set(road.block, replacement);
      break;
    }
  }

  function layout(): RoadMouths[] {
    return [...roads.map(road => neighbours.get(road.block) ?? road), candidate];
  }

  function roadProfile(blocks: readonly PlacedRoadBlock[]): HeightProfile {
    return terrain?.length ? createHeightProfile({ ...city, blocks, terrain }) : profile;
  }

  function conflict(): string | undefined {
    const blocks = layout().map(road => road.block);
    const resultingProfile = roadProfile(blocks);
    const changed: NeighbourEdit[] = [
      { target: plan.candidate, candidate: candidate.block },
      ...[...neighbours].map(([target, road]) => ({ target, candidate: road.block })),
    ];
    for (const { target, candidate: road } of changed) {
      const originalOpenings = target === plan.candidate ? [] : getPlacedRoadOpenings(target);
      const current = roadMouths(road);
      const newOpenings = current.openings
        .filter(mouth => !originalOpenings.some(original => sameMouth(original, mouth)
          && [mouth.from, mouth.to].every(point =>
            Math.abs(roadHeightOffset(road, 1, ...point) - roadHeightOffset(target, 1, ...point)) < HEIGHT_TOLERANCE)));
      const reason = roadTerrainConflict(road, city.cellSize, resultingProfile)
        ?? roadOpeningConflict(road, blocks, road, true, newOpenings);
      if (reason) return reason;
      for (const old of roads) {
        if (old.block === target) continue;
        const retained = neighbours.get(old.block) ?? old;
        if (originalOpenings.some(opening => openingJoins(target, opening, old))
          && !current.openings.some(opening => openingJoins(road, opening, retained))) {
          return 'Grading this approach would break an existing road connection.';
        }
      }
      for (const block of blocks) {
        if (block === road) continue;
        const overlap = blockOverlapReason(road, block);
        if (overlap) return overlap;
      }
    }
    if (plan.terrain) {
      const unchanged = roads.map(road => road.block).filter(block => !neighbours.has(block));
      return terrainEditConflict(city, unchanged, profile, resultingProfile);
    }
    return undefined;
  }

  const reason = conflict();
  if (reason) return { reason };

  // A road end is optional. Try it only where it keeps the complete edit valid.
  const connectedLayout = layout();
  for (const road of roads) {
    if (neighbours.has(road.block) || !candidate.openings.some(opening => openingJoins(candidate.block, opening, road))) {
      continue;
    }
    const end = roadEnd(road, connectedLayout);
    if (!end) continue;
    neighbours.set(road.block, roadMouths(end));
    if (conflict()) neighbours.delete(road.block);
  }

  const end = roadEnd(candidate, connectedLayout);
  if (end) {
    const straight = candidate;
    candidate = roadMouths(end);
    if (conflict()) candidate = straight;
  }
  const changed = [candidate.block, ...[...neighbours.values()].map(road => road.block)];
  const graded = plan.terrain ? gradedCells(city, plan.terrain) : [];
  const resultingProfile = graded.length ? roadProfile(layout().map(road => road.block)) : profile;
  const removed = scenery.filter(block => changed.some(road => blockOverlapReason(road, block))
    || (graded.length > 0 && foundationDisturbed(city, block, graded, profile, resultingProfile)));
  return {
    plan: {
      candidate: candidate.block,
      ...(target ? { target } : {}),
      ...(plan.terrain ? { terrain: plan.terrain } : {}),
      ...(removed.length ? { removed } : {}),
      ...(neighbours.size ? { neighbours: [...neighbours].map(([target, road]) => ({ target, candidate: road.block })) } : {}),
    },
  };
}
