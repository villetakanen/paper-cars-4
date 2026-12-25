import {
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  ROAD_BLOCK_PIECES,
  type BlockRotation,
  type RaceMarkerType,
  type RoadBlockPieceDefinition,
  type RoadBlockPieceId,
  type TerrainPaint,
} from './city/index.js';
import { isElevation, isLargeBend } from './city/elevation.js';
import { getPlacedRoadOpenings } from './city/footprints.js';
import { HEIGHT_STEP } from './city/profile.js';
import { metres } from './city/scale.js';
import type { SculptTool } from './city/sculpt.js';
import { isTerrainPaint } from './city/terrain.js';
import type { SceneryTool } from './city/scenery.js';
import { isSceneryTool } from './toolbar/registry.js';

export type PlacementTool = RoadBlockPieceId | RaceMarkerType | TerrainPaint | SceneryTool | SculptTool | 'erase';
export type PaletteCategoryId = 'all' | 'road' | 'building' | 'scenery' | 'marker';

export const MARKER_TOOL_LABELS = {
  'start-finish': 'Start / Finish',
  'route-checkpoint': 'Route checkpoint',
  'repair-slot': 'Repair slot',
} as const satisfies Record<RaceMarkerType, string>;

const MARKER_TOOL_ICONS = {
  'start-finish': 'S/F',
  'route-checkpoint': '#',
  'repair-slot': '+',
} as const satisfies Record<RaceMarkerType, string>;

const CATEGORIES = [
  ['road', 'Roads', 'Roads'],
  ['building', 'Buildings', 'Buildings'],
  ['scenery', 'Scenery', 'Autumn Scenery & Terrain'],
  ['marker', 'Markers', 'Race Markers'],
] as const;

const ROAD_SHAPES = [
  ['straight', 'Straights'], ['corner', 'Corners'], ['junction', 'Junctions'],
  ['crossing', 'Crossings'], ['pedestrian', 'Pedestrian crossings'], ['parking', 'Parking'],
  ['narrow', 'Narrow roads'], ['transition', 'Transitions'], ['end', 'Ends'],
  ['open', 'Open edges'], ['roundabout', 'Roundabouts'], ['underpass', 'Underpass'],
  ['jump', 'Jumps'], ['dirt', 'Dirt roads'], ['other', 'Other roads'],
] as const;
type RoadShape = (typeof ROAD_SHAPES)[number][0];

const TERRAIN_SCULPT_TOOL_LABELS = {
  raise: 'Raise',
  lower: 'Lower',
  flatten: 'Flatten',
  smooth: 'Smooth',
} as const;

export const SCULPT_TOOL_LABELS = {
  ...TERRAIN_SCULPT_TOOL_LABELS,
  elevate: 'Rise',
  'de-elevate': 'Lower',
} as const satisfies Record<SculptTool, string>;

type TerrainSculptTool = keyof typeof TERRAIN_SCULPT_TOOL_LABELS;

const SCULPT_TOOL_PATHS = {
  raise: 'M6 9l4-4 4 4m-4-4v8m-6 3h12',
  lower: 'M6 9l4 4 4-4m-4 4V5m-6 11h12',
  flatten: 'M3 8h14M3 12h14',
  smooth: 'M2 14h3c4 0 6-8 10-8h3',
} as const satisfies Record<TerrainSculptTool, string>;

export function palettePieceLabel(piece: RoadBlockPieceDefinition): string {
  return piece.category === 'road' && !isVergeFreeApproach(piece)
    ? piece.label.replace(/^(Urban|Parkside|Verge-Free) /, '') : piece.label;
}

function isVergeFreeApproach(piece: RoadBlockPieceDefinition): boolean {
  return piece.id === 'empty-road' || piece.id === 'empty-road-end';
}

