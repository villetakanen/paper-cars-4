import './placement.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  canPlaceMarkerAt,
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getRoadBlockPiece,
  gridCoordKey,
  listCityMarkers,
  sameGridCoord,
  type BlockRotation,
  type CityDefinition,
  type GridBounds,
  type GridCoord,
  type PlacedRaceMarker,
  type RoadBlockPieceId,
  type WorldPoint3D,
} from '../city/index.js';
import {
  computeTabletopCameraFrame,
  computeWorkingGridBounds,
  getTabletopPlinthBounds,
  resolveAssetUrl,
  snapWorldPointToGridCell,
} from './assets.js';
import { createRaceMarker3D, type RaceMarker3DEntry } from './markers3d.js';
import {
  createPlacementGridContent,
  createPlacementHoverReticle,
} from './placementGrid3d.js';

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
  /**
   * Invoked with snapped coordinates when Stage is ready and idle.
   * Road mode targets empty cells; marker mode targets visible, unmarked road tiles.
   */
  readonly onTargetCell?: (coord: GridCoord) => void;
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
  /**
   * Toggles the interactive grid-snapping placement overlay.
   * Disabled (`false`) by default so inspect mode renders without any grid overlay.
   */
  setPlacementEnabled(enabled: boolean): void;
  setPlacementMode(mode: 'road' | 'marker' | null): void;
  /**
   * Promptly updates the rendered 3D tabletop blocks, markers, working grid, and framing
   * to match canonical `city` state after autosave without remounting Stage.
   */
  updateCity(city: CityDefinition): Promise<void>;
  resize(): void;
  dispose(): void;
}

interface MarkerBadgeEntry {
  readonly entry3D: RaceMarker3DEntry;
  readonly element: HTMLElement;
  screenX: number;
  screenY: number;
}

type PointerTargetStatus = 'idle' | 'free' | 'occupied';

type PointerTargetResolution =
  | { readonly kind: 'free'; readonly coord: GridCoord }
  | { readonly kind: 'occupied'; readonly coord: GridCoord | null }
  | { readonly kind: 'off-grid' }
  | { readonly kind: 'blocked' };

const TABLETOP_GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const POINTER_DRAG_SLOP_PX = 12;

class StageDisposedError extends Error {
  constructor() {
    super('Stage was disposed before async asset loading completed.');
    this.name = 'StageDisposedError';
  }
}

function cloneCityDefinition(source: CityDefinition): CityDefinition {
  return {
    id: source.id,
    name: source.name,
    cellSize: source.cellSize,
    blocks: source.blocks.map((block) => ({
      x: block.x,
      z: block.z,
      pieceId: block.pieceId,
      rotation: block.rotation,
    })),
    markers: {
      startFinish:
        source.markers.startFinish === null
          ? null
          : {
              x: source.markers.startFinish.x,
              z: source.markers.startFinish.z,
            },
      routeCheckpoints: source.markers.routeCheckpoints.map((coord) => ({
        x: coord.x,
        z: coord.z,
      })),
      repairSlots: source.markers.repairSlots.map((coord) => ({
        x: coord.x,
        z: coord.z,
      })),
    },
  };
}

function collectUniquePieceIds(city: CityDefinition): Set<RoadBlockPieceId> {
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
  return uniquePieceIds;
}

function serializeMarkersSignature(city: CityDefinition): string {
  const markers = listCityMarkers(city.markers);
  return markers
    .map((marker) => {
      const underlying = getBlockAt(city.blocks, marker);
      const underlyingPart = underlying ? `${underlying.pieceId}@${underlying.rotation}` : 'none';
      const orderPart = marker.type === 'route-checkpoint' ? `#${marker.order}` : '';
      return `${marker.type}${orderPart}:${marker.x},${marker.z}:${underlyingPart}:${city.cellSize}`;
    })
    .join('|');
}

