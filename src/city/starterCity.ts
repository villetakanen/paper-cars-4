import { GRID_CELL_SIZE, type BlockRotation, type CardinalDirection, type RoadBlockPieceId } from './catalog.js';
import { copyNormalizedBlock, type PlacedRoadBlock } from './grid.js';
import { cloneNormalizedMarkers, type CityDefinition, type CityMarkers } from './markers.js';
import type { SceneryCell } from './scenery.js';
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

// From the pit straight, cross Market Street and follow the upper boulevard
// west to the bridge. The descent doubles back through the cut under the span.
// The lower village also connects directly to the pits by the orchard road.
const STARTER_BLOCKS: readonly PlacedRoadBlock[] = Object.freeze([
  // Civic ridge. Keep gaps in the skyline across the three uphill approaches.
  block(-3, -4, 'tree-pine'),
  block(-2, -4, 'building-cottage', 180),
  block(-1, -4, 'tree-detailed-fall'),
  block(0, -4, 'building-fire', 180),
  block(1, -4, 'tree-oak-fall'),
  block(2, -4, 'building-rowhouse', 180),
  block(3, -4, 'tree-pine'),

  // Row z = -3: North Park Boulevard
  block(-3, -3, 'road-intersection'),
  block(-2, -3, 'road-straight'),
  block(-1, -3, 'road-straight'),
  block(0, -3, 'road-intersection'),
  block(1, -3, 'road-straight'),
  block(2, -3, 'road-crossing'),
  block(3, -3, 'road-bend'),

  // Row z = -2: Leave both sides of Central Avenue free for the light gantry posts.
  block(-3, -2, 'road-straight', 90),
  block(0, -2, 'road-straight', 90),
  block(2, -2, 'tree-pine'),
  block(3, -2, 'road-straight', 90),

  // Row z = -1: Upper Midtown streets, pit bay, & corner building blocks
  block(-3, -1, 'road-straight', 90),
  block(-2, -1, 'tree-oak-fall'),
  block(-1, -1, 'building-rowhouse', 90),
  block(0, -1, 'road-straight', 90),
  block(1, -1, 'building-shopfront', 180),
  block(2, -1, 'building-shopfront', 90),
  block(3, -1, 'road-straight', 90),

  // Row z = 0: Market Street and the Central Avenue crossing
  block(-3, 0, 'road-crossroad'),
  block(-2, 0, 'road-straight'),
  block(-1, 0, 'road-crossing'),
  block(0, 0, 'road-crossroad'),
  block(1, 0, 'road-straight'),
  block(2, 0, 'road-straight'),
  block(3, 0, 'road-crossroad'),
  // Optional eastbound stunt run, separate from the checkpoint route.
  block(4, 0, 'road-straight'),
  block(5, 0, 'road-launch-ramp', 270),

  // Row z = +1: Lower Midtown avenues & urban building blocks
  block(-3, 1, 'road-straight', 90),
  block(-2, 1, 'building-shopfront'),
  block(-1, 1, 'tree-fat-fall'),
  block(0, 1, 'road-straight', 90),
  block(1, 1, 'pylon'),
  block(2, 1, 'barrier-white', 90),
  block(3, 1, 'road-straight', 90),

  // Row z = +2: South straight spectator area and pit-side barriers
  block(-3, 2, 'road-straight', 90),
  block(-2, 2, 'building-corner-house', 180),
  block(-1, 2, 'grand-stand-covered'),
  block(0, 2, 'road-straight', 90),
  block(1, 2, 'building-workshop', 180),
  block(2, 2, 'barrier-red', 90),
  block(3, 2, 'road-straight', 90),

  // Row z = +3: South Grand Straight, Start/Finish and repair slot
  block(-3, 3, 'road-intersection', 180),
  block(-2, 3, 'road-straight'),
  block(-1, 3, 'road-straight'),
  block(0, 3, 'road-intersection', 180),
  block(1, 3, 'road-straight'),
  block(2, 3, 'road-straight'),
  block(3, 3, 'road-bend', 90),

  // Opposite the grandstand, a low terminal keeps the pit straight open.
  block(-2, 4, 'tree-pine'),
  block(-1, 4, 'rocks-grey'),
  block(0, 4, 'building-terminal'),
  block(1, 4, 'tree-detailed-fall'),
  block(2, 4, 'building-shopfront'),
  block(3, 4, 'tree-pine'),

  // The posts occupy ground alongside the road; the beam spans the clear lane.
  block(0, -2, 'overhead-lights'),
]);

function westRoad(
  x: number,
  z: number,
  elevation: number,
  rotation: BlockRotation = 90,
  pieceId: RoadBlockPieceId = 'road-straight',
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
  const rotation = uphill === 'east' || uphill === 'west' ? 0 : 90;
  return Object.freeze({ ...westRoad(x, z, low, rotation), slope: Object.freeze({ highElevation, uphill }) });
}