function roadPalettePieces(pieces: readonly RoadBlockPieceDefinition[]): RoadBlockPieceDefinition[] {
  const byShape = new Map<string, RoadBlockPieceDefinition>();
  for (const piece of pieces) {
    const key = !piece.id.startsWith('road-') && piece.roadShape && !piece.roadReservationSize && !isVergeFreeApproach(piece)
      ? `${piece.surface}:${piece.roadShape}` : piece.id;
    const previous = byShape.get(key);
    if (!previous || (previous.verge !== 'pavement' && piece.verge === 'pavement')) byShape.set(key, piece);
  }
  return [...byShape.values()];
}

function roadShape(piece: RoadBlockPieceDefinition): RoadShape {
  if (piece.surface === 'dirt') return 'dirt';
  const family = piece.roadShape?.split('-')[0];
  if (family === 'parkings') return 'parking';
  return ROAD_SHAPES.find(([shape]) => shape === family)?.[0] ?? 'other';
}

export function isMarkerTool(tool: PlacementTool): tool is RaceMarkerType {
  return Object.hasOwn(MARKER_TOOL_LABELS, tool);
}

export function isEraseTool(tool: PlacementTool): tool is 'erase' {
  return tool === 'erase';
}

export function isPaintTool(tool: PlacementTool): tool is TerrainPaint {
  return isTerrainPaint(tool);
}

export function isSculptTool(tool: PlacementTool): tool is SculptTool {
  return Object.hasOwn(SCULPT_TOOL_LABELS, tool);
}

function isTerrainSculptTool(tool: PlacementTool): tool is TerrainSculptTool {
  return Object.hasOwn(TERRAIN_SCULPT_TOOL_LABELS, tool);
}

export function isPieceTool(tool: PlacementTool): tool is RoadBlockPieceId {
  return !isMarkerTool(tool) && !isEraseTool(tool) && !isPaintTool(tool) && !isSceneryTool(tool) && !isSculptTool(tool);
}

export interface RoadPiecesToolbarOptions {
  readonly idSuffix: string;
  readonly pieces?: readonly RoadBlockPieceDefinition[];
  readonly initialRotation?: BlockRotation;
  readonly initialSculptHeight?: number;
  readonly onSelectTool: (tool: PlacementTool | null) => void;
  readonly onSculptHeightChange?: (height: number) => void;
  readonly onRoadHeightChange?: (step: number | null, rise: number, uphillBendExit: number) => void;
  readonly onRotate?: (direction: 1 | -1) => void;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onFocusStage: () => void;
  /** Resolves undefined when the queued card is no longer visible; rejects on render failure. */
  readonly renderThumbnail?: (pieceId: RoadBlockPieceId, isVisible: () => boolean) => Promise<string | undefined>;
}

