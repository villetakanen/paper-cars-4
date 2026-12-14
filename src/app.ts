import './styles.css';
import { createStarterCity, type CityDefinition } from './city/index.js';
import {
  mountCityStage,
  type CityStageHandle,
  type MountCityStageOptions,
} from './stage/index.js';

export type AppView = 'entry' | 'city-builder';

export interface MountAppOptions extends MountCityStageOptions {
  /** Optional city factory override for tests; defaults to `createStarterCity()`. */
  readonly createCity?: () => CityDefinition;
}

export interface AppController {
  readonly element: HTMLElement;
  getView(): AppView;
  getStage(): CityStageHandle | null;
  openCityBuilder(): CityStageHandle;
  dispose(): void;
}

export function mountApp(root: HTMLElement, options: MountAppOptions = {}): AppController {
  const createCity = options.createCity ?? createStarterCity;

  const appEl = document.createElement('div');
  appEl.className = 'paper-cars-app';
  appEl.dataset.testid = 'paper-cars-app';
  appEl.dataset.view = 'entry';

  const entryEl = document.createElement('main');
  entryEl.className = 'entry-screen';
  entryEl.dataset.testid = 'entry-screen';

  const cardEl = document.createElement('div');
  cardEl.className = 'entry-card';

  const eyebrowEl = document.createElement('p');
  eyebrowEl.className = 'entry-card__eyebrow';
  eyebrowEl.textContent = 'Tabletop Arcade Preview';

  const titleEl = document.createElement('h1');
  titleEl.className = 'entry-card__title';
  titleEl.textContent = 'Paper Cars 4';

  const summaryEl = document.createElement('p');
  summaryEl.className = 'entry-card__summary';
  summaryEl.textContent =
    'Inspect the preloaded miniature starter city streets, Start / Finish line, numbered route checkpoints, and pit repair slots.';

  const openButtonEl = document.createElement('button');
  openButtonEl.type = 'button';
  openButtonEl.className = 'entry-card__button';
  openButtonEl.dataset.testid = 'open-city-builder';
  openButtonEl.textContent = 'Open City Builder';

  cardEl.append(eyebrowEl, titleEl, summaryEl, openButtonEl);
  entryEl.append(cardEl);
  appEl.append(entryEl);
  root.replaceChildren(appEl);

  let currentView: AppView = 'entry';
  let stageHandle: CityStageHandle | null = null;
  let disposed = false;

  function openCityBuilder(): CityStageHandle {
    if (stageHandle) {
      return stageHandle;
    }

    const city = createCity();
    currentView = 'city-builder';
    appEl.dataset.view = 'city-builder';

    const builderViewEl = document.createElement('main');
    builderViewEl.className = 'city-builder-view';
    builderViewEl.dataset.testid = 'city-builder-view';

    const headerEl = document.createElement('header');
    headerEl.className = 'city-builder-header';

    const identityEl = document.createElement('div');
    identityEl.className = 'city-builder-header__identity';

    const gameLabelEl = document.createElement('span');
    gameLabelEl.className = 'city-builder-header__game';
    gameLabelEl.textContent = 'Paper Cars 4 · City Builder';

    const cityTitleEl = document.createElement('h1');
    cityTitleEl.className = 'city-builder-header__city';
    cityTitleEl.dataset.testid = 'city-name';
    cityTitleEl.textContent = city.name;

    identityEl.append(gameLabelEl, cityTitleEl);

    const modeBadgeEl = document.createElement('span');
    modeBadgeEl.className = 'city-builder-header__badge';
    modeBadgeEl.textContent = 'Starter city · Read-only stage';

    headerEl.append(identityEl, modeBadgeEl);

    const stageHostEl = document.createElement('div');
    stageHostEl.className = 'city-builder-stage-host';
    stageHostEl.dataset.testid = 'city-stage-host';

    builderViewEl.append(headerEl, stageHostEl);
    appEl.replaceChildren(builderViewEl);

    stageHandle = mountCityStage(stageHostEl, city, {
      assetBaseUrl: options.assetBaseUrl,
      preserveDrawingBuffer: options.preserveDrawingBuffer,
    });

    return stageHandle;
  }

  const onOpenClick = (): void => {
    if (disposed) {
      return;
    }
    openCityBuilder();
  };

  openButtonEl.addEventListener('click', onOpenClick);

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    openButtonEl.removeEventListener('click', onOpenClick);
    stageHandle?.dispose();
    stageHandle = null;
  }

  return {
    element: appEl,
    getView(): AppView {
      return currentView;
    },
    getStage(): CityStageHandle | null {
      return stageHandle;
    },
    openCityBuilder,
    dispose,
  };
}
