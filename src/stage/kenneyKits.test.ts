import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { resolveAssetUrl } from './assets.js';
import {
  CITY_KIT_SUBURBAN_ASSETS,
  KENNEY_CITY_KIT_SUBURBAN_PROVENANCE,
  KENNEY_KIT_PROVENANCES,
  KENNEY_KIT_PROVENANCE_BY_ID,
  KENNEY_NATURE_KIT_PROVENANCE,
  KENNEY_RACING_KIT_PROVENANCE,
  NATURE_AUTUMN_TREE_MODEL_URLS,
  NATURE_EVERGREEN_TREE_MODEL_URLS,
  NATURE_FOLIAGE_ACCENT_MODEL_URLS,
  NATURE_KIT_ASSETS,
  NATURE_MODEL_URLS,
  NATURE_TREE_MODEL_URLS,
  RACING_KIT_ASSETS,
  getCityKitSuburbanAsset,
  getNatureKitAsset,
  getRacingKitAsset,
  normalizeNatureKitMaterials,
} from './kenneyKits.js';

interface NodeFsPromises {
  readFile(path: string, encoding?: string): Promise<Uint8Array | string>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number }>;
}

interface NodePathModule {
  dirname(path: string): string;
  extname(path: string): string;
  resolve(...segments: string[]): string;
}

interface NodeUrlModule {
  fileURLToPath(url: string): string;
}

async function dynamicImport<T>(specifier: string): Promise<T> {
  return (await import(/* @vite-ignore */ specifier)) as T;
}

interface ParsedGlbHeaderAndJson {
  readonly magic: number;
  readonly version: number;
  readonly byteLength: number;
  readonly json: {
    readonly images?: readonly { readonly uri?: string; readonly bufferView?: number }[];
  };
}

function readGlbJson(raw: Uint8Array): ParsedGlbHeaderAndJson {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  expect(declaredLength).toBe(raw.byteLength);

  const jsonChunkLength = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  expect(jsonChunkType).toBe(0x4e4f534a); // "JSON"

  const jsonText = new TextDecoder('utf-8').decode(raw.subarray(20, 20 + jsonChunkLength));
  return {
    magic,
    version,
    byteLength: raw.byteLength,
    json: JSON.parse(jsonText) as ParsedGlbHeaderAndJson['json'],
  };
}

async function resolvePublicDir(): Promise<{
  fs: NodeFsPromises;
  path: NodePathModule;
  publicDir: string;
}> {
  const fs = await dynamicImport<NodeFsPromises>('node:fs/promises');
  const path = await dynamicImport<NodePathModule>('node:path');
  const url = await dynamicImport<NodeUrlModule>('node:url');
  const metaUrl = (import.meta as { readonly url: string }).url;
  const hereDir = path.dirname(url.fileURLToPath(metaUrl));
  const publicDir = path.resolve(hereDir, '../../public');
  return { fs, path, publicDir };
}

