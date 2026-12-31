import { loadPiece } from './loadPiece.js';
import './placement.css';
import { createSelectionFocus } from './selectionFocus.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  DEFAULT_BLOCK_ROTATION,
  cloneCityDefinition,
  generateBuildingDescriptor,
  getGridBounds,
  getRoadBlockPiece,
  gridCoordKey,
  hasAmbiguousMarkerDecks,
  isDrivableBlock,
  isValidBlockRotation,
  listCityMarkers,
  planRaceMarkerEdit,
  sameGridCoord,
  type BlockRotation,
  type BuildingBlockPieceId,
  type CityDefinition,
  type GridBounds,
  type GridCoord,
  type MarkerCoord,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type RaceMarkerEditPlan,
  type RaceMarkerType,
  type RoadBlockPieceId,
  type WorldPoint3D,
} from '../city/index.js';
import { isTileElevationTool, planSculpt, smoothStrip, type SculptPlan, type SculptStroke, type SculptTool } from '../city/sculpt.js';
import {
  MARKING_LABELS,
  planMarkingPlacement,
  sameMarking,
  type MarkingId,
  type PlacedMarking,
} from '../city/markings.js';
import { paintTerrainTile, sameTerrain, type TerrainCorners, type TerrainPaint } from '../city/terrain.js';
import { paintScenery, sceneryBlocked, type SceneryTool } from '../city/scenery.js';
import { isElevation, isLargeBend, sameBlockHeight, type BlockHeight } from '../city/elevation.js';
import { createHeightProfile, getTerrainPieceGrade, HEIGHT_STEP, isSuspendedRoad, PAVEMENT_HEIGHT, roadHeightOffset } from '../city/profile.js';
import { applyCityBlockPlacementPlan, planCityBlockPlacement } from '../city/roadPlacement.js';
import { metres } from '../city/scale.js';
import { createBridgeStructure } from '../render/bridgeStructure.js';
import { createCityTerrain } from '../render/cityTerrain.js';
import { createMarkingMesh, createMarkingsGroup, disposeMarkingsGroup } from '../render/markings.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { getPlacedGroundPolygons, getPlacedRoadOpenings, groundContainsPoint, includeGroundFootprints, isSingleCellFootprint } from '../city/footprints.js';
import { getGroundBlockAt, rotateCardinalDirection, type BlockPlacementPlan } from '../city/grid.js';
import {
  applyTabletopCameraFrame,
  computeTabletopCameraFrame,
  computeWorkingGridBounds,
  resolveAssetUrl,
  snapWorldPointToGridCell,
  tabletopViewInsets,
  type TabletopSafeArea,
} from './assets.js';
import { assessMarkerSelection, selectCells, type Selection, type SelectionModel, type SelectionState } from './selection.js';
import { bindNavigationInput } from './navigationInput.js';
import { distanceToFrameTarget, navigateTabletopCamera } from './tabletopNavigation.js';
import {
  PERIMETER_AUTUMN_TREE_IDS,
  autumnFoliageOutsidePaint,
  createKenneyEdgeMaterial,
  loadAutumnFoliageTemplates,
  planAutumnFoliagePlacements,
  populateAutumnFoliageGroup,
  serializeAutumnBoundsSignature,
  shouldEnableWebGlAntialias,
} from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createPaintedScenery, disposePaintedScenery, stylePaintedScenery } from '../render/paintedScenery.js';
import { loadWoodlandTemplates, type WoodlandTemplates } from '../render/paintedWoodland.js';
import {
  computeGridSceneBounds,
  createGraphicStyle,
  defaultGraphicPreset,
  getPieceGraphicRole,
} from '../render/graphicStyle.js';
import { builderAtmosphere, createPostProcessing } from '../render/postProcessing.js';
import { createProceduralBuilding, styleProceduralBuilding } from '../render/proceduralBuilding.js';
import type { NatureAutumnTreeAssetId } from './kenneyKits.js';
import { createMarkerRoadQuery, createRaceMarker3D, isStartUnderBridge, type RaceMarker3DEntry } from './markers3d.js';
import {
  createGhostEdgeMaterial,
  createTranslucentGhostInstance,
  getPieceEdgeKind,
  applyRoadGrade,
  placeCityPiece,
  getPieceSeatedTopY,
  prepareLoadedPieceModel,
  type TranslucentGhostInstance,
} from './pieceRendering.js';
import {
  createDeckGrid,
  createPlacementHoverReticle,
  createSculptOutline,
  createTerrainGrid,
  createSmoothEndpoint,
  setPlacementHoverReticleSurface,
} from './placementGrid3d.js';

export type CityStageState = 'loading' | 'ready' | 'error';

export type CityStagePlacementMode = 'road' | 'roads' | 'piece' | 'marker' | 'marking' | 'erase' | 'paint' | 'scenery' | 'sculpt' | null;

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
  readonly viewOffsetY: number;
  readonly renderedBlockCount: number;
  readonly renderedMarkerCount: number;
  readonly blocks: readonly RenderedBlockSummary[];
  readonly markers: readonly RenderedMarkerSummary[];
}

export type CityStageBlockEdit =
  | { readonly kind: 'place'; readonly plan: BlockPlacementPlan }
  | { readonly kind: 'erase'; readonly target: PlacedRoadBlock }
  | { readonly kind: 'place-marking'; readonly marking: PlacedMarking }
  | { readonly kind: 'erase-marking'; readonly target: PlacedMarking };

export interface MountCityStageOptions {
  /** Override base URL for catalog GLB / texture resolution (defaults to `import.meta.env.BASE_URL`). */
  readonly assetBaseUrl?: string;
  /** Keep the selection while the pointer is over these settings. */
  readonly toolControls?: HTMLElement | readonly HTMLElement[];
  readonly onSelectionChange?: (selection: Selection | null) => void;
  readonly onSelectionConfirm?: (selection: Selection) => void;
  /** Retain the WebGL drawing buffer after presentation for `readPixels` verification (defaults to `false`). */
  readonly preserveDrawingBuffer?: boolean;
  /**
   * Invoked with snapped coordinates on confirmation by click or second tap.
   * - `'road'` mode (legacy): targets empty cells only.
   * Roads, piece and erase modes also supply the validated edit.
   * Marker mode reports the marked cell and any explicitly selected deck.
   */
  readonly onTargetCell?: (coord: MarkerCoord, edit?: CityStageBlockEdit) => void;
  /** Invoked with the proposed marker edit when confirming a Ready marker selection. */
  readonly onMarkerEdit?: (plan: RaceMarkerEditPlan) => void;
  /** Submit the terrain stroke, any rejection reason, and the exact proposed edit on release. */
  readonly onSculpt?: (stroke: SculptStroke, reason?: string, plan?: SculptPlan) => void;
  /** Called when a primary-button edit stroke starts. */
  readonly onStrokeStart?: () => void;
  /** Called after release or interruption and after the last requested city update settles. */
  readonly onStrokeEnd?: () => void;
  /** Invoked with the targeted piece on right-click when Stage is ready, idle and erasing is enabled. */
  readonly onEraseCell?: (coord: GridCoord, target: PlacedRoadBlock) => void;
  /** Invoked when right-clicking a placed marking while erasing is enabled. */
  readonly onEraseMarking?: (target: PlacedMarking) => void;
  /**
   * Initial gate for right-click `onEraseCell` interception (defaults to `true` when `onEraseCell` is provided).
   * Set to `false` (or call `handle.setEraseEnabled(false)`) when the app is read-only so native `contextmenu` is not intercepted.
   */
  readonly eraseEnabled?: boolean;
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
   * Toggles the legacy empty-only interactive grid-snapping placement overlay (`'road'` | `null`).
   * Disabled (`false`) by default so inspect mode renders without any grid overlay.
   */
  setPlacementEnabled(enabled: boolean): void;
  setPlacementMode(mode: CityStagePlacementMode): void;
  setSelectionModel(model: SelectionModel): void;
  setRoadHeight(step: number | null, rise: number, uphillBendExit?: number): void;
  setPaintTool(tool: TerrainPaint): void;
  setSceneryTool(tool: SceneryTool): void;
  setSculptTool(tool: SculptTool, height: number): void;
  setMarkerPlacementType(type: RaceMarkerType): void;
  setMarkingTool(id: MarkingId): void;
  /**
   * Configures the selected catalog piece and quarter-turn clockwise rotation.
   * Roads previews the complete edit with the placed road materials.
   */
  setPlacementPreview(pieceId: RoadBlockPieceId | null, rotation: BlockRotation, label?: string): void;
  /**
   * Toggles whether right-click (`contextmenu`) on existing cells intercepts and fires `onEraseCell`.
   */
  setEraseEnabled(enabled: boolean): void;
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

interface GeneratedBuildingInstance {
  readonly object: THREE.Group;
  readonly topY: number;
  dispose(): void;
}

type PointerTargetStatus = 'idle' | 'free' | 'occupied';


type PointerTargetResolution =
  | { readonly kind: 'free'; readonly coord: MarkerCoord; readonly edit?: CityStageBlockEdit; readonly road?: PlacedRoadBlock;
      readonly scenery?: CityDefinition; readonly markerPlan?: RaceMarkerEditPlan }
  | { readonly kind: 'occupied'; readonly coord: GridCoord | null; readonly reason?: string; readonly state?: 'blocked' | 'incomplete' | 'unchanged' }
  | { readonly kind: 'off-grid' }
  | { readonly kind: 'blocked' };

const TABLETOP_GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const POINTER_DRAG_SLOP_PX = 12;
const STROKE_SAMPLE_SPACING_PX = 3;
const STACKED_ROAD_REASON = 'This cell has multiple road decks. Choose a road height.';
const ROAD_PLACEMENT_TERRAIN_PREVIEW = 'road-placement-terrain-preview';
const ELEVATION_PREVIEW = 'elevation-preview';

interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

interface SculptGesture {
  readonly pointerId: number;
  readonly touch: boolean;
  readonly visited: Set<string>;
  readonly pending: PointerPosition[];
  lastPoint: PointerPosition;
  collecting: boolean;
  started: boolean;
  readonly sculpt: SculptStroke & { readonly cells: GridCoord[] };
  sculptPlan?: ReturnType<typeof planSculpt>;
  submitSculpt: boolean;
}

class StageDisposedError extends Error {
  constructor() {
    super('Stage was disposed before async asset loading completed.');
    this.name = 'StageDisposedError';
  }
}

function collectGlbPieceIds(city: CityDefinition): Set<RoadBlockPieceId> {
  const uniquePieceIds = new Set<RoadBlockPieceId>();
  for (const block of city.blocks) {
    const definition = getRoadBlockPiece(block.pieceId);
    if (!definition) {
      throw new Error(
        `Unknown Road Block Kit piece "${String(block.pieceId)}" at (${block.x}, ${block.z}).`,
      );
    }
    if (!definition.generatedBuildingStyle) {
      uniquePieceIds.add(definition.id);
    }
  }
  return uniquePieceIds;
}

function markerKey(marker: MarkerCoord): string {
  return `${gridCoordKey(marker)}:${marker.elevation ?? 'auto'}`;
}

function serializeMarkersSignature(
  city: CityDefinition,
  markers: readonly PlacedRaceMarker[],
  supportingRoads: ReadonlyMap<string, PlacedRoadBlock>,
): string {
  return markers.map((marker) => {
    const road = supportingRoads.get(markerKey(marker));
    const support = road ? `${gridCoordKey(road)}:${road.pieceId}@${road.rotation}:${road.elevation ?? 0}:${JSON.stringify(road.slope)}` : 'none';
    const order = marker.type === 'route-checkpoint' ? `#${marker.order}` : '';
    const underBridge = isStartUnderBridge(marker, road, city.cellSize, city.blocks);
    return `${marker.type}${order}:${markerKey(marker)}:${support}:${city.cellSize}:${underBridge}`;
  }).join('|');
}

function extractBlockSurfaceOwner(object: THREE.Object3D): {
  block: PlacedRoadBlock;
  markerStructure?: true;
} | undefined {
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (current.userData.kind === 'city-block') return { block: current.userData.block };
    if (current.userData.kind === 'race-marker' && current.userData.block) {
      return { block: current.userData.block, markerStructure: true };
    }
  }
  return undefined;
}

