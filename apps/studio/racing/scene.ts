import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  generateBuildingDescriptor,
  getRoadBlockPiece,
  type BuildingBlockPieceId,
  type CityDefinition,
  type GridBounds,
  type PlacedRoadBlock,
} from '../../../src/city/index.js';
import { createHeightProfile, PAVEMENT_HEIGHT } from '../../../src/city/profile.js';
import type { SceneryObject } from '../../../src/city/scenery.js';
import { WOODLAND_TREES } from '../../../src/city/woodland.js';
import { createFollowCameraState, getFollowCameraPose, stepFollowCamera } from '../../../src/mode2/camera.js';
import { CAR_PAINTS } from '../../../src/mode2/carPaint.js';
import { CAR_ARCHETYPES } from '../../../src/mode2/cars.js';
import { createCarModel } from '../../../src/mode2/scene.js';
import {
  createKenneyEdgeMaterial,
  NOOP_RAYCAST,
  shouldEnableWebGlAntialias,
} from '../../../src/render/autumnScenery.js';
import { createCityTerrain } from '../../../src/render/cityTerrain.js';
import { disposeObject3DResources } from '../../../src/render/dispose.js';
import {
  computeGridSceneBounds,
  createCarContactShadow,
  createCarGlowRig,
  createGraphicStyle,
  defaultGraphicPreset,
  type GraphicPreset,
} from '../../../src/render/graphicStyle.js';
import { loadWoodlandTemplates, type WoodlandTemplates } from '../../../src/render/paintedWoodland.js';
import {
  builderAtmosphere,
  chaseAtmosphere,
  createPostProcessing,
  northernDuskPostProcessingPreset,
  type PostProcessingPreset,
} from '../../../src/render/postProcessing.js';
import { createProceduralBuilding, styleProceduralBuilding } from '../../../src/render/proceduralBuilding.js';
import { extractRoadSurface } from '../../../src/render/roadSurface.js';
import {
  applyTabletopCameraFrame,
  computeTabletopCameraFrame,
  resolveAssetUrl,
} from '../../../src/stage/assets.js';
import type { NatureAssetId } from '../../../src/stage/kenneyKits.js';
import { loadPiece } from '../../../src/stage/loadPiece.js';
import { placeCityPiece, prepareLoadedPieceModel } from '../../../src/stage/pieceRendering.js';
import {
  CHECKPOINT_PAINT_LIFT,
  CHECKPOINT_PAINT_WIDTH,
  CHECKPOINT_TILE_ANCHOR,
  createCheckpointAssembly,
  createCheckpointPaintTexture,
  type CheckpointAssembly,
} from './checkpoint.js';
import { ARCH_LOCAL_BOUNDS, createArchPaintMaterial, STRIPE_PALETTE } from './paint.js';
import type { ApproachDistance, LightingId, MarkerKind, MarkerStudyState } from './state.js';

export interface ArchLabelAnchor {
  /** Viewport-relative CSS pixel anchor at the upper crown peak of the Builder arch. */
  readonly x: number;
  readonly y: number;
  /** Highest viewport-relative CSS pixel Y of the projected arch top envelope. */
  readonly archTopY: number;
  /** Viewport CSS dimensions used for projection. */
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface CheckpointStrokeAnchor {
  /** Viewport-relative CSS pixel anchor at the centre of the checkpoint tile. */
  readonly x: number;
  readonly y: number;
  /** Projected horizontal width in CSS pixels before viewport minimum floors. */
  readonly width: number;
  /** Viewport CSS dimensions used for projection. */
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface MarkerStudyAnchors {
  readonly archLabel: ArchLabelAnchor | null;
  readonly checkpointStroke: CheckpointStrokeAnchor | null;
}

const ARCH_ASSET_PATH = '/studio/_assets/apps/studio/racing/assets/overhead-arch-striped.glb';
/** Uniform scale matching production gantry height (0.608 vs overhead-lights 0.684) and clearing the 0.80 road. */
const ARCH_SCALE = 0.22;
const PAINT_LIFT = 0.002;
const CHECKER_WIDTH = 0.78;
const CHECKER_COLS = 10;
const CHECKER_ROWS = 2;
const CHECKER_DEPTH = (CHECKER_WIDTH / CHECKER_COLS) * CHECKER_ROWS;

// Production sports car positioned close behind the south edge of the finish stripe (+0.078).
const CAR_X = 0;
const CAR_Z = 0.48;
const CAR_HEADING = 0;
const CAR_COLOR = CAR_PAINTS.sports[0].color;

// Rear-quarter offset along the sports car matches its visible Chase silhouette width.
const CHECKPOINT_STROKE_CAR_OFFSET_Z = 0.06;

// Player-car width multiples for distant Checkpoint Chase HUD bands; Close matches the painted tile.
const CHECKPOINT_STROKE_CAR_MULTIPLIERS: Readonly<Record<Exclude<ApproachDistance, 'close'>, number>> = Object.freeze({
  long: 1,
  far: 1.5,
  approach: 2,
});

// Checkpoint Chase distances pull the car and follow camera back together along the open straight.
const CHECKPOINT_CAR_Z: Readonly<Record<ApproachDistance, number>> = Object.freeze({
  long: 12,
  far: 2.75,
  approach: 1.65,
  close: 1.0,
});

function waitForDisplayFont(signal: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 1200);
    signal.addEventListener('abort', finish, { once: true });
    document.fonts.load('italic 900 128px Kanit').then(finish, finish);
  });
}

