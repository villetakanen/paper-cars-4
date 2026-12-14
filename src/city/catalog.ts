/**
 * Curated modular pieces from Kenney's Road Block Kit (v2.0, CC0-1.0).
 *
 * Coordinate and asset facts verified directly against the vendored GLB v2 binaries:
 * - Right-handed glTF / Three.js axes: +X = East, -X = West, +Y = Up, -Z = North, +Z = South.
 * - Every 1x1 modular tile is centered on the XZ plane with bounds X in [-0.5, +0.5],
 *   Z in [-0.5, +0.5], and base resting on Y = 0 (`GRID_CELL_SIZE = 1` world unit at scale 1).
 * - Recessed drivable asphalt surface sits at `Y = 0.20` (width 0.50, spanning [-0.25, +0.25]);
 *   sidewalk curbs sit at `Y = 0.21`.
 * - Each GLB references `Textures/colormap.png` relative to its own directory, resolved
 *   automatically from `/assets/kenney/road-block-kit/Textures/colormap.png`.
 */

export const GRID_CELL_SIZE = 1;
export const ROAD_SURFACE_Y = 0.2;
export const CURB_SURFACE_Y = 0.21;
export const ROAD_BLOCK_ASSET_BASE_URL = '/assets/kenney/road-block-kit';

export const KENNEY_ROAD_BLOCK_KIT_PROVENANCE = Object.freeze({
  packageName: 'Road Block Kit',
  version: '2.0',
  author: 'Kenney',
  websiteUrl: 'https://www.kenney.nl',
  sourceUrl: 'https://kenney.nl/assets/road-block-kit',
  license: 'CC0-1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  licenseFileUrl: `${ROAD_BLOCK_ASSET_BASE_URL}/License.txt`,
  sharedTextureUrl: `${ROAD_BLOCK_ASSET_BASE_URL}/Textures/colormap.png`,
  unitScale: 1,
  cellSize: GRID_CELL_SIZE,
  upAxis: '+Y',
  northAxis: '-Z',
  eastAxis: '+X',
});

export type CardinalDirection = 'north' | 'east' | 'south' | 'west';

/**
 * Quarter-turn clockwise rotation in degrees when viewed top-down (+Y looking toward -Y):
 * - `0`: unrotated (`yawRadians = 0`)
 * - `90`: 90 deg clockwise (`north -> east`, `yawRadians = -Math.PI / 2`)
 * - `180`: 180 deg (`north -> south`, `yawRadians = -Math.PI`)
 * - `270`: 270 deg clockwise (`north -> west`, `yawRadians = -3 * Math.PI / 2`)
 */
export type BlockRotation = 0 | 90 | 180 | 270;

export const DEFAULT_BLOCK_ROTATION: BlockRotation = 0;

export type RoadBlockCategory = 'road' | 'scenery';

export type DrivableRoadBlockPieceId =
  | 'pavement-road'
  | 'pavement-road-corner'
  | 'pavement-road-junction'
  | 'pavement-road-crossing'
  | 'pavement-road-pedestrian'
  | 'pavement-road-parking'
  | 'pavement-road-parkings'
  | 'grass-road'
  | 'grass-road-corner'
  | 'grass-road-junction'
  | 'grass-road-transition'
  | 'tunnel-open';

export type SceneryBlockPieceId =
  | 'terrain-grass'
  | 'terrain-grass-block'
  | 'terrain-sand-block';

export type RoadBlockPieceId = DrivableRoadBlockPieceId | SceneryBlockPieceId;

