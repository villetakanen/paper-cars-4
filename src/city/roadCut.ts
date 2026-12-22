import { getRoadBlockPiece, type GroundPoint, type GroundPolygon } from './catalog.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface } from './footprints.js';
import type { PlacedRoadBlock } from './grid.js';
import type { CliffSegment, TerrainTriangle, TerrainVertex } from './profile.js';

const EPSILON = 1e-8;

type Terrain = (x: number, z: number) => readonly TerrainTriangle[];
type Span = readonly [number, number];

export function supportsRoadCut(block: PlacedRoadBlock): boolean {
  const shape = getRoadBlockPiece(block.pieceId)?.roadShape;
  return !block.slope && (shape === 'corner-large' || shape === 'corner-large-open');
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

function overlapVertices(polygon: GroundPolygon, clip: GroundPolygon): GroundPolygon {
  return [
    ...polygon.flatMap((a, i) => {
      const b = polygon[(i + 1) % polygon.length]!;
      const span = segmentInPolygon(a, b, clip);
      return span ? span.map(t => along(a, b, t)) : [];
    }),
    ...clip.flatMap((a, i) => {
      const b = clip[(i + 1) % clip.length]!;
      const span = segmentInPolygon(a, b, polygon);
      return span ? span.map(t => along(a, b, t)) : [];
    }),
  ];
}

/** Find the common height of both full mouths, sampling both sides of any terrain seam. */
export function roadCutMouthHeight(block: PlacedRoadBlock, size: number, terrain: Terrain): number | undefined {
  const openings = getPlacedRoadOpenings(block);
  if (openings.length !== 2) return undefined;
  let height: number | undefined;
  for (const { from, to } of openings) {
    const a = world(from, size);
    const b = world(to, size);
    for (const { triangle, shape } of facetsNear([a, b], size, terrain)) {
      const span = segmentInPolygon(a, b, shape);
      if (!span) continue;
      for (const t of span) {
        const y = sampleTriangle(triangle, along(a, b, t));
        height ??= y;
        if (Math.abs(height - y) > EPSILON) return undefined;
      }
    }
  }
  return height;
}

export function roadCutPolygons(
  block: PlacedRoadBlock, size: number, terrain: Terrain, height: number,
): readonly GroundPolygon[] | undefined {
  const road = getPlacedRoadSurface(block);
  if (!road) return undefined;
  const polygons = road.polygons.map(polygon => polygon.map(p => world(p, size)));
  let higher = false;
  for (const polygon of polygons) {
    for (const { triangle, shape } of facetsNear(polygon, size, terrain)) {
      // A shared edge with outside terrain has no road support area.
      const vertices = overlapVertices(polygon, shape);
      const a = vertices[0];
      const b = a && vertices.find(p => Math.hypot(p[0] - a[0], p[1] - a[1]) > EPSILON);
      if (!a || !b || !vertices.some(p => Math.abs(cross(a, b, p)) > EPSILON)) continue;
      for (const p of vertices) {
        const y = sampleTriangle(triangle, p);
        if (y < height - EPSILON) return undefined;
        higher ||= y > height + EPSILON;
      }
    }
  }
  return higher ? polygons : undefined;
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
  polygons: readonly GroundPolygon[], size: number, terrain: Terrain, height: number,
): CliffSegment[] {
  const walls: CliffSegment[] = [];
  for (const [a, b] of exteriorEdges(polygons)) {
    for (const { cellX, cellZ, triangle, shape } of facetsNear([a, b], size, terrain)) {
      if (!shape.some(p => cross(a, b, p) < -EPSILON)) continue;
      const span = segmentInPolygon(a, b, shape);
      if (!span) continue;
      const p = along(a, b, span[0]);
      const q = along(a, b, span[1]);
      const b1 = Math.max(height, sampleTriangle(triangle, p));
      const b2 = Math.max(height, sampleTriangle(triangle, q));
      if (Math.max(b1, b2) <= height + EPSILON) continue;
      walls.push({
        x1: p[0], z1: p[1], x2: q[0], z2: q[1], a1: height, a2: height, b1, b2, cellX, cellZ, roadCut: true,
      });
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
