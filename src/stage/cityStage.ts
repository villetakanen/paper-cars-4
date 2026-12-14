import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getRoadBlockPiece,
  listCityMarkers,
  type BlockRotation,
  type CityDefinition,
  type PlacedRaceMarker,
  type RoadBlockPieceId,
  type WorldPoint3D,
} from '../city/index.js';
import {
  computeTabletopCameraFrame,
  getTabletopPlinthBounds,
  resolveAssetUrl,
} from './assets.js';
import { createRaceMarker3D, type RaceMarker3DEntry } from './markers3d.js';

export type CityStageState = 'loading' | 'ready' | 'error';

export interface RenderedBlockSummary {
  readonly pieceId: RoadBlockPieceId;
  readonly x: number;
  readonly z: number;
  readonly rotation: BlockRotation;
  readonly position: WorldPoint3D;
  readonly yawRadians: number;
  readonly scale: 1;
}

export interface RenderedMarkerSummary {
  readonly marker: PlacedRaceMarker;
  readonly worldPosition: WorldPoint3D;
  readonly labelAnchor: WorldPoint3D;
  readonly screenPosition: {
    readonly x: number;
    readonly y: number;
  };
}

export interface CityStageSnapshot {
  readonly state: CityStageState;
  readonly cityId: string;
  readonly cityName: string;
  readonly errorMessage: string | null;
  readonly viewport: {
    readonly width: number;
    readonly height: number;
  };
  readonly cameraPosition: WorldPoint3D;
  readonly cameraTarget: WorldPoint3D;
  readonly renderedBlockCount: number;
  readonly renderedMarkerCount: number;
  readonly blocks: readonly RenderedBlockSummary[];
  readonly markers: readonly RenderedMarkerSummary[];
}

export interface MountCityStageOptions {
  /** Override base URL for catalog GLB / texture resolution (defaults to `import.meta.env.BASE_URL`). */
  readonly assetBaseUrl?: string;
  /** Retain the WebGL drawing buffer after presentation for `readPixels` verification (defaults to `false`). */
  readonly preserveDrawingBuffer?: boolean;
}

export interface CityStageHandle {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  /** Resolves once initial loading has settled into either `'ready'` or `'error'`. */
  readonly settled: Promise<CityStageSnapshot>;
  /** Resolves with the rendered snapshot when `'ready'`, or rejects if Stage initialization failed. */
  waitForReady(): Promise<CityStageSnapshot>;
  getState(): CityStageState;
  getSnapshot(): CityStageSnapshot;
  resize(): void;
  dispose(): void;
}

interface MarkerBadgeEntry {
  readonly entry3D: RaceMarker3DEntry;
  readonly element: HTMLElement;
  screenX: number;
  screenY: number;
}

function createTabletopBoard(city: CityDefinition): THREE.Group {
  const bounds = getGridBounds(city.blocks);
  const plinth = getTabletopPlinthBounds(bounds, city.cellSize);

  const boardGroup = new THREE.Group();
  boardGroup.name = 'tabletop-plinth';

  // Warm kraft cardboard mat directly beneath the city tiles (Y <= 0 so tile bases at Y = 0 sit flush).
  const topBoardGeo = new THREE.BoxGeometry(plinth.topWidth, plinth.topHeight, plinth.topDepth);
  const topBoardMat = new THREE.MeshStandardMaterial({
    color: 0xdcc39c,
    roughness: 0.88,
    metalness: 0.02,
  });
  const topBoard = new THREE.Mesh(topBoardGeo, topBoardMat);
  topBoard.position.set(plinth.centerX, plinth.topCenterY, plinth.centerZ);
  topBoard.receiveShadow = true;
  boardGroup.add(topBoard);

  // Subtle darker cardboard rim beneath the mat for crisp tabletop silhouette.
  const baseRimGeo = new THREE.BoxGeometry(plinth.rimWidth, plinth.rimHeight, plinth.rimDepth);
  const baseRimMat = new THREE.MeshStandardMaterial({
    color: 0xb08d5b,
    roughness: 0.9,
    metalness: 0.02,
  });
  const baseRim = new THREE.Mesh(baseRimGeo, baseRimMat);
  baseRim.position.set(plinth.centerX, plinth.rimCenterY, plinth.centerZ);
  baseRim.receiveShadow = true;
  boardGroup.add(baseRim);

  return boardGroup;
}