export interface RoadPiecesToolbarHandle {
  readonly element: HTMLElement;
  readonly rotateButton: HTMLButtonElement;
  setSelectedTool(tool: PlacementTool | null, fromRoadStrip?: boolean): void;
  setRotation(rotation: BlockRotation): void;
  setDisabled(disabled: boolean): void;
  setHistoryAvailable(undo: boolean, redo: boolean): void;
  setStageFocusAvailable(available: boolean): void;
  dispose(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text?: string) {
  const node = element('button', className, text);
  node.type = 'button';
  return node;
}

// Edge contact counts as intersecting; a positive threshold also reports when the card moves into view.
const THUMBNAIL_VISIBILITY_THRESHOLD = 0.001;

/** Recheck visibility at dispatch time, not just when IntersectionObserver queued the card. */
export function isThumbnailInView(card: HTMLElement, scrollHost: HTMLElement, minimumRatio = 0): boolean {
  const rect = card.getBoundingClientRect();
  const clip = scrollHost.getBoundingClientRect();
  const width = Math.min(rect.right, clip.right, window.innerWidth) - Math.max(rect.left, clip.left, 0);
  const height = Math.min(rect.bottom, clip.bottom, window.innerHeight) - Math.max(rect.top, clip.top, 0);
  return width > 0 && height > 0 && width * height >= minimumRatio * rect.width * rect.height;
}

/** Overlay palette. Tool selection and browsing are independent; the app owns city edits. */
export function createRoadPiecesToolbar(options: RoadPiecesToolbarOptions): RoadPiecesToolbarHandle {
  const pieces = options.pieces ?? ROAD_BLOCK_PIECES;
  let rotation = options.initialRotation ?? DEFAULT_BLOCK_ROTATION;
  let category: PaletteCategoryId = 'all';
  let shape: RoadShape | 'all' = 'all';
  let selectedTool: PlacementTool | null = null;
  let fromRoadStrip = false;
  let roadStep: number | null = null;
  let roadRise = 0;
  let uphillBendExit = 0;
  let disabled = false;
  let disposed = false;
  const listeners = new AbortController();
  const listenerOptions = { signal: listeners.signal };

  const toolbar = element('div', 'road-toolbar');
  toolbar.dataset.testid = 'road-pieces-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Road pieces');
  const interactionBlocked = () => disposed || toolbar.closest('[inert]') !== null;
  const top = element('div', 'road-toolbar__top');
  const header = element('div', 'road-toolbar__header');
  const title = element('span', 'road-toolbar__label', 'Build Palette');
  title.id = `road-pieces-label-${options.idSuffix}`;
  const readout = element('span', 'road-toolbar__rotation-pill');
  readout.dataset.testid = 'rotation-readout';
  readout.setAttribute('aria-hidden', 'true');
  header.append(title, readout);

  const actions = element('div', 'road-toolbar__actions');
  const rotate = button('builder-rotate-selection');
  rotate.dataset.testid = 'rotate-piece-button';
  rotate.title = 'Rotate selection · R clockwise · L or Shift-click counterclockwise';
  rotate.setAttribute('aria-keyshortcuts', 'R L');
  const rotateIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  rotateIcon.setAttribute('viewBox', '0 0 24 24');
  rotateIcon.setAttribute('aria-hidden', 'true');
  const rotateArrow = document.createElementNS(rotateIcon.namespaceURI, 'path');
  rotateArrow.setAttribute('d', 'M20 12a8 8 0 1 0-3.1 6.32M20 6v6h-6');
  rotateIcon.append(rotateArrow);
  rotate.append(rotateIcon);
  const erase = button('road-toolbar__action road-toolbar__erase', 'Erase');
  erase.dataset.testid = 'erase-tool-button';
  const deselect = button('road-toolbar__action road-toolbar__deselect', 'Deselect');
  deselect.dataset.testid = 'deselect-road-piece';
  const undo = button('road-toolbar__action', 'Undo');
  undo.dataset.testid = 'undo-button';
  undo.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z');
  undo.disabled = true;
  const redo = button('road-toolbar__action', 'Redo');
  redo.dataset.testid = 'redo-button';
  redo.setAttribute('aria-keyshortcuts', 'Meta+Shift+Z Control+Shift+Z Control+Y');
  redo.disabled = true;
  actions.append(erase, deselect, undo, redo);

  const searchRow = element('div', 'road-toolbar__search');
  const search = element('input', 'road-toolbar__search-input');
  search.type = 'text';
  search.placeholder = 'Search palette';
  search.setAttribute('aria-label', 'Search palette');
  const clear = button('road-toolbar__action', 'Clear');
  clear.setAttribute('aria-label', 'Clear search');
  const focusStage = button('road-toolbar__action', 'Focus stage');
  focusStage.disabled = true;
  searchRow.append(search, clear, focusStage);

