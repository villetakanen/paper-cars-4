import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import { palettePieceLabel } from './roadToolbar.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_SPEC_REVISION,
  CITY_LIBRARY_STORAGE_KEY,
  DEFAULT_BLOCK_ROTATION,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  STARTER_CITY_ID,
  getRoadBlockPiece,
  listCityMarkers,
  openCityLibrary,
  type CityLibraryStorage,
  type DrivableRoadBlockPieceId,
  type GridCoord,
  type PlacedRoadBlock,
} from './city/index.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from './city/profile.js';
import {
  projectGridCellToViewport,
  projectWorldPointToViewport,
  type CityStageHandle,
  type RenderedBlockSummary,
} from './stage/index.js';
import { getPiecePlacementTransform } from './stage/pieceRendering.js';

function toRenderedBlocks(blocks: readonly PlacedRoadBlock[], starter = false): RenderedBlockSummary[] {
  const profile = starter ? createHeightProfile({ ...STARTER_CITY, blocks }) : undefined;
  return blocks.map((block) => {
    const transform = getPiecePlacementTransform(block.pieceId, block, block.rotation);
    const { x, z } = transform.position;
    const height = getRoadBlockPiece(block.pieceId)?.drivable
      ? roadHeightOffset(block, GRID_CELL_SIZE, x, z)
      : block.elevation === undefined ? profile?.terrainOffset(block.x, block.z) ?? 0 : block.elevation * HEIGHT_STEP;
    return {
      pieceId: block.pieceId,
      x: block.x,
      z: block.z,
      rotation: block.rotation,
      position: { ...transform.position, y: transform.position.y + height },
      yawRadians: transform.yawRadians,
      scale: transform.scale,
    };
  });
}

type Scope = typeof page | ReturnType<typeof page.elementLocator>;
const sheetFor = (scope: Scope) => scope.getByRole('dialog', { name: 'Saved cities' });

async function openSheet(scope: Scope = page): Promise<void> {
  if (sheetFor(scope).elements().length === 0) {
    await scope.getByRole('button', { name: 'Saved cities', exact: true }).click();
  }
}

