import { getRoadBlockPiece, type GroundPoint, type GroundPolygon } from './catalog.js';
import { isLargeBend, roadGradeCriticalPoints, roadHeightOffset } from './elevation.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, intersectGroundPolygons } from './footprints.js';
import type { PlacedRoadBlock } from './grid.js';
import type { CliffSegment, TerrainTriangle, TerrainVertex } from './profile.js';

const EPSILON = 1e-8;

type Terrain = (x: number, z: number) => readonly TerrainTriangle[];
type Span = readonly [number, number];

export function supportsRoadCut(block: PlacedRoadBlock): boolean {
  return isLargeBend(getRoadBlockPiece(block.pieceId));
}

function cross(a: GroundPoint, b: GroundPoint, p: GroundPoint): number {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

const point = ({ x, z }: TerrainVertex): GroundPoint => [x, z];
const world = ([x, z]: GroundPoint, size: number): GroundPoint => [x * size, z * size];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const along = (a: GroundPoint, b: GroundPoint, t: number): GroundPoint =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

function winding(polygon: GroundPolygon): number {
  return Math.sign(polygon.reduce((area, a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    return area + cross(polygon[0]!, a, b);
  }, 0));
}

function segmentInPolygon(a: GroundPoint, b: GroundPoint, polygon: GroundPolygon): Span | undefined {
  const sign = winding(polygon);
  let min = 0;
  let max = 1;
  for (const [i, start] of polygon.entries()) {
    const end = polygon[(i + 1) % polygon.length]!;
    const p = sign * cross(start, end, a);
    const q = sign * cross(start, end, b);
    if (p < -EPSILON && q < -EPSILON) return undefined;
    if (p < -EPSILON) min = Math.max(min, p / (p - q));
    if (q < -EPSILON) max = Math.min(max, p / (p - q));
  }
  return max - min > EPSILON ? [min, max] : undefined;
}

function uncoveredSpans(clips: Span[]): Span[] {
  const remainder: Span[] = [];
  let from = 0;
  for (const [start, end] of clips.sort((a, b) => a[0] - b[0])) {
    if (start - from > EPSILON) remainder.push([from, start]);
    from = Math.max(from, end);
  }
  if (1 - from > EPSILON) remainder.push([from, 1]);
  return remainder;
}

function sampleTriangle([a, b, c]: TerrainTriangle, p: GroundPoint): number {
  const area = cross(point(a), point(b), point(c));
  return a.y + cross(point(c), point(a), p) / area * (b.y - a.y)
    + cross(point(a), point(b), p) / area * (c.y - a.y);
}

function facetsNear(polygon: GroundPolygon, size: number, terrain: Terrain) {
  const xs = polygon.map(([x]) => x / size + 0.5);
  const zs = polygon.map(([, z]) => z / size + 0.5);
  const facets: { cellX: number; cellZ: number; triangle: TerrainTriangle; shape: GroundPolygon }[] = [];
  for (let z = Math.floor(Math.min(...zs) - EPSILON); z <= Math.floor(Math.max(...zs) + EPSILON); z += 1) {
    for (let x = Math.floor(Math.min(...xs) - EPSILON); x <= Math.floor(Math.max(...xs) + EPSILON); x += 1) {
      for (const triangle of terrain(x, z)) {
        facets.push({ cellX: x, cellZ: z, triangle, shape: triangle.map(point) });
      }
    }
  }
  return facets;
}

/** Sample the full width of each opening on both sides of any terrain seam. */
export function roadCutMouthRanges(block: PlacedRoadBlock, size: number, terrain: Terrain) {
  return getPlacedRoadOpenings(block).map(({ from, to, direction }) => {
    const a = world(from, size);
    const b = world(to, size);
    let min = Infinity;
    let max = -Infinity;
    for (const { triangle, shape } of facetsNear([a, b], size, terrain)) {
      const span = segmentInPolygon(a, b, shape);
      if (!span) continue;
      for (const t of span) {
        const y = sampleTriangle(triangle, along(a, b, t));
        min = Math.min(min, y);
        max = Math.max(max, y);
      }
    }
    const deck = roadHeightOffset(block, size, ...along(a, b, 0.5));
    return { min, max, deck, direction };
  });
}

export function roadCutMouthsMatch(block: PlacedRoadBlock, size: number, terrain: Terrain): boolean {
  const mouths = roadCutMouthRanges(block, size, terrain);
  return mouths.length === 2 && mouths.every(({ min, max, deck }) =>
    max - min < EPSILON && Math.abs(min - deck) < EPSILON);
}

export function roadCutFootprint(block: PlacedRoadBlock, size: number, terrain: Terrain) {
  const road = getPlacedRoadSurface(block);
  if (!road) return undefined;
  const polygons = road.polygons.map(polygon => polygon.map(p => world(p, size)));
  let higher = false;
  let lower = false;
  for (const polygon of polygons) {
    for (const { triangle, shape } of facetsNear(polygon, size, terrain)) {
      const overlap = intersectGroundPolygons(polygon, shape);
      // The deck is constant along each ray from the turn center. Ground is affine,
      // so extrema along a ray occur on the boundary of the overlap.
      for (const [i, a] of overlap.entries()) {
        const b = overlap[(i + 1) % overlap.length]!;
        const y = sampleTriangle(triangle, a);
        const rise = sampleTriangle(triangle, b) - y;
        for (const t of [0, ...roadGradeCriticalPoints(block, size, a, b, rise)]) {
          const difference = y + t * rise - roadHeightOffset(block, size, ...along(a, b, t));
          lower ||= difference < -EPSILON;
          higher ||= difference > EPSILON;
        }
      }
    }
  }
  return { higher, lower, polygons };
}

function* exteriorEdges(polygons: readonly GroundPolygon[]): Generator<readonly [GroundPoint, GroundPoint]> {
  const boundary = new Map<string, readonly [GroundPoint, GroundPoint]>();
  for (const polygon of polygons) {
    const sign = winding(polygon);
    for (const [i, p] of polygon.entries()) {
      const q = polygon[(i + 1) % polygon.length]!;
      const [a, b] = sign > 0 ? [p, q] : [q, p];
      const key = `${a}:${b}`;
      const reverse = `${b}:${a}`;
      if (!boundary.delete(reverse)) boundary.set(key, [a, b]);
    }
  }
  for (const [a, b] of boundary.values()) {
    // At a T-junction, another face can cover only part of the outside of an edge.
    const clips = polygons.flatMap(polygon => {
      if (!polygon.some(p => cross(a, b, p) < -EPSILON)) return [];
      const span = segmentInPolygon(a, b, polygon);
      return span ? [span] : [];
    });
    for (const [start, end] of uncoveredSpans(clips)) {
      yield [along(a, b, start), along(a, b, end)];
    }
  }
}

/** Walls trace the exposed exterior edges of the road's triangulated surface. */
export function createRoadCutWalls(
  block: PlacedRoadBlock, polygons: readonly GroundPolygon[], size: number, terrain: Terrain,
): CliffSegment[] {
  const walls: CliffSegment[] = [];
  for (const [a, b] of exteriorEdges(polygons)) {
    for (const { cellX, cellZ, triangle, shape } of facetsNear([a, b], size, terrain)) {
      if (!shape.some(p => cross(a, b, p) < -EPSILON)) continue;
      const span = segmentInPolygon(a, b, shape);
      if (!span) continue;
      const p = along(a, b, span[0]);
      const q = along(a, b, span[1]);
      const from = sampleTriangle(triangle, p);
      const rise = sampleTriangle(triangle, q) - from;
      // The outside face is a plane while the bend varies with azimuth, even
      // along a long straight inner edge of the open variant.
      const divisions = block.slope ? Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / size * 24)) : 1;
      const samples = Array.from({ length: divisions + 1 }, (_, i) => i / divisions);
      const ends = [...new Set([...samples, ...roadGradeCriticalPoints(block, size, p, q, rise)])].sort((a, b) => a - b);
      for (let i = 1; i < ends.length; i += 1) {
        const s = ends[i - 1]!;
        const t = ends[i]!;
        if (t - s <= EPSILON) continue;
        const [x1, z1] = along(p, q, s);
        const [x2, z2] = along(p, q, t);
        const a1 = roadHeightOffset(block, size, x1, z1);
        const a2 = roadHeightOffset(block, size, x2, z2);
        const b1 = from + s * rise;
        const b2 = from + t * rise;
        if (Math.max(Math.abs(b1 - a1), Math.abs(b2 - a2)) <= EPSILON) continue;
        walls.push({ x1, z1, x2, z2, a1, a2, b1, b2, cellX, cellZ, roadCut: true });
      }
    }
  }
  return walls;
}

/** Remove the parts of authored cliff walls covered by a cut. */
export function clipRoadCutCliff(cliff: CliffSegment, polygons: readonly GroundPolygon[]): CliffSegment[] {
  const { x1, z1, x2, z2, a1, a2, b1, b2 } = cliff;
  const clips = polygons.flatMap(polygon => {
    const span = segmentInPolygon([x1, z1], [x2, z2], polygon);
    return span ? [span] : [];
  });
  if (!clips.length) return [cliff];

  return uncoveredSpans(clips).map(([s, t]) => ({
    ...cliff,
    x1: lerp(x1, x2, s), z1: lerp(z1, z2, s), x2: lerp(x1, x2, t), z2: lerp(z1, z2, t),
    a1: lerp(a1, a2, s), a2: lerp(a1, a2, t), b1: lerp(b1, b2, s), b2: lerp(b1, b2, t),
  }));
}