  const categoryBar = element('div', 'road-toolbar__categories');
  categoryBar.dataset.testid = 'palette-category-bar';
  categoryBar.setAttribute('role', 'group');
  categoryBar.setAttribute('aria-label', 'Palette categories');
  const categoryButtons = new Map<PaletteCategoryId, HTMLButtonElement>();
  function addCategory(id: PaletteCategoryId, text: string, label: string): void {
    const chip = button('road-toolbar__category-chip', text);
    chip.dataset.testid = `category-chip-${id}`;
    chip.dataset.category = id;
    chip.setAttribute('aria-label', label);
    chip.addEventListener('click', () => {
      if (interactionBlocked()) return;
      category = category === id ? 'all' : id;
      syncFilter();
    }, listenerOptions);
    categoryButtons.set(id, chip);
    categoryBar.append(chip);
  }
  addCategory('all', 'All', 'All categories');
  for (const [id, label, name] of CATEGORIES) addCategory(id, label, name);

  const cellMetres = metres(GRID_CELL_SIZE);
  const sculptControls = element('div', 'road-toolbar__sculpt-controls');
  const terrainScale = element('span', 'road-toolbar__terrain-scale',
    `${cellMetres} × ${cellMetres} m cell · ${metres(HEIGHT_STEP)} m per step`);
  const heightField = element('label', 'road-toolbar__sculpt-height', 'Flatten height');
  const heightSelect = element('select', 'city-library-select');
  heightSelect.dataset.testid = 'flatten-height-picker';
  for (let height = 0; isElevation(height); height++) {
    const option = element('option', '', `${metres(height * HEIGHT_STEP)} m (step ${height})`);
    option.value = String(height);
    heightSelect.append(option);
  }
  heightSelect.value = String(options.initialSculptHeight ?? 0);
  heightSelect.addEventListener('change', () => {
    if (disabled || interactionBlocked() || selectedTool !== 'flatten') return;
    options.onSculptHeightChange?.(Number(heightSelect.value));
  }, listenerOptions);
  heightField.append(heightSelect);
  sculptControls.append(terrainScale, heightField);

  const roadHeightControls = element('div', 'road-toolbar__road-height');
  roadHeightControls.setAttribute('role', 'group');
  roadHeightControls.setAttribute('aria-label', 'Road elevation');
  const roadHeightField = element('label', 'road-toolbar__sculpt-height', 'Road height');
  const roadHeightSelect = element('select', 'city-library-select');
  const autoHeight = element('option', '', 'Auto · Ground');
  autoHeight.value = 'auto';
  roadHeightSelect.append(autoHeight);
  for (let step = 0; isElevation(step); step++) {
    const option = element('option', '', `Step ${step} · ${metres(step * HEIGHT_STEP)} m`);
    option.value = String(step);
    roadHeightSelect.append(option);
  }
  roadHeightField.append(roadHeightSelect);
  const heightButtons = element('div', 'road-toolbar__height-buttons');
  const stepButtons = [-4, -1, 1, 4].map((delta) => {
    const label = delta < 0 ? `−${-delta}` : `+${delta}`;
    const control = button('road-toolbar__action', label);
    control.setAttribute('aria-label', `${delta < 0 ? 'Lower' : 'Raise'} road height by ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'step' : 'steps'}`);
    control.addEventListener('click', () => {
      setRoadHeight(Math.min(20, Math.max(0, (roadStep ?? 0) + delta)), roadRise);
    }, listenerOptions);
    heightButtons.append(control);
    return { delta, control };
  });
  roadHeightSelect.addEventListener('change', () => {
    setRoadHeight(roadHeightSelect.value === 'auto' ? null : Number(roadHeightSelect.value), roadRise);
  }, listenerOptions);

