import type { GroundPolygon } from './catalog.js';
import { getPlacedRoadOpenings, getPlacedRoadSurface, groundPolygonsOverlap } from './footprints.js';
import { oppositeCardinalDirection, type PlacedRoadBlock } from './grid.js';
import { isSuspendedStraight, roadHeightOffset, type HeightProfile } from './profile.js';
import { worldUnits } from './scale.js';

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
  readonly guardrails: readonly BridgeBox[];
  readonly pillars: readonly BridgeBox[];
}

const EPSILON = 1e-8;
const SLAB_DEPTH = worldUnits(1.2);
export const BRIDGE_VEHICLE_CLEARANCE = worldUnits(2);

/** Shared rendered and physical structure for each unsupported straight deck. */
export function createBridgeSpans(
  blocks: readonly PlacedRoadBlock[], cellSize: number, profile: Pick<HeightProfile, 'terrainOffset'>,
): readonly BridgeSpan[] {
  const roads = blocks.flatMap((block) => {
    const surface = getPlacedRoadSurface(block);
    return surface ? [{ block, polygons: surface.polygons, openings: getPlacedRoadOpenings(block) }] : [];
  });
  return roads.flatMap(({ block, polygons, openings }) => {
    if (!isSuspendedStraight(block, cellSize, profile)) return [];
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
    const box = (low: number, high: number, left: number, right: number, minY: number, maxY: number) => alongZ
      ? { minX: left, maxX: right, minZ: low, maxZ: high, minY, maxY }
      : { minX: low, maxX: high, minZ: left, maxZ: right, minY, maxY };
    const railWidth = 0.04 * cellSize;
    const rail = (low: number, high: number, left: number, right: number) =>
      box(low, high, left, right, height, height + 0.14);
    const guardrails = [
      rail(minAlong, maxAlong, minAcross, minAcross + railWidth),
      rail(minAlong, maxAlong, maxAcross - railWidth, maxAcross),
    ];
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
      if (!connected) {
        const lowEnd = opening.direction === 'north' || opening.direction === 'west';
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
    return [{ block, slab, guardrails, pillars }];
  });
}
