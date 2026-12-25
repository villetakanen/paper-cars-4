import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  GRID_CELL_SIZE,
  gridCoordKey,
  type CityDefinition,
  type GridBounds,
} from '../city/index.js';
import { resolveAssetUrl } from '../stage/assets.js';
import {
  KENNEY_NATURE_KIT_PROVENANCE,
  NATURE_AUTUMN_TREE_ASSETS,
  NATURE_KIT_CATALOG,
  normalizeNatureKitMaterials,
  type NatureAssetId,
  type NatureAutumnTreeAssetId,
} from '../stage/kenneyKits.js';
import { disposeObject3DResources } from './dispose.js';

/**
 * Shared warm autumn miniature city palette, lighting, seamless ground, cel/edge styling,
 * and off-grid decorative fall foliage shared between City Builder Stage (`src/stage/cityStage.ts`)
 * and Mode 2 split-screen racing (`src/mode2/scene.ts`).
 */
export const AUTUMN_SCENE_PALETTE = Object.freeze({
  /** Light cool-neutral autumn morning mist backdrop (`sRGB #d3dde1`). */
  skyMistColor: 0xd3dde1,
  /** Rich mossy-olive autumn meadow directly beneath city streets (`sRGB #8f9456`). */
  meadowInnerColor: 0x8f9456,
  /** Warm golden-ochre park turf surrounding the city & tree grove (`sRGB #a69b58`). */
  meadowMidColor: 0xa69b58,
  /** Sun-warmed dry autumn grass transitioning into horizon mist (`sRGB #c6ab72`). */
  meadowOuterColor: 0xc6ab72,
  /** Warm golden sky fill & earthy umber ground bounce. */
  hemisphereSkyColor: 0xfff8ee,
  hemisphereGroundColor: 0xb5a68e,
  /** Low-angle golden autumn key sunlight & cool sky contrast fill. */
  sunLightColor: 0xfff5e4,
  fillLightColor: 0xe2ecff,
  /** Crisp subtle warm-umber ink for Kenney architectural & foliage crease outlines. */
  roadEdgeColor: 0x2c1e16,
  roadEdgeOpacity: 0.3,
  foliageEdgeColor: 0x331f14,
  foliageEdgeOpacity: 0.36,
});

export const DEFAULT_AUTUMN_GRID_BOUNDS: GridBounds = Object.freeze({
  minX: -3,
  maxX: 3,
  minZ: -3,
  maxZ: 3,
  width: 7,
  depth: 7,
});

export const AUTUMN_GROUND_Y_FACTOR = -0.004;
export const MAX_AUTUMN_FOLIAGE_INSTANCES = 32;

const GLTF_BINARY_MAGIC = 0x46546c67; // "glTF" in little-endian
const MAX_GLB_BINARY_CACHE_ENTRIES = 16;
const MAX_CREASE_CACHE_ENTRIES = 64;
const KENNEY_CEL_EDGE_FLAG = 'kenneyCelEdge';

const AUTUMN_CANOPY_SRGB_BY_ASSET: Readonly<Record<NatureAutumnTreeAssetId, number>> =
  Object.freeze({
    'tree-oak-fall': 0xff9241,
    'tree-default-fall': 0xff9241,
    'tree-simple-fall': 0xff9241,
    'tree-fat-fall': 0xf2b035,
    'tree-tall-fall': 0xf2b035,
    'tree-detailed-fall': 0xd95a2b,
    'tree-cone-fall': 0xd95a2b,
    'tree-small-fall': 0xe89e30,
  });

export const PERIMETER_AUTUMN_TREE_IDS: readonly NatureAutumnTreeAssetId[] = Object.freeze([
  'tree-oak-fall',
  'tree-default-fall',
  'tree-cone-fall',
  'tree-tall-fall',
  'tree-fat-fall',
  'tree-simple-fall',
  'tree-small-fall',
]);

const MAIN_PERIMETER_SPECIES: readonly NatureAutumnTreeAssetId[] = PERIMETER_AUTUMN_TREE_IDS;

const SOUTH_FOREGROUND_SPECIES: readonly NatureAutumnTreeAssetId[] = Object.freeze([
  'tree-small-fall',
  'tree-fat-fall',
  'tree-simple-fall',
  'tree-oak-fall',
]);

export const ALL_AUTUMN_TREE_IDS: readonly NatureAutumnTreeAssetId[] = Object.freeze(
  NATURE_AUTUMN_TREE_ASSETS.map((asset) => asset.id as NatureAutumnTreeAssetId),
);

/** Shared no-op raycast override so decorative meshes/outlines never intercept grid or marker picking. */
export const NOOP_RAYCAST: THREE.Object3D['raycast'] = () => {};

export function disableObjectRaycasting(root: THREE.Object3D): void {
  root.traverse((child) => {
    child.raycast = NOOP_RAYCAST;
  });
}

let cachedWebGlAntialias: boolean | null = null;

/**
 * Enables hardware MSAA (`antialias: true`) on GPU-backed WebGL contexts while
 * skipping 4x CPU multi-sample rasterization/resolve on software rasterizers
 * (such as headless SwiftShader or llvmpipe).
 */
export function shouldEnableWebGlAntialias(): boolean {
  if (cachedWebGlAntialias !== null) {
    return cachedWebGlAntialias;
  }
  if (typeof document === 'undefined') {
    return true;
  }
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl =
      probe.getContext('webgl2', { antialias: false }) ??
      probe.getContext('webgl', { antialias: false });
    if (!gl) {
      cachedWebGlAntialias = true;
      return true;
    }
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = String(
      debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER),
    );
    cachedWebGlAntialias = !/swiftshader|llvmpipe|software/i.test(rendererName);
    return cachedWebGlAntialias;
  } catch {
    cachedWebGlAntialias = true;
    return true;
  }
}

export function serializeAutumnBoundsSignature(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
): string {
  const b = bounds ?? DEFAULT_AUTUMN_GRID_BOUNDS;
  return `${b.minX},${b.maxX},${b.minZ},${b.maxZ}:${cellSize}`;
}

export interface AutumnSceneLighting {
  readonly hemisphereLight: THREE.HemisphereLight;
  readonly sunLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight | null;
}

export interface CreateAutumnSceneLightingOptions {
  readonly castShadows?: boolean;
  readonly includeFillLight?: boolean;
}

export function applyAutumnSkyBackdrop(
  scene: THREE.Scene,
  options: { readonly enableHorizonFog?: boolean } = {},
): void {
  scene.background = new THREE.Color(AUTUMN_SCENE_PALETTE.skyMistColor);
  if (options.enableHorizonFog) {
    scene.fog = new THREE.Fog(AUTUMN_SCENE_PALETTE.skyMistColor, 22, 56);
  } else {
    scene.fog = null;
  }
}

