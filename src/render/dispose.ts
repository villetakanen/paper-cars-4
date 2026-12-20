import * as THREE from 'three';

function isCloseableResource(value: unknown): value is { close: () => void } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'close' in value &&
    typeof (value as { close?: unknown }).close === 'function'
  );
}

function isSharedInGlobalThreeCache(resource: unknown): boolean {
  if (!THREE.Cache.enabled) {
    return false;
  }
  for (const cachedValue of Object.values(THREE.Cache.files)) {
    if (cachedValue === resource) {
      return true;
    }
  }
  return false;
}

export function disposeObject3DResources(
  roots: Iterable<THREE.Object3D>,
  sharedMaterials?: ReadonlySet<THREE.Material>,
): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const closeables = new Set<{ close: () => void }>();

  for (const root of roots) {
    root.traverse((obj) => {
      const maybeGeometry = (obj as { geometry?: unknown }).geometry;
      if (maybeGeometry instanceof THREE.BufferGeometry) {
        geometries.add(maybeGeometry);
      }
      const rawMaterial = (obj as { material?: unknown }).material;
      const objMaterials = Array.isArray(rawMaterial) ? rawMaterial : [rawMaterial];
      for (const mat of objMaterials) {
        if (!(mat instanceof THREE.Material) || sharedMaterials?.has(mat)) {
          continue;
        }
        materials.add(mat);
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) {
            textures.add(value);
          }
        }
      }
    });
  }

  for (const texture of textures) {
    const sourceData: unknown = texture.source?.data;
    if (isCloseableResource(sourceData) && !isSharedInGlobalThreeCache(sourceData)) {
      closeables.add(sourceData);
    }
    texture.dispose();
  }
  for (const closeable of closeables) {
    closeable.close();
  }
  for (const material of materials) {
    material.dispose();
  }
  for (const geometry of geometries) {
    geometry.dispose();
  }
}