function createMarkerBadgeElement(marker: PlacedRaceMarker): HTMLElement {
  const badge = document.createElement('div');
  badge.className = `stage-marker stage-marker--${marker.type}`;
  badge.dataset.testid = 'stage-marker';
  badge.dataset.markerType = marker.type;
  badge.dataset.gridX = String(marker.x);
  badge.dataset.gridZ = String(marker.z);

  if (marker.type === 'start-finish') {
    badge.setAttribute('aria-label', `Start / Finish checkpoint at (${marker.x}, ${marker.z})`);
    const icon = document.createElement('span');
    icon.className = 'stage-marker__checkers';
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.className = 'stage-marker__text';
    text.textContent = 'S/F';
    badge.append(icon, text);
  } else if (marker.type === 'route-checkpoint') {
    badge.dataset.checkpointOrder = String(marker.order);
    badge.setAttribute(
      'aria-label',
      `Route checkpoint ${marker.order} at (${marker.x}, ${marker.z})`,
    );
    const text = document.createElement('span');
    text.className = 'stage-marker__text';
    text.textContent = String(marker.order);
    badge.append(text);
  } else {
    badge.setAttribute('aria-label', `Repair slot at (${marker.x}, ${marker.z})`);
    const icon = document.createElement('span');
    icon.className = 'stage-marker__plus';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '+';
    const text = document.createElement('span');
    text.className = 'stage-marker__text';
    text.textContent = 'PIT';
    badge.append(icon, text);
  }

  return badge;
}

function buildLegendElement(markers: readonly PlacedRaceMarker[]): HTMLElement {
  const startFinishCount = markers.filter((m) => m.type === 'start-finish').length;
  const routeCheckpoints = markers.filter((m) => m.type === 'route-checkpoint');
  const repairSlotCount = markers.filter((m) => m.type === 'repair-slot').length;

  const checkpointSwatchLabel =
    routeCheckpoints.length === 0
      ? '–'
      : routeCheckpoints.length === 1
        ? '1'
        : `1–${routeCheckpoints.length}`;

  const legend = document.createElement('aside');
  legend.className = 'city-stage__legend';
  legend.dataset.testid = 'stage-legend';
  legend.setAttribute('aria-label', 'Race markers legend');

  const title = document.createElement('span');
  title.className = 'city-stage__legend-title';
  title.textContent = 'Course Legend';
  legend.append(title);

  const list = document.createElement('ul');
  list.className = 'city-stage__legend-list';

  // 1. Start / Finish
  const sfItem = document.createElement('li');
  sfItem.className = 'city-stage__legend-item';
  sfItem.dataset.legendItem = 'start-finish';
  const sfChip = document.createElement('span');
  sfChip.className = 'legend-chip legend-chip--start-finish';
  sfChip.innerHTML = '<span class="stage-marker__checkers" aria-hidden="true"></span><span>S/F</span>';
  const sfDesc = document.createElement('span');
  sfDesc.className = 'city-stage__legend-label';
  sfDesc.textContent = `Start / Finish (${startFinishCount})`;
  sfItem.append(sfChip, sfDesc);

  // 2. Route Checkpoints
  const cpItem = document.createElement('li');
  cpItem.className = 'city-stage__legend-item';
  cpItem.dataset.legendItem = 'route-checkpoint';
  const cpChip = document.createElement('span');
  cpChip.className = 'legend-chip legend-chip--route-checkpoint';
  cpChip.textContent = checkpointSwatchLabel;
  const cpDesc = document.createElement('span');
  cpDesc.className = 'city-stage__legend-label';
  cpDesc.textContent = `Route Checkpoints (${routeCheckpoints.length} in order, any route)`;
  cpItem.append(cpChip, cpDesc);

  // 3. Repair Slots
  const pitItem = document.createElement('li');
  pitItem.className = 'city-stage__legend-item';
  pitItem.dataset.legendItem = 'repair-slot';
  const pitChip = document.createElement('span');
  pitChip.className = 'legend-chip legend-chip--repair-slot';
  pitChip.textContent = '+ PIT';
  const pitDesc = document.createElement('span');
  pitDesc.className = 'city-stage__legend-label';
  pitDesc.textContent = `Repair Slots (${repairSlotCount} pit ${repairSlotCount === 1 ? 'bay' : 'bays'})`;
  pitItem.append(pitChip, pitDesc);

  list.append(sfItem, cpItem, pitItem);
  legend.append(list);
  return legend;
}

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

