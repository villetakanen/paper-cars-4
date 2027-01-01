import './styles.css';
import { createBuilderNavigation } from '@design/builderNav.js';
import { createMenu, createMenuPlate, setMenuOpen } from '@design/menu/menu.js';
import { version } from '../package.json';
import {
  AIRFIELD_CITY,
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  CityLibraryError,
  DEFAULT_BLOCK_ROTATION,
  STARTER_CITY_ID,
  areCityDefinitionsEqual,
  areCityLayoutsEqual,
  createStarterCity,
  getRoadBlockPiece,
  hasMarkerPrerequisites,
  openCityLibrary,
  validateCityMarkerPrerequisites,
  type BlockRotation,
  type CityDefinition,
  type CityEdit,
  type CityEditAction,
  type CityLibrary,
  type CityLibraryStorage,
  type MarkerCoord,
  type PlacedRoadBlock,
  type RaceMarkerEditPlan,
  type RoadBlockPieceId,
} from './city/index.js';
import { isTileElevationTool, type SculptPlan, type SculptStroke } from './city/sculpt.js';
import {
  MARKING_LABELS,
  MARKING_TOOL_PREFIX,
  type MarkingId,
  type PlacedMarking,
} from './city/markings.js';
import { isElevation, isLargeBend } from './city/elevation.js';
import { HEIGHT_STEP } from './city/profile.js';
import { metres } from './city/scale.js';
import type { Mode2Handle, Mode2Options } from './mode2/mountMode2.js';
import type { MarkerHudConfig } from './mode2/rallyHud.js';
import {
  createRoadPiecesToolbar,
  isEraseTool,
  isMarkerTool,
  isMarkingTool,
  isPaintTool,
  isPieceTool,
  isSculptTool,
  isThumbnailInView,
  MARKER_TOOL_LABELS,
  MARKING_TOOL_LABELS,
  SCULPT_TOOL_LABELS,
  type PlacementTool,
  type RoadPiecesToolbarHandle,
} from './roadToolbar.js';
import {
  mountCityStage,
  type CityStageHandle,
  type CityStagePlacementMode,
  type MountCityStageOptions,
} from './stage/index.js';
import type { CityStageBlockEdit } from './stage/cityStage.js';
import { createShellThumbnailRenderer, mountStarterBackdrop } from './stage/shellPreviews.js';
import { getRoadTool, isSceneryTool, PAINT_TOOL_LABELS, SCENERY_TOOL_LABELS, type RoadTool, type ToolId } from './toolbar/registry.js';
import { createToolbar, type ToolbarHandle } from './toolbar/toolbar.js';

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
  /** Optional hook replacing the default game launch from Builder's race chooser. */
  readonly onBuilderRace?: (mode: 'time-trial' | 'split-screen', city: CityDefinition) => void;
}

export interface OpenRaceOptions {
  readonly mode?: 'time-trial' | 'split-screen';
  readonly skipGarage?: boolean;
  readonly inspect?: boolean;
  readonly hudConfig?: Partial<MarkerHudConfig>;
  readonly onLeave?: () => void;
}

export interface AppController {
  readonly element: HTMLElement;
  getView(): AppView;
  getStage(): CityStageHandle | null;
  getActiveCity(): CityDefinition | null;
  getSelectedPieceId(): RoadBlockPieceId | null;
  openCityBuilder(): CityStageHandle;
  openRace?(options?: OpenRaceOptions): Promise<Mode2Handle | null>;
  getMode2?(): Mode2Handle | null;
  dispose(): void;
}

let mountInstanceCounter = 0;
const TOOLBAR_PLACEMENT_TOOLS = {
  rise: 'elevate',
  lower: 'de-elevate',
  smooth: 'smooth',
  flatten: 'flatten',
  pavement: 'pavement',
  asphalt: 'asphalt',
  rock: 'rock',
  dirt: 'dirt',
  sand: 'sand',
  grass: 'grass',
  woodland: 'woodland',
  industrial: 'industrial',
  'clear-scenery': 'clear-scenery',
  'marking-solid-line': 'marking-solid-line',
  'marking-dashed-line': 'marking-dashed-line',
  'marking-arrow': 'marking-arrow',
  'marking-striped-zone': 'marking-striped-zone',
  'marking-quarter-circle': 'marking-quarter-circle',
  'road-straight': 'road-straight',
  'road-bend': 'road-bend',
  'road-curve': 'road-curve',
  'road-launch-ramp': 'road-launch-ramp',
  'start-finish': 'start-finish',
  'route-checkpoint': 'route-checkpoint',
  'repair-slot': 'repair-slot',
  erase: 'erase',
} as const satisfies Record<ToolId, PlacementTool>;

function paletteToolLabel(tool: PlacementTool): string {
  if (isEraseTool(tool)) {
    return 'Erase';
  }
  if (isMarkerTool(tool)) return MARKER_TOOL_LABELS[tool];
  if (isMarkingTool(tool)) return MARKING_TOOL_LABELS[tool];
  if (isPaintTool(tool)) return PAINT_TOOL_LABELS[tool];
  if (isSceneryTool(tool)) return SCENERY_TOOL_LABELS[tool];
  if (isSculptTool(tool)) return SCULPT_TOOL_LABELS[tool];
  const piece = getRoadBlockPiece(tool);
  return piece?.label ?? tool;
}