async function closeSheet(scope: Scope = page): Promise<void> {
  await sheetFor(scope).getByRole('button', { name: 'Close', exact: true }).click();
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

async function listSavedCities(scope: Scope = page): Promise<string[]> {
  await openSheet(scope);
  const names = sheetCityNames(scope);
  await closeSheet(scope);
  return names;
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

async function selectToolbarPiece(pieceId: DrivableRoadBlockPieceId): Promise<void> {
  const piece = getRoadBlockPiece(pieceId)!;
  const toolbar = page.getByRole('toolbar', { name: 'Road pieces' });
  const button = toolbar.getByRole('button', { name: palettePieceLabel(piece), exact: true });
  if (button.element().getAttribute('aria-pressed') !== 'true') {
    await button.click();
  }
  await expect.element(button).toHaveAttribute('aria-pressed', 'true');
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-placement-enabled', 'true');
}

async function placePieceOnStage(
  app: AppController,
  pieceId: DrivableRoadBlockPieceId,
  coord: GridCoord,
  expectedCountAfter: number,
): Promise<void> {
  await selectToolbarPiece(pieceId);
  const stage = await waitForStageIdle(app);
  const targetPoint = projectGridCellToViewport(stage.getSnapshot(), coord);
  await page.getByTestId('city-stage-canvas').click({ position: targetPoint });
  await waitForStageIdle(app, expectedCountAfter);
}

describe('City Builder multi-city creation, editing, and localStorage autosave', () => {
  let mountRoot: HTMLDivElement;
  let app: AppController | null = null;

  function remountFreshApp(storage?: CityLibraryStorage): AppController {
    app?.dispose();
    app = mountApp(mountRoot, storage ? { storage } : {});
    return app;
  }

  beforeEach(async () => {
    await page.viewport(1280, 800);
    window.localStorage.clear();
    window.sessionStorage.clear();

    mountRoot = document.createElement('div');
    mountRoot.id = 'app';
    document.body.append(mountRoot);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    app?.dispose();
    app = null;
    mountRoot.remove();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('discards the previous spec revision on launch and keeps current saves on remount', { timeout: 45_000 }, async () => {
    window.localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      specRevision: 'previous-spec-revision',
      cities: [{ ...STARTER_CITY, name: 'Previous Starter' }],
    }));
    window.localStorage.setItem('test-unrelated-preference', 'keep');
    let currentApp = remountFreshApp();
    expect(JSON.parse(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!)).toEqual({
      version: CITY_LIBRARY_FORMAT_VERSION, specRevision: CITY_LIBRARY_SPEC_REVISION, reset: true,
    });
    expect(window.localStorage.getItem('test-unrelated-preference')).toBe('keep');

    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);
    await openSheet();
    expect(sheetCityNames(page)).toEqual([STARTER_CITY.name]);
    await createSavedCity('New Revision City');
    await waitForStageIdle(currentApp, 0);

    currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);
    await openSheet();
    expect(sheetCityNames(page)).toEqual([STARTER_CITY.name, 'New Revision City']);
  });

  it('keeps a stale tab read-only when another revision resets and saves its library', async () => {
    remountFreshApp();
    const revision = { version: CITY_LIBRARY_FORMAT_VERSION, specRevision: 'next-spec-revision' };

    function publishFromOtherTab(payload: string): void {
      const oldValue = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      window.localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, payload);
      window.dispatchEvent(new StorageEvent('storage', {
        key: CITY_LIBRARY_STORAGE_KEY, oldValue, newValue: payload, storageArea: window.localStorage,
      }));
    }

    const reset = JSON.stringify({ ...revision, reset: true });
    publishFromOtherTab(reset);
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(reset);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Reload the page/);
    await expect.element(page.getByTestId('city-summary-badge')).toMatchTextContent(/Read-only/);

    const saved = JSON.stringify({ ...revision, cities: [{ ...STARTER_CITY, name: 'New Revision City' }] });
    publishFromOtherTab(saved);
    await page.getByTestId('retry-storage-button').click();
    await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Reload the page/);
    await expect.element(page.getByTestId('city-summary-badge')).toMatchTextContent(/Read-only/);
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
  });

  it('auto-saves a gantry over a road, then erases its post owner without erasing the road', { tags: ['smoke'] }, async () => {
    await page.viewport(1024, 600);
    const library = openCityLibrary(window.localStorage);
    const city = library.create('gantry-save', 'Gantry Save');
    const road = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 } as const;
    library.placeBlock(city.id, road.pieceId, road, road.rotation);
    const currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await selectSavedCity(city.name);
    const stage = await waitForStageIdle(currentApp, 1);
    await page.getByRole('textbox', { name: 'Search palette' }).fill('Start-Light Gantry');
    await page.getByRole('button', { name: 'Start-Light Gantry', exact: true }).click();

    const canvas = page.getByTestId('city-stage-canvas');
    const position = projectWorldPointToViewport(stage.getSnapshot(), { x: 0, y: ROAD_SURFACE_Y, z: 0 });
    await canvas.hover({ position });
    await expect.poll(() => stage.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position });
    await waitForStageIdle(currentApp, 2);
    expect(openCityLibrary(window.localStorage).get(city.id)?.blocks).toEqual([
      road, { ...road, pieceId: 'overhead-lights' },
    ]);

    const post = projectWorldPointToViewport(stage.getSnapshot(), { x: 0.56, y: 0.1, z: 0 });
    await canvas.click({ position: post, button: 'right' });
    await waitForStageIdle(currentApp, 1);
    expect(openCityLibrary(window.localStorage).get(city.id)?.blocks).toEqual([road]);
  });

  it('creates distinct cities A and B, auto-saves edits to A and starter city in place across fresh localStorage mounts without duplicates, cross-city drift, or marker reorder', { timeout: 90_000 }, async () => {
    const expectedStarterMarkers = listCityMarkers(STARTER_CITY.markers);

    // Session 1: enter via real entry button, create cities A & B, and build distinct layouts on Stage.
    let currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    let stage = await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);

    expect(await listSavedCities()).toEqual([STARTER_CITY.name]);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(STARTER_CITY.blocks, true));
    expect(stage.getSnapshot().markers.map((m) => m.marker)).toEqual(expectedStarterMarkers);

    // Create City A ("Harbor Loop") via real form controls and place 3 blocks.
    await createSavedCity('Harbor Loop');
    stage = await waitForStageIdle(currentApp, 0);
    await expect.element(page.getByRole('heading', { name: 'Harbor Loop' })).toBeVisible();

    const cityAInitialBlocks: PlacedRoadBlock[] = [
      { x: 0, z: 0, pieceId: 'pavement-road', rotation: DEFAULT_BLOCK_ROTATION },
      { x: 0, z: 1, pieceId: 'pavement-road', rotation: DEFAULT_BLOCK_ROTATION },
      { x: -1, z: 0, pieceId: 'pavement-road-corner', rotation: DEFAULT_BLOCK_ROTATION },
    ];
    for (let i = 0; i < cityAInitialBlocks.length; i += 1) {
      const entry = cityAInitialBlocks[i]!;
      await placePieceOnStage(
        currentApp,
        entry.pieceId as DrivableRoadBlockPieceId,
        entry,
        i + 1,
      );
    }
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityAInitialBlocks));
    expect(stage.getSnapshot().markers).toEqual([]);

    // Create City B ("Summit Pass") and place a distinct 2-block layout.
    await createSavedCity('Summit Pass');
    stage = await waitForStageIdle(currentApp, 0);
    await expect.element(page.getByRole('heading', { name: 'Summit Pass' })).toBeVisible();

    const cityBBlocks: PlacedRoadBlock[] = [
      { x: 2, z: -1, pieceId: 'dirt-path-straight', rotation: DEFAULT_BLOCK_ROTATION },
      { x: -2, z: 2, pieceId: 'tunnel-open', rotation: DEFAULT_BLOCK_ROTATION },
    ];
    for (let i = 0; i < cityBBlocks.length; i += 1) {
      const entry = cityBBlocks[i]!;
      await placePieceOnStage(
        currentApp,
        entry.pieceId as DrivableRoadBlockPieceId,
        entry,
        i + 1,
      );
    }
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityBBlocks));
    expect(await listSavedCities()).toEqual([
      STARTER_CITY.name,
      'Harbor Loop',
      'Summit Pass',
    ]);
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).not.toBeNull();

    // Session 2: fresh mount backed by real localStorage -> reopen City A and add a 4th road block.
    currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);

    await selectSavedCity('Harbor Loop');
    stage = await waitForStageIdle(currentApp, cityAInitialBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityAInitialBlocks));

    const addedToCityA: PlacedRoadBlock = {
      x: 1,
      z: 0,
      pieceId: 'pavement-road-crossing',
      rotation: DEFAULT_BLOCK_ROTATION,
    };
    const cityAUpdatedBlocks: PlacedRoadBlock[] = [...cityAInitialBlocks, addedToCityA];
    await placePieceOnStage(currentApp, 'pavement-road-crossing', addedToCityA, cityAUpdatedBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityAUpdatedBlocks));

    // Session 3: fresh mount -> verify no duplicate City A, City B unchanged, then extend Starter City.
    currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);

    expect(await listSavedCities()).toEqual([
      STARTER_CITY.name,
      'Harbor Loop',
      'Summit Pass',
    ]);

    await selectSavedCity('Harbor Loop');
    stage = await waitForStageIdle(currentApp, cityAUpdatedBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityAUpdatedBlocks));

    await selectSavedCity('Summit Pass');
    stage = await waitForStageIdle(currentApp, cityBBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityBBlocks));

    // Switch back to Starter City and place a new perimeter road block at (4, 0).
    await selectSavedCity(STARTER_CITY.name);
    stage = await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);

    const addedToStarter: PlacedRoadBlock = {
      x: 4,
      z: 0,
      pieceId: 'pavement-road-pedestrian',
      rotation: DEFAULT_BLOCK_ROTATION,
    };
    const starterUpdatedBlocks: PlacedRoadBlock[] = [...STARTER_CITY.blocks, addedToStarter];
    await placePieceOnStage(
      currentApp,
      'pavement-road-pedestrian',
      addedToStarter,
      starterUpdatedBlocks.length,
    );
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(starterUpdatedBlocks, true));
    expect(stage.getSnapshot().markers.map((m) => m.marker)).toEqual(expectedStarterMarkers);

    // Session 4: fresh mount -> verify Starter City opens with added block + exact markers/order, and A & B remain intact.
    currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    stage = await waitForStageIdle(currentApp, starterUpdatedBlocks.length);

    expect(await listSavedCities()).toEqual([
      STARTER_CITY.name,
      'Harbor Loop',
      'Summit Pass',
    ]);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(starterUpdatedBlocks, true));
    expect(stage.getSnapshot().markers.map((m) => m.marker)).toEqual(expectedStarterMarkers);

    const checkpointBadges = page
      .getByTestId('stage-marker')
      .elements()
      .map((el) => el as HTMLElement)
      .filter((el) => el.dataset.markerType === 'route-checkpoint')
      .map((el) => ({
        order: Number(el.dataset.checkpointOrder),
        x: Number(el.dataset.gridX),
        z: Number(el.dataset.gridZ),
      }));
    expect(checkpointBadges).toEqual(
      STARTER_CITY.markers.routeCheckpoints.map((coord, index) => ({
        order: index + 1,
        x: coord.x,
        z: coord.z,
      })),
    );

    await selectSavedCity('Harbor Loop');
    stage = await waitForStageIdle(currentApp, cityAUpdatedBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityAUpdatedBlocks));

    await selectSavedCity('Summit Pass');
    stage = await waitForStageIdle(currentApp, cityBBlocks.length);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks(cityBBlocks));
  });

  it('shows distinct decoded thumbnails for current saved layouts and a placeholder for an empty city', { timeout: 35_000 }, async () => {
    const library = openCityLibrary(localStorage);
    const editedStarter = { x: 4, z: 0, pieceId: 'tunnel-open', rotation: 90 } as const;
    library.placeBlock(STARTER_CITY_ID, editedStarter.pieceId, editedStarter, editedStarter.rotation);
    library.create('thumbnail-city', 'Thumbnail City');
    library.placeBlock('thumbnail-city', 'pavement-road', { x: 0, z: 0 }, 0);
    library.create('empty-city', 'Empty Streets');

    const thumb = async (name: string) => {
      const entry = sheetFor(page).getByRole('button', { name, exact: true });
      const getImage = () => entry.element().querySelector('img');
      await expect.poll(() => getImage()?.naturalWidth ?? 0, { timeout: 10_000 }).toBeGreaterThan(32);
      const image = getImage()!;
      expect(image.checkVisibility()).toBe(true);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0, 64, 64);
      const pixels = ctx.getImageData(0, 0, 64, 64).data;
      const colors = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4) {
        colors.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
      }
      expect(colors.size).toBeGreaterThan(20);
      return pixels;
    };
    const changed = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
      a.filter((value, i) => Math.abs(value - b[i]!) > 12).length;

    const currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length + 1);
    await openSheet();
    expect(sheetCityNames(page)).toEqual([STARTER_CITY.name, 'Thumbnail City', 'Empty Streets']);
    const starterBefore = await thumb(STARTER_CITY.name);
    const customBefore = await thumb('Thumbnail City');
    expect(changed(starterBefore, customBefore)).toBeGreaterThan(100);
    const empty = sheetFor(page).getByRole('button', { name: 'Empty Streets', exact: true });
    await expect.element(empty).toHaveAccessibleDescription('Empty city');
    await expect.element(empty.getByText('Empty city', { exact: true })).toBeVisible();
    expect(empty.element().querySelector('img, canvas')).toBeNull();

    await selectSavedCity('Thumbnail City');
    await waitForStageIdle(currentApp, 1);
    await placePieceOnStage(currentApp, 'pavement-road-corner', { x: 0, z: -1 }, 2);
    expect(openCityLibrary(localStorage).get('thumbnail-city')?.blocks).toHaveLength(2);
    await openSheet();
    expect(changed(customBefore, await thumb('Thumbnail City'))).toBeGreaterThan(100);
    expect(changed(starterBefore, await thumb(STARTER_CITY.name))).toBeLessThan(30);
    await expect.element(sheetFor(page).getByRole('button', { name: 'Thumbnail City', exact: true }))
      .toHaveAttribute('aria-current', 'true');
    await selectSavedCity(STARTER_CITY.name);
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length + 1);
    expect(currentApp.getActiveCity()?.blocks).toContainEqual(editedStarter);
  });

  it('refreshes the saved-city thumbnail when only ground paint changes', { timeout: 35_000 }, async () => {
    const currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);
    await createSavedCity('Painted Ground');
    const stage = await waitForStageIdle(currentApp, 0);
    await page.getByTestId('category-chip-scenery').click();
    await page.getByRole('button', { name: 'Paint Pavement', exact: true }).click();
    const paint = async (x: number) => {
      const position = projectGridCellToViewport(stage.getSnapshot(), { x, z: 0 });
      await page.getByTestId('city-stage-canvas').click({ position });
      await waitForStageIdle(currentApp, 0);
      expect(currentApp.getActiveCity()?.terrain).toContainEqual(
        expect.objectContaining({ x, z: 0, paint: 'pavement' }),
      );
    };
    const entry = sheetFor(page).getByRole('button', { name: 'Painted Ground', exact: true });
    const imageSource = async () => {
      const image = () => entry.element().querySelector('img');
      await expect.poll(() => image()?.naturalWidth ?? 0, { timeout: 10_000 }).toBeGreaterThan(32);
      return image()!.src;
    };

    await openSheet();
    await expect.element(entry).toHaveAccessibleDescription('Empty city');
    await closeSheet();

    await paint(0);
    await openSheet();
    const first = await imageSource();
    await closeSheet();

    await paint(1);
    await openSheet();
    expect(await imageSource()).not.toBe(first);
  });

  it('surfaces an alert and keeps Stage and stored layout consistent when storage writes fail during placement', async () => {
    const backingStore = new Map<string, string>();
    let failWrites = false;
    const flakyStorage: CityLibraryStorage = {
      getItem(key: string): string | null {
        return backingStore.get(key) ?? null;
      },
      setItem(key: string, value: string): void {
        if (failWrites) {
          throw new Error('QuotaExceededError: browser storage quota reached');
        }
        backingStore.set(key, value);
      },
    };

    const currentApp = remountFreshApp(flakyStorage);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, STARTER_CITY.blocks.length);

    await createSavedCity('Quota Ridge');
    const stage = await waitForStageIdle(currentApp, 0);

    const firstBlock: PlacedRoadBlock = {
      x: 0,
      z: 0,
      pieceId: 'pavement-road',
      rotation: DEFAULT_BLOCK_ROTATION,
    };
    await placePieceOnStage(currentApp, 'pavement-road', firstBlock, 1);
    const savedSnapshotAfterFirst = backingStore.get(CITY_LIBRARY_STORAGE_KEY);
    expect(savedSnapshotAfterFirst).toBeDefined();

    // Simulate write failure on the next placement click: Stage and persisted payload must not drift.
    failWrites = true;
    await selectToolbarPiece('pavement-road-corner');
    const failedTarget = projectGridCellToViewport(stage.getSnapshot(), { x: 1, z: 0 });
    await page.getByTestId('city-stage-canvas').click({ position: failedTarget });

    const alertLocator = page.getByTestId('builder-error');
    await expect.element(alertLocator).toBeVisible();
    await expect
      .element(alertLocator)
      .toMatchTextContent(/Could not auto-save Road Corner at \(1, 0\) in "Quota Ridge"/);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks([firstBlock]));
    expect(backingStore.get(CITY_LIBRARY_STORAGE_KEY)).toBe(savedSnapshotAfterFirst);

    // Once storage writes succeed again, placement persists and Stage updates cleanly.
    failWrites = false;
    const secondBlock: PlacedRoadBlock = {
      x: 1,
      z: 0,
      pieceId: 'pavement-road-corner',
      rotation: DEFAULT_BLOCK_ROTATION,
    };
    await placePieceOnStage(currentApp, 'pavement-road-corner', secondBlock, 2);
    expect((alertLocator.element() as HTMLElement).hidden).toBe(true);
    expect(stage.getSnapshot().blocks).toEqual(toRenderedBlocks([firstBlock, secondBlock]));
  });

  it('reconciles two simultaneously open City Builder tabs sharing real localStorage without clobbering cities and syncs cross-tab storage events', { timeout: 40_000 }, async () => {
    const tab2Root = document.createElement('div');
    tab2Root.id = 'app-tab-2';
    Object.assign(tab2Root.style, { position: 'fixed', inset: '0' });
    document.body.append(tab2Root);

    // Both apps stay mounted for storage events; only the foreground tab can receive pointers.
    const foreground = (tab: 1 | 2) => {
      mountRoot.style.visibility = tab === 1 ? 'visible' : 'hidden';
      tab2Root.style.visibility = tab === 2 ? 'visible' : 'hidden';
    };
    foreground(1);

    let tab2App: AppController | null = null;
    try {
      const tab1App = remountFreshApp();
      tab2App = mountApp(tab2Root);

      const tab1 = page.elementLocator(tab1App.element);
      const tab2 = page.elementLocator(tab2App.element);

      const dispatchCrossTabLocalStorageEvent = (
        oldValue: string | null,
        newValue: string | null,
      ): void => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: CITY_LIBRARY_STORAGE_KEY,
            oldValue,
            newValue,
            storageArea: window.localStorage,
          }),
        );
      };

      // Both tabs open City Builder while localStorage is still empty.
      await tab1.getByRole('button', { name: 'City Builder', exact: true }).click();
      foreground(2);
      await tab2.getByRole('button', { name: 'City Builder', exact: true }).click();
      await tab1App.getStage()!.waitForReady();
      await tab2App.getStage()!.waitForReady();
      await expect.element(tab1.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');
      await expect.element(tab2.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');

      // Trigger a validation error in Tab 2 to verify an unrelated cross-tab storage update guards current errors.
      await openSheet(tab2);
      await sheetFor(tab2).getByRole('button', { name: 'Create city' }).click();
      await expect.element(sheetFor(tab2).getByRole('alert')).toMatchTextContent(/Enter a city name/);

      // Tab 1 creates "Harbor Loop" and places a road block.
      foreground(1);
      const beforeTab1Write = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      await createSavedCity('Harbor Loop', tab1);
      await expect.element(tab1.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', '0');

      const straightRoadLabel = 'Straight Road';
      await tab1
        .getByRole('toolbar', { name: 'Road pieces' })
        .getByRole('button', { name: straightRoadLabel, exact: true })
        .click();
      const tab1Target0 = projectGridCellToViewport(tab1App.getStage()!.getSnapshot(), {
        x: 0,
        z: 0,
      });
      await tab1.getByTestId('city-stage-canvas').click({ position: tab1Target0 });
      await expect
        .element(tab1.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '1');

      const afterTab1Write = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      dispatchCrossTabLocalStorageEvent(beforeTab1Write, afterTab1Write);

      // The open sheet refreshes without dismissing its validation alert or switching cities.
      foreground(2);
      expect(sheetCityNames(tab2)).toEqual([STARTER_CITY.name, 'Harbor Loop']);
      expect(tab2App.getActiveCity()?.id).toBe(STARTER_CITY_ID);
      await expect.element(sheetFor(tab2).getByRole('alert')).toMatchTextContent(/Enter a city name/);

      // Tab 2 creates "Summit Pass" and places a block — must NOT overwrite Tab 1's "Harbor Loop".
      await createSavedCity('Summit Pass', tab2);
      await expect
        .element(tab2.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '0');

      const dirtRoadLabel = 'Dirt Straight Road';
      await tab2
        .getByRole('toolbar', { name: 'Road pieces' })
        .getByRole('button', { name: dirtRoadLabel, exact: true })
        .click();
      const tab2Target0 = projectGridCellToViewport(tab2App.getStage()!.getSnapshot(), {
        x: 2,
        z: -1,
      });
      await tab2.getByTestId('city-stage-canvas').click({ position: tab2Target0 });
      await expect
        .element(tab2.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '1');
      await expect.element(tab2.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');

      const afterTab2Create = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      dispatchCrossTabLocalStorageEvent(afterTab1Write, afterTab2Create);

      expect(await listSavedCities(tab2)).toEqual([STARTER_CITY.name, 'Harbor Loop', 'Summit Pass']);
      foreground(1);
      expect(await listSavedCities(tab1)).toEqual([STARTER_CITY.name, 'Harbor Loop', 'Summit Pass']);

      // Tab 1 switches to "Summit Pass" so both tabs now have the same city open.
      await selectSavedCity('Summit Pass', tab1);
      await expect
        .element(tab1.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '1');
      await expect.element(tab1.getByTestId('city-stage')).toHaveAttribute('data-stage-busy', 'false');

      // Tab 2 places a second block on "Summit Pass"; cross-tab storage event updates Tab 1's active city & Stage.
      foreground(2);
      const beforeTab2SecondBlock = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      const tab2Target1 = projectGridCellToViewport(tab2App.getStage()!.getSnapshot(), {
        x: 3,
        z: -1,
      });
      await tab2.getByTestId('city-stage-canvas').click({ position: tab2Target1 });
      await expect
        .element(tab2.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '2');

      const afterTab2SecondBlock = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
      dispatchCrossTabLocalStorageEvent(beforeTab2SecondBlock, afterTab2SecondBlock);

      await expect
        .element(tab1.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '2');
      await expect
        .element(tab1.getByTestId('city-summary-badge'))
        .toMatchTextContent(/2 blocks/);
      expect(tab1App.getStage()!.getSnapshot().blocks).toEqual(
        toRenderedBlocks([
          { x: 2, z: -1, pieceId: 'dirt-path-straight', rotation: DEFAULT_BLOCK_ROTATION },
          { x: 3, z: -1, pieceId: 'dirt-path-straight', rotation: DEFAULT_BLOCK_ROTATION },
        ]),
      );

      // Tab 1 places a third block on "Summit Pass" -> all edits across both tabs and all cities remain intact.
      foreground(1);
      const tab1Target2 = projectGridCellToViewport(tab1App.getStage()!.getSnapshot(), {
        x: 4,
        z: -1,
      });
      await tab1.getByTestId('city-stage-canvas').click({ position: tab1Target2 });
      await expect
        .element(tab1.getByTestId('city-stage'))
        .toHaveAttribute('data-rendered-blocks', '3');

      const savedLibrary = openCityLibrary(window.localStorage);
      expect(savedLibrary.list().map((city) => city.name)).toEqual([
        STARTER_CITY.name,
        'Harbor Loop',
        'Summit Pass',
      ]);
      expect(savedLibrary.get('city-harbor-loop')?.blocks).toEqual([
        { x: 0, z: 0, pieceId: 'pavement-road', rotation: DEFAULT_BLOCK_ROTATION },
      ]);
      expect(savedLibrary.get('city-summit-pass')?.blocks).toEqual([
        { x: 2, z: -1, pieceId: 'dirt-path-straight', rotation: DEFAULT_BLOCK_ROTATION },
        { x: 3, z: -1, pieceId: 'dirt-path-straight', rotation: DEFAULT_BLOCK_ROTATION },
        { x: 4, z: -1, pieceId: 'pavement-road', rotation: DEFAULT_BLOCK_ROTATION },
      ]);

      // Malformed cross-tab write transitions Tab 1 conservatively to read-only without overwriting corrupt data.
      const validPayload = window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!;
      const corruptPayload = '{corrupt-cross-tab-json';
      window.localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, corruptPayload);
      dispatchCrossTabLocalStorageEvent(validPayload, corruptPayload);

      await expect.element(tab1.getByTestId('builder-error')).toBeVisible();
      await expect.element(tab1.getByTestId('retry-storage-button')).toBeVisible();
      await expect.element(tab1.getByTestId('city-summary-badge')).toMatchTextContent(/Read-only/);
      await openSheet(tab1);
      await expect.element(sheetFor(tab1).getByRole('alert')).toMatchTextContent(/Saved cities are unavailable/);
      await expect.element(sheetFor(tab1).getByRole('button', { name: 'Summit Pass' })).not.toBeInTheDocument();
      await closeSheet(tab1);
      expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(corruptPayload);

      // Restoring valid storage in another tab reconciles Tab 1 back to active editing.
      window.localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, validPayload);
      dispatchCrossTabLocalStorageEvent(corruptPayload, validPayload);
      await expect.element(tab1.getByTestId('city-stage')).toHaveAttribute('data-stage-state', 'ready');
      expect((tab1.getByTestId('builder-error').element() as HTMLElement).hidden).toBe(true);
      expect(await listSavedCities(tab1)).toEqual([STARTER_CITY.name, 'Harbor Loop', 'Summit Pass']);
    } finally {
      tab2App?.dispose();
      tab2Root.remove();
    }
  });

  it('hides the entire stale Stage host, disables placement, distinguishes saved vs switch render failure, and recovers via Retry stage without false success', async () => {
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    let blockedModelSubstring: string | null = null;

    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader,
      url: string,
      onProgress?: (event: ProgressEvent) => void,
    ): Promise<GLTF> {
      if (blockedModelSubstring !== null && url.includes(blockedModelSubstring)) {
        return Promise.reject(new Error(`Simulated network failure for ${url}`));
      }
      return originalLoadAsync.call(this, url, onProgress);
    });

    // Seed localStorage with a compact race-ready starter layout (using only 'pavement-road') plus
    // a second city using 'pavement-road-crossing' so switching & placing trigger real uncached GLB loads.
    window.localStorage.setItem(
      CITY_LIBRARY_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        specRevision: CITY_LIBRARY_SPEC_REVISION,
        cities: [
          {
            id: STARTER_CITY_ID,
            name: STARTER_CITY.name,
            cellSize: GRID_CELL_SIZE,
            blocks: [
              { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
              { x: 0, z: 1, pieceId: 'pavement-road', rotation: 0 },
              { x: 0, z: 2, pieceId: 'pavement-road', rotation: 0 },
            ],
            markers: {
              startFinish: { x: 0, z: 0 },
              routeCheckpoints: [{ x: 0, z: 1 }],
              repairSlots: [{ x: 0, z: 2 }],
            },
          },
          {
            id: 'city-crossing-bay',
            name: 'Crossing Bay',
            cellSize: GRID_CELL_SIZE,
            blocks: [{ x: 0, z: 0, pieceId: 'pavement-road-crossing', rotation: 0 }],
            markers: {
              startFinish: null,
              routeCheckpoints: [],
              repairSlots: [],
            },
          },
        ],
      }),
    );

    const currentApp = remountFreshApp();
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await waitForStageIdle(currentApp, 3);

    // Initial city currently displays 3D canvas, 3 DOM marker badges, placement overlay, and the Course Legend.
    await selectToolbarPiece('pavement-road');
    await expect.element(page.getByTestId('city-stage-host')).toBeVisible();
    await expect.element(page.getByTestId('city-stage-canvas')).toBeVisible();
    expect(page.getByTestId('stage-marker').elements().length).toBe(3);
    await expect.element(page.getByTestId('stage-legend')).toBeVisible();
    await expect.element(page.getByTestId('stage-placement-overlay')).toBeVisible();

    // 1. Switch failure: block 'pavement-road-crossing' GLB and switch to "Crossing Bay".
    blockedModelSubstring = 'pavement-road-crossing';
    await selectSavedCity('Crossing Bay');

    const alertLocator = page.getByTestId('builder-error');
    const statusLocator = page.getByTestId('builder-status');
    const retryStageButton = page.getByTestId('retry-stage-button');
    const stageHost = page.getByTestId('city-stage-host');
    const focusStage = page.getByRole('button', { name: 'Focus stage' });

    await expect.element(alertLocator).toBeVisible();
    await expect
      .element(alertLocator)
      .toMatchTextContent(/Could not render "Crossing Bay" on city stage/);
    expect(alertLocator.element().textContent ?? '').not.toMatch(/Auto-saved/);
    await expect
      .element(statusLocator)
      .toMatchTextContent(/Stage rendering failed for "Crossing Bay"/);
    expect(statusLocator.element().textContent ?? '').not.toMatch(/Opened "Crossing Bay"/);

    // Entire stale Starter City stage host (canvas, prior markers, legend, placement grid/overlay) is hidden & placement disabled.
    expect((stageHost.element() as HTMLElement).hidden).toBe(true);
    await expect.element(stageHost).not.toBeVisible();
    await expect.element(focusStage).toBeDisabled();
    await expect.element(page.getByTestId('city-stage-canvas')).not.toBeVisible();
    await expect.element(page.getByTestId('stage-legend')).not.toBeVisible();
    await expect.element(page.getByTestId('stage-placement-overlay')).not.toBeVisible();
    for (const markerEl of page.getByTestId('stage-marker').elements()) {
      expect((markerEl as HTMLElement).offsetParent).toBeNull();
    }
    expect(page.getByTestId('city-stage').element().getAttribute('data-placement-enabled')).toBe(
      'false',
    );
    const straightRoadButton = page
      .getByRole('toolbar', { name: 'Road pieces' })
      .getByRole('button', { name: 'Straight Road', exact: true });
    expect((straightRoadButton.element() as HTMLButtonElement).disabled).toBe(true);
    await expect.element(retryStageButton).toBeVisible();

    // Recover from switch failure via Retry stage once 'road-crossing' loads again.
    blockedModelSubstring = null;
    await retryStageButton.click();
    let stage = await waitForStageIdle(currentApp, 1);
    await expect.element(stageHost).toBeVisible();
    await expect.element(focusStage).toBeEnabled();
    expect((alertLocator.element() as HTMLElement).hidden).toBe(true);
    expect((retryStageButton.element() as HTMLElement).hidden).toBe(true);
    expect((straightRoadButton.element() as HTMLButtonElement).disabled).toBe(false);
    expect(stage.getSnapshot().blocks).toEqual(
      toRenderedBlocks([
        { x: 0, z: 0, pieceId: 'pavement-road-crossing', rotation: DEFAULT_BLOCK_ROTATION },
      ]),
    );

    // 2. Placement failure: block 'tunnel' GLB and place 'tunnel-open' at (1, 0) in "Crossing Bay".
    blockedModelSubstring = 'tunnel';
    await selectToolbarPiece('tunnel-open');
    const placementTarget = projectGridCellToViewport(stage.getSnapshot(), { x: 1, z: 0 });
    await page.getByTestId('city-stage-canvas').click({ position: placementTarget });

    await expect.element(alertLocator).toBeVisible();
    await expect
      .element(alertLocator)
      .toMatchTextContent(/Auto-saved "Crossing Bay", but could not update city stage/);
    await expect
      .element(statusLocator)
      .toMatchTextContent(/Auto-saved "Crossing Bay", but stage rendering failed/);
    expect(statusLocator.element().textContent ?? '').not.toMatch(/Placed /);

    // Placement was persisted to localStorage (2 blocks), while entire stale 1-block Stage host is hidden & disabled.
    expect(openCityLibrary(window.localStorage).get('city-crossing-bay')?.blocks).toHaveLength(2);
    await expect.element(page.getByTestId('city-summary-badge')).toMatchTextContent(/2 blocks/);
    expect((stageHost.element() as HTMLElement).hidden).toBe(true);
    await expect.element(stageHost).not.toBeVisible();
    expect(page.getByTestId('city-stage').element().getAttribute('data-placement-enabled')).toBe(
      'false',
    );
    const tunnelButton = page
      .getByRole('toolbar', { name: 'Road pieces' })
      .getByRole('button', { name: getRoadBlockPiece('tunnel-open')!.label, exact: true });
    expect((tunnelButton.element() as HTMLButtonElement).disabled).toBe(true);
    await expect.element(retryStageButton).toBeVisible();

    // First Retry stage while 'tunnel' GLB is STILL failing must not emit false success or enable placement.
    await retryStageButton.click();
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-stage-state', 'error');
    await expect.element(retryStageButton).toBeVisible();
    expect(page.getByTestId('city-stage').element().getAttribute('data-placement-enabled')).toBe(
      'false',
    );
    expect((tunnelButton.element() as HTMLButtonElement).disabled).toBe(true);
    await expect
      .element(statusLocator)
      .toMatchTextContent(/Stage rendering failed for "Crossing Bay"/);
    expect(statusLocator.element().textContent ?? '').not.toMatch(/Click an open grid cell/);

    // Second Retry stage once 'tunnel' GLB succeeds restores Stage with BOTH saved blocks and re-enables placement.
    blockedModelSubstring = null;
    await retryStageButton.click();
    stage = await waitForStageIdle(currentApp, 2);
    await expect.element(stageHost).toBeVisible();
    expect((retryStageButton.element() as HTMLElement).hidden).toBe(true);
    expect((alertLocator.element() as HTMLElement).hidden).toBe(true);
    expect((tunnelButton.element() as HTMLButtonElement).disabled).toBe(false);
    await expect
      .element(page.getByTestId('city-stage'))
      .toHaveAttribute('data-placement-enabled', 'true');
    expect(stage.getSnapshot().blocks).toEqual(
      toRenderedBlocks([
        { x: 0, z: 0, pieceId: 'pavement-road-crossing', rotation: DEFAULT_BLOCK_ROTATION },
        { x: 1, z: 0, pieceId: 'tunnel-open', rotation: DEFAULT_BLOCK_ROTATION },
      ]),
    );
  });
});