export function createAutumnSceneLighting(
  options: CreateAutumnSceneLightingOptions = {},
): AutumnSceneLighting {
  const includeFillLight = options.includeFillLight ?? options.castShadows ?? true;
  const hemisphereLight = new THREE.HemisphereLight(
    AUTUMN_SCENE_PALETTE.hemisphereSkyColor,
    AUTUMN_SCENE_PALETTE.hemisphereGroundColor,
    includeFillLight ? 1.58 : 1.9,
  );
  hemisphereLight.position.set(0, 12, 0);

  const sunLight = new THREE.DirectionalLight(
    AUTUMN_SCENE_PALETTE.sunLightColor,
    includeFillLight ? 2.38 : 2.15,
  );
  if (options.castShadows) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 42;
    sunLight.shadow.bias = -0.0008;
  }

  let fillLight: THREE.DirectionalLight | null = null;
  if (includeFillLight) {
    fillLight = new THREE.DirectionalLight(AUTUMN_SCENE_PALETTE.fillLightColor, 0.76);
    fillLight.position.set(-5.2, 5.9, -4.4);
  }

  return {
    hemisphereLight,
    sunLight,
    fillLight,
  };
}

export function syncAutumnSunLight(
  sunLight: THREE.DirectionalLight,
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
): void {
  const effective = bounds ?? DEFAULT_AUTUMN_GRID_BOUNDS;
  const centerX = ((effective.minX + effective.maxX) * 0.5) * cellSize;
  const centerZ = ((effective.minZ + effective.maxZ) * 0.5) * cellSize;

  sunLight.position.set(centerX + 5.5 * cellSize, 9.8 * cellSize, centerZ + 6.3 * cellSize);
  sunLight.target.position.set(centerX, 0, centerZ);
  sunLight.target.updateMatrixWorld(true);

  if (sunLight.castShadow) {
    const span = Math.max(effective.width, effective.depth, 7);
    const shadowHalfExtent = Math.max((span + 3.5) * cellSize * 0.65, 6.5 * cellSize);
    sunLight.shadow.camera.left = -shadowHalfExtent;
    sunLight.shadow.camera.right = shadowHalfExtent;
    sunLight.shadow.camera.top = shadowHalfExtent;
    sunLight.shadow.camera.bottom = -shadowHalfExtent;
    sunLight.shadow.camera.updateProjectionMatrix();
  }
}

/**
 * Builds a seamless, plinth-free warm autumn meadow ground plane at `Y = -0.004 * cellSize`
 * whose outer contour feathers smoothly to `alpha = 0` into `AUTUMN_SCENE_PALETTE.skyMistColor`,
 * eliminating any raised kraft-board slab or hard rectangular board rim.
 */
export function createAutumnGround(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
  options: { readonly receiveShadow?: boolean } = {},
): THREE.Group {
  const receiveShadow = options.receiveShadow ?? true;
  const effective = bounds ?? DEFAULT_AUTUMN_GRID_BOUNDS;
  const centerX = ((effective.minX + effective.maxX) * 0.5) * cellSize;
  const centerZ = ((effective.minZ + effective.maxZ) * 0.5) * cellSize;
  const halfInnerX = Math.max(effective.width * 0.5 - 0.15, 1.0) * cellSize;
  const halfInnerZ = Math.max(effective.depth * 0.5 - 0.15, 1.0) * cellSize;
  const groundY = AUTUMN_GROUND_Y_FACTOR * cellSize;

  const cInner = new THREE.Color().setHex(
    AUTUMN_SCENE_PALETTE.meadowInnerColor,
    THREE.SRGBColorSpace,
  );
  const cMid = new THREE.Color().setHex(
    AUTUMN_SCENE_PALETTE.meadowMidColor,
    THREE.SRGBColorSpace,
  );
  const cOuter = new THREE.Color().setHex(
    AUTUMN_SCENE_PALETTE.meadowOuterColor,
    THREE.SRGBColorSpace,
  );
  const cMist = new THREE.Color().setHex(
    AUTUMN_SCENE_PALETTE.skyMistColor,
    THREE.SRGBColorSpace,
  );

  const rings: ReadonlyArray<{
    readonly pad: number;
    readonly color: THREE.Color;
    readonly alpha: number;
  }> = [
    { pad: 0.2 * cellSize, color: cInner, alpha: 1.0 },
    { pad: 1.35 * cellSize, color: cMid, alpha: 1.0 },
    { pad: 2.05 * cellSize, color: cOuter, alpha: 0.68 },
    { pad: 2.85 * cellSize, color: cMist, alpha: 0.0 },
  ];

  const segments = 36;
  const ringVertices: Array<{ x: number; z: number }>[] = [];
  const boxHalfX = Math.max(0, halfInnerX - 0.4 * cellSize);
  const boxHalfZ = Math.max(0, halfInnerZ - 0.4 * cellSize);

  for (const ring of rings) {
    const pts: Array<{ x: number; z: number }> = [];
    const cornerR = 0.55 * cellSize + ring.pad;
    for (let s = 0; s < segments; s += 1) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const signX = Math.tanh(cosT * 2.6);
      const signZ = Math.tanh(sinT * 2.6);
      pts.push({
        x: centerX + signX * boxHalfX + cosT * cornerR,
        z: centerZ + signZ * boxHalfZ + sinT * cornerR,
      });
    }
    ringVertices.push(pts);
  }

  // 1. Opaque inner meadow (center -> ring 0 -> ring 1): full depthWrite & shadow receiving, zero transparent overdraw.
  // Uses 4-component RGBA vertex colors (alpha = 1.0) matching the outer skirt so both ground meshes share one WebGL shader program.
  const innerPositions: number[] = [centerX, groundY, centerZ];
  const innerNormals: number[] = [0, 1, 0];
  const innerColors: number[] = [cInner.r, cInner.g, cInner.b, 1.0];
  const innerIndices: number[] = [];

  for (let r = 0; r <= 1; r += 1) {
    const col = rings[r]!.color;
    for (const pt of ringVertices[r]!) {
      innerPositions.push(pt.x, groundY, pt.z);
      innerNormals.push(0, 1, 0);
      innerColors.push(col.r, col.g, col.b, 1.0);
    }
  }
  for (let s = 0; s < segments; s += 1) {
    innerIndices.push(0, 1 + ((s + 1) % segments), 1 + s);
  }
  for (let s = 0; s < segments; s += 1) {
    const nextS = (s + 1) % segments;
    const a0 = 1 + s;
    const a1 = 1 + nextS;
    const b0 = 1 + segments + s;
    const b1 = 1 + segments + nextS;
    innerIndices.push(a0, a1, b1, a0, b1, b0);
  }

  const innerGeo = new THREE.BufferGeometry();
  innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(innerPositions, 3));
  innerGeo.setAttribute('normal', new THREE.Float32BufferAttribute(innerNormals, 3));
  innerGeo.setAttribute('color', new THREE.Float32BufferAttribute(innerColors, 4));
  innerGeo.setIndex(innerIndices);

  const innerMat = receiveShadow
    ? new THREE.MeshLambertMaterial({
        color: 0xffffff,
        vertexColors: true,
      })
    : new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
      });
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.name = 'autumn-ground-meadow';
  innerMesh.receiveShadow = receiveShadow;
  innerMesh.raycast = NOOP_RAYCAST;

  // 2. Feathered outer horizon skirt (ring 1 -> ring 4): smooth alpha 1.0 -> 0.0 fade into skyMistColor.
  const skirtPositions: number[] = [];
  const skirtNormals: number[] = [];
  const skirtColors: number[] = [];
  const skirtIndices: number[] = [];

  for (let r = 1; r < rings.length; r += 1) {
    const ring = rings[r]!;
    for (const pt of ringVertices[r]!) {
      skirtPositions.push(pt.x, groundY, pt.z);
      skirtNormals.push(0, 1, 0);
      skirtColors.push(ring.color.r, ring.color.g, ring.color.b, ring.alpha);
    }
  }
  const skirtRingCount = rings.length - 1;
  for (let r = 0; r < skirtRingCount - 1; r += 1) {
    const baseA = r * segments;
    const baseB = (r + 1) * segments;
    for (let s = 0; s < segments; s += 1) {
      const nextS = (s + 1) % segments;
      const a0 = baseA + s;
      const a1 = baseA + nextS;
      const b0 = baseB + s;
      const b1 = baseB + nextS;
      skirtIndices.push(a0, a1, b1, a0, b1, b0);
    }
  }

  const skirtGeo = new THREE.BufferGeometry();
  skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
  skirtGeo.setAttribute('normal', new THREE.Float32BufferAttribute(skirtNormals, 3));
  skirtGeo.setAttribute('color', new THREE.Float32BufferAttribute(skirtColors, 4));
  skirtGeo.setIndex(skirtIndices);

  const skirtMat = receiveShadow
    ? new THREE.MeshLambertMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
      })
    : new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
      });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.name = 'autumn-ground-skirt';
  skirtMesh.receiveShadow = receiveShadow;
  skirtMesh.renderOrder = -10;
  skirtMesh.raycast = NOOP_RAYCAST;

  const groundGroup = new THREE.Group();
  groundGroup.name = 'autumn-ground';
  groundGroup.userData = {
    kind: 'autumn-ground',
    interactive: false,
  };
  groundGroup.add(innerMesh, skirtMesh);
  disableObjectRaycasting(groundGroup);
  return groundGroup;
}

