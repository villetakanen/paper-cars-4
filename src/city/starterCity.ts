import { GRID_CELL_SIZE, type BlockRotation, type RoadBlockPieceId } from './catalog.js';
import type { PlacedRoadBlock } from './grid.js';
import type { CityDefinition, CityMarkers } from './markers.js';

export const STARTER_CITY_ID = 'starter-city';
export const STARTER_CITY_NAME = 'Paper Harbor Commons';

function block(
  x: number,
  z: number,
  pieceId: RoadBlockPieceId,
  rotation: BlockRotation = 0,
): PlacedRoadBlock {
  return Object.freeze({ x, z, pieceId, rotation });
}

/**
 * 7x7 tabletop miniature city centered at world origin (x in [-3..3], z in [-3..3]):
 *
 *   z\x   -3     -2     -1      0     +1     +2     +3
 *   -3   ┌──────═══════[CP2]═══╦═══════════════════┐   North Park Boulevard (grass-road)
 *   -2   ║     (park)  [knoll] ║     (park)  [knoll]║   Park-to-Urban transitions
 *   -1   ║     (park)  [bldg] [PIT2] [bldg]  (park)[CP3] Upper Midtown
 *    0   ╠═════════════[xwalk]═╬═════════════[tunl]╣   Midtown Cross Street + Central 4-way
 *   +1  [CP1]  [bldg]  (park) [CP4]  [bldg]  [bldg]║   Lower Midtown
 *   +2   ║     [bldg]  [bldg]  ║     (park)  [bldg]║   Downtown South
 *   +3   └═════════════[S/F]═══╩═════════════[PIT1]┘   South Grand Straight & Pit Lane
 *
 * Every race marker occupies a distinct drivable road cell, and multiple open-city routes
 * connect each ordered checkpoint (outer boulevard vs central avenue vs tunnel shortcut).
 */
const STARTER_BLOCKS: readonly PlacedRoadBlock[] = Object.freeze([
  // Row z = -3: North Park Boulevard
  block(-3, -3, 'grass-road-corner', 0),
  block(-2, -3, 'grass-road', 90),
  block(-1, -3, 'grass-road', 90),
  block(0, -3, 'grass-road-junction', 180),
  block(1, -3, 'grass-road', 90),
  block(2, -3, 'grass-road', 90),
  block(3, -3, 'grass-road-corner', 90),

  // Row z = -2: Parkside transitions & northern park blocks
  block(-3, -2, 'grass-road-transition', 0),
  block(-2, -2, 'terrain-grass', 0),
  block(-1, -2, 'terrain-grass-block', 0),
  block(0, -2, 'grass-road-transition', 0),
  block(1, -2, 'terrain-grass', 0),
  block(2, -2, 'terrain-grass-block', 0),
  block(3, -2, 'grass-road-transition', 0),

  // Row z = -1: Upper Midtown streets, pit bay, & corner building blocks
  block(-3, -1, 'pavement-road', 0),
  block(-2, -1, 'terrain-grass', 0),
  block(-1, -1, 'building-corner-house', 180),
  block(0, -1, 'pavement-road-parking', 0),
  block(1, -1, 'building-shopfront', 180),
  block(2, -1, 'terrain-grass', 0),
  block(3, -1, 'pavement-road', 0),

  // Row z = 0: Midtown Cross Street, Central 4-Way Intersection, & Covered Arcade Tunnel
  block(-3, 0, 'pavement-road-junction', 90),
  block(-2, 0, 'pavement-road', 90),
  block(-1, 0, 'pavement-road-pedestrian', 90),
  block(0, 0, 'pavement-road-crossing', 0),
  block(1, 0, 'pavement-road', 90),
  block(2, 0, 'tunnel-open', 0),
  block(3, 0, 'pavement-road-junction', 270),

  // Row z = +1: Lower Midtown avenues & urban building blocks
  block(-3, 1, 'pavement-road', 0),
  block(-2, 1, 'building-shopfront', 270),
  block(-1, 1, 'terrain-grass', 0),
  block(0, 1, 'pavement-road', 0),
  block(1, 1, 'building-rowhouse', 0),
  block(2, 1, 'building-corner-house', 90),
  block(3, 1, 'pavement-road', 0),

  // Row z = +2: Downtown South avenues & urban building blocks
  block(-3, 2, 'pavement-road', 0),
  block(-2, 2, 'building-cottage', 270),
  block(-1, 2, 'building-rowhouse', 180),
  block(0, 2, 'pavement-road', 0),
  block(1, 2, 'terrain-grass', 0),
  block(2, 2, 'building-shopfront', 180),
  block(3, 2, 'pavement-road', 0),

  // Row z = +3: South Grand Straight, Crosswalk Start/Finish, & Double Pit Bay
  block(-3, 3, 'pavement-road-corner', 270),
  block(-2, 3, 'pavement-road', 90),
  block(-1, 3, 'pavement-road-pedestrian', 90),
  block(0, 3, 'pavement-road-junction', 0),
  block(1, 3, 'pavement-road', 90),
  block(2, 3, 'pavement-road-parkings', 90),
  block(3, 3, 'pavement-road-corner', 180),
]);

const STARTER_MARKERS: CityMarkers = Object.freeze({
  startFinish: Object.freeze({ x: -1, z: 3 }),
  routeCheckpoints: Object.freeze([
    Object.freeze({ x: -3, z: 1 }),
    Object.freeze({ x: -1, z: -3 }),
    Object.freeze({ x: 3, z: -1 }),
    Object.freeze({ x: 0, z: 1 }),
  ]),
  repairSlots: Object.freeze([
    Object.freeze({ x: 2, z: 3 }),
    Object.freeze({ x: 0, z: -1 }),
  ]),
});

export const STARTER_CITY: CityDefinition = Object.freeze({
  id: STARTER_CITY_ID,
  name: STARTER_CITY_NAME,
  cellSize: GRID_CELL_SIZE,
  blocks: STARTER_BLOCKS,
  markers: STARTER_MARKERS,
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
    blocks: STARTER_CITY.blocks.map((placed) => ({
      x: placed.x,
      z: placed.z,
      pieceId: placed.pieceId,
      rotation: placed.rotation,
    })),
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
