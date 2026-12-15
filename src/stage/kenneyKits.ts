import * as THREE from 'three';
import {
  KENNEY_ROAD_BLOCK_KIT_PROVENANCE,
  ROAD_BLOCK_ASSET_BASE_URL,
  type BoundingBox3D,
} from '../city/index.js';

/**
 * Vendored CC0-1.0 3D asset kits from Kenney (https://www.kenney.nl).
 *
 * Each kit retains its unmodified official `License.txt` under `public/assets/kenney/<kit>/`,
 * preserves required texture dependencies (`Textures/colormap.png` where referenced by GLBs),
 * and ships a compact curated subset of GLB v2 binaries without redundant archive formats.
 *
 * Material & color handling verified directly against the vendored GLB v2 binaries:
 * - `road-block-kit` (Road Block Kit 2.0, UnityGLTF) & `city-kit-suburban` (City Kit Suburban 2.0, UnityGLTF):
 *   Every GLB references external relative `Textures/colormap.png` (`material.map !== null`,
 *   `metallicFactor = 0`, resting flush on `Y = 0`).
 * - `nature-kit` (Nature Kit 2.1, UniGLTF-1.27):
 *   GLBs carry NO external or embedded textures (`images: []`, `material.map === null`).
 *   Colors are authored per named `MeshStandardMaterial` (`leafsFall`, `leafsDark`, `grass`,
 *   `woodBirch`, `woodBark`, `woodBarkDark`, `woodInner`, `stone`, etc.) via
 *   `pbrMetallicRoughness.baseColorFactor` using Kenney's sRGB palette floats directly
 *   (for example `leafsFall = [1, 0.572549, 0.254902, 1]` = sRGB `#ff9241`), while omitting
 *   `metallicFactor` (so glTF 2.0 defaults `material.metalness = 1`, `roughness = 1`).
 *   Call `normalizeNatureKitMaterials(root)` after `GLTFLoader` parsing to set `metalness = 0`,
 *   apply matte roughness, and convert raw sRGB `baseColorFactor` channels to linear Three.js RGB.
 *   Child nodes also include a `Y = -0.05` local translation (`groundOffsetY = 0.05` seats bases at `Y = 0`).
 * - `racing-kit` (Racing Kit 2.0, UniGLTF-1.24):
 *   Self-contained GLBs (`metallicFactor = 0`) combining untextured `baseColorFactor` materials
 *   with embedded PNG `bufferView` textures (`flagCheckers.glb`, `pitsGarage.glb`); no external
 *   `Textures/` files are referenced.
 */

export const NATURE_KIT_ASSET_BASE_URL = '/assets/kenney/nature-kit';
export const CITY_KIT_SUBURBAN_ASSET_BASE_URL = '/assets/kenney/city-kit-suburban';
export const RACING_KIT_ASSET_BASE_URL = '/assets/kenney/racing-kit';

export type KenneyKitId =
  | 'road-block-kit'
  | 'nature-kit'
  | 'city-kit-suburban'
  | 'racing-kit';

export type KenneyMaterialColorMode =
  | 'external-colormap-texture'
  | 'untextured-pbr-srgb-basecolor'
  | 'self-contained-pbr-and-embedded-textures';

export interface KenneyKitProvenance {
  readonly kitId: KenneyKitId;
  readonly packageName: string;
  readonly version: string;
  readonly releaseDate: string;
  readonly author: 'Kenney';
  readonly creditText: string;
  readonly websiteUrl: 'https://www.kenney.nl';
  readonly sourceUrl: string;
  readonly license: 'CC0-1.0';
  readonly licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/';
  readonly assetBaseUrl: string;
  readonly licenseFileUrl: string;
  /** Shared external colormap URL when GLBs reference `Textures/colormap.png`, or `null` when self-contained. */
  readonly sharedTextureUrl: string | null;
  readonly materialColorMode: KenneyMaterialColorMode;
  /** Raw `MeshStandardMaterial.metalness` produced by `GLTFLoader` prior to normalization. */
  readonly rawGltfMetalness: 0 | 1;
  /** Additive Y offset (in native model units at `scale = 1`) that seats the model's base at `Y = 0`. */
  readonly groundOffsetY: number;
}

export interface KenneyKitAssetDefinition<TId extends string = string, TKind extends string = string> {
  readonly id: TId;
  readonly kitId: Exclude<KenneyKitId, 'road-block-kit'>;
  readonly kind: TKind;
  readonly label: string;
  readonly fileName: string;
  readonly modelUrl: string;
  readonly textureUrl: string | null;
  /** Scene-space bounding box in native GLB units (`scale = 1`, including glTF node transforms). */
  readonly bounds: BoundingBox3D;
}

