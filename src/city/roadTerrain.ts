import { getRoadBlockPiece, type CardinalDirection, type GroundPoint, type RoadOpening } from './catalog.js';
import { HEIGHT_STEP, isLargeBend, roadHeightOffset } from './elevation.js';
import { getPlacedGroundPolygons, getPlacedRoadOpenings, groundPolygonsOverlap } from './footprints.js';
import { gridCoordKey, oppositeCardinalDirection, type GridCoord, type PlacedRoadBlock } from './grid.js';
import type { TerrainCorners } from './terrain.js';

const EPSILON = 1e-8;
const CORNERS: Readonly<Record<keyof TerrainCorners, GroundPoint>> = {
  northwest: [-0.5, -0.5],
  northeast: [0.5, -0.5],
  southeast: [0.5, 0.5],
  southwest: [-0.5, 0.5],
};
const DIRECTIONS = {
  east: ['northeast', 'southeast', 'northwest', 'southwest'],
  south: ['southwest', 'southeast', 'northwest', 'northeast'],
} as const;
const EDGES = {
  north: ['northwest', 'northeast'], east: ['northeast', 'southeast'],
  south: ['southwest', 'southeast'], west: ['northwest', 'southwest'],
} as const;

function roadCorners(block: PlacedRoadBlock, { x, z }: GridCoord, cellSize: number): TerrainCorners {
  const notch = ([dx, dz]: GroundPoint) => roadHeightOffset(block, cellSize,
    (x + dx) * cellSize, (z + dz) * cellSize) / HEIGHT_STEP;
  return {
    northwest: notch(CORNERS.northwest), northeast: notch(CORNERS.northeast),
    southeast: notch(CORNERS.southeast), southwest: notch(CORNERS.southwest),
  };
}

function openingOnBorder(opening: RoadOpening, { x, z }: GridCoord, direction: CardinalDirection): boolean {
  if (opening.direction !== direction) return false;
  const cross = direction === 'east' || direction === 'west' ? 0 : 1;
  const edge = (cross === 0 ? x : z) + (direction === 'east' || direction === 'south' ? 0.5 : -0.5);
  const along = cross === 0 ? z : x;
  const from = opening.from[1 - cross]!, to = opening.to[1 - cross]!;
  return Math.abs(opening.from[cross] - edge) < EPSILON
    && Math.min(from, to) < along + 0.5 - EPSILON && Math.max(from, to) > along - 0.5 + EPSILON;
}

interface GroundedRoad {
  readonly block: PlacedRoadBlock;
  readonly openings: readonly RoadOpening[];
}

export function resolveRoadTerrain(
  blocks: readonly PlacedRoadBlock[], cellSize: number, authoredCorners: (x: number, z: number) => TerrainCorners,
  addRampCell: (cell: GridCoord) => void, isTerrainCell: (key: string) => boolean,
) {
  const founded = new Map<string, GroundedRoad[]>();
  const foundedMouths = new Map<string, CardinalDirection[]>();
  const rampGrades = new Map<string, TerrainCorners>();
  for (const block of blocks) {
    const base = block.slope?.automaticBaseElevation;
    // A bend crosses several tiles. Grading its anchor alone would tilt unrelated
    // terrain and leave the rest of the curve unsupported by that same surface.
    if (isLargeBend(getRoadBlockPiece(block.pieceId))) continue;
    if (base === undefined || !Object.values(authoredCorners(block.x, block.z)).every(notch => notch === base)) continue;
    const corners = roadCorners(block, block, cellSize);
    rampGrades.set(gridCoordKey(block), corners);
    addRampCell(block);
  }
  const corners = (x: number, z: number) => rampGrades.get(gridCoordKey({ x, z })) ?? authoredCorners(x, z);
  for (const block of blocks) {
    const piece = getRoadBlockPiece(block.pieceId);
    if (!piece?.roadSurface) continue;
    const road = { block, openings: getPlacedRoadOpenings(block) };
    const footprint = getPlacedGroundPolygons(block);
    const points = footprint.flat();
    const xs = points.map(([x]) => x);
    const zs = points.map(([, z]) => z);
    for (let x = Math.floor(Math.min(...xs) + 0.5); x <= Math.ceil(Math.max(...xs) - 0.5); x += 1) {
      for (let z = Math.floor(Math.min(...zs) + 0.5); z <= Math.ceil(Math.max(...zs) - 0.5); z += 1) {
        const key = gridCoordKey({ x, z });
        if (!isTerrainCell(key)) continue;
        const ground = corners(x, z);
        const deck = roadCorners(block, { x, z }, cellSize);
        if (isLargeBend(piece)) {
          const mouths = road.openings.filter(opening =>
            openingOnBorder(opening, { x, z }, opening.direction)
            && EDGES[opening.direction].every(corner => Math.abs(ground[corner] - deck[corner]) < EPSILON));
          if (mouths.length) foundedMouths.set(key, [...(foundedMouths.get(key) ?? []), ...mouths.map(m => m.direction)]);
        }
        if (Object.entries(deck).some(([corner, notch]) =>
          Math.abs(ground[corner as keyof TerrainCorners] - notch) > EPSILON)) continue;
        if (!groundPolygonsOverlap(footprint, [[
          [x - 0.5, z - 0.5], [x + 0.5, z - 0.5], [x + 0.5, z + 0.5], [x - 0.5, z + 0.5],
        ]])) continue;
        const roads = founded.get(key);
        if (roads) roads.push(road);
        else founded.set(key, [road]);
      }
    }
  }

  function isRoadCliff(x: number, z: number, direction: 'east' | 'south'): boolean {
    const a = { x, z };
    const b = { x: x + Number(direction === 'east'), z: z + Number(direction === 'south') };
    const [a1, a2, b1, b2] = DIRECTIONS[direction];
    const groundA = corners(a.x, a.z);
    const groundB = corners(b.x, b.z);
    const diff1 = groundA[a1] - groundB[b1];
    const diff2 = groundA[a2] - groundB[b2];
    if (Math.max(Math.abs(diff1), Math.abs(diff2)) < 1 - EPSILON) return false;
    const opposite = oppositeCardinalDirection(direction);
    // At a lifted bend mouth, keep the road-side corners seated against the
    // deck even if the lower external terrain has no road to grade up to it.
    if ((Math.max(diff1, diff2) >= 1 - EPSILON && foundedMouths.get(gridCoordKey(a))?.includes(direction))
      || (Math.min(diff1, diff2) <= -1 + EPSILON && foundedMouths.get(gridCoordKey(b))?.includes(opposite))) return true;
    const roadsA = founded.get(gridCoordKey(a)) ?? [];
    const roadsB = founded.get(gridCoordKey(b)) ?? [];
    const hasCliff = (cell: GridCoord, own: GroundedRoad[], other: GroundedRoad[],
      edge: CardinalDirection, higher: boolean) => own.some(({ block, openings }) =>
      !other.some(road => road.block === block)
      && (higher || other.length > 0 || !openings.some(opening => openingOnBorder(opening, cell, edge))));
    return hasCliff(a, roadsA, roadsB, direction, Math.max(diff1, diff2) >= 1 - EPSILON)
      || hasCliff(b, roadsB, roadsA, opposite, Math.min(diff1, diff2) <= -1 + EPSILON);
  }
  const isGrounded = (cell: GridCoord, corner: keyof TerrainCorners) => {
    const key = gridCoordKey(cell);
    return founded.has(key) || (foundedMouths.get(key)?.some(edge => EDGES[edge].some(end => end === corner)) ?? false);
  };
  return { corners, isRoadCliff, isGrounded };
}
