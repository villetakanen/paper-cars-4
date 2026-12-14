import {
  DRIVABLE_ROAD_BLOCK_PIECES,
  type CardinalDirection,
  type DrivableRoadBlockPieceId,
  type RoadBlockPieceDefinition,
} from './city/index.js';

export interface RoadPiecesToolbarOptions {
  readonly idSuffix: string;
  readonly pieces?: readonly RoadBlockPieceDefinition[];
  readonly onSelectPiece: (pieceId: DrivableRoadBlockPieceId | null) => void;
}

export interface RoadPiecesToolbarHandle {
  readonly element: HTMLElement;
  getSelectedPieceId(): DrivableRoadBlockPieceId | null;
  setSelectedPieceId(pieceId: DrivableRoadBlockPieceId | null): void;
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

  let selectedPieceId: DrivableRoadBlockPieceId | null = null;
  let isDisabled = false;
  let disposed = false;

  const buttonByPieceId = new Map<DrivableRoadBlockPieceId, HTMLButtonElement>();
  const cleanupListeners: Array<() => void> = [];

  function syncSelectionDom(): void {
    toolbarEl.dataset.selectedPiece = selectedPieceId ?? '';
    for (const [pieceId, button] of buttonByPieceId) {
      const active = selectedPieceId === pieceId;
      button.setAttribute('aria-pressed', String(active));
      button.dataset.selected = String(active);
      button.disabled = isDisabled;
    }
    deselectButtonEl.disabled = isDisabled || selectedPieceId === null;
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
    buttonByPieceId.set(pieceId, button);

    const onClick = (): void => {
      if (disposed || isDisabled) {
        return;
      }
      const nextSelection: DrivableRoadBlockPieceId | null =
        selectedPieceId === pieceId ? null : pieceId;
      selectedPieceId = nextSelection;
      syncSelectionDom();
      options.onSelectPiece(nextSelection);
    };

    button.addEventListener('click', onClick);
    cleanupListeners.push(() => button.removeEventListener('click', onClick));
  }

  const onDeselectClick = (): void => {
    if (disposed || isDisabled || selectedPieceId === null) {
      return;
    }
    selectedPieceId = null;
    syncSelectionDom();
    options.onSelectPiece(null);
  };

  deselectButtonEl.addEventListener('click', onDeselectClick);
  cleanupListeners.push(() => deselectButtonEl.removeEventListener('click', onDeselectClick));

  toolbarEl.append(headerRowEl, listEl);

  return {
    element: toolbarEl,
    getSelectedPieceId(): DrivableRoadBlockPieceId | null {
      return selectedPieceId;
    },
    setSelectedPieceId(pieceId: DrivableRoadBlockPieceId | null): void {
      if (pieceId !== null && !buttonByPieceId.has(pieceId)) {
        return;
      }
      selectedPieceId = pieceId;
      syncSelectionDom();
    },
    setDisabled(disabled: boolean): void {
      isDisabled = disabled;
      if (isDisabled && selectedPieceId !== null) {
        selectedPieceId = null;
      }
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