export const KENNEY_ROAD_BLOCK_KIT_SUMMARY: KenneyKitProvenance = Object.freeze({
  kitId: 'road-block-kit',
  packageName: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.packageName,
  version: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.version,
  releaseDate: '2026-12-07',
  author: 'Kenney',
  creditText: 'Road Block Kit (2.0) by Kenney (www.kenney.nl)',
  websiteUrl: 'https://www.kenney.nl',
  sourceUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sourceUrl,
  license: 'CC0-1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  assetBaseUrl: ROAD_BLOCK_ASSET_BASE_URL,
  licenseFileUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.licenseFileUrl,
  sharedTextureUrl: KENNEY_ROAD_BLOCK_KIT_PROVENANCE.sharedTextureUrl,
  materialColorMode: 'external-colormap-texture',
  rawGltfMetalness: 0,
  groundOffsetY: 0,
});

export const KENNEY_NATURE_KIT_PROVENANCE: KenneyKitProvenance = Object.freeze({
  kitId: 'nature-kit',
  packageName: 'Nature Kit',
  version: '2.1',
  releaseDate: '2020-04-29',
  author: 'Kenney',
  creditText: 'Nature Kit (2.1) by Kenney (www.kenney.nl)',
  websiteUrl: 'https://www.kenney.nl',
  sourceUrl: 'https://kenney.nl/assets/nature-kit',
  license: 'CC0-1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  assetBaseUrl: NATURE_KIT_ASSET_BASE_URL,
  licenseFileUrl: `${NATURE_KIT_ASSET_BASE_URL}/License.txt`,
  sharedTextureUrl: null,
  materialColorMode: 'untextured-pbr-srgb-basecolor',
  rawGltfMetalness: 1,
  groundOffsetY: 0.05,
});

export const KENNEY_CITY_KIT_SUBURBAN_PROVENANCE: KenneyKitProvenance = Object.freeze({
  kitId: 'city-kit-suburban',
  packageName: 'City Kit (Suburban)',
  version: '2.0',
  releaseDate: '2025-04-23',
  author: 'Kenney',
  creditText: 'City Kit Suburban (2.0) by Kenney (www.kenney.nl)',
  websiteUrl: 'https://www.kenney.nl',
  sourceUrl: 'https://kenney.nl/assets/city-kit-suburban',
  license: 'CC0-1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  assetBaseUrl: CITY_KIT_SUBURBAN_ASSET_BASE_URL,
  licenseFileUrl: `${CITY_KIT_SUBURBAN_ASSET_BASE_URL}/License.txt`,
  sharedTextureUrl: `${CITY_KIT_SUBURBAN_ASSET_BASE_URL}/Textures/colormap.png`,
  materialColorMode: 'external-colormap-texture',
  rawGltfMetalness: 0,
  groundOffsetY: 0,
});

export const KENNEY_RACING_KIT_PROVENANCE: KenneyKitProvenance = Object.freeze({
  kitId: 'racing-kit',
  packageName: 'Racing Kit',
  version: '2.0',
  releaseDate: '2018-11-07',
  author: 'Kenney',
  creditText: 'Racing Kit (2.0) by Kenney (www.kenney.nl)',
  websiteUrl: 'https://www.kenney.nl',
  sourceUrl: 'https://kenney.nl/assets/racing-kit',
  license: 'CC0-1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  assetBaseUrl: RACING_KIT_ASSET_BASE_URL,
  licenseFileUrl: `${RACING_KIT_ASSET_BASE_URL}/License.txt`,
  sharedTextureUrl: null,
  materialColorMode: 'self-contained-pbr-and-embedded-textures',
  rawGltfMetalness: 0,
  groundOffsetY: 0.01,
});

export const KENNEY_KIT_PROVENANCE_BY_ID: Readonly<Record<KenneyKitId, KenneyKitProvenance>> =
  Object.freeze({
    'road-block-kit': KENNEY_ROAD_BLOCK_KIT_SUMMARY,
    'nature-kit': KENNEY_NATURE_KIT_PROVENANCE,
    'city-kit-suburban': KENNEY_CITY_KIT_SUBURBAN_PROVENANCE,
    'racing-kit': KENNEY_RACING_KIT_PROVENANCE,
  });