export function createKenneyEdgeMaterial(kind: 'road' | 'foliage'): THREE.LineBasicMaterial {
  const isFoliage = kind === 'foliage';
  return new THREE.LineBasicMaterial({
    color: isFoliage
      ? AUTUMN_SCENE_PALETTE.foliageEdgeColor
      : AUTUMN_SCENE_PALETTE.roadEdgeColor,
    transparent: true,
    opacity: isFoliage
      ? AUTUMN_SCENE_PALETTE.foliageEdgeOpacity
      : AUTUMN_SCENE_PALETTE.roadEdgeOpacity,
    depthWrite: false,
  });
}

class NonInteractiveEdgeLines extends THREE.LineSegments {
  override raycast(): void {
    // Decorative cel/crease outlines must never intercept pointer or placement raycasts.
  }
}

export interface ApplyKenneyCelEdgeOptions {
  readonly thresholdAngle?: number;
  readonly minSegmentLength?: number;
  readonly skipFoundationVerticalSeam?: boolean;
}

interface CreaseCacheEntry {
  readonly bucketKey: string;
  readonly isFloat64: boolean;
  readonly positionWords: Uint32Array;
  readonly indexWords: Uint32Array | null;
  readonly thresholdAngleDegrees: number;
  readonly minSegmentLength: number;
  readonly skipFoundationVerticalSeam: boolean;
  readonly creasePositions: Float32Array;
}

const creaseCacheBuckets = new Map<string, CreaseCacheEntry[]>();
const creaseCacheLru = new Set<CreaseCacheEntry>();

export function clearCreaseEdgesCache(): void {
  creaseCacheBuckets.clear();
  creaseCacheLru.clear();
}

function extractExactPositionWords(
  posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): { readonly isFloat64: boolean; readonly words: Uint32Array } {
  const count = posAttr.count;
  const isPlainFloat32 =
    !(posAttr instanceof THREE.InterleavedBufferAttribute) &&
    !posAttr.normalized &&
    posAttr.array instanceof Float32Array;
  const isFloat64 = !isPlainFloat32;
  const copy = isFloat64 ? new Float64Array(count * 3) : new Float32Array(count * 3);

  if (isPlainFloat32 && posAttr.itemSize === 3) {
    copy.set((posAttr.array as Float32Array).subarray(0, count * 3));
  } else {
    for (let i = 0; i < count; i += 1) {
      copy[i * 3] = posAttr.getX(i);
      copy[i * 3 + 1] = posAttr.getY(i);
      copy[i * 3 + 2] = posAttr.getZ(i);
    }
  }

  return {
    isFloat64,
    words: new Uint32Array(copy.buffer),
  };
}

function extractExactIndexWords(indexAttr: THREE.BufferAttribute | null): Uint32Array | null {
  if (!indexAttr) {
    return null;
  }
  const count = indexAttr.count;
  const copy = new Uint32Array(count);
  if (
    !indexAttr.normalized &&
    indexAttr.itemSize === 1 &&
    (indexAttr.array instanceof Uint16Array ||
      indexAttr.array instanceof Uint32Array ||
      indexAttr.array instanceof Uint8Array)
  ) {
    copy.set(indexAttr.array.subarray(0, count));
  } else {
    for (let i = 0; i < count; i += 1) {
      copy[i] = indexAttr.getX(i) >>> 0;
    }
  }
  return copy;
}