describe('Vendored Kenney CC0 asset kits provenance, GLBs & material handling', () => {
  it('retains unmodified official License.txt and CC0 provenance across all five Kenney kits', async () => {
    const { fs, path, publicDir } = await resolvePublicDir();
    expect(KENNEY_KIT_PROVENANCES).toHaveLength(5);

    const expectedHeaderSnippets: Record<string, string> = {
      'city-kit-roads': 'City Kit Roads (2.0)',
      'road-block-kit': 'Road Block Kit (2.0)',
      'nature-kit': 'Nature Kit (2.1)',
      'city-kit-suburban': 'City Kit Suburban (2.0)',
      'racing-kit': 'Racing Kit (2.0)',
    };

    for (const provenance of KENNEY_KIT_PROVENANCES) {
      expect(KENNEY_KIT_PROVENANCE_BY_ID[provenance.kitId]).toBe(provenance);
      expect(provenance.author).toBe('Kenney');
      expect(provenance.license).toBe('CC0-1.0');
      expect(provenance.websiteUrl).toBe('https://www.kenney.nl');
      expect(provenance.sourceUrl).toMatch(/^https:\/\/kenney\.nl\/assets\//);

      const licenseDiskPath = path.resolve(publicDir, provenance.licenseFileUrl.slice(1));
      const licenseStat = await fs.stat(licenseDiskPath);
      expect(licenseStat.isFile()).toBe(true);

      const licenseContent = (await fs.readFile(licenseDiskPath, 'utf8')) as string;
      expect(licenseContent).toContain(expectedHeaderSnippets[provenance.kitId]!);
      expect(licenseContent).toContain('Created/distributed by Kenney (www.kenney.nl)');
      expect(licenseContent).toContain('creativecommons.org/publicdomain/zero/1.0/');

      if (provenance.sharedTextureUrl !== null) {
        const textureDiskPath = path.resolve(publicDir, provenance.sharedTextureUrl.slice(1));
        const textureStat = await fs.stat(textureDiskPath);
        expect(textureStat.isFile()).toBe(true);
        expect(textureStat.size).toBeGreaterThan(0);
      }
    }
  });

  it('ships valid documented GLB v2 subsets and preserves every external texture dependency without redundant archive formats', async () => {
    const { fs, path, publicDir } = await resolvePublicDir();

    expect(CITY_KIT_SUBURBAN_ASSETS.map((asset) => asset.id).sort()).toEqual([
      'fence', 'fence-low', 'planter', 'tree-large',
    ]);

    const kitChecks = [
      { baseDir: 'assets/kenney/nature-kit', assets: NATURE_KIT_ASSETS },
      { baseDir: 'assets/kenney/city-kit-suburban', assets: CITY_KIT_SUBURBAN_ASSETS },
      { baseDir: 'assets/kenney/racing-kit', assets: RACING_KIT_ASSETS },
    ] as const;

    for (const { baseDir, assets } of kitChecks) {
      const entries = await fs.readdir(path.resolve(publicDir, baseDir));
      const vendoredGlbs = entries.filter((name) => name.endsWith('.glb')).sort();
      const documentedGlbs = assets.map((asset) => asset.fileName).sort();
      expect(vendoredGlbs).toEqual(documentedGlbs);
    }

    const allNewKitAssets = [
      ...NATURE_KIT_ASSETS,
      ...CITY_KIT_SUBURBAN_ASSETS,
      ...RACING_KIT_ASSETS,
    ];

    for (const asset of allNewKitAssets) {
      expect(asset.modelUrl.endsWith('.glb')).toBe(true);
      expect(resolveAssetUrl(asset.modelUrl, '/paper-cars-4/')).toBe(
        `/paper-cars-4${asset.modelUrl}`,
      );
      expect(resolveAssetUrl(asset.modelUrl, './')).toBe(`.${asset.modelUrl}`);

      const glbDiskPath = path.resolve(publicDir, asset.modelUrl.slice(1));
      const rawBytes = (await fs.readFile(glbDiskPath)) as Uint8Array;
      const parsed = readGlbJson(rawBytes);

      expect(parsed.magic).toBe(0x46546c67); // "glTF"
      expect(parsed.version).toBe(2);
      expect(parsed.byteLength).toBeGreaterThan(1000);

      const externalUris = (parsed.json.images ?? [])
        .map((img) => img.uri)
        .filter((uri): uri is string => typeof uri === 'string' && uri.length > 0);

      if (asset.kitId === 'city-kit-suburban') {
        expect(asset.textureUrl).toBe(KENNEY_CITY_KIT_SUBURBAN_PROVENANCE.sharedTextureUrl);
        expect(externalUris).toEqual(['Textures/colormap.png']);
        for (const relUri of externalUris) {
          const resolvedDep = path.resolve(path.dirname(glbDiskPath), relUri);
          const depStat = await fs.stat(resolvedDep);
          expect(depStat.isFile(), `${asset.id} -> ${relUri}`).toBe(true);
          expect(depStat.size).toBeGreaterThan(0);
        }
      } else {
        expect(asset.textureUrl).toBeNull();
        expect(externalUris).toEqual([]);
      }
    }

    const forbiddenExtensions = new Set(['.fbx', '.obj', '.mtl', '.dae', '.stl', '.url', '.html']);
    const walk = async (dir: string): Promise<void> => {
      const names = await fs.readdir(dir);
      for (const name of names) {
        const fullPath = path.resolve(dir, name);
        const st = await fs.stat(fullPath);
        if (st.isDirectory()) {
          await walk(fullPath);
        } else {
          const ext = path.extname(name).toLowerCase();
          expect(forbiddenExtensions.has(ext), `Unexpected archive file ${fullPath}`).toBe(false);
        }
      }
    };
    await walk(path.resolve(publicDir, 'assets/kenney'));
  });

  it('exposes distinct autumn, evergreen, and foliage accent Nature GLB URLs and lookup helpers', () => {
    expect(NATURE_AUTUMN_TREE_MODEL_URLS.length).toBeGreaterThanOrEqual(6);
    expect(NATURE_EVERGREEN_TREE_MODEL_URLS.length).toBeGreaterThanOrEqual(3);
    expect(NATURE_FOLIAGE_ACCENT_MODEL_URLS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(NATURE_TREE_MODEL_URLS).size).toBe(
      NATURE_AUTUMN_TREE_MODEL_URLS.length + NATURE_EVERGREEN_TREE_MODEL_URLS.length,
    );

    expect(NATURE_MODEL_URLS['tree-oak-fall']).toBe('/assets/kenney/nature-kit/tree_oak_fall.glb');
    expect(NATURE_MODEL_URLS['tree-detailed-fall']).toBe(
      '/assets/kenney/nature-kit/tree_detailed_fall.glb',
    );
    expect(getNatureKitAsset('tree-oak-fall')?.kind).toBe('autumn-tree');
    expect(getNatureKitAsset('unknown')).toBeUndefined();

    expect(getCityKitSuburbanAsset('planter')?.textureUrl).toBe(
      '/assets/kenney/city-kit-suburban/Textures/colormap.png',
    );
    expect(getCityKitSuburbanAsset('unknown')).toBeUndefined();

    expect(getRacingKitAsset('flag-checkers')?.kind).toBe('track-marker');
    expect(getRacingKitAsset('pits-garage')?.kind).toBe('pit-structure');
    expect(getRacingKitAsset('race-car-red')?.kind).toBe('vehicle');
    expect(getRacingKitAsset('unknown')).toBeUndefined();

    expect(KENNEY_NATURE_KIT_PROVENANCE.materialColorMode).toBe('untextured-pbr-srgb-basecolor');
    expect(KENNEY_NATURE_KIT_PROVENANCE.rawGltfMetalness).toBe(1);
    expect(KENNEY_NATURE_KIT_PROVENANCE.groundOffsetY).toBe(0.05);
    expect(KENNEY_RACING_KIT_PROVENANCE.materialColorMode).toBe(
      'self-contained-pbr-and-embedded-textures',
    );
  });

  it('parses Nature Kit GLBs via Three.js GLTFLoader, verifies bounds, and normalizes UniGLTF sRGB materials idempotently', async () => {
    const { fs, path, publicDir } = await resolvePublicDir();
    const loader = new GLTFLoader();

    for (const asset of NATURE_KIT_ASSETS) {
      const raw = (await fs.readFile(
        path.resolve(publicDir, asset.modelUrl.slice(1)),
      )) as Uint8Array;
      const arrayBuffer = raw.buffer.slice(
        raw.byteOffset,
        raw.byteOffset + raw.byteLength,
      ) as ArrayBuffer;
      const gltf = await loader.parseAsync(arrayBuffer, '');
      gltf.scene.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(gltf.scene);
      expect(box.min.x).toBeCloseTo(asset.bounds.min[0], 3);
      expect(box.min.y).toBeCloseTo(asset.bounds.min[1], 3);
      expect(box.min.z).toBeCloseTo(asset.bounds.min[2], 3);
      expect(box.max.x).toBeCloseTo(asset.bounds.max[0], 3);
      expect(box.max.y).toBeCloseTo(asset.bounds.max[1], 3);
      expect(box.max.z).toBeCloseTo(asset.bounds.max[2], 3);

      let meshCount = 0;
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          meshCount += 1;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial);
            expect((mat as THREE.MeshStandardMaterial).map).toBeNull();
            expect((mat as THREE.MeshStandardMaterial).metalness).toBe(1);
          }
        }
      });
      expect(meshCount).toBeGreaterThan(0);

      normalizeNatureKitMaterials(gltf.scene);

      if (asset.id === 'tree-oak-fall') {
        const colorsByName = new Map<string, string>();
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              const std = mat as THREE.MeshStandardMaterial;
              expect(std.metalness).toBe(0);
              expect(std.roughness).toBe(0.88);
              colorsByName.set(std.name, `#${std.color.getHexString()}`);
            }
          }
        });
        expect(colorsByName.get('leafsFall')).toBe('#ff9241');
        expect(colorsByName.get('woodBirch')).toBe('#fff2de');

        normalizeNatureKitMaterials(gltf.scene);
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              const std = mat as THREE.MeshStandardMaterial;
              if (std.name === 'leafsFall') {
                expect(`#${std.color.getHexString()}`).toBe('#ff9241');
              }
            }
          }
        });
      }
    }
  });
});
