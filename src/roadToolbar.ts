import {
  DEFAULT_BLOCK_ROTATION,
  ROAD_BLOCK_PIECES,
  type BlockRotation,
  type CardinalDirection,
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

interface CategoryMeta {
  readonly id: Exclude<PaletteCategoryId, 'all'>;
  readonly chipLabel: string;
  readonly sectionTitle: string;
  readonly emptyMessage: string;
}

const PALETTE_CATEGORIES: readonly CategoryMeta[] = [
  {
    id: 'road',
    chipLabel: 'Roads',
    sectionTitle: 'Roads',
    emptyMessage: 'No road pieces available.',
  },
  {
    id: 'building',
    chipLabel: 'Buildings',
    sectionTitle: 'Buildings',
    emptyMessage: 'No building pieces in catalog yet.',
  },
  {
    id: 'scenery',
    chipLabel: 'Scenery',
    sectionTitle: 'Autumn Scenery & Terrain',
    emptyMessage: 'No scenery pieces available.',
  },
  {
    id: 'marker',
    chipLabel: 'Markers',
    sectionTitle: 'Race Markers',
    emptyMessage: 'No race markers available.',
  },
];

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
  readonly onFocusStage: () => void;
}

export interface RoadPiecesToolbarHandle {
  readonly element: HTMLElement;
  setSelectedTool(tool: PlacementTool | null): void;
  setRotation(rotation: BlockRotation): void;
  setDisabled(disabled: boolean): void;
  setStageFocusAvailable(available: boolean): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
  return el;
}

function createRotateIcon(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-toolbar__action-icon',
    viewBox: '0 0 20 20',
    width: '15',
    height: '15',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    createSvgElement('path', {
      d: 'M15.5 10a5.5 5.5 0 1 1-1.6-3.9',
    }),
    createSvgElement('polyline', {
      points: '15.5 3.5 15.5 7 12 7',
    }),
  );
  return svg;
}

function createEraseIcon(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-toolbar__action-icon',
    viewBox: '0 0 20 20',
    width: '15',
    height: '15',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    createSvgElement('path', {
      d: 'M11.6 4.1 16.4 8.9a1.4 1.4 0 0 1 0 2l-4.7 4.7H7.2l-3.6-3.6a1.4 1.4 0 0 1 0-2l6-5.9a1.4 1.4 0 0 1 2 0Z',
    }),
    createSvgElement('path', {
      d: 'M8.2 7.5 13 12.3',
    }),
    createSvgElement('path', {
      d: 'M11.2 15.6H16.8',
    }),
  );
  return svg;
}

function resolvePieceCategory(piece: RoadBlockPieceDefinition): 'road' | 'building' | 'scenery' {
  const raw = piece.category as string;
  if (raw === 'road' || raw === 'building' || raw === 'scenery') {
    return raw;
  }
  return piece.drivable ? 'road' : 'scenery';
}

function createBuildingPreviewIcon(piece: RoadBlockPieceDefinition): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-piece-button__icon road-piece-button__icon--rotatable',
    viewBox: '0 0 24 24',
    width: '22',
    height: '22',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const id = piece.id.toLowerCase();
  const roofFill = id.includes('sky') || id.includes('tower') || id.includes('office')
    ? '#64748b'
    : id.includes('shop') || id.includes('cafe') || id.includes('market') || id.includes('commercial')
      ? '#c26d4a'
      : id.includes('house') || id.includes('home') || id.includes('cottage')
        ? '#b85d3b'
        : '#a9714b';

  // Paved lot base
  svg.append(
    createSvgElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '21',
      height: '21',
      rx: '3',
      fill: '#cfc5b4',
    }),
  );
  // Building footprint shadow
  svg.append(
    createSvgElement('rect', {
      x: '5',
      y: '5',
      width: '14.5',
      height: '14.5',
      rx: '2',
      fill: '#475569',
    }),
  );
  // Roof surface
  svg.append(
    createSvgElement('rect', {
      x: '4.5',
      y: '4.5',
      width: '13.5',
      height: '13.5',
      rx: '1.8',
      fill: roofFill,
      stroke: '#2b2520',
      'stroke-width': '1.2',
    }),
  );
  // Rooftop accent / front orientation notch (top edge = North)
  svg.append(
    createSvgElement('rect', {
      x: '7.5',
      y: '7',
      width: '7.5',
      height: '3.2',
      rx: '0.8',
      fill: 'rgba(255,255,255,0.34)',
    }),
    createSvgElement('rect', {
      x: '9.5',
      y: '18',
      width: '4',
      height: '2.2',
      rx: '0.6',
      fill: '#334155',
    }),
  );
  // Outer border
  svg.append(
    createSvgElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '21',
      height: '21',
      rx: '3',
      fill: 'none',
      stroke: '#2b2520',
      'stroke-width': '1.5',
    }),
  );
  return svg;
}

