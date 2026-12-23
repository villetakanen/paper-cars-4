import { FLAT_ROADS as BLOCK_ROADS, type FlatRoadData } from './catalogRoadData.js';
import { CITY_ROADS, CITY_ROADS_URL } from './cityKitRoads.js';
import { LAUNCH_RAMP_END, LAUNCH_RAMP_ENTRY, LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_ID, LAUNCH_RAMP_LIP } from './launchRamp.js';

const FLAT_ROADS = { ...BLOCK_ROADS, ...CITY_ROADS };

/**
 * Placeable pieces from Kenney's CC0 City Kit Roads (2.0), Road Block (2.0), Nature (2.1), and Racing (2.0)
 * kits, plus generated buildings. See public/assets/kenney for upstream licenses.
 * Native units at scale 1: +X east, +Y up, +Z south. A normal cell is 1 × 1.
 */

export const GRID_CELL_SIZE = 1;
export const ROAD_SURFACE_Y = 0;
export const CURB_SURFACE_Y = 0.01;
export const ROAD_BLOCK_ASSET_BASE_URL = '/assets/kenney/road-block-kit';
export const CITY_KIT_SUBURBAN_ASSET_BASE_URL = '/assets/kenney/city-kit-suburban';
export const NATURE_KIT_ASSET_BASE_URL = '/assets/kenney/nature-kit';
export const NATURE_KIT_GROUND_OFFSET_Y = 0.05;
const RACING_KIT_ASSET_BASE_URL = '/assets/kenney/racing-kit';
const RACING_KIT_GROUND_OFFSET_Y = 0.01;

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

export type RoadBlockCategory = 'road' | 'building' | 'scenery';

export const ROAD_BLOCK_CATEGORIES: readonly RoadBlockCategory[] = Object.freeze([
  'road',
  'building',
  'scenery',
]);

type FlatRoadPieceId = keyof typeof FLAT_ROADS;
export type DrivableRoadBlockPieceId = FlatRoadPieceId | typeof LAUNCH_RAMP_ID;
export type RoadShape = (typeof FLAT_ROADS)[FlatRoadPieceId]['roadShape'] | 'jump';
export type RoadVerge = 'pavement' | 'grass' | 'none';
export type RoadSurface = 'asphalt' | 'dirt';
export type PieceGraphicRole = 'ground' | 'foliage' | 'prop' | 'structure';

export type GroundPoint = readonly [x: number, z: number];
/** Convex, non-degenerate polygon (without a repeated closing vertex). */
export type GroundPolygon = readonly GroundPoint[];

export interface RoadOpening {
  readonly direction: CardinalDirection;
  readonly from: GroundPoint;
  readonly to: GroundPoint;
}

export type BuildingBlockPieceId =
  | 'building-rowhouse'
  | 'building-shopfront'
  | 'building-cottage'
  | 'building-corner-house'
  | 'building-workshop'
  | 'building-pump'
  | 'building-signal'
  | 'building-works'
  | 'building-terminal'
  | 'building-water'
  | 'building-fire';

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

export type GateZeroSceneryPieceId =
  | 'tree-pine' | 'tree' | 'rocks-grey' | 'stone-large-a'
  | 'barrier-red' | 'barrier-white' | 'pylon' | 'overhead-lights' | 'grand-stand-covered';

