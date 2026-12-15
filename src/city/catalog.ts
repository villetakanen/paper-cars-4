/**
 * Curated modular city pieces across Kenney's CC0-1.0 3D asset kits:
 * - Road Block Kit (v2.0): drivable street tiles (`category: 'road'`) and terrain blocks (`category: 'scenery'`)
 * - City Kit Suburban (v2.0): suburban houses (`category: 'building'`)
 * - Nature Kit (v2.1): autumn broadleaf & conical trees (`category: 'scenery'`)
 *
 * Coordinate, bounds, and ground-seating conventions verified directly against the vendored GLB v2 binaries:
 * - Right-handed glTF / Three.js axes: +X = East, -X = West, +Y = Up, -Z = North, +Z = South.
 * - `GRID_CELL_SIZE = 1` world unit at `scale = 1`.
 * - Recessed drivable asphalt surface on road tiles sits at `Y = 0.20` (width 0.50, spanning [-0.25, +0.25]);
 *   sidewalk curbs sit at `Y = 0.21`.
 * - `bounds` always reports the raw glTF scene-space bounding box in native model units (`scale = 1`,
 *   including glTF node transforms, *before* applying `groundOffsetY`):
 *   - Road Block Kit and City Kit Suburban meshes already rest flush on `Y = 0` (`bounds.min[1] === 0`),
 *     so `groundOffsetY` is omitted (`undefined`, equivalent to `0`).
 *   - Nature Kit tree GLBs carry a `Y = -0.05` local child-node translation (`bounds.min[1] === -0.05`)
 *     and specify `groundOffsetY: 0.05`; renderers add `(piece.groundOffsetY ?? 0) * scale` to world Y
 *     so the seated world-space Y span becomes
 *     `[bounds.min[1] + (groundOffsetY ?? 0), bounds.max[1] + (groundOffsetY ?? 0)]` with base at `Y = 0`.
 * - `textureUrl` is the root-relative shared `Textures/colormap.png` URL for textured kits
 *   (Road Block Kit and City Kit Suburban), or `null` for untextured PBR sRGB-baseColor assets (Nature Kit).
 */

export const GRID_CELL_SIZE = 1;
export const ROAD_SURFACE_Y = 0.2;
export const CURB_SURFACE_Y = 0.21;
export const ROAD_BLOCK_ASSET_BASE_URL = '/assets/kenney/road-block-kit';
export const CITY_KIT_SUBURBAN_ASSET_BASE_URL = '/assets/kenney/city-kit-suburban';
export const NATURE_KIT_ASSET_BASE_URL = '/assets/kenney/nature-kit';
export const NATURE_KIT_GROUND_OFFSET_Y = 0.05;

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

const SUBURBAN_SHARED_TEXTURE_URL = `${CITY_KIT_SUBURBAN_ASSET_BASE_URL}/Textures/colormap.png`;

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

export type RoadBlockCategory = 'road' | 'building' | 'scenery';

export const ROAD_BLOCK_CATEGORIES: readonly RoadBlockCategory[] = Object.freeze([
  'road',
  'building',
  'scenery',
]);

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

export type BuildingBlockPieceId =
  | 'building-type-a'
  | 'building-type-c'
  | 'building-type-h'
  | 'building-type-i';

export type TerrainBlockPieceId =
  | 'terrain-grass'
  | 'terrain-grass-block'
  | 'terrain-sand-block';

export type AutumnTreeBlockPieceId =
  | 'tree-oak-fall'
  | 'tree-detailed-fall'
  | 'tree-default-fall'
  | 'tree-fat-fall'
  | 'tree-simple-fall'
  | 'tree-small-fall'
  | 'tree-tall-fall'
  | 'tree-cone-fall';

export type SceneryBlockPieceId = TerrainBlockPieceId | AutumnTreeBlockPieceId;

export type RoadBlockPieceId =
  | DrivableRoadBlockPieceId
  | BuildingBlockPieceId
  | SceneryBlockPieceId;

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
  /**
   * Shared external colormap URL when the GLB references `Textures/colormap.png`,
   * or `null` for untextured / self-contained PBR assets (such as Nature Kit autumn trees).
   */
  readonly textureUrl: string | null;
  /** Cardinal edges with open drivable road channels at unrotated `rotation = 0`. */
  readonly connections: readonly CardinalDirection[];
  /**
   * Raw glTF scene-space bounding box in native model units (`scale = 1`, including glTF node
   * transforms, prior to adding `groundOffsetY`). Seated world-space Y bounds are
   * `[bounds.min[1] + (groundOffsetY ?? 0), bounds.max[1] + (groundOffsetY ?? 0)]`.
   */
  readonly bounds: BoundingBox3D;
  /**
   * Optional additive Y offset in native model units (`scale = 1`) required to seat the model's
   * base flush on `Y = 0` (e.g. `0.05` for Nature Kit trees whose raw glTF bounds start at `-0.05`).
   */
  readonly groundOffsetY?: number;
}