function createSceneryPreviewIcon(piece: RoadBlockPieceDefinition): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-piece-button__icon road-piece-button__icon--rotatable',
    viewBox: '0 0 24 24',
    width: '22',
    height: '22',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const id = piece.id.toLowerCase();
  const isFoliage =
    id.includes('tree') ||
    id.includes('autumn') ||
    id.includes('foliage') ||
    id.includes('bush') ||
    id.includes('park') ||
    id.includes('maple') ||
    id.includes('oak') ||
    id.includes('pine') ||
    id.includes('birch') ||
    id.includes('forest') ||
    id.includes('grove');
  const isSand = id.includes('sand') || id.includes('plaza') || id.includes('desert');
  const isRaised = id.includes('block') || id.includes('terrace') || id.includes('hill');

  const baseFill = isSand ? '#d8be92' : '#7ba45a';
  svg.append(
    createSvgElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '21',
      height: '21',
      rx: '3',
      fill: baseFill,
    }),
  );

  if (isFoliage) {
    // Warm autumn canopy clusters
    svg.append(
      createSvgElement('circle', {
        cx: '9.5',
        cy: '10.5',
        r: '5',
        fill: '#d97706',
        stroke: '#2b2520',
        'stroke-width': '1.1',
      }),
      createSvgElement('circle', {
        cx: '15',
        cy: '13.5',
        r: '4.2',
        fill: '#c2410c',
        stroke: '#2b2520',
        'stroke-width': '1.1',
      }),
      createSvgElement('circle', {
        cx: '12.5',
        cy: '8.5',
        r: '3',
        fill: '#f59e0b',
      }),
    );
  } else if (isRaised) {
    svg.append(
      createSvgElement('rect', {
        x: '4.5',
        y: '4.5',
        width: '15',
        height: '15',
        rx: '2',
        fill: isSand ? '#e7d3ad' : '#94bd6d',
        stroke: '#2b2520',
        'stroke-width': '1.2',
      }),
    );
  } else {
    // Subtle park lawn texture accents
    svg.append(
      createSvgElement('circle', { cx: '8', cy: '9', r: '1.5', fill: '#94bd6d' }),
      createSvgElement('circle', { cx: '15.5', cy: '14.5', r: '1.8', fill: '#94bd6d' }),
      createSvgElement('circle', { cx: '14.5', cy: '8', r: '1.1', fill: '#d97706' }),
    );
  }

  svg.append(
    createSvgElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '21',
      height: '21',
      rx: '3',
      fill: 'none',
      stroke: '#2b2520',
      'stroke-width': '1.5',
    }),
  );

  return svg;
}

const ROAD_SHAPE_GROUPS = [
  ['straight', 'Straights'],
  ['corner', 'Corners'],
  ['junction', 'Junctions'],
  ['crossing', 'Crossings'],
  ['pedestrian', 'Pedestrian crossings'],
  ['parking', 'Parking'],
  ['narrow', 'Narrow roads'],
  ['transition', 'Transitions'],
  ['end', 'Ends'],
  ['open', 'Open edges'],
  ['roundabout', 'Roundabouts'],
  ['underpass', 'Underpass'],
] as const;

