import './styles.css';
import { version } from '../package.json';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  CityLibraryError,
  DEFAULT_BLOCK_ROTATION,
  STARTER_CITY_ID,
  createStarterCity,
  getRoadBlockPiece,
  hasMarkerPrerequisites,
  openCityLibrary,
  validateCityMarkerPrerequisites,
  type BlockRotation,
  type CityDefinition,
  type CityLibrary,
  type CityLibraryStorage,
  type GridCoord,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from './city/index.js';
import type { Mode2Handle, Mode2Options } from './mode2/mountMode2.js';
import {
  createRoadPiecesToolbar,
  isEraseTool,
  isMarkerTool,
  isPieceTool,
  isThumbnailInView,
  MARKER_TOOL_LABELS,
  type PlacementTool,
  type RoadPiecesToolbarHandle,
} from './roadToolbar.js';
import {
  mountCityStage,
  type CityStageHandle,
  type MountCityStageOptions,
} from './stage/index.js';
import type { CityStageBlockEdit } from './stage/cityStage.js';
import { createShellThumbnailRenderer, mountStarterBackdrop } from './stage/shellPreviews.js';

export type AppView = 'entry' | 'city-builder' | 'race';
type RaceOrigin = Exclude<AppView, 'race'>;
type RaceMode = NonNullable<Mode2Options['mode']>;

export interface MountAppOptions extends MountCityStageOptions {
  /**
   * Optional synchronous storage injected into `openCityLibrary`.
   * Defaults to browser `window.localStorage` when omitted.
   */
  readonly storage?: CityLibraryStorage;
  /** Optional single-city factory override for isolated Stage tests when `storage` is omitted. */
  readonly createCity?: () => CityDefinition;
}

export interface AppController {
  readonly element: HTMLElement;
  getView(): AppView;
  getStage(): CityStageHandle | null;
  getActiveCity(): CityDefinition | null;
  getSelectedPieceId(): RoadBlockPieceId | null;
  openCityBuilder(): CityStageHandle;
  dispose(): void;
}

let mountInstanceCounter = 0;

function toolLabel(tool: PlacementTool): string {
  if (isEraseTool(tool)) {
    return 'Erase';
  }
  return isMarkerTool(tool) ? MARKER_TOOL_LABELS[tool] : getRoadBlockPiece(tool)?.label ?? tool;
}

function nextBlockRotation(rotation: BlockRotation): BlockRotation {
  return ((rotation + 90) % 360) as BlockRotation;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return target.isContentEditable || target.closest('[contenteditable="true"]') !== null;
}

function guardRepeatedActivation(event: KeyboardEvent): void {
  // Focus can return to a launch button before the key that left the race is released.
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

function createBrowserLocalStorageAdapter(): CityLibraryStorage {
  return {
    getItem(key: string): string | null {
      if (typeof window === 'undefined' || !window.localStorage) {
        throw new Error('Browser localStorage is unavailable.');
      }
      return window.localStorage.getItem(key);
    },
    setItem(key: string, value: string): void {
      if (typeof window === 'undefined' || !window.localStorage) {
        throw new Error('Browser localStorage is unavailable.');
      }
      window.localStorage.setItem(key, value);
    },
  };
}

function createSeededMemoryStorage(initialCity: CityDefinition): CityLibraryStorage {
  const store = new Map<string, string>();
  store.set(
    CITY_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [initialCity],
    }),
  );
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
  };
}

