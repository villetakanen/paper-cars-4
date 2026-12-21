import { GRID_CELL_SIZE, type BlockRotation, type RoadBlockPieceId } from './catalog.js';
import { copyNormalizedBlock, type PlacedRoadBlock } from './grid.js';
import type { CityDefinition, CityMarkers } from './markers.js';
import { copyTerrainTile, type TerrainTile } from './terrain.js';

export const STARTER_CITY_ID = 'starter-city';
export const STARTER_CITY_NAME = 'Paper Harbor Commons';

function block(
  x: number,
  z: number,
  pieceId: RoadBlockPieceId,
  rotation: BlockRotation = 0,
): PlacedRoadBlock {
  if (z === -3) return Object.freeze({ x, z, pieceId, rotation, elevation: 1 });
  if (z === -2 && (x === -3 || x === 0 || x === 3) && pieceId !== 'overhead-lights') {
    return Object.freeze({
      x, z, pieceId, rotation, elevation: 0,
      slope: Object.freeze({ highElevation: 1, uphill: 'north' }),
    });
  }
  return Object.freeze({ x, z, pieceId, rotation });
}

/**
 * A 7×7 city with a dirt bend around the northwest park, a paved market cross street,
 * and a spectator district by the south pit straight. The perimeter and central streets
 * give drivers multiple routes between markers.
 *
 * Start / Finish faces east on the south straight. For an all-road lap, turn up Central
 * Avenue for CP1, then east on Market Street for CP2 on the northeast approach. Follow
 * the perimeter west for CP3, south for CP4, then east again for the finish.
 */
const STARTER_BLOCKS: readonly PlacedRoadBlock[] = Object.freeze([
  // Row z = -3: North Park Boulevard and its dirt bend
  block(-3, -3, 'dirt-path-corner-wide'),
  block(-2, -3, 'dirt-path-straight', 90),
  block(-1, -3, 'grass-road', 90),
  block(0, -3, 'grass-road-junction', 180),
  block(1, -3, 'grass-road', 90),
  block(2, -3, 'grass-road-pedestrian', 90),
  block(3, -3, 'grass-road-corner', 90),

  // Row z = -2: Leave both sides of Central Avenue free for the light gantry posts.
  block(-3, -2, 'dirt-path-straight'),
  block(0, -2, 'grass-road-transition'),
  block(2, -2, 'tree-pine'),
  block(3, -2, 'grass-road-transition'),

  // Row z = -1: Upper Midtown streets, pit bay, & corner building blocks
  block(-3, -1, 'pavement-road', 0),
  block(-2, -1, 'tree-oak-fall'),
  block(-1, -1, 'building-corner-house', 180),
  block(0, -1, 'pavement-road-parking-smooth'),
  block(1, -1, 'building-shopfront', 180),
  block(2, -1, 'rocks-grey', 90),
  block(3, -1, 'pavement-road', 0),

  // Row z = 0: Market Street and the Central Avenue crossing
  block(-3, 0, 'pavement-road-junction', 90),
  block(-2, 0, 'pavement-road', 90),
  block(-1, 0, 'pavement-road-pedestrian', 90),
  block(0, 0, 'pavement-road-crossing', 0),
  block(1, 0, 'pavement-road', 90),
  block(2, 0, 'empty-road'),
  block(3, 0, 'pavement-road-junction', 270),

  // Row z = +1: Lower Midtown avenues & urban building blocks
  block(-3, 1, 'pavement-road', 0),
  block(-2, 1, 'building-shopfront', 270),
  block(-1, 1, 'tree-fat-fall'),
  block(0, 1, 'pavement-road', 0),
  block(1, 1, 'pylon'),
  block(2, 1, 'barrier-white', 90),
  block(3, 1, 'pavement-road', 0),

  // Row z = +2: South straight spectator area and pit-side barriers
  block(-3, 2, 'pavement-road', 0),
  block(-2, 2, 'building-cottage', 270),
  block(-1, 2, 'building-rowhouse', 180),
  block(0, 2, 'pavement-road', 0),
  block(1, 2, 'grand-stand-covered'),
  block(2, 2, 'barrier-red', 90),
  block(3, 2, 'pavement-road', 0),

  // Row z = +3: South Grand Straight, Crosswalk Start/Finish, & Double Pit Bay
  block(-3, 3, 'pavement-road-corner', 270),
  block(-2, 3, 'pavement-road', 90),
  block(-1, 3, 'pavement-road-pedestrian', 90),
  block(0, 3, 'pavement-road-junction', 0),
  block(1, 3, 'pavement-road', 90),
  block(2, 3, 'pavement-road-parkings-smooth', 90),
  block(3, 3, 'pavement-road-corner', 180),

  // The posts occupy ground alongside the road; the beam spans the clear lane.
  block(0, -2, 'overhead-lights'),
]);

