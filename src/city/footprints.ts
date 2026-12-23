import {
  CARDINAL_DIRECTIONS,
  getRoadBlockPiece,
  type BlockRotation,
  type CardinalDirection,
  type GroundPoint,
  type GroundPolygon,
  type RoadBlockPieceDefinition,
  type RoadOpening,
} from './catalog.js';
import type { GridBounds, GridCoord, PlacedRoadBlock } from './grid.js';

// Roundoff tolerance in grid units, well below the catalog's 1e-5 unit precision.
const EPSILON = 1e-10;
const CELL_POLYGONS: readonly GroundPolygon[] = [[
  [-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5],
]];

export function rotateLocalPointXZ({ x, z }: GridCoord, rotation: BlockRotation): GridCoord {
  // Exact axis swaps/sign flips avoid introducing gaps at quarter-turned seams.
  const point = (x: number, z: number) => ({ x: x === 0 ? 0 : x, z: z === 0 ? 0 : z });
  switch (rotation) {
    case 0: return point(x, z);
    case 90: return point(-z, x);
    case 180: return point(-x, -z);
    case 270: return point(z, -x);
  }
}

export function rotateCardinalDirection(
  direction: CardinalDirection,
  rotation: BlockRotation,
): CardinalDirection {
  const index = CARDINAL_DIRECTIONS.indexOf(direction);
  return CARDINAL_DIRECTIONS[(index + rotation / 90) % 4]!;
}

function placePoint([x, z]: GroundPoint, block: PlacedRoadBlock): GroundPoint {
  // Catalog polygons and openings already include the GLB model's horizontal offset.
  const rotated = rotateLocalPointXZ({ x, z }, block.rotation);
  return [block.x + rotated.x, block.z + rotated.z];
}

export function placePolygons(polygons: readonly GroundPolygon[], block: PlacedRoadBlock): readonly GroundPolygon[] {
  return polygons.map((polygon) => polygon.map((point) => placePoint(point, block)));
}

/** Occupied ground in world grid units, not model bounds or drivable surface. */
export function getPlacedGroundPolygons(block: PlacedRoadBlock): readonly GroundPolygon[] {
  const piece = getRoadBlockPiece(block.pieceId);
  return piece ? placePolygons(piece.footprint ?? CELL_POLYGONS, block) : [];
}

/** Expand whole-cell bounds to include each transformed footprint beyond its anchor. */
export function includeGroundFootprints(
  bounds: GridBounds | null,
  blocks: readonly PlacedRoadBlock[],
): GridBounds | null {
  if (!bounds) return null;
  let { minX, maxX, minZ, maxZ } = bounds;
  for (const block of blocks) {
    for (const polygon of getPlacedGroundPolygons(block)) {
      for (const [x, z] of polygon) {
        // Exact boundary contact does not occupy the adjacent cell.
        minX = Math.min(minX, Math.floor(x + 0.5 + EPSILON));
        maxX = Math.max(maxX, Math.ceil(x - 0.5 - EPSILON));
        minZ = Math.min(minZ, Math.floor(z + 0.5 + EPSILON));
        maxZ = Math.max(maxZ, Math.ceil(z - 0.5 - EPSILON));
      }
    }
  }
  return { minX, maxX, minZ, maxZ, width: maxX - minX + 1, depth: maxZ - minZ + 1 };
}

/** Drivable top height and polygons in world grid units. */
export function getPlacedRoadSurface(block: PlacedRoadBlock): RoadBlockPieceDefinition['roadSurface'] {
  const surface = getRoadBlockPiece(block.pieceId)?.roadSurface;
  return surface && { y: surface.y, polygons: placePolygons(surface.polygons, block) };
}

/** Transformed road mouth segments in world grid units. */
export function getPlacedRoadOpenings(block: PlacedRoadBlock): readonly RoadOpening[] {
  return (getRoadBlockPiece(block.pieceId)?.roadOpenings ?? []).map(({ direction, from, to }) => ({
    direction: rotateCardinalDirection(direction, block.rotation),
    from: placePoint(from, block),
    to: placePoint(to, block),
  }));
}

export function isSingleCellFootprint(block: PlacedRoadBlock): boolean {
  const footprint = getRoadBlockPiece(block.pieceId)?.footprint;
  // The anchor cell is invariant under quarter turns.
  return !footprint || footprint.every((polygon) => polygon.every(([x, z]) =>
    Math.abs(x) <= 0.5 && Math.abs(z) <= 0.5,
  ));
}