// Scene-local Northern Dusk preset: clean neutral skylight, restrained low rose-gold edge,
// detailed dark cobalt-indigo shadows and cool autumn air without mutating production defaults.
const refinedNorthernDuskPreset: Readonly<GraphicPreset> = Object.freeze({
  ...defaultGraphicPreset,
  sunsetBlend: 0.38,
  lowBand: 0.42,
  highBand: 0.54,
  sunElevation: 18,
  shadowTint: '#4b587e',
  skyHorizon: '#9cb1cf',
  skyZenith: '#1e346b',
  rimStrength: 0.24,
  specStrength: 0.56,
  bloomStrength: 0.24,
});

const refinedPostProcessingPreset: Readonly<PostProcessingPreset> = Object.freeze({
  ...northernDuskPostProcessingPreset,
  bloomThreshold: 1.08,
  bloomStrength: 0.24,
});

function applySceneLighting(
  scene: THREE.Scene,
  style: ReturnType<typeof createGraphicStyle>,
  lighting: LightingId,
): void {
  const preset = lighting === 'refined' ? refinedNorthernDuskPreset : defaultGraphicPreset;
  // setPreset resets sun, hemisphere fill, sky, fog and shadow uniforms on this scene's rig.
  style.setPreset(preset);
  if (lighting !== 'refined') return;

  const sun = scene.getObjectByName('graphic-sun');
  if (sun instanceof THREE.DirectionalLight) {
    sun.color.setHex(0xf5f2f4);
    sun.intensity = 1.08;
  }
  const fill = scene.children.find(
    (child): child is THREE.HemisphereLight => child instanceof THREE.HemisphereLight,
  );
  if (fill) {
    fill.color.setHex(0x9bb8eb);
    fill.groundColor.setHex(0x2e3454);
    fill.intensity = 0.88;
  }
}

const roadPiece = getRoadBlockPiece('road-straight')!;
const flatCorners = { northwest: 0, northeast: 0, southwest: 0, southeast: 0 };

// Builder framing centres tightly on the three study tiles and flanking street fronts.
const builderFocusBounds: GridBounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, width: 3, depth: 3 };
// Fog and lighting span the visible street corridor so distant blocks soften into Northern Dusk.
const sceneBounds: GridBounds = { minX: -2, maxX: 2, minZ: -5, maxZ: 2, width: 5, depth: 8 };

// Three contiguous straight City Kit Roads tiles with the checkered stripe centred on (0, 0).
const studyRoadBlocks: PlacedRoadBlock[] = [
  { x: 0, z: -1, pieceId: roadPiece.id, rotation: 90 },
  { x: 0, z: 0, pieceId: roadPiece.id, rotation: 90 },
  { x: 0, z: 1, pieceId: roadPiece.id, rotation: 90 },
];

// Continuation straight tiles carry the avenue past both viewport edges and under Long (z = 12).
const contextRoadBlocks: PlacedRoadBlock[] = [
  -9, -8, -7, -6, -5, -4, -3, -2,
  2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
].map((z): PlacedRoadBlock => ({ x: 0, z, pieceId: roadPiece.id, rotation: 90 }));

const allRoadBlocks: PlacedRoadBlock[] = [...studyRoadBlocks, ...contextRoadBlocks];

