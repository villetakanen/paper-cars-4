import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { cutFurniture, furnitureAssets } from '../render/roadFurniture.js';
import { resolveAssetUrl } from './assets.js';

/** Assemble a single reusable template for Builder, previews and race scenes. */
export async function loadPiece(loader: GLTFLoader, id: string, url: string, base: string) {
  if (id !== 'road-curve') return loader.loadAsync(url);
  const results = await Promise.allSettled([
    loader.loadAsync(url),
    loader.loadAsync(resolveAssetUrl(furnitureAssets.lamp, base)),
    loader.loadAsync(resolveAssetUrl(furnitureAssets.arc, base)),
  ]);
  const [curve, lamp, rail] = results;
  if (curve.status === 'fulfilled' && lamp.status === 'fulfilled' && rail.status === 'fulfilled') {
    curve.value.scene.add(cutFurniture(lamp.value.scene, rail.value.scene));
    return curve.value;
  }
  disposeObject3DResources(results.flatMap(result => result.status === 'fulfilled' ? result.value.scenes : []));
  throw results.find(result => result.status === 'rejected')!.reason;
}