export const KENNEY_KIT_PROVENANCES: readonly KenneyKitProvenance[] = Object.freeze(
  Object.values(KENNEY_KIT_PROVENANCE_BY_ID),
);

function freezeBounds(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): BoundingBox3D {
  return Object.freeze({
    min: Object.freeze([...min] as const),
    max: Object.freeze([...max] as const),
  });
}

function defineKitAsset<TId extends string, TKind extends string>(
  kitId: Exclude<KenneyKitId, 'road-block-kit'>,
  baseUrl: string,
  textureUrl: string | null,
  id: TId,
  fileName: string,
  kind: TKind,
  label: string,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): KenneyKitAssetDefinition<TId, TKind> {
  return Object.freeze({
    id,
    kitId,
    kind,
    label,
    fileName,
    modelUrl: `${baseUrl}/${fileName}`,
    textureUrl,
    bounds: freezeBounds(min, max),
  });
}

export type NatureAssetKind =
  | 'autumn-tree'
  | 'evergreen-tree'
  | 'bush'
  | 'rock'
  | 'woodland';

export type NatureAutumnTreeAssetId =
  | 'tree-oak-fall'
  | 'tree-detailed-fall'
  | 'tree-default-fall'
  | 'tree-fat-fall'
  | 'tree-simple-fall'
  | 'tree-small-fall'
  | 'tree-tall-fall'
  | 'tree-cone-fall';

export type NatureEvergreenTreeAssetId =
  | 'tree-pine-round-a'
  | 'tree-pine-default-a'
  | 'tree-pine-small-a';

export type NatureTreeAssetId = NatureAutumnTreeAssetId | NatureEvergreenTreeAssetId;

export type NatureFoliageAccentAssetId =
  | 'plant-bush-detailed'
  | 'plant-bush-small'
  | 'stone-large-a'
  | 'log-stack';

export type NatureAssetId = NatureTreeAssetId | NatureFoliageAccentAssetId;

export type NatureAssetDefinition = KenneyKitAssetDefinition<NatureAssetId, NatureAssetKind>;

export const NATURE_KIT_CATALOG: Readonly<Record<NatureAssetId, NatureAssetDefinition>> =
  Object.freeze({
    'tree-oak-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-oak-fall',
      'tree_oak_fall.glb',
      'autumn-tree',
      'Autumn Oak Tree',
      [-0.3203, -0.05, -0.3698],
      [0.3203, 1.1762, 0.3698],
    ),
    'tree-detailed-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-detailed-fall',
      'tree_detailed_fall.glb',
      'autumn-tree',
      'Detailed Autumn Broadleaf Tree',
      [-0.4325, -0.05, -0.3721],
      [0.4146, 1.2824, 0.3895],
    ),
    'tree-default-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-default-fall',
      'tree_default_fall.glb',
      'autumn-tree',
      'Classic Autumn Canopy Tree',
      [-0.3775, -0.05, -0.3269],
      [0.3775, 1.6579, 0.3269],
    ),
    'tree-fat-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-fat-fall',
      'tree_fat_fall.glb',
      'autumn-tree',
      'Compact Round Autumn Tree',
      [-0.3775, -0.05, -0.3269],
      [0.3775, 1.1004, 0.3269],
    ),
    'tree-simple-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-simple-fall',
      'tree_simple_fall.glb',
      'autumn-tree',
      'Slender Autumn Tree',
      [-0.1773, -0.05, -0.2047],
      [0.1773, 1.4694, 0.2047],
    ),
    'tree-small-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-small-fall',
      'tree_small_fall.glb',
      'autumn-tree',
      'Small Autumn Sapling',
      [-0.1773, -0.05, -0.2047],
      [0.1773, 1.06, 0.2047],
    ),
    'tree-tall-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-tall-fall',
      'tree_tall_fall.glb',
      'autumn-tree',
      'Tall Autumn Poplar Tree',
      [-0.1998, -0.05, -0.2307],
      [0.1998, 1.6377, 0.2307],
    ),
    'tree-cone-fall': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-cone-fall',
      'tree_cone_fall.glb',
      'autumn-tree',
      'Conical Autumn Tree',
      [-0.2648, -0.05, -0.2648],
      [0.2648, 1.3803, 0.2648],
    ),
    'tree-pine-round-a': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-pine-round-a',
      'tree_pineRoundA.glb',
      'evergreen-tree',
      'Rounded Evergreen Pine',
      [-0.3085, -0.05, -0.3562],
      [0.3085, 1.3164, 0.3562],
    ),
    'tree-pine-default-a': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-pine-default-a',
      'tree_pineDefaultA.glb',
      'evergreen-tree',
      'Classic Conifer Pine',
      [-0.266, -0.05, -0.266],
      [0.266, 1.4958, 0.266],
    ),
    'tree-pine-small-a': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'tree-pine-small-a',
      'tree_pineSmallA.glb',
      'evergreen-tree',
      'Small Evergreen Pine',
      [-0.25, -0.05, -0.25],
      [0.25, 0.9172, 0.25],
    ),
    'plant-bush-detailed': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'plant-bush-detailed',
      'plant_bushDetailed.glb',
      'bush',
      'Detailed Foliage Bush',
      [-0.3013, -0.05, -0.3013],
      [0.3013, 0.3104, 0.3013],
    ),
    'plant-bush-small': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'plant-bush-small',
      'plant_bushSmall.glb',
      'bush',
      'Small Foliage Shrub',
      [-0.1915, -0.05, -0.1682],
      [0.1915, 0.1573, 0.1682],
    ),
    'stone-large-a': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'stone-large-a',
      'stone_largeA.glb',
      'rock',
      'Woodland Stone Boulder',
      [-0.3925, -0.05, -0.5077],
      [0.3925, 0.2098, 0.5077],
    ),
    'log-stack': defineKitAsset(
      'nature-kit',
      NATURE_KIT_ASSET_BASE_URL,
      null,
      'log-stack',
      'log_stack.glb',
      'woodland',
      'Stacked Woodland Logs',
      [-0.2247, -0.05, -0.355],
      [0.2, 0.2964, 0.355],
    ),
  });