const STARTER_MARKERS: CityMarkers = Object.freeze({
  startFinish: Object.freeze({ x: -1, z: 3 }),
  routeCheckpoints: Object.freeze([
    Object.freeze({ x: 0, z: 1 }),
    Object.freeze({ x: 3, z: -1 }),
    Object.freeze({ x: -1, z: -3 }),
    Object.freeze({ x: -3, z: 1 }),
  ]),
  repairSlots: Object.freeze([
    Object.freeze({ x: 2, z: 3 }),
    Object.freeze({ x: 0, z: -1 }),
  ]),
});

function terrainTile(x: number, z: number, north: number, south = north): TerrainTile {
  return Object.freeze({
    x, z,
    corners: Object.freeze({ northwest: north, northeast: north, southeast: south, southwest: south }),
  });
}

const STARTER_TERRAIN: readonly TerrainTile[] = Object.freeze([
  ...Array.from({ length: 11 }, (_, index) => {
    const x = index - 5;
    return [terrainTile(x, -4, 1), terrainTile(x, -3, 1), terrainTile(x, -2, 1, 0)];
  }).flat(),
  ...STARTER_BLOCKS
    .filter(({ pieceId }) => pieceId.startsWith('pavement-road') || pieceId === 'empty-road')
    .map(({ x, z }) => Object.freeze({ ...terrainTile(x, z, 0), paint: 'pavement' as const })),
  // The side of the terrace faces the perimeter road. The approach runs up from the south.
  terrainTile(4, 2, 4),
  terrainTile(5, 2, 4),
  terrainTile(5, 3, 4, 2),
  terrainTile(5, 4, 2, 0),
]);

export const STARTER_CITY: CityDefinition = Object.freeze({
  id: STARTER_CITY_ID,
  name: STARTER_CITY_NAME,
  cellSize: GRID_CELL_SIZE,
  blocks: STARTER_BLOCKS,
  markers: STARTER_MARKERS,
  terrain: STARTER_TERRAIN,
});

/**
 * Produces a fresh deep clone of `STARTER_CITY` for initializing a clean session
 * without mutating the canonical frozen starter fixture.
 */
export function createStarterCity(): CityDefinition {
  return {
    id: STARTER_CITY.id,
    name: STARTER_CITY.name,
    cellSize: STARTER_CITY.cellSize,
    blocks: STARTER_CITY.blocks.map(copyNormalizedBlock),
    terrain: STARTER_TERRAIN.map((tile) => copyTerrainTile(tile, tile.corners, tile.paint)),
    markers: {
      startFinish:
        STARTER_CITY.markers.startFinish === null
          ? null
          : {
              x: STARTER_CITY.markers.startFinish.x,
              z: STARTER_CITY.markers.startFinish.z,
            },
      routeCheckpoints: STARTER_CITY.markers.routeCheckpoints.map((coord) => ({
        x: coord.x,
        z: coord.z,
      })),
      repairSlots: STARTER_CITY.markers.repairSlots.map((coord) => ({
        x: coord.x,
        z: coord.z,
      })),
    },
  };
}
