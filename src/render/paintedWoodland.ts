import * as THREE from 'three';
import type { SceneryObject } from '../city/scenery.js';
import { TERRAIN_PAINTS, type TerrainPaint } from '../city/terrain.js';
import { WOODLAND_ASSET_IDS, woodlandAsset, woodlandBounds } from '../city/woodland.js';
import type { NatureAssetId } from '../stage/kenneyKits.js';
import { loadNatureKitTemplates } from './autumnScenery.js';
import { disposeObject3DResources } from './dispose.js';
import type { GraphicStyle } from './graphicStyle.js';

const edgeColors = {
  pavement: { rock: 0x87898c, shrub: 0x7c8456 },
  asphalt: { rock: 0x65717a, shrub: 0x757f54 },
  rock: { rock: 0x838182, shrub: 0x777a58 },
  dirt: { rock: 0x887767, shrub: 0x867946 },
  sand: { rock: 0xa1957d, shrub: 0x8b8b65 },
  grass: { rock: 0x747e73, shrub: 0x617b48 },
} satisfies Record<TerrainPaint, { rock: number; shrub: number }>;

export interface WoodlandTemplates {
  readonly get: (object: SceneryObject) => THREE.Group | undefined;
  readonly releaseSources: () => void;
  readonly dispose: () => void;
}

export async function loadWoodlandTemplates(
  assetBaseUrl: string,
  style: GraphicStyle,
  isAbandoned: () => boolean,
  {
    assetIds = WOODLAND_ASSET_IDS,
    requiredAssetIds = [],
  }: { assetIds?: Iterable<NatureAssetId>; requiredAssetIds?: Iterable<NatureAssetId> } = {},
): Promise<WoodlandTemplates> {
  const requiredIds = [...requiredAssetIds];
  const { templates, templateRoots } = await loadNatureKitTemplates({
    assetBaseUrl, assetIds: [...assetIds, ...requiredIds], isAbandoned,
  });
  if (!isAbandoned()) {
    const missing = requiredIds.find(id => !templates.has(id));
    if (missing) {
      disposeObject3DResources(templateRoots);
      throw new Error(`Could not load painted woodland model ${missing}.`);
    }
  }
  const variants = new Map<string, THREE.Group>();
  let sourceRoots: readonly THREE.Object3D[] = templateRoots;
  function releaseSources() {
    disposeObject3DResources(sourceRoots);
    sourceRoots = [];
  }
  return {
    get({ kind, variant }) {
      if (kind !== 'tree' && kind !== 'rock' && kind !== 'shrub') return undefined;
      const id = woodlandAsset(kind, variant);
      const terrain = TERRAIN_PAINTS[variant % TERRAIN_PAINTS.length]!;
      const key = kind === 'tree' ? id : `${id}:${terrain}`;
      const cached = variants.get(key);
      if (cached) return cached;
      const template = templates.get(id);
      if (!template || sourceRoots.length === 0) return undefined;
      const root = new THREE.Group();
      root.name = id;
      const { base } = woodlandBounds(id);
      for (const mesh of template.children) {
        if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) continue;
        const material = mesh.material.clone();
        if (kind !== 'tree') material.color.setHex(edgeColors[terrain][kind]);
        if (material.name === 'leafsDark') material.color.setHex(0x456148);
        const geometry = mesh.geometry.clone();
        const part = new THREE.Mesh(geometry, material);
        part.name = mesh.name;
        part.position.copy(mesh.position);
        part.position.y -= base;
        part.quaternion.copy(mesh.quaternion);
        part.scale.copy(mesh.scale);
        const foliage = kind === 'shrub' || material.name.startsWith('leafs');
        part.userData.noCreases = true;
        part.userData.noHull = kind === 'tree' && !foliage;
        style.style(part, foliage ? 'foliage' : 'prop');
        if (part.material !== material) material.dispose();
        if (part.geometry !== geometry) geometry.dispose();
        root.add(part);
      }
      variants.set(key, root);
      return root;
    },
    releaseSources,
    dispose() {
      releaseSources();
      const ink = new Set<THREE.Material>();
      for (const root of variants.values()) {
        root.traverse(part => {
          if (part.name === 'graphic-hull' && part instanceof THREE.Mesh) {
            for (const material of [part.material].flat()) ink.add(material);
          }
        });
      }
      disposeObject3DResources(variants.values(), ink);
      variants.clear();
    },
  };
}

export function populateWoodland(root: THREE.Group, object: SceneryObject, templates?: WoodlandTemplates) {
  const template = templates?.get(object);
  if (!template || (object.kind !== 'tree' && object.kind !== 'rock' && object.kind !== 'shrub')) return;
  const dimensions = woodlandBounds(woodlandAsset(object.kind, object.variant));
  root.userData.woodlandTemplate = true;
  root.scale.setScalar(object.height / dimensions.height);
  root.add(template.clone(true));
}