function markingIdFromTool(tool: string): MarkingId {
  return tool.slice(MARKING_TOOL_PREFIX.length) as MarkingId;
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

type StageUpdateFailureMode = 'placement' | 'create' | 'switch';

interface BuilderOverlay {
  readonly panel: HTMLElement;
  readonly initialFocus: HTMLElement;
}

function createShellLogo(tag: 'h1' | 'p'): HTMLElement {
  const logo = document.createElement(tag);
  logo.className = 'shell-logo';
  logo.textContent = 'Paper Cars';
  return logo;
}

function createLaunchAction(
  index: string,
  label: string,
  testId: string,
  instanceId: string,
  players?: string,
): HTMLButtonElement {
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'entry-menu__action';
  action.dataset.testid = testId;

  const number = document.createElement('span');
  number.className = 'entry-menu__number';
  number.setAttribute('aria-hidden', 'true');
  number.textContent = index;

  const title = document.createElement('span');
  title.className = 'entry-menu__label';
  title.textContent = label;
  action.append(number, title);

  if (players) {
    const descriptor = document.createElement('span');
    descriptor.className = 'entry-menu__players';
    descriptor.textContent = players;
    descriptor.id = `${testId}-players-${instanceId}`;
    title.id = `${testId}-mode-${instanceId}`;
    action.setAttribute('aria-labelledby', descriptor.id);
    action.setAttribute('aria-describedby', title.id);
    action.append(descriptor);
  }

  return action;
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
  entryEl.className = 'entry-screen';
  entryEl.dataset.testid = 'entry-screen';

  const backdropEl = document.createElement('div');
  backdropEl.className = 'entry-backdrop';
  backdropEl.setAttribute('aria-hidden', 'true');
  backdropEl.inert = true;

  const menuEl = document.createElement('div');
  menuEl.className = 'entry-menu';
  menuEl.dataset.testid = 'entry-card';

  const eyebrowEl = document.createElement('p');
  eyebrowEl.className = 'entry-menu__eyebrow';
  eyebrowEl.textContent = 'Slicks & Stunts over three.js';

  const titleEl = createShellLogo('h1');
  titleEl.classList.add('entry-menu__title');

  const summaryEl = document.createElement('p');
  summaryEl.className = 'entry-menu__summary';
  summaryEl.textContent = 'Build open-grid streets and race across the tracks.';

  const onePlayerButtonEl = createLaunchAction('01', 'Race', 'launch-1-player', instanceId, '1 Player');
  onePlayerButtonEl.classList.add('entry-menu__action--primary');
  const twoPlayerButtonEl = createLaunchAction('02', 'Split-screen', 'launch-2-player', instanceId, '2 Player');
  const openButtonEl = createLaunchAction('03', 'Track Builder', 'open-city-builder', instanceId);
  const playgroundButtonEl = createLaunchAction('04', 'Playground', 'launch-playground', instanceId);

  const entryActionsEl = document.createElement('div');
  entryActionsEl.className = 'entry-menu__actions';
  entryActionsEl.dataset.testid = 'entry-actions';
  entryActionsEl.append(onePlayerButtonEl, twoPlayerButtonEl, openButtonEl, playgroundButtonEl);

  const entryAlertEl = document.createElement('p');
  entryAlertEl.className = 'entry-menu__alert';
  entryAlertEl.dataset.testid = 'entry-alert';
  entryAlertEl.setAttribute('role', 'alert');
  entryAlertEl.hidden = true;

  menuEl.append(eyebrowEl, titleEl, summaryEl, entryActionsEl, entryAlertEl);

  const versionLinkEl = document.createElement('a');
  versionLinkEl.className = 'entry-screen__version';
  versionLinkEl.dataset.testid = 'entry-version-link';
  versionLinkEl.href = 'https://github.com/villetakanen/paper-cars-4';
  versionLinkEl.textContent = `v${version}`;
  versionLinkEl.setAttribute('aria-label', `v${version}, Paper Cars 4 repository on GitHub`);

  // The launch menu repeats the choices in the shared drawer and adds the way into Studio.
  const entryNavigation = createMenu({
    id: `entry-navigation-${instanceId}`,
    label: 'Paper Cars menu',
    testId: 'entry-navigation',
  });
  const entryIdentityEl = document.createElement('div');
  entryIdentityEl.className = 'menu-drawer__identity';
  const entryNavigationTitleEl = document.createElement('p');
  entryNavigationTitleEl.className = 'menu-drawer__title';
  entryNavigationTitleEl.textContent = 'Paper Cars';
  entryIdentityEl.append(entryNavigationTitleEl);
  const entryNavigationPlates = [
    [createMenuPlate('Split-screen'), twoPlayerButtonEl],
    [createMenuPlate('Track Builder'), openButtonEl],
    [createMenuPlate('Race', { primary: true }), onePlayerButtonEl],
  ] as const;
  const [splitScreenPlate, builderPlate, racePlate] = entryNavigationPlates.map(([plate]) => plate);
  entryNavigation.drawer.append(
    entryIdentityEl,
    splitScreenPlate!,
    builderPlate!,
    createMenuPlate('Studio', { href: '/studio/' }),
    racePlate!,
  );

  // The menu button follows the launch choices and version link so Race stays first in keyboard order.
  entryEl.append(backdropEl, menuEl, versionLinkEl, entryNavigation.opener, entryNavigation.scrim, entryNavigation.drawer);
  appEl.append(entryEl);
  root.replaceChildren(appEl);

  function hideEntryAlert(): void {
    entryAlertEl.hidden = true;
    entryAlertEl.textContent = '';
  }

  let currentView: AppView = 'entry';
  let library: CityLibrary | null = null;
  let sessionLibrary: CityLibrary | undefined;

  function getSessionLibrary(): CityLibrary {
    return sessionLibrary ??= openCityLibrary(storage);
  }
  let activeCity: CityDefinition | null = null;
  let lastOpenedCityId = STARTER_CITY_ID;

  function setOpenedCity(city: CityDefinition): void {
    activeCity = city;
    lastOpenedCityId = city.id;
  }

  let selectedTool: PlacementTool | null = null;
  let selectedRoadTool: RoadTool | undefined;
  let selectedRotation: BlockRotation = DEFAULT_BLOCK_ROTATION;
  let sculptHeight = 0;
  let roadStep: number | null = null;
  let roadRise = 0;
  let uphillBendExit = 0;

  function toolLabel(tool: PlacementTool): string {
    return selectedRoadTool?.id === tool ? selectedRoadTool.label : paletteToolLabel(tool);
  }

  function syncStageTool(handle: CityStageHandle | null = stageHandle): void {
    if (!handle) return;
    const editable = !raceStarting && library !== null && !stageRecovering && !stageUpdateFailed && handle.getState() !== 'error';
    handle.setEraseEnabled(editable);
    const tool = editable ? selectedTool : null;
    const piece = tool !== null && isPieceTool(tool) ? tool : null;
    const marking = tool !== null && isMarkingTool(tool) ? tool : null;
    if (tool !== null && isMarkerTool(tool)) handle.setMarkerPlacementType(tool);
    if (marking !== null) handle.setMarkingTool(markingIdFromTool(marking));
    let mode: CityStagePlacementMode = null;
    if (tool !== null) {
      if (isPaintTool(tool)) {
        handle.setPaintTool(tool);
        mode = 'paint';
      } else if (isSceneryTool(tool)) {
        handle.setSceneryTool(tool);
        mode = 'scenery';
      } else if (isSculptTool(tool)) {
        handle.setSculptTool(tool, sculptHeight);
        mode = 'sculpt';
      } else if (isEraseTool(tool)) mode = 'erase';
      else if (marking !== null) mode = 'marking';
      else if (selectedRoadTool) mode = 'roads';
      else mode = piece ? 'piece' : 'marker';
    }
    handle.setPlacementMode(mode);
    const definition = piece ? getRoadBlockPiece(piece) : undefined;
    const largeBend = isLargeBend(definition);
    handle.setSelectionModel(largeBend || marking === 'marking-quarter-circle' ? '2×2' : 'single-cell');
    const canGrade = definition?.roadShape === 'straight' || largeBend;
    handle.setRoadHeight(roadStep, canGrade ? roadRise : 0, uphillBendExit);
    handle.setPlacementPreview(piece, selectedRotation, piece ? toolLabel(piece) : marking ? toolLabel(marking) : undefined);
  }
  let stageHandle: CityStageHandle | null = null;
  let mode2Handle: Mode2Handle | null = null;
  let activeTestDriveHost: HTMLElement | null = null;
  let exitActiveTestDrive: (() => void) | null = null;
  let toolbarHandle: RoadPiecesToolbarHandle | null = null;
  let toolStrip: ToolbarHandle | null = null;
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
      const city = getSessionLibrary().get(lastOpenedCityId);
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
    if (activeTestDriveHost !== null || exitActiveTestDrive !== null) {
      exitActiveTestDrive?.();
    }
    if (stageHandle) {
      return stageHandle;
    }
    const implicitReturnCity = returnCity ?? (mode2Handle ? getSessionLibrary().get(lastOpenedCityId) : undefined);
    if (mode2Handle) {
      mode2Handle.dispose();
      mode2Handle = null;
    }

    let initialStorageError: string | null = null;
    let missingReturnCity = false;
    try {
      library = getSessionLibrary();
      const savedCities = library.list();
      const reopenedCity = implicitReturnCity && savedCities.find((city) => city.id === implicitReturnCity.id);
      missingReturnCity = implicitReturnCity !== undefined && reopenedCity === undefined;
      setOpenedCity(
        reopenedCity ?? savedCities.find((city) => city.id === STARTER_CITY_ID)
          ?? savedCities[0] ?? createStarterCity(),
      );
    } catch (cause) {
      library = null;
      setOpenedCity(implicitReturnCity ?? createStarterCity());
      initialStorageError = formatErrorMessage(cause);
    }

    hideEntryAlert();
    stopEntryBackdrop();
    currentView = 'city-builder';
    appEl.dataset.view = 'city-builder';

    const builderViewEl = document.createElement('main');
    builderViewEl.className = 'city-builder-view';
    builderViewEl.dataset.testid = 'city-builder-view';
    builderViewEl.setAttribute('aria-label', 'Track Builder');

    function makeOverlay(className: string, title: string): BuilderOverlay {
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
      return { panel, initialFocus: heading };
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

    const sheetActions = document.createElement('div');
    sheetActions.className = 'saved-city-sheet__actions';
    const restoreStarter = makeButton('Restore starter city', 'city-builder-action-button');
    const resetAll = makeButton('Reset all cities', 'saved-city-sheet__reset-all');
    sheetActions.append(restoreStarter, resetAll, closeSheetButtonEl);
    savedSheet.panel.append(savedCitiesListEl, createCityFormEl, sheetErrorEl, sheetActions);

    function connectOverlay(button: HTMLButtonElement, panel: HTMLElement): void {
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-expanded', 'false');
    }

    const navigation = createBuilderNavigation({
      id: `builder-navigation-${instanceId}`,
    });
    const navigationScrimEl = navigation.scrim;
    const navigationPanel = navigation.panel;
    const navigationClose = navigation.close;
    const navigationOverlay = { panel: navigationPanel, initialFocus: navigationClose };
    const cityTitleEl = navigation.cityTitle;
    const summaryBadgeEl = navigation.summaryBadge;
    const expandedRace = navigation.race;
    const expandedSavedCities = navigation.savedCities;
    const expandedBack = navigation.back;
    const railEl = navigation.rail;
    const navigationToggle = navigation.toggle;
    const navigationButtons = navigation.buttons;
    connectOverlay(expandedRace, raceChooser.panel);
    connectOverlay(expandedSavedCities, savedSheet.panel);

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

    let overlay: BuilderOverlay | null = null;
    let overlayOpener: HTMLButtonElement | null = null;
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

    const undoHistory: CityEdit[] = [];
    const redoHistory: CityEdit[] = [];
    let strokeOpen = false;
    let strokeEdit: CityEdit | undefined;

    function clearHistory(): void {
      undoHistory.length = 0;
      redoHistory.length = 0;
      strokeEdit = undefined;
    }

    function historyBlocked(): boolean {
      return disposed || currentView !== 'city-builder' || overlay !== null || raceStarting || library === null || strokeOpen ||
        stageHandle?.getState() !== 'ready' || isStageUnavailableForPlacement();
    }

    const undoButton = makeButton('Undo', 'builder-selection-action');
    undoButton.dataset.testid = 'undo-button';
    undoButton.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z');
    undoButton.disabled = true;

    const redoButton = makeButton('Redo', 'builder-selection-action');
    redoButton.dataset.testid = 'redo-button';
    redoButton.setAttribute('aria-keyshortcuts', 'Meta+Shift+Z Control+Shift+Z Control+Y');
    redoButton.disabled = true;

    const deselectButton = makeButton('Deselect', 'builder-selection-action builder-selection-action--deselect');
    deselectButton.dataset.testid = 'deselect-road-piece';
    deselectButton.disabled = true;

    function syncHistoryControls(): void {
      const blocked = historyBlocked();
      undoButton.disabled = blocked || undoHistory.length === 0;
      redoButton.disabled = blocked || redoHistory.length === 0;
    }

    function syncDeselectControl(): void {
      const toolsDisabled = strokeOpen || library === null || isStageUnavailableForPlacement();
      deselectButton.disabled = toolsDisabled || selectedTool === null;
    }

    function syncStrokeControls(): void {
      const toolsDisabled = strokeOpen || library === null || isStageUnavailableForPlacement();
      toolbarHandle?.setDisabled(toolsDisabled);
      toolStrip?.setDisabled(toolsDisabled);
      flattenHeightSelect.disabled = toolsDisabled;
      const navigationBlocked = strokeOpen || raceStarting;
      for (const button of navigationButtons) button.disabled = navigationBlocked;
      driveButton.disabled = navigationBlocked;
      syncDeselectControl();
      syncHistoryControls();
    }

    function finishStroke(): void {
      strokeOpen = false;
      if (strokeEdit && !areCityDefinitionsEqual(strokeEdit.before, strokeEdit.after)) {
        undoHistory.push(strokeEdit);
        redoHistory.length = 0;
      }
      strokeEdit = undefined;
      syncStrokeControls();
    }

    function syncWorkspaceInteraction(): void {
      const blocked = overlay !== null || raceStarting;
      railEl.inert = blocked;
      workspaceEl.inert = blocked;
      if (blocked) toolStrip?.closeGroup();
      syncHistoryControls();
      if (!overlay) syncStageTool();
    }

    function openOverlay(next: BuilderOverlay, opener: HTMLButtonElement, focusTarget = next.initialFocus): void {
      overlay = next;
      overlayOpener = opener;
      next.panel.hidden = false;
      navigationScrimEl.hidden = next !== navigationOverlay;
      opener.setAttribute('aria-expanded', 'true');
      // Navigation leaves the armed tool and its camera framing intact.
      if (next !== navigationOverlay) stageHandle?.setPlacementMode(null);
      syncWorkspaceInteraction();
      focusTarget.focus();
    }

    function closeOverlay(): HTMLButtonElement | undefined {
      if (!overlay) return;
      const opener = overlayOpener;
      if (overlay === savedSheet) {
        sheetRevision += 1;
        sheetCities = null;
        savedCitiesListEl.replaceChildren();
        sheetErrorEl.hidden = true;
      }
      overlay.panel.hidden = true;
      navigationScrimEl.hidden = true;
      overlay = null;
      overlayOpener = null;
      chooserCityId = null;
      syncWorkspaceInteraction();
      opener?.setAttribute('aria-expanded', 'false');
      const returnFocus = opener?.getClientRects().length ? opener : navigationToggle;
      returnFocus.focus();
      return returnFocus;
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
        const empty = city.blocks.length === 0 && !city.terrain?.length && !city.scenery?.length;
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
      if (focusedCity !== undefined) (focusTarget ?? savedSheet.initialFocus).focus();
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
          return 'Erase tool active · Click or tap twice to erase a block and auto-save. You can also right-click.';
        }
        if (isMarkerTool(selectedTool)) {
          return `Selected ${toolLabel(selectedTool)} · Click a road deck to place, replace, or remove and auto-save.`;
        }
        if (isMarkingTool(selectedTool)) {
          return `Selected ${toolLabel(selectedTool)} (${selectedRotation}°) · Click or tap twice on painted ground or a road deck to place and auto-save. R turns clockwise, L turns counterclockwise.`;
        }
        if (isPaintTool(selectedTool) || isSceneryTool(selectedTool)) {
          if (selectedTool === 'clear-scenery') {
            return 'Clear scenery · Click to clear and auto-save. On touch, tap to preview and tap again to clear.';
          }
          return `Selected ${toolLabel(selectedTool)} · Click to paint and auto-save. On touch, tap to preview and tap again to paint.`;
        }
        if (isSculptTool(selectedTool)) {
          if (isTileElevationTool(selectedTool)) {
            const direction = selectedTool === 'elevate' ? 'up' : 'down';
            return `${toolLabel(selectedTool)} · Click to move a tile and its contents ${direction} ${metres(HEIGHT_STEP)} m.`;
          }
          if (selectedTool === 'flatten') {
            return `Flatten to ${metres(sculptHeight * HEIGHT_STEP)} m (step ${sculptHeight}) · Click or drag over terrain.`;
          }
          if (selectedTool === 'smooth') return 'Smooth · Drag in a straight line between two heights.';
          return `${toolLabel(selectedTool)} · Click or drag over terrain to move it one step.`;
        }
        const action = selectedTool === 'overhead-lights' ? 'place' : 'place or replace';
        return `Selected ${toolLabel(selectedTool)} (${selectedRotation}°) · Click or tap twice to ${action} and auto-save. R turns clockwise, L turns counterclockwise.`;
      }
      return `Inspecting "${cityName}" · Select an editing tool (right-click any block to erase).`;
    }

    function transitionToStorageUnavailable(cause: unknown): void {
      library = null;
      clearHistory();
      syncHistoryControls();
      syncToolSelection(null);
      toolbarHandle?.setDisabled(true);
      toolStrip?.setDisabled(true);
      flattenHeightSelect.disabled = true;
      syncStageTool();
      syncCityNavigation();
      syncRecoveryButtons();
      const detail = formatErrorMessage(cause);
      showAppError(
        `Could not load saved cities from browser storage: ${detail} Existing saved data was not modified.`,
      );
      setStatus(buildDefaultStatusForCurrentState());
    }

    function syncCityNavigation(knownCities?: readonly CityDefinition[]): boolean {
      const city = activeCity!;
      cityTitleEl.textContent = city.name;

      if (library === null) {
        summaryBadgeEl.textContent = 'Storage unavailable · Read-only';
        summaryBadgeEl.dataset.readiness = 'unavailable';

        renderCitySheet([]);
        newCityInputEl.disabled = true;
        createCityButtonEl.disabled = restoreStarter.disabled = resetAll.disabled = true;
        syncToolSelection(null);
        toolbarHandle?.setDisabled(true);
        toolStrip?.setDisabled(true);
        flattenHeightSelect.disabled = true;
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
      createCityButtonEl.disabled = restoreStarter.disabled = resetAll.disabled = false;
      syncStrokeControls();
      return true;
    }

    function rotateSelectedPiece(direction: 1 | -1): void {
      if (disposed || overlay || raceStarting || strokeOpen || library === null || isStageUnavailableForPlacement()) {
        return;
      }
      if (selectedTool !== null && (isPaintTool(selectedTool) || isSceneryTool(selectedTool) || isSculptTool(selectedTool))) return;
      selectedRotation = ((selectedRotation + direction * 90 + 360) % 360) as BlockRotation;
      toolbarHandle?.setRotation(selectedRotation);
      clearAppError();
      syncStageTool();
      if (selectedTool !== null && isPieceTool(selectedTool)) {
        setStatus(
          `Rotated ${toolLabel(selectedTool)} to ${selectedRotation}° · Click or tap twice to ${selectedTool === 'overhead-lights' ? 'place' : 'place or replace'}.`,
        );
      } else if (selectedTool !== null && isMarkingTool(selectedTool)) {
        setStatus(
          `Rotated ${toolLabel(selectedTool)} to ${selectedRotation}° · Click or tap twice on painted ground or a road deck to place.`,
        );
      } else {
        setStatus(`Placement rotation set to ${selectedRotation}°.`);
      }
    }

    function syncFlattenHeightControl(): void {
      const active = selectedTool === 'flatten';
      flattenHeightControlEl.hidden = !active;
      flattenHeightSelect.value = String(sculptHeight);
    }

    function syncToolSelection(tool: PlacementTool | null, stripTool: ToolId | null = null): void {
      selectedTool = tool;
      selectedRoadTool = getRoadTool(stripTool);
      toolbarHandle?.setSelectedTool(tool, selectedRoadTool !== undefined);
      toolStrip?.setActiveTool(stripTool);
      syncDeselectControl();
      syncFlattenHeightControl();
    }

    function selectTool(tool: PlacementTool | null, stripTool: ToolId | null = null): void {
      if (disposed || overlay || raceStarting || strokeOpen || library === null || isStageUnavailableForPlacement()) return;
      syncToolSelection(tool, stripTool);
      clearAppError();
      syncStageTool();
      setStatus(buildDefaultStatusForCurrentState());
    }

    const flattenHeightControlEl = document.createElement('div');
    flattenHeightControlEl.className = 'builder-flatten-height';
    flattenHeightControlEl.dataset.testid = 'flatten-height-control';
    flattenHeightControlEl.hidden = true;

    const flattenHeightLabelEl = document.createElement('label');
    flattenHeightLabelEl.className = 'builder-flatten-height__label';
    const flattenHeightSelectId = `flatten-height-picker-${instanceId}`;
    flattenHeightLabelEl.htmlFor = flattenHeightSelectId;
    flattenHeightLabelEl.textContent = 'Flatten height';

    const flattenHeightSelect = document.createElement('select');
    flattenHeightSelect.id = flattenHeightSelectId;
    flattenHeightSelect.className = 'city-library-select builder-flatten-height__select';
    flattenHeightSelect.dataset.testid = 'flatten-height-picker';
    for (let height = 0; isElevation(height); height++) {
      const option = document.createElement('option');
      option.value = String(height);
      option.textContent = `${metres(height * HEIGHT_STEP)} m (step ${height})`;
      flattenHeightSelect.append(option);
    }
    flattenHeightSelect.value = String(sculptHeight);
    const onFlattenHeightChange = (): void => {
      if (disposed || overlay || raceStarting || strokeOpen || library === null ||
          isStageUnavailableForPlacement() || selectedTool !== 'flatten') return;
      sculptHeight = Number(flattenHeightSelect.value);
      clearAppError();
      syncStageTool();
      setStatus(buildDefaultStatusForCurrentState());
    };
    flattenHeightSelect.addEventListener('change', onFlattenHeightChange);
    builderCleanupListeners.push(() =>
      flattenHeightSelect.removeEventListener('change', onFlattenHeightChange),
    );
    flattenHeightControlEl.append(flattenHeightLabelEl, flattenHeightSelect);

    toolbarHandle = createRoadPiecesToolbar({
      idSuffix: instanceId,
      initialRotation: selectedRotation,
      renderThumbnail: (pieceId, isVisible) => getThumbnailRenderer().piece(pieceId, isVisible),
      onSelectTool: (tool) => selectTool(tool),
      onRoadHeightChange: (step, rise, uphillExit) => {
        if (disposed || overlay || raceStarting || strokeOpen || library === null || isStageUnavailableForPlacement()) return;
        roadStep = step;
        roadRise = rise;
        uphillBendExit = uphillExit;
        clearAppError();
        syncStageTool();
        setStatus(buildDefaultStatusForCurrentState());
      },
      onRotate: rotateSelectedPiece,
      onFocusStage: () => getFocusableStage()?.focus(),
    });
    toolStrip = createToolbar({
      idSuffix: instanceId,
      onSelectTool: (tool) => selectTool(tool === null ? null : TOOLBAR_PLACEMENT_TOOLS[tool], tool),
    });

    workbenchEl.append(feedbackBarEl, toolbarHandle.element);
    const rotateButton = toolbarHandle.rotateButton;

    const selectionActionsEl = document.createElement('div');
    selectionActionsEl.className = 'builder-selection-actions';
    selectionActionsEl.dataset.testid = 'builder-selection-actions';
    selectionActionsEl.append(rotateButton, undoButton, redoButton, deselectButton);

    bindClick(undoButton, () => applyHistory('Undo'));
    bindClick(redoButton, () => applyHistory('Redo'));
    bindClick(deselectButton, () => {
      if (selectedTool !== null) selectTool(null);
    });

    const driveButton = makeButton('DRIVE', 'builder-drive-button');
    driveButton.dataset.testid = 'builder-drive-button';

    // 3. 3D Stage Host
    const stageHostEl = document.createElement('div');
    stageHostEl.className = 'city-builder-stage-host';
    stageHostEl.dataset.testid = 'city-stage-host';

    const leftControlsEl = document.createElement('div');
    leftControlsEl.className = 'builder-left-controls';
    leftControlsEl.append(toolStrip.element);
    workspaceEl.append(stageHostEl, leftControlsEl, flattenHeightControlEl, workbenchEl, selectionActionsEl, driveButton);
    builderViewEl.append(railEl, workspaceEl, navigationScrimEl, navigationPanel, savedSheet.panel, raceChooser.panel);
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
      syncCityNavigation();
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

    function publishSavedEdit(city: CityDefinition, announcement: string): void {
      activeCity = city;
      syncCityNavigation();
      setStatus(`Auto-saved to "${city.name}" · Updating city stage…`);

      const currentHandle = stageHandle;
      if (!currentHandle) return;
      const requestEpoch = ++cityEpoch;
      void currentHandle.updateCity(city).then(
        () => {
          if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle ||
              isStageUnavailableForPlacement()) return;
          setStatus(announcement);
        },
        (cause: unknown) => {
          if (disposed || requestEpoch !== cityEpoch || currentHandle !== stageHandle) return;
          transitionToStageUpdateFailure(currentHandle, city, cause, 'placement');
        },
      );
    }

    function syncCityAfterRejectedEdit(rejection: string): void {
      if (!library || !activeCity) return;
      let latestCities: readonly CityDefinition[];
      try {
        latestCities = library.list();
      } catch (cause) {
        transitionToStorageUnavailable(cause);
        return;
      }
      const latestCity = latestCities.find((entry) => entry.id === activeCity!.id);
      if (!latestCity) {
        const fallbackCity = latestCities.find((entry) => entry.id === STARTER_CITY_ID) ??
          latestCities[0] ?? createStarterCity();
        activateCity(
          fallbackCity,
          `Opened "${fallbackCity.name}" because "${activeCity.name}" is no longer in saved cities.`,
        );
        return;
      }
      if (!areCityDefinitionsEqual(activeCity, latestCity)) {
        activateCity(latestCity, rejection);
        return;
      }
      setStatus(rejection);
    }

    function saveStageEdit(
      action: CityEditAction,
      messages: {
        readonly error: string;
        readonly failed: string;
        readonly rejected: string;
        readonly saved: string;
      },
    ): void {
      if (!library || !activeCity) return;
      clearAppError();
      let edit: CityEdit | undefined;
      try {
        edit = library.applyEdit(activeCity.id, action);
      } catch (cause) {
        if (syncCityNavigation()) {
          showAppError(`${messages.error}: ${formatErrorMessage(cause)}`);
          setStatus(messages.failed);
        }
        return;
      }
      if (!edit) {
        syncCityAfterRejectedEdit(messages.rejected);
        return;
      }
      if (!areCityDefinitionsEqual(activeCity, edit.before)) clearHistory();
      if (strokeOpen) {
        strokeEdit = { before: strokeEdit?.before ?? edit.before, after: edit.after };
      } else {
        undoHistory.push(edit);
        redoHistory.length = 0;
      }
      publishSavedEdit(edit.after, messages.saved);
    }

    function handleStageEraseCell(coord: PlacedRoadBlock, sourceStage: CityStageHandle): void {
      if (disposed || currentView !== 'city-builder' || overlay || raceStarting || sourceStage !== stageHandle ||
          isStageUnavailableForPlacement() || !activeCity) return;
      const cityName = activeCity.name;
      saveStageEdit({ kind: 'erase', target: coord }, {
        error: `Could not auto-save removal at (${coord.x}, ${coord.z}) in "${cityName}"`,
        failed: `Save failed for "${cityName}" — removal was not applied.`,
        rejected: `No placed block to erase at (${coord.x}, ${coord.z}).`,
        saved: `Erased block at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`,
      });
    }

    function handleStageEraseMarking(target: PlacedMarking, sourceStage: CityStageHandle): void {
      if (disposed || currentView !== 'city-builder' || overlay || raceStarting || sourceStage !== stageHandle ||
          isStageUnavailableForPlacement() || !activeCity) return;
      const cityName = activeCity.name;
      const label = MARKING_LABELS[target.id];
      saveStageEdit({ kind: 'erase-marking', target }, {
        error: `Could not auto-save removal of ${label} at (${target.x}, ${target.z}) in "${cityName}"`,
        failed: `Save failed for "${cityName}" — marking removal was not applied.`,
        rejected: `No ${label} to erase at (${target.x}, ${target.z}).`,
        saved: `Erased ${label} at (${target.x}, ${target.z}) · Auto-saved to "${cityName}".`,
      });
    }

    function handleStageMarkerEdit(plan: RaceMarkerEditPlan, sourceStage: CityStageHandle): void {
      if (disposed || currentView !== 'city-builder' || overlay || raceStarting || sourceStage !== stageHandle ||
          isStageUnavailableForPlacement() || !activeCity || selectedTool === null || !isMarkerTool(selectedTool) ||
          plan.type !== selectedTool) return;
      const { coord } = plan;
      const cityName = activeCity.name;
      const label = toolLabel(plan.type);
      const relocated = plan.type === 'start-finish'
        && plan.operation !== 'remove'
        && plan.removed.some((marker) => marker.type === 'start-finish');
      const saved = plan.operation === 'remove'
        ? `Removed ${label} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`
        : plan.operation === 'replace'
          ? `Replaced marker with ${label} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`
          : relocated
            ? `Moved ${label} to (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`
            : `Placed ${label} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`;
      saveStageEdit({ kind: 'marker-plan', plan, expected: activeCity }, {
        error: `Could not auto-save ${label} at (${coord.x}, ${coord.z}) in "${cityName}"`,
        failed: `Save failed for "${cityName}" — marker edit was not applied.`,
        rejected: `Cannot edit ${label} at (${coord.x}, ${coord.z}) — choose an eligible road deck at the selected height.`,
        saved,
      });
    }

    function handleStageTargetCell(coord: MarkerCoord, sourceStage: CityStageHandle, edit?: CityStageBlockEdit): void {
      if (disposed || currentView !== 'city-builder' || overlay || raceStarting || sourceStage !== stageHandle ||
          isStageUnavailableForPlacement() || !activeCity || selectedTool === null) return;

      if (isEraseTool(selectedTool)) {
        if (edit?.kind === 'erase') handleStageEraseCell(edit.target, sourceStage);
        else if (edit?.kind === 'erase-marking') handleStageEraseMarking(edit.target, sourceStage);
        return;
      }

      const tool = selectedTool;
      if (isSculptTool(tool) || isMarkerTool(tool)) return;
      const cityName = activeCity.name;
      if (isMarkingTool(tool)) {
        if (edit?.kind !== 'place-marking') return;
        const label = MARKING_LABELS[edit.marking.id];
        saveStageEdit({ kind: 'place-marking', marking: edit.marking }, {
          error: `Could not auto-save ${label} at (${coord.x}, ${coord.z}) in "${cityName}"`,
          failed: `Save failed for "${cityName}" — marking was not applied.`,
          rejected: `Cannot place ${label} at (${coord.x}, ${coord.z}) — choose supported painted ground or a road deck.`,
          saved: `Placed ${label} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`,
        });
        return;
      }
      if (isPaintTool(tool)) {
        saveStageEdit({ kind: 'paint', coord, paint: tool }, {
          error: `Could not auto-save ground paint at (${coord.x}, ${coord.z}) in "${cityName}"`,
          failed: `Save failed for "${cityName}" — ground paint was not applied.`,
          rejected: `Ground paint is unchanged at (${coord.x}, ${coord.z}).`,
          saved: `Painted ${tool} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`,
        });
        return;
      }
      if (isSceneryTool(tool)) {
        const change = tool === 'clear-scenery' ? 'Cleared scenery' : `Painted ${SCENERY_TOOL_LABELS[tool]}`;
        saveStageEdit({ kind: 'paint-scenery', coord, tool }, {
          error: `Could not auto-save scenery at (${coord.x}, ${coord.z}) in "${cityName}"`,
          failed: `Save failed for "${cityName}" — scenery is unchanged.`,
          rejected: `Scenery is unchanged at (${coord.x}, ${coord.z}).`,
          saved: `${change} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`,
        });
        return;
      }
      const pieceLabel = toolLabel(tool);
      if (edit?.kind !== 'place') return;
      if (!selectedRoadTool && edit.plan.candidate.pieceId !== tool) return;
      saveStageEdit({ kind: 'place-plan', plan: edit.plan, expected: activeCity }, {
        error: `Could not auto-save ${pieceLabel} at (${coord.x}, ${coord.z}) in "${cityName}"`,
        failed: `Save failed for "${cityName}" — placement was not applied.`,
        rejected: `Cannot place ${pieceLabel} at (${coord.x}, ${coord.z}) — choose a grid cell.`,
        saved: `Placed ${pieceLabel} at (${coord.x}, ${coord.z}) · Auto-saved to "${cityName}".`,
      });
    }

    function handleStageSculpt(stroke: SculptStroke, reason?: string, plan?: SculptPlan): void {
      if (disposed || currentView !== 'city-builder' || overlay || raceStarting || !activeCity || !library ||
          isStageUnavailableForPlacement()) return;
      const elevation = isTileElevationTool(stroke.tool);
      const target = elevation ? 'tile' : 'terrain';
      const action = stroke.tool === 'elevate' ? 'raise' : stroke.tool === 'de-elevate' ? 'lower' : 'sculpt';
      if (reason) {
        clearAppError();
        setStatus(`Cannot ${action} ${target} · ${reason}`);
        return;
      }
      const { name } = activeCity;
      const saved = stroke.tool === 'elevate' ? 'Raised tile' : stroke.tool === 'de-elevate' ? 'Lowered tile' : 'Sculpted terrain';
      const unchanged = elevation ? 'Tile is unchanged.' : 'Terrain is unchanged.';
      saveStageEdit(plan ? { kind: 'sculpt-plan', plan, expected: activeCity } : { kind: 'sculpt', stroke }, {
        error: `Could not auto-save ${target} in "${name}"`,
        failed: `Save failed for "${name}" · ${unchanged}`,
        rejected: unchanged,
        saved: `${saved} · Auto-saved to "${name}".`,
      });
    }

    function applyHistory(direction: 'Undo' | 'Redo'): void {
      if (!library || !activeCity || historyBlocked()) return;
      const undo = direction === 'Undo';
      const source = undo ? undoHistory : redoHistory;
      const destination = undo ? redoHistory : undoHistory;
      const edit = source.at(-1);
      if (!edit) return;
      const expected = undo ? edit.after : edit.before;
      const target = undo ? edit.before : edit.after;

      clearAppError();
      let restored: CityDefinition | undefined;
      try {
        restored = library.restoreLayout(expected, target);
      } catch (cause) {
        if (syncCityNavigation()) {
          showAppError(`Could not auto-save ${direction.toLowerCase()} in "${expected.name}": ${formatErrorMessage(cause)}`);
          setStatus(`Save failed for "${expected.name}".`);
        }
        return;
      }
      if (!restored) {
        clearHistory();
        syncHistoryControls();
        syncCityAfterRejectedEdit('The saved city changed before the edit could be restored.');
        return;
      }
      source.pop();
      destination.push(edit);
      const result = undo ? 'Undid' : 'Redid';
      publishSavedEdit(restored, `${result} edit · Auto-saved to "${restored.name}".`);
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
      finishStroke();
      stageHostEl.replaceChildren();
      stageHostEl.hidden = false;

      syncCityNavigation();
      if (request.loadingStatus !== undefined) {
        setStatus(request.loadingStatus);
      }

      let mountedHandle: CityStageHandle | null = null;
      const stageOptions: MountCityStageOptions = {
        // Include the feedback bar and standalone controls so hovering them preserves the selection.
        toolControls: [workbenchEl, selectionActionsEl, driveButton, flattenHeightControlEl],
        onSelectionChange: options.onSelectionChange,
        onSelectionConfirm: options.onSelectionConfirm,
        eraseEnabled: false,
        assetBaseUrl: options.assetBaseUrl,
        preserveDrawingBuffer: options.preserveDrawingBuffer,
        onStrokeStart: () => {
          if (mountedHandle === null || mountedHandle !== stageHandle || historyBlocked()) return;
          strokeOpen = true;
          syncStrokeControls();
        },
        onStrokeEnd: () => {
          if (mountedHandle !== null && mountedHandle === stageHandle) finishStroke();
        },
        onSculpt: (stroke, reason, plan) => {
          if (disposed || currentView !== 'city-builder' || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) return;
          handleStageSculpt(stroke, reason, plan);
          options.onSculpt?.(stroke, reason);
        },
        onMarkerEdit: (plan) => {
          if (disposed || currentView !== 'city-builder' || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageMarkerEdit(plan, mountedHandle);
        },
        onTargetCell: (coord, edit) => {
          if (disposed || currentView !== 'city-builder' || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageTargetCell(coord, mountedHandle, edit);
          if (edit) options.onTargetCell?.(coord, edit);
          else options.onTargetCell?.(coord);
        },
        onEraseCell: (_coord, target) => {
          if (disposed || currentView !== 'city-builder' || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageEraseCell(target, mountedHandle);
        },
        onEraseMarking: (target) => {
          if (disposed || currentView !== 'city-builder' || raceStarting || overlay || mountedHandle === null || mountedHandle !== stageHandle) {
            return;
          }
          handleStageEraseMarking(target, mountedHandle);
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
          syncCityNavigation();
          syncRecoveryButtons();
          setStatus(
            `Stage rendering failed for "${activeCity!.name}" · Use Retry stage or switch saved cities to reopen.`,
          );
          return;
        }

        syncCityNavigation();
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

      if (!activeCity || !areCityDefinitionsEqual(activeCity, nextCity)) {
        clearHistory();
        if (strokeOpen) stageHandle?.setPlacementMode(null);
      }
      setOpenedCity(nextCity);
      clearAppError();
      syncCityNavigation();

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

    function canNavigate(): boolean {
      return !disposed && !raceStarting && !strokeOpen && currentView === 'city-builder'
        && (overlay === null || overlay === navigationOverlay);
    }

    bindClick(navigationToggle, () => {
      if (!canNavigate() || overlay) return;
      openOverlay(navigationOverlay, navigationToggle);
    });
    bindClick(navigationClose, closeOverlay);
    const dismissNavigation = (): void => {
      if (overlay === navigationOverlay) closeOverlay();
    };
    navigationScrimEl.addEventListener('click', dismissNavigation);
    builderCleanupListeners.push(() => navigationScrimEl.removeEventListener('click', dismissNavigation));

    bindClick(expandedSavedCities, () => {
      if (!canNavigate()) return;
      dismissNavigation();
      openOverlay(savedSheet, expandedSavedCities);
      if (library === null) showAppError('Saved cities are unavailable. Close the sheet to retry loading storage.');
      syncCityNavigation();
    });
    bindClick(closeSheetButtonEl, closeOverlay);
    bindClick(restoreStarter, () => resetCities('starter'));
    bindClick(resetAll, () => resetCities('all'));

    function resetCities(scope: 'starter' | 'all'): void {
      if (disposed || overlay !== savedSheet || !library || raceStarting) return;
      const warning = scope === 'all'
        ? 'Reset all cities? This permanently deletes every custom city and restores the original starter city. This cannot be undone.'
        : 'Restore the starter city? Your edits to it will be permanently lost. Custom cities will be kept.';
      if (!window.confirm(warning)) return;

      let starter: CityDefinition;
      try {
        starter = library.resetToDefaults(scope);
      } catch (cause) {
        if (syncCityNavigation()) showAppError(`Could not reset cities: ${formatErrorMessage(cause)}`);
        return;
      }
      clearHistory();
      closeOverlay();
      activateCity(starter, scope === 'all' ? 'All cities reset to defaults.' : 'Starter city restored.');
    }

    bindClick(expandedRace, () => {
      if (!canNavigate() || activeCity === null) return;
      dismissNavigation();
      clearAppError();
      try {
        readRaceCity(activeCity.id);
      } catch (cause) {
        showAppError(`Cannot start race: ${formatErrorMessage(cause)}`);
        return;
      }
      chooserCityId = activeCity.id;
      openOverlay(raceChooser, expandedRace);
    });
    const launchFromBuilder = (mode: RaceMode): void => {
      if (disposed || raceStarting || overlay !== raceChooser || chooserCityId === null) return;
      const cityId = chooserCityId;
      const focusTarget = closeOverlay() ?? navigationToggle;
      if (activeCity?.id !== cityId) {
        showAppError('Cannot start race: The requested city is no longer open.');
        return;
      }
      if (options.onBuilderRace) {
        let city: CityDefinition;
        try {
          city = readRaceCity(cityId);
        } catch (cause) {
          showAppError(`Cannot start race: ${formatErrorMessage(cause)}`);
          return;
        }
        options.onBuilderRace(mode, city);
        return;
      }
      void startRace('city-builder', cityId, mode, focusTarget, navigationButtons, showAppError, syncWorkspaceInteraction);
    };
    bindClick(soloModeButtonEl, () => launchFromBuilder('time-trial'));
    bindClick(splitModeButtonEl, () => launchFromBuilder('split-screen'));
    bindClick(cancelModeButtonEl, closeOverlay);
    bindClick(expandedBack, () => {
      if (!canNavigate()) return;
      teardownBuilder();
      showEntry(openButtonEl);
    });

    const stopDriveEventPropagation = (event: Event): void => {
      event.stopPropagation();
    };
    driveButton.addEventListener('pointerdown', stopDriveEventPropagation);
    driveButton.addEventListener('pointerup', stopDriveEventPropagation);
    driveButton.addEventListener('touchstart', stopDriveEventPropagation);
    driveButton.addEventListener('click', stopDriveEventPropagation);
    builderCleanupListeners.push(
      () => driveButton.removeEventListener('pointerdown', stopDriveEventPropagation),
      () => driveButton.removeEventListener('pointerup', stopDriveEventPropagation),
      () => driveButton.removeEventListener('touchstart', stopDriveEventPropagation),
      () => driveButton.removeEventListener('click', stopDriveEventPropagation),
    );

    async function startTestDrive(): Promise<void> {
      if (disposed || raceStarting || strokeOpen || overlay !== null || currentView !== 'city-builder' || activeCity === null) {
        return;
      }
      raceStarting = true;
      driveButton.disabled = true;
      railEl.inert = true;
      workspaceEl.inert = true;
      toolStrip?.closeGroup();
      clearAppError();

      const hostEl = document.createElement('div');
      hostEl.className = 'test-drive-host';
      hostEl.dataset.testid = 'test-drive-host';
      hostEl.dataset.view = 'city-builder';
      let launched = false;
      let exitedSynchronously = false;
      let handle: Mode2Handle | undefined;
      let exitTestDrive: (() => void) | undefined;

      const restoreBuilderFromTestDrive = (): void => {
        exitedSynchronously = true;
        if (handle && mode2Handle === handle) mode2Handle = null;
        if (activeTestDriveHost === hostEl) activeTestDriveHost = null;
        if (exitTestDrive && exitActiveTestDrive === exitTestDrive) exitActiveTestDrive = null;
        hostEl.remove();
        if (disposed) return;
        currentView = 'city-builder';
        appEl.dataset.view = 'city-builder';
        builderViewEl.inert = false;
        builderViewEl.removeAttribute('aria-hidden');
        builderViewEl.style.visibility = '';
        raceStarting = false;
        railEl.inert = overlay !== null;
        workspaceEl.inert = overlay !== null;
        syncStrokeControls();
        syncRecoveryButtons();
        if (!overlay) syncStageTool();
        const returnFocus = driveButton.getClientRects().length ? driveButton : navigationToggle;
        returnFocus.focus();
      };

      try {
        const { mountFreeDrive } = await import('./mode2/freeDrive.js');
        if (disposed || currentView !== 'city-builder' || overlay !== null || activeCity === null) {
          return;
        }
        appEl.append(hostEl);
        const citySnapshot = activeCity;
        const mounted = mountFreeDrive(hostEl, citySnapshot, {
          assetBaseUrl: options.assetBaseUrl,
          storage,
          onLeave: restoreBuilderFromTestDrive,
        });
        handle = mounted;
        exitTestDrive = () => {
          mounted.dispose();
          restoreBuilderFromTestDrive();
        };
        launched = true;
        if (!exitedSynchronously) {
          activeTestDriveHost = hostEl;
          mode2Handle = mounted;
          exitActiveTestDrive = exitTestDrive;
          builderViewEl.inert = true;
          builderViewEl.setAttribute('aria-hidden', 'true');
          builderViewEl.style.visibility = 'hidden';
          currentView = 'race';
          appEl.dataset.view = 'race';
        }
      } catch (cause) {
        hostEl.remove();
        if (!disposed && currentView === 'city-builder') {
          showAppError(`Cannot start Test Drive: ${formatErrorMessage(cause)}`);
        }
      } finally {
        if (!launched || exitedSynchronously) {
          raceStarting = false;
          if (!disposed && currentView === 'city-builder') {
            railEl.inert = overlay !== null;
            workspaceEl.inert = overlay !== null;
            syncStrokeControls();
            if (document.activeElement === document.body) {
              (driveButton.getClientRects().length ? driveButton : navigationToggle).focus();
            }
          }
        } else {
          raceStarting = false;
        }
      }
    }
    bindClick(driveButton, () => {
      void startTestDrive();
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
        syncCityNavigation();
        showAppError('Selected city could not be found in saved cities.');
        return;
      }
      let pieceNote = 'Select a piece in Road pieces to edit streets.';
      if (selectedTool !== null) {
        pieceNote = isPaintTool(selectedTool) || isSceneryTool(selectedTool) || isSculptTool(selectedTool)
          ? `Selected ${toolLabel(selectedTool)}.`
          : `Ready to place ${toolLabel(selectedTool)}.`;
      }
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
        syncCityNavigation();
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
        const storageReadable = syncCityNavigation();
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
      let pieceNote = 'Select a piece in the palette to place your first road.';
      if (selectedTool !== null) {
        if (isPaintTool(selectedTool) || isSceneryTool(selectedTool) || isSculptTool(selectedTool)) {
          pieceNote = `Selected ${toolLabel(selectedTool)}.`;
        }
        else if (isPieceTool(selectedTool)) {
          pieceNote = `Click or tap twice to place ${toolLabel(selectedTool)} (${selectedRotation}°).`;
        }
      }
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
        const loadedLibrary = getSessionLibrary();
        const cities = loadedLibrary.list();
        const initialCity =
          loadedLibrary.get(STARTER_CITY_ID) ?? cities[0] ?? createStarterCity();
        library = loadedLibrary;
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
            if (!areCityDefinitionsEqual(activeCity, canonical)) clearHistory();
            activeCity = canonical;
          } else {
            const cities = library.list();
            clearHistory();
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
            (event.shiftKey && focused === overlay.initialFocus)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
        return;
      }
      if (raceStarting || isStageUnavailableForPlacement() || isEditableEventTarget(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      const undoKey = key === 'z' && (event.ctrlKey || event.metaKey);
      const redoKey = key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!event.altKey && (undoKey || redoKey) && library !== null) {
        event.preventDefault();
        if (!event.repeat) applyHistory(redoKey || event.shiftKey ? 'Redo' : 'Undo');
        return;
      }
      if (strokeOpen) return;
      if (event.key === 'Escape') {
        if (toolStrip?.closeGroup(true)) {
          event.preventDefault();
          return;
        }
        if (selectedTool === null) {
          return;
        }
        syncToolSelection(null);
        syncStageTool();
        setStatus(buildDefaultStatusForCurrentState());
        return;
      }
      if (
        (key === 'r' || key === 'l') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        library !== null
      ) {
        event.preventDefault();
        if (!event.repeat) rotateSelectedPiece(key === 'r' ? 1 : -1);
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
          nextLibrary = getSessionLibrary();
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

        if (activeCityChanged) {
          clearHistory();
          if (strokeOpen) {
            stageHandle?.setPlacementMode(null);
            if (!overlay) syncStageTool();
          }
        }
        setOpenedCity(targetCity);
        syncCityNavigation(cities);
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
    syncCityNavigation();
    if (initialStorageError !== null) {
      showAppError(
        `Could not load saved cities from browser storage: ${initialStorageError} Existing saved data was not modified.`,
      );
    } else if (missingReturnCity && returnCity) {
      showAppError(`“${returnCity.name}” is no longer available in saved cities. Opened “${activeCity!.name}” instead.`);
    }
    setStatus(buildDefaultStatusForCurrentState());

    const handle = mountStageForActiveCity();
    if (returnCity && !missingReturnCity) {
      openOverlay(navigationOverlay, navigationToggle, expandedRace);
    } else {
      navigationToggle.focus();
    }
    return handle;
  }

  function teardownBuilder(): void {
    cityEpoch += 1;
    if (activeTestDriveHost) {
      activeTestDriveHost.remove();
      activeTestDriveHost = null;
    }
    exitActiveTestDrive = null;
    for (const remove of builderCleanupListeners) {
      remove();
    }
    builderCleanupListeners.length = 0;
    toolbarHandle?.dispose();
    toolbarHandle = null;
    toolStrip?.dispose();
    toolStrip = null;
    stageHandle?.dispose();
    stageHandle = null;
    stageRecovering = false;
    stageUpdateFailed = false;
    selectedTool = null;
    selectedRoadTool = undefined;
    selectedRotation = DEFAULT_BLOCK_ROTATION;
    roadStep = null;
    roadRise = 0;
    uphillBendExit = 0;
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
    const city = getSessionLibrary().get(id);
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
        storage,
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
      // Keep the shared shell logo; the Garage owns its Chrome styling.
      appEl.querySelector('.mode2__garage-intro')?.prepend(createShellLogo('p'));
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

  const entryButtons = [onePlayerButtonEl, twoPlayerButtonEl, openButtonEl, playgroundButtonEl];
  function launchFromEntry(mode: RaceMode, cityId: string, button: HTMLButtonElement): void {
    if (disposed || currentView !== 'entry' || raceStarting) return;
    hideEntryAlert();
    void startRace('entry', cityId, mode, button, entryButtons, (message) => {
      entryAlertEl.textContent = message;
      entryAlertEl.hidden = false;
    });
  }
  async function launchPlayground(): Promise<void> {
    if (disposed || currentView !== 'entry' || raceStarting) return;
    hideEntryAlert();
    raceStarting = true;
    const hadFocus = document.activeElement === playgroundButtonEl;
    for (const control of entryButtons) control.disabled = true;
    entryNavigation.opener.disabled = true;
    try {
      const { mountFreeDrive } = await import('./mode2/freeDrive.js');
      if (disposed || currentView !== 'entry') return;
      mode2Handle = mountFreeDrive(appEl, AIRFIELD_CITY, {
        assetBaseUrl: options.assetBaseUrl,
        storage,
        showGarage: true,
        onLeave: () => {
          mode2Handle = null;
          if (disposed) return;
          showEntry(playgroundButtonEl);
        },
      });
      appEl.querySelector('.mode2__garage-intro')?.prepend(createShellLogo('p'));
      appEl.querySelector('.mode2__leave')?.classList.add('shell-action');
      stopEntryBackdrop();
      currentView = 'race';
      appEl.dataset.view = 'race';
    } catch (cause) {
      if (!disposed && currentView === 'entry') {
        entryAlertEl.textContent = `Cannot start Playground: ${formatErrorMessage(cause)}`;
        entryAlertEl.hidden = false;
      }
    } finally {
      raceStarting = false;
      for (const control of entryButtons) control.disabled = false;
      entryNavigation.opener.disabled = false;
      if (!disposed && currentView === 'entry' && hadFocus && document.activeElement === document.body) {
        playgroundButtonEl.focus();
      }
    }
  }
  const onOnePlayerClick = (): void => launchFromEntry('time-trial', lastOpenedCityId, onePlayerButtonEl);
  const onTwoPlayerClick = (): void => launchFromEntry('split-screen', STARTER_CITY_ID, twoPlayerButtonEl);
  const onOpenClick = (): void => {
    if (!disposed && !raceStarting && currentView === 'entry') openCityBuilder();
  };
  const onPlaygroundClick = (): void => {
    void launchPlayground();
  };
  function setEntryNavigationOpen(open: boolean, moveFocus = true): void {
    setMenuOpen(entryNavigation, open);
    menuEl.inert = open;
    versionLinkEl.inert = open;
    if (moveFocus) (open ? entryNavigation.close : entryNavigation.opener).focus();
  }
  const entryNavigationListeners = new AbortController();
  const onEntryNavigation = { signal: entryNavigationListeners.signal };
  entryNavigation.opener.addEventListener('click', () => setEntryNavigationOpen(true), onEntryNavigation);
  entryNavigation.close.addEventListener('click', () => setEntryNavigationOpen(false), onEntryNavigation);
  entryNavigation.scrim.addEventListener('click', () => setEntryNavigationOpen(false), onEntryNavigation);
  entryNavigation.drawer.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.repeat) return;
    event.preventDefault();
    setEntryNavigationOpen(false);
  }, onEntryNavigation);
  for (const [plate, launchButton] of entryNavigationPlates) {
    plate.addEventListener('click', () => {
      setEntryNavigationOpen(false, false);
      launchButton.focus();
      launchButton.click();
    }, onEntryNavigation);
  }

  onePlayerButtonEl.addEventListener('click', onOnePlayerClick);
  twoPlayerButtonEl.addEventListener('click', onTwoPlayerClick);
  openButtonEl.addEventListener('click', onOpenClick);
  playgroundButtonEl.addEventListener('click', onPlaygroundClick);
  for (const button of entryButtons) button.addEventListener('keydown', guardRepeatedActivation);

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    entryNavigationListeners.abort();
    onePlayerButtonEl.removeEventListener('click', onOnePlayerClick);
    twoPlayerButtonEl.removeEventListener('click', onTwoPlayerClick);
    openButtonEl.removeEventListener('click', onOpenClick);
    playgroundButtonEl.removeEventListener('click', onPlaygroundClick);
    for (const button of entryButtons) button.removeEventListener('keydown', guardRepeatedActivation);
    if (usesWindowLocalStorage) window.removeEventListener('storage', onEntryStorage);
    stopEntryBackdrop();
    teardownBuilder();
    mode2Handle?.dispose();
    mode2Handle = null;
    activeTestDriveHost?.remove();
    activeTestDriveHost = null;
  }

  async function openRace(raceOptions: OpenRaceOptions = {}): Promise<Mode2Handle | null> {
    if (disposed || raceStarting) return null;
    const session = getSessionLibrary();
    const cities = session.list();
    const cityId = activeCity?.id
      ?? (session.get(lastOpenedCityId) ? lastOpenedCityId : cities[0]?.id)
      ?? lastOpenedCityId;
    const city = readRaceCity(cityId);
    raceStarting = true;
    try {
      const { mountMode2 } = await import('./mode2/mountMode2.js');
      if (disposed) return null;
      const latestCity = readRaceCity(city.id);
      if (mode2Handle) {
        mode2Handle.dispose();
        mode2Handle = null;
      }
      if (currentView === 'city-builder' || activeTestDriveHost !== null || stageHandle !== null) {
        teardownBuilder();
      } else if (currentView === 'entry') {
        stopEntryBackdrop();
      }
      mode2Handle = mountMode2(appEl, latestCity, {
        assetBaseUrl: options.assetBaseUrl,
        mode: raceOptions.mode ?? 'time-trial',
        storage,
        skipGarage: raceOptions.skipGarage,
        inspect: raceOptions.inspect,
        hudConfig: raceOptions.hudConfig,
        onLeave: () => {
          mode2Handle = null;
          if (disposed) return;
          openCityBuilder(latestCity);
          raceOptions.onLeave?.();
        },
      });
      if (!raceOptions.skipGarage) {
        appEl.querySelector('.mode2__garage-intro')?.prepend(createShellLogo('p'));
        appEl.querySelector('.mode2__leave')?.classList.add('shell-action');
      }
      currentView = 'race';
      appEl.dataset.view = 'race';
      setOpenedCity(latestCity);
      return mode2Handle;
    } finally {
      raceStarting = false;
    }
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
    openRace,
    getMode2(): Mode2Handle | null {
      return mode2Handle;
    },
    dispose,
  };
}