  const roadGrades = element('div', 'road-toolbar__road-grades');
  roadGrades.setAttribute('role', 'group');
  roadGrades.setAttribute('aria-label', 'Road profile');
  const gradeButtons = [0, 1, 2, 3].map((rise) => {
    const control = button('road-toolbar__action road-toolbar__grade-button');
    const diagram = element('span', 'road-toolbar__grade-diagram');
    diagram.style.setProperty('--grade-angle', `${-11 * rise}deg`);
    diagram.setAttribute('aria-hidden', 'true');
    control.append(diagram, rise === 0 ? 'Flat' : `+${rise}`);
    control.setAttribute('aria-label', rise === 0 ? 'Flat' : `Ramp up ${rise} ${rise === 1 ? 'step' : 'steps'}`);
    control.addEventListener('click', () => setRoadHeight(roadStep, rise), listenerOptions);
    roadGrades.append(control);
    return control;
  });
  const uphillField = element('label', 'road-toolbar__sculpt-height', 'Uphill exit');
  const uphillSelect = element('select', 'city-library-select');
  uphillSelect.addEventListener('change', () => {
    if (disabled || interactionBlocked() || roadStep === null) return;
    uphillBendExit = uphillSelect.selectedIndex;
    setRoadHeight(roadStep, roadRise);
  }, listenerOptions);
  uphillField.append(uphillSelect);
  const roadExit = element('span', 'road-toolbar__road-exit');
  roadExit.setAttribute('role', 'status');
  roadHeightControls.append(roadHeightField, heightButtons, roadGrades, uphillField, roadExit);
  top.append(header, actions, searchRow, categoryBar, roadHeightControls);

  function setRoadHeight(step: number | null, rise: number): void {
    if (disabled || interactionBlocked()) return;
    roadStep = step;
    roadRise = step !== null && isElevation(step + rise) ? rise : 0;
    syncRoadHeight();
    options.onRoadHeightChange?.(roadStep, roadRise, uphillBendExit);
  }

  function syncRoadHeight(): void {
    const piece = selectedTool !== null && isPieceTool(selectedTool)
      ? pieces.find(({ id }) => id === selectedTool)
      : undefined;
    roadHeightControls.hidden = selectedTool !== null && !isEraseTool(selectedTool) &&
      !isMarkerTool(selectedTool) && piece?.drivable !== true;
    roadHeightSelect.value = roadStep === null ? 'auto' : String(roadStep);
    roadHeightSelect.disabled = disabled;
    for (const { delta, control } of stepButtons) {
      const current = roadStep ?? 0;
      control.disabled = disabled || (delta < 0 ? current === 0 : !isElevation(current + 1));
    }
    const bend = isLargeBend(piece);
    roadGrades.hidden = piece?.roadShape !== 'straight' && !bend;
    for (const [rise, control] of gradeButtons.entries()) {
      control.disabled = disabled || roadStep === null || !isElevation(roadStep + rise);
      control.setAttribute('aria-pressed', String(roadStep !== null && roadRise === rise));
    }
    uphillField.hidden = !bend;
    uphillSelect.disabled = disabled || roadStep === null;
    if (bend && piece) {
      const openings = getPlacedRoadOpenings({ x: 0, z: 0, rotation, pieceId: piece.id });
      uphillSelect.replaceChildren(...openings.map(({ direction }) => element('option', '', direction)));
      uphillSelect.selectedIndex = uphillBendExit;
    }
    const exitStep = roadStep === null ? null : roadStep + (roadGrades.hidden ? 0 : roadRise);
    roadExit.textContent = piece?.drivable && exitStep !== null ? `Exit step ${exitStep}` : '';
  }

  const body = element('div', 'road-toolbar__body');
  const noMatches = element('p', 'road-toolbar__empty', 'No matching pieces or markers.');
  noMatches.setAttribute('role', 'status');
  body.append(noMatches);