export const NATURE_KIT_ASSETS: readonly NatureAssetDefinition[] = Object.freeze(
  Object.values(NATURE_KIT_CATALOG),
);

export const NATURE_AUTUMN_TREE_ASSETS: readonly NatureAssetDefinition[] = Object.freeze(
  NATURE_KIT_ASSETS.filter((asset) => asset.kind === 'autumn-tree'),
);

export const NATURE_EVERGREEN_TREE_ASSETS: readonly NatureAssetDefinition[] = Object.freeze(
  NATURE_KIT_ASSETS.filter((asset) => asset.kind === 'evergreen-tree'),
);

export const NATURE_TREE_ASSETS: readonly NatureAssetDefinition[] = Object.freeze(
  NATURE_KIT_ASSETS.filter(
    (asset) => asset.kind === 'autumn-tree' || asset.kind === 'evergreen-tree',
  ),
);

export const NATURE_FOLIAGE_ACCENT_ASSETS: readonly NatureAssetDefinition[] = Object.freeze(
  NATURE_KIT_ASSETS.filter(
    (asset) => asset.kind !== 'autumn-tree' && asset.kind !== 'evergreen-tree',
  ),
);

/** Direct root-relative GLB URL lookup by `NatureAssetId` (resolve via `resolveAssetUrl`). */
export const NATURE_MODEL_URLS: Readonly<Record<NatureAssetId, string>> = Object.freeze(
  Object.fromEntries(
    NATURE_KIT_ASSETS.map((asset) => [asset.id, asset.modelUrl]),
  ) as Record<NatureAssetId, string>,
);

/** Handy ordered list of 8 distinct autumn (`*_fall.glb`) 3D tree model URLs for scene dressing. */
export const NATURE_AUTUMN_TREE_MODEL_URLS: readonly string[] = Object.freeze(
  NATURE_AUTUMN_TREE_ASSETS.map((asset) => asset.modelUrl),
);

/** Handy ordered list of 3 distinct evergreen pine 3D tree model URLs for contrasting foliage accents. */
export const NATURE_EVERGREEN_TREE_MODEL_URLS: readonly string[] = Object.freeze(
  NATURE_EVERGREEN_TREE_ASSETS.map((asset) => asset.modelUrl),
);

/** All 11 distinct 3D tree model URLs (autumn broadleaf/conical + evergreen pines). */
export const NATURE_TREE_MODEL_URLS: readonly string[] = Object.freeze(
  NATURE_TREE_ASSETS.map((asset) => asset.modelUrl),
);

/** Low ground foliage, boulder, and woodland log accent GLB URLs. */
export const NATURE_FOLIAGE_ACCENT_MODEL_URLS: readonly string[] = Object.freeze(
  NATURE_FOLIAGE_ACCENT_ASSETS.map((asset) => asset.modelUrl),
);