function disposeObject3DResources(roots: Iterable<THREE.Object3D>): void {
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
        if (!(mat instanceof THREE.Material)) {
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

export function mountCityStage(
  container: HTMLElement,
  city: CityDefinition,
  options: MountCityStageOptions = {},
): CityStageHandle {
  const assetBaseUrl = options.assetBaseUrl ?? import.meta.env.BASE_URL;
  const preserveDrawingBuffer = options.preserveDrawingBuffer ?? false;
  const placedMarkers = listCityMarkers(city.markers);
  const bounds = getGridBounds(city.blocks);

  const stageEl = document.createElement('section');
  stageEl.className = 'city-stage';
  stageEl.dataset.testid = 'city-stage';
  stageEl.dataset.stageState = 'loading';
  stageEl.dataset.cityId = city.id;
  stageEl.dataset.renderedBlocks = '0';
  stageEl.dataset.renderedMarkers = '0';
  stageEl.setAttribute('aria-label', `${city.name} tabletop stage`);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'city-stage__viewport';
  viewportEl.dataset.testid = 'city-stage-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'city-stage__canvas';
  canvas.dataset.testid = 'city-stage-canvas';

  const markersOverlayEl = document.createElement('div');
  markersOverlayEl.className = 'city-stage__markers';
  markersOverlayEl.dataset.testid = 'stage-markers-overlay';
  markersOverlayEl.hidden = true;

  const statusEl = document.createElement('div');
  statusEl.className = 'city-stage__status';
  statusEl.dataset.testid = 'stage-status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.textContent = `Loading ${city.name} miniature blocks…`;

  const errorEl = document.createElement('div');
  errorEl.className = 'city-stage__error';
  errorEl.dataset.testid = 'stage-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  viewportEl.append(canvas, markersOverlayEl, statusEl, errorEl);
  const legendEl = buildLegendElement(placedMarkers);
  stageEl.append(viewportEl, legendEl);
  container.replaceChildren(stageEl);

  let state: CityStageState = 'loading';
  let errorMessage: string | null = null;
  let disposed = false;
  let resourcesReleased = false;

  let renderer: THREE.WebGLRenderer | null = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3ece0);

  const ownedRoots = new Set<THREE.Object3D>([scene]);
  const renderedBlocks: RenderedBlockSummary[] = [];
  const markerBadges: MarkerBadgeEntry[] = [];

  function measureViewport(): { width: number; height: number } {
    const rect = viewportEl.getBoundingClientRect();
    const width = Math.max(Math.round(rect.width || viewportEl.clientWidth || 640), 1);
    const height = Math.max(Math.round(rect.height || viewportEl.clientHeight || 360), 1);
    return { width, height };
  }

  const initialViewport = measureViewport();
  let viewportWidth = initialViewport.width;
  let viewportHeight = initialViewport.height;
  let currentFrame = computeTabletopCameraFrame(
    bounds,
    city.cellSize,
    viewportWidth,
    viewportHeight,
  );

  const camera = new THREE.PerspectiveCamera(
    currentFrame.fovDegrees,
    currentFrame.aspect,
    currentFrame.near,
    currentFrame.far,
  );

  const projectVec = new THREE.Vector3();

  function releaseResources(): void {
    if (resourcesReleased) {
      return;
    }
    resourcesReleased = true;

    disposeObject3DResources(ownedRoots);
    ownedRoots.clear();
    scene.clear();

    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
  }

  function applyCameraAndProjection(): void {
    const measured = measureViewport();
    viewportWidth = measured.width;
    viewportHeight = measured.height;

    currentFrame = computeTabletopCameraFrame(
      bounds,
      city.cellSize,
      viewportWidth,
      viewportHeight,
    );

    camera.fov = currentFrame.fovDegrees;
    camera.aspect = currentFrame.aspect;
    camera.near = currentFrame.near;
    camera.far = currentFrame.far;
    camera.position.set(
      currentFrame.position.x,
      currentFrame.position.y,
      currentFrame.position.z,
    );
    camera.lookAt(currentFrame.target.x, currentFrame.target.y, currentFrame.target.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    if (renderer) {
      const pixelRatio =
        typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(viewportWidth, viewportHeight, false);
    }

    for (const badge of markerBadges) {
      const { labelAnchor } = badge.entry3D;
      projectVec.set(labelAnchor.x, labelAnchor.y, labelAnchor.z).project(camera);
      const sx = (projectVec.x * 0.5 + 0.5) * viewportWidth;
      const sy = (-projectVec.y * 0.5 + 0.5) * viewportHeight;
      badge.screenX = Number(sx.toFixed(2));
      badge.screenY = Number(sy.toFixed(2));
      badge.element.style.left = `${badge.screenX}px`;
      badge.element.style.top = `${badge.screenY}px`;
      badge.element.dataset.screenX = String(badge.screenX);
      badge.element.dataset.screenY = String(badge.screenY);
    }
  }

  function renderFrame(): void {
    if (disposed || !renderer) {
      return;
    }
    renderer.render(scene, camera);
  }

  function getSnapshot(): CityStageSnapshot {
    return {
      state,
      cityId: city.id,
      cityName: city.name,
      errorMessage,
      viewport: {
        width: viewportWidth,
        height: viewportHeight,
      },
      cameraPosition: { ...currentFrame.position },
      cameraTarget: { ...currentFrame.target },
      renderedBlockCount: renderedBlocks.length,
      renderedMarkerCount: markerBadges.length,
      blocks: renderedBlocks.map((block) => ({
        ...block,
        position: { ...block.position },
      })),
      markers: markerBadges.map((badge) => ({
        marker: badge.entry3D.marker,
        worldPosition: { ...badge.entry3D.worldPosition },
        labelAnchor: { ...badge.entry3D.labelAnchor },
        screenPosition: {
          x: badge.screenX,
          y: badge.screenY,
        },
      })),
    };
  }

  function setupSceneLightingAndTabletop(): void {
    const hemiLight = new THREE.HemisphereLight(0xfff9ef, 0xc7d2de, 1.55);
    hemiLight.position.set(0, 12, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
    keyLight.position.set(5.5, 9.8, 6.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    const shadowHalfExtent = Math.max((bounds?.width ?? 7) * city.cellSize * 0.75, 5.5);
    keyLight.shadow.camera.left = -shadowHalfExtent;
    keyLight.shadow.camera.right = shadowHalfExtent;
    keyLight.shadow.camera.top = shadowHalfExtent;
    keyLight.shadow.camera.bottom = -shadowHalfExtent;
    keyLight.shadow.bias = -0.0008;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.75);
    fillLight.position.set(-5.2, 5.8, -4.4);
    scene.add(fillLight);

    scene.add(createTabletopBoard(city));
  }

  async function initializeStage(): Promise<CityStageSnapshot> {
    if (disposed || resourcesReleased) {
      return getSnapshot();
    }

    if (city.blocks.length === 0) {
      throw new Error('Cannot render an empty city layout without placed road blocks.');
    }

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        preserveDrawingBuffer,
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Unable to initialize WebGL tabletop renderer: ${reason}`);
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    setupSceneLightingAndTabletop();
    applyCameraAndProjection();

    // Validate all required piece definitions upfront and load each distinct GLB once.
    const uniquePieceIds = new Set<RoadBlockPieceId>();
    for (const block of city.blocks) {
      const definition = getRoadBlockPiece(block.pieceId);
      if (!definition) {
        throw new Error(
          `Unknown Road Block Kit piece "${String(block.pieceId)}" at (${block.x}, ${block.z}).`,
        );
      }
      uniquePieceIds.add(definition.id);
    }

    const failedAssetUrls: string[] = [];
    const loadingManager = new THREE.LoadingManager();
    loadingManager.onError = (failedUrl) => {
      failedAssetUrls.push(failedUrl);
    };

    const gltfLoader = new GLTFLoader(loadingManager);
    const templateByPieceId = new Map<RoadBlockPieceId, THREE.Object3D>();

    await Promise.all(
      [...uniquePieceIds].map(async (pieceId) => {
        const piece = getRoadBlockPiece(pieceId)!;
        const resolvedModelUrl = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
        let gltf;
        try {
          gltf = await gltfLoader.loadAsync(resolvedModelUrl);
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          throw new Error(`Failed to load road block asset "${resolvedModelUrl}": ${detail}`);
        }

        const templateRoots = gltf.scenes?.length ? gltf.scenes : [gltf.scene];
        if (disposed || resourcesReleased) {
          disposeObject3DResources(templateRoots);
          return;
        }
        for (const root of templateRoots) {
          ownedRoots.add(root);
        }

        let meshCount = 0;
        let missingTexture = false;
        gltf.scene.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            meshCount += 1;
            child.castShadow = true;
            child.receiveShadow = true;
            const materials = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of materials) {
              if (mat instanceof THREE.MeshStandardMaterial) {
                if (!mat.map) {
                  missingTexture = true;
                } else {
                  mat.map.colorSpace = THREE.SRGBColorSpace;
                }
              }
            }
          }
        });

        if (meshCount === 0) {
          throw new Error(`Loaded GLB "${resolvedModelUrl}" contained no renderable meshes.`);
        }
        if (missingTexture) {
          const expectedTextureUrl = resolveAssetUrl(piece.textureUrl, assetBaseUrl);
          throw new Error(
            `Failed to load shared road colormap texture "${expectedTextureUrl}" for "${pieceId}".`,
          );
        }

        templateByPieceId.set(pieceId, gltf.scene);
      }),
    );

    if (disposed || resourcesReleased) {
      return getSnapshot();
    }

    if (failedAssetUrls.length > 0) {
      throw new Error(`Failed to load city assets: ${failedAssetUrls.join(', ')}`);
    }

    const blocksGroup = new THREE.Group();
    blocksGroup.name = 'city-blocks';

    for (const block of city.blocks) {
      const template = templateByPieceId.get(block.pieceId)!;
      const instance = template.clone(true);
      const transform = getBlockWorldTransform(block, city.cellSize);

      instance.position.set(transform.position.x, transform.position.y, transform.position.z);
      instance.rotation.set(0, transform.yawRadians, 0);
      instance.scale.setScalar(transform.scale);
      instance.name = `block-${block.pieceId}-${block.x}-${block.z}`;
      instance.userData = {
        kind: 'city-block',
        pieceId: block.pieceId,
        x: block.x,
        z: block.z,
        rotation: block.rotation,
      };

      blocksGroup.add(instance);
      renderedBlocks.push({
        pieceId: block.pieceId,
        x: block.x,
        z: block.z,
        rotation: block.rotation,
        position: transform.position,
        yawRadians: transform.yawRadians,
        scale: transform.scale,
      });
    }
    scene.add(blocksGroup);

    const markersGroup = new THREE.Group();
    markersGroup.name = 'city-markers';

    for (const marker of placedMarkers) {
      const underlyingBlock = getBlockAt(city.blocks, marker);
      const entry3D = createRaceMarker3D(marker, underlyingBlock, city.cellSize);
      markersGroup.add(entry3D.object);

      const badgeEl = createMarkerBadgeElement(marker);
      markersOverlayEl.append(badgeEl);
      markerBadges.push({
        entry3D,
        element: badgeEl,
        screenX: 0,
        screenY: 0,
      });
    }
    scene.add(markersGroup);

    markersOverlayEl.hidden = false;
    applyCameraAndProjection();
    renderFrame();
    renderer.getContext().finish();

    state = 'ready';
    statusEl.hidden = true;
    errorEl.hidden = true;
    stageEl.dataset.renderedBlocks = String(renderedBlocks.length);
    stageEl.dataset.renderedMarkers = String(markerBadges.length);
    stageEl.dataset.stageState = 'ready';

    return getSnapshot();
  }

  let initError: Error | null = null;

  const settled: Promise<CityStageSnapshot> = initializeStage().catch((cause: unknown) => {
    const err = cause instanceof Error ? cause : new Error(String(cause));
    initError = err;
    releaseResources();
    if (!disposed) {
      state = 'error';
      errorMessage = err.message;
      statusEl.hidden = true;
      markersOverlayEl.hidden = true;
      errorEl.hidden = false;
      errorEl.textContent = `Could not render city stage: ${err.message}`;
      stageEl.dataset.stageState = 'error';
    }
    return getSnapshot();
  });

  function resize(): void {
    if (disposed) {
      return;
    }
    applyCameraAndProjection();
    if (state === 'ready') {
      renderFrame();
    }
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      resize();
    });
    resizeObserver.observe(viewportEl);
  }

  const onWindowResize = (): void => {
    resize();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize);
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    resizeObserver?.disconnect();
    resizeObserver = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onWindowResize);
    }

    releaseResources();
  }

  return {
    element: stageEl,
    canvas,
    settled,
    async waitForReady(): Promise<CityStageSnapshot> {
      const snapshot = await settled;
      if (initError) {
        throw initError;
      }
      return snapshot;
    },
    getState(): CityStageState {
      return state;
    },
    getSnapshot,
    resize,
    dispose,
  };
}