export const CARDINAL_DIRECTIONS: readonly CardinalDirection[] = Object.freeze([
  'north',
  'east',
  'south',
  'west',
]);

export const BLOCK_ROTATIONS: readonly BlockRotation[] = Object.freeze([0, 90, 180, 270]);

function freezeBounds(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): BoundingBox3D {
  return Object.freeze({
    min: Object.freeze([...min] as const),
    max: Object.freeze([...max] as const),
  });
}

function defineRoadKitPiece(
  id: DrivableRoadBlockPieceId | TerrainBlockPieceId,
  label: string,
  category: 'road' | 'scenery',
  connections: readonly CardinalDirection[],
  maxY: number,
): RoadBlockPieceDefinition {
  return Object.freeze({
    id,
    label,
    category,
    drivable: category === 'road',
    modelUrl: `${ROAD_BLOCK_ASSET_BASE_URL}/${id}.glb`,
    textureUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sharedTextureUrl,
    connections: Object.freeze([...connections]),
    bounds: freezeBounds([-0.5, 0, -0.5], [0.5, maxY, 0.5]),
  });
}

function defineBuildingPiece(
  id: BuildingBlockPieceId,
  label: string,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): RoadBlockPieceDefinition {
  return Object.freeze({
    id,
    label,
    category: 'building',
    drivable: false,
    modelUrl: `${CITY_KIT_SUBURBAN_ASSET_BASE_URL}/${id}.glb`,
    textureUrl: SUBURBAN_SHARED_TEXTURE_URL,
    connections: Object.freeze([]),
    bounds: freezeBounds(min, max),
  });
}

function defineAutumnTreePiece(
  id: AutumnTreeBlockPieceId,
  fileName: string,
  label: string,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): RoadBlockPieceDefinition {
  return Object.freeze({
    id,
    label,
    category: 'scenery',
    drivable: false,
    modelUrl: `${NATURE_KIT_ASSET_BASE_URL}/${fileName}`,
    textureUrl: null,
    connections: Object.freeze([]),
    bounds: freezeBounds(min, max),
    groundOffsetY: NATURE_KIT_GROUND_OFFSET_Y,
  });
}