  const shapeField = element('label', 'road-toolbar__shapes city-library-field__label', 'Road shape');
  const shapeSelect = element('select', 'city-library-select');
  shapeField.append(' ', shapeSelect);
  shapeSelect.addEventListener('change', () => {
    if (interactionBlocked()) return;
    shape = shapeSelect.value as typeof shape;
    syncFilter();
  }, listenerOptions);
  function addShape(id: RoadShape | 'all', label: string): void {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    shapeSelect.append(option);
  }
  const toolButtons = new Map<PlacementTool, HTMLButtonElement>();
  type Choice = { button: HTMLButtonElement; label: string };
  const sections: Array<{
    id: Exclude<PaletteCategoryId, 'all'>;
    node: HTMLElement;
    count: HTMLElement;
    choices: Choice[];
  }> = [];
  const roadGroups: Array<{ node: HTMLElement; id: RoadShape }> = [];
  const thumbnailPieces = new Map<Element, RoadBlockPieceId>();
  // Render only cards that enter view, not the entire (mostly offscreen) catalog.
  const observer = options.renderThumbnail ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRatio < THUMBNAIL_VISIBILITY_THRESHOLD ||
          !entry.intersectionRect.width || !entry.intersectionRect.height) continue;
      const target = entry.target as HTMLElement;
      const pieceId = thumbnailPieces.get(target);
      if (!pieceId) continue;
      const isCurrent = () => !disposed && toolbar.contains(target) && target.isConnected;
      const isVisible = () => isCurrent() && toolbar.parentElement !== null &&
        isThumbnailInView(target, toolbar.parentElement, THUMBNAIL_VISIBILITY_THRESHOLD);
      if (!isVisible()) continue;
      observer?.unobserve(target);
      thumbnailPieces.delete(target);
      void options.renderThumbnail!(pieceId, isVisible).then((src) => {
        if (!isCurrent()) return;
        if (!src) {
          // Canceled offscreen cards can request again on re-entry.
          thumbnailPieces.set(target, pieceId);
          observer?.observe(target);
          return;
        }
        const image = document.createElement('img');
        image.alt = '';
        image.src = src;
        target.dataset.state = 'ready';
        target.replaceChildren(image);
      }, () => {
        if (isCurrent()) target.dataset.state = 'unavailable';
      });
    }
  }, { threshold: THUMBNAIL_VISIBILITY_THRESHOLD }) : undefined;

  function bindTool(tool: PlacementTool, node: HTMLButtonElement): void {
    toolButtons.set(tool, node);
    node.addEventListener('click', () => {
      if (disabled || interactionBlocked()) return;
      selectedTool = !fromRoadStrip && selectedTool === tool ? null : tool;
      fromRoadStrip = false;
      syncSelection();
      options.onSelectTool(selectedTool);
      if (selectedTool !== null && isTerrainSculptTool(selectedTool)) {
        sculptControls.parentElement?.scrollIntoView({ block: 'nearest' });
      }
    }, listenerOptions);
  }
  bindTool('erase', erase);

  function addChoice(list: HTMLElement, choices: Choice[], id: PlacementTool, label: string, palette: PaletteCategoryId): void {
    const marker = isMarkerTool(id);
    const node = button(`road-piece-button${marker ? ' road-piece-button--marker' : ''}`);
    if (marker) {
      node.dataset.testid = `marker-option-${id}`;
      const icon = element('span', `road-toolbar__marker-icon road-toolbar__marker-icon--${id}`, MARKER_TOOL_ICONS[id]);
      icon.setAttribute('aria-hidden', 'true');
      node.append(icon);
    } else if (isTerrainSculptTool(id)) {
      node.dataset.testid = `sculpt-option-${id}`;
      const icon = element('span', 'tool-thumbnail road-toolbar__sculpt-icon');
      icon.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 20 20');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', SCULPT_TOOL_PATHS[id]);
      svg.append(path);
      icon.append(svg);
      node.append(icon);
    } else if (isPieceTool(id)) {
      node.dataset.testid = 'road-piece-option';
      node.dataset.pieceId = id;
      node.dataset.pieceCategory = palette;
      const preview = element('span', 'tool-thumbnail');
      preview.dataset.state = observer ? 'loading' : 'unavailable';
      preview.setAttribute('aria-hidden', 'true');
      if (observer) {
        thumbnailPieces.set(preview, id);
        observer.observe(preview);
      }
      node.append(preview);
    }
    node.append(element('span', 'road-piece-button__label', label));
    list.append(node);
    bindTool(id, node);
    choices.push({ button: node, label: label.toLowerCase() });
  }

  function addRoadGroup(host: HTMLElement, name: string): HTMLElement {
    const group = element('div', 'road-toolbar__road-group');
    group.append(element('h3', 'road-toolbar__road-group-title', name));
    host.append(group);
    return group;
  }

  for (const [id, , name] of CATEGORIES) {
    const node = element('section', 'road-toolbar__section');
    node.dataset.testid = `palette-section-${id}`;
    node.dataset.category = id;
    const heading = element('h2', 'road-toolbar__section-title', name);
    heading.id = `palette-section-${id}-${options.idSuffix}`;
    node.setAttribute('aria-labelledby', heading.id);
    const sectionHeader = element('div', 'road-toolbar__section-header');
    const count = element('span', 'road-toolbar__section-count');
    sectionHeader.append(heading, count);
    node.append(sectionHeader);
    const choices: Choice[] = [];
    const categoryPieces = pieces.filter((piece) => piece.category === id && piece.id !== 'terrain-grass');
    const addPieces = (host: HTMLElement, variants: readonly RoadBlockPieceDefinition[]): void => {
      const list = element('div', 'road-toolbar__list');
      for (const piece of variants) addChoice(list, choices, piece.id, palettePieceLabel(piece), id);
      host.append(list);
    };
    if (id === 'marker') {
      const list = element('div', 'road-toolbar__list road-toolbar__markers');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Race markers');
      for (const marker of Object.keys(MARKER_TOOL_LABELS) as RaceMarkerType[]) {
        addChoice(list, choices, marker, MARKER_TOOL_LABELS[marker], id);
      }
      node.append(list);
    } else if (id === 'scenery') {
      const tools = element('div', 'road-toolbar__terrain-editing');
      const list = element('div', 'road-toolbar__list road-toolbar__terrain-tools');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Terrain tools');
      for (const tool of Object.keys(TERRAIN_SCULPT_TOOL_LABELS) as TerrainSculptTool[]) {
        addChoice(list, choices, tool, TERRAIN_SCULPT_TOOL_LABELS[tool], id);
      }
      tools.append(list, sculptControls);
      node.append(tools);
      addPieces(node, categoryPieces);
    } else if (categoryPieces.length === 0) {
      node.append(element('p', 'road-toolbar__empty', `No ${id} pieces available.`));
    } else if (id === 'road') {
      addShape('all', 'All shapes');
      sectionHeader.insertBefore(shapeField, count);
      for (const [family, label] of ROAD_SHAPES) {
        const variants = roadPalettePieces(categoryPieces.filter((piece) => roadShape(piece) === family));
        if (!variants.length) continue;
        addShape(family, label);
        const group = addRoadGroup(node, label);
        roadGroups.push({ node: group, id: family });
        addPieces(group, variants);
      }
    } else {
      addPieces(node, categoryPieces);
    }
    sections.push({ id, node, count, choices });
    body.append(node);
  }

  function syncFilter(): void {
    const query = search.value.toLowerCase();
    clear.hidden = query === '';
    shapeField.hidden = query !== '';
    shapeSelect.value = shape;
    toolbar.dataset.activeCategory = category;
    for (const [id, chip] of categoryButtons) {
      chip.setAttribute('aria-pressed', String(category === id));
      chip.dataset.active = String(category === id);
    }
    let visibleMatches = 0;
    for (const section of sections) {
      const inCategory = category === 'all' || category === section.id;
      let matches = 0;
      for (const choice of section.choices) {
        choice.button.hidden = !choice.label.includes(query);
        if (!choice.button.hidden) matches++;
      }
      section.node.hidden = !inCategory || (query !== '' && matches === 0);
      section.count.textContent = String(section.id === 'road' && query === '' && shape !== 'all'
        ? roadGroups.find((group) => group.id === shape)?.node.querySelectorAll('.road-piece-button').length ?? 0
        : matches);
      if (inCategory) visibleMatches += matches;
    }
    for (const { id, node } of roadGroups) {
      node.hidden = query === '' ? shape !== 'all' && shape !== id : !node.querySelector('.road-piece-button:not([hidden])');
    }
    noMatches.hidden = query === '' || visibleMatches !== 0;
  }

  function syncRotation(): void {
    toolbar.dataset.rotation = String(rotation);
    toolbar.style.setProperty('--piece-rotation', `${rotation}deg`);
    readout.textContent = `${rotation}°`;
    rotate.setAttribute('aria-label', `Rotate 90° clockwise (R), current ${rotation}°`);
  }

  function syncSelection(): void {
    toolbar.dataset.selectedPiece = selectedTool !== null && isPieceTool(selectedTool) ? selectedTool : '';
    toolbar.dataset.selectedTool = selectedTool ?? '';
    for (const [tool, node] of toolButtons) {
      const selected = !fromRoadStrip && selectedTool === tool;
      node.setAttribute('aria-pressed', String(selected));
      node.dataset.selected = String(selected);
      node.disabled = disabled;
    }
    const sculpting = selectedTool !== null && isTerrainSculptTool(selectedTool);
    const terrainTool = selectedTool !== null && (isSculptTool(selectedTool) || isPaintTool(selectedTool) || isSceneryTool(selectedTool));
    rotate.disabled = disabled || terrainTool;
    readout.hidden = terrainTool;
    sculptControls.hidden = !sculpting;
    heightField.hidden = selectedTool !== 'flatten';
    heightSelect.disabled = disabled;
    deselect.disabled = disabled || selectedTool === null;
    syncRoadHeight();
  }

  function onSearch(): void {
    if (interactionBlocked()) return;
    // Search applies to the whole active category, not just the browsed road shape.
    shape = 'all';
    syncFilter();
  }
  search.addEventListener('input', onSearch, listenerOptions);
  clear.addEventListener('click', () => {
    if (interactionBlocked()) return;
    search.value = '';
    search.focus();
    onSearch();
  }, listenerOptions);
  focusStage.addEventListener('click', () => { if (!interactionBlocked()) options.onFocusStage(); }, listenerOptions);
  rotate.addEventListener('click', (event) => {
    if (rotate.disabled || rotate.closest('[inert]') !== null) return;
    options.onRotate?.(event.shiftKey ? -1 : 1);
  }, listenerOptions);
  undo.addEventListener('click', () => { if (!undo.disabled && !interactionBlocked()) options.onUndo?.(); }, listenerOptions);
  redo.addEventListener('click', () => { if (!redo.disabled && !interactionBlocked()) options.onRedo?.(); }, listenerOptions);
  deselect.addEventListener('click', () => {
    if (disabled || interactionBlocked() || selectedTool === null) return;
    selectedTool = null;
    fromRoadStrip = false;
    syncSelection();
    options.onSelectTool(null);
  }, listenerOptions);

  syncRotation();
  syncFilter();
  syncSelection();
  toolbar.append(top, body);
  return {
    element: toolbar,
    rotateButton: rotate,
    setSelectedTool(tool, nextFromRoadStrip = false) {
      if (selectedTool === tool && fromRoadStrip === nextFromRoadStrip) return;
      selectedTool = tool;
      fromRoadStrip = nextFromRoadStrip;
      syncSelection();
    },
    setRotation(nextRotation) { rotation = nextRotation; syncRotation(); syncRoadHeight(); },
    setDisabled(nextDisabled) { disabled = nextDisabled; syncSelection(); },
    setHistoryAvailable(canUndo, canRedo) { undo.disabled = !canUndo; redo.disabled = !canRedo; },
    setStageFocusAvailable(available) { focusStage.disabled = !available; },
    dispose() {
      disposed = true;
      listeners.abort();
      observer?.disconnect();
      thumbnailPieces.clear();
    },
  };
}
