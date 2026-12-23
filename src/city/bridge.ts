import { getRoadBlockPiece, type GroundPoint, type GroundPolygon } from './catalog.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, groundContainsPoint, groundPolygonsOverlap } from './footprints.js';
import { oppositeCardinalDirection, type PlacedRoadBlock } from './grid.js';
import { CLIFF_STEPS, HEIGHT_STEP, isSuspendedRoad, PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from './profile.js';
import { worldUnits } from './scale.js';
import { CAR_ARCHETYPES } from '../mode2/cars.js';

export interface BridgeBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface BridgeSpan {
  readonly block: PlacedRoadBlock;
  readonly slab: BridgeBox;
  readonly guardrails: readonly BridgeVolume[];
  readonly pillars: readonly BridgeBox[];
  /** Grounded straight road with a guardrail overlooking a nearby plateau wall. */
  readonly terrainSupported?: true;
  readonly shapedDeck?: { readonly faces: readonly BridgePrism[]; readonly edges: readonly RoadEdge[] };
}

export interface BridgePrism extends BridgeBox {
  /** Convex footprint in world coordinates with both faces following the road grade. */
  readonly footprint: GroundPolygon;
  readonly base: (x: number, z: number) => number;
  readonly depth: number;
}

export type BridgeVolume = BridgeBox | BridgePrism;
type RoadEdge = readonly [from: GroundPoint, to: GroundPoint];
type Road = {
  block: PlacedRoadBlock;
  polygons: readonly GroundPolygon[];
  openings: ReturnType<typeof getPlacedRoadOpenings>;
};

const EPSILON = 1e-8;
const SLAB_DEPTH = worldUnits(1.2);
export const BRIDGE_VEHICLE_CLEARANCE = Math.max(...Object.values(CAR_ARCHETYPES).map(car => car.height));

export function isBridgePrism(volume: BridgeVolume): volume is BridgePrism {
  return 'footprint' in volume;
}

function prism(footprint: GroundPolygon, base: BridgePrism['base'], depth: number): BridgePrism {
  const xs = footprint.map(([x]) => x);
  const zs = footprint.map(([, z]) => z);
  const heights = footprint.map(([x, z]) => base(x, z));
  return {
    footprint, base, depth,
    minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    minY: Math.min(...heights), maxY: Math.max(...heights) + depth,
  };
}

function mix([x, z]: GroundPoint, [ex, ez]: GroundPoint, t: number): GroundPoint {
  return [x + (ex - x) * t, z + (ez - z) * t];
}

/**
 * Keep only the polygon union boundary, directed with the road to the left.
 * The catalog may tessellate the same internal edge at different intervals.
 */
function outline(polygons: readonly GroundPolygon[]): RoadEdge[] {
  const points = polygons.flat();
  const edges = new Map<string, RoadEdge>();
  for (const polygon of polygons) {
    for (const [i, a] of polygon.entries()) {
      const b = polygon[(i + 1) % polygon.length]!;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length <= EPSILON) continue;
      const breaks = points.flatMap(([x, z]) => {
        const t = ((x - a[0]) * dx + (z - a[1]) * dz) / (length * length);
        return t > EPSILON && t < 1 - EPSILON && Math.abs((x - a[0]) * dz - (z - a[1]) * dx) < length * EPSILON ? [t] : [];
      });
      const splits = [0, ...breaks.sort((x, y) => x - y), 1];
      for (let j = 1; j < splits.length; j += 1) {
        if (splits[j]! - splits[j - 1]! <= EPSILON) continue;
        const from = mix(a, b, splits[j - 1]!), to = mix(a, b, splits[j]!);
        const [x, z] = mix(from, to, 0.5);
        const nx = -dz / length * 1e-6, nz = dx / length * 1e-6;
        const left = groundContainsPoint(polygons, { x: x + nx, z: z + nz });
        const right = groundContainsPoint(polygons, { x: x - nx, z: z - nz });
        if (left === right) continue;
        const key = [from, to].map(p => p.map(n => Math.round(n / EPSILON)).join(',')).sort().join(':');
        edges.set(key, left ? [from, to] : [to, from]);
      }
    }
  }
  return [...edges.values()];
}