export type CitySuburbanAssetKind = 'house' | 'fence' | 'prop' | 'street-tree';

export type CitySuburbanAssetId =
  | 'building-type-a'
  | 'building-type-c'
  | 'building-type-h'
  | 'building-type-i'
  | 'fence'
  | 'fence-low'
  | 'planter'
  | 'tree-large';

export type CitySuburbanAssetDefinition = KenneyKitAssetDefinition<
  CitySuburbanAssetId,
  CitySuburbanAssetKind
>;

export const CITY_KIT_SUBURBAN_CATALOG: Readonly<
  Record<CitySuburbanAssetId, CitySuburbanAssetDefinition>
> = Object.freeze({
  'building-type-a': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'building-type-a',
    'building-type-a.glb',
    'house',
    'Suburban Gabled House A',
    [-0.65, 0, -0.5141],
    [0.65, 0.8335, 0.5141],
  ),
  'building-type-c': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'building-type-c',
    'building-type-c.glb',
    'house',
    'Suburban Two-Story House C',
    [-0.6432, 0, -0.5141],
    [0.6432, 1.0335, 0.5141],
  ),
  'building-type-h': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'building-type-h',
    'building-type-h.glb',
    'house',
    'Compact Suburban Cottage H',
    [-0.65, 0, -0.458],
    [0.65, 0.7375, 0.458],
  ),
  'building-type-i': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'building-type-i',
    'building-type-i.glb',
    'house',
    'Suburban Corner House I',
    [-0.6432, 0, -0.514],
    [0.6432, 0.7375, 0.514],
  ),
  fence: defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'fence',
    'fence.glb',
    'fence',
    'Suburban Yard Fence',
    [-0.2375, 0, -0.0375],
    [0.2375, 0.27, 0.0375],
  ),
  'fence-low': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'fence-low',
    'fence-low.glb',
    'fence',
    'Low Garden Fence Perimeter',
    [-0.6375, 0, -0.4375],
    [0.6375, 0.17, 0.4],
  ),
  planter: defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'planter',
    'planter.glb',
    'prop',
    'Brick Flower Planter',
    [-0.2, 0, -0.1506],
    [0.2, 0.1771, 0.1494],
  ),
  'tree-large': defineKitAsset(
    'city-kit-suburban',
    CITY_KIT_SUBURBAN_ASSET_BASE_URL,
    KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl,
    'tree-large',
    'tree-large.glb',
    'street-tree',
    'Suburban Sidewalk Tree',
    [-0.1052, 0, -0.1215],
    [0.1052, 0.767, 0.1215],
  ),
});

export const CITY_KIT_SUBURBAN_ASSETS: readonly CitySuburbanAssetDefinition[] = Object.freeze(
  Object.values(CITY_KIT_SUBURBAN_CATALOG),
);

export type RacingAssetKind = 'track-marker' | 'pit-structure' | 'barrier' | 'spectator' | 'vehicle';

export type RacingAssetId =
  | 'flag-checkers'
  | 'overhead-lights'
  | 'pits-garage'
  | 'barrier-red'
  | 'barrier-white'
  | 'pylon'
  | 'grand-stand-covered'
  | 'tent'
  | 'race-car-red'
  | 'race-car-orange';

export type RacingAssetDefinition = KenneyKitAssetDefinition<RacingAssetId, RacingAssetKind>;