const ROAD_VERGE_GROUPS = [
  ['pavement', 'Pavement verge'],
  ['grass', 'Grass verge'],
  ['none', 'No verge'],
] as const;

function getRoadShapeFamily(shape: RoadBlockPieceDefinition['roadShape']): string | undefined {
  const family = shape?.split('-')[0];
  return family === 'parkings' ? 'parking' : family;
}

function appendRoadGroups(
  parent: HTMLElement,
  pieces: readonly RoadBlockPieceDefinition[],
  appendChoice: (piece: RoadBlockPieceDefinition, list: HTMLElement) => void,
): HTMLElement[] {
  const groups: HTMLElement[] = [];
  const remaining = new Set(pieces);
  function addGroup(host: HTMLElement, label: string, level: 'h3' | 'h4'): HTMLElement {
    const group = document.createElement('div');
    group.className = 'road-toolbar__road-group';
    const heading = document.createElement(level);
    heading.className = 'road-toolbar__road-group-title';
    heading.textContent = label;
    group.append(heading);
    host.append(group);
    groups.push(group);
    return group;
  }
  function addChoices(host: HTMLElement, variants: readonly RoadBlockPieceDefinition[]): void {
    const list = document.createElement('div');
    list.className = 'road-toolbar__list';
    host.append(list);
    for (const piece of variants) {
      appendChoice(piece, list);
      remaining.delete(piece);
    }
  }

  const asphalt = pieces.filter((piece) => piece.surface !== 'dirt');
  for (const [family, name] of ROAD_SHAPE_GROUPS) {
    const variants = asphalt.filter((piece) => getRoadShapeFamily(piece.roadShape) === family);
    if (!variants.length) continue;
    const group = addGroup(parent, name, 'h3');
    if (family !== 'underpass') {
      for (const [verge, label] of ROAD_VERGE_GROUPS) {
        const matching = variants.filter((piece) => piece.verge === verge);
        if (matching.length) addChoices(addGroup(group, label, 'h4'), matching);
      }
    }
    const unclassified = variants.filter((piece) => remaining.has(piece));
    if (unclassified.length) addChoices(group, unclassified);
  }
  const dirt = pieces.filter((piece) => piece.surface === 'dirt');
  if (dirt.length) addChoices(addGroup(parent, 'Dirt roads', 'h3'), dirt);
  if (remaining.size) addChoices(addGroup(parent, 'Other roads', 'h3'), [...remaining]);
  return groups;
}