function connectedRanges(
  road: Road, roads: readonly Road[], cellSize: number, [from, to]: RoadEdge,
): (readonly [number, number])[] {
  const axis = from[0] === to[0] ? 1 : 0;
  const cross = 1 - axis;
  const face = from[cross]!;
  if (Math.abs(to[cross]! - face) > EPSILON) return [];
  const start = from[axis]!, length = to[axis]! - start;
  const onFace = (end: Road['openings'][number]) =>
    Math.abs(end.from[cross]! - face) < EPSILON && Math.abs(end.to[cross]! - face) < EPSILON;
  const interval = (end: Road['openings'][number]) => {
    const a = (end.from[axis]! - start) / length, b = (end.to[axis]! - start) / length;
    return [Math.min(a, b), Math.max(a, b)] as const;
  };
  return road.openings.filter(onFace).flatMap(opening => {
    const [a, b] = interval(opening);
    return roads.filter(other => other.block !== road.block).flatMap(other => other.openings.flatMap(end => {
      if (end.direction !== oppositeCardinalDirection(opening.direction) || !onFace(end)) return [];
      const [c, d] = interval(end);
      const low = Math.max(0, a, c), high = Math.min(1, b, d);
      if (high - low <= EPSILON) return [];
      const [x, z] = mix(from, to, (low + high) / 2);
      const height = (block: PlacedRoadBlock) => roadHeightOffset(block, cellSize, x * cellSize, z * cellSize);
      return Math.abs(height(road.block) - height(other.block)) < EPSILON ? [[low, high] as const] : [];
    }));
  }).sort(([a], [b]) => a - b);
}

function createShapedSpan(
  road: Road, roads: readonly Road[], cellSize: number, profile: Pick<HeightProfile, 'terrainOffset'>,
): BridgeSpan {
  const { block, polygons } = road;
  const world = ([x, z]: GroundPoint): GroundPoint => [x * cellSize, z * cellSize];
  const deck = (x: number, z: number) => roadHeightOffset(block, cellSize, x, z);
  const bottom = (x: number, z: number) => deck(x, z) - SLAB_DEPTH;
  const faces = polygons.map(polygon => prism(polygon.map(world), bottom, SLAB_DEPTH));
  const { minX, maxX, minY, maxY, minZ, maxZ } = prism(polygons.flat().map(world), bottom, SLAB_DEPTH);
  const slab = { minX, maxX, minY, maxY, minZ, maxZ };
  const edges = outline(polygons);
  const guardrails: BridgePrism[] = [];
  const pillars: BridgeBox[] = [];
  const railWidth = 0.04 * cellSize;
  const half = 0.0375 * cellSize;
  for (const edge of edges) {
    const [a, b] = edge;
    const [x1, z1] = world(a), [x2, z2] = world(b);
    const length = Math.hypot(x2 - x1, z2 - z1);
    const nx = (z1 - z2) / length, nz = (x2 - x1) / length;
    const point = (t: number, inward: number): GroundPoint => [
      x1 + (x2 - x1) * t + nx * inward, z1 + (z2 - z1) * t + nz * inward,
    ];
    let start = 0;
    for (const [low, high] of [...connectedRanges(road, roads, cellSize, edge), [1, 1] as const]) {
      if (low - start > EPSILON) {
        const end = low;
        const exposed = [start, (start + end) / 2, end].some(t => {
          const [x, z] = point(t, 0);
          const [tx, tz] = point(t, -0.002 * cellSize);
          return deck(x, z) - profile.terrainOffset(tx, tz) > PAVEMENT_HEIGHT + EPSILON;
        });
        if (exposed) {
          guardrails.push(prism([point(start, 0), point(end, 0),
            point(end, railWidth), point(start, railWidth)], deck, 0.14));
        }
      }
      start = Math.max(start, high);
    }
    if (length < 0.2 * cellSize) continue;
    for (const t of [0.15, 0.85]) {
      const [x, z] = point(t, 0.09 * cellSize);
      const corners: GroundPolygon = [[x - half, z - half], [x + half, z - half],
        [x + half, z + half], [x - half, z + half]];
      const footprint = corners.map(([cx, cz]) => [cx / cellSize, cz / cellSize] as const);
      if (!footprint.every(([x, z]) => groundContainsPoint(polygons, { x, z }))) continue;
      const minY = Math.min(...corners.map(([x, z]) => profile.terrainOffset(x, z)));
      const maxY = Math.max(...corners.map(([x, z]) => bottom(x, z))) + 0.001;
      if (maxY - minY <= EPSILON) continue;
      if (pillars.some(p => Math.abs(x - (p.minX + p.maxX) / 2) < half * 2
        && Math.abs(z - (p.minZ + p.maxZ) / 2) < half * 2)) continue;
      if (roads.some(other => other !== road && groundPolygonsOverlap([footprint], other.polygons) &&
        roadHeightOffset(other.block, cellSize, x, z) < deck(x, z))) continue;
      pillars.push({ minX: x - half, maxX: x + half, minZ: z - half, maxZ: z + half, minY, maxY });
    }
  }
  return { block, slab, guardrails, pillars, shapedDeck: {
    faces, edges: edges.map(([a, b]) => [world(a), world(b)]),
  } };
}

