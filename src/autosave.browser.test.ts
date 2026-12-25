// @module-tag gameplay-builder

import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  STARTER_CITY,
  STARTER_CITY_ID,
  openCityLibrary,
  type CityDefinition,
  type GridCoord,
} from './city/index.js';
import { projectGridCellToViewport, type CityStageHandle } from './stage/index.js';

function smallStarter(): CityDefinition {
  return {
    id: STARTER_CITY_ID,
    name: STARTER_CITY.name,
    cellSize: GRID_CELL_SIZE,
    blocks: [{ x: 0, z: 0, pieceId: 'road-straight', rotation: DEFAULT_BLOCK_ROTATION }],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
}

type Scope = typeof page | ReturnType<typeof page.elementLocator>;
const sheetFor = (scope: Scope) => scope.getByRole('dialog', { name: 'Saved cities' });

async function openSheet(scope: Scope = page): Promise<void> {
  if (sheetFor(scope).elements().length === 0) {
    await scope.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
    await scope.getByRole('dialog', { name: 'Builder navigation', exact: true })
      .getByRole('button', { name: 'Saved cities', exact: true }).click();
  }
}

async function selectSavedCity(name: string, scope: Scope = page): Promise<void> {
  await openSheet(scope);
  await sheetFor(scope).getByRole('button', { name, exact: true }).click();
}

function sheetCityNames(scope: Scope): string[] {
  return sheetFor(scope).getByRole('listitem').elements().map((item) =>
    item.querySelector('button')!.getAttribute('aria-label')!,
  );
}

async function createSavedCity(name: string, scope: Scope = page): Promise<void> {
  await openSheet(scope);
  await sheetFor(scope).getByRole('textbox', { name: 'New city name' }).fill(name);
  await sheetFor(scope).getByRole('button', { name: 'Create city', exact: true }).click();
}

async function waitForStageIdle(
  app: AppController,
  expectedBlockCount?: number,
): Promise<CityStageHandle> {
  const stage = app.getStage();
  expect(stage).not.toBeNull();
  await stage!.waitForReady();

  const stageLocator = page.getByTestId('city-stage');
  await expect.element(stageLocator).toHaveAttribute('data-stage-state', 'ready');
  const activeCity = app.getActiveCity();
  if (activeCity) {
    await expect.element(stageLocator).toHaveAttribute('data-city-id', activeCity.id);
  }
  if (expectedBlockCount !== undefined) {
    await expect
      .element(stageLocator)
      .toHaveAttribute('data-rendered-blocks', String(expectedBlockCount));
  }
  await expect.element(stageLocator).toHaveAttribute('data-stage-busy', 'false');
  return stage!;
}

describe('City Builder multi-city creation, editing, and localStorage autosave', () => {
  let mountRoot: HTMLDivElement;
  let app: AppController | null = null;

  function remountFreshApp(): AppController {
    app?.dispose();
    app = mountApp(mountRoot);
    return app;
  }

  beforeEach(async () => {
    await page.viewport(1024, 600);
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);

    mountRoot = document.createElement('div');
    mountRoot.id = 'app';
    document.body.append(mountRoot);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    app?.dispose();
    app = null;
    mountRoot.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  });

  function seedCompatibleLibrary() {
    const starter = smallStarter();
    const raw = JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, specRevision: 'previous-spec-revision', cities: [starter],
    });
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, raw);
    return { starter, raw };
  }

  const button = (name: string, scope: Scope = page) => scope.getByRole('button', { name, exact: true });
  const clickCell = async (stage: CityStageHandle, cell: GridCoord, scope: Scope = page) => {
    await scope.getByTestId('city-stage-canvas').click({
      position: projectGridCellToViewport(stage.getSnapshot(), cell),
    });
  };

  it('restores the starter without deleting custom cities unless Reset all cities is confirmed', async () => {
    seedCompatibleLibrary();
    const current = remountFreshApp();
    current.openCityBuilder();
    await waitForStageIdle(current, 1);
    await createSavedCity('Harbor');
    await waitForStageIdle(current, 0);
    const custom = current.getActiveCity();
    const confirm = vi.spyOn(window, 'confirm');
    for (const action of ['Restore starter city', 'Reset all cities']) {
      await openSheet();
      const before = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      confirm.mockReturnValueOnce(false);
      await button(action).click();
      expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(before);
      expect(current.getActiveCity()).toEqual(custom);

      confirm.mockReturnValueOnce(true);
      await button(action).click();
      await waitForStageIdle(current, STARTER_CITY.blocks.length);
      expect(current.getActiveCity()).toEqual(STARTER_CITY);
      const cities = openCityLibrary(localStorage).list();
      if (action === 'Restore starter city') {
        expect(cities).toEqual([STARTER_CITY, custom]);
        await selectSavedCity('Harbor');
        await waitForStageIdle(current, 0);
      } else {
        expect(cities).toEqual([STARTER_CITY]);
      }
    }
  });

  it('keeps the active and saved layouts in sync when a browser storage write fails and is retried', async () => {
    const { starter, raw } = seedCompatibleLibrary();
    const currentApp = remountFreshApp();
    currentApp.openCityBuilder();
    const stage = await waitForStageIdle(currentApp, 1);
    expect(currentApp.getActiveCity()).toEqual(starter);
    expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(raw);
    const renderedBefore = stage.getSnapshot().blocks;

    await button('Wide Straight Road').click();
    const setItem = Storage.prototype.setItem;
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage, key: string, value: string,
    ) {
      if (this === localStorage && key === CITY_LIBRARY_STORAGE_KEY) {
        throw new DOMException('Storage quota reached', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    });
    const target = { x: 1, z: 0 };
    await clickCell(stage, target);
    const alert = page.getByTestId('builder-error');
    await expect.element(alert).toMatchTextContent(/Could not auto-save Wide Straight Road/);
    await expect.element(alert).toBeVisible();
    expect(stage.getSnapshot().blocks).toEqual(renderedBefore);
    expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(raw);

    writes.mockRestore();
    await clickCell(stage, target);
    await waitForStageIdle(currentApp, 2);
    await expect.element(alert).not.toBeVisible();
    const persisted = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!;
    expect(JSON.parse(persisted)).not.toHaveProperty('specRevision');
    expect(openCityLibrary(localStorage).get(starter.id)?.blocks).toEqual([
      ...starter.blocks, { ...target, pieceId: 'road-straight', rotation: DEFAULT_BLOCK_ROTATION },
    ]);
  });

  it('reconciles simultaneous Builder tabs through localStorage and preserves each city’s edits', { timeout: 35_000 }, async () => {
    const { starter } = seedCompatibleLibrary();
    const secondRoot = document.createElement('div');
    Object.assign(secondRoot.style, { position: 'fixed', inset: '0' });
    document.body.append(secondRoot);
    secondRoot.style.visibility = 'hidden';

    const first = remountFreshApp();
    const second = mountApp(secondRoot);
    const one = page.elementLocator(first.element);
    const two = page.elementLocator(second.element);
    const foreground = (tab: 1 | 2) => {
      mountRoot.style.visibility = tab === 1 ? 'visible' : 'hidden';
      secondRoot.style.visibility = tab === 2 ? 'visible' : 'hidden';
    };

    // The test mounts both controllers in one document, so deliver the notification
    // Chromium would send to another tab. All libraries use the real browser storage.
    function notifyOtherTab(oldValue: string | null) {
      window.dispatchEvent(new StorageEvent('storage', {
        key: CITY_LIBRARY_STORAGE_KEY, oldValue,
        newValue: localStorage.getItem(CITY_LIBRARY_STORAGE_KEY), storageArea: localStorage,
      }));
    }

    try {
      const firstStage = first.openCityBuilder();
      const secondStage = second.openCityBuilder();
      await Promise.all([firstStage.waitForReady(), secondStage.waitForReady()]);
      const before = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      await button('Wide Straight Road', one).click();
      const roadCell = { x: 1, z: 0 };
      await clickCell(firstStage, roadCell, one);
      await expect.element(one.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', '2');

      // Tab 2 has not received the first edit yet when it adds another city.
      foreground(2);
      await createSavedCity('Harbor Loop', two);
      await expect.element(two.getByTestId('city-stage')).toHaveAttribute('data-city-id', 'city-harbor-loop');
      await expect.element(two.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');
      const saved = openCityLibrary(localStorage);
      expect(saved.get(starter.id)?.blocks).toEqual([
        ...starter.blocks, { ...roadCell, pieceId: 'road-straight', rotation: 0 },
      ]);
      expect(saved.get('city-harbor-loop')?.blocks).toEqual([]);

      foreground(1);
      await openSheet(one);
      notifyOtherTab(before);
      expect(sheetCityNames(one)).toEqual([starter.name, 'Harbor Loop']);
      const empty = button('Harbor Loop', sheetFor(one));
      await expect.element(empty).toHaveAccessibleDescription('Empty city');
      const starterImage = () => button(starter.name, sheetFor(one)).element().querySelector('img');
      await expect.poll(() => starterImage()?.naturalWidth ?? 0).toBeGreaterThan(32);
      await selectSavedCity('Harbor Loop', one);
      await expect.element(one.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');
      await expect.element(button('Undo', one)).toBeDisabled();

      foreground(2);
      const beforeHarborEdit = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      await button('Wide Straight Road', two).click();
      const harborCell = { x: 0, z: 0 };
      await clickCell(secondStage, harborCell, two);
      await expect.element(two.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', '1');
      notifyOtherTab(beforeHarborEdit);
      await expect.element(one.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', '1');
      expect(first.getActiveCity()?.blocks).toEqual([
        { ...harborCell, pieceId: 'road-straight', rotation: 0 },
      ]);

      const valid = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!;
      const corrupt = '{corrupt-cross-tab-json';
      localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, corrupt);
      notifyOtherTab(valid);
      foreground(1);
      await button('Open Builder navigation', one).click();
      await expect.element(one.getByTestId('city-summary-badge')).toBeVisible();
      await expect.element(one.getByTestId('city-summary-badge')).toMatchTextContent(/Read-only/);
      expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(corrupt);
      await button('Close Builder navigation', one).click();
      localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, valid);
      notifyOtherTab(corrupt);
      await expect.element(one.getByTestId('builder-error')).not.toBeVisible();
      expect(openCityLibrary(localStorage).list().map(({ id }) => id)).toEqual([starter.id, 'city-harbor-loop']);
    } finally {
      second.dispose();
      secondRoot.remove();
    }
  });

  it('hides a stale stage after an auto-saved placement fails to render and recovers on retry', async () => {
    seedCompatibleLibrary();
    const loadAsync = GLTFLoader.prototype.loadAsync;
    let fail = true;
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader, url: string, onProgress?: (event: ProgressEvent) => void,
    ): Promise<GLTF> {
      if (fail && url.includes('road-crossroad')) {
        return Promise.reject(new Error('Simulated asset load failure'));
      }
      return loadAsync.call(this, url, onProgress);
    });

    const currentApp = remountFreshApp();
    currentApp.openCityBuilder();
    const stage = await waitForStageIdle(currentApp, 1);
    await button('Wide 4-Way Intersection').click();
    await clickCell(stage, { x: 1, z: 0 });
    const alert = page.getByTestId('builder-error');
    const host = page.getByTestId('city-stage-host');
    const retry = page.getByTestId('retry-stage-button');
    await expect.element(alert).toMatchTextContent(/Auto-saved.*but could not update city stage/);
    await expect.element(host).not.toBeVisible();
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-placement-enabled', 'false');
    expect(openCityLibrary(localStorage).get(STARTER_CITY_ID)?.blocks).toHaveLength(2);

    fail = false;
    await retry.click();
    await waitForStageIdle(currentApp, 2);
    await expect.element(host).toBeVisible();
    await expect.element(alert).not.toBeVisible();
  });
});