// West buildings use rotation 90 (+X east frontage); east buildings use 270 (-X west frontage).
// Cells (-1, 0) and (+1, 0) stay open paved forecourts so the arch legs stand clear of facades.
const contextBuildings: readonly {
  readonly x: number;
  readonly z: number;
  readonly pieceId: BuildingBlockPieceId;
  readonly rotation: 0 | 90 | 180 | 270;
}[] = [
  // West frontage
  { x: -1, z: 2, pieceId: 'building-rowhouse', rotation: 90 },
  { x: -1, z: 1, pieceId: 'building-shopfront', rotation: 90 },
  { x: -1, z: -1, pieceId: 'building-shopfront', rotation: 90 },
  { x: -1, z: -2, pieceId: 'building-rowhouse', rotation: 90 },
  { x: -1, z: -3, pieceId: 'building-corner-house', rotation: 90 },
  { x: -1, z: -4, pieceId: 'building-workshop', rotation: 90 },
  { x: -1, z: -5, pieceId: 'building-fire', rotation: 90 },
  { x: -1, z: -6, pieceId: 'building-rowhouse', rotation: 90 },
  { x: -1, z: -7, pieceId: 'building-terminal', rotation: 90 },
  { x: -1, z: -8, pieceId: 'building-rowhouse', rotation: 90 },
  // East frontage (low workshop at (+1, 1) preserves the southeast Builder sightline)
  { x: 1, z: 2, pieceId: 'building-cottage', rotation: 270 },
  { x: 1, z: 1, pieceId: 'building-workshop', rotation: 270 },
  { x: 1, z: -1, pieceId: 'building-corner-house', rotation: 270 },
  { x: 1, z: -2, pieceId: 'building-shopfront', rotation: 270 },
  { x: 1, z: -3, pieceId: 'building-rowhouse', rotation: 270 },
  { x: 1, z: -4, pieceId: 'building-terminal', rotation: 270 },
  { x: 1, z: -5, pieceId: 'building-shopfront', rotation: 270 },
  { x: 1, z: -6, pieceId: 'building-works', rotation: 270 },
  { x: 1, z: -7, pieceId: 'building-rowhouse', rotation: 270 },
  { x: 1, z: -8, pieceId: 'building-cottage', rotation: 270 },
  // Setback row behind the arch forecourts and mid-street depth
  { x: -2, z: 0, pieceId: 'building-rowhouse', rotation: 90 },
  { x: 2, z: 0, pieceId: 'building-shopfront', rotation: 270 },
  { x: -2, z: -3, pieceId: 'building-works', rotation: 90 },
  { x: 2, z: -2, pieceId: 'building-rowhouse', rotation: 270 },
  { x: 2, z: -4, pieceId: 'building-fire', rotation: 270 },
  { x: -2, z: -5, pieceId: 'building-cottage', rotation: 90 },
  // Far urban vista closure behind the northern avenue horizon
  { x: 0, z: -10, pieceId: 'building-terminal', rotation: 180 },
];

const treePlacements: readonly {
  readonly id: NatureAssetId;
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly yaw: number;
}[] = [
  // Restrained trees anchoring the paved arch forecourts, clear of the arch legs (±0.608).
  { id: 'tree-oak-fall', x: -1.2, z: -0.34, scale: 0.34, yaw: 0.45 },
  { id: 'tree-pine-round-a', x: 1.2, z: -0.34, scale: 0.3, yaw: 1.2 },
  { id: 'tree-pine-small-a', x: -1.22, z: 0.36, scale: 0.33, yaw: 2.3 },
  { id: 'tree-small-fall', x: 1.2, z: 0.36, scale: 0.33, yaw: 0.9 },
  // Secondary backdrop silhouettes softening roof transitions along the street.
  { id: 'tree-default-fall', x: -2.15, z: -1.6, scale: 0.34, yaw: 1.85 },
  { id: 'tree-pine-default-a', x: 2.15, z: -1.45, scale: 0.36, yaw: 0.6 },
  { id: 'tree-pine-default-a', x: -2.15, z: -6.3, scale: 0.4, yaw: 2.7 },
  { id: 'tree-oak-fall', x: 2.15, z: -6.1, scale: 0.38, yaw: 1.1 },
];

const terrainTiles = (() => {
  const tiles: { x: number; z: number; corners: typeof flatCorners; paint: 'pavement' | 'grass' }[] = [];
  for (let z = -10; z <= 15; z += 1) {
    for (let x = -4; x <= 4; x += 1) {
      const isSidewalkCorridor = Math.abs(x) <= 2 && z >= -9 && z <= 14;
      const isVistaLot = z === -10 && Math.abs(x) <= 2;
      tiles.push({
        x,
        z,
        corners: flatCorners,
        paint: isSidewalkCorridor || isVistaLot ? 'pavement' : 'grass',
      });
    }
  }
  return tiles;
})();

const studyCity: CityDefinition = {
  id: 'racing-marker-arch-study',
  name: 'Start / Finish arch study',
  cellSize: 1,
  blocks: allRoadBlocks,
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  terrain: terrainTiles,
};

function createCheckeredStripe(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'start-finish-checkers';
  group.position.y = PAINT_LIFT;

  const cellWidth = CHECKER_WIDTH / CHECKER_COLS;
  const cellDepth = CHECKER_DEPTH / CHECKER_ROWS;

  const makeBatch = (light: boolean, hex: string) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    for (let row = 0; row < CHECKER_ROWS; row += 1) {
      for (let col = 0; col < CHECKER_COLS; col += 1) {
        if (((row + col) % 2 === 0) !== light) continue;
        const cx = (col + 0.5) * cellWidth - CHECKER_WIDTH / 2;
        const cz = (row + 0.5) * cellDepth - CHECKER_DEPTH / 2;
        const hw = cellWidth / 2;
        const hd = cellDepth / 2;
        const base = positions.length / 3;
        positions.push(
          cx - hw, 0, cz + hd,
          cx + hw, 0, cz + hd,
          cx - hw, 0, cz - hd,
          cx + hw, 0, cz - hd,
        );
        normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setIndex(indices);
    const material = new THREE.MeshLambertMaterial({
      color: hex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.raycast = NOOP_RAYCAST;
    return mesh;
  };

  group.add(makeBatch(true, STRIPE_PALETTE.ivory), makeBatch(false, STRIPE_PALETTE.charcoal));
  return group;
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) meshes.push(node);
  });
  return meshes;
}

