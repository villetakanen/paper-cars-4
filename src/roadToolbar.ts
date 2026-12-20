import {
  DEFAULT_BLOCK_ROTATION,
  ROAD_BLOCK_PIECES,
  type BlockRotation,
  type RaceMarkerType,
  type RoadBlockPieceDefinition,
  type RoadBlockPieceId,
} from './city/index.js';

export type PlacementTool = RoadBlockPieceId | RaceMarkerType | 'erase';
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
  ['dirt', 'Dirt roads'], ['other', 'Other roads'],
] as const;
type RoadShape = (typeof ROAD_SHAPES)[number][0];

const ROAD_VERGES = [
  ['pavement', 'Pavement verge'], ['grass', 'Grass verge'], ['none', 'No verge'],
] as const;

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

export function isPieceTool(tool: PlacementTool): tool is RoadBlockPieceId {
  return !isMarkerTool(tool) && !isEraseTool(tool);
}

export interface RoadPiecesToolbarOptions {
  readonly idSuffix: string;
  readonly pieces?: readonly RoadBlockPieceDefinition[];
  readonly initialRotation?: BlockRotation;
  readonly onSelectTool: (tool: PlacementTool | null) => void;
  readonly onRotate?: () => void;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onFocusStage: () => void;
  /** Resolves undefined when the queued card is no longer visible; rejects on render failure. */
  readonly renderThumbnail?: (pieceId: RoadBlockPieceId, isVisible: () => boolean) => Promise<string | undefined>;
}

export interface RoadPiecesToolbarHandle {
  readonly element: HTMLElement;
  setSelectedTool(tool: PlacementTool | null): void;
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
  const rotate = button('road-toolbar__action road-toolbar__rotate', 'Rotate');
  rotate.dataset.testid = 'rotate-piece-button';
  const key = element('kbd', 'road-toolbar__kbd', 'R');
  key.setAttribute('aria-hidden', 'true');
  rotate.append(key);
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
  actions.append(rotate, erase, deselect, undo, redo);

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
  top.append(header, actions, searchRow, categoryBar);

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
  const vergeGroups: HTMLElement[] = [];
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
      selectedTool = selectedTool === tool ? null : tool;
      syncSelection();
      options.onSelectTool(selectedTool);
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

  function addRoadGroup(host: HTMLElement, name: string, tag: 'h3' | 'h4'): HTMLElement {
    const group = element('div', 'road-toolbar__road-group');
    group.append(element(tag, 'road-toolbar__road-group-title', name));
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
    const categoryPieces = pieces.filter((piece) => piece.category === id);
    const addPieces = (host: HTMLElement, variants: readonly RoadBlockPieceDefinition[]): void => {
      const list = element('div', 'road-toolbar__list');
      for (const piece of variants) addChoice(list, choices, piece.id, piece.label, id);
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
    } else if (categoryPieces.length === 0) {
      node.append(element('p', 'road-toolbar__empty', `No ${id} pieces available.`));
    } else if (id === 'road') {
      addShape('all', 'All shapes');
      sectionHeader.insertBefore(shapeField, count);
      for (const [family, label] of ROAD_SHAPES) {
        const variants = categoryPieces.filter((piece) => roadShape(piece) === family);
        if (!variants.length) continue;
        addShape(family, label);
        const group = addRoadGroup(node, label, 'h3');
        roadGroups.push({ node: group, id: family });
        const ungrouped = new Set(variants);
        if (family !== 'dirt' && family !== 'underpass') {
          for (const [verge, vergeLabel] of ROAD_VERGES) {
            const matches = variants.filter((piece) => piece.verge === verge);
            if (!matches.length) continue;
            const subgroup = addRoadGroup(group, vergeLabel, 'h4');
            addPieces(subgroup, matches);
            vergeGroups.push(subgroup);
            for (const piece of matches) ungrouped.delete(piece);
          }
        }
        if (ungrouped.size) addPieces(group, [...ungrouped]);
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
    for (const group of vergeGroups) group.hidden = !group.querySelector('.road-piece-button:not([hidden])');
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
      node.setAttribute('aria-pressed', String(selectedTool === tool));
      node.dataset.selected = String(selectedTool === tool);
      node.disabled = disabled;
    }
    rotate.disabled = disabled;
    deselect.disabled = disabled || selectedTool === null;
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
  rotate.addEventListener('click', () => { if (!disabled && !interactionBlocked()) options.onRotate?.(); }, listenerOptions);
  undo.addEventListener('click', () => { if (!undo.disabled && !interactionBlocked()) options.onUndo?.(); }, listenerOptions);
  redo.addEventListener('click', () => { if (!redo.disabled && !interactionBlocked()) options.onRedo?.(); }, listenerOptions);
  deselect.addEventListener('click', () => {
    if (disabled || interactionBlocked() || selectedTool === null) return;
    selectedTool = null;
    syncSelection();
    options.onSelectTool(null);
  }, listenerOptions);

  syncRotation();
  syncFilter();
  syncSelection();
  toolbar.append(top, body);
  return {
    element: toolbar,
    setSelectedTool(tool) { selectedTool = tool; syncSelection(); },
    setRotation(nextRotation) { rotation = nextRotation; syncRotation(); },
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