function serializePlacementGridSignature(
  workingBounds: GridBounds,
  city: CityDefinition,
): string {
  const occupied = city.blocks
    .map((b) => gridCoordKey(b))
    .sort()
    .join(';');
  return `${workingBounds.minX},${workingBounds.maxX},${workingBounds.minZ},${workingBounds.maxZ}|${city.cellSize}|${occupied}`;
}

function extractGridCoordFromObject(object: THREE.Object3D | null): GridCoord | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const data = current.userData as { x?: unknown; z?: unknown } | undefined;
    if (typeof data?.x === 'number' && typeof data?.z === 'number') {
      return { x: data.x, z: data.z };
    }
    current = current.parent;
  }
  return null;
}

function createTabletopBoard(bounds: GridBounds | null, cellSize: number): THREE.Group {
  const plinth = getTabletopPlinthBounds(bounds, cellSize);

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

/**
 * Mounts the 3D tabletop City Builder Stage inside `container`.
 *
 * - Inspect mode (`placementEnabled = false`, default) renders the miniature city (or an
 *   empty cardboard tabletop for newly created cities) with projected race markers and no grid.
 * - Placement mode (`handle.setPlacementEnabled(true)`) displays a snapping grid overlay across
 *   all free cells (including a perimeter border beyond existing roads) and maps unobstructed
 *   free-cell clicks/taps to `options.onTargetCell(coord)` via Three.js camera raycasting.
 * - `handle.updateCity(city)` reconciles rendered blocks, markers, working grid, and framing
 *   in place from canonical headless state without remounting Stage.
 * - Browser tests can project any integer `GridCoord` to viewport click coordinates using
 *   `projectGridCellToViewport(handle.getSnapshot(), coord, city.cellSize)`.
 */
export function mountCityStage(
  container: HTMLElement,
  city: CityDefinition,
  options: MountCityStageOptions = {},
): CityStageHandle {
  const assetBaseUrl = options.assetBaseUrl ?? import.meta.env.BASE_URL;
  const preserveDrawingBuffer = options.preserveDrawingBuffer ?? false;

  let activeCity: CityDefinition = cloneCityDefinition(city);
  let placementMode: 'road' | 'marker' | null = null;
  let targetStatus: PointerTargetStatus = 'idle';
  let hoveredFreeCoord: GridCoord | null = null;
  let latestRevision = 0;
  let settledRevision = 0;

  const initialMarkers = listCityMarkers(activeCity.markers);

  const stageEl = document.createElement('section');
  stageEl.className = 'city-stage';
  stageEl.dataset.testid = 'city-stage';
  stageEl.dataset.stageState = 'loading';
  stageEl.dataset.stageBusy = 'true';
  stageEl.dataset.placementEnabled = 'false';
  stageEl.dataset.targetStatus = 'idle';
  stageEl.dataset.cityId = activeCity.id;
  stageEl.dataset.renderedBlocks = '0';
  stageEl.dataset.renderedMarkers = '0';
  stageEl.setAttribute('aria-label', `${activeCity.name} tabletop stage`);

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

  const placementOverlayEl = document.createElement('div');
  placementOverlayEl.className = 'city-stage__placement-overlay';
  placementOverlayEl.dataset.testid = 'stage-placement-overlay';
  placementOverlayEl.hidden = true;

  const placementPillEl = document.createElement('div');
  placementPillEl.className = 'city-stage__placement-pill';
  placementPillEl.dataset.testid = 'stage-placement-pill';
  const placementDotEl = document.createElement('span');
  placementDotEl.className = 'city-stage__placement-dot';
  placementDotEl.setAttribute('aria-hidden', 'true');
  const placementTextEl = document.createElement('span');
  placementTextEl.className = 'city-stage__placement-text';
  placementPillEl.append(placementDotEl, placementTextEl);
  placementOverlayEl.append(placementPillEl);

  const statusEl = document.createElement('div');
  statusEl.className = 'city-stage__status';
  statusEl.dataset.testid = 'stage-status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.textContent = `Loading ${activeCity.name} miniature blocks…`;

  const errorEl = document.createElement('div');
  errorEl.className = 'city-stage__error';
  errorEl.dataset.testid = 'stage-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  viewportEl.append(canvas, markersOverlayEl, placementOverlayEl, statusEl, errorEl);
  let legendEl = buildLegendElement(initialMarkers);
  stageEl.append(viewportEl, legendEl);
  container.replaceChildren(stageEl);

  let state: CityStageState = 'loading';
  let errorMessage: string | null = null;
  let disposed = false;
  let resourcesReleased = false;

  let renderer: THREE.WebGLRenderer | null = null;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3ece0);

  let keyLight: THREE.DirectionalLight | null = null;
  let tabletopBoardGroup: THREE.Group | null = null;
  let currentPlinthSignature = '';
  let currentMarkersSignature = '';
  let currentPlacementGridSignature = '';

  const blocksGroup = new THREE.Group();
  blocksGroup.name = 'city-blocks';
  const markersGroup = new THREE.Group();
  markersGroup.name = 'city-markers';
  const placementGridGroup = new THREE.Group();
  placementGridGroup.name = 'placement-grid';
  placementGridGroup.visible = false;

  let staticGridContentGroup: THREE.Group | null = null;
  let hoverReticleGroup: THREE.Group = createPlacementHoverReticle(activeCity.cellSize);
  let hoverReticleCellSize = activeCity.cellSize;
  placementGridGroup.add(hoverReticleGroup);

  const ownedRoots = new Set<THREE.Object3D>([scene]);
  const templateByPieceId = new Map<RoadBlockPieceId, THREE.Object3D>();
  const inFlightPieceLoads = new Map<RoadBlockPieceId, Promise<THREE.Object3D>>();

  const renderedBlocks: RenderedBlockSummary[] = [];
  const markerBadges: MarkerBadgeEntry[] = [];

  const projectVec = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const planeHitVec = new THREE.Vector3();
  let pointerDownClientPos: { readonly x: number; readonly y: number } | null = null;

  function isBusy(): boolean {
    if (state === 'error' || disposed) {
      return false;
    }
    return state === 'loading' || settledRevision < latestRevision;
  }

  function syncBusyState(): void {
    stageEl.dataset.stageBusy = String(isBusy());
  }

  function getFramingBounds(): GridBounds | null {
    return placementMode === 'road'
      ? computeWorkingGridBounds(activeCity.blocks)
      : getGridBounds(activeCity.blocks);
  }

  function syncPlacementOverlayUI(): void {
    const showOverlay = placementMode !== null && state === 'ready' && !disposed;
    placementOverlayEl.hidden = !showOverlay;
    if (!showOverlay) {
      return;
    }

    if (isBusy()) {
      placementTextEl.textContent = 'Updating city grid…';
      return;
    }
    if (placementMode === 'marker') {
      placementTextEl.textContent = targetStatus === 'free' && hoveredFreeCoord !== null
        ? `Road tile (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to place marker`
        : 'Choose an unmarked road tile to place a marker';
      return;
    }
    if (targetStatus === 'free' && hoveredFreeCoord !== null) {
      placementTextEl.textContent = `Snap cell (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to place`;
      return;
    }
    if (targetStatus === 'occupied') {
      placementTextEl.textContent = 'Cell occupied · Select an open grid slot';
      return;
    }
    if (activeCity.blocks.length === 0) {
      placementTextEl.textContent = 'Empty tabletop grid · Tap any cell to start building';
      return;
    }
    placementTextEl.textContent = 'Snap grid active · Tap an open cell to place road';
  }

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
    getFramingBounds(),
    activeCity.cellSize,
    viewportWidth,
    viewportHeight,
  );

  const camera = new THREE.PerspectiveCamera(
    currentFrame.fovDegrees,
    currentFrame.aspect,
    currentFrame.near,
    currentFrame.far,
  );

  function releaseResources(): void {
    if (resourcesReleased) {
      return;
    }
    resourcesReleased = true;

    disposeObject3DResources(ownedRoots);
    ownedRoots.clear();
    templateByPieceId.clear();
    inFlightPieceLoads.clear();
    scene.clear();
    tabletopBoardGroup = null;
    staticGridContentGroup = null;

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
      getFramingBounds(),
      activeCity.cellSize,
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

  function renderFrame(finishGl: boolean = false): void {
    if (disposed || !renderer) {
      return;
    }
    renderer.render(scene, camera);
    if (finishGl) {
      renderer.getContext().finish();
    }
  }

  function getSnapshot(): CityStageSnapshot {
    return {
      state,
      cityId: activeCity.id,
      cityName: activeCity.name,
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

  function syncTabletopAndLighting(): void {
    const framingBounds = getFramingBounds();
    const plinth = getTabletopPlinthBounds(framingBounds, activeCity.cellSize);
    const nextPlinthSignature = [
      plinth.centerX,
      plinth.centerZ,
      plinth.topWidth,
      plinth.topDepth,
      plinth.rimWidth,
      plinth.rimDepth,
      activeCity.cellSize,
    ].join(',');

    if (nextPlinthSignature !== currentPlinthSignature || !tabletopBoardGroup) {
      if (tabletopBoardGroup) {
        scene.remove(tabletopBoardGroup);
        disposeObject3DResources([tabletopBoardGroup]);
      }
      tabletopBoardGroup = createTabletopBoard(framingBounds, activeCity.cellSize);
      scene.add(tabletopBoardGroup);
      currentPlinthSignature = nextPlinthSignature;
    }

    if (keyLight) {
      const span = Math.max(framingBounds?.width ?? 7, framingBounds?.depth ?? 7, 7);
      const shadowHalfExtent = Math.max(span * activeCity.cellSize * 0.75, 5.5);
      keyLight.position.set(plinth.centerX + 5.5, 9.8, plinth.centerZ + 6.4);
      keyLight.target.position.set(plinth.centerX, 0, plinth.centerZ);
      keyLight.shadow.camera.left = -shadowHalfExtent;
      keyLight.shadow.camera.right = shadowHalfExtent;
      keyLight.shadow.camera.top = shadowHalfExtent;
      keyLight.shadow.camera.bottom = -shadowHalfExtent;
      keyLight.shadow.camera.updateProjectionMatrix();
      keyLight.target.updateMatrixWorld(true);
    }
  }

  function syncPlacementGrid(): void {
    const workingBounds = computeWorkingGridBounds(activeCity.blocks);
    stageEl.dataset.gridBounds = `${workingBounds.minX},${workingBounds.maxX},${workingBounds.minZ},${workingBounds.maxZ}`;

    if (placementMode === null || state !== 'ready') {
      placementGridGroup.visible = false;
      hoverReticleGroup.visible = false;
      return;
    }

    if (hoverReticleCellSize !== activeCity.cellSize) {
      placementGridGroup.remove(hoverReticleGroup);
      disposeObject3DResources([hoverReticleGroup]);
      hoverReticleGroup = createPlacementHoverReticle(activeCity.cellSize);
      hoverReticleCellSize = activeCity.cellSize;
      placementGridGroup.add(hoverReticleGroup);
    }

    if (placementMode === 'marker') {
      placementGridGroup.visible = true;
      if (staticGridContentGroup) staticGridContentGroup.visible = false;
      hoverReticleGroup.visible = false;
      return;
    }

    const nextGridSignature = serializePlacementGridSignature(workingBounds, activeCity);
    if (nextGridSignature !== currentPlacementGridSignature || !staticGridContentGroup) {
      if (staticGridContentGroup) {
        placementGridGroup.remove(staticGridContentGroup);
        disposeObject3DResources([staticGridContentGroup]);
      }
      staticGridContentGroup = createPlacementGridContent(
        workingBounds,
        activeCity.blocks,
        activeCity.cellSize,
      );
      placementGridGroup.add(staticGridContentGroup);
      currentPlacementGridSignature = nextGridSignature;
    }

    placementGridGroup.visible = true;
    staticGridContentGroup!.visible = true;
    if (hoveredFreeCoord && getBlockAt(activeCity.blocks, hoveredFreeCoord) === undefined) {
      hoverReticleGroup.position.set(
        hoveredFreeCoord.x * activeCity.cellSize,
        0,
        hoveredFreeCoord.z * activeCity.cellSize,
      );
      hoverReticleGroup.visible = !isBusy();
    } else {
      hoverReticleGroup.visible = false;
    }
  }

  function setupSceneHierarchyAndLighting(): void {
    const hemiLight = new THREE.HemisphereLight(0xfff9ef, 0xc7d2de, 1.55);
    hemiLight.position.set(0, 12, 0);
    scene.add(hemiLight);

    keyLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.bias = -0.0008;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.75);
    fillLight.position.set(-5.2, 5.8, -4.4);
    scene.add(fillLight);

    scene.add(blocksGroup);
    scene.add(markersGroup);
    scene.add(placementGridGroup);

    syncTabletopAndLighting();
  }

  function loadPieceTemplate(pieceId: RoadBlockPieceId): Promise<THREE.Object3D> {
    const cached = templateByPieceId.get(pieceId);
    if (cached) {
      return Promise.resolve(cached);
    }
    const existingLoad = inFlightPieceLoads.get(pieceId);
    if (existingLoad) {
      return existingLoad;
    }

    const piece = getRoadBlockPiece(pieceId)!;
    const resolvedModelUrl = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
    const failedAssetUrls: string[] = [];
    const loadingManager = new THREE.LoadingManager();
    loadingManager.onError = (failedUrl) => {
      failedAssetUrls.push(failedUrl);
    };
    const gltfLoader = new GLTFLoader(loadingManager);

    const loadPromise = (async (): Promise<THREE.Object3D> => {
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
        throw new StageDisposedError();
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
        disposeObject3DResources(templateRoots);
        throw new Error(`Loaded GLB "${resolvedModelUrl}" contained no renderable meshes.`);
      }
      if (missingTexture) {
        disposeObject3DResources(templateRoots);
        const expectedTextureUrl = resolveAssetUrl(piece.textureUrl, assetBaseUrl);
        throw new Error(
          `Failed to load shared road colormap texture "${expectedTextureUrl}" for "${pieceId}".`,
        );
      }
      if (failedAssetUrls.length > 0) {
        disposeObject3DResources(templateRoots);
        throw new Error(`Failed to load city assets: ${failedAssetUrls.join(', ')}`);
      }

      for (const root of templateRoots) {
        ownedRoots.add(root);
      }
      templateByPieceId.set(pieceId, gltf.scene);
      return gltf.scene;
    })().finally(() => {
      inFlightPieceLoads.delete(pieceId);
    });

    // Prevent unhandled rejection noise if a sibling piece fails first and releases Stage.
    void loadPromise.catch(() => undefined);
    inFlightPieceLoads.set(pieceId, loadPromise);
    return loadPromise;
  }

  function populateBlocksAndMarkers(nextCity: CityDefinition, forceMarkersRebuild: boolean): void {
    // Cloned block instances share BufferGeometry/Material/Texture owned by templateByPieceId.
    blocksGroup.clear();
    renderedBlocks.length = 0;

    for (const block of nextCity.blocks) {
      const template = templateByPieceId.get(block.pieceId)!;
      const instance = template.clone(true);
      const transform = getBlockWorldTransform(block, nextCity.cellSize);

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

    const nextMarkersSignature = serializeMarkersSignature(nextCity);
    if (forceMarkersRebuild || nextMarkersSignature !== currentMarkersSignature) {
      if (markersGroup.children.length > 0) {
        disposeObject3DResources([markersGroup]);
        markersGroup.clear();
      }
      markersOverlayEl.replaceChildren();
      markerBadges.length = 0;

      const placedMarkers = listCityMarkers(nextCity.markers);
      for (const marker of placedMarkers) {
        const underlyingBlock = getBlockAt(nextCity.blocks, marker);
        const entry3D = createRaceMarker3D(marker, underlyingBlock, nextCity.cellSize);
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

      const nextLegendEl = buildLegendElement(placedMarkers);
      legendEl.replaceWith(nextLegendEl);
      legendEl = nextLegendEl;
      currentMarkersSignature = nextMarkersSignature;
    }

    stageEl.dataset.cityId = nextCity.id;
    stageEl.setAttribute('aria-label', `${nextCity.name} tabletop stage`);
    stageEl.dataset.renderedBlocks = String(renderedBlocks.length);
    stageEl.dataset.renderedMarkers = String(markerBadges.length);
  }

  function clearHoverState(shouldRender: boolean): void {
    const hadVisibleHover = hoverReticleGroup.visible;
    const hadStatus = targetStatus !== 'idle' || hoveredFreeCoord !== null;
    hoveredFreeCoord = null;
    targetStatus = 'idle';
    stageEl.dataset.targetStatus = 'idle';
    delete stageEl.dataset.hoveredCell;
    hoverReticleGroup.visible = false;

    if (hadStatus) {
      syncPlacementOverlayUI();
    }
    if (shouldRender && hadVisibleHover) {
      renderFrame(false);
    }
  }

  function applyCanonicalCity(nextCity: CityDefinition, revision: number): void {
    activeCity = nextCity;
    settledRevision = revision;
    syncBusyState();

    if (hoveredFreeCoord && getBlockAt(activeCity.blocks, hoveredFreeCoord) !== undefined) {
      hoveredFreeCoord = null;
      targetStatus = 'occupied';
      stageEl.dataset.targetStatus = 'occupied';
      delete stageEl.dataset.hoveredCell;
    }

    populateBlocksAndMarkers(activeCity, false);
    syncTabletopAndLighting();
    syncPlacementGrid();
    syncPlacementOverlayUI();
    applyCameraAndProjection();
    renderFrame(true);
  }

  function resolvePointerTarget(clientX: number, clientY: number): PointerTargetResolution {
    if (disposed || resourcesReleased || placementMode === null || state !== 'ready' || isBusy()) {
      return { kind: 'blocked' };
    }

    const rect = canvas.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return { kind: 'off-grid' };
    }

    // Guard against UI/DOM surface occlusion (e.g. floating toolbars, modals, alerts, or legend).
    if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
      const topEl = document.elementFromPoint(clientX, clientY);
      if (topEl !== null && topEl !== canvas) {
        return { kind: 'blocked' };
      }
    }

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    pointerNdc.set(ndcX, ndcY);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(pointerNdc, camera);

    const hitPoint = raycaster.ray.intersectPlane(TABLETOP_GROUND_PLANE, planeHitVec);
    if (!hitPoint) {
      return { kind: 'off-grid' };
    }
    const planeDistance = raycaster.ray.origin.distanceTo(hitPoint);
    if (!Number.isFinite(planeDistance) || planeDistance <= 0) {
      return { kind: 'off-grid' };
    }

    // Guard against 3D surface occlusion: tall blocks (buildings/tunnels) and 3D marker gantries
    // intercept rays aimed through them before reaching free cells behind them on Y = 0.
    blocksGroup.updateMatrixWorld(true);
    markersGroup.updateMatrixWorld(true);
    const occluderHits = raycaster.intersectObjects([blocksGroup, markersGroup], true);
    const firstOccluder = occluderHits[0];
    if (placementMode === 'marker') {
      const coord = extractGridCoordFromObject(firstOccluder?.object ?? null);
      if (coord && canPlaceMarkerAt(activeCity.blocks, activeCity.markers, coord)) {
        return { kind: 'free', coord };
      }
      return { kind: 'occupied', coord };
    }
    if (firstOccluder && firstOccluder.distance <= planeDistance + 1e-4) {
      return {
        kind: 'occupied',
        coord: extractGridCoordFromObject(firstOccluder.object),
      };
    }

    const workingBounds = computeWorkingGridBounds(activeCity.blocks);
    const snapped = snapWorldPointToGridCell(
      hitPoint.x,
      hitPoint.z,
      workingBounds,
      activeCity.cellSize,
    );
    if (!snapped) {
      return { kind: 'off-grid' };
    }

    if (getBlockAt(activeCity.blocks, snapped) !== undefined) {
      return { kind: 'occupied', coord: snapped };
    }

    return { kind: 'free', coord: snapped };
  }

  function applyHoverResolution(resolution: PointerTargetResolution): void {
    if (resolution.kind === 'free') {
      const unchanged =
        targetStatus === 'free' &&
        hoveredFreeCoord !== null &&
        sameGridCoord(hoveredFreeCoord, resolution.coord) &&
        hoverReticleGroup.visible;
      if (unchanged) {
        return;
      }

      hoveredFreeCoord = resolution.coord;
      targetStatus = 'free';
      stageEl.dataset.targetStatus = 'free';
      stageEl.dataset.hoveredCell = `${resolution.coord.x},${resolution.coord.z}`;
      const block = placementMode === 'marker' ? getBlockAt(activeCity.blocks, resolution.coord) : undefined;
      const height = block ? getRoadBlockPiece(block.pieceId)?.bounds.max[1] ?? 0 : 0;
      hoverReticleGroup.position.set(
        resolution.coord.x * activeCity.cellSize,
        height,
        resolution.coord.z * activeCity.cellSize,
      );
      hoverReticleGroup.visible = true;
      syncPlacementOverlayUI();
      renderFrame(false);
      return;
    }

    if (resolution.kind === 'occupied') {
      const unchanged =
        targetStatus === 'occupied' && hoveredFreeCoord === null && !hoverReticleGroup.visible;
      if (unchanged) {
        return;
      }

      const wasReticleVisible = hoverReticleGroup.visible;
      hoveredFreeCoord = null;
      targetStatus = 'occupied';
      stageEl.dataset.targetStatus = 'occupied';
      delete stageEl.dataset.hoveredCell;
      hoverReticleGroup.visible = false;
      syncPlacementOverlayUI();
      if (wasReticleVisible) {
        renderFrame(false);
      }
      return;
    }

    clearHoverState(state === 'ready');
  }

  const onCanvasPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || placementMode === null || disposed || state !== 'ready' || isBusy()) {
      pointerDownClientPos = null;
      return;
    }
    pointerDownClientPos = { x: event.clientX, y: event.clientY };
  };

  const onCanvasPointerMove = (event: PointerEvent): void => {
    if (placementMode === null || disposed) {
      return;
    }
    applyHoverResolution(resolvePointerTarget(event.clientX, event.clientY));
  };

  const onCanvasPointerLeave = (): void => {
    pointerDownClientPos = null;
    if (placementMode === null || disposed) {
      return;
    }
    clearHoverState(state === 'ready');
  };

  const onCanvasClick = (event: MouseEvent): void => {
    const downPos = pointerDownClientPos;
    pointerDownClientPos = null;

    if (event.button !== 0 || placementMode === null || disposed || state !== 'ready' || isBusy()) {
      return;
    }
    if (
      downPos &&
      Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) > POINTER_DRAG_SLOP_PX
    ) {
      return;
    }

    const resolution = resolvePointerTarget(event.clientX, event.clientY);
    applyHoverResolution(resolution);
    if (resolution.kind === 'free') {
      options.onTargetCell?.({ x: resolution.coord.x, z: resolution.coord.z });
    }
  };

  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerleave', onCanvasPointerLeave);
  canvas.addEventListener('pointercancel', onCanvasPointerLeave);
  canvas.addEventListener('click', onCanvasClick);

  async function initializeStage(): Promise<CityStageSnapshot> {
    if (disposed || resourcesReleased) {
      return getSnapshot();
    }

    const uniquePieceIds = collectUniquePieceIds(activeCity);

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

    setupSceneHierarchyAndLighting();
    applyCameraAndProjection();

    try {
      await Promise.all([...uniquePieceIds].map((pieceId) => loadPieceTemplate(pieceId)));
    } catch (cause) {
      if (cause instanceof StageDisposedError || disposed || resourcesReleased) {
        return getSnapshot();
      }
      throw cause;
    }

    if (disposed || resourcesReleased) {
      return getSnapshot();
    }

    populateBlocksAndMarkers(activeCity, true);

    state = 'ready';
    markersOverlayEl.hidden = false;
    statusEl.hidden = true;
    errorEl.hidden = true;
    stageEl.dataset.stageState = 'ready';
    syncBusyState();
    syncTabletopAndLighting();
    syncPlacementGrid();
    syncPlacementOverlayUI();
    applyCameraAndProjection();
    renderFrame(true);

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
      placementOverlayEl.hidden = true;
      errorEl.hidden = false;
      errorEl.textContent = `Could not render city stage: ${err.message}`;
      stageEl.dataset.stageState = 'error';
      stageEl.dataset.stageBusy = 'false';
    }
    return getSnapshot();
  });

  function setPlacementMode(mode: 'road' | 'marker' | null): void {
    if (disposed || mode === placementMode) return;

    placementMode = mode;
    stageEl.dataset.placementEnabled = String(mode !== null);
    pointerDownClientPos = null;
    clearHoverState(false);

    if (state === 'ready' && !resourcesReleased) {
      syncTabletopAndLighting();
      syncPlacementGrid();
      syncPlacementOverlayUI();
      applyCameraAndProjection();
      renderFrame(true);
    } else {
      syncPlacementOverlayUI();
    }
  }

  async function updateCity(nextCity: CityDefinition): Promise<void> {
    if (disposed || resourcesReleased) {
      return;
    }

    const myRevision = ++latestRevision;

    try {
      const requiredPieceIds = collectUniquePieceIds(nextCity);
      const clonedNextCity = cloneCityDefinition(nextCity);

      const allTemplatesCached = [...requiredPieceIds].every((id) => templateByPieceId.has(id));
      if (state === 'ready' && allTemplatesCached) {
        clearHoverState(false);
        applyCanonicalCity(clonedNextCity, myRevision);
        return;
      }

      syncBusyState();
      clearHoverState(state === 'ready');
      syncPlacementOverlayUI();

      if (state === 'loading') {
        await settled;
      }
      if (disposed || resourcesReleased) {
        return;
      }
      if (initError || state === 'error') {
        throw initError ?? new Error(errorMessage ?? 'Cannot update city on failed Stage.');
      }

      await Promise.all([...requiredPieceIds].map((pieceId) => loadPieceTemplate(pieceId)));

      if (disposed || resourcesReleased) {
        return;
      }

      if (myRevision === latestRevision) {
        applyCanonicalCity(clonedNextCity, myRevision);
      }
    } catch (cause) {
      if (cause instanceof StageDisposedError || disposed || resourcesReleased) {
        return;
      }
      if (myRevision === latestRevision) {
        settledRevision = myRevision;
        syncBusyState();
        syncPlacementOverlayUI();
      }
      throw cause;
    }
  }

  function resize(): void {
    if (disposed) {
      return;
    }
    applyCameraAndProjection();
    if (state === 'ready') {
      renderFrame(false);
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

    canvas.removeEventListener('pointerdown', onCanvasPointerDown);
    canvas.removeEventListener('pointermove', onCanvasPointerMove);
    canvas.removeEventListener('pointerleave', onCanvasPointerLeave);
    canvas.removeEventListener('pointercancel', onCanvasPointerLeave);
    canvas.removeEventListener('click', onCanvasClick);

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
    setPlacementEnabled: (enabled) => setPlacementMode(enabled ? 'road' : null),
    setPlacementMode,
    updateCity,
    resize,
    dispose,
  };
}