function createRoadPreviewIcon(piece: RoadBlockPieceDefinition): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-piece-button__icon road-piece-button__icon--rotatable',
    viewBox: '0 0 24 24',
    width: '22',
    height: '22',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const isPark = piece.verge === 'grass';
  const isTransition = isPark && piece.roadShape === 'transition';
  const isTunnel = piece.roadShape === 'underpass';

  if (isTransition) {
    svg.append(
      createSvgElement('rect', {
        x: '1.5',
        y: '1.5',
        width: '21',
        height: '10.5',
        rx: '2',
        fill: '#7db062',
      }),
      createSvgElement('rect', {
        x: '1.5',
        y: '12',
        width: '21',
        height: '10.5',
        rx: '2',
        fill: '#cfc5b4',
      }),
    );
  } else {
    svg.append(
      createSvgElement('rect', {
        x: '1.5',
        y: '1.5',
        width: '21',
        height: '21',
        rx: '3',
        fill: isPark ? '#7db062' : isTunnel ? '#d8b384' : '#cfc5b4',
      }),
    );
  }

  // Draw road arms for each connected cardinal edge at default rotation = 0.
  const roadFill = piece.surface === 'dirt' ? '#c29870' : '#3f3f46';
  const armCoords: Record<CardinalDirection, { x: string; y: string; width: string; height: string }> = {
    north: { x: '8', y: '1.5', width: '8', height: '10.5' },
    south: { x: '8', y: '12', width: '8', height: '10.5' },
    west: { x: '1.5', y: '8', width: '10.5', height: '8' },
    east: { x: '12', y: '8', width: '10.5', height: '8' },
  };

  for (const dir of piece.connections) {
    const rect = armCoords[dir];
    svg.append(
      createSvgElement('rect', {
        ...rect,
        fill: roadFill,
      }),
    );
  }

  // Central hub connecting road channels
  if (piece.connections.length > 0) {
    svg.append(
      createSvgElement('rect', {
        x: '8',
        y: '8',
        width: '8',
        height: '8',
        fill: roadFill,
      }),
    );
  }

  // Piece-specific surface details
  if (piece.id === 'pavement-road-pedestrian') {
    for (const x of ['9', '11.4', '13.8']) {
      svg.append(
        createSvgElement('rect', {
          x,
          y: '10',
          width: '1.3',
          height: '4',
          fill: '#fafaf9',
        }),
      );
    }
  } else if (piece.id === 'pavement-road-parking') {
    svg.append(
      createSvgElement('rect', {
        x: '16',
        y: '7.5',
        width: '2.8',
        height: '9',
        rx: '0.8',
        fill: '#52525b',
      }),
    );
  } else if (piece.id === 'pavement-road-parkings') {
    svg.append(
      createSvgElement('rect', {
        x: '5.2',
        y: '7.5',
        width: '2.8',
        height: '9',
        rx: '0.8',
        fill: '#52525b',
      }),
      createSvgElement('rect', {
        x: '16',
        y: '7.5',
        width: '2.8',
        height: '9',
        rx: '0.8',
        fill: '#52525b',
      }),
    );
  } else if (isTunnel) {
    svg.append(
      createSvgElement('rect', {
        x: '6.5',
        y: '4.5',
        width: '11',
        height: '15',
        rx: '1.5',
        fill: '#b78953',
        stroke: '#2b2520',
        'stroke-width': '1.2',
      }),
    );
  }

  // Crisp outer tile border
  svg.append(
    createSvgElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '21',
      height: '21',
      rx: '3',
      fill: 'none',
      stroke: '#2b2520',
      'stroke-width': '1.5',
    }),
  );

  return svg;
}

function createPiecePreviewIcon(piece: RoadBlockPieceDefinition): SVGSVGElement {
  const category = resolvePieceCategory(piece);
  if (category === 'building') {
    return createBuildingPreviewIcon(piece);
  }
  if (category === 'scenery') {
    return createSceneryPreviewIcon(piece);
  }
  return createRoadPreviewIcon(piece);
}

/**
 * Docked Material-style Build Palette side sheet.
 * Exposes Roads, Buildings, Autumn Scenery & Terrain, Race Markers, Rotate, and Erase
 * without owning headless city state.
 */