/** Shared rendered and physical structure for each unsupported deck. */
export function createBridgeSpans(
  blocks: readonly PlacedRoadBlock[], cellSize: number, profile: Pick<HeightProfile, 'terrainOffset'>,
): readonly BridgeSpan[] {
  const roads: Road[] = blocks.flatMap((block) => {
    const surface = getPlacedRoadSurface(block);
    return surface ? [{ block, polygons: surface.polygons, openings: getPlacedRoadOpenings(block) }] : [];
  });
  return roads.flatMap(road => {
    const { block, polygons, openings } = road;
    // The launch piece has its own open-edged mesh, not a suspended street with railings.
    if (getRoadBlockPiece(block.pieceId)?.roadShape === 'jump') return [];
    if (block.slope || getRoadBlockPiece(block.pieceId)?.roadShape !== 'straight') {
      return isSuspendedRoad(block, cellSize, profile) ? [createShapedSpan(road, roads, cellSize, profile)] : [];
    }
    const points = polygons.flat();
    const xs = points.map(([x]) => x * cellSize);
    const zs = points.map(([, z]) => z * cellSize);
    const height = roadHeightOffset(block, cellSize, block.x * cellSize, block.z * cellSize);
    const slab: BridgeBox = {
      minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
      minY: height - SLAB_DEPTH, maxY: height,
    };
    const alongZ = openings.some(({ direction }) => direction === 'north');
    const minAlong = alongZ ? slab.minZ : slab.minX;
    const maxAlong = alongZ ? slab.maxZ : slab.maxX;
    const minAcross = alongZ ? slab.minX : slab.minZ;
    const maxAcross = alongZ ? slab.maxX : slab.maxZ;
    const terrainGap = (along: number, across: number) => height - (alongZ
      ? profile.terrainOffset(across, along)
      : profile.terrainOffset(along, across));
    const alongCenter = (minAlong + maxAlong) / 2;
    const acrossCenter = (minAcross + maxAcross) / 2;
    const insetFromLip = 0.002 * cellSize;
    const leftLipExposed = terrainGap(alongCenter, minAcross - insetFromLip) >= SLAB_DEPTH - EPSILON;
    const rightLipExposed = terrainGap(alongCenter, maxAcross + insetFromLip) >= SLAB_DEPTH - EPSILON;
    // Sample along the sides away from the mouths, where a blend into the
    // neighboring cell can briefly lower the terrain under a ground road.
    const terrainSupported = !leftLipExposed && !rightLipExposed
      && terrainGap(alongCenter, acrossCenter) < HEIGHT_STEP - EPSILON;
    const tileCenter = (alongZ ? block.x : block.z) * cellSize;
    const minBorder = tileCenter - 0.5 * cellSize;
    const maxBorder = tileCenter + 0.5 * cellSize;
    const borderProbe = 1e-6 * cellSize;
    const minBorderGap = terrainGap(alongCenter, minBorder - borderProbe);
    const maxBorderGap = terrainGap(alongCenter, maxBorder + borderProbe);
    // A road along a plateau edge can have level ground between its lip and the wall.
    const plateauSideExposed = (outward: number) => {
      const [border, outsideGap, plateauGap] = outward < 0
        ? [minBorder, minBorderGap, maxBorderGap] : [maxBorder, maxBorderGap, minBorderGap];
      const insideGap = terrainGap(alongCenter, border - outward * borderProbe);
      const drop = outsideGap - insideGap;
      return Math.abs(plateauGap) <= PAVEMENT_HEIGHT && Math.abs(insideGap) <= PAVEMENT_HEIGHT
        && outsideGap >= SLAB_DEPTH - EPSILON
        && drop >= SLAB_DEPTH - EPSILON && drop < CLIFF_STEPS * HEIGHT_STEP - EPSILON;
    };
    const leftExposed = leftLipExposed || (terrainSupported && plateauSideExposed(-1));
    const rightExposed = rightLipExposed || (terrainSupported && plateauSideExposed(1));
    if (terrainSupported && !leftExposed && !rightExposed) return [];
    const box = (low: number, high: number, left: number, right: number, minY: number, maxY: number) => alongZ
      ? { minX: left, maxX: right, minZ: low, maxZ: high, minY, maxY }
      : { minX: low, maxX: high, minZ: left, maxZ: right, minY, maxY };
    const railWidth = 0.04 * cellSize;
    const rail = (low: number, high: number, left: number, right: number) =>
      box(low, high, left, right, height, height + 0.14);
    const guardrails: BridgeBox[] = [];
    if (leftExposed) guardrails.push(rail(minAlong, maxAlong, minAcross, minAcross + railWidth));
    if (rightExposed) guardrails.push(rail(minAlong, maxAlong, maxAcross - railWidth, maxAcross));
    for (const opening of openings) {
      const axis = alongZ ? 0 : 1;
      const face = opening.from[1 - axis]!;
      const connected = roads.some((other) => other.block !== block && other.openings.some((end) => {
        if (end.direction !== oppositeCardinalDirection(opening.direction)
          || Math.abs(end.from[1 - axis]! - face) > EPSILON) return false;
        const low = Math.max(Math.min(opening.from[axis]!, opening.to[axis]!),
          Math.min(end.from[axis]!, end.to[axis]!));
        const high = Math.min(Math.max(opening.from[axis]!, opening.to[axis]!),
          Math.max(end.from[axis]!, end.to[axis]!));
        if (high - low <= EPSILON) return false;
        const center = (low + high) / 2;
        return Math.abs(roadHeightOffset(other.block, cellSize,
          (alongZ ? center : face) * cellSize, (alongZ ? face : center) * cellSize) - height) < EPSILON;
      }));
      const lowEnd = opening.direction === 'north' || opening.direction === 'west';
      const insideMouth = lowEnd ? minAlong + insetFromLip : maxAlong - insetFromLip;
      if (!connected && terrainGap(insideMouth, acrossCenter) >= SLAB_DEPTH - EPSILON) {
        guardrails.push(lowEnd
          ? rail(minAlong, minAlong + railWidth, minAcross, maxAcross)
          : rail(maxAlong - railWidth, maxAlong, minAcross, maxAcross));
      }
    }

    const pillars: BridgeBox[] = [];
    const width = 0.075 * cellSize;
    const inset = 0.04 * cellSize;
    for (const low of [minAlong + inset, maxAlong - inset - width]) {
      for (const left of [minAcross + inset, maxAcross - inset - width]) {
        const top = slab.minY + 0.001;
        const bounds = box(low, low + width, left, left + width, 0, top);
        const corners = [
          [bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ],
          [bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ],
        ] as const;
        const bottom = Math.min(...corners.map(([x, z]) => profile.terrainOffset(x, z)));
        if (top - bottom <= EPSILON) continue;
        const footprint: GroundPolygon = corners.map(([x, z]) => [x / cellSize, z / cellSize]);
        const overlapsRoad = roads.some((other) => other.block !== block
          && (other.block.elevation ?? 0) < (block.elevation ?? 0)
          && groundPolygonsOverlap([footprint], other.polygons));
        if (!overlapsRoad) pillars.push({ ...bounds, minY: bottom });
      }
    }
    return [{ block, slab, guardrails, pillars, ...(terrainSupported && { terrainSupported: true as const }) }];
  });
}
