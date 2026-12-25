import { NATURE_KIT_CATALOG, type NatureAssetId, type NatureTreeAssetId } from '../stage/kenneyKits.js';
import { TERRAIN_PAINTS } from './terrain.js';

// Native trunk radius at ground level and height of the wider canopy.
export const WOODLAND_TREES = [
  ['tree-oak-fall', 0.207, 0.500],
  ['tree-detailed-fall', 0.077, 0.446],
  ['tree-default-fall', 0.097, 0.800],
  ['tree-fat-fall', 0.097, 0.243],
  ['tree-simple-fall', 0.057, 0.868],
  ['tree-small-fall', 0.057, 0.286],
  ['tree-tall-fall', 0.066, 0.290],
  ['tree-cone-fall', 0.106, 0.544],
  ['tree-pine-round-a', 0.092, 0.183],
  ['tree-pine-default-a', 0.106, 0.544],
  ['tree-pine-small-a', 0.132, 0.200],
] as const satisfies readonly (readonly [NatureTreeAssetId, number, number])[];

const shrubs = ['plant-bush-detailed', 'plant-bush-small'] as const;
const rock = 'stone-large-a';

export const WOODLAND_ASSET_IDS: readonly NatureAssetId[] = [
  ...WOODLAND_TREES.map(tree => tree[0]), ...shrubs, rock,
];

export type WoodlandKind = 'tree' | 'shrub' | 'rock';

export function woodlandAsset(kind: WoodlandKind, variant: number): NatureAssetId {
  if (kind === 'tree') return WOODLAND_TREES[variant]![0];
  if (kind === 'shrub') return shrubs[Math.floor(variant / TERRAIN_PAINTS.length) % shrubs.length]!;
  return rock;
}

export function woodlandBounds(id: NatureAssetId) {
  const { min, max } = NATURE_KIT_CATALOG[id].bounds;
  return {
    // Keep the pivot at the model origin, which is the base of each trunk.
    width: 2 * Math.max(Math.abs(min[0]), Math.abs(max[0])),
    depth: 2 * Math.max(Math.abs(min[2]), Math.abs(max[2])),
    height: max[1] - min[1],
    base: min[1],
  };
}