const WEST_LOOP: readonly PlacedRoadBlock[] = Object.freeze([
  // Market Street continues west under the bridge and around the valley floor.
  westRoad(-4, 0, 0, 0),
  westRamp(-5, 0, 0, 1, 'west'),
  westRamp(-6, 0, 1, 3, 'west'),
  ...[-7, -8, -9, -10].map((x) => westRoad(x, 0, 3, 0)),
  // One level sweep links the underpass to the western straight.
  westRoad(-12, 1, 3, 270, 'road-curve'),
  ...[2, 3].map((z) => westRoad(-12, z, 3)),
  westRoad(-11, 5, 3, 180, 'road-curve'),
  westRoad(-10, 5, 3, 0),
  westRoad(-9, 5, 3, 180, 'road-intersection'),

  // Orchard Road descends to the west end of the start straight.
  westRamp(-8, 5, 2, 3, 'west'),
  westRamp(-7, 5, 0, 2, 'west'),
  westRoad(-6, 5, 0, 90, 'road-bend'),
  westRoad(-6, 4, 0),
  westRoad(-6, 3, 0, 270, 'road-bend'),
  westRoad(-5, 3, 0, 0, 'road-crossing'),
  westRoad(-4, 3, 0, 0),

  // The upper leg climbs round the north end, spans the valley, then returns down.
  westRoad(-4, -3, 1, 0),
  westRamp(-5, -3, 1, 3, 'west'),
  westRamp(-6, -3, 3, 5, 'west'),
  westRamp(-7, -3, 5, 7, 'west'),
  westRoad(-8, -3, 7, 0),
  westRoad(-9, -3, 7, 270, 'road-bend'),
  ...[-2, -1, 0, 1, 2].map((z) => westRoad(-9, z, 7)),
  westRamp(-9, 3, 5, 7, 'north'),
  westRamp(-9, 4, 3, 5, 'north'),
]);

// Landmarks and frontages on the valley floor, with a rocky bank at the cut.
const WEST_SCENERY: readonly PlacedRoadBlock[] = Object.freeze([
  block(-4, -1, 'building-works', 180),
  block(-4, 1, 'building-cottage'),
  block(-4, 2, 'building-cottage', 180),
  block(-5, 2, 'building-shopfront', 180),
  block(-5, 4, 'building-corner-house'),
  block(-4, 4, 'building-rowhouse'),
  block(-3, 4, 'tree-detailed-fall'),
  block(-7, -1, 'building-signal', 180),
  block(-7, 1, 'building-pump'),
  block(-13, 0, 'rocks-grey'),
  block(-11, 3, 'stone-large-a', 90),
  block(-2, -2, 'tree-default-fall'),
  block(4, 2, 'building-water', 270),
  block(5, 2, 'tree-detailed-fall'),
  block(5, 3, 'rocks-grey'),
]);

// Northwest to southeast, from (−17, −8). W is Woodland, I is Industrial.
// The woodland follows the ridge into the meadow and onto the inside bank.
// Industrial land follows the works and pumping station, with room for
// warehouses and service yards on the level ground south of Orchard Road.
const STARTER_SCENERY: readonly SceneryCell[] = Object.freeze([
  '..WWWW........', // −8
  '.WWWWWWW......',
  'WWWWWWWWW.....',
  '.WWWWWWWWWW...',
  'WWWWWWWWWWW...',
  'WWWWWWWW......',
  '.WWWWWWW.IIIII',
  'WWWWWWW..IIIII',
  'WWWWW.........', // 0
  '.WWWW....III..',
  '.WWWW.WW.III..',
  'WWWWW.WW.II...',
  '.WWWW..W.II...',
  '..WWW.........',
  '..WWWWW.IIII..',
  '...WWWW.IIII..',
  '....WW...III..', // 8
].flatMap((row, dz) => [...row].flatMap((mark, dx): SceneryCell[] =>
  mark === '.' ? [] : [Object.freeze({
    x: dx - 17, z: dz - 8, use: mark === 'W' ? 'woodland' : 'industrial',
  })],
)));
const STARTER_SCENERY_SEED = 37;

