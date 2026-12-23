import {
  BLOCK_ROTATIONS, DRIVABLE_ROAD_BLOCK_PIECES, getRoadBlockPiece,
  type RoadOpening, type RoadShape,
} from './catalog.js';
import { roadHeightOffset } from './elevation.js';
import { getPlacedRoadOpenings, sameOpeningSegment } from './footprints.js';
import {
  blockOverlapReason, oppositeCardinalDirection, sameGridCoord, stepGridCoord,
  type BlockPlacementPlan, type PlacedRoadBlock,
} from './grid.js';
import type { CityDefinition } from './markers.js';
import { roadOpeningConflict, roadTerrainConflict } from './placementHeight.js';
import { createHeightProfile, type HeightProfile } from './profile.js';

type RoadPlacement = { plan: BlockPlacementPlan; reason?: never } | { reason: string; plan?: never };
type RoadMouths = { readonly block: PlacedRoadBlock; readonly openings: readonly RoadOpening[] };
type NeighbourEdit = NonNullable<BlockPlacementPlan['neighbours']>[number];

const HEIGHT_TOLERANCE = 1e-8;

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
  const neighbours = new Map<PlacedRoadBlock, RoadMouths>();
  const roads = city.blocks.filter(block => block !== target).map(roadMouths);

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

  function conflict(): string | undefined {
    const blocks = layout().map(road => road.block);
    const resultingProfile = profile.terrainCells.length > 0 ? createHeightProfile({ ...city, blocks }) : profile;
    const changed: NeighbourEdit[] = [
      { target: plan.candidate, candidate: candidate.block },
      ...[...neighbours].map(([target, road]) => ({ target, candidate: road.block })),
    ];
    for (const { target, candidate: road } of changed) {
      const originalOpenings = target === plan.candidate ? [] : getPlacedRoadOpenings(target);
      const newOpenings = getPlacedRoadOpenings(road)
        .filter(mouth => !originalOpenings.some(original => sameMouth(original, mouth)));
      const reason = roadTerrainConflict(road, city.cellSize, resultingProfile)
        ?? roadOpeningConflict(road, blocks, road, true, newOpenings);
      if (reason) return reason;
      for (const block of blocks) {
        if (block === road) continue;
        const overlap = blockOverlapReason(road, block);
        if (overlap) return overlap;
      }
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
  return {
    plan: {
      ...plan,
      candidate: candidate.block,
      ...(neighbours.size ? { neighbours: [...neighbours].map(([target, road]) => ({ target, candidate: road.block })) } : {}),
    },
  };
}