function hashCreaseGeometryWords(
  positionWords: Uint32Array,
  indexWords: Uint32Array | null,
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < positionWords.length; i += 1) {
    const w = positionWords[i]!;
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ (w + i), 0x85ebca6b);
  }
  h1 = Math.imul(h1 ^ (indexWords ? indexWords.length : 0xffffffff), 0x01000193);
  if (indexWords) {
    for (let i = 0; i < indexWords.length; i += 1) {
      const w = indexWords[i]!;
      h1 = Math.imul(h1 ^ w, 0x01000193);
      h2 = Math.imul(h2 ^ (w + i), 0xc2b2ae35);
    }
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function uint32ArraysEqual(a: Uint32Array | null, b: Uint32Array | null): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function lookupCreaseCache(
  bucketKey: string,
  isFloat64: boolean,
  positionWords: Uint32Array,
  indexWords: Uint32Array | null,
  thresholdAngleDegrees: number,
  minSegmentLength: number,
  skipFoundationVerticalSeam: boolean,
): Float32Array | undefined {
  const bucket = creaseCacheBuckets.get(bucketKey);
  if (!bucket) {
    return undefined;
  }
  for (const entry of bucket) {
    if (
      entry.isFloat64 === isFloat64 &&
      Object.is(entry.thresholdAngleDegrees, thresholdAngleDegrees) &&
      Object.is(entry.minSegmentLength, minSegmentLength) &&
      entry.skipFoundationVerticalSeam === skipFoundationVerticalSeam &&
      uint32ArraysEqual(entry.positionWords, positionWords) &&
      uint32ArraysEqual(entry.indexWords, indexWords)
    ) {
      creaseCacheLru.delete(entry);
      creaseCacheLru.add(entry);
      return entry.creasePositions;
    }
  }
  return undefined;
}

function storeCreaseCache(entry: CreaseCacheEntry): void {
  while (creaseCacheLru.size >= MAX_CREASE_CACHE_ENTRIES) {
    const oldest = creaseCacheLru.values().next().value;
    if (!oldest) {
      break;
    }
    creaseCacheLru.delete(oldest);
    const oldestBucket = creaseCacheBuckets.get(oldest.bucketKey);
    if (oldestBucket) {
      const idx = oldestBucket.indexOf(oldest);
      if (idx >= 0) {
        oldestBucket.splice(idx, 1);
      }
      if (oldestBucket.length === 0) {
        creaseCacheBuckets.delete(oldest.bucketKey);
      }
    }
  }

  let bucket = creaseCacheBuckets.get(entry.bucketKey);
  if (!bucket) {
    bucket = [];
    creaseCacheBuckets.set(entry.bucketKey, bucket);
  }
  bucket.push(entry);
  creaseCacheLru.add(entry);
}

/**
 * Extracts position-welded, deduplicated crease and boundary edges from `geometry`:
 * - Welds vertices by 3D position (`1e-4` precision) across UV/normal splits so coplanar
 *   texture/color seams (e.g. crosswalk stripes on flat asphalt) are never drawn as false edges
 *   and 90-degree edges are never double-emitted.
 * - Filters out ultra-short subpixel micro-steps (`< minSegmentLength`, default `0.035`) that add
 *   visual noise and trigger software-WebGL (SwiftShader) subpixel `GL_LINES` slope artifacts.
 */
export function buildCleanCreaseEdgesGeometry(
  geometry: THREE.BufferGeometry,
  thresholdAngleDegrees: number = 32,
  minSegmentLength: number = 0.035,
  skipFoundationVerticalSeam: boolean = false,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return new THREE.BufferGeometry();
  }

  const indexAttr = geometry.getIndex();
  const { isFloat64, words: positionWords } = extractExactPositionWords(posAttr);
  const indexWords = extractExactIndexWords(indexAttr);
  const contentHash = hashCreaseGeometryWords(positionWords, indexWords);
  const bucketKey = `${Number(isFloat64)}:${posAttr.count}:${indexWords ? indexWords.length : -1}:${contentHash}:${thresholdAngleDegrees}:${minSegmentLength}:${Number(skipFoundationVerticalSeam)}`;

  const cachedPositions = lookupCreaseCache(
    bucketKey,
    isFloat64,
    positionWords,
    indexWords,
    thresholdAngleDegrees,
    minSegmentLength,
    skipFoundationVerticalSeam,
  );
  if (cachedPositions) {
    const cachedGeo = new THREE.BufferGeometry();
    cachedGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(cachedPositions.slice(), 3),
    );
    return cachedGeo;
  }

  const precision = 10000;
  const thresholdDot = Math.cos((thresholdAngleDegrees * Math.PI) / 180);
  const minLenSq = minSegmentLength * minSegmentLength;

  const vertCount = indexAttr ? indexAttr.count : posAttr.count;
  const triCount = Math.floor(vertCount / 3);

  const canonicalCoords: Array<readonly [number, number, number]> = [];
  const weldedIndexByKey = new Map<string, number>();

  const getWeldedVertex = (rawIdx: number): number => {
    const x = posAttr.getX(rawIdx);
    const y = posAttr.getY(rawIdx);
    const z = posAttr.getZ(rawIdx);
    const key = `${Math.round(x * precision)},${Math.round(y * precision)},${Math.round(z * precision)}`;
    const existing = weldedIndexByKey.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const id = canonicalCoords.length;
    canonicalCoords.push([x, y, z]);
    weldedIndexByKey.set(key, id);
    return id;
  };

  interface EdgeRecord {
    readonly a: number;
    readonly b: number;
    readonly normals: Array<readonly [number, number, number]>;
  }

  const edgeMap = new Map<string, EdgeRecord>();
  const seenUnorderedTriangles = new Set<string>();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  for (let t = 0; t < triCount; t += 1) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    const w0 = getWeldedVertex(i0);
    const w1 = getWeldedVertex(i1);
    const w2 = getWeldedVertex(i2);
    if (w0 === w1 || w1 === w2 || w2 === w0) {
      continue;
    }

    // UnityGLTF exports double-sided duplicate triangles with reversed winding; deduplicate unordered triples.
    const sortedA = Math.min(w0, w1, w2);
    const sortedC = Math.max(w0, w1, w2);
    const sortedB = w0 + w1 + w2 - sortedA - sortedC;
    const triKey = `${sortedA}:${sortedB}:${sortedC}`;
    if (seenUnorderedTriangles.has(triKey)) {
      continue;
    }
    seenUnorderedTriangles.add(triKey);

    const c0 = canonicalCoords[w0]!;
    const c1 = canonicalCoords[w1]!;
    const c2 = canonicalCoords[w2]!;
    vA.set(c0[0], c0[1], c0[2]);
    vB.set(c1[0], c1[1], c1[2]);
    vC.set(c2[0], c2[1], c2[2]);

    cb.subVectors(vC, vB);
    ab.subVectors(vA, vB);
    cb.cross(ab);
    const len = cb.length();
    if (len <= 1e-10) {
      continue;
    }
    const normal: readonly [number, number, number] = [cb.x / len, cb.y / len, cb.z / len];

    const pairs: ReadonlyArray<readonly [number, number]> = [
      [w0, w1],
      [w1, w2],
      [w2, w0],
    ];
    for (const [u, v] of pairs) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const edgeKey = `${lo}:${hi}`;
      let record = edgeMap.get(edgeKey);
      if (!record) {
        record = { a: lo, b: hi, normals: [] };
        edgeMap.set(edgeKey, record);
      }
      record.normals.push(normal);
    }
  }

  const linePositions: number[] = [];
  for (const record of edgeMap.values()) {
    const pA = canonicalCoords[record.a]!;
    const pB = canonicalCoords[record.b]!;
    const dx = pB[0] - pA[0];
    const dy = pB[1] - pA[1];
    const dz = pB[2] - pA[2];
    if (dx * dx + dy * dy + dz * dz < minLenSq) {
      continue;
    }
    if (
      skipFoundationVerticalSeam &&
      (Math.max(pA[1], pB[1]) <= 0.005 ||
        (Math.abs(dx) < 1e-3 && Math.abs(dz) < 1e-3 && Math.max(pA[1], pB[1]) <= 0.225))
    ) {
      continue;
    }

    const n0 = record.normals[0]!;
    // Ignore flat horizontal T-junction triangulation seams (single-normal edges on +Y/-Y planes).
    let isCrease = record.normals.length === 1 && Math.abs(n0[1]) <= 0.98;
    if (!isCrease && record.normals.length > 1) {
      for (let i = 1; i < record.normals.length; i += 1) {
        const ni = record.normals[i]!;
        const absDot = Math.abs(n0[0] * ni[0] + n0[1] * ni[1] + n0[2] * ni[2]);
        if (absDot <= thresholdDot) {
          isCrease = true;
          break;
        }
      }
    }

    if (isCrease) {
      linePositions.push(pA[0], pA[1], pA[2], pB[0], pB[1], pB[2]);
    }
  }

  const packed = new Float32Array(linePositions);
  storeCreaseCache({
    bucketKey,
    isFloat64,
    positionWords,
    indexWords,
    thresholdAngleDegrees,
    minSegmentLength,
    skipFoundationVerticalSeam,
    creasePositions: packed,
  });

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute('position', new THREE.Float32BufferAttribute(packed.slice(), 3));
  return outGeo;
}

