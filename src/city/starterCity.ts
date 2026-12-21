import { GRID_CELL_SIZE, type BlockRotation, type CardinalDirection, type RoadBlockPieceId } from './catalog.js';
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
 * The original streets surround the northwest park and the south pit straight.
 * A loop to the west crosses itself at separate road heights.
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
  block(-3, -1, 'pavement-road-junction', 270),
  block(-2, -1, 'tree-oak-fall'),
  block(-1, -1, 'building-corner-house', 180),
  block(0, -1, 'pavement-road-parking-smooth'),
  block(1, -1, 'building-shopfront', 180),
  block(2, -1, 'rocks-grey', 90),
  block(3, -1, 'pavement-road', 0),

  // Row z = 0: Market Street and the Central Avenue crossing
  block(-3, 0, 'pavement-road-crossing'),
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

function westRoad(
  x: number,
  z: number,
  elevation: number,
  rotation: BlockRotation = 0,
  pieceId: RoadBlockPieceId = 'pavement-road',
): PlacedRoadBlock {
  return Object.freeze({ x, z, pieceId, rotation, elevation });
}

function westRamp(
  x: number,
  z: number,
  low: number,
  highElevation: number,
  uphill: CardinalDirection,
): PlacedRoadBlock {
  const rotation = uphill === 'east' || uphill === 'west' ? 90 : 0;
  return Object.freeze({ ...westRoad(x, z, low, rotation), slope: Object.freeze({ highElevation, uphill }) });
}

const WEST_LOOP: readonly PlacedRoadBlock[] = Object.freeze([
  // Market Street continues west under the bridge and around the valley floor.
  westRoad(-4, 0, 0, 90),
  westRamp(-5, 0, 0, 1, 'west'),
  westRamp(-6, 0, 1, 3, 'west'),
  ...[-7, -8, -9, -10, -11].map((x) => westRoad(x, 0, 3, 90)),
  westRoad(-12, 0, 3, 0, 'pavement-road-corner'),
  ...[1, 2, 3, 4].map((z) => westRoad(-12, z, 3)),
  westRoad(-12, 5, 3, 270, 'pavement-road-corner'),
  westRoad(-11, 5, 3, 90),
  westRoad(-10, 5, 3, 90),
  westRoad(-9, 5, 3, 180, 'pavement-road-corner'),

  // The upper leg climbs round the north end, spans the valley, then returns down.
  westRoad(-4, -1, 0, 270, 'pavement-road-corner'),
  westRamp(-4, -2, 0, 1, 'north'),
  westRoad(-4, -3, 1, 90, 'pavement-road-corner'),
  westRamp(-5, -3, 1, 3, 'west'),
  westRamp(-6, -3, 3, 5, 'west'),
  westRamp(-7, -3, 5, 7, 'west'),
  westRoad(-8, -3, 7, 90),
  westRoad(-9, -3, 7, 0, 'pavement-road-corner'),
  ...[-2, -1, 0, 1, 2].map((z) => westRoad(-9, z, 7)),
  westRamp(-9, 3, 5, 7, 'north'),
  westRamp(-9, 4, 3, 5, 'north'),
]);

const WEST_SCENERY: readonly PlacedRoadBlock[] = Object.freeze([
  block(-12, -2, 'tree-oak-fall'),
  block(-11, 3, 'stone-large-a', 90),
  block(-7, 3, 'tree-fat-fall'),
  block(-5, 5, 'tree-pine'),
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

// Heights at successive vertices from x = -13.5 through -3.5. Separate rows
// at the two span ends give each abutment its own edge above the valley floor.
const valley = [1, 3, 3, 3, 3, 3, 3, 3, 1, 0, 0];
const northApproach = [1, 3, 3, 5, 7, 7, 7, 5, 3, 1, 1];
const abutment = [1, 3, 3, 3, 7, 7, 3, 2, 1, 0, 0];
const southDescent = [1, 3, 3, 3, 5, 5, 3, 2, 1, 0, 0];
const lowerReturn = [1, 3, 3, 3, 3, 3, 2, 1, 0, 0, 0];
const westTerrainRows = [
  [[0, 1, 2, 3, 3, 3, 3, 3, 2, 1, 1], northApproach],
  [northApproach, northApproach],
  [northApproach, abutment],
  [valley, valley],
  [valley, valley],
  [valley, valley],
  [abutment, abutment],
  [abutment, southDescent],
  [southDescent, lowerReturn],
  [lowerReturn, lowerReturn],
  [lowerReturn, [0, 1, 2, 2, 2, 2, 1, 0, 0, 0, 0]],
] as const;

const WEST_TERRAIN: readonly TerrainTile[] = westTerrainRows.flatMap(([north, south], row) =>
  Array.from({ length: 10 }, (_, column) => {
    const x = column - 13;
    const z = row - 4;
    const road = WEST_LOOP.some((block) =>
      block.x === x && block.z === z && !(x === -9 && block.elevation === 7 && Math.abs(z) <= 1));
    return Object.freeze({
      x,
      z,
      corners: Object.freeze({
        northwest: north[column]!,
        northeast: north[column + 1]!,
        southeast: south[column + 1]!,
        southwest: south[column]!,
      }),
      ...(road ? { paint: 'pavement' as const } : {}),
    });
  }),
);

const STARTER_TERRAIN: readonly TerrainTile[] = Object.freeze([
  ...Array.from({ length: 9 }, (_, index) => {
    const x = index - 3;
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
  ...WEST_TERRAIN,
]);

export const STARTER_CITY: CityDefinition = Object.freeze({
  id: STARTER_CITY_ID,
  name: STARTER_CITY_NAME,
  cellSize: GRID_CELL_SIZE,
  blocks: Object.freeze([...STARTER_BLOCKS, ...WEST_LOOP, ...WEST_SCENERY]),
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
