import {
  DRIVABLE_ROAD_BLOCK_PIECES,
  type CardinalDirection,
  type DrivableRoadBlockPieceId,
  type RaceMarkerType,
  type RoadBlockPieceDefinition,
} from './city/index.js';

export type PlacementTool = DrivableRoadBlockPieceId | RaceMarkerType;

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

export function isMarkerTool(tool: PlacementTool): tool is RaceMarkerType {
  return Object.hasOwn(MARKER_TOOL_LABELS, tool);
}

export interface RoadPiecesToolbarOptions {
  readonly idSuffix: string;
  readonly pieces?: readonly RoadBlockPieceDefinition[];
  readonly onSelectTool: (tool: PlacementTool | null) => void;
}

export interface RoadPiecesToolbarHandle {
  readonly element: HTMLElement;
  setSelectedTool(tool: PlacementTool | null): void;
  setDisabled(disabled: boolean): void;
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

function createPiecePreviewIcon(piece: RoadBlockPieceDefinition): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'road-piece-button__icon',
    viewBox: '0 0 24 24',
    width: '20',
    height: '20',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const isPark = piece.id.startsWith('grass-') && piece.id !== 'grass-road-transition';
  const isTransition = piece.id === 'grass-road-transition';
  const isTunnel = piece.id === 'tunnel-open';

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
  const asphalt = '#3f3f46';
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
        fill: asphalt,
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
        fill: asphalt,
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

/**
 * Modular `Road pieces` selection toolbar.
 * Exposes the player's active road block selection without owning headless city state.
 */
export function createRoadPiecesToolbar(
  options: RoadPiecesToolbarOptions,
): RoadPiecesToolbarHandle {
  const pieces = options.pieces ?? DRIVABLE_ROAD_BLOCK_PIECES;
  const labelId = `road-pieces-label-${options.idSuffix}`;

  const toolbarEl = document.createElement('div');
  toolbarEl.className = 'road-toolbar';
  toolbarEl.dataset.testid = 'road-pieces-toolbar';
  toolbarEl.dataset.selectedPiece = '';
  toolbarEl.setAttribute('role', 'toolbar');
  toolbarEl.setAttribute('aria-labelledby', labelId);

  const headerRowEl = document.createElement('div');
  headerRowEl.className = 'road-toolbar__header';

  const labelEl = document.createElement('span');
  labelEl.id = labelId;
  labelEl.className = 'road-toolbar__label';
  labelEl.textContent = 'Road pieces';

  const deselectButtonEl = document.createElement('button');
  deselectButtonEl.type = 'button';
  deselectButtonEl.className = 'road-toolbar__deselect';
  deselectButtonEl.dataset.testid = 'deselect-road-piece';
  deselectButtonEl.textContent = 'Deselect';
  deselectButtonEl.disabled = true;

  headerRowEl.append(labelEl, deselectButtonEl);

  const listEl = document.createElement('div');
  listEl.className = 'road-toolbar__list';

  let selectedTool: PlacementTool | null = null;
  let isDisabled = false;
  let disposed = false;

  const buttonByTool = new Map<PlacementTool, HTMLButtonElement>();
  const cleanupListeners: Array<() => void> = [];

  function syncSelectionDom(): void {
    toolbarEl.dataset.selectedPiece = selectedTool && !isMarkerTool(selectedTool) ? selectedTool : '';
    for (const [tool, button] of buttonByTool) {
      const active = selectedTool === tool;
      button.setAttribute('aria-pressed', String(active));
      button.dataset.selected = String(active);
      button.disabled = isDisabled;
    }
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

  for (const piece of pieces) {
    if (!piece.drivable) {
      continue;
    }
    const pieceId = piece.id as DrivableRoadBlockPieceId;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'road-piece-button';
    button.dataset.testid = 'road-piece-option';
    button.dataset.pieceId = pieceId;
    button.setAttribute('aria-pressed', 'false');
    button.dataset.selected = 'false';

    const icon = createPiecePreviewIcon(piece);
    const textEl = document.createElement('span');
    textEl.className = 'road-piece-button__label';
    textEl.textContent = piece.label;

    button.append(icon, textEl);
    listEl.append(button);
    bindTool(pieceId, button);
  }

  const markerTools = document.createElement('div');
  markerTools.className = 'road-toolbar__markers';
  markerTools.setAttribute('role', 'group');
  markerTools.setAttribute('aria-label', 'Race markers');
  for (const tool of Object.keys(MARKER_TOOL_LABELS) as RaceMarkerType[]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'road-piece-button';
    button.setAttribute('aria-pressed', 'false');
    const icon = document.createElement('span');
    icon.className = `road-toolbar__marker-icon road-toolbar__marker-icon--${tool}`;
    icon.textContent = MARKER_TOOL_ICONS[tool];
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon, MARKER_TOOL_LABELS[tool]);
    markerTools.append(button);
    bindTool(tool, button);
  }
  headerRowEl.insertBefore(markerTools, deselectButtonEl);

  const onDeselectClick = (): void => {
    if (disposed || isDisabled || selectedTool === null) return;
    selectedTool = null;
    syncSelectionDom();
    options.onSelectTool(null);
  };

  deselectButtonEl.addEventListener('click', onDeselectClick);
  cleanupListeners.push(() => deselectButtonEl.removeEventListener('click', onDeselectClick));

  toolbarEl.append(headerRowEl, listEl);

  return {
    element: toolbarEl,
    setSelectedTool(tool: PlacementTool | null): void {
      selectedTool = tool;
      syncSelectionDom();
    },
    setDisabled(disabled: boolean): void {
      isDisabled = disabled;
      syncSelectionDom();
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