/**
 * Attaches crisp, non-interactive crease/silhouette ink lines
 * to every `THREE.Mesh` under `root` (idempotently on templates so cloned instances
 * share the template's crease `BufferGeometry` and `edgeMaterial`), and configures `polygonOffset`
 * on host `MeshStandardMaterial`s to eliminate Z-fighting.
 */
export function applyKenneyCelEdgeStyling(
  root: THREE.Object3D,
  edgeMaterial: THREE.LineBasicMaterial,
  options: ApplyKenneyCelEdgeOptions = {},
): number {
  const thresholdAngle = options.thresholdAngle ?? 32;
  const minSegmentLength = options.minSegmentLength ?? 0.035;
  const skipFoundationVerticalSeam = options.skipFoundationVerticalSeam ?? false;
  const meshes: THREE.Mesh[] = [];

  root.traverse((child) => {
    if (child instanceof THREE.Mesh && child.userData?.[KENNEY_CEL_EDGE_FLAG] !== true) {
      meshes.push(child);
    }
  });

  let addedCount = 0;
  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) {
      if (mat instanceof THREE.Material) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = 1;
        mat.polygonOffsetUnits = 1;
      }
    }

    const alreadyStyled = mesh.children.some(
      (child) => child.userData?.[KENNEY_CEL_EDGE_FLAG] === true,
    );
    if (alreadyStyled) {
      continue;
    }

    const edgesGeometry = buildCleanCreaseEdgesGeometry(
      mesh.geometry,
      thresholdAngle,
      minSegmentLength,
      skipFoundationVerticalSeam,
    );
    if ((edgesGeometry.getAttribute('position')?.count ?? 0) === 0) {
      edgesGeometry.dispose();
      continue;
    }
    const edgeLines = new NonInteractiveEdgeLines(edgesGeometry, edgeMaterial);
    edgeLines.name = 'kenney-cel-edge';
    edgeLines.renderOrder = 1;
    edgeLines.userData = {
      [KENNEY_CEL_EDGE_FLAG]: true,
      interactive: false,
    };
    mesh.add(edgeLines);
    addedCount += 1;
  }

  return addedCount;
}

export function countKenneyCelEdges(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((child) => {
    if (
      child instanceof THREE.LineSegments &&
      child.userData?.[KENNEY_CEL_EDGE_FLAG] === true
    ) {
      count += 1;
    }
  });
  return count;
}