export const RACING_KIT_CATALOG: Readonly<Record<RacingAssetId, RacingAssetDefinition>> =
  Object.freeze({
    'flag-checkers': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'flag-checkers',
      'flagCheckers.glb',
      'track-marker',
      'Checkered Finish Flag',
      [-0.35, -0.01, -0.6852],
      [-0.1528, 1.24, -0.65],
    ),
    'overhead-lights': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'overhead-lights',
      'overheadLights.glb',
      'track-marker',
      'Start / Finish Light Gantry',
      [-0.48, -0.01, -0.65],
      [0.78, 0.6839, -0.46],
    ),
    'pits-garage': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'pits-garage',
      'pitsGarage.glb',
      'pit-structure',
      'Open Pit Lane Garage',
      [-0.35, -0.01, -1.65],
      [0.65, 0.69, -0.56],
    ),
    'barrier-red': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'barrier-red',
      'barrierRed.glb',
      'barrier',
      'Red Track Barrier',
      [-0.35, -0.01, -0.773],
      [-0.1, 0.1212, -0.65],
    ),
    'barrier-white': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'barrier-white',
      'barrierWhite.glb',
      'barrier',
      'White Track Barrier',
      [-0.35, -0.01, -0.773],
      [-0.1, 0.1212, -0.65],
    ),
    pylon: defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'pylon',
      'pylon.glb',
      'barrier',
      'Racing Traffic Pylon',
      [-0.41, -0.01, -0.71],
      [-0.29, 0.122, -0.59],
    ),
    'grand-stand-covered': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'grand-stand-covered',
      'grandStandCovered.glb',
      'spectator',
      'Covered Spectator Grandstand',
      [-0.35, -0.01, -1.65],
      [0.65, 1.1764, -0.63],
    ),
    tent: defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'tent',
      'tent.glb',
      'pit-structure',
      'Paddock Crew Tent',
      [-0.35, -0.01, -1.65],
      [0.65, 0.69, -0.65],
    ),
    'race-car-red': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'race-car-red',
      'raceCarRed.glb',
      'vehicle',
      'Reference Arcade Race Car (Red)',
      [-0.7144, -0.0335, -1.3359],
      [0.0144, 0.3635, 0.01],
    ),
    'race-car-orange': defineKitAsset(
      'racing-kit',
      RACING_KIT_ASSET_BASE_URL,
      null,
      'race-car-orange',
      'raceCarOrange.glb',
      'vehicle',
      'Reference Arcade Race Car (Orange)',
      [-0.7144, -0.0335, -1.3359],
      [0.0144, 0.3635, 0.01],
    ),
  });

export const RACING_KIT_ASSETS: readonly RacingAssetDefinition[] = Object.freeze(
  Object.values(RACING_KIT_CATALOG),
);

export function getNatureKitAsset(id: string): NatureAssetDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(NATURE_KIT_CATALOG, id)
    ? NATURE_KIT_CATALOG[id as NatureAssetId]
    : undefined;
}

export function getCityKitSuburbanAsset(id: string): CitySuburbanAssetDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(CITY_KIT_SUBURBAN_CATALOG, id)
    ? CITY_KIT_SUBURBAN_CATALOG[id as CitySuburbanAssetId]
    : undefined;
}

export function getRacingKitAsset(id: string): RacingAssetDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(RACING_KIT_CATALOG, id)
    ? RACING_KIT_CATALOG[id as RacingAssetId]
    : undefined;
}

export interface NormalizeNatureKitMaterialsOptions {
  /** Target matte roughness for untextured Nature Kit foliage/bark materials (defaults to `0.88`). */
  readonly roughness?: number;
  /**
   * Convert UniGLTF-1.27's raw sRGB `baseColorFactor` floats into linear Three.js RGB
   * so colors match Kenney's authored palette (`#ff9241` for `leafsFall`, etc.). Defaults to `true`.
   */
  readonly convertSrgbBaseColor?: boolean;
}

const NATURE_MATERIAL_NORMALIZED_FLAG = '__kenneyNatureNormalized';

/**
 * Normalizes untextured `MeshStandardMaterial`s loaded from Kenney's `Nature Kit (2.1)` GLBs:
 * - Resets glTF-default `metalness = 1` (omitted by `UniGLTF-1.27`) to `0` so models respond to
 *   diffuse & hemisphere lighting without requiring an environment map.
 * - Sets matte `roughness` (`0.88` by default) to match Road Block Kit's miniature aesthetic.
 * - Idempotently converts `UniGLTF-1.27` sRGB `baseColorFactor` floats into linear Three.js RGB.
 */
export function normalizeNatureKitMaterials(
  root: THREE.Object3D,
  options: NormalizeNatureKitMaterialsOptions = {},
): void {
  const roughness = options.roughness ?? 0.88;
  const convertSrgbBaseColor = options.convertSrgbBaseColor ?? true;
  const visited = new Set<THREE.Material>();

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of materials) {
      if (!(mat instanceof THREE.MeshStandardMaterial) || visited.has(mat)) {
        continue;
      }
      visited.add(mat);
      mat.metalness = 0;
      mat.roughness = roughness;
      if (
        convertSrgbBaseColor &&
        !mat.map &&
        mat.userData[NATURE_MATERIAL_NORMALIZED_FLAG] !== true
      ) {
        mat.color.setRGB(mat.color.r, mat.color.g, mat.color.b, THREE.SRGBColorSpace);
      }
      mat.userData[NATURE_MATERIAL_NORMALIZED_FLAG] = true;
      mat.needsUpdate = true;
    }
  });
}
