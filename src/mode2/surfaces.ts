import { CURB_SURFACE_Y, ROAD_BLOCK_CATALOG, getRoadBlockPiece, type GroundPolygon } from '../city/catalog.js';
import { getPlacedGroundPolygons, getPlacedRoadSurface, groundContainsPoint } from '../city/footprints.js';
import type { PlacedRoadBlock } from '../city/grid.js';

const LAWN_TOP_Y = ROAD_BLOCK_CATALOG['terrain-grass'].bounds.max[1];

export const SURFACES = ['road', 'grass', 'dirt', 'sand', 'pavement'] as const;
export type Surface = typeof SURFACES[number];
export interface GroundSample {
  readonly surface: Surface;
  readonly y: number;
}
export type SampleGround = (x: number, z: number) => GroundSample;
export type HeightOffset = (x: number, z: number) => number;

interface GroundPatch extends GroundSample {
  readonly polygons: readonly GroundPolygon[];
}

function register(
  patches: Map<string, GroundPatch[]>, polygons: readonly GroundPolygon[], sample: GroundSample,
): void {
  for (const polygon of polygons) {
    const xs = polygon.map(([x]) => x);
    const zs = polygon.map(([, z]) => z);
    const patch = { ...sample, polygons: [polygon] };
    for (let x = Math.floor(Math.min(...xs) + 0.5); x <= Math.floor(Math.max(...xs) + 0.5); x += 1) {
      for (let z = Math.floor(Math.min(...zs) + 0.5); z <= Math.floor(Math.max(...zs) + 0.5); z += 1) {
        const key = `${x},${z}`;
        const cell = patches.get(key);
        if (cell) cell.push(patch);
        else patches.set(key, [patch]);
      }
    }
  }
}

/** Cache the placed polygons once. A road face has priority over the underlying verge. */
export function createGroundSampler(
  blocks: readonly PlacedRoadBlock[], cellSize: number, offset?: HeightOffset,
): SampleGround {
  const roads = new Map<string, GroundPatch[]>();
  const verges = new Map<string, GroundPatch[]>();
  const meadow: GroundSample = { surface: 'grass', y: 0 };
  for (const block of blocks) {
    const piece = getRoadBlockPiece(block.pieceId);
    if (!piece) continue;
    const road = getPlacedRoadSurface(block);
    if (road) {
      register(roads, road.polygons, { surface: piece.surface === 'dirt' ? 'dirt' : 'road', y: road.y });
      const surface = piece.verge === 'pavement' ? 'pavement' : 'grass';
      // The underpass bounds include its roof. The paved ground beneath it is at curb height.
      const y = piece.verge === 'pavement' ? CURB_SURFACE_Y
        : piece.verge === 'grass' ? LAWN_TOP_Y
        : piece.bounds.max[1];
      register(verges, getPlacedGroundPolygons(block), { surface, y });
    } else if (piece.id === 'terrain-grass') {
      register(verges, getPlacedGroundPolygons(block), { surface: 'grass', y: LAWN_TOP_Y });
    }
  }
  return (worldX, worldZ) => {
    const point = { x: worldX / cellSize, z: worldZ / cellSize };
    const key = `${Math.floor(point.x + 0.5)},${Math.floor(point.z + 0.5)}`;
    const contains = ({ polygons }: GroundPatch) => groundContainsPoint(polygons, point);
    const sample = roads.get(key)?.find(contains) ?? verges.get(key)?.find(contains) ?? meadow;
    const height = offset?.(worldX, worldZ) ?? 0;
    return height === 0 ? sample : { surface: sample.surface, y: sample.y + height };
  };
}