export interface BoundingBox3D {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface RoadBlockPieceDefinition {
  readonly id: RoadBlockPieceId;
  readonly label: string;
  readonly category: RoadBlockCategory;
  readonly drivable: boolean;
  readonly modelUrl: string;
  readonly textureUrl: string;
  /** Cardinal edges with open drivable road channels at unrotated `rotation = 0`. */
  readonly connections: readonly CardinalDirection[];
  /** Native GLB mesh bounding box in model-space units (`scale = 1`). */
  readonly bounds: BoundingBox3D;
}

export const CARDINAL_DIRECTIONS: readonly CardinalDirection[] = Object.freeze([
  'north',
  'east',
  'south',
  'west',
]);

export const BLOCK_ROTATIONS: readonly BlockRotation[] = Object.freeze([0, 90, 180, 270]);

function definePiece(
  id: RoadBlockPieceId,
  label: string,
  category: RoadBlockCategory,
  connections: readonly CardinalDirection[],
  maxY: number,
): RoadBlockPieceDefinition {
  const bounds: BoundingBox3D = Object.freeze({
    min: Object.freeze([-0.5, 0, -0.5] as const),
    max: Object.freeze([0.5, maxY, 0.5] as const),
  });
  return Object.freeze({
    id,
    label,
    category,
    drivable: category === 'road',
    modelUrl: `${ROAD_BLOCK_ASSET_BASE_URL}/${id}.glb`,
    textureUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sharedTextureUrl,
    connections: Object.freeze([...connections]),
    bounds,
  });
}

export const ROAD_BLOCK_CATALOG: Readonly<Record<RoadBlockPieceId, RoadBlockPieceDefinition>> =
  Object.freeze({
    'pavement-road': definePiece('pavement-road', 'Urban Straight Road', 'road', ['north', 'south'], 0.21),
    'pavement-road-corner': definePiece(
      'pavement-road-corner',
      'Urban Road Corner',
      'road',
      ['east', 'south'],
      0.21,
    ),
    'pavement-road-junction': definePiece(
      'pavement-road-junction',
      'Urban T-Junction',
      'road',
      ['north', 'east', 'west'],
      0.21,
    ),
    'pavement-road-crossing': definePiece(
      'pavement-road-crossing',
      'Urban 4-Way Intersection',
      'road',
      ['north', 'east', 'south', 'west'],
      0.21,
    ),
    'pavement-road-pedestrian': definePiece(
      'pavement-road-pedestrian',
      'Urban Crosswalk Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'pavement-road-parking': definePiece(
      'pavement-road-parking',
      'Urban Pit Bay Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'pavement-road-parkings': definePiece(
      'pavement-road-parkings',
      'Urban Double Pit Bay Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'grass-road': definePiece('grass-road', 'Parkside Straight Road', 'road', ['north', 'south'], 0.21),
    'grass-road-corner': definePiece(
      'grass-road-corner',
      'Parkside Road Corner',
      'road',
      ['east', 'south'],
      0.21,
    ),
    'grass-road-junction': definePiece(
      'grass-road-junction',
      'Parkside T-Junction',
      'road',
      ['north', 'east', 'west'],
      0.21,
    ),
    'grass-road-transition': definePiece(
      'grass-road-transition',
      'Park-to-Urban Transition Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'tunnel-open': definePiece(
      'tunnel-open',
      'Covered Arcade Underpass',
      'road',
      ['east', 'west'],
      0.55,
    ),
    'terrain-grass': definePiece('terrain-grass', 'Park Lawn Tile', 'scenery', [], 0.1833),
    'terrain-grass-block': definePiece(
      'terrain-grass-block',
      'Raised Park Terrace Block',
      'scenery',
      [],
      0.55,
    ),
    'terrain-sand-block': definePiece(
      'terrain-sand-block',
      'Miniature Urban Building Block',
      'scenery',
      [],
      0.55,
    ),
  });

export const ROAD_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  Object.values(ROAD_BLOCK_CATALOG),
);

export const DRIVABLE_ROAD_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  ROAD_BLOCK_PIECES.filter((piece) => piece.drivable),
);

export function isRoadBlockPieceId(value: string): value is RoadBlockPieceId {
  return Object.prototype.hasOwnProperty.call(ROAD_BLOCK_CATALOG, value);
}

export function getRoadBlockPiece(pieceId: string): RoadBlockPieceDefinition | undefined {
  return isRoadBlockPieceId(pieceId) ? ROAD_BLOCK_CATALOG[pieceId] : undefined;
}

export function isDrivableRoadBlockPieceId(value: string): value is DrivableRoadBlockPieceId {
  const piece = getRoadBlockPiece(value);
  return Boolean(piece?.drivable);
}