export type SceneryBlockPieceId = TerrainBlockPieceId | AutumnTreeBlockPieceId | GateZeroSceneryPieceId;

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
  /** Generated entries have a style instead of a GLB; branch on it before using modelUrl. */
  readonly generatedBuildingStyle?: BuildingBlockPieceId;
  readonly modelUrl: string;
  /**
   * Shared external colormap URL when the GLB references `Textures/colormap.png`,
   * or `null` for untextured / self-contained PBR assets (such as Nature Kit autumn trees).
   */
  readonly textureUrl: string | null;
  /** Coarse unrotated directions; use roadOpenings for exact segment matching. */
  readonly connections: readonly CardinalDirection[];
  readonly roadShape?: RoadShape;
  readonly verge?: RoadVerge;
  /** Palette surface classification, not a grip multiplier. */
  readonly surface?: RoadSurface;
  /** Union of occupied ground polygons; absent means the ordinary 1 × 1 placement cell. */
  readonly footprint?: readonly GroundPolygon[];
  /** Side length in tiles of the road reservation centered on the anchor, independent of geometry. */
  readonly roadReservationSize?: number;
  /** Height of the drivable top above seated ground, and its XZ polygon union. */
  readonly roadSurface?: { readonly y: number; readonly polygons: readonly GroundPolygon[] };
  /** Unrotated mouth segments, possibly wider than or off-centre from a normal road. */
  readonly roadOpenings?: readonly RoadOpening[];
  /**
   * Horizontal offset applied to the raw GLB before rotation about the integer cell anchor.
   * Footprint, roadSurface polygons and roadOpenings are already anchor-relative: rotate and
   * translate them, but do not add this offset again. 90° maps (x, z) to (-z, x).
   */
  readonly modelOffsetXZ?: GroundPoint;
  readonly graphicRole?: PieceGraphicRole;
  /** Case-sensitive glTF material name to mark as emissive. */
  readonly glowMaterial?: string;
  /**
   * For generated styles, a conservative model envelope at cell size 1, not a contact footprint.
   * For GLBs, raw scene-space bounds in native model units (`scale = 1`, including glTF node
   * transforms, prior to adding `modelOffsetXZ` and `groundOffsetY`). Seated Y bounds are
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

function freezePolygons(polygons: readonly GroundPolygon[]): readonly GroundPolygon[] {
  return Object.freeze(polygons.map((polygon) =>
    Object.freeze(polygon.map(([x, z]) => Object.freeze([x, z] as const))),
  ));
}

function defineRoadKitRoad(id: FlatRoadPieceId): RoadBlockPieceDefinition {
  const { bounds, geometry, ...metadata }: FlatRoadData & { roadShape: RoadShape } = FLAT_ROADS[id];
  const base = Object.hasOwn(CITY_ROADS, id) ? CITY_ROADS_URL : ROAD_BLOCK_ASSET_BASE_URL;
  const { footprint, roadOpenings, roadSurface } = geometry;
  return Object.freeze({
    ...metadata,
    id,
    category: 'road',
    drivable: true,
    modelUrl: `${base}/${id}.glb`,
    textureUrl: `${base}/Textures/colormap.png`,
    graphicRole: id === 'tunnel-open' ? 'structure' : 'ground',
    connections: Object.freeze(CARDINAL_DIRECTIONS.filter((direction) =>
      roadOpenings.some((opening) => opening.direction === direction),
    )),
    bounds: freezeBounds(bounds.min, bounds.max),
    footprint: footprint && freezePolygons(footprint),
    roadOpenings: Object.freeze(roadOpenings.map(({ direction, from, to }) => Object.freeze({
      direction,
      from: Object.freeze([...from] as const),
      to: Object.freeze([...to] as const),
    }))),
    roadSurface: Object.freeze({ y: roadSurface.y, polygons: freezePolygons(roadSurface.polygons) }),
    modelOffsetXZ: metadata.modelOffsetXZ ? Object.freeze([...metadata.modelOffsetXZ] as const) : undefined,
  });
}

function defineTerrainPiece(id: TerrainBlockPieceId, label: string, maxY: number): RoadBlockPieceDefinition {
  return Object.freeze({
    id,
    label,
    category: 'scenery',
    drivable: false,
    modelUrl: `${ROAD_BLOCK_ASSET_BASE_URL}/${id}.glb`,
    textureUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sharedTextureUrl,
    graphicRole: id === 'terrain-grass' ? 'ground' : 'structure',
    connections: Object.freeze([]),
    bounds: freezeBounds([-0.5, 0, -0.5], [0.5, maxY, 0.5]),
  });
}

const FLAT_ROAD_CATALOG = Object.fromEntries(
  (Object.keys(FLAT_ROADS) as FlatRoadPieceId[]).map((id) => [id, defineRoadKitRoad(id)]),
) as Record<DrivableRoadBlockPieceId, RoadBlockPieceDefinition>;

function defineBuildingPiece(
  id: BuildingBlockPieceId,
  label: string,
): RoadBlockPieceDefinition {
  return Object.freeze({
    id,
    label,
    category: 'building',
    drivable: false,
    generatedBuildingStyle: id,
    graphicRole: 'structure',
    modelUrl: '',
    textureUrl: null,
    connections: Object.freeze([]),
    bounds: freezeBounds([-0.55, 0, -0.55], [0.55, 1.75, 0.55]),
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
    graphicRole: 'foliage',
  });
}

function defineGateZeroScenery(
  id: GateZeroSceneryPieceId,
  label: string,
  fileName: string,
  kit: 'road' | 'nature' | 'racing',
  graphicRole: PieceGraphicRole,
  min: BoundingBox3D['min'],
  max: BoundingBox3D['max'],
  metadata: Pick<RoadBlockPieceDefinition, 'modelOffsetXZ' | 'footprint' | 'glowMaterial'> = {},
): RoadBlockPieceDefinition {
  const baseUrl = kit === 'road' ? ROAD_BLOCK_ASSET_BASE_URL
    : kit === 'nature' ? NATURE_KIT_ASSET_BASE_URL : RACING_KIT_ASSET_BASE_URL;
  return Object.freeze({
    id,
    label,
    category: 'scenery',
    drivable: false,
    modelUrl: `${baseUrl}/${fileName}`,
    textureUrl: kit === 'road' ? KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sharedTextureUrl : null,
    groundOffsetY: kit === 'nature' ? NATURE_KIT_GROUND_OFFSET_Y
      : kit === 'racing' ? RACING_KIT_GROUND_OFFSET_Y : undefined,
    graphicRole,
    connections: Object.freeze([]),
    bounds: freezeBounds(min, max),
    glowMaterial: metadata.glowMaterial,
    footprint: metadata.footprint && freezePolygons(metadata.footprint),
    modelOffsetXZ: metadata.modelOffsetXZ && Object.freeze([...metadata.modelOffsetXZ] as const),
  });
}

export const ROAD_BLOCK_CATALOG: Readonly<Record<RoadBlockPieceId, RoadBlockPieceDefinition>> =
  Object.freeze({
    ...FLAT_ROAD_CATALOG,
    [LAUNCH_RAMP_ID]: Object.freeze<RoadBlockPieceDefinition>({
      id: LAUNCH_RAMP_ID, label: 'Launch Ramp', category: 'road', drivable: true,
      roadShape: 'jump', surface: 'asphalt', verge: 'none', graphicRole: 'ground',
      modelUrl: '/assets/kenney/toy-car-kit/track-road-wide-straight-hill-beginning.glb',
      textureUrl: '/assets/kenney/toy-car-kit/Textures/colormap.png',
      bounds: freezeBounds([-0.500045, -0.05, -0.1], [0.5, 0.556066, 2.070711]),
      modelOffsetXZ: Object.freeze([0, LAUNCH_RAMP_ENTRY] as const),
      connections: Object.freeze(['north'] as const),
      footprint: freezePolygons([[[-0.5, LAUNCH_RAMP_ENTRY], [0.5, LAUNCH_RAMP_ENTRY],
        [0.5, LAUNCH_RAMP_END], [-0.5, LAUNCH_RAMP_END]]]),
      roadOpenings: Object.freeze([Object.freeze<RoadOpening>({
        direction: 'north',
        from: [-LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_ENTRY],
        to: [LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_ENTRY],
      })]),
      roadSurface: Object.freeze({ y: ROAD_SURFACE_Y, polygons: freezePolygons([[
        [-LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_ENTRY], [LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_ENTRY],
        [LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_LIP], [-LAUNCH_RAMP_HALF_WIDTH, LAUNCH_RAMP_LIP],
      ]]) }),
    }),
    'building-rowhouse': defineBuildingPiece('building-rowhouse', 'Pine Court'),
    'building-shopfront': defineBuildingPiece('building-shopfront', 'Corner Market'),
    'building-cottage': defineBuildingPiece('building-cottage', 'Hillside House'),
    'building-corner-house': defineBuildingPiece('building-corner-house', 'Ridge Motel'),
    'building-workshop': defineBuildingPiece('building-workshop', 'Roadside Workshop'),
    'building-pump': defineBuildingPiece('building-pump', 'Pumping Station'),
    'building-signal': defineBuildingPiece('building-signal', 'Signal Box'),
    'building-works': defineBuildingPiece('building-works', 'Northlight Works'),
    'building-terminal': defineBuildingPiece('building-terminal', 'Ferry Terminal'),
    'building-water': defineBuildingPiece('building-water', 'Water Tower'),
    'building-fire': defineBuildingPiece('building-fire', 'Fire Station'),
    'terrain-grass': defineTerrainPiece('terrain-grass', 'Park Lawn Tile', 0.18333),
    'terrain-grass-block': defineTerrainPiece('terrain-grass-block', 'Raised Park Terrace Block', 0.55),
    'terrain-sand-block': defineTerrainPiece('terrain-sand-block', 'Miniature Urban Building Block', 0.55),
    'tree-pine': defineGateZeroScenery(
      'tree-pine', 'Native Pine Tree', 'tree-pine.glb', 'road', 'foliage',
      [-0.22, 0, -0.22], [0.22, 0.889, 0.22],
    ),
    tree: defineGateZeroScenery(
      'tree', 'Native Broadleaf Tree', 'tree.glb', 'road', 'foliage',
      [-0.2, 0, -0.2], [0.2, 0.7, 0.2],
    ),
    'rocks-grey': defineGateZeroScenery(
      'rocks-grey', 'Grey Rock Cluster', 'rocks-grey.glb', 'road', 'prop',
      [-0.43432, 0, -0.42439], [0.47334, 0.51608, 0.45713],
    ),
    'stone-large-a': defineGateZeroScenery(
      'stone-large-a', 'Nature Boulder', 'stone_largeA.glb', 'nature', 'prop',
      [-0.39245, -0.05, -0.50773], [0.39245, 0.20978, 0.50773],
    ),
    'barrier-red': defineGateZeroScenery(
      'barrier-red', 'Red Track Barrier', 'barrierRed.glb', 'racing', 'prop',
      [-0.35, -0.01, -0.773], [-0.1, 0.1212, -0.65], { modelOffsetXZ: [0.225, 0.7115] },
    ),
    'barrier-white': defineGateZeroScenery(
      'barrier-white', 'White Track Barrier', 'barrierWhite.glb', 'racing', 'prop',
      [-0.35, -0.01, -0.773], [-0.1, 0.1212, -0.65], { modelOffsetXZ: [0.225, 0.7115] },
    ),
    pylon: defineGateZeroScenery(
      'pylon', 'Racing Traffic Pylon', 'pylon.glb', 'racing', 'prop',
      [-0.41, -0.01, -0.71], [-0.29, 0.122, -0.59], { modelOffsetXZ: [0.35, 0.65] },
    ),
    'overhead-lights': defineGateZeroScenery(
      'overhead-lights', 'Start-Light Gantry', 'overheadLights.glb', 'racing', 'structure',
      [-0.48, -0.01, -0.65], [0.78, 0.68386, -0.46], {
        modelOffsetXZ: [-0.15, 0.555],
        glowMaterial: 'red',
        footprint: [
          [[-0.63, -0.095], [-0.63, 0.095], [-0.5, 0.095], [-0.5, -0.095]],
          [[0.5, -0.095], [0.5, 0.095], [0.63, 0.095], [0.63, -0.095]],
        ],
      },
    ),
    'grand-stand-covered': defineGateZeroScenery(
      'grand-stand-covered', 'Covered Spectator Grandstand', 'grandStandCovered.glb', 'racing', 'structure',
      [-0.35, -0.01, -1.65], [0.65, 1.17639, -0.63], { modelOffsetXZ: [-0.15, 1.15] },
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