function prepareArchAsset(root: THREE.Object3D, assetUrl: string): THREE.Mesh[] {
  const meshes = collectMeshes(root);
  if (meshes.length === 0) {
    throw new Error(`Loaded GLB "${assetUrl}" contained no renderable meshes.`);
  }
  for (const mesh of meshes) {
    mesh.raycast = NOOP_RAYCAST;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) {
      if (mat instanceof THREE.MeshStandardMaterial && mat.map && mat.map.colorSpace !== THREE.SRGBColorSpace) {
        mat.map.colorSpace = THREE.SRGBColorSpace;
      }
    }
  }
  const bounds = new THREE.Box3().setFromObject(root);
  if (bounds.isEmpty() || ARCH_LOCAL_BOUNDS.halfX <= 0) {
    throw new Error(`Loaded GLB "${assetUrl}" has empty bounds.`);
  }
  return meshes;
}

function createStyledCar(style: ReturnType<typeof createGraphicStyle>): THREE.Group {
  const carGroup = new THREE.Group();
  carGroup.name = 'study-car';
  const model = createCarModel(CAR_COLOR, 'sports');
  model.updateMatrixWorld(true);
  const carBounds = new THREE.Box3().setFromObject(model);

  const meshes = collectMeshes(model);
  const getMaterials = () =>
    meshes.flatMap((mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]));
  const detached = new Set<THREE.Material>(getMaterials());
  try {
    style.style(model, 'hero');
  } finally {
    for (const material of getMaterials()) detached.delete(material);
    for (const material of detached) material.dispose();
  }

  model.traverse((node) => { node.raycast = NOOP_RAYCAST; });
  carGroup.add(createCarContactShadow(carBounds), model, createCarGlowRig(carBounds));
  carGroup.position.set(CAR_X, 0, CAR_Z);
  carGroup.rotation.y = CAR_HEADING;
  return carGroup;
}

function populateTrees(
  templates: WoodlandTemplates,
  target: THREE.Group,
): void {
  for (const [index, placement] of treePlacements.entries()) {
    const variant = WOODLAND_TREES.findIndex(([id]) => id === placement.id);
    if (variant < 0) continue;
    const descriptor: SceneryObject = {
      kind: 'tree',
      x: placement.x,
      y: PAVEMENT_HEIGHT,
      z: placement.z,
      width: 0,
      depth: 0,
      height: 0,
      yaw: placement.yaw,
      variant,
      solid: false,
    };
    const template = templates.get(descriptor);
    if (!template) continue;
    const instance = template.clone(true);
    instance.name = `study-tree-${placement.id}-${index}`;
    instance.position.set(placement.x, PAVEMENT_HEIGHT, placement.z);
    instance.rotation.set(0, placement.yaw, 0);
    instance.scale.setScalar(placement.scale);
    instance.traverse((node) => { node.raycast = NOOP_RAYCAST; });
    target.add(instance);
  }
}