export function groundContainsPoint(polygons: readonly GroundPolygon[], { x, z }: GridCoord): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return polygons.some((polygon) => {
    let positive = false;
    let negative = false;
    for (let i = 0; i < polygon.length; i += 1) {
      const [ax, az] = polygon[i]!;
      const [bx, bz] = polygon[(i + 1) % polygon.length]!;
      const dx = bx - ax;
      const dz = bz - az;
      const cross = dx * (z - az) - dz * (x - ax);
      const tolerance = EPSILON * Math.hypot(dx, dz);
      positive ||= cross > tolerance;
      negative ||= cross < -tolerance;
      if (positive && negative) return false;
    }
    return true; // Include polygon edges, including internal triangulation seams.
  });
}

function hasSeparatingAxis(edges: GroundPolygon, other: GroundPolygon): boolean {
  for (let i = 0; i < edges.length; i += 1) {
    const [ax, az] = edges[i]!;
    const [bx, bz] = edges[(i + 1) % edges.length]!;
    const nx = az - bz;
    const nz = bx - ax;
    if (nx === 0 && nz === 0) continue;
    let minA = 0;
    let maxA = 0;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const [x, z] of edges) {
      const projection = nx * (x - ax) + nz * (z - az);
      minA = Math.min(minA, projection);
      maxA = Math.max(maxA, projection);
    }
    for (const [x, z] of other) {
      const projection = nx * (x - ax) + nz * (z - az);
      minB = Math.min(minB, projection);
      maxB = Math.max(maxB, projection);
    }
    const tolerance = EPSILON * Math.hypot(nx, nz);
    if (Math.min(maxA, maxB) - Math.max(minA, minB) <= tolerance) return true;
  }
  return false;
}

/** True only for positive-area intersection of the two occupied polygon unions. */
export function groundPolygonsOverlap(a: readonly GroundPolygon[], b: readonly GroundPolygon[]): boolean {
  return a.some((polygonA) => b.some((polygonB) =>
    !hasSeparatingAxis(polygonA, polygonB) && !hasSeparatingAxis(polygonB, polygonA),
  ));
}

export function cellOverlaps(polygons: readonly GroundPolygon[], { x, z }: GridCoord): boolean {
  return groundPolygonsOverlap(polygons, [[
    [x - 0.5, z - 0.5], [x + 0.5, z - 0.5], [x + 0.5, z + 0.5], [x - 0.5, z + 0.5],
  ]]);
}

/** Intersection vertices for two convex ground polygons with positive-area overlap. */
export function intersectGroundPolygons(a: GroundPolygon, b: GroundPolygon): GroundPolygon {
  if (!groundPolygonsOverlap([a], [b])) return [];
  const winding = Math.sign(b.reduce((area, [x, z], i) => {
    const [nextX, nextZ] = b[(i + 1) % b.length]!;
    return area + x * nextZ - nextX * z;
  }, 0));
  let polygon = a;
  for (const [[ax, az], [bx, bz]] of b.map((point, i) => [point, b[(i + 1) % b.length]!] as const)) {
    const distance = ([x, z]: GroundPoint) => winding * ((bx - ax) * (z - az) - (bz - az) * (x - ax));
    const next: GroundPoint[] = [];
    for (const [i, end] of polygon.entries()) {
      const start = polygon[(i + polygon.length - 1) % polygon.length]!;
      const from = distance(start);
      const to = distance(end);
      if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
        const t = from / (from - to);
        next.push([start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]);
      }
      if (to >= 0) next.push(end);
    }
    polygon = next;
  }
  return polygon;
}

export function sameOpeningSegment(a: RoadOpening, b: RoadOpening): boolean {
  const coincides = (p: GroundPoint, q: GroundPoint) =>
    Math.abs(p[0] - q[0]) <= EPSILON && Math.abs(p[1] - q[1]) <= EPSILON;
  return (coincides(a.from, b.from) && coincides(a.to, b.to)) ||
    (coincides(a.from, b.to) && coincides(a.to, b.from));
}

/** Returns the shared length of collinear mouths, excluding point contact. */
export function intersectOpeningSegments(a: RoadOpening, b: RoadOpening): readonly GroundPoint[] {
  const across = a.direction === 'north' || a.direction === 'south' ? 0 : 1;
  const along = across === 0 ? 1 : 0;
  const edge = a.from[along];
  if (Math.abs(b.from[along] - edge) > EPSILON || Math.abs(b.to[along] - edge) > EPSILON) return [];
  const near = Math.max(Math.min(a.from[across], a.to[across]), Math.min(b.from[across], b.to[across]));
  const far = Math.min(Math.max(a.from[across], a.to[across]), Math.max(b.from[across], b.to[across]));
  if (far - near <= EPSILON) return [];
  return across === 0 ? [[near, edge], [far, edge]] : [[edge, near], [edge, far]];
}