export const ROAD_BLOCK_CATALOG: Readonly<Record<RoadBlockPieceId, RoadBlockPieceDefinition>> =
  Object.freeze({
    'pavement-road': defineRoadKitPiece(
      'pavement-road',
      'Urban Straight Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'pavement-road-corner': defineRoadKitPiece(
      'pavement-road-corner',
      'Urban Road Corner',
      'road',
      ['east', 'south'],
      0.21,
    ),
    'pavement-road-junction': defineRoadKitPiece(
      'pavement-road-junction',
      'Urban T-Junction',
      'road',
      ['north', 'east', 'west'],
      0.21,
    ),
    'pavement-road-crossing': defineRoadKitPiece(
      'pavement-road-crossing',
      'Urban 4-Way Intersection',
      'road',
      ['north', 'east', 'south', 'west'],
      0.21,
    ),
    'pavement-road-pedestrian': defineRoadKitPiece(
      'pavement-road-pedestrian',
      'Urban Crosswalk Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'pavement-road-parking': defineRoadKitPiece(
      'pavement-road-parking',
      'Urban Pit Bay Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'pavement-road-parkings': defineRoadKitPiece(
      'pavement-road-parkings',
      'Urban Double Pit Bay Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'grass-road': defineRoadKitPiece(
      'grass-road',
      'Parkside Straight Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'grass-road-corner': defineRoadKitPiece(
      'grass-road-corner',
      'Parkside Road Corner',
      'road',
      ['east', 'south'],
      0.21,
    ),
    'grass-road-junction': defineRoadKitPiece(
      'grass-road-junction',
      'Parkside T-Junction',
      'road',
      ['north', 'east', 'west'],
      0.21,
    ),
    'grass-road-transition': defineRoadKitPiece(
      'grass-road-transition',
      'Park-to-Urban Transition Road',
      'road',
      ['north', 'south'],
      0.21,
    ),
    'tunnel-open': defineRoadKitPiece(
      'tunnel-open',
      'Covered Arcade Underpass',
      'road',
      ['east', 'west'],
      0.55,
    ),
    'building-type-a': defineBuildingPiece(
      'building-type-a',
      'Suburban Gabled House A',
      [-0.65, 0, -0.5141],
      [0.65, 0.8335, 0.5141],
    ),
    'building-type-c': defineBuildingPiece(
      'building-type-c',
      'Suburban Two-Story House C',
      [-0.6432, 0, -0.5141],
      [0.6432, 1.0335, 0.5141],
    ),
    'building-type-h': defineBuildingPiece(
      'building-type-h',
      'Compact Suburban Cottage H',
      [-0.65, 0, -0.458],
      [0.65, 0.7375, 0.458],
    ),
    'building-type-i': defineBuildingPiece(
      'building-type-i',
      'Suburban Corner House I',
      [-0.6432, 0, -0.514],
      [0.6432, 0.7375, 0.514],
    ),
    'terrain-grass': defineRoadKitPiece('terrain-grass', 'Park Lawn Tile', 'scenery', [], 0.1833),
    'terrain-grass-block': defineRoadKitPiece(
      'terrain-grass-block',
      'Raised Park Terrace Block',
      'scenery',
      [],
      0.55,
    ),
    'terrain-sand-block': defineRoadKitPiece(
      'terrain-sand-block',
      'Miniature Urban Building Block',
      'scenery',
      [],
      0.55,
    ),
    'tree-oak-fall': defineAutumnTreePiece(
      'tree-oak-fall',
      'tree_oak_fall.glb',
      'Autumn Oak Tree',
      [-0.3203, -0.05, -0.3698],
      [0.3203, 1.1762, 0.3698],
    ),
    'tree-detailed-fall': defineAutumnTreePiece(
      'tree-detailed-fall',
      'tree_detailed_fall.glb',
      'Detailed Autumn Broadleaf Tree',
      [-0.4325, -0.05, -0.3721],
      [0.4146, 1.2824, 0.3895],
    ),
    'tree-default-fall': defineAutumnTreePiece(
      'tree-default-fall',
      'tree_default_fall.glb',
      'Classic Autumn Canopy Tree',
      [-0.3775, -0.05, -0.3269],
      [0.3775, 1.6579, 0.3269],
    ),
    'tree-fat-fall': defineAutumnTreePiece(
      'tree-fat-fall',
      'tree_fat_fall.glb',
      'Compact Round Autumn Tree',
      [-0.3775, -0.05, -0.3269],
      [0.3775, 1.1004, 0.3269],
    ),
    'tree-simple-fall': defineAutumnTreePiece(
      'tree-simple-fall',
      'tree_simple_fall.glb',
      'Slender Autumn Tree',
      [-0.1773, -0.05, -0.2047],
      [0.1773, 1.4694, 0.2047],
    ),
    'tree-small-fall': defineAutumnTreePiece(
      'tree-small-fall',
      'tree_small_fall.glb',
      'Small Autumn Sapling',
      [-0.1773, -0.05, -0.2047],
      [0.1773, 1.06, 0.2047],
    ),
    'tree-tall-fall': defineAutumnTreePiece(
      'tree-tall-fall',
      'tree_tall_fall.glb',
      'Tall Autumn Poplar Tree',
      [-0.1998, -0.05, -0.2307],
      [0.1998, 1.6377, 0.2307],
    ),
    'tree-cone-fall': defineAutumnTreePiece(
      'tree-cone-fall',
      'tree_cone_fall.glb',
      'Conical Autumn Tree',
      [-0.2648, -0.05, -0.2648],
      [0.2648, 1.3803, 0.2648],
    ),
  });

export const ROAD_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  Object.values(ROAD_BLOCK_CATALOG),
);

export const DRIVABLE_ROAD_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  ROAD_BLOCK_PIECES.filter((piece) => piece.drivable),
);

export const BUILDING_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  ROAD_BLOCK_PIECES.filter((piece) => piece.category === 'building'),
);

export const SCENERY_BLOCK_PIECES: readonly RoadBlockPieceDefinition[] = Object.freeze(
  ROAD_BLOCK_PIECES.filter((piece) => piece.category === 'scenery'),
);

export function getRoadBlockPiecesByCategory(
  category: RoadBlockCategory,
): readonly RoadBlockPieceDefinition[] {
  switch (category) {
    case 'road':
      return DRIVABLE_ROAD_BLOCK_PIECES;
    case 'building':
      return BUILDING_BLOCK_PIECES;
    case 'scenery':
      return SCENERY_BLOCK_PIECES;
  }
}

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