function createMarkerBadgeElement(marker: PlacedRaceMarker): HTMLElement {
  const badge = document.createElement('div');
  badge.className = `stage-marker stage-marker--${marker.type}`;
  badge.dataset.testid = 'stage-marker';
  badge.dataset.markerType = marker.type;
  badge.dataset.gridX = String(marker.x);
  badge.dataset.gridZ = String(marker.z);
  const location = `(${marker.x}, ${marker.z})${marker.elevation === undefined ? '' : `, road step ${marker.elevation}`}`;

  if (marker.type === 'start-finish') {
    badge.setAttribute('aria-label', `Start / Finish checkpoint at ${location}`);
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
      `Route checkpoint ${marker.order} at ${location}`,
    );
    const text = document.createElement('span');
    text.className = 'stage-marker__text';
    text.textContent = String(marker.order);
    badge.append(text);
  } else {
    badge.setAttribute('aria-label', `Repair slot at ${location}`);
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
  const toolControls = options.toolControls instanceof HTMLElement
    ? [options.toolControls]
    : options.toolControls ?? [];

  let activeCity: CityDefinition = cloneCityDefinition(city);
  let heightProfile = createHeightProfile(activeCity);
  let paintTool: TerrainPaint = 'pavement';
  let sceneryTool: SceneryTool = 'woodland';
  let sceneryHover: {
    city: CityDefinition;
    coord: GridCoord;
    tool: SceneryTool;
    resolution: PointerTargetResolution;
  } | undefined;
  let placementMode: CityStagePlacementMode = null;
  let roadStep: number | null = null;
  let roadRise = 0;
  let uphillBendExit = 0;
  const roadDeckPlane = TABLETOP_GROUND_PLANE.clone();
  const restoreRoadDeck: (() => void)[] = [];
  const fadedRoadMaterials = new Map<THREE.Material, THREE.Material>();
  let sculptTool: SculptTool = 'raise';
  let sculptHeight = 0;
  let sculptHoverPlan: {
    city: CityDefinition;
    coord: GridCoord;
    tool: SculptTool;
    height: number;
    plan: ReturnType<typeof planSculpt>;
  } | undefined;
  let eraseEnabled = options.eraseEnabled ?? true;
  let previewLabel: string | undefined;
  let previewPieceId: RoadBlockPieceId | null = null;
  let previewRotation: BlockRotation = DEFAULT_BLOCK_ROTATION;
  let latestPreviewToken = 0;
  let targetStatus: PointerTargetStatus = 'idle';
  let selectionState: SelectionState | undefined;
  let placementReason: string | undefined;
  let hoveredFreeCoord: GridCoord | null = null;
  let hoveredInvalidCoord: GridCoord | null = null;
  let hoveredEdit: CityStageBlockEdit | undefined;
  let markerHover: {
    city: CityDefinition;
    type: RaceMarkerType;
    x: number;
    z: number;
    elevation: number | undefined;
    resolution: PointerTargetResolution;
  } | undefined;
  let hoveredMarkerPlan: RaceMarkerEditPlan | undefined;
  let inspectedRoad: PlacedRoadBlock | undefined;
  let hoverPointer: { x: number; y: number } | null = null;
  let markerPlacementType: RaceMarkerType = 'repair-slot';
  let markingToolId: MarkingId = 'solid-line';
  let previewMarking: PlacedMarking | undefined;
  let latestRevision = 0;
  let settledRevision = 0;

  const initialMarkers = listCityMarkers(activeCity.markers);

  const stageEl = document.createElement('section');
  stageEl.className = 'city-stage';
  stageEl.dataset.testid = 'city-stage';
  stageEl.dataset.stageState = 'loading';
  stageEl.dataset.stageBusy = 'true';
  stageEl.dataset.placementEnabled = 'false';
  stageEl.dataset.placementMode = 'none';
  stageEl.dataset.previewPiece = '';
  stageEl.dataset.previewRotation = String(DEFAULT_BLOCK_ROTATION);
  stageEl.dataset.previewGhostVisible = 'false';
  stageEl.dataset.targetStatus = 'idle';
  stageEl.dataset.cityId = activeCity.id;
  stageEl.dataset.renderedBlocks = '0';
  stageEl.dataset.renderedMarkers = '0';
  stageEl.dataset.renderedMarkings = String(activeCity.markings?.length ?? 0);
  stageEl.dataset.markingTool = markingToolId;
  stageEl.dataset.previewMarkingVisible = 'false';
  stageEl.setAttribute('aria-label', `${activeCity.name} tabletop stage`);

  const viewportEl = document.createElement('div');
  viewportEl.className = 'city-stage__viewport';
  viewportEl.dataset.testid = 'city-stage-viewport';

  const canvas = document.createElement('canvas');
  canvas.className = 'city-stage__canvas';
  canvas.dataset.testid = 'city-stage-canvas';

  const atmosphereEl = document.createElement('div');
  atmosphereEl.className = 'city-stage__atmosphere';
  atmosphereEl.setAttribute('aria-hidden', 'true');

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
  const assessmentEl = document.createElement('span');
  assessmentEl.className = 'city-stage__assessment';
  assessmentEl.setAttribute('role', 'status');
  assessmentEl.hidden = true;
  const placementTextEl = document.createElement('span');
  placementTextEl.className = 'city-stage__placement-text';
  placementPillEl.append(placementTextEl);
  placementOverlayEl.append(assessmentEl, placementPillEl);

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

  viewportEl.append(canvas, atmosphereEl);
  const focus = createSelectionFocus(viewportEl);
  viewportEl.append(markersOverlayEl, placementOverlayEl, statusEl, errorEl);
  let legendEl = buildLegendElement(initialMarkers);
  stageEl.append(viewportEl, legendEl);
  container.replaceChildren(stageEl);

  // The Builder tray covers the bottom of the view. Left-side controls sit
  // beside the main scene and do not reserve a band across the top.
  const builder = container.matches('.city-builder-stage-host') ? container.closest('.city-builder-view') : null;
  const builderTray = builder?.querySelector('.city-builder-workbench');

  let state: CityStageState = 'loading';
  let errorMessage: string | null = null;
  let disposed = false;
  let resourcesReleased = false;

  let renderer: THREE.WebGLRenderer | null = null;
  let postProcessing: ReturnType<typeof createPostProcessing> | null = null;
  let appliedRendererSizeKey = '';
  const scene = new THREE.Scene();
  const graphicStyle = createGraphicStyle();
  const { groundMaterial, pavementMaterial } = graphicStyle;
  const sharedTerrainMaterials = new Set([groundMaterial, pavementMaterial]);
  const indexPaving = (city: CityDefinition) => new Set(
    (city.terrain ?? []).filter(({ paint }) => paint === 'pavement').map(gridCoordKey),
  );
  let pavedCells = indexPaving(activeCity);
  function buildTerrain(city = activeCity, profile = heightProfile): THREE.Group {
    const terrain = createCityTerrain(city, profile, groundMaterial, pavementMaterial, true);
    const bridge = createBridgeStructure(city, profile, graphicStyle);
    if (bridge.children.length) {
      bridge.traverse((part) => { if (part instanceof THREE.Mesh) part.raycast = () => {}; });
      terrain.add(bridge);
    }
    return terrain;
  }
  let terrainGroup = buildTerrain();
  let terrainPreview: THREE.Group | null = null;
  let woodlandTemplates: WoodlandTemplates | undefined;
  let paintedScenery = buildPaintedScenery(activeCity, 'city-painted-scenery');
  let sceneryPreview: THREE.Group | undefined;
  let pieceSceneryPlan: BlockPlacementPlan | undefined;
  let sculptPreviewText: string | undefined;
  const initialBounds = computeGridSceneBounds(getFramingBounds(), activeCity.cellSize);
  graphicStyle.setupScene(scene, initialBounds.radius, true);
  graphicStyle.syncSceneBounds(scene, initialBounds.center, initialBounds.radius);

  const roadEdgeMaterial = createKenneyEdgeMaterial('road');
  const foliageEdgeMaterial = createKenneyEdgeMaterial('foliage');
  const ghostRoadEdgeMaterial = createGhostEdgeMaterial('road');
  const ghostFoliageEdgeMaterial = createGhostEdgeMaterial('foliage');

  let currentFoliageSignature = '';
  let currentMarkersSignature = '';
  let currentPlacementGridSignature = '';

  const foliageGroup = new THREE.Group();
  foliageGroup.name = 'autumn-foliage';
  const blocksGroup = new THREE.Group();
  blocksGroup.name = 'city-blocks';
  const markersGroup = new THREE.Group();
  markersGroup.name = 'city-markers';
  let markingsGroup = createMarkingsGroup(activeCity, heightProfile, graphicStyle, { interactive: true });
  const markingPreviewGroup = new THREE.Group();
  markingPreviewGroup.name = 'marking-preview';
  markingPreviewGroup.visible = false;
  const placementGridGroup = new THREE.Group();
  placementGridGroup.name = 'placement-grid';
  placementGridGroup.visible = false;
  const placementPreviewGroup = new THREE.Group();
  placementPreviewGroup.name = 'placement-preview';
  placementPreviewGroup.visible = false;

  let staticGridContent: THREE.LineSegments | null = null;
  let hoverReticleGroup: THREE.Group = createPlacementHoverReticle(activeCity.cellSize);
  let hoverReticleCellSize = activeCity.cellSize;
  let hoverReticleFollowsTerrain = false;
  placementGridGroup.add(hoverReticleGroup);
  let activeGhost: (TranslucentGhostInstance & {
    readonly generated?: { key: string; template: GeneratedBuildingInstance };
  }) | null = null;
  let roadPreviewPlan: BlockPlacementPlan | undefined;
  let proposedBlockRoots: readonly THREE.Object3D[] = [];
  let previewProfile: typeof heightProfile | undefined;
  let elevationPreviewPlan: SculptPlan | undefined;
  const previewBuildings: GeneratedBuildingInstance[] = [];
  const previewMarkerBadges: MarkerBadgeEntry[] = [];
  const previewMarkersGroup = new THREE.Group();
  previewMarkersGroup.name = 'preview-markers';
  let previewMarkerPlan: RaceMarkerEditPlan | undefined;
  let previewMarkerStep: number | null = null;
  const restorePreviewDeck: (() => void)[] = [];
  const fadedPreviewMaterials = new Map<THREE.Material, THREE.Material>();
  const previewRemovedMaterials: THREE.Material[] = [];
  const generatedBlocks = new Map<string, GeneratedBuildingInstance>();
  let lastSuppressedRoots: readonly THREE.Object3D[] = [];

  const ownedRoots = new Set<THREE.Object3D>([scene]);
  const templateByPieceId = new Map<RoadBlockPieceId, THREE.Object3D>();
  const inFlightPieceLoads = new Map<RoadBlockPieceId, Promise<THREE.Object3D>>();
  let foliageTemplates: ReadonlyMap<NatureAutumnTreeAssetId, THREE.Object3D> = new Map();

  const renderedBlocks: RenderedBlockSummary[] = [];
  const markerBadges: MarkerBadgeEntry[] = [];

  const projectVec = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const planeHitVec = new THREE.Vector3();
  let press: {
    point: PointerPosition;
    pointerId: number;
    anchor: GridCoord;
    touch: boolean;
    edit?: CityStageBlockEdit;
  } | null = null;
  let selectionModel: SelectionModel = 'single-cell';
  let selection: Selection | null = null;
  let touchSelected = false;
  let stroke: SculptGesture | null = null;
  let drainingStroke = false;
  let strokeFrame: number | null = null;
  let rightPointerDownClientPos: { readonly x: number; readonly y: number } | null = null;

  function isBusy(): boolean {
    if (state === 'error' || disposed) {
      return false;
    }
    return state === 'loading' || settledRevision < latestRevision;
  }

  function syncBusyState(): void {
    stageEl.dataset.stageBusy = String(isBusy());
  }

  function usesWorkingGridBounds(mode: CityStagePlacementMode): boolean {
    return mode === 'road' || usesPiecePlacement(mode) || mode === 'paint' || mode === 'scenery' || mode === 'sculpt' || mode === 'marking';
  }

  function usesPiecePlacement(mode: CityStagePlacementMode): boolean {
    return mode === 'piece' || mode === 'roads';
  }

  function getWorkingBounds(): GridBounds {
    return computeWorkingGridBounds(activeCity.blocks, 1, [...(activeCity.terrain ?? []), ...(activeCity.scenery ?? [])]);
  }

  function getFramingBounds(): GridBounds | null {
    return usesWorkingGridBounds(placementMode)
      ? getWorkingBounds()
      : getGridBounds([...activeCity.blocks, ...(activeCity.terrain ?? []), ...(activeCity.scenery ?? [])]);
  }

  function buildingKey(cityId: string, coord: GridCoord, style: BuildingBlockPieceId): string {
    return JSON.stringify([cityId, coord.x, coord.z, style]);
  }

  function createGeneratedBuildingInstance(
    cityId: string,
    coord: GridCoord,
    style: BuildingBlockPieceId,
  ): GeneratedBuildingInstance {
    const descriptor = generateBuildingDescriptor(cityId, coord, style);
    const object = createProceduralBuilding(descriptor);
    const topY = new THREE.Box3().setFromObject(object).max.y;
    const surfaces = styleProceduralBuilding(object, graphicStyle);
    // Dispose only paint materials, not the ink shared across buildings. This
    // instance owns its bake; a placement ghost borrows it from this template.
    const materials = new Set<THREE.Material>(surfaces.flatMap(({ material }) => material));
    const maps = new Set<THREE.Texture>();
    for (const material of materials) {
      if (material instanceof THREE.MeshLambertMaterial && material.map) maps.add(material.map);
    }

    return {
      object,
      topY,
      dispose() {
        const geometries = new Set<THREE.BufferGeometry>();
        object.traverse((child) => {
          if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
            geometries.add(child.geometry);
          }
        });
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
        for (const map of maps) map.dispose();
      },
    };
  }

  function clearActiveGhostInstance(): void {
    if (pieceSceneryPlan) clearSceneryPreview();
    clearProposedBlocks();
    placementPreviewGroup.visible = false;
    if (activeGhost) {
      for (const mat of activeGhost.clonedMaterials) {
        mat.dispose();
      }
      activeGhost.generated?.template.dispose();
      activeGhost = null;
    }
    if (terrainPreview?.name === ROAD_PLACEMENT_TERRAIN_PREVIEW) {
      const reason = placementReason;
      clearTerrainPreview();
      placementReason = reason;
    }
    roadPreviewPlan = undefined;
    stageEl.dataset.previewGhostVisible = 'false';
    delete stageEl.dataset.previewGhostPiece;
    delete stageEl.dataset.previewGhostPos;
    delete stageEl.dataset.previewGhostYaw;
    delete stageEl.dataset.previewGhostPieces;
  }

  function canShowPlacementPreview(): boolean {
    return (
      !disposed &&
      !resourcesReleased &&
      state === 'ready' &&
      !isBusy() &&
      (usesPiecePlacement(placementMode) || placementMode === 'road') &&
      previewPieceId !== null &&
      hoveredEdit?.kind === 'place' &&
      targetStatus === 'free' &&
      hoveredFreeCoord !== null
    );
  }

  function syncPlacementPreviewTransform(): boolean {
    const wasVisible = placementPreviewGroup.visible;
    if (placementMode === 'sculpt') return false;
    if (!canShowPlacementPreview() || !hoveredFreeCoord || !previewPieceId || hoveredEdit?.kind !== 'place') {
      if (pieceSceneryPlan) clearSceneryPreview();
      if (activeGhost?.generated || roadPreviewPlan) clearActiveGhostInstance();
      placementPreviewGroup.visible = false;
      stageEl.dataset.previewGhostVisible = 'false';
      delete stageEl.dataset.previewGhostPos;
      delete stageEl.dataset.previewGhostYaw;
      return wasVisible;
    }

    if (placementMode === 'roads') return syncRoadPlacementPreview(hoveredEdit.plan) || wasVisible;

    const style = getRoadBlockPiece(previewPieceId)?.generatedBuildingStyle;
    if (style) {
      const key = buildingKey(activeCity.id, hoveredFreeCoord, style);
      if (activeGhost?.generated?.key !== key) {
        clearActiveGhostInstance();
        const template = createGeneratedBuildingInstance(activeCity.id, hoveredFreeCoord, style);
        activeGhost = {
          ...createTranslucentGhostInstance(
            previewPieceId,
            template.object,
            'road',
            ghostRoadEdgeMaterial,
            ghostFoliageEdgeMaterial,
          ),
          generated: { key, template },
        };
        placementPreviewGroup.add(activeGhost.object);
      }
    }
    if (activeGhost?.pieceId !== previewPieceId) return wasVisible;

    const { candidate } = hoveredEdit.plan;
    const transform = placeCityPiece(activeGhost.object, candidate, activeCity.cellSize, heightProfile);
    // The preview sits above paint that the committed road will replace.
    placementPreviewGroup.position.y = paintPreviewOffset(candidate);
    placementPreviewGroup.visible = true;

    recordGhostTransform(previewPieceId, transform);
    if (activeCity.scenery?.length && pieceSceneryPlan !== hoveredEdit.plan) {
      const proposal = applyCityBlockPlacementPlan(activeCity, hoveredEdit.plan);
      if (proposal) {
        showSceneryPreview(proposal);
        pieceSceneryPlan = hoveredEdit.plan;
      }
    }
    return true;
  }

  function paintPreviewOffset(candidate: PlacedRoadBlock): number {
    if (pavedCells.size && isDrivableBlock(candidate)) {
      const points = getPlacedGroundPolygons(candidate).flat();
      const xs = points.map(([x]) => x + 0.5);
      const zs = points.map(([, z]) => z + 0.5);
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
          if (pavedCells.has(gridCoordKey({ x, z })) && (
            selectedRoadStep() === null
            || heightProfile.terrainOffset(x * activeCity.cellSize, z * activeCity.cellSize)
              >= roadHeightOffset(candidate, activeCity.cellSize, x * activeCity.cellSize, z * activeCity.cellSize) - 1e-8
          )) return PAVEMENT_HEIGHT;
        }
      }
    }
    return 0;
  }

  function recordGhostTransform(pieceId: RoadBlockPieceId, transform: ReturnType<typeof placeCityPiece>): void {
    stageEl.dataset.previewGhostVisible = 'true';
    stageEl.dataset.previewGhostPiece = pieceId;
    stageEl.dataset.previewGhostPos = `${transform.position.x},${transform.position.y},${transform.position.z}`;
    stageEl.dataset.previewGhostYaw = String(Number(transform.yawRadians.toFixed(6)));
  }

  function clearProposedBlocks(): void {
    placementPreviewGroup.clear();
    for (const building of previewBuildings) building.dispose();
    previewBuildings.length = 0;
    proposedBlockRoots = [];
    previewProfile = undefined;
    delete stageEl.dataset.previewHiddenBlocks;
  }

  function showProposedBlocks(
    proposal: CityDefinition, profile: typeof heightProfile, preferred: readonly PlacedRoadBlock[] = [],
  ): ReturnType<typeof placeCityPiece> | undefined {
    previewProfile = profile;
    const previous = new Map<string, PlacedRoadBlock[]>();
    for (const block of activeCity.blocks) {
      const key = gridCoordKey(block);
      const blocks = previous.get(key);
      if (blocks) blocks.push(block);
      else previous.set(key, [block]);
    }
    const retained = new Set<PlacedRoadBlock>();
    const preferredBlocks: PlacedRoadBlock[] = [];
    const otherChanges: PlacedRoadBlock[] = [];
    for (const block of proposal.blocks) {
      const original = previous.get(gridCoordKey(block))?.find(candidate => samePiece(candidate, block));
      const order = preferred.findIndex(candidate => samePiece(candidate, block));
      if (order >= 0) preferredBlocks[order] = block;
      else if (!original || changedSeating(original, block, profile)) otherChanges.push(block);
      else retained.add(original);
    }
    const blocks = [...preferredBlocks, ...otherChanges];
    proposedBlockRoots = blocksGroup.children.filter(root => !retained.has(root.userData.block));
    let firstTransform: ReturnType<typeof placeCityPiece> | undefined;
    placementPreviewGroup.position.y = 0;
    for (const block of blocks) {
      const style = getRoadBlockPiece(block.pieceId)?.generatedBuildingStyle;
      let instance: THREE.Object3D;
      if (style) {
        const building = createGeneratedBuildingInstance(proposal.id, block, style);
        previewBuildings.push(building);
        instance = building.object;
      } else {
        instance = templateByPieceId.get(block.pieceId)!.clone(true);
      }
      const transform = placeCityPiece(instance, block, proposal.cellSize, profile);
      instance.userData.block = block;
      placementPreviewGroup.add(instance);
      firstTransform ??= transform;
    }
    if (proposedBlockRoots.length) {
      stageEl.dataset.previewHiddenBlocks = JSON.stringify(proposedBlockRoots.map(root => root.userData.block));
    }
    placementPreviewGroup.visible = blocks.length > 0;
    return firstTransform;
  }

  function changedSeating(original: PlacedRoadBlock, block: PlacedRoadBlock, profile: typeof heightProfile): boolean {
    if (isDrivableBlock(block)) return profile.cutRoads.has(block) !== heightProfile.cutRoads.has(original);
    const size = activeCity.cellSize;
    const x = block.x * size;
    const z = block.z * size;
    const before = getTerrainPieceGrade(block, size, heightProfile);
    const after = getTerrainPieceGrade(block, size, profile);
    if (before && after) return before.dx !== after.dx || before.dz !== after.dz || before.offset(x, z) !== after.offset(x, z);
    return block.elevation === undefined && profile.terrainOffset(x, z) !== heightProfile.terrainOffset(x, z);
  }

  function syncRoadPlacementPreview(plan: BlockPlacementPlan): boolean {
    if (roadPreviewPlan === plan) return placementPreviewGroup.visible;
    clearActiveGhostInstance();
    roadPreviewPlan = plan;
    const proposal = applyCityBlockPlacementPlan(activeCity, plan);
    if (!proposal) return false;
    const blocks = [plan.candidate, ...(plan.neighbours ?? []).map(edit => edit.candidate)];
    const pieceIds = [...new Set(blocks.map(block => block.pieceId))];

    const show = () => {
      const profile = createHeightProfile(proposal);
      const transform = showProposedBlocks(proposal, profile, blocks);
      terrainPreview = buildTerrain(proposal, profile);
      terrainPreview.name = ROAD_PLACEMENT_TERRAIN_PREVIEW;
      showTerrainPreview(terrainPreview, proposal);
      showProposedMarkers(proposal);
      if (transform) recordGhostTransform(plan.candidate.pieceId, transform);
      stageEl.dataset.previewGhostPieces = JSON.stringify(blocks);
      syncHoverReticle();
    };

    if (pieceIds.every(id => templateByPieceId.has(id))) {
      show();
      return true;
    }
    void Promise.all(pieceIds.map(loadPieceTemplate)).then(() => {
      if (roadPreviewPlan !== plan || !canShowPlacementPreview()) return;
      show();
      renderFrame(true);
    }, () => {
      if (roadPreviewPlan === plan) roadPreviewPlan = undefined;
    });
    return false;
  }

  function editOwner(edit: CityStageBlockEdit | undefined): PlacedRoadBlock | undefined {
    return edit?.kind === 'place' ? edit.plan.target : edit?.kind === 'erase' ? edit.target : undefined;
  }

  function selectedRoadStep(): number | null {
    return placementMode === null || placementMode === 'erase' || placementMode === 'road' || placementMode === 'roads'
      || placementMode === 'marker' || placementMode === 'marking'
      || (placementMode === 'piece' && previewPieceId && getRoadBlockPiece(previewPieceId)?.drivable)
      ? roadStep : null;
  }

  function clearRoadDeckFade(): void {
    for (const restore of restoreRoadDeck) restore();
    restoreRoadDeck.length = 0;
    for (const material of fadedRoadMaterials.values()) material.dispose();
    fadedRoadMaterials.clear();
  }

  function syncRoadDeckFade(): void {
    clearRoadDeckFade();
    const step = selectedRoadStep();
    if (renderer) renderer.shadowMap.needsUpdate = true;
    for (const { entry3D, element } of markerBadges) {
      const road = entry3D.object.userData.block as PlacedRoadBlock | undefined;
      const markerStep = road?.elevation ?? 0;
      element.style.visibility = step !== null && (markerStep > step
        || (markerStep !== step && hasAmbiguousMarkerDecks(activeCity.blocks, entry3D.marker))) ? 'hidden' : '';
    }
    if (step === null) return;

    const bridgeSpans = terrainGroup.getObjectByName('bridge-structure')?.children ?? [];
    fadeRoadRoots([...blocksGroup.children, ...bridgeSpans, ...markersGroup.children],
      step, restoreRoadDeck, fadedRoadMaterials);
    for (const child of markingsGroup.children) {
      const marking = child.userData.marking as PlacedMarking | undefined;
      if (!marking || marking.surface.kind !== 'road' || marking.surface.elevation <= step) continue;
      const { visible } = child;
      restoreRoadDeck.push(() => { child.visible = visible; });
      child.visible = false;
    }
  }

  function fadeRoadRoots(
    roots: readonly THREE.Object3D[], step: number, restore: (() => void)[], materials: Map<THREE.Material, THREE.Material>,
  ): void {
    const fade = (source: THREE.Material): THREE.Material => {
      const cached = materials.get(source);
      if (cached) return cached;
      const faded = source.clone();
      faded.onBeforeRender = source.onBeforeRender;
      faded.onBeforeCompile = source.onBeforeCompile;
      faded.customProgramCacheKey = source.customProgramCacheKey;
      faded.transparent = true;
      faded.opacity *= 0.18;
      faded.depthWrite = false;
      materials.set(source, faded);
      return faded;
    };

    for (const root of roots) {
      const block = root.userData.block as PlacedRoadBlock | undefined;
      if (!block || !isDrivableBlock(block) || (block.elevation ?? 0) <= step) continue;
      root.traverse(part => {
        if (!(part instanceof THREE.Mesh || part instanceof THREE.LineSegments)) return;
        const { material, castShadow, visible } = part;
        restore.push(() => {
          part.material = material;
          part.castShadow = castShadow;
          part.visible = visible;
        });
        part.castShadow = false;
        if (part.name === 'graphic-hull') {
          part.visible = false;
        } else {
          part.material = Array.isArray(material) ? material.map(fade) : fade(material);
        }
      });
    }
  }

  let terrainAnchor: THREE.Vector3[] = [];
  function positionHoverReticle(coord: GridCoord, reticle: THREE.Group): void {
    const size = activeCity.cellSize;
    if (placementMode === 'sculpt' || placementMode === 'paint' || placementMode === 'scenery') {
      disposeObject3DResources(reticle.children);
      reticle.clear();
      const painting = placementMode !== 'sculpt';
      const plan = painting || sculptTool === 'smooth' ? undefined : planHoveredSculpt(coord);
      const tileElevation = !painting && isTileElevationTool(sculptTool);
      const proposed = tileElevation && plan && !plan.reason ? plan : undefined;
      const profile = proposed ? createHeightProfile({
        cellSize: size, terrain: proposed.terrain, blocks: proposed.blocks,
      }) : heightProfile;
      const outline = createSculptOutline(
        profile, [coord], size, pavedCells, new Set([gridCoordKey(coord)]), false,
      );
      outline.name = painting ? 'paint-hover-outline' : 'sculpt-hover-outline';
      outline.visible = false;
      reticle.add(outline);
      const points = outline.geometry.getAttribute('position');
      terrainAnchor = Array.from({ length: points.count }, (_, i) =>
        new THREE.Vector3().fromBufferAttribute(points, i));

      // Sculpt can preview many neighbours. Only the aimed cell belongs to the selection.
      if (proposed) {
        const currentTiles = new Set(activeCity.terrain);
        const neighbours = proposed.terrain.filter(tile => !currentTiles.has(tile) && !sameGridCoord(tile, coord));
        if (neighbours.length) {
          reticle.add(createSculptOutline(profile, neighbours, size, pavedCells, new Set(), false, true));
        }
      }
      return;
    }
    const x = coord.x * size;
    const z = coord.z * size;
    const deck = selectedRoadStep();
    const markingTarget = hoveredEdit?.kind === 'place-marking' ? hoveredEdit.marking
      : hoveredEdit?.kind === 'erase-marking' ? hoveredEdit.target : undefined;
    const markingSurface = markingTarget?.surface;
    const markingRoad = markingSurface?.kind === 'road' && markingTarget
      ? activeCity.blocks.find(b => isDrivableBlock(b) && (b.elevation ?? 0) === markingSurface.elevation && sameGridCoord(b, markingTarget))
      : undefined;
    const block = hoveredEdit?.kind === 'place' ? hoveredEdit.plan.candidate
      : markingRoad ?? inspectedRoad ?? editOwner(hoveredEdit);
    const road = block && isDrivableBlock(block) && (deck !== null || placementMode === 'marker' || placementMode === 'marking' || placementMode === 'erase'
      || isSuspendedRoad(block, size, heightProfile)) ? block : undefined;
    if (deck !== null || road) {
      setPlacementHoverReticleSurface(reticle, size);
      const piece = road && getRoadBlockPiece(road.pieceId);
      const y = road ? roadHeightOffset(road, size, x, z) + (piece ? getPieceSeatedTopY(piece) : 0)
        : (deck ?? 0) * HEIGHT_STEP;
      reticle.position.set(x, y, z);
      applyRoadGrade(reticle, road, size);
    } else {
      setPlacementHoverReticleSurface(reticle, size, { profile: previewProfile ?? heightProfile, coord, paved: pavedCells });
      reticle.position.set(0, 0, 0);
      applyRoadGrade(reticle, undefined, size);
    }
  }

  // The anchor outline stays visible independently of the footprint Grid validates.
  const extraReticles: THREE.Group[] = [];
  function syncHoverReticle(): void {
    const coord = selection?.anchor ?? hoveredFreeCoord ?? hoveredInvalidCoord;
    for (const outline of extraReticles) outline.visible = false;
    hoverReticleGroup.visible = coord !== null && !isBusy();
    if (!coord || !hoverReticleGroup.visible) return;
    positionHoverReticle(coord, hoverReticleGroup);
    const deckInspection = hoverReticleGroup.getObjectByName('placement-hover-reticle-outline');
    if (deckInspection) deckInspection.visible = placementMode === null;
    let index = 0;
    for (const cell of selection?.cells ?? []) {
      if (sameGridCoord(cell, coord)) continue;
      const outline = extraReticles[index++] ?? createPlacementHoverReticle(activeCity.cellSize);
      if (!outline.parent) {
        extraReticles.push(outline);
        placementGridGroup.add(outline);
      }
      outline.visible = true;
      positionHoverReticle(cell, outline);
    }
  }

  function syncPlacementOverlayUI(): void {
    const showOverlay = (placementMode !== null || roadStep !== null || placementReason !== undefined)
      && state === 'ready' && !disposed;
    placementOverlayEl.hidden = !showOverlay;
    if (!showOverlay) {
      return;
    }

    if (isBusy()) {
      placementTextEl.textContent = 'Updating city grid…';
      return;
    }
    const plan = hoveredEdit?.kind === 'place' ? hoveredEdit.plan : undefined;
    const replaced = plan?.target && getRoadBlockPiece(plan.target.pieceId)?.label;
    const joins = plan?.neighbours?.length ?? 0;
    const removed = plan?.removed?.length ?? 0;
    const consequence = (removed ? ` · Removes ${removed} piece${removed === 1 ? '' : 's'}` : '')
      + (joins ? ` · Updates ${joins} adjoining road${joins === 1 ? '' : 's'}` : '');
    if (placementMode === 'marker' && hoveredMarkerPlan) {
      placementTextEl.textContent = assessMarkerSelection(hoveredMarkerPlan, touchSelected && selectionState === 'ready').feedback;
      return;
    }
    if (touchSelected && selectionState === 'ready') {
      if (placementMode === 'marking') {
        placementTextEl.textContent = `Tap again to place ${MARKING_LABELS[markingToolId]}`;
        return;
      }
      if (hoveredEdit?.kind === 'erase-marking') {
        placementTextEl.textContent = `Tap again to erase ${MARKING_LABELS[hoveredEdit.target.id]}`;
        return;
      }
      placementTextEl.textContent = (replaced ? `Tap again to replace ${replaced}` : 'Tap the same cell again to confirm') + consequence;
      return;
    }
    const feedback = sculptPreviewText ?? placementReason;
    if (feedback) {
      placementTextEl.textContent = feedback;
      return;
    }
    if (placementMode === 'marking') {
      const label = MARKING_LABELS[markingToolId];
      const deck = selectedRoadStep();
      if (hoveredEdit?.kind === 'place-marking') {
        const surface = hoveredEdit.marking.surface;
        const where = surface.kind === 'road' ? `road step ${surface.elevation} (${metres(surface.elevation * HEIGHT_STEP)} m)` : 'painted ground';
        placementTextEl.textContent = `Click to place ${label} on ${where}`;
      } else if (deck !== null) {
        placementTextEl.textContent = `Road Step ${deck} (${metres(deck * HEIGHT_STEP)} m) · Target a road deck for ${label}`;
      } else {
        placementTextEl.textContent = `Select painted ground or a road deck for ${label}`;
      }
      return;
    }
    if (hoveredEdit?.kind === 'erase-marking') {
      placementTextEl.textContent = `Click to erase ${MARKING_LABELS[hoveredEdit.target.id]}`;
      return;
    }
    const deck = selectedRoadStep();
    if (deck !== null) {
      const block = hoveredEdit?.kind === 'place' ? hoveredEdit.plan.candidate : editOwner(hoveredEdit) ?? inspectedRoad;
      const slope = block?.slope;
      const exit = slope ? ` · ${slope.uphill} exit Step ${slope.highElevation} (${metres(slope.highElevation * HEIGHT_STEP)} m)` : '';
      const action = hoveredEdit?.kind === 'place'
        ? replaced ? `Click to replace ${replaced}` : 'Click to place'
        : hoveredEdit?.kind === 'erase' ? 'Click to erase'
          : inspectedRoad ? placementMode === 'marker' ? 'Click to place marker' : getRoadBlockPiece(inspectedRoad.pieceId)?.label
            : placementMode === 'marker' ? 'Choose a road tile to place, replace, or remove' : undefined;
      placementTextEl.textContent = `Road Step ${deck} (${metres(deck * HEIGHT_STEP)} m)${exit}${action ? ` · ${action}` : ''}${consequence}`;
      return;
    }
    if (placementMode === 'marker') {
      placementTextEl.textContent = targetStatus === 'free' && hoveredFreeCoord !== null
        ? `Road tile (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to place marker`
        : 'Choose a road tile to place, replace, or remove a marker';
      return;
    }
    if (placementMode === 'paint') {
      placementTextEl.textContent = targetStatus === 'free' && hoveredFreeCoord !== null
        ? `Cell (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to paint`
        : 'Click to paint the ground';
      return;
    }
    if (placementMode === 'scenery') {
      const action = sceneryTool === 'clear-scenery' ? 'clear scenery' : `paint ${sceneryTool}`;
      placementTextEl.textContent = hoveredFreeCoord
        ? `Cell (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to ${action}`
        : `Click a cell to ${action}`;
      return;
    }
    if (placementMode === 'sculpt') {
      const cell = hoveredFreeCoord;
      if (!cell) {
        placementTextEl.textContent = sculptTool === 'smooth'
          ? 'Smooth · Drag between two terrain heights'
          : isTileElevationTool(sculptTool) ? 'Click a tile to move it and its contents by one notch'
            : 'Click or drag over the ground to sculpt';
      } else if (sculptTool === 'smooth') {
        const height = terrainStepRange(activeCity.terrain?.find(tile => sameGridCoord(tile, cell))?.corners);
        placementTextEl.textContent = `Smooth · Step ${stepRangeLabel(height)} (${stepRangeLabel(height, metres(HEIGHT_STEP))} m) · Drag to grade`;
      } else {
        placementTextEl.textContent = tileSculptFeedback(sculptTool, cell, planHoveredSculpt(cell));
      }
      return;
    }
    if (placementMode === 'erase') {
      if (targetStatus === 'free' && hoveredFreeCoord !== null) {
        placementTextEl.textContent = `Cell (${hoveredFreeCoord.x}, ${hoveredFreeCoord.z}) · Click to erase`;
        return;
      }
      placementTextEl.textContent =
        activeCity.blocks.length === 0
          ? 'No placed pieces on grid to erase'
          : 'Click a placed piece to erase';
      return;
    }
    if (usesPiecePlacement(placementMode)) {
      if (targetStatus === 'free' && hoveredFreeCoord !== null) {
        const action = replaced ? `Click to replace ${replaced}` : 'Click to place';
        placementTextEl.textContent = action + consequence;
        return;
      }
      placementTextEl.textContent =
        activeCity.blocks.length === 0
          ? 'Empty grid · Click to place'
          : targetStatus === 'occupied'
            ? 'Piece does not fit here · Choose clear ground or rotate'
            : previewPieceId === 'overhead-lights'
              ? 'Snap grid active · Place the gantry where both posts fit'
              : 'Click to place or replace';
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
      placementTextEl.textContent = 'Empty grid · Click to place';
      return;
    }
    placementTextEl.textContent = 'Snap grid active · Tap an open cell to place road';
  }

  function measureViewport(): { width: number; height: number; safeArea: TabletopSafeArea } {
    const rect = viewportEl.getBoundingClientRect();
    const width = Math.max(Math.round(rect.width || viewportEl.clientWidth || 640), 1);
    const height = Math.max(Math.round(rect.height || viewportEl.clientHeight || 360), 1);
    const tray = builderTray?.getBoundingClientRect();
    return {
      width,
      height,
      safeArea: {
        top: 0,
        bottom: tray?.height ? Math.max(0, rect.bottom - tray.top) : 0,
      },
    };
  }

  const initialViewport = measureViewport();
  let viewportWidth = initialViewport.width;
  let viewportHeight = initialViewport.height;
  let safeArea = initialViewport.safeArea;
  let builderFog: { near: number; far: number; referenceDistance: number } | undefined;
  let currentFrame = computeTabletopCameraFrame(
    getFramingBounds(),
    activeCity.cellSize,
    viewportWidth,
    viewportHeight,
    safeArea,
  );
  let navigationFitDistance: number | null = null;

  const camera = new THREE.PerspectiveCamera(
    currentFrame.fovDegrees,
    currentFrame.aspect,
    currentFrame.near,
    currentFrame.far,
  );
  const viewPoint = new THREE.Vector3();

  function releaseResources(): void {
    if (resourcesReleased) {
      return;
    }
    resourcesReleased = true;

    clearRoadDeckFade();
    clearProposedMarkers();
    clearMarkingPreview();
    disposeMarkingsGroup(markingsGroup);
    markingsGroup.removeFromParent();
    markerHover = undefined;
    clearTerrainPreview();
    clearActiveGhostInstance();
    clearSceneryPreview();
    disposePaintedScenery(paintedScenery);
    paintedScenery.removeFromParent();
    woodlandTemplates?.dispose();
    woodlandTemplates = undefined;
    for (const building of generatedBlocks.values()) {
      building.object.removeFromParent();
      building.dispose();
    }
    generatedBlocks.clear();
    lastSuppressedRoots = [];
    disposeObject3DResources(ownedRoots);
    graphicStyle.dispose();
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    ghostRoadEdgeMaterial.dispose();
    ghostFoliageEdgeMaterial.dispose();
    ownedRoots.clear();
    templateByPieceId.clear();
    inFlightPieceLoads.clear();
    foliageTemplates = new Map();
    scene.clear();
    staticGridContent = null;

    postProcessing?.dispose();
    postProcessing = null;
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
    appliedRendererSizeKey = '';
    canvas.width = 1;
    canvas.height = 1;
  }

  function* terrainFramingPoints(): Generator<WorldPoint3D> {
    const { cellSize } = activeCity;
    const bounds = getFramingBounds();
    const deck = selectedRoadStep();
    if (bounds) {
      for (const x of [bounds.minX - 0.5, bounds.maxX + 0.5]) {
        for (const z of [bounds.minZ - 0.5, bounds.maxZ + 0.5]) {
          yield { x: x * cellSize, y: 0, z: z * cellSize };
          if (deck !== null) yield { x: x * cellSize, y: Math.min(20, deck + roadRise) * HEIGHT_STEP, z: z * cellSize };
        }
      }
    }
    for (const cell of heightProfile.terrainCells) {
      const lift = pavedCells.has(gridCoordKey(cell)) ? PAVEMENT_HEIGHT : 0;
      for (const facet of heightProfile.terrainTriangles(cell.x, cell.z)) {
        for (const point of facet) yield { ...point, y: point.y + lift };
      }
    }
  }

  function sculptGroundFits(measured: ReturnType<typeof measureViewport>): boolean {
    if (measured.width !== viewportWidth || measured.height !== viewportHeight ||
      measured.safeArea.top !== safeArea.top || measured.safeArea.bottom !== safeArea.bottom) return false;
    const top = 1 - (2 * safeArea.top) / viewportHeight;
    const bottom = -1 + (2 * safeArea.bottom) / viewportHeight;
    for (const { x, y, z } of terrainFramingPoints()) {
      viewPoint.set(x, y, z).project(camera);
      if (Math.abs(viewPoint.x) > 1 || viewPoint.y > top || viewPoint.y < bottom || Math.abs(viewPoint.z) > 1) {
        return false;
      }
    }
    return true;
  }

  function applyCameraAndProjection(measured = measureViewport(), preserveSculptFrame = false): void {
    const keepFrame = navigationFitDistance !== null || (preserveSculptFrame && sculptGroundFits(measured));
    viewportWidth = measured.width;
    viewportHeight = measured.height;
    safeArea = measured.safeArea;
    if (builder) stageEl.style.setProperty('--stage-tray-inset', `${safeArea.bottom}px`);

    // A stroke can expand or shrink the board. Preserve the same screen-to-world
    // mapping for the queued points and keep the view under the pointer stable.
    if (!stroke && !keepFrame) {
      currentFrame = computeTabletopCameraFrame(
        getFramingBounds(),
        activeCity.cellSize,
        viewportWidth,
        viewportHeight,
        safeArea,
      );
    } else if (navigationFitDistance !== null && !stroke) {
      currentFrame = {
        ...currentFrame,
        aspect: viewportWidth / viewportHeight,
        viewOffsetY: tabletopViewInsets(viewportHeight, safeArea).viewOffsetY,
      };
    }

    applyTabletopCameraFrame(camera, currentFrame, { width: viewportWidth, height: viewportHeight });

    if (!stroke && !keepFrame && (placementMode === 'sculpt' || preserveSculptFrame || selectedRoadStep() !== null)) {
      // The standard tabletop fit covers the working board and ordinary pieces.
      // Dolly back along the same sight line if a tall bank needs more room.
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const safeHeight = Math.max(1, viewportHeight - safeArea.top - safeArea.bottom);
      const maxX = 0.97 * camera.aspect * tanHalfFov;
      const maxY = 0.95 * (safeHeight / viewportHeight) * tanHalfFov;
      let dolly = 0;
      for (const { x, y, z } of terrainFramingPoints()) {
        viewPoint.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        dolly = Math.max(dolly, Math.abs(viewPoint.x) / maxX + viewPoint.z,
          Math.abs(viewPoint.y) / maxY + viewPoint.z, camera.near + viewPoint.z);
      }
      if (dolly > 0) {
        camera.translateZ(dolly);
        camera.far = Math.max(camera.far, distanceToFrameTarget(currentFrame) * 4 + dolly * 4);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        const { x, y, z } = camera.position;
        currentFrame = { ...currentFrame, position: { x, y, z }, far: camera.far };
      }
    }

    if (builderFog && scene.fog instanceof THREE.Fog) {
      // Fog uses camera-space depth. Compensate for responsive dolly-out so the
      // city keeps its normal contrast while the parkland still fades into dusk.
      const shift = Math.max(0, distanceToFrameTarget(currentFrame) - builderFog.referenceDistance);
      scene.fog.near = builderFog.near + shift;
      scene.fog.far = builderFog.far + shift;
    }

    if (renderer) {
      const pixelRatio =
        typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
      const nextSizeKey = `${viewportWidth}x${viewportHeight}@${pixelRatio}`;
      if (nextSizeKey !== appliedRendererSizeKey) {
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(viewportWidth, viewportHeight, false);
        appliedRendererSizeKey = nextSizeKey;
      }
    }

    projectMarkerBadges(markerBadges);
    projectMarkerBadges(previewMarkerBadges);
  }

  function projectMarkerBadges(badges: readonly MarkerBadgeEntry[]): void {
    for (const badge of badges) {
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
      badge.element.hidden = Math.abs(projectVec.z) > 1;
    }
  }

  function renderFrame(finishGl: boolean = false): void {
    if (drainingStroke) {
      requestStrokeFrame();
      return;
    }
    if (disposed || !renderer || !postProcessing) {
      return;
    }
    const replacedBlock = placementPreviewGroup.visible && hoveredEdit?.kind === 'place'
      ? hoveredEdit.plan.target
      : undefined;
    const replacedStyle = replacedBlock && getRoadBlockPiece(replacedBlock.pieceId)?.generatedBuildingStyle;
    const suppressedBuilding = replacedBlock && replacedStyle
      ? generatedBlocks.get(buildingKey(activeCity.id, replacedBlock, replacedStyle))?.object
      : undefined;
    const suppressedRoots = previewProfile ? proposedBlockRoots : suppressedBuilding ? [suppressedBuilding] : [];
    if (suppressedRoots.length !== lastSuppressedRoots.length
      || suppressedRoots.some((root, index) => root !== lastSuppressedRoots[index])) {
      renderer.shadowMap.needsUpdate = true;
    }

    graphicStyle.setViewportSize(viewportWidth, viewportHeight);
    // Hide replaced models during the draw while keeping their geometry targetable.
    const visibility = suppressedRoots.map(root => root.visible);
    for (const root of suppressedRoots) root.visible = false;
    try {
      camera.updateMatrixWorld();
      const { x, y, z } = currentFrame.target;
      const targetDepth = -viewPoint.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
      const atmosphere = builderAtmosphere(targetDepth, defaultGraphicPreset.skyHorizon, activeCity.cellSize);
      postProcessing.render(scene, camera, atmosphere);
      if (selection && selectionState && placementGridGroup.visible && hoverReticleGroup.visible) {
        const label = previewPieceId && usesPiecePlacement(placementMode)
          ? previewLabel
          : placementMode === 'marking' ? MARKING_LABELS[markingToolId] : undefined;
        const markerAssessment = placementMode === 'marker' && hoveredMarkerPlan
          ? assessMarkerSelection(hoveredMarkerPlan, touchSelected && selectionState === 'ready')
          : undefined;
        const toolMark = placementMode === 'erase'
          || (placementMode === 'scenery' && sceneryTool === 'clear-scenery')
          || markerAssessment?.toolMark === 'x'
          ? 'x' : 'plus';
        focus.show(camera, viewportWidth, viewportHeight, safeArea, selection,
          [hoverReticleGroup, ...extraReticles.filter(tile => tile.visible)], selectionState,
          label ? previewRotation : null, label ?? placementMode ?? '',
          placementTextEl.textContent, hoverReticleFollowsTerrain ? terrainAnchor : undefined,
          toolMark);
      } else focus.hide();
      lastSuppressedRoots = suppressedRoots;
    } finally {
      suppressedRoots.forEach((root, index) => { root.visible = visibility[index]!; });
    }
    if (finishGl && preserveDrawingBuffer) {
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
      viewOffsetY: currentFrame.viewOffsetY,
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
    const { center, radius } = computeGridSceneBounds(framingBounds, activeCity.cellSize);
    graphicStyle.syncSceneBounds(scene, center, radius);
    if (builder && scene.fog instanceof THREE.Fog) {
      const referenceFrame = computeTabletopCameraFrame(framingBounds, activeCity.cellSize);
      builderFog = {
        near: scene.fog.near,
        far: scene.fog.far,
        referenceDistance: distanceToFrameTarget(referenceFrame),
      };
    }

    const perimeterBounds = usesWorkingGridBounds(placementMode)
      ? computeWorkingGridBounds(activeCity.blocks, 1, activeCity.terrain)
      : getGridBounds([...activeCity.blocks, ...(activeCity.terrain ?? [])]);
    const sceneryBounds = includeGroundFootprints(perimeterBounds, activeCity.blocks);
    const nextScenerySignature = serializeAutumnBoundsSignature(
      sceneryBounds,
      activeCity.cellSize,
    ) + JSON.stringify(activeCity.terrain ?? []);

    if (foliageTemplates.size > 0 && nextScenerySignature !== currentFoliageSignature) {
      const placements = planAutumnFoliagePlacements(sceneryBounds, activeCity.cellSize);
      populateAutumnFoliageGroup(foliageGroup, placements, foliageTemplates);
      for (const tree of foliageGroup.children) {
        tree.position.y += heightProfile.terrainOffset(tree.position.x, tree.position.z);
      }
      currentFoliageSignature = nextScenerySignature;
    }
    syncPerimeterFoliageVisibility(activeCity);
    if (renderer) {
      renderer.shadowMap.needsUpdate = true;
    }
  }

  function syncPerimeterFoliageVisibility(city: CityDefinition): void {
    const outsidePaint = autumnFoliageOutsidePaint(city);
    let visible = 0;
    for (const tree of foliageGroup.children) {
      tree.visible = outsidePaint(tree.position.x, tree.position.z);
      if (tree.visible) visible += 1;
    }
    stageEl.dataset.renderedFoliage = String(visible);
  }

  function syncPlacementGrid(): void {
    const workingBounds = getWorkingBounds();
    stageEl.dataset.gridBounds = `${workingBounds.minX},${workingBounds.maxX},${workingBounds.minZ},${workingBounds.maxZ}`;

    if ((placementMode === null && roadStep === null) || state !== 'ready') {
      placementGridGroup.visible = false;
      hoverReticleGroup.visible = false;
      syncPlacementPreviewTransform();
      return;
    }

    const terrainEditing = placementMode === 'sculpt' || placementMode === 'paint';
    if (hoverReticleCellSize !== activeCity.cellSize || hoverReticleFollowsTerrain !== terrainEditing) {
      placementGridGroup.remove(hoverReticleGroup);
      disposeObject3DResources([hoverReticleGroup]);
      hoverReticleGroup = createPlacementHoverReticle(activeCity.cellSize, terrainEditing);
      hoverReticleCellSize = activeCity.cellSize;
      hoverReticleFollowsTerrain = terrainEditing;
      placementGridGroup.add(hoverReticleGroup);
    }

    const showGrid = placementMode !== 'marker' && placementMode !== 'erase' && placementMode !== null;
    const deck = selectedRoadStep();
    const { cellSize } = activeCity;
    const nextGridSignature = `${stageEl.dataset.gridBounds}|${cellSize}|${deck}`;
    if (showGrid && (nextGridSignature !== currentPlacementGridSignature || !staticGridContent)) {
      if (staticGridContent) {
        placementGridGroup.remove(staticGridContent);
        disposeObject3DResources([staticGridContent]);
      }
      staticGridContent = deck === null
        ? createTerrainGrid(workingBounds, heightProfile, cellSize, pavedCells)
        : createDeckGrid(workingBounds, cellSize);
      if (deck !== null) staticGridContent.position.y = deck * HEIGHT_STEP;
      placementGridGroup.add(staticGridContent);
      currentPlacementGridSignature = nextGridSignature;
    }

    placementGridGroup.visible = true;
    if (staticGridContent) staticGridContent.visible = showGrid;
    syncHoverReticle();
    syncPlacementPreviewTransform();
  }

  function setupSceneHierarchyAndLighting(): void {
    scene.add(terrainGroup);
    scene.add(paintedScenery);
    scene.add(foliageGroup);
    scene.add(blocksGroup);
    scene.add(markingsGroup);
    scene.add(markingPreviewGroup);
    scene.add(markersGroup);
    scene.add(previewMarkersGroup);
    scene.add(placementGridGroup);
    scene.add(placementPreviewGroup);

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
    if (piece.generatedBuildingStyle) {
      return Promise.reject(new Error(`Generated building "${pieceId}" has no GLB template.`));
    }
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
        gltf = await loadPiece(gltfLoader, pieceId, resolvedModelUrl, assetBaseUrl);
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`Failed to load road block asset "${resolvedModelUrl}": ${detail}`);
      }

      const templateRoots = gltf.scenes?.length ? gltf.scenes : [gltf.scene];
      if (disposed || resourcesReleased) {
        disposeObject3DResources(templateRoots);
        throw new StageDisposedError();
      }

      if (failedAssetUrls.length > 0) {
        disposeObject3DResources(templateRoots);
        throw new Error(`Failed to load city assets: ${failedAssetUrls.join(', ')}`);
      }

      try {
        prepareLoadedPieceModel(gltf.scene, piece, {
          resolvedModelUrl,
          assetBaseUrl,
          roadEdgeMaterial,
          foliageEdgeMaterial,
          enforceExternalTexture: true,
          skipLegacyEdges: true,
        });
        extractRoadSurface(gltf.scene, piece);
        graphicStyle.style(gltf.scene, getPieceGraphicRole(piece));
      } catch (processingError) {
        disposeObject3DResources(templateRoots);
        throw processingError;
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

  function markerSupports(city: CityDefinition, markers: readonly PlacedRaceMarker[]): Map<string, PlacedRoadBlock> {
    const supports = new Map<string, PlacedRoadBlock>();
    if (markers.length) {
      const roadAt = createMarkerRoadQuery(city.blocks);
      for (const marker of markers) {
        const support = roadAt(marker);
        if (support) supports.set(markerKey(marker), support);
      }
    }
    return supports;
  }

  function addMarkerModels(
    city: CityDefinition, markers: readonly PlacedRaceMarker[], supports: ReadonlyMap<string, PlacedRoadBlock>,
    group: THREE.Group, badges: MarkerBadgeEntry[],
  ): void {
    for (const marker of markers) {
      const road = supports.get(markerKey(marker));
      const entry3D = createRaceMarker3D(marker, road, city.cellSize,
        isStartUnderBridge(marker, road, city.cellSize, city.blocks));
      entry3D.object.userData.block = road;
      group.add(entry3D.object);
      const element = createMarkerBadgeElement(marker);
      markersOverlayEl.append(element);
      badges.push({ entry3D, element, screenX: 0, screenY: 0 });
    }
  }

  function clearProposedMarkers(): void {
    const hadPreview = previewMarkerPlan !== undefined
      || previewMarkersGroup.children.length > 0
      || previewMarkerBadges.length > 0
      || restorePreviewDeck.length > 0
      || fadedPreviewMaterials.size > 0
      || previewRemovedMaterials.length > 0;
    previewMarkerPlan = undefined;
    previewMarkerStep = null;
    for (const restore of restorePreviewDeck) restore();
    restorePreviewDeck.length = 0;
    for (const material of fadedPreviewMaterials.values()) material.dispose();
    fadedPreviewMaterials.clear();
    for (const material of previewRemovedMaterials) material.dispose();
    previewRemovedMaterials.length = 0;
    if (previewMarkersGroup.children.length > 0) {
      disposeObject3DResources([previewMarkersGroup]);
      previewMarkersGroup.clear();
    }
    for (const { element } of previewMarkerBadges) element.remove();
    previewMarkerBadges.length = 0;
    markersGroup.visible = true;
    for (const { element } of markerBadges) element.style.display = '';
    delete stageEl.dataset.previewMarkerOperation;
    delete stageEl.dataset.previewMarkerType;
    delete stageEl.dataset.previewMarkerAdded;
    delete stageEl.dataset.previewMarkerRemoved;
    if (hadPreview && renderer) renderer.shadowMap.needsUpdate = true;
  }

  function fadeRemovedMarkerRoot(root: THREE.Object3D): void {
    const fade = (source: THREE.Material): THREE.Material => {
      const faded = source.clone();
      faded.onBeforeRender = source.onBeforeRender;
      faded.onBeforeCompile = source.onBeforeCompile;
      faded.customProgramCacheKey = source.customProgramCacheKey;
      faded.transparent = true;
      faded.opacity *= 0.32;
      faded.depthWrite = false;
      previewRemovedMaterials.push(faded);
      return faded;
    };
    root.traverse((part) => {
      part.raycast = () => {};
      if (!(part instanceof THREE.Mesh || part instanceof THREE.LineSegments)) return;
      const { material, castShadow } = part;
      restorePreviewDeck.push(() => {
        part.material = material;
        part.castShadow = castShadow;
      });
      part.castShadow = false;
      part.material = Array.isArray(material) ? material.map(fade) : fade(material);
    });
  }

  function showMarkerEditPreview(plan: RaceMarkerEditPlan): void {
    const step = selectedRoadStep();
    if (previewMarkerPlan === plan && previewMarkerStep === step) return;
    clearProposedMarkers();
    previewMarkerPlan = plan;
    previewMarkerStep = step;

    const proposedCity: CityDefinition = { ...activeCity, markers: plan.markers };
    const roadAt = createMarkerRoadQuery(activeCity.blocks);
    const addedRoad = plan.added ? roadAt(plan.added) : undefined;
    const isAddedMarker = (marker: PlacedRaceMarker): boolean =>
      plan.added !== null && sameGridCoord(marker, plan.added) && roadAt(marker) === addedRoad;
    const isHiddenOnStep = (marker: PlacedRaceMarker, road: PlacedRoadBlock | undefined): boolean => {
      const markerStep = road?.elevation ?? 0;
      return step !== null && (markerStep > step
        || (markerStep !== step && hasAmbiguousMarkerDecks(activeCity.blocks, marker)));
    };

    const markers = listCityMarkers(proposedCity.markers);
    const supports = markerSupports(proposedCity, markers);
    addMarkerModels(proposedCity, markers, supports, previewMarkersGroup, previewMarkerBadges);
    for (const { entry3D, element } of previewMarkerBadges) {
      if (isAddedMarker(entry3D.marker)) {
        entry3D.object.userData.previewRole = 'added';
        element.dataset.previewRole = 'added';
      } else {
        element.dataset.previewRole = 'unchanged';
      }
      if (isHiddenOnStep(entry3D.marker, supports.get(markerKey(entry3D.marker)))) {
        element.style.visibility = 'hidden';
      }
    }

    const removedRoots: THREE.Object3D[] = [];
    for (const removed of plan.removed) {
      if (isAddedMarker(removed)) continue;
      const road = roadAt(removed);
      const entry3D = createRaceMarker3D(
        removed, road, activeCity.cellSize,
        isStartUnderBridge(removed, road, activeCity.cellSize, activeCity.blocks),
      );
      entry3D.object.userData.block = road;
      entry3D.object.userData.previewRole = 'removed';
      previewMarkersGroup.add(entry3D.object);
      removedRoots.push(entry3D.object);

      const element = createMarkerBadgeElement(removed);
      element.dataset.testid = 'stage-marker-preview';
      element.dataset.previewRole = 'removed';
      element.classList.add('stage-marker--preview-removed');
      element.setAttribute('aria-label', `Will remove ${element.getAttribute('aria-label') ?? ''}`);
      if (isHiddenOnStep(removed, road)) element.style.visibility = 'hidden';
      markersOverlayEl.append(element);
      previewMarkerBadges.push({ entry3D, element, screenX: 0, screenY: 0 });
    }

    const streets = blocksGroup.children.filter((root) => isDrivableBlock(root.userData.block));
    streets.push(terrainGroup);
    for (const root of streets) root.updateWorldMatrix(true, true);
    for (const { entry3D } of previewMarkerBadges) entry3D.seatStructures(streets);

    if (step !== null) {
      const nonRemoved = previewMarkersGroup.children.filter((root) => root.userData.previewRole !== 'removed');
      fadeRoadRoots(nonRemoved, step, restorePreviewDeck, fadedPreviewMaterials);
    }
    for (const root of removedRoots) fadeRemovedMarkerRoot(root);

    markersGroup.visible = false;
    for (const { element } of markerBadges) element.style.display = 'none';
    projectMarkerBadges(previewMarkerBadges);

    stageEl.dataset.previewMarkerOperation = plan.operation;
    stageEl.dataset.previewMarkerType = plan.type;
    stageEl.dataset.previewMarkerAdded = plan.added ? JSON.stringify(plan.added) : '';
    stageEl.dataset.previewMarkerRemoved = JSON.stringify(plan.removed);
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function showProposedMarkers(city: CityDefinition): void {
    const markers = listCityMarkers(city.markers);
    const supports = markerSupports(city, markers);
    if (serializeMarkersSignature(city, markers, supports) !== currentMarkersSignature) {
      addMarkerModels(city, markers, supports, previewMarkersGroup, previewMarkerBadges);
      const streets = [...blocksGroup.children.filter(root => !proposedBlockRoots.includes(root)),
        ...placementPreviewGroup.children].filter(root => isDrivableBlock(root.userData.block));
      if (terrainPreview) streets.push(terrainPreview);
      for (const root of streets) root.updateWorldMatrix(true, true);
      const step = selectedRoadStep();
      for (const { entry3D, element } of previewMarkerBadges) {
        entry3D.seatStructures(streets);
        const road = supports.get(markerKey(entry3D.marker));
        const markerStep = road?.elevation ?? 0;
        if (step !== null && (markerStep > step
          || (markerStep !== step && hasAmbiguousMarkerDecks(city.blocks, entry3D.marker)))) {
          element.style.visibility = 'hidden';
        }
      }
      markersGroup.visible = false;
      for (const { element } of markerBadges) element.style.display = 'none';
      projectMarkerBadges(previewMarkerBadges);
    }
    const step = selectedRoadStep();
    if (step !== null) {
      const spans = terrainPreview?.getObjectByName('bridge-structure')?.children ?? [];
      fadeRoadRoots([...spans, ...previewMarkersGroup.children], step, restorePreviewDeck, fadedPreviewMaterials);
    }
  }

  function populateBlocksAndMarkers(nextCity: CityDefinition, forceMarkersRebuild: boolean): void {
    // GLB clones borrow template resources; generated blocks own theirs and can
    // retain the same shape when only the placement rotation or other cells change.
    blocksGroup.clear();
    renderedBlocks.length = 0;
    const retainedBuildingKeys = new Set<string>();

    for (const block of nextCity.blocks) {
      const style = getRoadBlockPiece(block.pieceId)?.generatedBuildingStyle;
      let instance: THREE.Object3D;
      if (style) {
        const key = buildingKey(nextCity.id, block, style);
        let building = generatedBlocks.get(key);
        if (!building) {
          building = createGeneratedBuildingInstance(nextCity.id, block, style);
          generatedBlocks.set(key, building);
        }
        retainedBuildingKeys.add(key);
        instance = building.object;
      } else {
        instance = templateByPieceId.get(block.pieceId)!.clone(true);
      }
      const transform = placeCityPiece(instance, block, nextCity.cellSize, heightProfile);
      instance.name = `block-${block.pieceId}-${block.x}-${block.z}`;
      instance.userData = {
        kind: 'city-block',
        block,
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

    for (const [key, building] of generatedBlocks) {
      if (!retainedBuildingKeys.has(key)) {
        building.dispose();
        generatedBlocks.delete(key);
      }
    }

    const placedMarkers = listCityMarkers(nextCity.markers);
    const supportingRoads = markerSupports(nextCity, placedMarkers);
    const nextMarkersSignature = serializeMarkersSignature(nextCity, placedMarkers, supportingRoads);
    if (forceMarkersRebuild || nextMarkersSignature !== currentMarkersSignature) {
      if (markersGroup.children.length > 0) {
        disposeObject3DResources([markersGroup]);
        markersGroup.clear();
      }
      markersOverlayEl.replaceChildren();
      markerBadges.length = 0;

      addMarkerModels(nextCity, placedMarkers, supportingRoads, markersGroup, markerBadges);

      const nextLegendEl = buildLegendElement(placedMarkers);
      legendEl.replaceWith(nextLegendEl);
      legendEl = nextLegendEl;
      currentMarkersSignature = nextMarkersSignature;
    }
    blocksGroup.updateMatrixWorld(true);
    const terrain = blocksGroup.children.filter((root) => isDrivableBlock(root.userData.block));
    terrainGroup.updateMatrixWorld(true);
    terrain.push(terrainGroup);
    for (const { entry3D } of markerBadges) {
      entry3D.object.userData.block = supportingRoads.get(markerKey(entry3D.marker));
      entry3D.seatStructures(terrain);
    }

    stageEl.dataset.cityId = nextCity.id;
    stageEl.setAttribute('aria-label', `${nextCity.name} tabletop stage`);
    stageEl.dataset.renderedBlocks = String(renderedBlocks.length);
    stageEl.dataset.renderedMarkers = String(markerBadges.length);
    syncRoadDeckFade();
    if (renderer) {
      renderer.shadowMap.needsUpdate = true;
    }
  }

  function markingSignature(marking: PlacedMarking): string {
    const surface = marking.surface.kind === 'road' ? `road:${marking.surface.elevation}` : 'terrain';
    return `${marking.id}@${marking.x},${marking.z}@${marking.rotation}@${surface}`;
  }

  function clearMarkingPreview(): void {
    const hadPreview = previewMarking !== undefined || markingPreviewGroup.children.length > 0;
    previewMarking = undefined;
    if (markingPreviewGroup.children.length > 0) {
      disposeMarkingsGroup(markingPreviewGroup);
      markingPreviewGroup.clear();
    }
    markingPreviewGroup.visible = false;
    stageEl.dataset.previewMarkingVisible = 'false';
    delete stageEl.dataset.previewMarking;
    if (hadPreview && renderer) renderer.shadowMap.needsUpdate = true;
  }

  function showMarkingPreview(marking: PlacedMarking): void {
    if (previewMarking && sameMarking(previewMarking, marking) && markingPreviewGroup.visible) return;
    clearMarkingPreview();
    previewMarking = marking;
    const mesh = createMarkingMesh(marking, activeCity, heightProfile, graphicStyle, {
      opacity: 0.85,
      interactive: false,
    });
    markingPreviewGroup.add(mesh);
    markingPreviewGroup.visible = true;
    stageEl.dataset.previewMarkingVisible = 'true';
    stageEl.dataset.previewMarking = markingSignature(marking);
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function rebuildMarkingsGroup(nextCity: CityDefinition): void {
    disposeMarkingsGroup(markingsGroup);
    markingsGroup.removeFromParent();
    markingsGroup = createMarkingsGroup(nextCity, heightProfile, graphicStyle, { interactive: true });
    scene.add(markingsGroup);
    stageEl.dataset.renderedMarkings = String(nextCity.markings?.length ?? 0);
  }

  function clearHoverState(shouldRender: boolean): void {
    const hadVisibleHover = hoverReticleGroup.visible || placementPreviewGroup.visible
      || markingPreviewGroup.visible
      || sceneryPreview !== undefined || previewMarkerPlan !== undefined || previewMarkersGroup.children.length > 0;
    clearSceneryPreview();
    clearProposedMarkers();
    clearMarkingPreview();
    if (terrainPreview?.name === ELEVATION_PREVIEW || terrainPreview?.name === 'paint-preview') clearTerrainPreview();
    const hadStatus = targetStatus !== 'idle' || hoveredFreeCoord !== null || hoveredInvalidCoord !== null;
    setSelection(null);
    hoveredFreeCoord = null;
    hoveredInvalidCoord = null;
    hoveredEdit = undefined;
    hoveredMarkerPlan = undefined;
    inspectedRoad = undefined;
    targetStatus = 'idle';
    placementReason = undefined;
    stageEl.dataset.targetStatus = 'idle';
    delete stageEl.dataset.hoveredCell;
    hoverReticleGroup.visible = false;
    for (const outline of extraReticles) outline.visible = false;
    syncPlacementPreviewTransform();

    if (hadStatus) {
      syncPlacementOverlayUI();
    }
    if (shouldRender && hadVisibleHover) {
      renderFrame(true);
    }
  }

  function terrainStepRange(corners?: TerrainCorners): readonly [number, number] {
    if (!corners) return [0, 0];
    const steps = Object.values(corners);
    return [Math.min(...steps), Math.max(...steps)];
  }

  function stepRangeLabel([low, high]: readonly [number, number], scale = 1): string {
    return low === high ? String(low * scale) : `${low * scale}–${high * scale}`;
  }

  function planHoveredSculpt(coord: GridCoord): ReturnType<typeof planSculpt> {
    if (sculptHoverPlan?.city === activeCity && sculptHoverPlan.tool === sculptTool &&
      sculptHoverPlan.height === sculptHeight && sameGridCoord(sculptHoverPlan.coord, coord)) {
      return sculptHoverPlan.plan;
    }
    const plan = planSculpt(activeCity, { tool: sculptTool, height: sculptHeight, cells: [coord] });
    sculptHoverPlan = { city: activeCity, coord, tool: sculptTool, height: sculptHeight, plan };
    return plan;
  }

  function tileSculptFeedback(tool: SculptTool, cell: GridCoord, plan: ReturnType<typeof planSculpt>): string {
    if (plan.reason) return plan.reason;
    const label = tool === 'elevate' ? 'Rise' : tool === 'de-elevate' ? 'Lower' : tool[0]!.toUpperCase() + tool.slice(1);
    const before = terrainStepRange(activeCity.terrain?.find(tile => sameGridCoord(tile, cell))?.corners);
    const after = terrainStepRange(plan.terrain.find(tile => sameGridCoord(tile, cell))?.corners);
    const heights = before[0] === after[0] && before[1] === after[1] ? [before] : [before, after];
    const steps = heights.map(height => stepRangeLabel(height)).join(' → ');
    const metric = heights.map(height => stepRangeLabel(height, metres(HEIGHT_STEP))).join(' → ');
    const tileElevation = isTileElevationTool(tool);
    const unit = tileElevation ? 'Notch' : 'Step';
    const action = tileElevation ? ' · Click to move tile and contents' : '';
    return `${label} · ${unit} ${steps} (${metric} m)${action}`;
  }

  function smoothPreviewText(strip: readonly GridCoord[], pointer: GridCoord, plan: ReturnType<typeof planSculpt>): string {
    const tiles = new Map(plan.terrain.map(tile => [gridCoordKey(tile), tile]));
    const heights = strip.map(cell => terrainStepRange(tiles.get(gridCoordKey(cell))?.corners));
    const steps = heights.map(height => stepRangeLabel(height));
    const summary = steps.length <= 5 ? steps.join(' → ') : `${steps[0]} → … → ${steps.at(-1)} (${steps.length} tiles)`;
    const endpoints = heights.length === 1 ? heights : [heights[0]!, heights.at(-1)!];
    const metric = endpoints.map(height => stepRangeLabel(height, metres(HEIGHT_STEP))).join(' → ');
    const snapped = !sameGridCoord(strip.at(-1)!, pointer);
    return [
      `Smooth · ${steps.length === 1 ? 'Step' : 'Steps'} ${summary} (${metric} m)`,
      snapped ? 'Snapped' : undefined,
      plan.reason,
    ].filter(Boolean).join(' · ');
  }

  function clearTerrainPreview(): void {
    const hadFeedback = sculptPreviewText !== undefined;
    sculptPreviewText = undefined;
    elevationPreviewPlan = undefined;
    if (!terrainPreview) {
      clearProposedMarkers();
      if (hadFeedback) syncPlacementOverlayUI();
      return;
    }
    clearSceneryPreview();
    clearProposedMarkers();
    if (previewProfile) {
      clearProposedBlocks();
      placementPreviewGroup.visible = false;
    }
    terrainPreview.removeFromParent();
    disposeObject3DResources([terrainPreview], sharedTerrainMaterials);
    terrainPreview = null;
    markingsGroup.visible = true;
    for (const part of terrainGroup.children) {
      part.visible = true;
    }
    placementGridGroup.visible = placementMode !== null;
    placementReason = undefined;
    syncPlacementOverlayUI();
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function showPaintPreview(coord: GridCoord): void {
    clearTerrainPreview();
    const terrain = paintTerrainTile(activeCity.terrain ?? [], coord, paintTool);
    if (!terrain) return;
    const proposal = { ...activeCity, terrain };
    terrainPreview = createCityTerrain(proposal, createHeightProfile(proposal), groundMaterial, pavementMaterial, true);
    terrainPreview.name = 'paint-preview';
    showTerrainPreview(terrainPreview, proposal);
  }

  function buildPaintedScenery(city: CityDefinition, name: string): THREE.Group {
    const group = createPaintedScenery(city, undefined, woodlandTemplates);
    group.name = name;
    stylePaintedScenery(group, graphicStyle);
    return group;
  }

  function showSceneryPreview(proposal: CityDefinition): void {
    clearSceneryPreview();
    if (!activeCity.scenery?.length && !proposal.scenery?.length) return;
    sceneryPreview = buildPaintedScenery(proposal, 'painted-scenery-preview');
    paintedScenery.visible = false;
    syncPerimeterFoliageVisibility(proposal);
    scene.add(sceneryPreview);
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function clearSceneryPreview(): void {
    pieceSceneryPlan = undefined;
    if (!sceneryPreview) return;
    sceneryPreview.removeFromParent();
    disposePaintedScenery(sceneryPreview);
    sceneryPreview = undefined;
    paintedScenery.visible = true;
    syncPerimeterFoliageVisibility(activeCity);
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function showTerrainPreview(preview: THREE.Group, proposal?: CityDefinition): void {
    // Keep targeting the canonical terrain so the preview cannot move its own target.
    for (const part of terrainGroup.children) {
      if (part instanceof THREE.Mesh || preview.name !== 'paint-preview') part.visible = false;
    }
    scene.add(preview);
    if (proposal) showSceneryPreview(proposal);
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }

  function showElevationPreview(plan?: SculptPlan): void {
    if (plan === elevationPreviewPlan) return;
    if (terrainPreview?.name === ELEVATION_PREVIEW) clearTerrainPreview();
    if (!plan || sculptAssessment(plan) !== 'ready') return;
    const proposal = {
      ...activeCity,
      terrain: plan.terrain,
      blocks: plan.blocks,
      markers: plan.markers,
      ...(plan.markings === undefined ? {} : { markings: plan.markings }),
    };
    const profile = createHeightProfile(proposal);
    elevationPreviewPlan = plan;
    showProposedBlocks(proposal, profile);
    terrainPreview = buildTerrain(proposal, profile);
    terrainPreview.name = ELEVATION_PREVIEW;
    if (proposal.markings?.length) {
      terrainPreview.add(createMarkingsGroup(proposal, profile, graphicStyle, { interactive: false }));
      markingsGroup.visible = false;
    }
    showTerrainPreview(terrainPreview, proposal);
    showProposedMarkers(proposal);
  }

  function showSculptPreview(plan: ReturnType<typeof planSculpt>, sculpt: SculptStroke): void {
    const hadPreview = terrainPreview !== null;
    clearTerrainPreview();
    const strip = sculpt.tool === 'smooth' ? smoothStrip(sculpt.cells) : [];
    setAssessment(sculptAssessment(plan));
    sculptPreviewText = strip.length
      ? smoothPreviewText(strip, sculpt.cells.at(-1)!, plan)
      : tileSculptFeedback(sculpt.tool, sculpt.cells.at(-1)!, plan);
    if (!strip.length && !plan.affected.length && !plan.reason) {
      syncPlacementOverlayUI();
      if (hadPreview) renderFrame(true);
      return;
    }
    const proposedCity = {
      ...activeCity,
      terrain: plan.terrain,
      blocks: plan.blocks,
      markers: plan.markers,
      ...(plan.markings === undefined ? {} : { markings: plan.markings }),
    };
    const proposedProfile = createHeightProfile(proposedCity);
    const originalTiles = new Map((activeCity.terrain ?? []).map(tile => [gridCoordKey(tile), tile]));
    const authored = new Set(plan.terrain.filter(tile => {
      const before = originalTiles.get(gridCoordKey(tile));
      return !before || (before !== tile && !sameTerrain([before], [tile]));
    }).map(gridCoordKey));
    const strokeCells = strip.length ? strip : sculpt.cells;
    const outlined = new Map(plan.affected.map(cell => [gridCoordKey(cell), cell]));
    for (const cell of strokeCells) {
      const key = gridCoordKey(cell);
      outlined.set(key, cell);
      authored.add(key);
    }
    if (!plan.reason) showProposedBlocks(proposedCity, proposedProfile);
    terrainPreview = buildTerrain(proposedCity, proposedProfile);
    terrainPreview.name = 'sculpt-preview';
    if (!plan.reason && proposedCity.markings?.length) {
      terrainPreview.add(createMarkingsGroup(proposedCity, proposedProfile, graphicStyle, { interactive: false }));
      markingsGroup.visible = false;
    }
    terrainPreview.add(createTerrainGrid(getWorkingBounds(), proposedProfile, activeCity.cellSize, pavedCells));
    terrainPreview.add(createSculptOutline(
      proposedProfile, [...outlined.values()], activeCity.cellSize, pavedCells, authored, Boolean(plan.reason),
    ));
    if (strip.length) {
      const { cellSize } = activeCity;
      const start = strip[0]!;
      terrainPreview.add(createSmoothEndpoint(proposedProfile, start, cellSize, pavedCells, 'start'));
      if (strip.length > 1) {
        terrainPreview.add(createSmoothEndpoint(proposedProfile, strip.at(-1)!, cellSize, pavedCells, 'end'));
      }
    }
    showTerrainPreview(terrainPreview, plan.reason ? undefined : proposedCity);
    if (!plan.reason) showProposedMarkers(proposedCity);
    placementGridGroup.visible = false;
    placementReason = plan.reason;
    syncPlacementOverlayUI();
    if (renderer) renderer.shadowMap.needsUpdate = true;
    renderFrame(true);
  }

  function applyCanonicalCity(nextCity: CityDefinition, revision: number): void {
    clearTerrainPreview();
    clearRoadDeckFade();
    markerHover = undefined;
    if (nextCity.id !== activeCity.id || nextCity.cellSize !== activeCity.cellSize) navigationFitDistance = null;
    activeCity = nextCity;
    heightProfile = createHeightProfile(activeCity);
    pavedCells = indexPaving(activeCity);
    currentPlacementGridSignature = '';
    terrainGroup.removeFromParent();
    disposeObject3DResources([terrainGroup], sharedTerrainMaterials);
    terrainGroup = buildTerrain();
    scene.add(terrainGroup);
    rebuildMarkingsGroup(activeCity);
    paintedScenery.removeFromParent();
    disposePaintedScenery(paintedScenery);
    paintedScenery = buildPaintedScenery(activeCity, 'city-painted-scenery');
    scene.add(paintedScenery);
    settledRevision = revision;
    syncBusyState();

    populateBlocksAndMarkers(activeCity, false);
    syncTabletopAndLighting();
    syncPlacementGrid();
    syncPlacementOverlayUI();
    const tileEdit = placementMode === 'sculpt' && isTileElevationTool(sculptTool);
    if (!tileEdit && placementMode === 'marker') hoverPointer = null;
    applyCameraAndProjection(measureViewport(), tileEdit);
    if (tileEdit && hoverPointer) refreshHoverTarget();
    renderFrame(true);
  }

  function canInterceptErase(): boolean {
    return (
      Boolean(options.onEraseCell) &&
      eraseEnabled &&
      !disposed &&
      !resourcesReleased &&
      state === 'ready'
    );
  }

  function checkCanvasPointer(clientX: number, clientY: number, rect = canvas.getBoundingClientRect()): 'off-canvas' | 'dom-occluded' | 'ok' {
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return 'off-canvas';
    }

    // Guard against UI/DOM surface occlusion (e.g. floating toolbars, modals, alerts, or legend).
    if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
      const topEl = document.elementFromPoint(clientX, clientY);
      if (topEl !== null && topEl !== canvas) {
        return 'dom-occluded';
      }
    }

    return 'ok';
  }

  function castCanvasPointerRay(clientX: number, clientY: number): ReturnType<typeof checkCanvasPointer> {
    const rect = canvas.getBoundingClientRect();
    const status = checkCanvasPointer(clientX, clientY, rect);
    if (status !== 'ok') return status;

    setPointerRay(clientX, clientY, rect);
    return 'ok';
  }

  function setPointerRay(clientX: number, clientY: number, rect: DOMRect): void {
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    pointerNdc.set(ndcX, ndcY);
    raycaster.setFromCamera(pointerNdc, camera);
  }

  function intersectTerrain(target: THREE.Vector3): THREE.Vector3 | null {
    const plane = raycaster.ray.intersectPlane(TABLETOP_GROUND_PLANE, target);
    if (!terrainGroup.children.length) return plane;
    terrainGroup.updateMatrixWorld(true);
    const hit = raycaster.intersectObject(terrainGroup, true)[0];
    return hit && (!plane || hit.distance < raycaster.ray.origin.distanceTo(plane))
      ? target.copy(hit.point) : plane;
  }

  function readPointerSurfaces(purpose: 'erase' | 'replace' | 'blocks-only', highestRoadStep: number | null = null) {
    const includeMarkerStructures = purpose !== 'blocks-only';
    const ground = intersectTerrain(planeHitVec);
    const planeDistance = ground ? raycaster.ray.origin.distanceTo(ground) : Infinity;
    blocksGroup.updateMatrixWorld(true);
    if (includeMarkerStructures) markersGroup.updateMatrixWorld(true);
    const roots = includeMarkerStructures ? [blocksGroup, markersGroup] : [blocksGroup];
    const hits = raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      if (hit.distance > planeDistance + 1e-4) break;
      const owner = extractBlockSurfaceOwner(hit.object);
      if (!owner) continue;
      if (highestRoadStep !== null && isDrivableBlock(owner.block) && (owner.block.elevation ?? 0) > highestRoadStep) {
        continue;
      }
      // Replacement through the beam targets the street it spans.
      if (purpose === 'replace' && owner.block.pieceId === 'overhead-lights') {
        const road = getGroundBlockAt(activeCity.blocks, toGridPoint(hit.point));
        if (isDrivableBlock(road)) return { ground, surface: { block: road!, point: hit.point, distance: hit.distance } };
      }
      // The visible beam itself remains an erase target.
      // Other expanded blocks only own the occupied portions of their ground footprint.
      if (
        owner.markerStructure ||
        (purpose === 'erase' && owner.block.pieceId === 'overhead-lights') ||
        isSingleCellFootprint(owner.block) ||
        groundContainsPoint(getPlacedGroundPolygons(owner.block), toGridPoint(hit.point))
      ) {
        return { ground, surface: { ...owner, point: hit.point, distance: hit.distance } };
      }
    }
    return { ground, surface: undefined };
  }

  function readRoadDeck(step: number): { coord: GridCoord | null; owner?: PlacedRoadBlock; cell?: GridCoord | null } {
    const size = activeCity.cellSize;
    const bounds = getWorkingBounds();
    blocksGroup.updateMatrixWorld(true);
    const matchingRoads = blocksGroup.children.filter(root => {
      const block = root.userData.block as PlacedRoadBlock | undefined;
      return block && isDrivableBlock(block) && (block.elevation ?? 0) === step;
    });
    for (const hit of raycaster.intersectObjects(matchingRoads, true)) {
      const owner = extractBlockSurfaceOwner(hit.object)?.block;
      if (owner && groundContainsPoint(getPlacedGroundPolygons(owner), toGridPoint(hit.point))) {
        const cell = snapWorldPointToGridCell(hit.point.x, hit.point.z, bounds, size);
        return { coord: owner, owner, cell };
      }
    }

    const point = intersectRoadDeck(step, planeHitVec);
    if (!point) return { coord: null };
    const coord = snapWorldPointToGridCell(point.x, point.z, bounds, size);
    return { coord, cell: coord };
  }

  function intersectRoadDeck(step: number, target: THREE.Vector3): THREE.Vector3 | null {
    roadDeckPlane.constant = -step * HEIGHT_STEP;
    return raycaster.ray.intersectPlane(roadDeckPlane, target);
  }

  function toGridPoint(point: WorldPoint3D): GridCoord {
    return { x: point.x / activeCity.cellSize, z: point.z / activeCity.cellSize };
  }

  function resolveBlockOwner(surfaces: ReturnType<typeof readPointerSurfaces>): PlacedRoadBlock | undefined {
    return surfaces.surface?.block ?? (surfaces.ground
      ? getGroundBlockAt(activeCity.blocks, toGridPoint(surfaces.ground))
      : undefined);
  }

  function canEraseBlock(block: PlacedRoadBlock, surfaces: ReturnType<typeof readPointerSurfaces>): boolean {
    return surfaces.surface?.block === block || !isSuspendedRoad(block, activeCity.cellSize, heightProfile);
  }

  function hasStackedRoads(coord: GridCoord | null | undefined): boolean {
    if (!coord) return false;
    const roads = activeCity.blocks.filter((block) => isDrivableBlock(block) && sameGridCoord(block, coord));
    return roads.some((road) => (road.elevation ?? 0) !== (roads[0]!.elevation ?? 0));
  }

  function pointerCell(surfaces: ReturnType<typeof readPointerSurfaces>): GridCoord | null {
    const point = surfaces.surface?.point ?? surfaces.ground;
    return point ? snapWorldPointToGridCell(point.x, point.z, getWorkingBounds(), activeCity.cellSize) : null;
  }

  function resolveSceneryTarget(coord: GridCoord): PointerTargetResolution {
    if (sceneryHover?.city === activeCity && sceneryHover.tool === sceneryTool && sameGridCoord(sceneryHover.coord, coord)) {
      return sceneryHover.resolution;
    }

    const scenery = paintScenery(activeCity, coord, sceneryTool);
    let resolution: PointerTargetResolution;
    if (scenery !== activeCity) {
      resolution = { kind: 'free', coord, scenery };
    } else if (sceneryBlocked(activeCity, coord)) {
      resolution = { kind: 'occupied', coord, reason: 'Road occupies this cell.' };
    } else {
      const reason = sceneryTool === 'clear-scenery' ? 'No painted scenery to clear.' : `Already painted ${sceneryTool}.`;
      resolution = { kind: 'occupied', coord, state: 'unchanged', reason };
    }
    sceneryHover = { city: activeCity, coord, tool: sceneryTool, resolution };
    return resolution;
  }

  function readMarkingHit(roadStepFilter: number | null): { marking: PlacedMarking; distance: number } | undefined {
    if (markingsGroup.children.length === 0) return undefined;
    markingsGroup.updateMatrixWorld(true);
    const candidates = roadStepFilter === null
      ? markingsGroup.children
      : markingsGroup.children.filter((child) => {
        const marking = child.userData.marking as PlacedMarking | undefined;
        return marking?.surface.kind === 'road' && marking.surface.elevation === roadStepFilter;
      });
    if (candidates.length === 0) return undefined;
    const hits = raycaster.intersectObjects(candidates, false);
    for (const hit of hits) {
      const marking = hit.object.userData.marking as PlacedMarking | undefined;
      if (marking && hit.object.visible) return { marking, distance: hit.distance };
    }
    return undefined;
  }

  function isMarkingInFrontOfSurface(
    markingHit: { marking: PlacedMarking; distance: number },
    surfaces: ReturnType<typeof readPointerSurfaces>,
  ): boolean {
    const surfaceDistance = surfaces.surface?.distance ?? Infinity;
    const terrainDistance = surfaces.ground
      ? raycaster.ray.origin.distanceTo(surfaces.ground)
      : Infinity;
    return markingHit.distance <= Math.min(surfaceDistance, terrainDistance) + 1e-4;
  }

  function resolveMarkingTarget(coord: GridCoord | null): PointerTargetResolution {
    if (!coord) return { kind: 'off-grid' };
    const proposal = planMarkingPlacement(
      activeCity,
      markingToolId,
      coord,
      previewRotation,
      selectedRoadStep() ?? undefined,
    );
    if (proposal.state !== 'ready') {
      return { kind: 'occupied', coord, state: proposal.state, reason: proposal.reason };
    }
    return {
      kind: 'free',
      coord: { x: proposal.marking.x, z: proposal.marking.z },
      edit: { kind: 'place-marking', marking: proposal.marking },
    };
  }

  function resolvePointerTarget(clientX: number, clientY: number, pinned?: GridCoord): PointerTargetResolution {
    if (disposed || resourcesReleased || (placementMode === null && roadStep === null) || state !== 'ready' || isBusy()) {
      return { kind: 'blocked' };
    }

    if (!pinned) {
      const rayStatus = castCanvasPointerRay(clientX, clientY);
      if (rayStatus === 'off-canvas') return { kind: 'off-grid' };
      if (rayStatus === 'dom-occluded') return { kind: 'blocked' };
    }

    const deck = selectedRoadStep();
    if (deck !== null) {
      const { coord, owner, cell } = pinned
        ? { coord: pinned, cell: pinned, owner: activeCity.blocks.find(block =>
          sameGridCoord(block, pinned) && isDrivableBlock(block) && (block.elevation ?? 0) === deck) }
        : readRoadDeck(deck);
      if (placementMode === 'marker') return resolveMarkerTarget(cell ? { ...cell, elevation: deck } : null);
      if (placementMode === 'marking') return resolveMarkingTarget(cell ?? coord);
      if (!coord) return { kind: 'off-grid' };
      if (placementMode === null) return owner ? { kind: 'free', coord, road: owner } : { kind: 'off-grid' };
      if (placementMode === 'erase') {
        const markingHit = pinned ? undefined : readMarkingHit(deck);
        if (markingHit) {
          return {
            kind: 'free',
            coord: { x: markingHit.marking.x, z: markingHit.marking.z },
            edit: { kind: 'erase-marking', target: markingHit.marking },
          };
        }
        return owner ? { kind: 'free', coord: owner, edit: { kind: 'erase', target: owner } }
          : { kind: 'occupied', coord, state: 'unchanged', reason: 'Nothing to erase at this height.' };
      }
      if (placementMode === 'road' && owner) {
        return { kind: 'occupied', coord: cell ?? owner, reason: 'Cell occupied · Select an open grid slot' };
      }
      if (!previewPieceId) return { kind: 'free', coord };

      const candidate = { ...coord, pieceId: previewPieceId, rotation: previewRotation };
      const piece = getRoadBlockPiece(previewPieceId);
      const bend = isLargeBend(piece);
      const baseDirection = piece?.connections.includes('north') ? 'north' : 'east';
      const uphill = bend ? getPlacedRoadOpenings(candidate)[uphillBendExit]?.direction
        : piece?.roadShape === 'straight' ? rotateCardinalDirection(baseDirection, previewRotation) : undefined;
      if (roadRise && !uphill) {
        return { kind: 'occupied', coord, reason: 'Choose a straight road or large bend to place a ramp.' };
      }
      const slope = roadRise && uphill ? { uphill, highElevation: deck + roadRise } : undefined;
      const replace = owner ?? null;
      return resolvePlannedPlacement(candidate, replace, { elevation: deck, slope }, coord);
    }

    const addOnlyGantry = placementMode === 'piece' && previewPieceId === 'overhead-lights';
    const tileElevation = placementMode === 'sculpt' && isTileElevationTool(sculptTool);
    const surfaces = pinned ? { ground: null, surface: undefined }
      : readPointerSurfaces(placementMode === 'erase' || tileElevation ? 'erase'
      : usesPiecePlacement(placementMode) && !addOnlyGantry ? 'replace' : 'blocks-only');
    const snapped = pinned ?? pointerCell(surfaces);
    if (placementMode === 'sculpt') {
      const surfaceBlock = surfaces.surface?.block;
      // Roofs and marker structures can extend beyond the tile carrying them.
      const coord = tileElevation && surfaceBlock && isSingleCellFootprint(surfaceBlock)
        ? { x: surfaceBlock.x, z: surfaceBlock.z } : snapped;
      return coord ? { kind: 'free', coord } : { kind: 'off-grid' };
    }
    const owner = pinned ? activeCity.blocks.find(block => sameGridCoord(block, pinned)) : resolveBlockOwner(surfaces);
    if (placementMode === 'paint' || placementMode === 'scenery') {
      const terrainCell = surfaces.surface && !isDrivableBlock(surfaces.surface.block)
        ? pointerCell({ ...surfaces, surface: undefined }) : snapped;
      if (!terrainCell) return { kind: 'off-grid' };
      if (placementMode === 'scenery') return resolveSceneryTarget(terrainCell);
      const tile = activeCity.terrain?.find(cell => sameGridCoord(cell, terrainCell));
      // Unauthored ground still accepts an explicit grass tile.
      if (tile && (tile.paint ?? 'grass') === paintTool) {
        return { kind: 'occupied', coord: terrainCell, state: 'unchanged', reason: `Already painted ${paintTool}.` };
      }
      return { kind: 'free', coord: terrainCell };
    }
    if (placementMode === 'marker') {
      return resolveMarkerTarget(snapped);
    }
    if (placementMode === 'marking') {
      return resolveMarkingTarget(snapped);
    }

    if (hasStackedRoads(snapped) || hasStackedRoads(owner)) {
      return { kind: 'occupied', coord: snapped, state: 'incomplete', reason: STACKED_ROAD_REASON };
    }
    if (placementMode === 'erase') {
      const markingHit = pinned ? undefined : readMarkingHit(null);
      if (
        markingHit
        && isMarkingInFrontOfSurface(markingHit, surfaces)
        && !hasStackedRoads({ x: markingHit.marking.x, z: markingHit.marking.z })
      ) {
        return {
          kind: 'free',
          coord: { x: markingHit.marking.x, z: markingHit.marking.z },
          edit: { kind: 'erase-marking', target: markingHit.marking },
        };
      }
      if (!owner && snapped) {
        return { kind: 'occupied', coord: snapped, state: 'unchanged', reason: 'Nothing to erase here.' };
      }
      return owner && canEraseBlock(owner, surfaces)
        ? { kind: 'free', coord: owner, edit: { kind: 'erase', target: owner } }
        : { kind: 'off-grid' };
    }
    if (placementMode === 'road' && owner) {
      return { kind: 'occupied', coord: snapped ?? owner, reason: 'Cell occupied · Select an open grid slot' };
    }
    const piece = previewPieceId && getRoadBlockPiece(previewPieceId);
    const canReplace = usesPiecePlacement(placementMode) && !addOnlyGantry;
    const displacesScenery = piece && piece.drivable && !isDrivableBlock(owner);
    const replace = canReplace && !displacesScenery ? owner ?? null : null;
    const coord = replace ?? snapped;
    if (!coord) return { kind: 'off-grid' };
    if (!previewPieceId) return { kind: 'free', coord };

    // Legacy empty-cell placement keeps its original suspended-span restriction.
    const suspended = placementMode === 'road' && activeCity.blocks.some(block => sameGridCoord(block, coord)
      && isSuspendedRoad(block, activeCity.cellSize, heightProfile));
    if (suspended) return { kind: 'occupied', coord, reason: 'Choose ground outside the suspended road span.' };
    return resolvePlannedPlacement(
      { x: coord.x, z: coord.z, pieceId: previewPieceId, rotation: previewRotation },
      replace, undefined, snapped ?? coord,
    );
  }

  function resolvePlannedPlacement(
    candidate: PlacedRoadBlock, replace: PlacedRoadBlock | null, height: BlockHeight | undefined, blockedCoord: GridCoord,
  ): PointerTargetResolution {
    const result = planCityBlockPlacement(activeCity, candidate, {
      profile: heightProfile, height, replace, connectRoads: placementMode === 'roads',
    });
    let plan = result.plan;
    if (!plan) return { kind: 'occupied', coord: blockedCoord, reason: result.reason };
    // Confirmation uses the previewed plan when the inputs still yield the same edit.
    if (hoveredEdit?.kind === 'place' && sameRoadPlans(plan, hoveredEdit.plan)) plan = hoveredEdit.plan;
    if (plan.target && !plan.neighbours?.length && !plan.removed?.length && !plan.terrain
      && samePiece(plan.target, plan.candidate)) {
      return { kind: 'occupied', coord: candidate, state: 'unchanged', reason: 'This piece is already in place.' };
    }
    return { kind: 'free', coord: plan.candidate, edit: { kind: 'place', plan } };
  }

  function samePiece(left: PlacedRoadBlock, right: PlacedRoadBlock): boolean {
    return sameGridCoord(left, right) && left.pieceId === right.pieceId
      && left.rotation === right.rotation && sameBlockHeight(left, right);
  }

  function sameRoadPlans(a: BlockPlacementPlan, b: BlockPlacementPlan): boolean {
    const aNeighbours = a.neighbours ?? [];
    const bNeighbours = b.neighbours ?? [];
    const removed = a.removed ?? [];
    const previousRemoved = b.removed ?? [];
    return a.target === b.target && samePiece(a.candidate, b.candidate)
      && removed.length === previousRemoved.length && removed.every((block, index) => block === previousRemoved[index])
      && sameTerrain(a.terrain, b.terrain)
      && aNeighbours.length === bNeighbours.length
      && aNeighbours.every(({ target, candidate }, index) =>
        target === bNeighbours[index]?.target && samePiece(candidate, bNeighbours[index]!.candidate));
  }

  function resolveMarkerTarget(coord: MarkerCoord | null): PointerTargetResolution {
    if (!coord) return { kind: 'off-grid' };
    if (
      markerHover?.city === activeCity
      && markerHover.type === markerPlacementType
      && markerHover.x === coord.x
      && markerHover.z === coord.z
      && markerHover.elevation === coord.elevation
    ) {
      return markerHover.resolution;
    }
    const proposal = planRaceMarkerEdit(activeCity, markerPlacementType, coord);
    const assessment = assessMarkerSelection(proposal);
    const resolution: PointerTargetResolution = !assessment.plan
      ? {
        kind: 'occupied',
        coord: proposal.coord,
        state: assessment.state === 'incomplete' || assessment.state === 'unchanged' ? assessment.state : 'blocked',
        reason: assessment.feedback,
      }
      : {
        kind: 'free',
        coord: assessment.plan.coord,
        road: assessment.plan.road,
        markerPlan: assessment.plan,
      };
    markerHover = {
      city: activeCity,
      type: markerPlacementType,
      x: coord.x,
      z: coord.z,
      elevation: coord.elevation,
      resolution,
    };
    return resolution;
  }

  function sculptAssessment(plan: ReturnType<typeof planSculpt>): SelectionState {
    if (plan.reason) return 'blocked';
    return sameTerrain(plan.terrain, activeCity.terrain) ? 'unchanged' : 'ready';
  }

  function setAssessment(next: SelectionState | undefined): void {
    if (selectionState === next) return;
    selectionState = next;
    if (next) stageEl.dataset.selectionState = next;
    else delete stageEl.dataset.selectionState;
    assessmentEl.hidden = !next;
    assessmentEl.textContent = next ? next[0]!.toUpperCase() + next.slice(1) : '';
  }

  function setSelection(next: Selection | null, touch = false): void {
    if (!next) setAssessment(undefined);
    touchSelected = next !== null && touch;
    if (next === selection || (next && selection && sameGridCoord(next.anchor, selection.anchor)
      && next.cells.length === selection.cells.length && sameGridCoord(next.cells[0]!, selection.cells[0]!))) return;
    selection = next;
    if (next) stageEl.dataset.selectedCells = next.cells.map(gridCoordKey).join(' ');
    else delete stageEl.dataset.selectedCells;
    options.onSelectionChange?.(next);
  }

  function applyHoverResolution(resolution: PointerTargetResolution, touch = false): void {
    const anchor = targetAnchor(resolution);
    const previousSelection = selection;
    const wasTouch = touchSelected;
    setSelection(anchor && placementMode ? selectCells(selectionModel, anchor, previewRotation) : null, touch);
    const previousState = selectionState;
    if (selection && resolution.kind === 'occupied') setAssessment(resolution.state ?? 'blocked');
    if (selection && resolution.kind === 'free') {
      setAssessment(placementMode === 'sculpt' ? sculptTool === 'smooth' ? 'incomplete'
        : sculptAssessment(planHoveredSculpt(selection.anchor)) : 'ready');
    }
    const unchangedSelection = previousSelection === selection && touchSelected === wasTouch && previousState === selectionState;
    if (resolution.kind === 'free') {
      const expectedGhostVisible = (placementMode === 'piece' || placementMode === 'road') &&
        previewPieceId !== null &&
        activeGhost !== null &&
        activeGhost.pieceId === previewPieceId;
      const previousEdit = hoveredEdit;
      const previousRoad = inspectedRoad;
      hoveredEdit = resolution.edit;
      hoveredMarkerPlan = resolution.markerPlan;
      inspectedRoad = resolution.road;
      const previousPlan = previousEdit?.kind === 'place' ? previousEdit.plan : undefined;
      const plan = hoveredEdit?.kind === 'place' ? hoveredEdit.plan : undefined;
      const previousMarking = previousEdit?.kind === 'place-marking' ? previousEdit.marking : undefined;
      const nextMarking = hoveredEdit?.kind === 'place-marking' ? hoveredEdit.marking : undefined;
      const previousErasedMarking = previousEdit?.kind === 'erase-marking' ? previousEdit.target : undefined;
      const nextErasedMarking = hoveredEdit?.kind === 'erase-marking' ? hoveredEdit.target : undefined;
      const previousCandidate = previousPlan?.candidate;
      const candidate = plan?.candidate;
      const elevationPlan = placementMode === 'sculpt' && isTileElevationTool(sculptTool) && selectionState === 'ready'
        ? planHoveredSculpt(resolution.coord) : undefined;
      const samePreview = placementMode === 'sculpt' ? elevationPlan === elevationPreviewPlan
        : placementMode === 'roads' ? plan === previousPlan && plan === roadPreviewPlan
        : placementMode === 'marking' ? nextMarking !== undefined && previewMarking !== undefined && sameMarking(nextMarking, previewMarking) && markingPreviewGroup.visible
        : placementMode === 'marker' ? hoveredMarkerPlan !== undefined && hoveredMarkerPlan === previewMarkerPlan && previewMarkerStep === selectedRoadStep()
        : placementPreviewGroup.visible === expectedGhostVisible;
      const unchanged = unchangedSelection &&
        targetStatus === 'free' &&
        hoveredFreeCoord !== null &&
        sameGridCoord(hoveredFreeCoord, resolution.coord) &&
        previousEdit?.kind === hoveredEdit?.kind &&
        editOwner(previousEdit) === editOwner(hoveredEdit) &&
        ((!previousMarking && !nextMarking) || (previousMarking !== undefined && nextMarking !== undefined && sameMarking(previousMarking, nextMarking))) &&
        ((!previousErasedMarking && !nextErasedMarking) || (previousErasedMarking !== undefined && nextErasedMarking !== undefined && sameMarking(previousErasedMarking, nextErasedMarking))) &&
        previousRoad === inspectedRoad &&
        previousCandidate?.pieceId === candidate?.pieceId &&
        previousCandidate?.rotation === candidate?.rotation &&
        (!previousCandidate || !candidate || sameBlockHeight(previousCandidate, candidate)) &&
        hoverReticleGroup.visible &&
        samePreview;
      if (unchanged) {
        return;
      }

      if (placementMode === 'paint' && !stroke) showPaintPreview(resolution.coord);
      if (resolution.scenery && (!sceneryPreview || previousSelection !== selection)) {
        showSceneryPreview(resolution.scenery);
      }
      if (placementMode === 'sculpt' && !stroke) showElevationPreview(elevationPlan);
      if (placementMode === 'marker' && resolution.markerPlan) showMarkerEditPreview(resolution.markerPlan);
      if (placementMode === 'marking' && nextMarking) showMarkingPreview(nextMarking);
      else if (markingPreviewGroup.visible) clearMarkingPreview();
      hoveredFreeCoord = resolution.coord;
      hoveredInvalidCoord = null;
      targetStatus = 'free';
      placementReason = undefined;
      stageEl.dataset.targetStatus = 'free';
      stageEl.dataset.hoveredCell = `${resolution.coord.x},${resolution.coord.z}`;
      syncHoverReticle();
      syncPlacementPreviewTransform();
      syncPlacementOverlayUI();
      renderFrame(true);
      return;
    }
    if (resolution.kind === 'occupied') {
      const { coord } = resolution;
      const unchanged = unchangedSelection &&
        targetStatus === 'occupied' &&
        placementReason === resolution.reason &&
        (coord && hoveredInvalidCoord ? sameGridCoord(coord, hoveredInvalidCoord) : coord === hoveredInvalidCoord);
      if (unchanged) {
        return;
      }

      const hadMarkerPreview = previewMarkerPlan !== undefined || previewMarkersGroup.children.length > 0;
      const hadMarkingPreview = previewMarking !== undefined || markingPreviewGroup.visible;
      hoveredMarkerPlan = undefined;
      if (placementMode === 'marker') clearProposedMarkers();
      if (placementMode === 'marking') clearMarkingPreview();
      if (placementMode === 'paint') clearTerrainPreview();
      if (placementMode === 'scenery') clearSceneryPreview();
      const wasHoverVisible = hoverReticleGroup.visible || placementPreviewGroup.visible || hadMarkerPreview || hadMarkingPreview;
      hoveredFreeCoord = null;
      hoveredInvalidCoord = coord;
      hoveredEdit = undefined;
      inspectedRoad = undefined;
      targetStatus = 'occupied';
      placementReason = resolution.reason;
      stageEl.dataset.targetStatus = 'occupied';
      delete stageEl.dataset.hoveredCell;
      syncHoverReticle();
      syncPlacementPreviewTransform();
      syncPlacementOverlayUI();
      if (wasHoverVisible || hoverReticleGroup.visible) {
        renderFrame(true);
      }
      return;
    }

    clearHoverState(state === 'ready');
  }

  function reportTarget(resolution: PointerTargetResolution): void {
    if (resolution.kind !== 'free') return;
    const { x, z, elevation } = resolution.coord;
    if (placementMode === 'marker' && resolution.markerPlan) {
      options.onMarkerEdit?.(resolution.markerPlan);
      options.onTargetCell?.(elevation !== undefined ? { x, z, elevation } : { x, z });
    } else if (resolution.edit) options.onTargetCell?.({ x, z }, resolution.edit);
    else options.onTargetCell?.({ x, z });
  }

  function requestStrokeFrame(): void {
    if (strokeFrame !== null || disposed) return;
    strokeFrame = requestAnimationFrame(() => {
      strokeFrame = null;
      if (stroke) renderFrame();
    });
  }

  function drainStroke(): void {
    if (drainingStroke || isBusy() || !stroke) return;
    if (!stroke.started) {
      if (!stroke.collecting) closeStroke();
      return;
    }
    const activeStroke = stroke;
    drainingStroke = true;
    try {
      while (activeStroke.pending.length && !isBusy()) {
        const { x, y } = activeStroke.pending.shift()!;
        const resolution = resolvePointerTarget(x, y);
        if (resolution.kind !== 'free') {
          if (resolution.kind === 'occupied' && resolution.reason) applyHoverResolution(resolution);
          continue;
        }
        const key = gridCoordKey(resolution.coord);
        const sculpt = activeStroke.sculpt;
        if (sculpt.tool === 'smooth') {
          const first = sculpt.cells[0];
          const last = sculpt.cells.at(-1);
          if (!first) sculpt.cells.push(resolution.coord);
          else if (last && sameGridCoord(last, resolution.coord)) continue;
          else sculpt.cells[1] = resolution.coord;
          activeStroke.sculptPlan = undefined;
          continue;
        }
        if (activeStroke.visited.has(key)) continue;
        activeStroke.visited.add(key);
        sculpt.cells.push(resolution.coord);
        activeStroke.sculptPlan = undefined;
      }
      if (activeStroke.sculpt.cells.length) {
        if (activeStroke.submitSculpt) {
          activeStroke.submitSculpt = false;
          const plan = activeStroke.sculptPlan ?? planSculpt(activeCity, activeStroke.sculpt);
          options.onSculpt?.(activeStroke.sculpt, plan.reason, plan);
        } else if (activeStroke.collecting && !activeStroke.sculptPlan) {
          activeStroke.sculptPlan = planSculpt(activeCity, activeStroke.sculpt);
          showSculptPreview(activeStroke.sculptPlan, activeStroke.sculpt);
        }
      }
    } finally {
      drainingStroke = false;
      if (!activeStroke.collecting && activeStroke.pending.length === 0 && !isBusy()) {
        closeStroke();
      }
    }
  }

  function closeStroke(): void {
    if (!stroke) return;
    const { pointerId, started } = stroke;
    stroke = null;
    if (terrainPreview?.name !== ROAD_PLACEMENT_TERRAIN_PREVIEW) clearTerrainPreview();
    if (strokeFrame !== null) {
      cancelAnimationFrame(strokeFrame);
      strokeFrame = null;
    }
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (!disposed && !resourcesReleased && state === 'ready') {
      applyCameraAndProjection(measureViewport(), true);
      refreshHoverTarget();
      renderFrame();
    }
    if (started) options.onStrokeEnd?.();
  }

  function groundStrokeSamples(from: PointerPosition, to: PointerPosition, rect: DOMRect): number[] {
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    const deck = selectedRoadStep();
    setPointerRay(from.x, from.y, rect);
    if (!(deck === null ? intersectTerrain(start) : intersectRoadDeck(deck, start))) return [];
    setPointerRay(to.x, to.y, rect);
    if (!(deck === null ? intersectTerrain(end) : intersectRoadDeck(deck, end))) return [];

    // Sample the middle of every crossed ground cell, including narrow slices
    // near grid corners that evenly spaced screen samples can miss.
    const { cellSize } = activeCity;
    const bounds = getWorkingBounds();
    const crossings = new Set([0, 1]);
    for (const [axis, min, max] of [
      ['x', bounds.minX, bounds.maxX], ['z', bounds.minZ, bounds.maxZ],
    ] as const) {
      const first = start[axis] / cellSize;
      const last = end[axis] / cellSize;
      const firstBoundary = Math.max(min - 1, Math.ceil(Math.min(first, last) - 0.5));
      const lastBoundary = Math.min(max, Math.floor(Math.max(first, last) - 0.5));
      if (first === last) continue;
      for (let cell = firstBoundary; cell <= lastBoundary; cell += 1) {
        const t = (cell + 0.5 - first) / (last - first);
        if (t > 0 && t < 1) crossings.add(t);
      }
    }

    const cuts = [...crossings].sort((a, b) => a - b);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const lengthSquared = dx * dx + dy * dy;
    return cuts.slice(1).map((cut, index) => {
      projectVec.copy(start).lerp(end, (cuts[index]! + cut) / 2).project(camera);
      const screenX = rect.left + (projectVec.x + 1) * rect.width / 2;
      const screenY = rect.top + (1 - projectVec.y) * rect.height / 2;
      return ((screenX - from.x) * dx + (screenY - from.y) * dy) / lengthSquared;
    });
  }

  function queueStrokePoint(activeStroke: SculptGesture, point: PointerPosition): void {
    const from = activeStroke.lastPoint;
    const dx = point.x - from.x;
    const dy = point.y - from.y;
    const count = Math.ceil(Math.hypot(dx, dy) / STROKE_SAMPLE_SPACING_PX);
    if (!count) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const fractions = groundStrokeSamples(from, point, rect);
    // Geometry can change the target before the ray crosses a ground cell
    // boundary, so also sample along the screen path itself.
    for (let i = 1; i <= count; i += 1) fractions.push(i / count);
    for (const fraction of fractions.sort((a, b) => a - b)) {
      const sample = { x: from.x + dx * fraction, y: from.y + dy * fraction };
      // Check the actual DOM hit even with pointer capture. Check again at
      // dispatch if asset loading delayed this sample.
      if (checkCanvasPointer(sample.x, sample.y, rect) === 'ok') activeStroke.pending.push(sample);
    }
    activeStroke.lastPoint = point;
  }

  function interruptStroke(): void {
    if (!stroke) return;
    stroke.collecting = false;
    stroke.submitSculpt = false;
    stroke.pending.length = 0;
    if (canvas.hasPointerCapture(stroke.pointerId)) canvas.releasePointerCapture(stroke.pointerId);
    drainStroke();
  }

  function startStroke(activeStroke: SculptGesture): void {
    if (!activeStroke.started) {
      activeStroke.started = true;
      options.onStrokeStart?.();
    }
  }

  const onAdditionalTouch = (event: PointerEvent): void => {
    if (press?.touch && event.pointerType === 'touch' && event.pointerId !== press.pointerId) press = null;
    if (stroke?.collecting && stroke.touch && event.pointerType === 'touch' && event.pointerId !== stroke.pointerId) {
      interruptStroke();
    }
  };

  const onSculptEscape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.repeat && stroke?.collecting) {
      interruptStroke();
    }
  };

  const onCanvasPointerDown = (event: PointerEvent): void => {
    const point = { x: event.clientX, y: event.clientY };
    if (event.button === 2) {
      rightPointerDownClientPos = canInterceptErase() && !isBusy() && !stroke ? point : null;
      return;
    }
    press = null;
    if (event.button !== 0 || placementMode === null || disposed || state !== 'ready' || isBusy() || stroke) return;
    if (checkCanvasPointer(point.x, point.y) !== 'ok') return;
    const touch = event.pointerType === 'touch';
    if (touch && !event.isPrimary) return;
    if (placementMode !== 'sculpt' || isTileElevationTool(sculptTool)) {
      const target = resolvePointerTarget(point.x, point.y);
      if (!touch) {
        hoverPointer = point;
        applyHoverResolution(target);
      }
      const anchor = targetAnchor(target);
      if (anchor) {
        press = {
          point,
          pointerId: event.pointerId,
          anchor,
          touch,
          edit: target.kind === 'free' ? target.edit : undefined,
        };
      }
      return;
    }
    if (!event.isPrimary || event.buttons !== 1) return;
    hoverPointer = point;
    stroke = {
      pointerId: event.pointerId,
      touch,
      collecting: true,
      started: false,
      submitSculpt: false,
      sculpt: { tool: sculptTool, height: sculptHeight, cells: [] },
      visited: new Set<string>(),
      pending: [point],
      lastPoint: point,
    };
    if (event.isTrusted) canvas.setPointerCapture(event.pointerId);
    if (!stroke.touch) {
      startStroke(stroke);
      drainStroke();
    }
  };

  const onCanvasPointerMove = (event: PointerEvent): void => {
    if (disposed) return;
    if (placementMode === null && roadStep === null) {
      clearHoverState(state === 'ready');
      return;
    }

    const point = { x: event.clientX, y: event.clientY };
    if (stroke) {
      const activeStroke = stroke;
      if (!activeStroke.collecting || event.pointerId !== activeStroke.pointerId) return;
      if (event.buttons !== 1) {
        interruptStroke();
        return;
      }
      if (!activeStroke.started && Math.hypot(
        point.x - activeStroke.lastPoint.x, point.y - activeStroke.lastPoint.y,
      ) <= POINTER_DRAG_SLOP_PX) return;
      hoverPointer = point;
      for (const sample of event.getCoalescedEvents?.() ?? []) {
        queueStrokePoint(activeStroke, { x: sample.clientX, y: sample.clientY });
      }
      queueStrokePoint(activeStroke, point);
      startStroke(activeStroke);
      drainStroke();
      return;
    }
    if (press && event.pointerId === press.pointerId) {
      const { x, y } = press.point;
      const moved = (sample: PointerEvent) =>
        Math.hypot(sample.clientX - x, sample.clientY - y) > POINTER_DRAG_SLOP_PX;
      if (moved(event) || event.getCoalescedEvents?.().some(moved)) press = null;
    }
    if (event.pointerType === 'touch') return;
    hoverPointer = point;
    applyHoverResolution(resolvePointerTarget(point.x, point.y));
  };

  function refreshHoverTarget(): void {
    if (selection && (usesPiecePlacement(placementMode) || placementMode === 'marker' || placementMode === 'marking' || (placementMode === 'erase' && roadStep !== null))) {
      // Changing the deck changes the screen projection, never the chosen grid anchor.
      applyHoverResolution(resolvePointerTarget(0, 0, selection.anchor), touchSelected);
    } else if (hoverPointer) applyHoverResolution(resolvePointerTarget(hoverPointer.x, hoverPointer.y));
  }

  function cancelToolSelection(): void {
    press = null;
    if (touchSelected) resetTarget();
  }

  function resetTarget(): void {
    press = null;
    hoverPointer = null;
    clearHoverState(state === 'ready');
  }

  function isToolControl(target: EventTarget | null): boolean {
    return target instanceof Node && toolControls.some(control => control.contains(target));
  }

  const onCanvasPointerLeave = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    press = null;
    rightPointerDownClientPos = null;
    if (disposed || stroke || touchSelected || isToolControl(event.relatedTarget)) return;
    resetTarget();
  };

  const onControlsLeave = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' && !touchSelected && event.relatedTarget !== canvas &&
      !isToolControl(event.relatedTarget)) resetTarget();
  };

  function targetAnchor(target: PointerTargetResolution): GridCoord | null {
    return target.kind === 'free' || target.kind === 'occupied' ? target.coord : null;
  }

  function sameEraseTarget(
    previous: CityStageBlockEdit | undefined,
    next: CityStageBlockEdit | undefined,
  ): boolean {
    if (previous?.kind === 'erase-marking' || next?.kind === 'erase-marking') {
      return previous?.kind === 'erase-marking'
        && next?.kind === 'erase-marking'
        && sameMarking(previous.target, next.target);
    }
    if (previous?.kind === 'erase' || next?.kind === 'erase') {
      return previous?.kind === 'erase'
        && next?.kind === 'erase'
        && previous.target === next.target;
    }
    return true;
  }

  function activateTarget(
    point: PointerPosition,
    touch: boolean,
    pressed?: { anchor: GridCoord; edit?: CityStageBlockEdit },
  ): void {
    const target = resolvePointerTarget(point.x, point.y);
    const anchor = targetAnchor(target);
    const nextEdit = target.kind === 'free' ? target.edit : undefined;
    const samePress = !pressed || (
      anchor !== null
      && sameGridCoord(pressed.anchor, anchor)
      && (placementMode !== 'erase' || sameEraseTarget(pressed.edit, nextEdit))
    );
    if (touch && !samePress) return;
    const sameErase = placementMode !== 'erase' || sameEraseTarget(hoveredEdit, nextEdit);
    const confirm = !touch || (
      touchSelected && selection !== null && anchor !== null
      && sameGridCoord(selection.anchor, anchor)
      && sameErase
    );
    hoverPointer = touch ? null : point;
    applyHoverResolution(target, touch);
    if (!samePress || !confirm || target.kind !== 'free' || !selection || selectionState !== 'ready') return;
    const confirmed = selection;
    const sculptPlan = placementMode === 'sculpt' ? planHoveredSculpt(confirmed.anchor) : undefined;
    focus.confirm();
    options.onSelectionConfirm?.(confirmed);
    if (touch) resetTarget();
    if (sculptPlan) {
      options.onSculpt?.({ tool: sculptTool, height: sculptHeight, cells: confirmed.cells }, sculptPlan.reason, sculptPlan);
    } else reportTarget(target);
  }

  const onCanvasPointerUp = (event: PointerEvent): void => {
    if (press && press.pointerId === event.pointerId && event.button === 0) {
      const { point, touch, anchor, edit } = press;
      press = null;
      if (Math.hypot(event.clientX - point.x, event.clientY - point.y) <= POINTER_DRAG_SLOP_PX) {
        activateTarget({ x: event.clientX, y: event.clientY }, touch, { anchor, edit });
      }
      return;
    }
    if (!stroke?.collecting || event.pointerId !== stroke.pointerId || event.button !== 0) return;
    const activeStroke = stroke;
    hoverPointer = { x: event.clientX, y: event.clientY };
    if (activeStroke.started) queueStrokePoint(activeStroke, hoverPointer);
    else activeStroke.pending[0] = hoverPointer;
    activeStroke.collecting = false;
    activeStroke.submitSculpt = true;
    startStroke(activeStroke);
    drainStroke();
  };

  const onCanvasPointerCancel = (event: PointerEvent): void => {
    press = null;
    onCanvasPointerLeave(event);
    if (stroke?.collecting && event.pointerId === stroke.pointerId) interruptStroke();
    else if (event.isPrimary && event.pointerType === 'touch') resetTarget();
  };

  const onCanvasLostPointerCapture = (event: PointerEvent): void => {
    if (press?.pointerId === event.pointerId) press = null;
    if (stroke?.collecting && event.pointerId === stroke.pointerId) onCanvasPointerCancel(event);
  };

  const onCanvasClick = (event: MouseEvent): void => {
    // Pointer releases already handled confirmation. Keep standalone synthetic
    // and keyboard clicks for callers that don't emit pointer events.
    if (event instanceof PointerEvent && event.pointerType === 'touch') return;
    if (event.button !== 0 || event.detail !== 0 || placementMode === null ||
      (placementMode === 'sculpt' && !isTileElevationTool(sculptTool)) || stroke || disposed || isBusy()) return;
    activateTarget({ x: event.clientX, y: event.clientY }, false);
  };

  const onCanvasContextMenu = (event: MouseEvent): void => {
    const downPos = rightPointerDownClientPos;
    rightPointerDownClientPos = null;

    // A long touch can fire a context menu before its pointer release.
    if (press?.touch || (event instanceof PointerEvent && event.pointerType === 'touch')) {
      event.preventDefault();
      return;
    }
    if (!canInterceptErase() || stroke) {
      return;
    }

    if (castCanvasPointerRay(event.clientX, event.clientY) !== 'ok') return;
    if (isBusy()) {
      event.preventDefault();
      return;
    }
    const deck = selectedRoadStep();
    if (deck !== null) {
      const markingHit = readMarkingHit(deck);
      if (markingHit) {
        event.preventDefault();
        if (!downPos || Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) <= POINTER_DRAG_SLOP_PX) {
          options.onEraseMarking?.(markingHit.marking);
        }
        return;
      }
      const { owner } = readRoadDeck(deck);
      if (owner) {
        event.preventDefault();
        if (!downPos || Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) <= POINTER_DRAG_SLOP_PX) {
          options.onEraseCell?.({ x: owner.x, z: owner.z }, owner);
        }
      }
      return;
    }
    const surfaces = readPointerSurfaces('erase');
    const markingHit = readMarkingHit(null);
    if (
      markingHit
      && isMarkingInFrontOfSurface(markingHit, surfaces)
      && !hasStackedRoads({ x: markingHit.marking.x, z: markingHit.marking.z })
    ) {
      event.preventDefault();
      if (!downPos || Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) <= POINTER_DRAG_SLOP_PX) {
        options.onEraseMarking?.(markingHit.marking);
      }
      return;
    }
    const owner = resolveBlockOwner(surfaces);
    const snapped = pointerCell(surfaces);
    const stacked = hasStackedRoads(owner) || hasStackedRoads(snapped);
    const target = owner && canEraseBlock(owner, surfaces) ? owner : undefined;
    if (!target && !stacked) return;
    event.preventDefault();
    if (
      downPos &&
      Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y) > POINTER_DRAG_SLOP_PX
    ) {
      return;
    }

    if (stacked) {
      applyHoverResolution({ kind: 'occupied', coord: snapped, state: 'incomplete', reason: STACKED_ROAD_REASON });
      return;
    }
    if (target) options.onEraseCell?.({ x: target.x, z: target.z }, target);
  };

  const stopNavigation = builder ? bindNavigationInput(canvas, {
    enabled: () => {
      if (disposed || state !== 'ready' || canvas.closest('[inert], [hidden]')) return false;
      if (!stroke) return !isBusy();
      // A second finger can interrupt a stroke even while its last edit is loading.
      // Once interrupted, its discarded points cannot be resolved against the new view.
      return stroke.touch && (stroke.collecting || (!stroke.pending.length && !stroke.submitSculpt));
    },
    interrupt: () => {
      if (disposed) return;
      press = null;
      rightPointerDownClientPos = null;
      hoverPointer = null;
      if (stroke?.collecting) {
        navigationFitDistance ??= distanceToFrameTarget(currentFrame);
        interruptStroke();
      }
      clearHoverState(true);
    },
    navigate: ({ from, to, dx, dy, zoom, rotation }) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const viewport = { width: viewportWidth, height: viewportHeight };
      const centre = { x: viewport.width / 2, y: viewport.height / 2 - currentFrame.viewOffsetY };
      const toViewport = (point: PointerPosition | null) => point ? {
        x: (point.x - rect.left) * viewport.width / rect.width,
        y: (point.y - rect.top) * viewport.height / rect.height,
      } : centre;
      const start = toViewport(from);
      const end = toViewport(to);
      setPointerRay(rect.left + start.x * rect.width / viewport.width,
        rect.top + start.y * rect.height / viewport.height, rect);
      const { ground, surface } = readPointerSurfaces('blocks-only', selectedRoadStep());
      const anchor = surface?.point ?? ground;
      if (!anchor) return;

      const fitDistance = navigationFitDistance ?? distanceToFrameTarget(currentFrame);
      const next = navigateTabletopCamera(currentFrame, viewport, anchor, {
        from: start,
        to: { x: end.x + dx * viewport.width / rect.width, y: end.y + dy * viewport.height / rect.height },
        zoom,
        rotation,
      }, {
        bounds: getWorkingBounds(),
        cellSize: activeCity.cellSize,
        maxDistance: 2.5 * fitDistance,
      });
      if (next === currentFrame) return;
      navigationFitDistance = fitDistance;
      currentFrame = next;
      applyCameraAndProjection();
      renderFrame();
    },
  }) : undefined;

  window.addEventListener('pointerdown', onAdditionalTouch, true);
  window.addEventListener('keydown', onSculptEscape, true);
  for (const control of toolControls) control.addEventListener('pointerleave', onControlsLeave);
  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerleave', onCanvasPointerLeave);
  canvas.addEventListener('pointerup', onCanvasPointerUp);
  canvas.addEventListener('pointercancel', onCanvasPointerCancel);
  canvas.addEventListener('lostpointercapture', onCanvasLostPointerCapture);
  canvas.addEventListener('click', onCanvasClick);
  canvas.addEventListener('contextmenu', onCanvasContextMenu);

  async function initializeStage(): Promise<CityStageSnapshot> {
    if (disposed || resourcesReleased) {
      return getSnapshot();
    }

    const uniquePieceIds = collectGlbPieceIds(activeCity);

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: shouldEnableWebGlAntialias(),
        alpha: false,
        preserveDrawingBuffer,
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Unable to initialize WebGL tabletop renderer: ${reason}`);
    }

    graphicStyle.configureRenderer(renderer);
    postProcessing = createPostProcessing(renderer);
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    setupSceneHierarchyAndLighting();
    applyCameraAndProjection();

    const foliagePromise = loadAutumnFoliageTemplates({
      assetBaseUrl,
      assetIds: PERIMETER_AUTUMN_TREE_IDS,
      edgeMaterial: null,
      castShadow: true,
      isAbandoned: () => disposed || resourcesReleased,
    });
    const woodlandPromise = loadWoodlandTemplates(
      assetBaseUrl, graphicStyle, () => disposed || resourcesReleased,
    ).then(loaded => {
      if (disposed || resourcesReleased) loaded.dispose();
      else woodlandTemplates = loaded;
    });

    try {
      await Promise.all([woodlandPromise, ...[...uniquePieceIds].map((pieceId) => loadPieceTemplate(pieceId))]);
    } catch (cause) {
      void foliagePromise.then(
        (loaded) => {
          disposeObject3DResources(loaded.templateRoots);
        },
        () => undefined,
      );
      if (cause instanceof StageDisposedError || disposed || resourcesReleased) {
        return getSnapshot();
      }
      throw cause;
    }

    const loadedFoliage = await foliagePromise;

    if (disposed || resourcesReleased) {
      disposeObject3DResources(loadedFoliage.templateRoots);
      return getSnapshot();
    }

    for (const root of loadedFoliage.templateRoots) {
      graphicStyle.style(root, 'foliage');
      ownedRoots.add(root);
    }
    foliageTemplates = loadedFoliage.templates;
    currentFoliageSignature = '';

    if (activeCity.scenery?.some(cell => cell.use === 'woodland')) {
      disposePaintedScenery(paintedScenery);
      paintedScenery.removeFromParent();
      paintedScenery = buildPaintedScenery(activeCity, 'city-painted-scenery');
      scene.add(paintedScenery);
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

  function setPlacementMode(mode: CityStagePlacementMode): void {
    if (disposed || mode === placementMode) return;

    const leavingSculpt = placementMode === 'sculpt' && mode === null;
    const changesRoadPreview = mode === 'roads' || placementMode === 'roads';
    interruptStroke();
    if (changesRoadPreview) {
      latestPreviewToken += 1;
      clearActiveGhostInstance();
    }
    placementMode = mode;
    stageEl.dataset.placementEnabled = String(mode !== null);
    stageEl.dataset.placementMode = mode ?? 'none';
    press = null;
    hoverPointer = null;
    clearHoverState(false);

    if (state === 'ready' && !resourcesReleased) {
      // Hiding the sculpt grid must not move the trees or change the light over the edit.
      if (!leavingSculpt) syncTabletopAndLighting();
      syncRoadDeckFade();
      syncPlacementGrid();
      syncPlacementOverlayUI();
      applyCameraAndProjection(measureViewport(), leavingSculpt);
      renderFrame(true);
    } else {
      syncPlacementOverlayUI();
    }
  }

  function setRoadHeight(step: number | null, rise: number, bendExit = 0): void {
    const selected = isElevation(step) ? step : null;
    const grade = selected !== null && Number.isInteger(rise) && rise >= 1 && rise <= 3 ? rise : 0;
    if (disposed || resourcesReleased || (selected === roadStep && grade === roadRise && bendExit === uphillBendExit)) return;
    interruptStroke();
    roadStep = selected;
    roadRise = grade;
    uphillBendExit = bendExit;
    press = null;
    if (state === 'ready') {
      syncRoadDeckFade();
      syncPlacementGrid();
      applyCameraAndProjection();
      refreshHoverTarget();
      renderFrame(true);
    }
    syncPlacementOverlayUI();
  }

  function setMarkerPlacementType(type: RaceMarkerType): void {
    if (type !== markerPlacementType) {
      markerPlacementType = type;
      markerHover = undefined;
      if (placementMode === 'marker') resetTarget();
    }
  }

  function setMarkingTool(id: MarkingId): void {
    if (id !== markingToolId) {
      markingToolId = id;
      stageEl.dataset.markingTool = id;
      if (placementMode === 'marking') {
        clearMarkingPreview();
        resetTarget();
      }
    }
  }

  function setSculptTool(tool: SculptTool, height: number): void {
    if (disposed || (tool === sculptTool && height === sculptHeight)) return;
    if (stroke) interruptStroke();
    if (placementMode === 'sculpt' && sculptTool !== tool) cancelToolSelection();
    sculptTool = tool;
    sculptHeight = height;
    if (placementMode === 'sculpt') {
      if (hoveredFreeCoord) applyHoverResolution({ kind: 'free', coord: hoveredFreeCoord }, touchSelected);
      syncPlacementOverlayUI();
    }
  }

  function setPlacementPreview(
    pieceId: RoadBlockPieceId | null,
    rotation: BlockRotation = DEFAULT_BLOCK_ROTATION,
    label?: string,
  ): void {
    if (disposed || resourcesReleased) {
      return;
    }

    const validPiece = pieceId !== null ? getRoadBlockPiece(pieceId) : undefined;
    previewLabel = label ?? validPiece?.label;
    const normalizedPieceId: RoadBlockPieceId | null = validPiece ? validPiece.id : null;
    const normalizedRotation: BlockRotation = isValidBlockRotation(rotation)
      ? rotation
      : DEFAULT_BLOCK_ROTATION;

    const pieceChanged = normalizedPieceId !== previewPieceId;
    const rotationChanged = normalizedRotation !== previewRotation;
    if (
      !pieceChanged &&
      !rotationChanged &&
      (normalizedPieceId === null || roadPreviewPlan || activeGhost?.pieceId === normalizedPieceId)
    ) {
      return;
    }

    if (pieceChanged || rotationChanged) interruptStroke();
    if (pieceChanged && usesPiecePlacement(placementMode)) cancelToolSelection();
    const previousDeck = selectedRoadStep();
    previewPieceId = normalizedPieceId;
    previewRotation = normalizedRotation;
    stageEl.dataset.previewPiece = previewPieceId ?? '';
    stageEl.dataset.previewRotation = String(previewRotation);
    if (state === 'ready' && selectedRoadStep() !== previousDeck) {
      syncRoadDeckFade();
      syncPlacementGrid();
      applyCameraAndProjection();
      renderFrame(true);
    }

    if (placementMode === 'roads') {
      const wasVisible = hoverReticleGroup.visible || placementPreviewGroup.visible;
      refreshHoverTarget();
      if (wasVisible && !hoverReticleGroup.visible) renderFrame(true);
      return;
    }

    if (previewPieceId === null) {
      latestPreviewToken += 1;
      const wasVisible = placementPreviewGroup.visible || markingPreviewGroup.visible;
      clearActiveGhostInstance();
      refreshHoverTarget();
      syncPlacementOverlayUI();
      if ((wasVisible || markingPreviewGroup.visible) && state === 'ready') {
        renderFrame(true);
      }
      return;
    }

    // Fast path: same piece already instantiated as activeGhost (e.g. rotating preview live).
    if (activeGhost && activeGhost.pieceId === previewPieceId) {
      refreshHoverTarget();
      const needsRender = syncPlacementPreviewTransform();
      syncPlacementOverlayUI();
      if (needsRender && state === 'ready') {
        renderFrame(true);
      }
      return;
    }

    const requestToken = ++latestPreviewToken;
    const wasVisible = placementPreviewGroup.visible;
    clearActiveGhostInstance();
    refreshHoverTarget();
    syncPlacementOverlayUI();

    if (validPiece?.generatedBuildingStyle) {
      const nowVisible = syncPlacementPreviewTransform();
      if (wasVisible || nowVisible) renderFrame(true);
      return;
    }

    const cachedTemplate = templateByPieceId.get(previewPieceId);
    if (cachedTemplate && state === 'ready') {
      const pieceDef = getRoadBlockPiece(previewPieceId)!;
      activeGhost = createTranslucentGhostInstance(
        previewPieceId,
        cachedTemplate,
        getPieceEdgeKind(pieceDef),
        ghostRoadEdgeMaterial,
        ghostFoliageEdgeMaterial,
      );
      placementPreviewGroup.add(activeGhost.object);
      const nowVisible = syncPlacementPreviewTransform();
      if (wasVisible || nowVisible) {
        renderFrame(true);
      }
      return;
    }

    if (wasVisible && state === 'ready') {
      renderFrame(true);
    }

    const targetPieceId = previewPieceId;
    void (async () => {
      if (state === 'loading') {
        await settled;
      }
      if (
        disposed ||
        resourcesReleased ||
        state !== 'ready' ||
        requestToken !== latestPreviewToken ||
        previewPieceId !== targetPieceId
      ) {
        return;
      }

      let template: THREE.Object3D;
      try {
        template = await loadPieceTemplate(targetPieceId);
      } catch {
        // Resilient preview degradation: failed preview GLB load leaves Stage ready and targetable.
        return;
      }

      if (
        disposed ||
        resourcesReleased ||
        state !== 'ready' ||
        requestToken !== latestPreviewToken ||
        previewPieceId !== targetPieceId
      ) {
        return;
      }

      clearActiveGhostInstance();
      const pieceDef = getRoadBlockPiece(targetPieceId)!;
      activeGhost = createTranslucentGhostInstance(
        targetPieceId,
        template,
        getPieceEdgeKind(pieceDef),
        ghostRoadEdgeMaterial,
        ghostFoliageEdgeMaterial,
      );
      placementPreviewGroup.add(activeGhost.object);
      if (syncPlacementPreviewTransform()) {
        renderFrame(true);
      }
    })();
  }

  function setEraseEnabled(enabled: boolean): void {
    if (disposed) {
      return;
    }
    eraseEnabled = Boolean(enabled);
    if (!eraseEnabled) {
      rightPointerDownClientPos = null;
    }
  }

  async function updateCity(nextCity: CityDefinition): Promise<void> {
    if (disposed || resourcesReleased) {
      return;
    }
    press = null;
    if (stroke?.collecting) interruptStroke();

    const myRevision = ++latestRevision;

    try {
      const requiredPieceIds = collectGlbPieceIds(nextCity);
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
      if (stroke) interruptStroke();
      throw cause;
    } finally {
      const waitingStroke = stroke;
      if (waitingStroke && !drainingStroke) {
        queueMicrotask(() => {
          if (stroke === waitingStroke) drainStroke();
        });
      }
    }
  }

  function resizeTo(measured?: ReturnType<typeof measureViewport>): void {
    if (disposed) return;
    applyCameraAndProjection(measured);
    if (state === 'ready') {
      if (builder) refreshHoverTarget();
      renderFrame(false);
    }
  }

  function resize(): void {
    resizeTo();
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (disposed) {
        return;
      }
      const measured = measureViewport();
      if (measured.width === viewportWidth && measured.height === viewportHeight &&
          measured.safeArea.top === safeArea.top && measured.safeArea.bottom === safeArea.bottom) {
        return;
      }
      resizeTo(measured);
    });
    resizeObserver.observe(viewportEl);
    if (builderTray) resizeObserver.observe(builderTray);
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
    stopNavigation?.();
    if (strokeFrame !== null) cancelAnimationFrame(strokeFrame);
    closeStroke();

    window.removeEventListener('pointerdown', onAdditionalTouch, true);
    window.removeEventListener('keydown', onSculptEscape, true);
    for (const control of toolControls) control.removeEventListener('pointerleave', onControlsLeave);
    canvas.removeEventListener('pointerdown', onCanvasPointerDown);
    canvas.removeEventListener('pointermove', onCanvasPointerMove);
    canvas.removeEventListener('pointerleave', onCanvasPointerLeave);
    canvas.removeEventListener('pointerup', onCanvasPointerUp);
    canvas.removeEventListener('pointercancel', onCanvasPointerCancel);
    canvas.removeEventListener('lostpointercapture', onCanvasLostPointerCapture);
    canvas.removeEventListener('click', onCanvasClick);
    canvas.removeEventListener('contextmenu', onCanvasContextMenu);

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
    setSelectionModel(model) {
      if (selectionModel === model || disposed) return;
      selectionModel = model;
      resetTarget();
    },
    setRoadHeight,
    setPaintTool(tool) {
      if (paintTool === tool || disposed || resourcesReleased) return;
      paintTool = tool;
      if (placementMode === 'paint') resetTarget();
    },
    setSceneryTool(tool) {
      if (sceneryTool === tool || disposed || resourcesReleased) return;
      sceneryTool = tool;
      if (placementMode === 'scenery') resetTarget();
    },
    setSculptTool,
    setMarkerPlacementType,
    setMarkingTool,
    setPlacementPreview,
    setEraseEnabled,
    updateCity,
    resize,
    dispose,
  };
}