export async function mountMarkerArchScene(canvas: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const antialias = shouldEnableWebGlAntialias();
  const context = canvas.getContext('webgl2', { antialias, alpha: false });
  if (!context) throw new Error('WebGL 2 is unavailable.');

  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias, alpha: false });
  const post = createPostProcessing(renderer);
  const camera = new THREE.PerspectiveCamera();
  const { center, radius } = computeGridSceneBounds(sceneBounds, studyCity.cellSize);

  let loadedRoots: THREE.Object3D[] = [];
  const viewRoots: THREE.Object3D[] = [];
  const styledSharedMaterials = new Set<THREE.Material>();
  const customMaterials: THREE.Material[] = [];
  const woodlandTemplatesList: WoodlandTemplates[] = [];
  let checkpointTexture: THREE.CanvasTexture | undefined;
  let builderArchCrownBounds: THREE.Box3 | undefined;
  let chaseArchShadowBounds: THREE.Box3[] = [];
  let chaseCheckpointShadowBounds: THREE.Box3[] = [];

  function createView(builder: boolean) {
    const scene = new THREE.Scene();
    const style = createGraphicStyle();
    style.setupScene(scene, radius, builder);
    style.syncSceneBounds(scene, center, radius);
    return {
      builder,
      scene,
      style,
      activeLighting: undefined as LightingId | undefined,
      activeMarker: undefined as MarkerKind | undefined,
      activeCarZ: CAR_Z,
      arch: undefined as THREE.Object3D | undefined,
      stripe: undefined as THREE.Group | undefined,
      car: undefined as THREE.Group | undefined,
      checkpoint: undefined as CheckpointAssembly | undefined,
    };
  }

  // Separate GraphicStyle instances keep chase shadow uniforms out of the Builder view.
  const builderView = createView(true);
  const chaseView = createView(false);
  const views = [builderView, chaseView];
  let lastView: (typeof views)[number] | undefined;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  builderView.style.configureRenderer(renderer);
  renderer.shadowMap.autoUpdate = false;

  function dispose() {
    builderArchCrownBounds = undefined;
    for (const { scene } of views) scene.clear();
    for (const templates of woodlandTemplatesList) templates.dispose();
    woodlandTemplatesList.length = 0;
    const shared = new Set<THREE.Material>([
      ...styledSharedMaterials,
      ...views.flatMap(({ style }) => [style.groundMaterial, style.pavementMaterial]),
    ]);
    for (const material of customMaterials) material.dispose();
    customMaterials.length = 0;
    checkpointTexture?.dispose();
    checkpointTexture = undefined;
    disposeObject3DResources([...loadedRoots, ...viewRoots], shared);
    loadedRoots = [];
    viewRoots.length = 0;
    styledSharedMaterials.clear();
    for (const { style } of views) style.dispose();
    post.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  signal.addEventListener('abort', dispose, { once: true });

  try {
    const base = import.meta.env.BASE_URL;
    const roadUrl = resolveAssetUrl(roadPiece.modelUrl, base);
    const archUrl = resolveAssetUrl(ARCH_ASSET_PATH, base);
    const loader = new GLTFLoader();
    const treeIds = [...new Set(treePlacements.map((entry) => entry.id))];

    const [roadResult, archResult, , ...treeResults] = await Promise.allSettled([
      loadPiece(loader, roadPiece.id, roadUrl, base),
      loader.loadAsync(archUrl),
      waitForDisplayFont(signal),
      ...views.map((view) =>
        loadWoodlandTemplates(base, view.style, () => signal.aborted, { assetIds: treeIds }),
      ),
    ]);

    const fulfilledScenes: THREE.Object3D[] = [];
    if (roadResult.status === 'fulfilled') fulfilledScenes.push(...roadResult.value.scenes);
    if (archResult.status === 'fulfilled') fulfilledScenes.push(...archResult.value.scenes);
    for (const result of treeResults) {
      if (result.status === 'fulfilled') woodlandTemplatesList.push(result.value);
    }

    if (signal.aborted) {
      for (const templates of woodlandTemplatesList) templates.dispose();
      woodlandTemplatesList.length = 0;
      disposeObject3DResources(fulfilledScenes);
      signal.throwIfAborted();
    }
    if (roadResult.status === 'rejected') {
      disposeObject3DResources(fulfilledScenes);
      throw roadResult.reason;
    }
    if (archResult.status === 'rejected') {
      disposeObject3DResources(fulfilledScenes);
      throw archResult.reason;
    }

    loadedRoots = fulfilledScenes;
    const road = roadResult.value.scene;
    const archTemplate = archResult.value.scene;

    const edgeMaterial = createKenneyEdgeMaterial('road');
    try {
      prepareLoadedPieceModel(road, roadPiece, {
        resolvedModelUrl: roadUrl,
        assetBaseUrl: base,
        roadEdgeMaterial: edgeMaterial,
        foliageEdgeMaterial: edgeMaterial,
        enforceExternalTexture: false,
        skipLegacyEdges: true,
      });
    } finally {
      edgeMaterial.dispose();
    }
    extractRoadSurface(road, roadPiece);
    prepareArchAsset(archTemplate, archUrl);

    const profile = createHeightProfile(studyCity);
    checkpointTexture = createCheckpointPaintTexture();

    for (const [viewIndex, view] of views.entries()) {
      const { scene, style, builder } = view;
      style.pavementMaterial.color.set('#BDBAB6');
      const terrain = createCityTerrain(
        studyCity,
        profile,
        style.groundMaterial,
        style.pavementMaterial,
        builder,
      );

      // Style one road template per view and clone it across all contiguous and continuation tiles.
      const roadTemplate = road.clone(true);
      style.style(roadTemplate, 'ground');
      roadTemplate.traverse((node) => { node.raycast = NOOP_RAYCAST; });
      const roads = new THREE.Group();
      roads.name = 'study-roads';
      for (const block of allRoadBlocks) {
        const model = roadTemplate.clone(true);
        placeCityPiece(model, block, studyCity.cellSize, profile);
        roads.add(model);
      }

      const stripe = createCheckeredStripe();
      style.style(stripe, 'ground');

      const buildings = new THREE.Group();
      buildings.name = 'study-buildings';
      for (const placement of contextBuildings) {
        const descriptor = generateBuildingDescriptor(studyCity.id, placement, placement.pieceId);
        const root = createProceduralBuilding(descriptor);
        styleProceduralBuilding(root, style);
        placeCityPiece(root, placement, studyCity.cellSize, profile);
        root.traverse((node) => { node.raycast = NOOP_RAYCAST; });
        buildings.add(root);
      }

      const trees = new THREE.Group();
      trees.name = 'study-trees';
      const treeResult = treeResults[viewIndex];
      if (treeResult?.status === 'fulfilled') {
        populateTrees(treeResult.value, trees);
        treeResult.value.releaseSources();
      }

      const car = createStyledCar(style);

      // Build the arch at uniform scale 0.22 without altering geometry, proportions or UVs.
      const arch = archTemplate.clone(true);
      arch.name = 'start-finish-arch';
      arch.position.set(0, 0, 0);
      arch.rotation.set(0, 0, 0);
      arch.scale.setScalar(ARCH_SCALE);

      // Keep the loaded template's original GLB material untouched by cloning before styling.
      const identityMeshes = collectMeshes(arch);
      const preExistingChildrenByMesh = new Map<THREE.Mesh, Set<THREE.Object3D>>();
      const stylingInputs: THREE.MeshStandardMaterial[] = [];

      for (const mesh of identityMeshes) {
        if (!(mesh.material instanceof THREE.MeshStandardMaterial)) {
          throw new Error('Expected single MeshStandardMaterial on the arch mesh.');
        }
        preExistingChildrenByMesh.set(mesh, new Set(mesh.children));
        const inputClone = mesh.material.clone();
        stylingInputs.push(inputClone);
        mesh.material = inputClone;
      }

      style.style(arch, 'structure');
      for (const inputClone of stylingInputs) inputClone.dispose();

      for (const mesh of identityMeshes) {
        if (!(mesh.material instanceof THREE.MeshLambertMaterial)) {
          throw new Error('Expected single cel-styled MeshLambertMaterial on the arch mesh.');
        }
        const paintedMaterial = createArchPaintMaterial(mesh.material);
        customMaterials.push(paintedMaterial);
        styledSharedMaterials.add(paintedMaterial);
        mesh.material = paintedMaterial;

        const preExisting = preExistingChildrenByMesh.get(mesh)!;
        for (const child of mesh.children) {
          if (
            !preExisting.has(child) &&
            (child.name === 'graphic-hull' || child.name === 'graphic-creases') &&
            (child instanceof THREE.Mesh || child instanceof THREE.LineSegments)
          ) {
            for (const mat of [child.material].flat()) styledSharedMaterials.add(mat);
          }
        }
      }

      const checkpoint = createCheckpointAssembly(checkpointTexture);
      const paintInput = checkpoint.paintMesh.material;
      try {
        style.style(checkpoint.paintMesh, 'ground');
      } finally {
        if (paintInput instanceof THREE.Material) paintInput.dispose();
      }
      const styledPaint = checkpoint.paintMesh.material;
      if (styledPaint instanceof THREE.Material) styledSharedMaterials.add(styledPaint);
      checkpoint.group.visible = false;

      view.arch = arch;
      view.stripe = stripe;
      view.car = car;
      view.checkpoint = checkpoint;

      scene.add(terrain, roads, stripe, buildings, trees, car, arch, checkpoint.group);
      viewRoots.push(terrain, roadTemplate, roads, stripe, buildings, car, arch, checkpoint.group);

      if (builder) {
        arch.updateMatrixWorld(true);
        builderArchCrownBounds = new THREE.Box3().setFromObject(arch);
      } else {
        // Fit chase shadows tightly around the active street corridor for crisp near-field shadows.
        chaseArchShadowBounds = [
          new THREE.Box3(new THREE.Vector3(-2.6, 0, -4.6), new THREE.Vector3(2.6, 0.9, 2.2)),
          new THREE.Box3().setFromObject(arch),
          new THREE.Box3().setFromObject(car),
        ];
        // Extend south bound so the car stays shadowed across Far, Approach and Close checkpoint stops.
        chaseCheckpointShadowBounds = [
          new THREE.Box3(new THREE.Vector3(-2.6, 0, -4.6), new THREE.Vector3(2.6, 0.9, 3.3)),
          new THREE.Box3().setFromObject(car),
        ];
        style.fitStreetShadows(scene, chaseArchShadowBounds);
      }
    }

    renderer.shadowMap.needsUpdate = true;
  } catch (error) {
    if (!signal.aborted) {
      signal.removeEventListener('abort', dispose);
      dispose();
    }
    throw error;
  }

  const aim = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const projected = new THREE.Vector3();
  const viewPoint = new THREE.Vector3();
  const cameraRight = new THREE.Vector3();
  const strokeCenter = new THREE.Vector3();
  const strokeSpanCenter = new THREE.Vector3();
  const strokeEdge = new THREE.Vector3();

  function getChaseCheckpointShadowBounds(
    carZ: number,
    car: THREE.Group | undefined,
  ): THREE.Box3[] {
    if (carZ <= 2.75 || !car) return chaseCheckpointShadowBounds;
    car.updateMatrixWorld(true);
    return [
      new THREE.Box3(new THREE.Vector3(-2.6, 0, -4.6), new THREE.Vector3(2.6, 0.9, carZ + 0.6)),
      new THREE.Box3().setFromObject(car),
    ];
  }

  function projectViewportPoint(
    point: THREE.Vector3,
    viewport: { width: number; height: number },
  ): { x: number; y: number } | null {
    viewPoint.copy(point).applyMatrix4(camera.matrixWorldInverse);
    if (!Number.isFinite(viewPoint.z) || viewPoint.z >= -camera.near || viewPoint.z < -camera.far) {
      return null;
    }
    projected.copy(point).project(camera);
    if (
      !Number.isFinite(projected.x) ||
      !Number.isFinite(projected.y) ||
      !Number.isFinite(projected.z) ||
      projected.z < -1 ||
      projected.z > 1
    ) {
      return null;
    }
    return {
      x: (projected.x * 0.5 + 0.5) * viewport.width,
      y: (-projected.y * 0.5 + 0.5) * viewport.height,
    };
  }

  function projectCheckpointStroke(
    viewport: { width: number; height: number },
    approachDistance: ApproachDistance,
    carZ: number,
  ): CheckpointStrokeAnchor | null {
    strokeCenter.set(0, CHECKPOINT_PAINT_LIFT, 0);
    const center = projectViewportPoint(strokeCenter, viewport);
    if (!center) return null;

    const spanCenter = approachDistance === 'close'
      ? strokeCenter
      : strokeSpanCenter.set(CAR_X, CAR_ARCHETYPES.sports.height * 0.5, carZ + CHECKPOINT_STROKE_CAR_OFFSET_Z);
    const worldWidth = approachDistance === 'close'
      ? CHECKPOINT_PAINT_WIDTH
      : CAR_ARCHETYPES.sports.width * CHECKPOINT_STROKE_CAR_MULTIPLIERS[approachDistance];

    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const halfWorldWidth = worldWidth * 0.5;
    const left = projectViewportPoint(strokeEdge.copy(spanCenter).addScaledVector(cameraRight, -halfWorldWidth), viewport);
    const right = projectViewportPoint(strokeEdge.copy(spanCenter).addScaledVector(cameraRight, halfWorldWidth), viewport);
    if (!left || !right) return null;

    const width = Math.hypot(right.x - left.x, right.y - left.y);
    if (!Number.isFinite(width) || width <= 0) return null;

    return {
      x: center.x,
      y: center.y,
      width,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    };
  }

  function projectArchLabel(viewport: { width: number; height: number }): ArchLabelAnchor | null {
    if (!builderArchCrownBounds) return null;
    const { min, max } = builderArchCrownBounds;
    const centerX = (min.x + max.x) * 0.5;
    let anchorX = 0;
    let anchorY = Infinity;
    let archTopY = Infinity;

    const samplePoint = (wx: number, wy: number, wz: number): { x: number; y: number } | null => {
      projected.set(wx, wy, wz).project(camera);
      if (projected.z < -1 || projected.z > 1) return null;
      return {
        x: (projected.x * 0.5 + 0.5) * viewport.width,
        y: (-projected.y * 0.5 + 0.5) * viewport.height,
      };
    };

    for (const wz of [min.z, max.z]) {
      const centerTop = samplePoint(centerX, max.y, wz);
      if (!centerTop) return null;
      if (centerTop.y < anchorY) {
        anchorX = centerTop.x;
        anchorY = centerTop.y;
      }
      if (centerTop.y < archTopY) archTopY = centerTop.y;

      const leftTop = samplePoint(min.x, max.y, wz);
      if (leftTop && leftTop.y < archTopY) archTopY = leftTop.y;

      const rightTop = samplePoint(max.x, max.y, wz);
      if (rightTop && rightTop.y < archTopY) archTopY = rightTop.y;
    }

    if (!Number.isFinite(anchorY) || !Number.isFinite(archTopY)) return null;
    return {
      x: anchorX,
      y: anchorY,
      archTopY,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    };
  }

  function projectCheckpointLabel(viewport: { width: number; height: number }): ArchLabelAnchor | null {
    const projectPoint = (wx: number, wy: number, wz: number): { x: number; y: number } | null => {
      projected.set(wx, wy, wz).project(camera);
      if (projected.z < -1 || projected.z > 1) return null;
      return {
        x: (projected.x * 0.5 + 0.5) * viewport.width,
        y: (-projected.y * 0.5 + 0.5) * viewport.height,
      };
    };

    const anchor = projectPoint(
      CHECKPOINT_TILE_ANCHOR.cornerX,
      CHECKPOINT_TILE_ANCHOR.y,
      CHECKPOINT_TILE_ANCHOR.cornerZ,
    );
    const farLeft = projectPoint(
      CHECKPOINT_TILE_ANCHOR.minX,
      CHECKPOINT_TILE_ANCHOR.y,
      CHECKPOINT_TILE_ANCHOR.cornerZ,
    );
    if (!anchor) return null;
    return {
      x: anchor.x,
      y: anchor.y,
      archTopY: farLeft ? Math.min(anchor.y, farLeft.y) : anchor.y,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    };
  }

  return function render(state: MarkerStudyState): MarkerStudyAnchors {
    if (signal.aborted) return { archLabel: null, checkpointStroke: null };
    const viewport = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (!viewport.width || !viewport.height) return { archLabel: null, checkpointStroke: null };

    const view = state.view === 'chase' ? chaseView : builderView;
    const isCheckpoint = state.marker === 'checkpoint';
    const carZ = isCheckpoint && state.view === 'chase'
      ? CHECKPOINT_CAR_Z[state.approachDistance]
      : CAR_Z;

    if (view.activeLighting !== state.lighting) {
      applySceneLighting(view.scene, view.style, state.lighting);
      view.activeLighting = state.lighting;
      renderer.shadowMap.needsUpdate = true;
    }

    const carMoved = Boolean(view.car && view.activeCarZ !== carZ);
    if (view.car && carMoved) {
      view.car.position.z = carZ;
      view.activeCarZ = carZ;
      renderer.shadowMap.needsUpdate = true;
    }

    if (view.activeMarker !== state.marker || (carMoved && view === chaseView && isCheckpoint)) {
      if (view.arch) view.arch.visible = !isCheckpoint;
      if (view.stripe) view.stripe.visible = !isCheckpoint;
      if (view.checkpoint) view.checkpoint.group.visible = isCheckpoint;
      if (view === chaseView) {
        view.style.fitStreetShadows(
          view.scene,
          isCheckpoint ? getChaseCheckpointShadowBounds(carZ, view.car) : chaseArchShadowBounds,
        );
      }
      view.activeMarker = state.marker;
      renderer.shadowMap.needsUpdate = true;
    }

    if (view !== lastView) {
      lastView = view;
      renderer.shadowMap.needsUpdate = true;
    }

    renderer.setSize(viewport.width, viewport.height, false);
    view.style.setViewportSize(viewport.width, viewport.height);

    if (state.view === 'chase') {
      const car = { x: CAR_X, z: carZ };
      const speed = 2.8;
      const followState = stepFollowCamera(
        createFollowCameraState({ heading: CAR_HEADING }),
        { heading: CAR_HEADING, speed, velocityX: 0, velocityZ: -speed },
        2,
      );
      const pose = getFollowCameraPose(followState, car);
      camera.clearViewOffset();
      camera.aspect = viewport.width / viewport.height;
      // Preserve full horizontal arch width on narrow/portrait viewports across lighting choices.
      const baseTanHalfV = Math.tan(THREE.MathUtils.degToRad(pose.fov) / 2);
      const minTanHalfH = baseTanHalfV * 1.25;
      const adaptedFov = camera.aspect > 0 && baseTanHalfV * camera.aspect < minTanHalfH
        ? THREE.MathUtils.radToDeg(2 * Math.atan(minTanHalfH / camera.aspect))
        : pose.fov;
      camera.fov = Math.min(adaptedFov, 95);
      camera.near = 0.08;
      camera.far = 80;
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      aim.set(car.x, pose.target.y, car.z);
    } else {
      const frame = computeTabletopCameraFrame(
        builderFocusBounds,
        studyCity.cellSize,
        viewport.width,
        viewport.height,
      );
      applyTabletopCameraFrame(camera, frame, viewport);
      // Close southeast angle reveals the arch faces, car, finish line and flanking street.
      aim.set(0, 0.16, 0.12);
      camera.position.sub(aim).applyAxisAngle(up, 0.56).multiplyScalar(0.58).add(aim);
      camera.lookAt(aim);
    }

    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const focusDepth = -focus.copy(aim).applyMatrix4(camera.matrixWorldInverse).z;
    const preset = state.lighting === 'refined' ? refinedNorthernDuskPreset : defaultGraphicPreset;
    const atmosphere = (state.view === 'chase' ? chaseAtmosphere : builderAtmosphere)(
      focusDepth,
      preset.skyHorizon,
      studyCity.cellSize,
    );
    post.render(
      view.scene,
      camera,
      atmosphere,
      state.lighting === 'refined' ? refinedPostProcessingPreset : northernDuskPostProcessingPreset,
    );
    const archLabel = state.view === 'builder'
      ? (isCheckpoint ? projectCheckpointLabel(viewport) : projectArchLabel(viewport))
      : null;
    const checkpointStroke = isCheckpoint && state.view === 'chase' && state.checkpointActivation === 'active'
      ? projectCheckpointStroke(viewport, state.approachDistance, carZ)
      : null;
    return { archLabel, checkpointStroke };
  };
}