function generateUniqueCityId(name: string, existingCities: readonly CityDefinition[]): string {
  const existingIds = new Set(existingCities.map((city) => city.id));
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const base = slug.length > 0 ? `city-${slug}` : 'city-custom';
  if (!existingIds.has(base)) {
    return base;
  }
  let suffix = 2;
  while (existingIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

function formatBlockCount(count: number): string {
  return `${count} ${count === 1 ? 'block' : 'blocks'}`;
}

function formatErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function sameOptionalCoord(a: GridCoord | null, b: GridCoord | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.x === b.x && a.z === b.z;
}

function sameCoordList(a: readonly GridCoord[], b: readonly GridCoord[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.x !== b[i]!.x || a[i]!.z !== b[i]!.z) {
      return false;
    }
  }
  return true;
}

function areCityLayoutsEqual(a: CityDefinition, b: CityDefinition): boolean {
  if (a.id !== b.id || a.cellSize !== b.cellSize) {
    return false;
  }
  if (a.blocks.length !== b.blocks.length) {
    return false;
  }
  for (let i = 0; i < a.blocks.length; i += 1) {
    const blockA = a.blocks[i]!;
    const blockB = b.blocks[i]!;
    if (
      blockA.x !== blockB.x ||
      blockA.z !== blockB.z ||
      blockA.pieceId !== blockB.pieceId ||
      blockA.rotation !== blockB.rotation
    ) {
      return false;
    }
  }
  return (
    sameOptionalCoord(a.markers.startFinish, b.markers.startFinish) &&
    sameCoordList(a.markers.routeCheckpoints, b.markers.routeCheckpoints) &&
    sameCoordList(a.markers.repairSlots, b.markers.repairSlots)
  );
}

function areCityDefinitionsEqual(a: CityDefinition, b: CityDefinition): boolean {
  return a.name === b.name && areCityLayoutsEqual(a, b);
}

type StageUpdateFailureMode = 'placement' | 'create' | 'switch';

function createShellLogo(tag: 'h1' | 'p'): HTMLElement {
  const logo = document.createElement(tag);
  logo.className = 'shell-logo';
  logo.textContent = 'Paper Cars';
  return logo;
}

export function mountApp(root: HTMLElement, options: MountAppOptions = {}): AppController {
  mountInstanceCounter += 1;
  const instanceId = String(mountInstanceCounter);

  const usesWindowLocalStorage =
    !options.createCity &&
    (options.storage === undefined ||
      (typeof window !== 'undefined' && options.storage === window.localStorage));

  const storage: CityLibraryStorage =
    options.storage ??
    (options.createCity
      ? createSeededMemoryStorage(options.createCity())
      : createBrowserLocalStorageAdapter());

  const appEl = document.createElement('div');
  appEl.className = 'paper-cars-app';
  appEl.dataset.testid = 'paper-cars-app';
  appEl.dataset.view = 'entry';

  const entryEl = document.createElement('main');
  entryEl.className = 'entry-screen shell-screen';
  entryEl.dataset.testid = 'entry-screen';

  const backdropEl = document.createElement('div');
  backdropEl.className = 'entry-backdrop';
  backdropEl.setAttribute('aria-hidden', 'true');
  backdropEl.inert = true;

  const cardEl = document.createElement('div');
  cardEl.className = 'entry-card shell-panel';
  cardEl.dataset.testid = 'entry-card';

  const eyebrowEl = document.createElement('p');
  eyebrowEl.className = 'entry-card__eyebrow';
  eyebrowEl.textContent = `Slicks & Stunts over three.js · v${version}`;

  const titleEl = createShellLogo('h1');
  titleEl.classList.add('entry-card__title', 'shell-heading');

  const summaryEl = document.createElement('p');
  summaryEl.className = 'entry-card__summary';
  summaryEl.textContent = 'Build open-grid streets and race across the tracks.';

  const onePlayerButtonEl = document.createElement('button');
  onePlayerButtonEl.type = 'button';
  onePlayerButtonEl.className = 'entry-card__button shell-action';
  onePlayerButtonEl.dataset.testid = 'launch-1-player';
  onePlayerButtonEl.textContent = '1 Player';

  const twoPlayerButtonEl = document.createElement('button');
  twoPlayerButtonEl.type = 'button';
  twoPlayerButtonEl.className = 'entry-card__button entry-card__button--accent shell-action shell-action--primary';
  twoPlayerButtonEl.dataset.testid = 'launch-2-player';
  twoPlayerButtonEl.textContent = '2 Player';

  const openButtonEl = document.createElement('button');
  openButtonEl.type = 'button';
  openButtonEl.className = 'entry-card__button shell-action';
  openButtonEl.dataset.testid = 'open-city-builder';
  openButtonEl.textContent = 'City Builder';

  const entryActionsEl = document.createElement('div');
  entryActionsEl.className = 'entry-card__actions';
  entryActionsEl.dataset.testid = 'entry-actions';
  entryActionsEl.append(onePlayerButtonEl, twoPlayerButtonEl, openButtonEl);

  const entryAlertEl = document.createElement('p');
  entryAlertEl.className = 'entry-card__alert';
  entryAlertEl.dataset.testid = 'entry-alert';
  entryAlertEl.setAttribute('role', 'alert');
  entryAlertEl.hidden = true;

  cardEl.append(eyebrowEl, titleEl, summaryEl, entryActionsEl, entryAlertEl);
  entryEl.append(backdropEl, cardEl);
  appEl.append(entryEl);
  root.replaceChildren(appEl);

  function hideEntryAlert(): void {
    entryAlertEl.hidden = true;
    entryAlertEl.textContent = '';
  }

  let currentView: AppView = 'entry';
  let library: CityLibrary | null = null;
  let activeCity: CityDefinition | null = null;
  let lastOpenedCityId = STARTER_CITY_ID;

  function setOpenedCity(city: CityDefinition): void {
    activeCity = city;
    lastOpenedCityId = city.id;
  }

  let selectedTool: PlacementTool | null = null;
  let selectedRotation: BlockRotation = DEFAULT_BLOCK_ROTATION;

  function syncStageTool(handle: CityStageHandle | null = stageHandle): void {
    if (!handle) return;
    const editable = !raceStarting && library !== null && !stageRecovering && !stageUpdateFailed && handle.getState() !== 'error';
    handle.setEraseEnabled(editable);
    const tool = editable ? selectedTool : null;
    const piece = tool !== null && isPieceTool(tool) ? tool : null;
    if (tool !== null && isMarkerTool(tool)) handle.setMarkerPlacementType(tool);
    handle.setPlacementMode(tool === null ? null : piece !== null ? 'piece' : isEraseTool(tool) ? 'erase' : 'marker');
    handle.setPlacementPreview(piece, selectedRotation);
  }
  let stageHandle: CityStageHandle | null = null;
  let mode2Handle: Mode2Handle | null = null;
  let toolbarHandle: RoadPiecesToolbarHandle | null = null;
  let stageUpdateFailed = false;
  let stageRecovering = false;
  let cityEpoch = 0;
  let raceStarting = false;
  let disposed = false;

  const builderCleanupListeners: Array<() => void> = [];
  let backdrop: ReturnType<typeof mountStarterBackdrop> | undefined;
  let backdropCity: CityDefinition | undefined;

  function stopEntryBackdrop(): void {
    backdrop?.dispose();
    backdrop = undefined;
    backdropCity = undefined;
    backdropEl.replaceChildren();
  }

  function refreshEntryBackdrop(): void {
    try {
      const city = openCityLibrary(storage).get(STARTER_CITY_ID);
      if (city && backdropCity && areCityLayoutsEqual(city, backdropCity)) return;
      stopEntryBackdrop();
      if (city) {
        backdrop = mountStarterBackdrop(backdropEl, city, options.assetBaseUrl);
        backdropCity = city;
      }
    } catch {
      // Decorative only; menus and their own storage errors must still work without it.
      stopEntryBackdrop();
    }
  }

  function onEntryStorage(event: StorageEvent): void {
    if (!disposed && currentView === 'entry' && (event.key === null || event.key === CITY_LIBRARY_STORAGE_KEY)
      && (event.storageArea === null || event.storageArea === window.localStorage)) {
      refreshEntryBackdrop();
    }
  }
  if (usesWindowLocalStorage) window.addEventListener('storage', onEntryStorage);
  refreshEntryBackdrop();

  function openCityBuilder(returnCity?: CityDefinition): CityStageHandle {
    if (stageHandle) {
      return stageHandle;
    }

    let initialStorageError: string | null = null;
    let missingReturnCity = false;
    try {
      library = openCityLibrary(storage);
      const savedCities = library.list();
      const reopenedCity = returnCity && savedCities.find((city) => city.id === returnCity.id);
      missingReturnCity = returnCity !== undefined && reopenedCity === undefined;
      setOpenedCity(
        reopenedCity ?? savedCities.find((city) => city.id === STARTER_CITY_ID)
          ?? savedCities[0] ?? createStarterCity(),
      );
    } catch (cause) {
      library = null;
      setOpenedCity(returnCity ?? createStarterCity());
      initialStorageError = formatErrorMessage(cause);
    }

    hideEntryAlert();
    stopEntryBackdrop();
    currentView = 'city-builder';
    appEl.dataset.view = 'city-builder';

    const builderViewEl = document.createElement('main');
    builderViewEl.className = 'city-builder-view';
    builderViewEl.dataset.testid = 'city-builder-view';

    // Compact controls overlay the Stage; secondary actions live in separate panels.
    const headerEl = document.createElement('header');
    headerEl.className = 'city-builder-header';

    const identityEl = document.createElement('div');
    identityEl.className = 'city-builder-header__identity';

    const gameLabelEl = document.createElement('span');
    gameLabelEl.className = 'city-builder-header__game';
    gameLabelEl.textContent = 'Paper Cars · City Builder';

    const titleRowEl = document.createElement('div');
    titleRowEl.className = 'city-builder-header__title-row';

    const cityTitleEl = document.createElement('h1');
    cityTitleEl.className = 'city-builder-header__city';
    cityTitleEl.dataset.testid = 'city-name';
    cityTitleEl.tabIndex = -1;

    const summaryBadgeEl = document.createElement('span');
    summaryBadgeEl.className = 'city-builder-header__badge';
    summaryBadgeEl.dataset.testid = 'city-summary-badge';

    titleRowEl.append(cityTitleEl, summaryBadgeEl);
    identityEl.append(gameLabelEl, titleRowEl);

    const libraryControlsEl = document.createElement('div');
    libraryControlsEl.className = 'city-library-controls';
    libraryControlsEl.dataset.testid = 'city-library-controls';

    function makeOverlay(className: string, title: string) {
      const panel = document.createElement('section');
      panel.id = `${className}-${instanceId}`;
      panel.className = `${className} shell-panel`;
      panel.dataset.testid = className;
      panel.hidden = true;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      const heading = document.createElement('h2');
      heading.id = `${panel.id}-title`;
      heading.className = 'shell-heading';
      heading.textContent = title;
      heading.tabIndex = -1;
      panel.setAttribute('aria-labelledby', heading.id);
      panel.append(heading);
      return { panel, heading };
    }

    const savedSheet = makeOverlay('saved-city-sheet', 'Saved cities');
    const savedCitiesListEl = document.createElement('ul');
    savedCitiesListEl.className = 'saved-city-sheet__list';
    const sheetErrorEl = document.createElement('p');
    sheetErrorEl.className = 'city-builder-alert';
    sheetErrorEl.setAttribute('role', 'alert');
    sheetErrorEl.hidden = true;
    const raceChooser = makeOverlay('race-mode-chooser', 'Choose race mode');

    function makeButton(text: string, className: string): HTMLButtonElement {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.textContent = text;
      return button;
    }

    const savedCitiesButtonEl = makeButton('Saved cities', 'city-create-button');
    savedCitiesButtonEl.dataset.testid = 'open-saved-cities';
    const closeSheetButtonEl = makeButton('Close', 'city-builder-action-button');
    const soloModeButtonEl = makeButton('Time Trial', 'entry-card__button shell-action');
    const splitModeButtonEl = makeButton('Split-screen', 'entry-card__button shell-action');
    const cancelModeButtonEl = makeButton('Cancel', 'entry-card__button shell-action');
    const modeActionsEl = document.createElement('div');
    modeActionsEl.className = 'entry-card__actions race-mode-chooser__actions';
    modeActionsEl.append(soloModeButtonEl, splitModeButtonEl, cancelModeButtonEl);
    raceChooser.panel.append(modeActionsEl);

    // New city creation <form>
    const createCityFormEl = document.createElement('form');
    createCityFormEl.className = 'city-create-form';
    createCityFormEl.dataset.testid = 'create-city-form';
    createCityFormEl.noValidate = true;

    const newCityInputId = `new-city-name-input-${instanceId}`;
    const newCityLabelEl = document.createElement('label');
    newCityLabelEl.className = 'city-library-field__label';
    newCityLabelEl.htmlFor = newCityInputId;
    newCityLabelEl.textContent = 'New city name';

    const newCityInputRowEl = document.createElement('div');
    newCityInputRowEl.className = 'city-create-form__row';

    const newCityInputEl = document.createElement('input');
    newCityInputEl.id = newCityInputId;
    newCityInputEl.type = 'text';
    newCityInputEl.name = 'cityName';
    newCityInputEl.className = 'city-create-input';
    newCityInputEl.dataset.testid = 'new-city-name-input';
    newCityInputEl.placeholder = 'Harbor Loop';
    newCityInputEl.autocomplete = 'off';

    const createCityButtonEl = document.createElement('button');
    createCityButtonEl.type = 'submit';
    createCityButtonEl.className = 'city-create-button';
    createCityButtonEl.dataset.testid = 'create-city-button';
    createCityButtonEl.textContent = 'Create city';

    newCityInputRowEl.append(newCityInputEl, createCityButtonEl);
    createCityFormEl.append(newCityLabelEl, newCityInputRowEl);

    savedSheet.panel.append(savedCitiesListEl, createCityFormEl, sheetErrorEl, closeSheetButtonEl);

    const raceCityButtonEl = makeButton('Race', 'city-create-button city-race-button');
    raceCityButtonEl.dataset.testid = 'race-city';
    const backButtonEl = makeButton('Back to menu', 'city-create-button city-menu-button');
    for (const [button, overlay] of [[savedCitiesButtonEl, savedSheet], [raceCityButtonEl, raceChooser]] as const) {
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', overlay.panel.id);
      button.setAttribute('aria-expanded', 'false');
    }

    const navigationEl = document.createElement('div');
    navigationEl.className = 'city-builder-navigation';
    navigationEl.append(raceCityButtonEl, savedCitiesButtonEl, backButtonEl);
    libraryControlsEl.append(navigationEl);
    headerEl.append(identityEl, libraryControlsEl);

    // Overlay tray and feedback.
    const workspaceEl = document.createElement('div');
    workspaceEl.className = 'city-builder-workspace';
    workspaceEl.dataset.testid = 'city-builder-workspace';

    const workbenchEl = document.createElement('aside');
    workbenchEl.className = 'city-builder-workbench';
    workbenchEl.dataset.testid = 'city-builder-side-sheet';
    workbenchEl.setAttribute('aria-label', 'City editing tray');

    const feedbackBarEl = document.createElement('div');
    feedbackBarEl.className = 'city-builder-feedback';
    feedbackBarEl.dataset.testid = 'city-builder-feedback';

    const statusTextEl = document.createElement('p');
    statusTextEl.className = 'city-builder-status';
    statusTextEl.dataset.testid = 'builder-status';
    statusTextEl.setAttribute('role', 'status');
    statusTextEl.setAttribute('aria-live', 'polite');

    const errorAlertEl = document.createElement('div');
    errorAlertEl.className = 'city-builder-alert';
    errorAlertEl.dataset.testid = 'builder-error';
    errorAlertEl.setAttribute('role', 'alert');
    errorAlertEl.hidden = true;

    const recoveryActionsEl = document.createElement('div');
    recoveryActionsEl.className = 'city-builder-feedback__actions';

    const retryStorageButtonEl = document.createElement('button');
    retryStorageButtonEl.type = 'button';
    retryStorageButtonEl.className = 'city-builder-action-button';
    retryStorageButtonEl.dataset.testid = 'retry-storage-button';
    retryStorageButtonEl.textContent = 'Retry loading saved cities';
    retryStorageButtonEl.hidden = true;

    const retryStageButtonEl = document.createElement('button');
    retryStageButtonEl.type = 'button';
    retryStageButtonEl.className = 'city-builder-action-button';
    retryStageButtonEl.dataset.testid = 'retry-stage-button';
    retryStageButtonEl.textContent = 'Retry stage';
    retryStageButtonEl.hidden = true;

    recoveryActionsEl.append(retryStorageButtonEl, retryStageButtonEl);
    feedbackBarEl.append(statusTextEl, errorAlertEl, recoveryActionsEl);

    let overlay: typeof savedSheet | null = null;
    let chooserCityId: string | null = null;
    let sheetCities: readonly CityDefinition[] | null = null;
    let sheetRevision = 0;
    let thumbnailRenderer: ReturnType<typeof createShellThumbnailRenderer> | undefined;
    let previewsDisposed = false;

    function getThumbnailRenderer() {
      return thumbnailRenderer ??= createShellThumbnailRenderer(options.assetBaseUrl);
    }

    builderCleanupListeners.push(() => {
      previewsDisposed = true;
      thumbnailRenderer?.dispose();
    });

    function syncWorkspaceInteraction(): void {
      workspaceEl.inert = overlay !== null || raceStarting;
    }

    function syncRaceHandoff(): void {
      syncWorkspaceInteraction();
      syncStageTool();
    }

    function openOverlay(next: typeof savedSheet, opener: HTMLButtonElement): void {
      overlay = next;
      next.panel.hidden = false;
      opener.setAttribute('aria-expanded', 'true');
      headerEl.inert = true;
      syncWorkspaceInteraction();
      next.heading.focus();
    }

    function closeOverlay(): void {
      if (!overlay) return;
      const opener = overlay === savedSheet ? savedCitiesButtonEl : raceCityButtonEl;
      overlay.panel.hidden = true;
      overlay = null;
      chooserCityId = null;
      sheetRevision += 1;
      sheetCities = null;
      savedCitiesListEl.replaceChildren();
      sheetErrorEl.hidden = true;
      headerEl.inert = false;
      syncWorkspaceInteraction();
      opener.setAttribute('aria-expanded', 'false');
      opener.focus();
    }

    function renderCitySheet(cities: readonly CityDefinition[]): void {
      if (overlay !== savedSheet) return;
      const previous = sheetCities;
      if (previous?.length === cities.length && cities.every((city, i) => areCityDefinitionsEqual(city, previous[i]!))) {
        for (const button of savedCitiesListEl.querySelectorAll<HTMLButtonElement>('button[data-city-id]')) {
          button.setAttribute('aria-current', String(button.dataset.cityId === activeCity?.id));
        }
        return;
      }
      const focusedCity = savedCitiesListEl.contains(document.activeElement)
        ? (document.activeElement as HTMLButtonElement).dataset.cityId
        : undefined;
      sheetCities = cities;
      const revision = ++sheetRevision;
      let focusTarget: HTMLButtonElement | undefined;
      savedCitiesListEl.replaceChildren(...cities.map((city, index) => {
        const item = document.createElement('li');
        const button = makeButton('', 'saved-city-sheet__item');
        button.dataset.cityId = city.id;
        button.setAttribute('aria-label', city.name);
        button.setAttribute('aria-current', String(city.id === activeCity?.id));
        if (focusedCity === city.id) focusTarget = button;
        const preview = document.createElement('span');
        preview.className = 'saved-city-sheet__preview';
        const empty = city.blocks.length === 0;
        preview.dataset.state = empty ? 'empty' : 'loading';
        preview.textContent = empty ? 'Empty city' : 'Loading preview…';
        if (empty) {
          preview.id = `${savedSheet.panel.id}-empty-${index}`;
          button.setAttribute('aria-describedby', preview.id);
        } else {
          preview.setAttribute('aria-hidden', 'true');
        }
        const label = document.createElement('span');
        label.textContent = city.name;
        button.append(preview, label);
        item.append(button);
        if (!empty) {
          const isCurrent = () => !previewsDisposed && overlay === savedSheet && revision === sheetRevision;
          void getThumbnailRenderer().city(city, isCurrent, () => isThumbnailInView(preview, savedSheet.panel))
            .then((src) => {
              if (!src || !isCurrent()) return;
              const image = document.createElement('img');
              image.alt = '';
              image.src = src;
              preview.dataset.state = 'ready';
              preview.replaceChildren(image);
            }, () => {
              if (!isCurrent()) return;
              preview.dataset.state = 'unavailable';
              preview.textContent = 'Preview unavailable';
            });
        }
        return item;
      }));
      if (cities.length === 0) {
        const empty = document.createElement('li');
        empty.textContent = library ? 'No saved cities' : 'Storage unavailable';
        savedCitiesListEl.append(empty);
      }
      if (focusedCity !== undefined) (focusTarget ?? savedSheet.heading).focus();
    }

    function bindClick(button: HTMLButtonElement, handler: () => void): void {
      button.addEventListener('click', handler);
      button.addEventListener('keydown', guardRepeatedActivation);
      builderCleanupListeners.push(
        () => button.removeEventListener('click', handler),
        () => button.removeEventListener('keydown', guardRepeatedActivation),
      );
    }

    function setStatus(message: string): void {
      statusTextEl.textContent = message;
    }

    function showAppError(message: string): void {
      const alert = overlay === savedSheet ? sheetErrorEl : errorAlertEl;
      alert.textContent = message;
      alert.hidden = false;
    }

    function clearAppError(): void {
      errorAlertEl.textContent = '';
      errorAlertEl.hidden = true;
      sheetErrorEl.textContent = '';
      sheetErrorEl.hidden = true;
    }

    function isStageFailed(): boolean {
      return stageUpdateFailed || (stageHandle !== null && stageHandle.getState() === 'error');
    }

    function isStageUnavailableForPlacement(): boolean {
      return isStageFailed() || stageRecovering;
    }

    function syncRecoveryButtons(): void {
      retryStorageButtonEl.hidden = library !== null;
      const stageFailed = isStageFailed();
      retryStageButtonEl.hidden = !stageFailed;
      recoveryActionsEl.hidden = retryStorageButtonEl.hidden && retryStageButtonEl.hidden;
    }

    function buildDefaultStatusForCurrentState(): string {
      const cityName = activeCity?.name ?? 'city';
      if (library === null) {
        return 'Local storage is unavailable — editing and saving are disabled until storage can be read.';
      }
      if (isStageFailed()) {
        return `Stage rendering failed for "${cityName}" · Use Retry stage to reload the 3D view.`;
      }
      if (selectedTool !== null) {
        if (isEraseTool(selectedTool)) {
          return 'Erase tool active · Click a placed block to remove and auto-save (or right-click anytime).';
        }
        if (isMarkerTool(selectedTool)) {
          return `Selected ${toolLabel(selectedTool)} · Click an unmarked road tile to place and auto-save.`;
        }
        const action = selectedTool === 'overhead-lights' ? 'place' : 'place or replace';
        return `Selected ${toolLabel(selectedTool)} (${selectedRotation}°) · Click a grid cell to ${action} and auto-save. Press R to rotate.`;
      }
      return `Inspecting "${cityName}" · Select a piece, marker, or Erase in the palette (right-click any block to erase).`;
    }

    function transitionToStorageUnavailable(cause: unknown): void {
      library = null;
      selectedTool = null;
      toolbarHandle?.setSelectedTool(null);
      toolbarHandle?.setDisabled(true);
      syncStageTool();
      syncHeaderAndLibraryControls();
      syncRecoveryButtons();
      const detail = formatErrorMessage(cause);
      showAppError(
        `Could not load saved cities from browser storage: ${detail} Existing saved data was not modified.`,
      );
      setStatus(buildDefaultStatusForCurrentState());
    }

    function syncHeaderAndLibraryControls(knownCities?: readonly CityDefinition[]): boolean {
      const city = activeCity!;
      cityTitleEl.textContent = city.name;

      if (library === null) {
        summaryBadgeEl.textContent = 'Storage unavailable · Read-only';
        summaryBadgeEl.dataset.readiness = 'unavailable';

        renderCitySheet([]);
        newCityInputEl.disabled = true;
        createCityButtonEl.disabled = true;
        toolbarHandle?.setSelectedTool(null);
        toolbarHandle?.setDisabled(true);
        selectedTool = null;
        return false;
      }

      let cities = knownCities;
      if (cities === undefined) {
        try {
          cities = library.list();
        } catch (cause) {
          transitionToStorageUnavailable(cause);
          return false;
        }
      }

      const raceReady = hasMarkerPrerequisites(city);
      summaryBadgeEl.textContent = raceReady
        ? `Race-ready · ${formatBlockCount(city.blocks.length)}`
        : `Draft layout · ${formatBlockCount(city.blocks.length)}`;
      summaryBadgeEl.dataset.readiness = raceReady ? 'race-ready' : 'draft';

      renderCitySheet(cities);
      newCityInputEl.disabled = false;
      createCityButtonEl.disabled = false;
      toolbarHandle?.setDisabled(isStageUnavailableForPlacement());
      return true;
    }

    function rotateSelectedPiece(): void {
      if (disposed || overlay || raceStarting || library === null || isStageUnavailableForPlacement()) {
        return;
      }
      selectedRotation = nextBlockRotation(selectedRotation);
      toolbarHandle?.setRotation(selectedRotation);
      clearAppError();
      syncStageTool();
      if (selectedTool !== null && isPieceTool(selectedTool)) {
        setStatus(
          `Rotated ${toolLabel(selectedTool)} to ${selectedRotation}° · Click a grid cell to ${selectedTool === 'overhead-lights' ? 'place' : 'place or replace'}.`,
        );
      } else {
        setStatus(`Placement rotation set to ${selectedRotation}°.`);
      }
    }

    toolbarHandle = createRoadPiecesToolbar({
      idSuffix: instanceId,
      initialRotation: selectedRotation,
      renderThumbnail: (pieceId, isVisible) => getThumbnailRenderer().piece(pieceId, isVisible),
      onSelectTool: (nextTool) => {
        if (disposed || overlay || raceStarting || library === null || isStageUnavailableForPlacement()) return;
        selectedTool = nextTool;
        clearAppError();
        syncStageTool();
        setStatus(buildDefaultStatusForCurrentState());
      },
      onRotate: rotateSelectedPiece,
      onFocusStage: () => getFocusableStage()?.focus(),
    });

    workbenchEl.append(feedbackBarEl, toolbarHandle.element);

    // 3. 3D Stage Host
    const stageHostEl = document.createElement('div');
    stageHostEl.className = 'city-builder-stage-host';
    stageHostEl.dataset.testid = 'city-stage-host';

    workspaceEl.append(stageHostEl, workbenchEl);
    builderViewEl.append(headerEl, workspaceEl, savedSheet.panel, raceChooser.panel);
    appEl.replaceChildren(builderViewEl);

    function getFocusableStage(): HTMLElement | null {
      return stageHandle?.getState() === 'ready' && !stageHostEl.hidden
        ? stageHandle.element
        : null;
    }

    function syncStageFocusAction(): void {
      toolbarHandle?.setStageFocusAvailable(getFocusableStage() !== null);
    }

    function transitionToStageUpdateFailure(
      targetHandle: CityStageHandle,
      city: CityDefinition,
      cause: unknown,
      mode: StageUpdateFailureMode,
    ): void {
      const detail = formatErrorMessage(cause);
      stageUpdateFailed = true;
      stageRecovering = false;
      syncStageTool(targetHandle);
      stageHostEl.hidden = true;
      syncStageFocusAction();
      syncHeaderAndLibraryControls();
      syncRecoveryButtons();

      if (mode === 'placement') {
        showAppError(
          `Auto-saved "${city.name}", but could not update city stage: ${detail}`,
        );
        setStatus(
          `Auto-saved "${city.name}", but stage rendering failed · Use Retry stage to reload the 3D view.`,
        );
        return;
      }
      if (mode === 'create') {
        showAppError(
          `Saved new city "${city.name}", but could not render city stage: ${detail}`,
        );
        setStatus(
          `Saved "${city.name}", but stage rendering failed · Use Retry stage to reload the 3D view.`,
        );
        return;
      }
      showAppError(`Could not render "${city.name}" on city stage: ${detail}`);
      setStatus(
        `Stage rendering failed for "${city.name}" · Use Retry stage to reload the 3D view.`,
      );
    }

    function handleStageEraseCell(coord: PlacedRoadBlock, sourceStage: CityStageHandle): void {
      if (disposed || overlay || raceStarting || sourceStage !== stageHandle || isStageUnavailableForPlacement()) {
        return;
      }
      if (library === null || activeCity === null) {
        return;
      }

      const targetCityId = activeCity.id;
      const targetCityName = activeCity.name;
      clearAppError();

      let updatedCity: CityDefinition | undefined;
      try {
        updatedCity = library.eraseBlock(targetCityId, coord);
      } catch (cause) {
        const detail = formatErrorMessage(cause);
        const storageReadable = syncHeaderAndLibraryControls();
        if (!storageReadable) {
          return;
        }
        showAppError(
          `Could not auto-save removal at (${coord.x}, ${coord.z}) in "${targetCityName}": ${detail}`,
        );
        setStatus(`Save failed for "${targetCityName}" — removal was not applied.`);
        return;
      }

      if (updatedCity === undefined) {
        let latestCities: readonly CityDefinition[];
        try {
          latestCities = library.list();
        } catch (cause) {
          transitionToStorageUnavailable(cause);
          return;
        }
        const latestCity = latestCities.find((entry) => entry.id === targetCityId);
        if (!latestCity) {
          const fallbackCity =
            latestCities.find((entry) => entry.id === STARTER_CITY_ID) ??
            latestCities[0] ??
            createStarterCity();
          activateCity(
            fallbackCity,
            `Opened "${fallbackCity.name}" because "${targetCityName}" is no longer in saved cities.`,
          );
          return;
        }
        if (!areCityDefinitionsEqual(activeCity, latestCity)) {
          activeCity = latestCity;
          syncHeaderAndLibraryControls(latestCities);
          if (stageHandle && stageHandle.getState() === 'ready') {
            const syncEpoch = ++cityEpoch;
            const currentHandle = stageHandle;
            void currentHandle.updateCity(latestCity).catch((cause: unknown) => {
              if (disposed || syncEpoch !== cityEpoch || currentHandle !== stageHandle) {
                return;
              }
              transitionToStageUpdateFailure(currentHandle, latestCity, cause, 'switch');
            });
          }
        }
        setStatus(`No placed block to erase at (${coord.x}, ${coord.z}).`);
        return;
      }

      activeCity = updatedCity;
      syncHeaderAndLibraryControls();
      setStatus(
        `Auto-saved removal at (${coord.x}, ${coord.z}) in "${updatedCity.name}" · Updating city stage…`,
      );

      const requestEpoch = ++cityEpoch;
      const currentHandle = stageHandle;
      if (!currentHandle) {
        return;
      }

      void currentHandle.updateCity(updatedCity).then(
        () => {
          if (
            disposed ||
            requestEpoch !== cityEpoch ||
            currentHandle !== stageHandle ||
            isStageUnavailableForPlacement()
          ) {
            return;
          }
          setStatus(
            `Erased block at (${coord.x}, ${coord.z}) · Auto-saved to "${updatedCity.name}".`,
          );
        },
        (cause: unknown) => {
          if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle) {
            return;
          }
          transitionToStageUpdateFailure(currentHandle, updatedCity, cause, 'placement');
        },
      );
    }

    function handleStageTargetCell(coord: GridCoord, sourceStage: CityStageHandle, edit?: CityStageBlockEdit): void {
      if (disposed || overlay || raceStarting || sourceStage !== stageHandle || isStageUnavailableForPlacement()) {
        return;
      }
      if (library === null || activeCity === null || selectedTool === null) return;

      if (isEraseTool(selectedTool)) {
        if (edit?.kind === 'erase') handleStageEraseCell(edit.target, sourceStage);
        return;
      }

      const tool = selectedTool;
      const targetCityId = activeCity.id;
      const targetCityName = activeCity.name;
      const pieceLabel = toolLabel(tool);

      clearAppError();

      let updatedCity: CityDefinition | undefined;
      try {
        if (isMarkerTool(tool)) {
          updatedCity = library.placeMarker(targetCityId, tool, coord);
        } else {
          if (edit?.kind !== 'place' || edit.plan.candidate.pieceId !== tool) return;
          const { candidate, target } = edit.plan;
          updatedCity = library.placeBlock(targetCityId, candidate.pieceId, candidate, candidate.rotation, target ?? null);
        }
      } catch (cause) {
        const detail = formatErrorMessage(cause);
        const storageReadable = syncHeaderAndLibraryControls();
        if (!storageReadable) {
          return;
        }
        showAppError(
          `Could not auto-save ${pieceLabel} at (${coord.x}, ${coord.z}) in "${targetCityName}": ${detail}`,
        );
        setStatus(`Save failed for "${targetCityName}" — placement was not applied.`);
        return;
      }

      if (updatedCity === undefined) {
        let latestCities: readonly CityDefinition[];
        try {
          latestCities = library.list();
        } catch (cause) {
          transitionToStorageUnavailable(cause);
          return;
        }
        const latestCity = latestCities.find((entry) => entry.id === targetCityId);
        if (!latestCity) {
          const fallbackCity =
            latestCities.find((entry) => entry.id === STARTER_CITY_ID) ??
            latestCities[0] ??
            createStarterCity();
          activateCity(
            fallbackCity,
            `Opened "${fallbackCity.name}" because "${targetCityName}" is no longer in saved cities.`,
          );
          return;
        }
        if (!areCityDefinitionsEqual(activeCity, latestCity)) {
          activeCity = latestCity;
          syncHeaderAndLibraryControls(latestCities);
          if (stageHandle && stageHandle.getState() === 'ready') {
            const syncEpoch = ++cityEpoch;
            const currentHandle = stageHandle;
            void currentHandle.updateCity(latestCity).catch((cause: unknown) => {
              if (disposed || syncEpoch !== cityEpoch || currentHandle !== stageHandle) {
                return;
              }
              transitionToStageUpdateFailure(currentHandle, latestCity, cause, 'switch');
            });
          }
        }
        const target = isMarkerTool(tool) ? 'an unmarked road tile' : 'a grid cell';
        setStatus(`Cannot place ${pieceLabel} at (${coord.x}, ${coord.z}) — choose ${target}.`);
        return;
      }

      activeCity = updatedCity;
      syncHeaderAndLibraryControls();
      setStatus(
        `Auto-saved ${pieceLabel} at (${coord.x}, ${coord.z}) to "${updatedCity.name}" · Updating city stage…`,
      );

      const requestEpoch = ++cityEpoch;
      const currentHandle = stageHandle;
      if (!currentHandle) {
        return;
      }

      void currentHandle.updateCity(updatedCity).then(
        () => {
          if (
            disposed ||
            requestEpoch !== cityEpoch ||
            currentHandle !== stageHandle ||
            isStageUnavailableForPlacement()
          ) {
            return;
          }
          setStatus(
            `Placed ${pieceLabel} at (${coord.x}, ${coord.z}) · Auto-saved to "${updatedCity.name}".`,
          );
        },
        (cause: unknown) => {
          if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle) {
            return;
          }
          transitionToStageUpdateFailure(currentHandle, updatedCity, cause, 'placement');
        },
      );
    }

    function mountStageForActiveCity(
      request: {
        readonly loadingStatus?: string;
        readonly readyStatus?: string;
        readonly recovering?: boolean;
      } = {},
    ): CityStageHandle {
      const mountEpoch = ++cityEpoch;
      const wasFailedOrRecovering =
        Boolean(request.recovering) || isStageUnavailableForPlacement();
      stageUpdateFailed = false;
      stageRecovering = wasFailedOrRecovering;

      stageHandle?.dispose();
      stageHostEl.replaceChildren();
      stageHostEl.hidden = false;

      syncHeaderAndLibraryControls();
      if (request.loadingStatus !== undefined) {
        setStatus(request.loadingStatus);
      }

      let mountedHandle: CityStageHandle | null = null;
      const stageOptions: MountCityStageOptions = {
        eraseEnabled: false,
        assetBaseUrl: options.assetBaseUrl,
        preserveDrawingBuffer: options.preserveDrawingBuffer,
        onTargetCell: (coord, edit) => {
          if (disposed || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageTargetCell(coord, mountedHandle, edit);
          if (edit) options.onTargetCell?.(coord, edit);
          else options.onTargetCell?.(coord);
        },
        onEraseCell: (_coord, target) => {
          if (disposed || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageEraseCell(target, mountedHandle);
        },
      };
      const handle = mountCityStage(stageHostEl, activeCity!, stageOptions);
      handle.element.tabIndex = -1;
      mountedHandle = handle;
      stageHandle = handle;
      syncStageFocusAction();

      if (!stageRecovering) syncStageTool(handle);

      syncRecoveryButtons();

      void handle.settled.then((snapshot) => {
        if (disposed || handle !== stageHandle || mountEpoch !== cityEpoch) {
          return;
        }
        stageRecovering = false;
        syncStageFocusAction();
        if (snapshot.state === 'error') {
          syncStageTool(handle);
          syncHeaderAndLibraryControls();
          syncRecoveryButtons();
          setStatus(
            `Stage rendering failed for "${activeCity!.name}" · Use Retry stage or switch saved cities to reopen.`,
          );
          return;
        }

        syncHeaderAndLibraryControls();
        syncRecoveryButtons();
        syncStageTool(handle);
        if (request.readyStatus !== undefined) {
          setStatus(request.readyStatus);
        } else if (wasFailedOrRecovering) {
          setStatus(buildDefaultStatusForCurrentState());
        }
      });

      return handle;
    }

    function activateCity(
      nextCity: CityDefinition,
      announcement: string,
      activateOptions: {
        readonly forceRemount?: boolean;
        readonly failureMode?: StageUpdateFailureMode;
      } = {},
    ): void {
      const wasStageUnavailable = isStageUnavailableForPlacement();
      const shouldRemount =
        Boolean(activateOptions.forceRemount) ||
        stageHandle === null ||
        stageHandle.getState() !== 'ready' ||
        wasStageUnavailable;

      setOpenedCity(nextCity);
      clearAppError();
      syncHeaderAndLibraryControls();

      if (shouldRemount) {
        mountStageForActiveCity({
          loadingStatus: `Loading "${nextCity.name}" on city stage…`,
          readyStatus: announcement,
          recovering: wasStageUnavailable,
        });
        return;
      }

      const requestEpoch = ++cityEpoch;
      const currentHandle = stageHandle!;
      const failureMode = activateOptions.failureMode ?? 'switch';
      stageHostEl.hidden = false;
      syncStageFocusAction();
      syncStageTool(currentHandle);
      setStatus(`Opening "${nextCity.name}"…`);

      void currentHandle.updateCity(nextCity).then(
        () => {
          if (
            disposed ||
            requestEpoch !== cityEpoch ||
            currentHandle !== stageHandle ||
            isStageUnavailableForPlacement()
          ) {
            return;
          }
          setStatus(announcement);
        },
        (cause: unknown) => {
          if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle) {
            return;
          }
          transitionToStageUpdateFailure(currentHandle, nextCity, cause, failureMode);
        },
      );
    }

    bindClick(savedCitiesButtonEl, () => {
      if (disposed || raceStarting || overlay) return;
      openOverlay(savedSheet, savedCitiesButtonEl);
      if (library === null) showAppError('Saved cities are unavailable. Close the sheet to retry loading storage.');
      syncHeaderAndLibraryControls();
    });
    bindClick(closeSheetButtonEl, closeOverlay);
    bindClick(raceCityButtonEl, () => {
      if (disposed || raceStarting || overlay || activeCity === null) return;
      clearAppError();
      try {
        readRaceCity(activeCity.id);
      } catch (cause) {
        showAppError(`Cannot start race: ${formatErrorMessage(cause)}`);
        return;
      }
      chooserCityId = activeCity.id;
      openOverlay(raceChooser, raceCityButtonEl);
    });
    const launchFromBuilder = (mode: RaceMode): void => {
      if (disposed || raceStarting || overlay !== raceChooser || chooserCityId === null) return;
      const cityId = chooserCityId;
      closeOverlay();
      if (activeCity?.id !== cityId) {
        showAppError('Cannot start race: The requested city is no longer open.');
        return;
      }
      void startRace('city-builder', cityId, mode, raceCityButtonEl,
        [raceCityButtonEl, savedCitiesButtonEl, backButtonEl], showAppError, syncRaceHandoff);
    };
    bindClick(soloModeButtonEl, () => launchFromBuilder('time-trial'));
    bindClick(splitModeButtonEl, () => launchFromBuilder('split-screen'));
    bindClick(cancelModeButtonEl, closeOverlay);
    bindClick(backButtonEl, () => {
      if (disposed || raceStarting || overlay || currentView !== 'city-builder') return;
      teardownBuilder();
      showEntry(openButtonEl);
    });

    const onSavedCityClick = (event: MouseEvent): void => {
      if (disposed || library === null || overlay !== savedSheet || raceStarting) return;
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-city-id]') : null;
      const chosenId = button?.dataset.cityId;
      if (!chosenId) return;
      let chosenCity: CityDefinition | undefined;
      try {
        chosenCity = library.get(chosenId);
      } catch (cause) {
        transitionToStorageUnavailable(cause);
        return;
      }
      if (!chosenCity) {
        syncHeaderAndLibraryControls();
        showAppError('Selected city could not be found in saved cities.');
        return;
      }
      const pieceNote =
        selectedTool !== null
          ? `Ready to place ${toolLabel(selectedTool)}.`
          : 'Select a piece in Road pieces to edit streets.';
      closeOverlay();
      activateCity(
        chosenCity,
        `Opened "${chosenCity.name}" (${formatBlockCount(chosenCity.blocks.length)}) · ${pieceNote}`,
      );
    };
    savedCitiesListEl.addEventListener('click', onSavedCityClick);
    savedCitiesListEl.addEventListener('keydown', guardRepeatedActivation);
    builderCleanupListeners.push(
      () => savedCitiesListEl.removeEventListener('click', onSavedCityClick),
      () => savedCitiesListEl.removeEventListener('keydown', guardRepeatedActivation),
    );

    // Event wiring: Create city <form>
    const onCreateCitySubmit = (event: SubmitEvent): void => {
      event.preventDefault();
      if (disposed || overlay !== savedSheet || raceStarting) {
        return;
      }
      if (library === null) {
        showAppError('Cannot create a city while browser storage is unavailable.');
        return;
      }

      const trimmedName = newCityInputEl.value.trim();
      if (trimmedName.length === 0) {
        syncHeaderAndLibraryControls();
        showAppError('Enter a city name before creating a new city.');
        newCityInputEl.focus();
        return;
      }

      let existingCities: readonly CityDefinition[];
      try {
        existingCities = library.list();
      } catch (cause) {
        transitionToStorageUnavailable(cause);
        return;
      }

      const candidateId = generateUniqueCityId(trimmedName, existingCities);

      let createdCity: CityDefinition;
      try {
        createdCity = library.create(candidateId, trimmedName);
      } catch (cause) {
        const storageReadable = syncHeaderAndLibraryControls();
        if (!storageReadable) {
          return;
        }
        if (cause instanceof CityLibraryError && cause.code === 'invalid-city-name') {
          showAppError('Enter a city name before creating a new city.');
          newCityInputEl.focus();
          return;
        }
        const detail = formatErrorMessage(cause);
        showAppError(`Could not save new city "${trimmedName}": ${detail}`);
        setStatus(
          `Save failed — "${activeCity?.name ?? 'current city'}" remains open without changes.`,
        );
        return;
      }

      newCityInputEl.value = '';
      closeOverlay();
      const pieceNote =
        selectedTool !== null && isPieceTool(selectedTool)
          ? `Click a grid cell to place ${toolLabel(selectedTool)} (${selectedRotation}°).`
          : 'Select a piece in the palette to place your first road.';
      activateCity(createdCity, `Created and opened "${createdCity.name}" · ${pieceNote}`, {
        failureMode: 'create',
      });
    };
    createCityFormEl.addEventListener('submit', onCreateCitySubmit);
    builderCleanupListeners.push(() =>
      createCityFormEl.removeEventListener('submit', onCreateCitySubmit),
    );

    // Event wiring: Retry loading saved cities from storage
    const onRetryStorageClick = (): void => {
      if (disposed || raceStarting || overlay || currentView !== 'city-builder') {
        return;
      }
      try {
        const loadedLibrary = openCityLibrary(storage);
        library = loadedLibrary;
        const cities = loadedLibrary.list();
        const initialCity =
          loadedLibrary.get(STARTER_CITY_ID) ?? cities[0] ?? createStarterCity();
        clearAppError();
        syncRecoveryButtons();
        activateCity(
          initialCity,
          `Loaded saved cities · Inspecting "${initialCity.name}".`,
          { forceRemount: true },
        );
      } catch (cause) {
        const detail = formatErrorMessage(cause);
        showAppError(
          `Could not load saved cities from browser storage: ${detail} Existing saved data was not modified.`,
        );
        syncRecoveryButtons();
      }
    };
    retryStorageButtonEl.addEventListener('click', onRetryStorageClick);
    builderCleanupListeners.push(() =>
      retryStorageButtonEl.removeEventListener('click', onRetryStorageClick),
    );

    // Event wiring: Retry failed 3D stage render
    const onRetryStageClick = (): void => {
      if (disposed || raceStarting || overlay || currentView !== 'city-builder' || activeCity === null) {
        return;
      }
      if (library !== null) {
        try {
          const canonical = library.get(activeCity.id);
          if (canonical) {
            activeCity = canonical;
          } else {
            const cities = library.list();
            setOpenedCity(
              cities.find((entry) => entry.id === STARTER_CITY_ID) ?? cities[0] ?? createStarterCity(),
            );
          }
        } catch (cause) {
          transitionToStorageUnavailable(cause);
          return;
        }
        clearAppError();
      }
      mountStageForActiveCity({
        loadingStatus: `Retrying 3D city stage for "${activeCity.name}"…`,
        recovering: true,
      });
    };
    retryStageButtonEl.addEventListener('click', onRetryStageClick);
    builderCleanupListeners.push(() =>
      retryStageButtonEl.removeEventListener('click', onRetryStageClick),
    );

    // Keyboard shortcuts outside editable controls: Escape deselects, R rotates 90° clockwise.
    const onBuilderKeyDown = (event: KeyboardEvent): void => {
      if (disposed || currentView !== 'city-builder' || (event.key === 'Escape' && event.repeat)) return;
      if (overlay) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeOverlay();
        } else if (event.key === 'Tab') {
          const controls = overlay.panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
          const first = controls[0];
          const last = controls[controls.length - 1];
          const focused = document.activeElement;
          if (focused === (event.shiftKey ? first : last) || (!overlay.panel.contains(focused)) ||
            (event.shiftKey && focused === overlay.heading)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
        return;
      }
      if (raceStarting || isStageUnavailableForPlacement() || isEditableEventTarget(event.target)) {
        return;
      }
      if (event.key === 'Escape') {
        if (selectedTool === null) {
          return;
        }
        selectedTool = null;
        toolbarHandle?.setSelectedTool(null);
        syncStageTool();
        setStatus(buildDefaultStatusForCurrentState());
        return;
      }
      if (
        (event.key === 'r' || event.key === 'R') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        library !== null
      ) {
        event.preventDefault();
        rotateSelectedPiece();
      }
    };
    window.addEventListener('keydown', onBuilderKeyDown);
    builderCleanupListeners.push(() =>
      window.removeEventListener('keydown', onBuilderKeyDown),
    );

    // Event wiring: Cross-tab browser `storage` reconciliation for real window.localStorage
    if (usesWindowLocalStorage && typeof window !== 'undefined') {
      const onWindowStorage = (event: StorageEvent): void => {
        if (disposed || currentView !== 'city-builder') {
          return;
        }
        if (event.storageArea !== null && event.storageArea !== window.localStorage) {
          return;
        }
        if (event.key !== null && event.key !== CITY_LIBRARY_STORAGE_KEY) {
          return;
        }

        const wasStorageUnavailable = library === null;
        let nextLibrary: CityLibrary;
        let cities: readonly CityDefinition[];
        try {
          nextLibrary = library ?? openCityLibrary(storage);
          cities = nextLibrary.list();
        } catch (cause) {
          transitionToStorageUnavailable(cause);
          return;
        }

        library = nextLibrary;

        const currentOpenId = activeCity?.id ?? null;
        const matchedOpenCity =
          currentOpenId !== null
            ? cities.find((entry) => entry.id === currentOpenId)
            : undefined;
        const targetCity =
          matchedOpenCity ??
          cities.find((entry) => entry.id === STARTER_CITY_ID) ??
          cities[0] ??
          createStarterCity();

        const switchedTargetCity = matchedOpenCity === undefined;
        const activeCityChanged =
          wasStorageUnavailable ||
          activeCity === null ||
          switchedTargetCity ||
          !areCityDefinitionsEqual(activeCity, targetCity);

        setOpenedCity(targetCity);
        syncHeaderAndLibraryControls(cities);
        syncRecoveryButtons();

        if (!activeCityChanged) {
          return;
        }

        if (!wasStorageUnavailable && isStageUnavailableForPlacement()) {
          return;
        }

        if (wasStorageUnavailable) {
          clearAppError();
          mountStageForActiveCity({
            loadingStatus: `Loaded saved cities · Opening "${targetCity.name}"…`,
            readyStatus: `Synced "${targetCity.name}" (${formatBlockCount(targetCity.blocks.length)}) from browser storage.`,
            recovering: isStageUnavailableForPlacement(),
          });
          return;
        }

        const syncAnnouncement = switchedTargetCity
          ? `Opened "${targetCity.name}" (${formatBlockCount(targetCity.blocks.length)}) after saved cities changed in another tab.`
          : `Synced "${targetCity.name}" (${formatBlockCount(targetCity.blocks.length)}) from another tab.`;

        if (stageHandle === null || stageHandle.getState() !== 'ready') {
          mountStageForActiveCity({
            loadingStatus: `Syncing "${targetCity.name}" from another tab…`,
            readyStatus: syncAnnouncement,
          });
          return;
        }

        const requestEpoch = ++cityEpoch;
        const currentHandle = stageHandle;
        const hadVisibleAppError = !errorAlertEl.hidden;

        void currentHandle.updateCity(targetCity).then(
          () => {
            if (
              disposed ||
              requestEpoch !== cityEpoch ||
              currentHandle !== stageHandle ||
              isStageUnavailableForPlacement()
            ) {
              return;
            }
            if (!hadVisibleAppError) {
              setStatus(syncAnnouncement);
            }
          },
          (cause: unknown) => {
            if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle) {
              return;
            }
            transitionToStageUpdateFailure(currentHandle, targetCity, cause, 'switch');
          },
        );
      };

      window.addEventListener('storage', onWindowStorage);
      builderCleanupListeners.push(() => window.removeEventListener('storage', onWindowStorage));
    }

    // Initialize controls, status, error alert, and Stage for initial visit
    syncHeaderAndLibraryControls();
    if (initialStorageError !== null) {
      showAppError(
        `Could not load saved cities from browser storage: ${initialStorageError} Existing saved data was not modified.`,
      );
    } else if (missingReturnCity && returnCity) {
      showAppError(`“${returnCity.name}” is no longer available in saved cities. Opened “${activeCity!.name}” instead.`);
    }
    setStatus(buildDefaultStatusForCurrentState());

    const handle = mountStageForActiveCity();
    (returnCity && !missingReturnCity ? raceCityButtonEl : cityTitleEl).focus();
    return handle;
  }

  function teardownBuilder(): void {
    cityEpoch += 1;
    for (const remove of builderCleanupListeners) {
      remove();
    }
    builderCleanupListeners.length = 0;
    toolbarHandle?.dispose();
    toolbarHandle = null;
    stageHandle?.dispose();
    stageHandle = null;
    stageRecovering = false;
    stageUpdateFailed = false;
    selectedTool = null;
    selectedRotation = DEFAULT_BLOCK_ROTATION;
    activeCity = null;
    library = null;
  }

  function showEntry(focusButton: HTMLButtonElement): void {
    hideEntryAlert();
    currentView = 'entry';
    appEl.dataset.view = 'entry';
    appEl.replaceChildren(entryEl);
    refreshEntryBackdrop();
    focusButton.focus();
  }

  function readRaceCity(id: string): CityDefinition {
    const city = openCityLibrary(storage).get(id);
    if (!city) throw new Error('The requested city is no longer available.');
    const readiness = validateCityMarkerPrerequisites(city);
    if (!readiness.valid) {
      throw new Error(`“${city.name}” is not race-ready. ${readiness.errors.map((error) => error.message).join(' ')}`);
    }
    return city;
  }

  async function startRace(
    origin: RaceOrigin,
    cityId: string,
    mode: RaceMode,
    button: HTMLButtonElement,
    launchControls: readonly HTMLButtonElement[],
    reportError: (message: string) => void,
    syncOriginInteraction?: () => void,
  ): Promise<void> {
    if (disposed || currentView !== origin || raceStarting) return;
    raceStarting = true;
    const hadFocus = document.activeElement === button;
    for (const control of launchControls) control.disabled = true;
    try {
      syncOriginInteraction?.();
      readRaceCity(cityId);
      const { mountMode2 } = await import('./mode2/mountMode2.js');
      if (disposed || currentView !== origin) return;
      if (origin === 'city-builder' && activeCity?.id !== cityId) {
        throw new Error('The requested city is no longer open.');
      }
      // Resolve the current saved snapshot again after loading Mode 2 instead of racing a stale draft.
      const city = readRaceCity(cityId);
      mode2Handle = mountMode2(appEl, city, {
        assetBaseUrl: options.assetBaseUrl,
        mode,
        storage: mode === 'time-trial' ? storage : undefined,
        onLeave: () => {
          mode2Handle = null;
          if (disposed) return;
          if (origin === 'city-builder') {
            openCityBuilder(city);
          } else {
            showEntry(button);
          }
        },
      });
      // Mode 2 owns the garage markup; apply the shared shell styling at the handoff.
      const garage = appEl.querySelector('.mode2__garage');
      garage?.classList.add('shell-screen', 'shell-panel');
      garage?.querySelector('.mode2__garage-intro')?.prepend(createShellLogo('p'));
      garage?.querySelector('h2')?.classList.add('shell-heading');
      garage?.querySelector('.mode2__start')?.classList.add('shell-action', 'shell-action--primary');
      appEl.querySelector('.mode2__leave')?.classList.add('shell-action');
      if (origin === 'city-builder') teardownBuilder();
      else stopEntryBackdrop();
      currentView = 'race';
      appEl.dataset.view = 'race';
    } catch (cause) {
      if (!disposed && currentView === origin) reportError(`Cannot start race: ${formatErrorMessage(cause)}`);
    } finally {
      raceStarting = false;
      for (const control of launchControls) control.disabled = false;
      if (!disposed && currentView === origin) {
        syncOriginInteraction?.();
        if (hadFocus && document.activeElement === document.body) button.focus();
      }
    }
  }

  const entryButtons = [onePlayerButtonEl, twoPlayerButtonEl, openButtonEl];
  function launchFromEntry(mode: RaceMode, cityId: string, button: HTMLButtonElement): void {
    if (disposed || currentView !== 'entry' || raceStarting) return;
    hideEntryAlert();
    void startRace('entry', cityId, mode, button, entryButtons, (message) => {
      entryAlertEl.textContent = message;
      entryAlertEl.hidden = false;
    });
  }
  const onOnePlayerClick = (): void => launchFromEntry('time-trial', lastOpenedCityId, onePlayerButtonEl);
  const onTwoPlayerClick = (): void => launchFromEntry('split-screen', STARTER_CITY_ID, twoPlayerButtonEl);
  const onOpenClick = (): void => {
    if (!disposed && !raceStarting && currentView === 'entry') openCityBuilder();
  };
  onePlayerButtonEl.addEventListener('click', onOnePlayerClick);
  twoPlayerButtonEl.addEventListener('click', onTwoPlayerClick);
  openButtonEl.addEventListener('click', onOpenClick);
  for (const button of entryButtons) button.addEventListener('keydown', guardRepeatedActivation);

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    onePlayerButtonEl.removeEventListener('click', onOnePlayerClick);
    twoPlayerButtonEl.removeEventListener('click', onTwoPlayerClick);
    openButtonEl.removeEventListener('click', onOpenClick);
    for (const button of entryButtons) button.removeEventListener('keydown', guardRepeatedActivation);
    if (usesWindowLocalStorage) window.removeEventListener('storage', onEntryStorage);
    stopEntryBackdrop();
    teardownBuilder();
    mode2Handle?.dispose();
    mode2Handle = null;
  }

  return {
    element: appEl,
    getView(): AppView {
      return currentView;
    },
    getStage(): CityStageHandle | null {
      return stageHandle;
    },
    getActiveCity(): CityDefinition | null {
      return activeCity;
    },
    getSelectedPieceId(): RoadBlockPieceId | null {
      return selectedTool !== null && isPieceTool(selectedTool) ? selectedTool : null;
    },
    openCityBuilder,
    dispose,
  };
}