export function createRoadPiecesToolbar(
  options: RoadPiecesToolbarOptions,
): RoadPiecesToolbarHandle {
  const pieces = options.pieces ?? ROAD_BLOCK_PIECES;
  let currentRotation: BlockRotation = options.initialRotation ?? DEFAULT_BLOCK_ROTATION;
  let activeCategory: PaletteCategoryId = 'all';
  let selectedTool: PlacementTool | null = null;
  let isDisabled = false;
  let disposed = false;

  const toolbarEl = document.createElement('div');
  toolbarEl.className = 'road-toolbar';
  toolbarEl.dataset.testid = 'road-pieces-toolbar';
  toolbarEl.dataset.selectedPiece = '';
  toolbarEl.dataset.selectedTool = '';
  toolbarEl.dataset.rotation = String(currentRotation);
  toolbarEl.dataset.activeCategory = activeCategory;
  toolbarEl.style.setProperty('--piece-rotation', `${currentRotation}deg`);
  toolbarEl.setAttribute('role', 'toolbar');
  toolbarEl.setAttribute('aria-label', 'Road pieces');

  // Sticky top chrome: title, editing actions, search, and category filter chips
  const topEl = document.createElement('div');
  topEl.className = 'road-toolbar__top';

  const headerRowEl = document.createElement('div');
  headerRowEl.className = 'road-toolbar__header';

  const labelEl = document.createElement('span');
  labelEl.id = `road-pieces-label-${options.idSuffix}`;
  labelEl.className = 'road-toolbar__label';
  labelEl.textContent = 'Build Palette';

  const rotationReadoutEl = document.createElement('span');
  rotationReadoutEl.className = 'road-toolbar__rotation-pill';
  rotationReadoutEl.dataset.testid = 'rotation-readout';
  rotationReadoutEl.setAttribute('aria-hidden', 'true');
  rotationReadoutEl.textContent = `${currentRotation}°`;

  headerRowEl.append(labelEl, rotationReadoutEl);

  // Action row: Rotate (R), Erase, Deselect
  const actionsRowEl = document.createElement('div');
  actionsRowEl.className = 'road-toolbar__actions';

  const rotateButtonEl = document.createElement('button');
  rotateButtonEl.type = 'button';
  rotateButtonEl.className = 'road-toolbar__action road-toolbar__rotate';
  rotateButtonEl.dataset.testid = 'rotate-piece-button';
  const rotateLabelEl = document.createElement('span');
  rotateLabelEl.textContent = 'Rotate';
  const rotateKeyEl = document.createElement('kbd');
  rotateKeyEl.className = 'road-toolbar__kbd';
  rotateKeyEl.setAttribute('aria-hidden', 'true');
  rotateKeyEl.textContent = 'R';
  rotateButtonEl.append(createRotateIcon(), rotateLabelEl, rotateKeyEl);

  const eraseButtonEl = document.createElement('button');
  eraseButtonEl.type = 'button';
  eraseButtonEl.className = 'road-toolbar__action road-toolbar__erase';
  eraseButtonEl.dataset.testid = 'erase-tool-button';
  eraseButtonEl.setAttribute('aria-pressed', 'false');
  eraseButtonEl.dataset.selected = 'false';
  const eraseLabelEl = document.createElement('span');
  eraseLabelEl.textContent = 'Erase';
  eraseButtonEl.append(createEraseIcon(), eraseLabelEl);

  const deselectButtonEl = document.createElement('button');
  deselectButtonEl.type = 'button';
  deselectButtonEl.className = 'road-toolbar__action road-toolbar__deselect';
  deselectButtonEl.dataset.testid = 'deselect-road-piece';
  deselectButtonEl.textContent = 'Deselect';
  deselectButtonEl.disabled = true;

  actionsRowEl.append(rotateButtonEl, eraseButtonEl, deselectButtonEl);

  const searchRowEl = document.createElement('div');
  searchRowEl.className = 'road-toolbar__search';

  const searchInputEl = document.createElement('input');
  searchInputEl.type = 'text';
  searchInputEl.className = 'road-toolbar__search-input';
  searchInputEl.placeholder = 'Search palette';
  searchInputEl.setAttribute('aria-label', 'Search palette');

  const clearSearchButtonEl = document.createElement('button');
  clearSearchButtonEl.type = 'button';
  clearSearchButtonEl.className = 'road-toolbar__action';
  clearSearchButtonEl.textContent = 'Clear';
  clearSearchButtonEl.setAttribute('aria-label', 'Clear search');

  const focusStageButtonEl = document.createElement('button');
  focusStageButtonEl.type = 'button';
  focusStageButtonEl.className = 'road-toolbar__action';
  focusStageButtonEl.textContent = 'Focus stage';
  focusStageButtonEl.disabled = true;

  searchRowEl.append(searchInputEl, clearSearchButtonEl, focusStageButtonEl);

  const noMatchesEl = document.createElement('p');
  noMatchesEl.className = 'road-toolbar__empty';
  noMatchesEl.setAttribute('role', 'status');
  noMatchesEl.textContent = 'No matching pieces or markers.';

  // Category filter chips: All, Roads, Buildings, Scenery, Markers
  const categoryBarEl = document.createElement('div');
  categoryBarEl.className = 'road-toolbar__categories';
  categoryBarEl.dataset.testid = 'palette-category-bar';
  categoryBarEl.setAttribute('role', 'group');
  categoryBarEl.setAttribute('aria-label', 'Palette categories');

  const categoryChipButtons = new Map<PaletteCategoryId, HTMLButtonElement>();
  const sectionByCategory = new Map<CategoryMeta['id'], {
    readonly element: HTMLElement;
    readonly countEl: HTMLElement;
    readonly roadGroups: readonly HTMLElement[];
    readonly choices: ReadonlyArray<{ button: HTMLButtonElement; searchLabel: string }>;
  }>();
  const buttonByTool = new Map<PlacementTool, HTMLButtonElement>();
  const cleanupListeners: Array<() => void> = [];

  function syncFilterDom(): void {
    const query = searchInputEl.value.toLowerCase();
    clearSearchButtonEl.hidden = query === '';
    toolbarEl.dataset.activeCategory = activeCategory;
    for (const [categoryId, chipButton] of categoryChipButtons) {
      const pressed = activeCategory === categoryId;
      chipButton.setAttribute('aria-pressed', String(pressed));
      chipButton.dataset.active = String(pressed);
    }

    let visibleMatches = 0;
    for (const [categoryId, { element, countEl, choices, roadGroups }] of sectionByCategory) {
      const inCategory = activeCategory === 'all' || activeCategory === categoryId;
      let matches = 0;
      for (const { button, searchLabel } of choices) {
        const matchesQuery = searchLabel.includes(query);
        button.hidden = !matchesQuery;
        if (matchesQuery) matches++;
      }
      for (const group of roadGroups) {
        group.hidden = !group.querySelector('.road-piece-button:not([hidden])');
      }
      countEl.textContent = String(matches);
      element.hidden = !inCategory || (query !== '' && matches === 0);
      if (inCategory) visibleMatches += matches;
    }
    noMatchesEl.hidden = query === '' || visibleMatches !== 0;
  }

  const onClearSearch = (): void => {
    searchInputEl.value = '';
    searchInputEl.focus();
    syncFilterDom();
  };
  searchInputEl.addEventListener('input', syncFilterDom);
  clearSearchButtonEl.addEventListener('click', onClearSearch);
  focusStageButtonEl.addEventListener('click', options.onFocusStage);
  cleanupListeners.push(
    () => searchInputEl.removeEventListener('input', syncFilterDom),
    () => clearSearchButtonEl.removeEventListener('click', onClearSearch),
    () => focusStageButtonEl.removeEventListener('click', options.onFocusStage),
  );

  function createCategoryChip(
    id: PaletteCategoryId,
    label: string,
    ariaLabel?: string,
  ): HTMLButtonElement {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'road-toolbar__category-chip';
    chip.dataset.testid = `category-chip-${id}`;
    chip.dataset.category = id;
    chip.textContent = label;
    if (ariaLabel) {
      chip.setAttribute('aria-label', ariaLabel);
    }
    chip.setAttribute('aria-pressed', String(activeCategory === id));
    chip.dataset.active = String(activeCategory === id);

    const onClick = (): void => {
      if (disposed) return;
      activeCategory = id !== 'all' && activeCategory === id ? 'all' : id;
      syncFilterDom();
    };
    chip.addEventListener('click', onClick);
    cleanupListeners.push(() => chip.removeEventListener('click', onClick));
    categoryChipButtons.set(id, chip);
    return chip;
  }

  categoryBarEl.append(createCategoryChip('all', 'All', 'All categories'));
  for (const cat of PALETTE_CATEGORIES) {
    categoryBarEl.append(
      createCategoryChip(
        cat.id,
        cat.chipLabel,
        cat.sectionTitle !== cat.chipLabel ? cat.sectionTitle : undefined,
      ),
    );
  }

  topEl.append(headerRowEl, actionsRowEl, searchRowEl, categoryBarEl);

  // Scrollable body with categorized sections
  const bodyEl = document.createElement('div');
  bodyEl.className = 'road-toolbar__body';
  bodyEl.append(noMatchesEl);

  function syncRotationDom(): void {
    toolbarEl.dataset.rotation = String(currentRotation);
    toolbarEl.style.setProperty('--piece-rotation', `${currentRotation}deg`);
    rotationReadoutEl.textContent = `${currentRotation}°`;
    rotateButtonEl.setAttribute(
      'aria-label',
      `Rotate 90° clockwise (R), current ${currentRotation}°`,
    );
  }

  function syncSelectionDom(): void {
    toolbarEl.dataset.selectedPiece =
      selectedTool !== null && isPieceTool(selectedTool) ? selectedTool : '';
    toolbarEl.dataset.selectedTool = selectedTool ?? '';

    for (const [tool, button] of buttonByTool) {
      const active = selectedTool === tool;
      button.setAttribute('aria-pressed', String(active));
      button.dataset.selected = String(active);
      button.disabled = isDisabled;
    }
    rotateButtonEl.disabled = isDisabled;
    deselectButtonEl.disabled = isDisabled || selectedTool === null;
  }

  function bindTool(tool: PlacementTool, button: HTMLButtonElement): void {
    buttonByTool.set(tool, button);
    const onClick = (): void => {
      if (disposed || isDisabled) return;
      selectedTool = selectedTool === tool ? null : tool;
      syncSelectionDom();
      options.onSelectTool(selectedTool);
    };
    button.addEventListener('click', onClick);
    cleanupListeners.push(() => button.removeEventListener('click', onClick));
  }

  bindTool('erase', eraseButtonEl);

  // Group catalog pieces by category
  const piecesByCategory: Record<'road' | 'building' | 'scenery', RoadBlockPieceDefinition[]> = {
    road: [],
    building: [],
    scenery: [],
  };
  for (const piece of pieces) {
    piecesByCategory[resolvePieceCategory(piece)].push(piece);
  }

  for (const cat of PALETTE_CATEGORIES) {
    const sectionEl = document.createElement('section');
    sectionEl.className = 'road-toolbar__section';
    sectionEl.dataset.testid = `palette-section-${cat.id}`;
    sectionEl.dataset.category = cat.id;

    const sectionTitleId = `palette-section-${cat.id}-${options.idSuffix}`;
    const sectionHeaderEl = document.createElement('div');
    sectionHeaderEl.className = 'road-toolbar__section-header';

    const titleEl = document.createElement('h2');
    titleEl.id = sectionTitleId;
    titleEl.className = 'road-toolbar__section-title';
    titleEl.textContent = cat.sectionTitle;

    const countEl = document.createElement('span');
    countEl.className = 'road-toolbar__section-count';

    sectionHeaderEl.append(titleEl, countEl);
    sectionEl.setAttribute('aria-labelledby', sectionTitleId);

    const listEl = document.createElement('div');
    listEl.className =
      cat.id === 'marker'
        ? 'road-toolbar__list road-toolbar__markers'
        : 'road-toolbar__list';

    const choices: Array<{ button: HTMLButtonElement; searchLabel: string }> = [];
    let roadGroups: HTMLElement[] = [];
    if (cat.id === 'marker') {
      listEl.setAttribute('role', 'group');
      listEl.setAttribute('aria-label', 'Race markers');
      const markerTypes = Object.keys(MARKER_TOOL_LABELS) as RaceMarkerType[];
      for (const tool of markerTypes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'road-piece-button road-piece-button--marker';
        button.dataset.testid = `marker-option-${tool}`;
        button.setAttribute('aria-pressed', 'false');
        button.dataset.selected = 'false';

        const icon = document.createElement('span');
        icon.className = `road-toolbar__marker-icon road-toolbar__marker-icon--${tool}`;
        icon.textContent = MARKER_TOOL_ICONS[tool];
        icon.setAttribute('aria-hidden', 'true');

        const textEl = document.createElement('span');
        textEl.className = 'road-piece-button__label';
        textEl.textContent = MARKER_TOOL_LABELS[tool];

        button.append(icon, textEl);
        listEl.append(button);
        bindTool(tool, button);
        choices.push({ button, searchLabel: MARKER_TOOL_LABELS[tool].toLowerCase() });
      }
      sectionEl.append(sectionHeaderEl, listEl);
    } else {
      const catPieces = piecesByCategory[cat.id];
      if (catPieces.length === 0) {
        const emptyEl = document.createElement('p');
        emptyEl.className = 'road-toolbar__empty';
        emptyEl.textContent = cat.emptyMessage;
        sectionEl.append(sectionHeaderEl, emptyEl);
      } else {
        const appendChoice = (piece: RoadBlockPieceDefinition, list: HTMLElement): void => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'road-piece-button';
          button.dataset.testid = 'road-piece-option';
          button.dataset.pieceId = piece.id;
          button.dataset.pieceCategory = cat.id;
          button.setAttribute('aria-pressed', 'false');
          button.dataset.selected = 'false';

          const icon = createPiecePreviewIcon(piece);
          const textEl = document.createElement('span');
          textEl.className = 'road-piece-button__label';
          textEl.textContent = piece.label;

          button.append(icon, textEl);
          list.append(button);
          bindTool(piece.id, button);
          choices.push({ button, searchLabel: piece.label.toLowerCase() });
        };
        sectionEl.append(sectionHeaderEl);
        if (cat.id === 'road') {
          roadGroups = appendRoadGroups(sectionEl, catPieces, appendChoice);
        } else {
          for (const piece of catPieces) appendChoice(piece, listEl);
          sectionEl.append(listEl);
        }
      }
    }

    sectionByCategory.set(cat.id, { element: sectionEl, countEl, choices, roadGroups });
    bodyEl.append(sectionEl);
  }

  const onRotateClick = (): void => {
    if (disposed || isDisabled) return;
    options.onRotate?.();
  };
  rotateButtonEl.addEventListener('click', onRotateClick);
  cleanupListeners.push(() => rotateButtonEl.removeEventListener('click', onRotateClick));

  const onDeselectClick = (): void => {
    if (disposed || isDisabled || selectedTool === null) return;
    selectedTool = null;
    syncSelectionDom();
    options.onSelectTool(null);
  };
  deselectButtonEl.addEventListener('click', onDeselectClick);
  cleanupListeners.push(() => deselectButtonEl.removeEventListener('click', onDeselectClick));

  syncRotationDom();
  syncFilterDom();
  syncSelectionDom();

  toolbarEl.append(topEl, bodyEl);

  return {
    element: toolbarEl,
    setSelectedTool(tool: PlacementTool | null): void {
      selectedTool = tool;
      syncSelectionDom();
    },
    setRotation(rotation: BlockRotation): void {
      currentRotation = rotation;
      syncRotationDom();
    },
    setDisabled(disabled: boolean): void {
      isDisabled = disabled;
      syncSelectionDom();
    },
    setStageFocusAvailable(available: boolean): void {
      focusStageButtonEl.disabled = !available;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const remove of cleanupListeners) {
        remove();
      }
      cleanupListeners.length = 0;
    },
  };
}
