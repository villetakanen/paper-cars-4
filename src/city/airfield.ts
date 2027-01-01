import { GRID_CELL_SIZE } from './catalog.js';
import type { GridCoord, PlacedRoadBlock } from './grid.js';
import type { CityDefinition, CityMarkers } from './markers.js';
import type { PlacedMarking } from './markings.js';
import type { TerrainTile } from './terrain.js';

export const AIRFIELD_CITY_NAME = 'Playground Airfield';

const FLAT_ZERO_CORNERS = Object.freeze({
  northwest: 0,
  northeast: 0,
  southeast: 0,
  southwest: 0,
});

/**
 * Outward paint order starting from an empty city's initial 7×7 working grid
 * (`[-3..3] × [-3..3]`). Painting each ring expands the visible working grid
 * margin outward so every subsequent cell is visible before it is clicked.
 */
export const AIRFIELD_PAINT_ORDER: readonly GridCoord[] = Object.freeze([
  // Stage 1: Initial 7×7 working grid (49 cells).
  ...Array.from({ length: 7 }, (_, dz) => dz - 3).flatMap((z) =>
    Array.from({ length: 7 }, (_, dx) => Object.freeze({ x: dx - 3, z })),
  ),
  // Stage 2: Expand to 9×9 (z = -4, z = 4, x = -4, x = 4 — 32 cells).
  ...Array.from({ length: 9 }, (_, dx) => Object.freeze({ x: dx - 4, z: -4 })),
  ...Array.from({ length: 9 }, (_, dx) => Object.freeze({ x: dx - 4, z: 4 })),
  ...Array.from({ length: 7 }, (_, dz) => Object.freeze({ x: -4, z: dz - 3 })),
  ...Array.from({ length: 7 }, (_, dz) => Object.freeze({ x: 4, z: dz - 3 })),
  // Stage 3: North extension rows z = -5 and z = -6 (18 cells).
  ...Array.from({ length: 9 }, (_, dx) => Object.freeze({ x: dx - 4, z: -5 })),
  ...Array.from({ length: 9 }, (_, dx) => Object.freeze({ x: dx - 4, z: -6 })),
]);

const AIRFIELD_TERRAIN: readonly TerrainTile[] = Object.freeze(
  AIRFIELD_PAINT_ORDER.map(({ x, z }) =>
    Object.freeze({
      x,
      z,
      corners: FLAT_ZERO_CORNERS,
      paint: 'asphalt' as const,
    }),
  ),
);

// Single north-south ordinary straight road hosting the sole Start / Finish marker.
const AIRFIELD_BLOCKS: readonly PlacedRoadBlock[] = Object.freeze([
  Object.freeze({ x: 0, z: 3, pieceId: 'road-straight', rotation: 90 }),
]);

const AIRFIELD_MARKERS: CityMarkers = Object.freeze({
  startFinish: Object.freeze({ x: 0, z: 3 }),
  routeCheckpoints: Object.freeze([]),
  repairSlots: Object.freeze([]),
});

// Sightline from Start / Finish (0, 3) heading north (-Z):
// braking stripes -> alternating slalom cues -> broad 4-quarter practice ring centered at (0.5, -3.5).
// West pad x∈[-4..-2] and east pad x∈[2..4], z∈[0..3] stay open for donuts and future expansion.
const AIRFIELD_MARKINGS: readonly PlacedMarking[] = Object.freeze([
  // Braking stripes perpendicular to the northbound launch path.
  Object.freeze({ id: 'solid-line', x: 0, z: 2, rotation: 0, surface: Object.freeze({ kind: 'terrain' as const }) }),
  Object.freeze({ id: 'solid-line', x: 0, z: 1, rotation: 0, surface: Object.freeze({ kind: 'terrain' as const }) }),
  // Alternating slalom cues pointing inward across the lane.
  Object.freeze({ id: 'arrow', x: -1, z: 0, rotation: 90, surface: Object.freeze({ kind: 'terrain' as const }) }),
  Object.freeze({ id: 'arrow', x: 1, z: -1, rotation: 270, surface: Object.freeze({ kind: 'terrain' as const }) }),
  // Continuous ring formed by four 2×2 Quarter circle markings around (0.5, -3.5), radius 1.5 units (24 m).
  Object.freeze({ id: 'quarter-circle', x: 1, z: -5, rotation: 0, surface: Object.freeze({ kind: 'terrain' as const }) }),
  Object.freeze({ id: 'quarter-circle', x: 2, z: -3, rotation: 90, surface: Object.freeze({ kind: 'terrain' as const }) }),
  Object.freeze({ id: 'quarter-circle', x: 0, z: -2, rotation: 180, surface: Object.freeze({ kind: 'terrain' as const }) }),
  Object.freeze({ id: 'quarter-circle', x: -1, z: -4, rotation: 270, surface: Object.freeze({ kind: 'terrain' as const }) }),
]);

export const AIRFIELD_CITY: CityDefinition = Object.freeze({
  id: 'playground-airfield',
  name: AIRFIELD_CITY_NAME,
  cellSize: GRID_CELL_SIZE,
  blocks: AIRFIELD_BLOCKS,
  markers: AIRFIELD_MARKERS,
  terrain: AIRFIELD_TERRAIN,
  markings: AIRFIELD_MARKINGS,
});