function hashSlot(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

export interface AutumnFoliagePlacement {
  readonly assetId: NatureAutumnTreeAssetId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
  readonly scale: number;
}

/** Keep the perimeter tree arrangement stable as the player paints and clears individual cells. */
export function autumnFoliageOutsidePaint(city: CityDefinition): (x: number, z: number) => boolean {
  const painted = new Set((city.scenery ?? []).map(gridCoordKey));
  return (x, z) => !painted.has(gridCoordKey({
    x: Math.floor(x / city.cellSize + 0.5),
    z: Math.floor(z / city.cellSize + 0.5),
  }));
}

/**
 * Deterministically plans bounded, strictly off-grid decorative autumn tree placements
 * around all 4 sides and 4 corners of `bounds`.
 *
 * Every placement is guaranteed to sit outside `[minX - 0.5, maxX + 0.5] x [minZ - 0.5, maxZ + 0.5]`
 * (including scaled XZ canopy bounds) and outside Mode 2's `±0.75` car travel margin,
 * while seating each tree base flush on the autumn ground via `KENNEY_NATURE_KIT_PROVENANCE.groundOffsetY`.
 */
export function planAutumnFoliagePlacements(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
): readonly AutumnFoliagePlacement[] {
  const effective = bounds ?? DEFAULT_AUTUMN_GRID_BOUNDS;
  const safeCell = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : GRID_CELL_SIZE;

  const westEdge = (effective.minX - 0.5) * safeCell;
  const eastEdge = (effective.maxX + 0.5) * safeCell;
  const northEdge = (effective.minZ - 0.5) * safeCell;
  const southEdge = (effective.maxZ + 0.5) * safeCell;

  const spanX = Math.max(1, eastEdge - westEdge);
  const spanZ = Math.max(1, southEdge - northEdge);
  const groundY = AUTUMN_GROUND_Y_FACTOR * safeCell;
  const baseSeed =
    effective.minX * 73856093 ^
    effective.maxX * 19349663 ^
    effective.minZ * 83492791 ^
    effective.maxZ * 26544357;

  const placements: AutumnFoliagePlacement[] = [];
  let slotIndex = 0;

  const pushPlacement = (
    assetId: NatureAutumnTreeAssetId,
    x: number,
    z: number,
    minScale: number,
    maxScale: number,
  ): void => {
    if (placements.length >= MAX_AUTUMN_FOLIAGE_INSTANCES) {
      return;
    }
    const rScale = hashSlot(baseSeed + slotIndex * 37 + 11);
    const rYaw = hashSlot(baseSeed + slotIndex * 53 + 29);
    slotIndex += 1;

    const scale = Number(((minScale + (maxScale - minScale) * rScale) * safeCell).toFixed(4));
    const y = Number(
      (groundY + KENNEY_NATURE_KIT_PROVENANCE.groundOffsetY * scale).toFixed(4),
    );
    const yawRadians = Number((rYaw * Math.PI * 2).toFixed(4));

    placements.push({
      assetId,
      x: Number(x.toFixed(4)),
      y,
      z: Number(z.toFixed(4)),
      yawRadians,
      scale,
    });
  };

  // 1. North backdrop grove (primary + staggered outer accent trees).
  const northCount = Math.min(5, Math.max(4, Math.round(spanX / (2.0 * safeCell))));
  for (let i = 0; i < northCount; i += 1) {
    const t = (i + 0.5) / northCount;
    const jitterX = (hashSlot(baseSeed + i * 17 + 3) - 0.5) * 0.34 * safeCell;
    const x = westEdge + t * spanX + jitterX;
    const depthOffset = (0.64 + (i % 2) * 0.48 + hashSlot(baseSeed + i * 19 + 5) * 0.24) * safeCell;
    const species = MAIN_PERIMETER_SPECIES[(i * 3) % MAIN_PERIMETER_SPECIES.length]!;
    pushPlacement(species, x, northEdge - depthOffset, 0.58, 0.74);
  }

  // 2. South foreground grove (compact low-profile trees clearly visible in Mode 2 start & Stage edge).
  const southCount = Math.min(5, Math.max(5, Math.round(spanX / (1.4 * safeCell))));
  for (let i = 0; i < southCount; i += 1) {
    const t = (i + 0.5) / southCount;
    const jitterX = (hashSlot(baseSeed + i * 23 + 101) - 0.5) * 0.28 * safeCell;
    const x = westEdge + t * spanX + jitterX;
    const depthOffset = (0.58 + (i % 2) * 0.22 + hashSlot(baseSeed + i * 31 + 107) * 0.14) * safeCell;
    const species = SOUTH_FOREGROUND_SPECIES[i % SOUTH_FOREGROUND_SPECIES.length]!;
    pushPlacement(species, x, southEdge + depthOffset, 0.46, 0.54);
  }

  // 3. West flank grove.
  const sideCount = Math.min(4, Math.max(3, Math.round(spanZ / (2.4 * safeCell))));
  for (let i = 0; i < sideCount; i += 1) {
    const t = (i + 0.5) / sideCount;
    const jitterZ = (hashSlot(baseSeed + i * 41 + 211) - 0.5) * 0.3 * safeCell;
    const z = northEdge + t * spanZ + jitterZ;
    const depthOffset = (0.62 + (i % 2) * 0.44 + hashSlot(baseSeed + i * 43 + 223) * 0.2) * safeCell;
    const species = MAIN_PERIMETER_SPECIES[(i * 3 + 1) % MAIN_PERIMETER_SPECIES.length]!;
    pushPlacement(species, westEdge - depthOffset, z, 0.54, 0.7);
  }

  // 4. East flank grove.
  for (let i = 0; i < sideCount; i += 1) {
    const t = (i + 0.5) / sideCount;
    const jitterZ = (hashSlot(baseSeed + i * 47 + 307) - 0.5) * 0.3 * safeCell;
    const z = northEdge + t * spanZ + jitterZ;
    const depthOffset = (0.62 + ((i + 1) % 2) * 0.44 + hashSlot(baseSeed + i * 59 + 313) * 0.2) * safeCell;
    const species = MAIN_PERIMETER_SPECIES[(i * 3 + 2) % MAIN_PERIMETER_SPECIES.length]!;
    pushPlacement(species, eastEdge + depthOffset, z, 0.54, 0.7);
  }

  // 5. Four corner trees anchoring the miniature diorama silhouette.
  const corners: ReadonlyArray<{
    readonly cx: number;
    readonly cz: number;
    readonly sx: -1 | 1;
    readonly sz: -1 | 1;
    readonly compact: boolean;
  }> = [
    { cx: westEdge, cz: northEdge, sx: -1, sz: -1, compact: false },
    { cx: eastEdge, cz: northEdge, sx: 1, sz: -1, compact: false },
    { cx: westEdge, cz: southEdge, sx: -1, sz: 1, compact: true },
    { cx: eastEdge, cz: southEdge, sx: 1, sz: 1, compact: true },
  ];

  for (let c = 0; c < corners.length; c += 1) {
    const corner = corners[c]!;
    const primarySpecies = corner.compact
      ? SOUTH_FOREGROUND_SPECIES[(c + 1) % SOUTH_FOREGROUND_SPECIES.length]!
      : MAIN_PERIMETER_SPECIES[(c * 2 + 1) % MAIN_PERIMETER_SPECIES.length]!;

    pushPlacement(
      primarySpecies,
      corner.cx + corner.sx * 0.68 * safeCell,
      corner.cz + corner.sz * 0.66 * safeCell,
      corner.compact ? 0.48 : 0.6,
      corner.compact ? 0.56 : 0.72,
    );
  }

  return placements;
}

interface CachedTreeMeshPrototype {
  readonly name: string;
  readonly matrix: THREE.Matrix4;
  readonly positions: Float32Array;
  readonly normals: Float32Array | null;
  readonly indices: Uint16Array | Uint32Array | null;
  readonly creasePositions: Float32Array;
  readonly materialName: string;
  readonly linearColorR: number;
  readonly linearColorG: number;
  readonly linearColorB: number;
  readonly roughness: number;
}

// Bounded in-memory cache of pre-parsed immutable Nature Kit tree prototypes (~80 KB total).
// Avoids redundant GLTFLoader.parseAsync & edge-extraction passes across repeated Stage/Race remounts
// while producing independent disposable Three.js BufferGeometry & Material instances per scene.
const natureTreePrototypeCache = new Map<string, Promise<readonly CachedTreeMeshPrototype[]>>();

export function clearAutumnFoliageBinaryCache(): void {
  natureTreePrototypeCache.clear();
}

function loadCachedNatureTreePrototype(
  resolvedUrl: string,
): Promise<readonly CachedTreeMeshPrototype[]> {
  const cached = natureTreePrototypeCache.get(resolvedUrl);
  if (cached) {
    return cached;
  }

  if (natureTreePrototypeCache.size >= MAX_GLB_BINARY_CACHE_ENTRIES) {
    const oldestKey = natureTreePrototypeCache.keys().next().value;
    if (oldestKey !== undefined) {
      natureTreePrototypeCache.delete(oldestKey);
    }
  }

  const slashIndex = resolvedUrl.lastIndexOf('/');
  const resourcePath = slashIndex >= 0 ? resolvedUrl.slice(0, slashIndex + 1) : '';

  const pending = (async (): Promise<readonly CachedTreeMeshPrototype[]> => {
    const response = await fetch(resolvedUrl);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching "${resolvedUrl}"`);
    }
    const buffer = await response.arrayBuffer();
    if (
      buffer.byteLength < 12 ||
      new DataView(buffer).getUint32(0, true) !== GLTF_BINARY_MAGIC
    ) {
      throw new Error(`Invalid glTF binary header for "${resolvedUrl}"`);
    }

    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(buffer, resourcePath);
    normalizeNatureKitMaterials(gltf.scene);
    gltf.scene.updateMatrixWorld(true);

    const meshPrototypes: CachedTreeMeshPrototype[] = [];
    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) {
        return;
      }
      const posAttr = child.geometry.getAttribute('position');
      if (!posAttr) {
        return;
      }
      const normAttr = child.geometry.getAttribute('normal');
      const idxAttr = child.geometry.getIndex();
      const creaseGeo = buildCleanCreaseEdgesGeometry(child.geometry, 34, 0.035, false);
      const creaseAttr = creaseGeo.getAttribute('position');
      const creasePositions = creaseAttr
        ? new Float32Array(creaseAttr.array as ArrayLike<number>)
        : new Float32Array(0);
      creaseGeo.dispose();

      const rawMat = Array.isArray(child.material) ? child.material[0] : child.material;
      const stdMat =
        rawMat instanceof THREE.MeshStandardMaterial
          ? rawMat
          : new THREE.MeshStandardMaterial();

      const positions = new Float32Array(posAttr.count * 3);
      for (let i = 0; i < posAttr.count; i += 1) {
        positions[i * 3] = posAttr.getX(i);
        positions[i * 3 + 1] = posAttr.getY(i);
        positions[i * 3 + 2] = posAttr.getZ(i);
      }

      let normals: Float32Array | null = null;
      if (normAttr) {
        normals = new Float32Array(normAttr.count * 3);
        for (let i = 0; i < normAttr.count; i += 1) {
          normals[i * 3] = normAttr.getX(i);
          normals[i * 3 + 1] = normAttr.getY(i);
          normals[i * 3 + 2] = normAttr.getZ(i);
        }
      }

      let indices: Uint16Array | Uint32Array | null = null;
      if (idxAttr) {
        indices =
          posAttr.count > 65535
            ? new Uint32Array(idxAttr.array as ArrayLike<number>)
            : new Uint16Array(idxAttr.array as ArrayLike<number>);
      }

      meshPrototypes.push({
        name: child.name,
        matrix: child.matrixWorld.clone(),
        positions,
        normals,
        indices,
        creasePositions,
        materialName: stdMat.name,
        linearColorR: stdMat.color.r,
        linearColorG: stdMat.color.g,
        linearColorB: stdMat.color.b,
        roughness: stdMat.roughness,
      });
    });

    const parsedRoots = gltf.scenes?.length ? gltf.scenes : [gltf.scene];
    disposeObject3DResources(parsedRoots);
    return meshPrototypes;
  })();

  const guarded = pending.catch((err: unknown) => {
    if (natureTreePrototypeCache.get(resolvedUrl) === guarded) {
      natureTreePrototypeCache.delete(resolvedUrl);
    }
    throw err;
  });

  natureTreePrototypeCache.set(resolvedUrl, guarded);
  return guarded;
}

function instantiateNatureTemplateFromPrototype(
  assetId: NatureAssetId,
  prototypes: readonly CachedTreeMeshPrototype[],
  edgeMaterial: THREE.LineBasicMaterial | null | undefined,
  castShadow: boolean,
  sharedMaterials: Map<string, THREE.MeshStandardMaterial>,
): THREE.Group {
  const root = new THREE.Group();
  root.name = `template-${assetId}`;
  const canopyHex = AUTUMN_CANOPY_SRGB_BY_ASSET[assetId as NatureAutumnTreeAssetId];

  let totalCreaseFloats = 0;
  if (edgeMaterial) {
    for (const proto of prototypes) {
      totalCreaseFloats += proto.creasePositions.length;
    }
  }
  const mergedCreasePositions =
    totalCreaseFloats > 0 ? new Float32Array(totalCreaseFloats) : null;
  let creaseWriteOffset = 0;
  const edgeVec = new THREE.Vector3();

  for (const proto of prototypes) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(proto.positions.slice(), 3));
    if (proto.normals) {
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(proto.normals.slice(), 3));
    }
    if (proto.indices) {
      geometry.setIndex(new THREE.BufferAttribute(proto.indices.slice(), 1));
    }

    const isCanopy = proto.materialName === 'leafsFall';
    const recolor = isCanopy && canopyHex !== undefined;
    const materialKey = recolor
      ? `canopy:${canopyHex}:${proto.roughness}`
      : `${proto.materialName}:${proto.linearColorR.toFixed(5)},${proto.linearColorG.toFixed(5)},${proto.linearColorB.toFixed(5)}:${proto.roughness}`;
    let material = sharedMaterials.get(materialKey);
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        name: proto.materialName,
        metalness: 0,
        roughness: proto.roughness,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      if (recolor) {
        material.color.setHex(canopyHex, THREE.SRGBColorSpace);
      } else {
        material.color.setRGB(proto.linearColorR, proto.linearColorG, proto.linearColorB);
      }
      sharedMaterials.set(materialKey, material);
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = proto.name;
    mesh.applyMatrix4(proto.matrix);
    mesh.castShadow = castShadow && isCanopy;
    mesh.receiveShadow = false;

    if (mergedCreasePositions && proto.creasePositions.length > 0) {
      const src = proto.creasePositions;
      for (let i = 0; i < src.length; i += 3) {
        edgeVec.set(src[i]!, src[i + 1]!, src[i + 2]!).applyMatrix4(proto.matrix);
        mergedCreasePositions[creaseWriteOffset] = edgeVec.x;
        mergedCreasePositions[creaseWriteOffset + 1] = edgeVec.y;
        mergedCreasePositions[creaseWriteOffset + 2] = edgeVec.z;
        creaseWriteOffset += 3;
      }
    }

    root.add(mesh);
  }

  if (edgeMaterial && mergedCreasePositions && creaseWriteOffset > 0) {
    const edgesGeometry = new THREE.BufferGeometry();
    edgesGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(mergedCreasePositions, 3),
    );
    const edgeLines = new NonInteractiveEdgeLines(edgesGeometry, edgeMaterial);
    edgeLines.name = 'kenney-cel-edge';
    edgeLines.renderOrder = 1;
    edgeLines.userData = {
      [KENNEY_CEL_EDGE_FLAG]: true,
      interactive: false,
    };
    root.add(edgeLines);
  }

  disableObjectRaycasting(root);
  return root;
}

export interface LoadAutumnFoliageTemplatesOptions {
  readonly assetBaseUrl?: string;
  readonly assetIds?: Iterable<NatureAutumnTreeAssetId>;
  readonly edgeMaterial?: THREE.LineBasicMaterial | null;
  readonly castShadow?: boolean;
  readonly isAbandoned?: () => boolean;
}

export interface LoadedNatureKitTemplates<Id extends NatureAssetId> {
  readonly templates: ReadonlyMap<Id, THREE.Object3D>;
  readonly templateRoots: readonly THREE.Object3D[];
}

/**
 * Loads, normalizes (`normalizeNatureKitMaterials`), cel-outlines, and caches per-scene
 * `THREE.Object3D` templates for the requested Nature Kit fall tree GLBs.
 *
 * Resilient by design: individual missing/failed decorative foliage assets degrade gracefully
 * without failing city editing or racing, and late completions after `isAbandoned()` dispose
 * their parsed Three.js geometries and materials immediately.
 */
export function loadAutumnFoliageTemplates(
  options: LoadAutumnFoliageTemplatesOptions,
): Promise<LoadedNatureKitTemplates<NatureAutumnTreeAssetId>> {
  return loadNatureKitTemplates({ ...options, assetIds: options.assetIds ?? ALL_AUTUMN_TREE_IDS });
}

export async function loadNatureKitTemplates<Id extends NatureAssetId>(
  options: Omit<LoadAutumnFoliageTemplatesOptions, 'assetIds'> & { readonly assetIds: Iterable<Id> },
): Promise<LoadedNatureKitTemplates<Id>> {
  const assetBaseUrl = options.assetBaseUrl ?? import.meta.env.BASE_URL;
  const requestedIds = [...new Set(options.assetIds)];
  const castShadow = options.castShadow ?? false;
  const isAbandoned = options.isAbandoned ?? (() => false);

  if (isAbandoned() || requestedIds.length === 0) {
    return { templates: new Map(), templateRoots: [] };
  }

  const templates = new Map<Id, THREE.Object3D>();
  const templateRoots: THREE.Object3D[] = [];
  const sharedMaterials = new Map<string, THREE.MeshStandardMaterial>();

  await Promise.all(
    requestedIds.map(async (assetId) => {
      const definition = NATURE_KIT_CATALOG[assetId];
      if (!definition || isAbandoned()) {
        return;
      }

      const resolvedUrl = resolveAssetUrl(definition.modelUrl, assetBaseUrl);

      let prototypes: readonly CachedTreeMeshPrototype[];
      try {
        prototypes = await loadCachedNatureTreePrototype(resolvedUrl);
      } catch {
        return;
      }

      if (isAbandoned() || prototypes.length === 0) {
        return;
      }

      const templateRoot = instantiateNatureTemplateFromPrototype(
        assetId,
        prototypes,
        options.edgeMaterial,
        castShadow,
        sharedMaterials,
      );
      templates.set(assetId, templateRoot);
      templateRoots.push(templateRoot);
    }),
  );

  if (isAbandoned()) {
    disposeObject3DResources(templateRoots);
    return { templates: new Map(), templateRoots: [] };
  }

  return { templates, templateRoots };
}

/**
 * Populates `targetGroup` with non-interactive frustum-culled cloned instances of `placements`
 * sharing the template `BufferGeometry`, crease `BufferGeometry`, and `Material` lifetimes.
 */
export function populateAutumnFoliageGroup(
  targetGroup: THREE.Group,
  placements: readonly AutumnFoliagePlacement[],
  templates: ReadonlyMap<NatureAutumnTreeAssetId, THREE.Object3D>,
): number {
  targetGroup.clear();
  targetGroup.name = 'autumn-foliage';
  targetGroup.userData = {
    kind: 'autumn-foliage',
    interactive: false,
    treeCount: 0,
  };

  if (templates.size === 0 || placements.length === 0) {
    return 0;
  }

  const fallbackTemplateEntry = templates.entries().next().value as
    | [NatureAutumnTreeAssetId, THREE.Object3D]
    | undefined;
  let placedCount = 0;

  for (let i = 0; i < placements.length; i += 1) {
    const placement = placements[i]!;
    const template = templates.get(placement.assetId) ?? fallbackTemplateEntry?.[1];
    const resolvedAssetId = templates.has(placement.assetId)
      ? placement.assetId
      : fallbackTemplateEntry?.[0];
    if (!template || !resolvedAssetId) {
      continue;
    }

    const instance = template.clone(true);
    instance.position.set(placement.x, placement.y, placement.z);
    instance.rotation.set(0, placement.yawRadians, 0);
    instance.scale.setScalar(placement.scale);
    instance.name = `autumn-tree-${resolvedAssetId}-${i}`;
    instance.userData = {
      kind: 'decorative-foliage',
      assetId: resolvedAssetId,
      interactive: false,
    };
    disableObjectRaycasting(instance);
    targetGroup.add(instance);
    placedCount += 1;
  }

  targetGroup.userData = {
    kind: 'autumn-foliage',
    interactive: false,
    treeCount: placedCount,
  };
  return placedCount;
}
