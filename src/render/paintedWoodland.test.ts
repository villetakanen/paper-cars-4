import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { generateScenery, type SceneryCell } from '../city/scenery.js';
import { WOODLAND_ASSET_IDS, woodlandAsset } from '../city/woodland.js';
import type { CityDefinition } from '../city/index.js';
import { loadNatureKitTemplates } from './autumnScenery.js';
import { createGraphicStyle } from './graphicStyle.js';
import { createPaintedScenery, disposePaintedScenery } from './paintedScenery.js';
import { loadWoodlandTemplates } from './paintedWoodland.js';

vi.mock('./autumnScenery.js', { spy: true });

const city: CityDefinition = {
  id: 'woods', name: 'Woods', cellSize: 1, blocks: [], scenerySeed: 12,
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  scenery: Array.from({ length: 64 }, (_, i): SceneryCell =>
    ({ x: i % 8, z: Math.floor(i / 8), use: 'woodland' })),
};

it('grows a varied mix beyond interior cell lines while leaving unpainted ground clear', () => {
  const scenery = generateScenery(city);
  const ids = scenery.flatMap(({ kind, variant }) =>
    kind === 'tree' || kind === 'rock' || kind === 'shrub' ? [woodlandAsset(kind, variant)] : []);
  expect(new Set(ids)).toEqual(new Set(WOODLAND_ASSET_IDS));
  const cells = new Map<string, number>();
  for (const { kind, x, z, width, depth } of scenery) {
    expect(x - width / 2).toBeGreaterThanOrEqual(-0.5);
    expect(x + width / 2).toBeLessThanOrEqual(7.5);
    expect(z - depth / 2).toBeGreaterThanOrEqual(-0.5);
    expect(z + depth / 2).toBeLessThanOrEqual(7.5);
    if (kind !== 'tree') continue;
    const key = `${Math.round(x)},${Math.round(z)}`;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  expect(Math.max(...cells.values())).toBeGreaterThanOrEqual(3);
  expect(scenery.some(({ x, width }) => Math.abs(x - Math.round(x)) + width / 2 > 0.5)).toBe(true);
});

it('disposes successfully loaded woodland sources if a required model is missing', async () => {
  const style = createGraphicStyle();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial();
  const model = new THREE.Group().add(new THREE.Mesh(geometry, material));
  const geometryDisposed = vi.spyOn(geometry, 'dispose');
  const materialDisposed = vi.spyOn(material, 'dispose');
  vi.mocked(loadNatureKitTemplates).mockResolvedValueOnce({
    templates: new Map([['tree-small-fall', model]]),
    templateRoots: [model],
  });
  try {
    await expect(loadWoodlandTemplates('/woodland-test', style, () => false, {
      assetIds: ['tree-small-fall'],
      requiredAssetIds: ['stone-large-a'],
    })).rejects.toThrow('Could not load painted woodland model stone-large-a.');
    expect(geometryDisposed).toHaveBeenCalledOnce();
    expect(materialDisposed).toHaveBeenCalledOnce();
  } finally {
    style.dispose();
  }
});

it('seats vendored model silhouettes within the generated footprints and reuses them across previews', async () => {
  const fsModule = 'node:fs/promises';
  const { readFile } = await import(/* @vite-ignore */ fsModule) as { readFile(url: URL): Promise<Uint8Array> };
  const style = createGraphicStyle();
  vi.stubGlobal('fetch', async (url: string) => {
    const file = new URL(`../../public/assets/kenney/nature-kit/${url.split('/').at(-1)}`, import.meta.url);
    return new Response(new Uint8Array(await readFile(file)));
  });
  const templates = await loadWoodlandTemplates('/woodland-test', style, () => false);
  try {
    const objects = generateScenery(city);
    const original = createPaintedScenery(city, objects, templates);
    const preview = createPaintedScenery(city, objects, templates);
    expect(original.children).toHaveLength(objects.length);
    for (const [i, object] of objects.entries()) {
      const instance = original.children[i]!;
      const model = instance.children[0]!;
      expect(model.name).toBe(woodlandAsset(object.kind as 'tree' | 'rock' | 'shrub', object.variant));
      const bounds = new THREE.Box3();
      const mesh = model.children[0] as THREE.Mesh;
      const previewMesh = preview.children[i]!.children[0]!.children[0] as THREE.Mesh;
      expect(previewMesh.geometry).toBe(mesh.geometry);
      instance.updateMatrixWorld(true);
      for (const part of model.children) {
        bounds.union(new THREE.Box3().setFromObject(part));
      }
      expect(bounds.min.y).toBeCloseTo(object.y, 3);
      expect(bounds.max.y).toBeCloseTo(object.y + object.height, 3);
      expect(bounds.min.x).toBeGreaterThanOrEqual(object.x - object.width / 2 - 0.001);
      expect(bounds.max.x).toBeLessThanOrEqual(object.x + object.width / 2 + 0.001);
      expect(bounds.min.z).toBeGreaterThanOrEqual(object.z - object.depth / 2 - 0.001);
      expect(bounds.max.z).toBeLessThanOrEqual(object.z + object.depth / 2 + 0.001);
    }
    const originalMesh = original.children[0]!.children[0]!.children[0] as THREE.Mesh;
    const disposed = vi.fn();
    originalMesh.geometry.addEventListener('dispose', disposed);
    disposePaintedScenery(preview);
    expect(disposed).not.toHaveBeenCalled();
    disposePaintedScenery(original);
  } finally {
    templates.dispose();
    style.dispose();
    vi.unstubAllGlobals();
  }
});