const STARTER_MARKERS: CityMarkers = Object.freeze({
  startFinish: Object.freeze({ x: -1, z: 3 }),
  routeCheckpoints: Object.freeze([
    Object.freeze({ x: 0, z: 1 }),
    Object.freeze({ x: 3, z: -1 }),
    Object.freeze({ x: -8, z: -3 }),
    Object.freeze({ x: -10, z: 0 }),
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
const abutment = [1, 3, 3, 3, 7, 7, 3, 3, 0, 0, 0];
const orchard = [1, 3, 3, 3, 7, 7, 2, 0, 0, 0, 0];
const southDescent = [1, 3, 3, 3, 5, 5, 2, 0, 0, 0, 0];
const lowerReturn = [1, 3, 3, 3, 3, 3, 2, 0, 0, 0, 0];
const westTerrainRows = [
  [[0, 1, 2, 3, 3, 3, 3, 3, 2, 1, 1], northApproach],
  [northApproach, northApproach],
  [northApproach, abutment],
  [valley, valley],
  [valley, valley],
  [valley, [1, 3, 3, 3, 3, 3, 3, 3, 0, 0, 0]],
  [abutment, orchard],
  [orchard, southDescent],
  [southDescent, lowerReturn],
  [lowerReturn, lowerReturn],
  [lowerReturn, [0, 1, 2, 2, 2, 2, 1, 0, 0, 0, 0]],
] as const;

// The high northwest shoulder crosses the arc, leaving both mouths at step 3.
// Erasing the bend exposes the original slope.
const WEST_RIDGE = [
  terrainTile(-13, -2, 4, 8), terrainTile(-12, -2, 5, 9), terrainTile(-11, -2, 4, 7),
  terrainTile(-13, -1, 8, 16), terrainTile(-12, -1, 9, 18), terrainTile(-11, -1, 7, 13),
  terrainTile(-13, 0, 16, 15),
  Object.freeze({ x: -12, z: 0, corners: Object.freeze({ northwest: 18, northeast: 13, southwest: 15, southeast: 3 }) }),
  terrainTile(-13, 1, 15, 11), terrainTile(-13, 2, 11, 7), terrainTile(-13, 3, 7, 3),
];

const WEST_TERRAIN: readonly TerrainTile[] = westTerrainRows.flatMap(([north, south], row) =>
  Array.from({ length: 10 }, (_, column) => {
    const x = column - 13;
    const z = row - 4;
    const ridge = WEST_RIDGE.find(tile => tile.x === x && tile.z === z);
    if (ridge) return ridge;
    // Continue the pavement through both mouths of each multi-cell bend.
    const approach = (x === -11 && z === 0) || (x === -12 && (z === 4 || z === 5));
    const road = approach || WEST_LOOP.some((block) =>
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

// Commercial forecourts meet the street. Leave the hillside houses in grass.
const starterBlocks = Object.freeze([...STARTER_BLOCKS, ...WEST_LOOP, ...WEST_SCENERY]);
const forecourts = starterBlocks.filter(({ pieceId }) =>
  pieceId.startsWith('building-') && pieceId !== 'building-cottage' && pieceId !== 'building-water');
const authoredTerrain: readonly TerrainTile[] = [
  ...Array.from({ length: 9 }, (_, index) => {
    const x = index - 3;
    return [terrainTile(x, -5, 0, 1), terrainTile(x, -4, 1), terrainTile(x, -3, 1), terrainTile(x, -2, 1, 0)];
  }).flat(),
  ...STARTER_BLOCKS
    .filter(({ pieceId, z }) => z >= -1 && pieceId.startsWith('road-'))
    .map(({ x, z }) => Object.freeze({ ...terrainTile(x, z, 0), paint: 'pavement' as const })),
  // One unpaved tile beyond the launch lip, then a flat paved landing and runout.
  ...[8, 9, 10].map(x => Object.freeze({ ...terrainTile(x, 0, 0), paint: 'pavement' as const })),
  // The side of the terrace faces the perimeter road. The approach runs up from the south.
  terrainTile(4, 1, 0, 4),
  terrainTile(5, 1, 0, 4),
  terrainTile(4, 2, 4),
  terrainTile(4, 3, 4, 2),
  terrainTile(4, 4, 2, 0),
  terrainTile(5, 2, 4),
  terrainTile(5, 3, 4, 2),
  terrainTile(5, 4, 2, 0),
  ...WEST_TERRAIN,
];
const STARTER_TERRAIN: readonly TerrainTile[] = Object.freeze([
  ...authoredTerrain.filter(tile => !forecourts.some(lot => lot.x === tile.x && lot.z === tile.z)),
  ...forecourts.map(({ x, z }) => Object.freeze({
    ...(authoredTerrain.find(tile => tile.x === x && tile.z === z) ?? terrainTile(x, z, 0)),
    paint: 'pavement' as const,
  })),
]);

export const STARTER_CITY: CityDefinition = Object.freeze({
  id: STARTER_CITY_ID,
  name: STARTER_CITY_NAME,
  cellSize: GRID_CELL_SIZE,
  blocks: starterBlocks,
  markers: STARTER_MARKERS,
  terrain: STARTER_TERRAIN,
  scenery: STARTER_SCENERY,
  scenerySeed: STARTER_SCENERY_SEED,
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
    scenery: STARTER_SCENERY.map((cell) => ({ ...cell })),
    scenerySeed: STARTER_SCENERY_SEED,
    markers: cloneNormalizedMarkers(STARTER_CITY.markers),
  };
}
