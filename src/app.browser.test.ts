// @module-tag gameplay-builder

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  STARTER_CITY_ID,
  createStarterCity,
  getPlacedBlockConnections,
  type CityDefinition,
} from './city/index.js';
import { getPlacedGroundPolygons, getPlacedRoadOpenings, groundContainsPoint } from './city/footprints.js';
import { HEIGHT_STEP } from './city/profile.js';
import { mountCityStage, projectGridCellToViewport, projectWorldPointToViewport } from './stage/index.js';

function observeStageScene(): () => THREE.Scene {
  const update = THREE.Scene.prototype.updateMatrixWorld;
  let scene!: THREE.Scene;
  vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (
    this: THREE.Scene,
    force?: boolean,
  ) {
    if (this.getObjectByName('placement-preview')) scene = this;
    update.call(this, force);
  });
  return () => scene;
}

function smallCity(): CityDefinition {
  return {
    id: 'browser-fixture',
    name: 'Browser Fixture',
    cellSize: GRID_CELL_SIZE,
    blocks: [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 90 }],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
}

describe('City Builder browser integration', () => {
  let mountRoot: HTMLDivElement;
  let app: AppController | null = null;

  beforeEach(async () => {
    await page.viewport(800, 520);
    window.localStorage.clear();
    window.sessionStorage.clear();

    mountRoot = document.createElement('div');
    mountRoot.id = 'app';
    document.body.append(mountRoot);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    app?.dispose();
    app = null;
    mountRoot.remove();
    window.localStorage.clear();
    window.sessionStorage.clear();
    await page.viewport(1280, 800);
  });

  it('renders a textured road again after same-realm teardown', async () => {
    await page.viewport(640, 480);
    const updateWorld = THREE.Scene.prototype.updateMatrixWorld;
    let renderedBlocks: THREE.Object3D | undefined;
    vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (
      this: THREE.Scene,
      force?: boolean,
    ) {
      const blocks = this.getObjectByName('city-blocks');
      if (blocks) renderedBlocks = blocks;
      updateWorld.call(this, force);
    });
    const roadBitmap = (): ImageBitmap => {
      const bitmaps: ImageBitmap[] = [];
      renderedBlocks?.traverseVisible((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (material instanceof THREE.MeshLambertMaterial && material.map?.image instanceof ImageBitmap) {
            bitmaps.push(material.map.image);
          }
        }
      });
      expect(bitmaps.length).toBeGreaterThan(0);
      return bitmaps[0]!;
    };
    app = mountApp(mountRoot, { createCity: smallCity });
    const first = app.openCityBuilder();
    await first.waitForReady();
    const firstGl = first.canvas.getContext('webgl2')!;
    expect(firstGl.getContextAttributes()?.preserveDrawingBuffer).toBe(false);
    expect(firstGl.getError()).toBe(firstGl.NO_ERROR);
    expect(THREE.Cache.enabled).toBe(false);
    const firstBitmap = roadBitmap();
    expect(firstBitmap.width).toBeGreaterThan(0);
    app.dispose();
    expect(firstBitmap.width).toBe(0);
    renderedBlocks = undefined;

    app = mountApp(mountRoot, { createCity: smallCity, preserveDrawingBuffer: true });
    const reopened = app.openCityBuilder();
    const snapshot = await reopened.waitForReady();
    expect(reopened.canvas).not.toBe(first.canvas);
    expect(snapshot.renderedBlockCount).toBe(1);
    expect(THREE.Cache.enabled).toBe(false);
    const reopenedBitmap = roadBitmap();
    expect(reopenedBitmap).not.toBe(firstBitmap);
    expect(reopenedBitmap.width).toBeGreaterThan(0);
    expect(reopenedBitmap.height).toBeGreaterThan(0);

    const gl = reopened.canvas.getContext('webgl2')!;
    const sample = document.createElement('canvas');
    sample.width = sample.height = 32;
    const context = sample.getContext('2d')!;
    context.drawImage(reopened.canvas, 0, 0, sample.width, sample.height);
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
    const colors = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      colors.add(((pixels[i]! >> 4) << 8) | ((pixels[i + 1]! >> 4) << 4) | (pixels[i + 2]! >> 4));
    }
    expect(colors.size).toBeGreaterThan(5);
    expect(gl.isContextLost()).toBe(false);
    expect(gl.getError()).toBe(gl.NO_ERROR);
  });

  it('frees late async GLTF template geometries, materials, textures, and ImageBitmaps when disposed or failed mid-load', async () => {
    const twoBlockCity: CityDefinition = {
      ...createStarterCity(),
      blocks: [
        { x: 0, z: 0, pieceId: 'road-straight', rotation: 90 },
        { x: 0, z: 1, pieceId: 'road-crossing', rotation: 0 },
      ],
      markers: {
        startFinish: { x: 0, z: 0 },
        routeCheckpoints: [{ x: 0, z: 1 }],
        repairSlots: [],
      },
    };

    interface TrackedTemplateResources {
      readonly geometryDisposeSpies: Array<ReturnType<typeof vi.spyOn>>;
      readonly materialDisposeSpies: Array<ReturnType<typeof vi.spyOn>>;
      readonly textureDisposeSpies: Array<ReturnType<typeof vi.spyOn>>;
      readonly bitmaps: ImageBitmap[];
    }

    function trackGltfResources(gltf: GLTF): TrackedTemplateResources {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      const textures = new Set<THREE.Texture>();
      const bitmaps = new Set<ImageBitmap>();

      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          geometries.add(obj.geometry);
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!mat) continue;
            materials.add(mat);
            for (const val of Object.values(mat)) {
              if (val instanceof THREE.Texture) {
                textures.add(val);
                if (typeof ImageBitmap !== 'undefined' && val.source?.data instanceof ImageBitmap) {
                  bitmaps.add(val.source.data);
                }
              }
            }
          }
        }
      });

      return {
        geometryDisposeSpies: [...geometries].map((g) => vi.spyOn(g, 'dispose')),
        materialDisposeSpies: [...materials].map((m) => vi.spyOn(m, 'dispose')),
        textureDisposeSpies: [...textures].map((t) => vi.spyOn(t, 'dispose')),
        bitmaps: [...bitmaps],
      };
    }

    const originalLoadAsync = GLTFLoader.prototype.loadAsync;

    // Case A: Stage is disposed while GLTF loads are still in flight.
    const releaseGatesA: Array<() => void> = [];
    const realLoadsReadyA: Array<Promise<void>> = [];
    const trackedA: TrackedTemplateResources[] = [];

    const spyA = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader,
      url: string,
    ): Promise<GLTF> {
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      releaseGatesA.push(releaseGate);

      let markDecoded!: () => void;
      realLoadsReadyA.push(
        new Promise<void>((resolve) => {
          markDecoded = resolve;
        }),
      );

      return originalLoadAsync.call(this, url).then(async (gltf) => {
        trackedA.push(trackGltfResources(gltf));
        markDecoded();
        await gate;
        return gltf;
      });
    });

    const hostA = document.createElement('div');
    mountRoot.append(hostA);
    const stageA = mountCityStage(hostA, twoBlockCity);

    await Promise.all(realLoadsReadyA);
    expect(trackedA).toHaveLength(2);
    for (const item of trackedA) {
      expect(item.bitmaps.length).toBeGreaterThan(0);
      for (const bmp of item.bitmaps) {
        expect(bmp.width).toBeGreaterThan(0);
      }
    }

    // Dispose BEFORE loadAsync promises resolve back to mountCityStage.
    stageA.dispose();

    for (const release of releaseGatesA) {
      release();
    }
    const settledA = await stageA.settled;
    expect(settledA.state).toBe('loading');
    expect(settledA.renderedBlockCount).toBe(0);

    for (const item of trackedA) {
      for (const gSpy of item.geometryDisposeSpies) expect(gSpy).toHaveBeenCalledTimes(1);
      for (const mSpy of item.materialDisposeSpies) expect(mSpy).toHaveBeenCalledTimes(1);
      for (const tSpy of item.textureDisposeSpies) expect(tSpy).toHaveBeenCalledTimes(1);
      for (const bmp of item.bitmaps) {
        expect(bmp.width).toBe(0);
        expect(bmp.height).toBe(0);
      }
    }

    // Case B: One piece fails immediately while a sibling piece resolves AFTER stage entered 'error'.
    spyA.mockReset();
    let releaseLateSibling!: () => void;
    const lateSiblingGate = new Promise<void>((resolve) => {
      releaseLateSibling = resolve;
    });
    let lateSiblingDecoded!: () => void;
    const lateSiblingReady = new Promise<void>((resolve) => {
      lateSiblingDecoded = resolve;
    });
    let lateTracked: TrackedTemplateResources | null = null;

    spyA.mockImplementation(function (this: GLTFLoader, url: string): Promise<GLTF> {
      if (url.includes('road-straight.glb')) {
        return Promise.reject(new Error('Simulated network failure'));
      }
      return originalLoadAsync.call(this, url).then(async (gltf) => {
        lateTracked = trackGltfResources(gltf);
        lateSiblingDecoded();
        await lateSiblingGate;
        return gltf;
      });
    });

    const hostB = document.createElement('div');
    mountRoot.append(hostB);
    const stageB = mountCityStage(hostB, twoBlockCity);

    const errorSnapshot = await stageB.settled;
    expect(errorSnapshot.state).toBe('error');

    await lateSiblingReady;
    expect(lateTracked).not.toBeNull();
    releaseLateSibling();
    // Allow microtasks for the late sibling handler to complete.
    await new Promise((resolve) => setTimeout(resolve, 0));

    for (const gSpy of lateTracked!.geometryDisposeSpies) expect(gSpy).toHaveBeenCalledTimes(1);
    for (const mSpy of lateTracked!.materialDisposeSpies) expect(mSpy).toHaveBeenCalledTimes(1);
    for (const tSpy of lateTracked!.textureDisposeSpies) expect(tSpy).toHaveBeenCalledTimes(1);
    for (const bmp of lateTracked!.bitmaps) {
      expect(bmp.width).toBe(0);
      expect(bmp.height).toBe(0);
    }

    stageB.dispose();
  });

  it('surfaces a visible Stage alert when road block assets cannot be loaded from assetBaseUrl', async () => {
    app = mountApp(mountRoot, {
      assetBaseUrl: '/__missing_road_block_assets__/',
    });

    await page.getByRole('button', { name: 'Track Builder', exact: true }).click();
    await expect.element(page.getByRole('navigation', { name: 'Builder navigation' })).toBeVisible();

    const stage = app.getStage();
    expect(stage).not.toBeNull();
    await expect(stage!.waitForReady()).rejects.toThrow(/Failed to load road block asset/);

    const snapshot = await stage!.settled;
    expect(stage!.getState()).toBe('error');
    expect(snapshot.state).toBe('error');
    expect(snapshot.errorMessage).toMatch(/Failed to load road block asset/);
    expect(snapshot.renderedBlockCount).toBe(0);
    expect(snapshot.renderedMarkerCount).toBe(0);

    await expect
      .element(page.getByTestId('city-stage'))
      .toHaveAttribute('data-stage-state', 'error');

    const alertLocator = page.getByRole('alert');
    await expect.element(alertLocator).toBeVisible();
    await expect
      .element(alertLocator)
      .toMatchTextContent(/Could not render city stage: Failed to load road block asset/);

    expect((page.getByTestId('stage-status').element() as HTMLElement).hidden).toBe(true);
    expect((page.getByTestId('stage-markers-overlay').element() as HTMLElement).hidden).toBe(true);
  });

  it('returns keyboard focus from palette search to stage editing', async () => {
    app = mountApp(mountRoot, { createCity: smallCity });
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const search = page.getByRole('textbox', { name: 'Search palette' });
    const clear = page.getByRole('button', { name: 'Clear search' });
    const focusStage = page.getByRole('button', { name: 'Focus stage' });
    const corner = page.getByRole('button', { name: 'Wide Road Corner', exact: true });
    const rotation = page.getByTestId('rotation-readout');
    await page.getByTestId('category-chip-road').click();
    await corner.click();
    await search.click();
    await userEvent.keyboard('repair');
    await expect.element(search).toHaveValue('repair');
    await expect.element(rotation).toHaveTextContent('0°');
    await expect.element(page.getByText('No matching pieces.', { exact: true })).toBeVisible();

    await userEvent.keyboard('{Tab}');
    await expect.element(clear).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.element(search).toHaveFocus();
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');

    await userEvent.keyboard('{Tab}');
    await expect.element(focusStage).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(stage.element);
    await userEvent.keyboard('r');
    await expect.element(rotation).toHaveTextContent('90°');
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-preview-rotation', '90');
  });

  it('rotates the active selection in place and saves its orientation after placement', { timeout: 10_000 }, async () => {
    await page.viewport(1024, 600);
    const city = { ...smallCity(), id: STARTER_CITY_ID, blocks: [] };
    const otherCity = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city, otherCity],
    }));
    const savedCities = (): CityDefinition[] =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities;
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const rotate = page.getByTestId('rotate-piece-button');
    const canvas = page.getByTestId('city-stage-canvas');
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const roads = strip.getByRole('group', { name: 'Roads' });
    const origin = { x: 0, z: 0 };
    const east = { x: 1, z: 0 };
    const position = (coord: typeof origin) => projectGridCellToViewport(stage.getSnapshot(), coord);
    const checkPreview = async (block: CityDefinition['blocks'][number], cells: string) => {
      await expect.poll(() => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]')).toEqual([block]);
      expect(stage.element.dataset.selectedCells).toBe(cells);
      expect(Number(stage.element.dataset.previewGhostYaw)).toBeCloseTo(-block.rotation * Math.PI / 180, 5);
      expect(app?.getActiveCity()).toEqual(city);
      expect(savedCities()).toEqual([city, otherCity]);
    };
    const touch = cdp();
    const tap = async (element: Element, { x, y }: { x: number; y: number }) => {
      const rect = element.getBoundingClientRect();
      const frame = window.frameElement?.getBoundingClientRect();
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: rect.left + (frame?.left ?? 0) + x, y: rect.top + (frame?.top ?? 0) + y }],
      });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    await straight.click();
    await straight.click();
    await roads.getByRole('button', { name: 'Corner', exact: true }).click();
    await canvas.hover({ position: position(origin) });
    const bend = { ...origin, pieceId: 'road-bend', rotation: 0 } as const;
    await checkPreview(bend, '0,0');
    await userEvent.keyboard('r');
    await checkPreview({ ...bend, rotation: 90 }, '0,0');

    await strip.getByRole('button', { name: 'Corner', exact: true }).click();
    await roads.getByRole('button', { name: 'Large Sweeping Corner', exact: true }).click();
    await canvas.hover({ position: position(origin) });
    const curve = { ...origin, pieceId: 'road-curve', rotation: 90 } as const;
    await checkPreview(curve, '-1,0 0,0 -1,1 0,1');
    await expect.element(rotate).toBeVisible();
    const rotateElement = rotate.element();
    expect(rotateElement.closest('[role="toolbar"]')).toBeNull();
    const rect = rotateElement.getBoundingClientRect();
    expect(rect.left).toBeLessThan(window.innerWidth / 2);
    expect(rect.top).toBeGreaterThan(window.innerHeight / 2);

    await rotate.click();
    await checkPreview({ ...curve, rotation: 180 }, '-1,-1 0,-1 -1,0 0,0');
    await rotate.click({ modifiers: ['Shift'] });
    await checkPreview(curve, '-1,0 0,0 -1,1 0,1');
    await canvas.hover({ position: position(east) });
    const placed = { ...curve, ...east };
    await checkPreview(placed, '0,0 1,0 0,1 1,1');
    await userEvent.keyboard('l');
    await checkPreview({ ...placed, rotation: 0 }, '1,0 2,0 1,1 2,1');

    await tap(stage.canvas, position(east));
    await tap(rotateElement, { x: rect.width / 2, y: rect.height / 2 });
    await checkPreview(placed, '0,0 1,0 0,1 1,1');
    await expect.element(undo).toBeDisabled();
    await tap(stage.canvas, position(east));
    const edited = { ...city, blocks: [placed] };
    expect(savedCities()).toEqual([edited, otherCity]);
    await undo.click();
    expect(savedCities()).toEqual([city, otherCity]);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    expect(savedCities()).toEqual([edited, otherCity]);
    app.dispose();
    app = mountApp(mountRoot);
    await app.openCityBuilder().waitForReady();
    expect(app.getActiveCity()).toEqual(edited);
  });

  it('previews either rotated bend exit uphill and reopens the saved grade', async () => {
    await page.viewport(1024, 600);
    const city = { ...smallCity(), id: STARTER_CITY_ID };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
    }));
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const coord = { x: 0, z: 0 };
    const pointer = () => ({
      position: projectGridCellToViewport(stage.getSnapshot(), coord, GRID_CELL_SIZE, 4 * HEIGHT_STEP),
    });

    await page.getByRole('textbox', { name: 'Search palette' }).fill('wide sweeping corner');
    await button('Wide Sweeping Corner').click();
    await page.getByRole('combobox', { name: 'Road height' }).selectOptions('4');
    await button('Ramp up 2 steps').click();
    await page.getByTestId('rotate-piece-button').click();
    const uphill = page.getByRole('combobox', { name: 'Uphill exit' });
    await uphill.selectOptions('north');
    await canvas.hover(pointer());
    await expect.element(pill).toMatchTextContent(/north exit Step 6/);
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-preview-ghost-visible', 'true');
    await uphill.selectOptions('west');
    await canvas.hover(pointer());
    await expect.element(pill).toMatchTextContent(/west exit Step 6/);
    await canvas.click(pointer());

    const saved = () => JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0] as CityDefinition;
    const bend = {
      ...coord, pieceId: 'road-curve', rotation: 90, elevation: 4,
      slope: { uphill: 'west', highElevation: 6 },
    };
    expect(saved().blocks).toEqual([...city.blocks, bend]);
    await button('Undo').click();
    expect(saved().blocks).toEqual(city.blocks);
    await button('Redo').click();
    expect(saved().blocks).toEqual([...city.blocks, bend]);
    app.dispose();
    app = mountApp(mountRoot);
    await app.openCityBuilder().waitForReady();
    expect(app.getActiveCity()?.blocks).toEqual([...city.blocks, bend]);
  });

  it('activates, expands and remembers elevation tools in the left toolbar', async () => {
    await page.viewport(1024, 600);
    app = mountApp(mountRoot, { createCity: smallCity });
    await app.openCityBuilder().waitForReady();
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const riseTrigger = strip.getByRole('button', { name: 'Rise', exact: true }).first();
    const flyout = strip.getByRole('group', { name: 'Elevate terrain' });
    const rise = flyout.getByRole('button', { name: 'Rise', exact: true });
    const lower = flyout.getByRole('button', { name: 'Lower', exact: true });

    await expect.element(strip).toHaveAttribute('aria-orientation', 'vertical');
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(riseTrigger).toHaveAttribute('aria-expanded', 'false');
    const trigger = riseTrigger.element() as HTMLButtonElement;
    const riseIcon = trigger.querySelector('path')?.getAttribute('d');

    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(riseTrigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{Enter}');
    await expect.element(riseTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect.element(flyout).toHaveAttribute('id', trigger.getAttribute('aria-controls')!);
    await expect.element(rise).toHaveAttribute('aria-pressed', 'true');
    const choices = [...flyout.element().querySelectorAll<HTMLButtonElement>('button')];
    expect(choices.map((choice) => choice.textContent)).toEqual(['Rise', 'Lower', 'Smooth', 'Flatten']);
    expect(new Set(choices.map((choice) => choice.querySelector('svg')?.innerHTML)).size).toBe(4);
    const palette = page.getByTestId('road-pieces-toolbar').element();
    expect(palette.querySelector('[data-testid="sculpt-option-smooth"]')).toBeNull();
    expect(palette.querySelector('[data-testid="sculpt-option-flatten"]')).toBeNull();
    expect(palette.querySelector('[data-testid="flatten-height-picker"]')).toBeNull();
    const tray = page.getByTestId('city-builder-side-sheet');
    const verifyLayout = () => {
      const stripRect = trigger.getBoundingClientRect();
      const flyoutRect = flyout.element().getBoundingClientRect();
      const trayRect = tray.element().getBoundingClientRect();
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      expect(stripRect.bottom).toBeLessThan(trayRect.top);
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(flyoutRect.left).toBeGreaterThan(stripRect.right);
      expect(flyoutRect.bottom).toBeLessThan(trayRect.top);
      expect(flyoutRect.right).toBeLessThan(window.innerWidth);
    };
    verifyLayout();
    await page.viewport(1024, 768);
    verifyLayout();
    await page.viewport(1280, 800);
    verifyLayout();
    await page.viewport(1024, 600);

    await userEvent.keyboard('{Enter}');
    await expect.element(riseTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{Enter}{Tab}');
    await expect.element(rise).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(lower).toHaveFocus();
    await userEvent.keyboard(' ');
    const lowerTrigger = strip.getByRole('button', { name: 'Lower', exact: true });
    await expect.element(lowerTrigger).toHaveFocus();
    await expect.element(lowerTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(lowerTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(lowerTrigger.element()).toBe(trigger);
    const lowerIcon = trigger.querySelector('path')?.getAttribute('d');
    expect(lowerIcon).not.toBe(riseIcon);

    await userEvent.keyboard('{Enter}{Tab}{Tab}');
    await expect.element(lower).toHaveFocus();
    await expect.element(lower).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{Escape}');
    await expect.element(lowerTrigger).toHaveFocus();
    await expect.element(lowerTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(lowerTrigger).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{Escape}');
    await expect.element(lowerTrigger).toHaveAttribute('aria-pressed', 'false');

    await lowerTrigger.click();
    await expect.element(lowerTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(lowerTrigger).toHaveAttribute('aria-expanded', 'false');
    await lowerTrigger.click();
    const smooth = flyout.getByRole('button', { name: 'Smooth', exact: true });
    await smooth.click();
    const smoothTrigger = strip.getByRole('button', { name: 'Smooth', exact: true }).first();
    await expect.element(smoothTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(smoothTrigger).toHaveAttribute('aria-expanded', 'false');
    const smoothIcon = trigger.querySelector('path')?.getAttribute('d');
    expect(smoothIcon).not.toBe(lowerIcon);
    expect(smoothIcon).not.toBe(riseIcon);
    const heightControl = page.getByTestId('flatten-height-control');
    const heightPicker = page.getByRole('combobox', { name: 'Flatten height' });
    await expect.element(heightPicker).not.toBeInTheDocument();
    expect((heightControl.element() as HTMLElement).hidden).toBe(true);
    expect(palette.contains(heightControl.element())).toBe(false);

    await smoothTrigger.click();
    const flatten = flyout.getByRole('button', { name: 'Flatten', exact: true });
    await flatten.click();
    const flattenTrigger = strip.getByRole('button', { name: 'Flatten', exact: true }).first();
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'false');
    const flattenIcon = trigger.querySelector('path')?.getAttribute('d');
    expect(flattenIcon).not.toBe(smoothIcon);
    await expect.element(heightPicker).toBeVisible();
    await heightPicker.selectOptions('4');
    await expect.element(heightPicker).toHaveValue('4');

    // Opening and closing the flyout keeps Flatten active and picker visible without overlap.
    await flattenTrigger.click();
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'true');
    const flyoutRect = flyout.element().getBoundingClientRect();
    const pickerRect = page.getByTestId('flatten-height-control').element().getBoundingClientRect();
    expect(pickerRect.left).toBeGreaterThan(flyoutRect.right);
    await userEvent.keyboard('{Escape}');
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(heightPicker).toBeVisible();

    // Switching away hides the picker while remembering Flatten and its selected notch.
    await strip.getByRole('button', { name: 'Erase', exact: true }).click();
    await expect.element(heightPicker).not.toBeInTheDocument();
    expect((heightControl.element() as HTMLElement).hidden).toBe(true);
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'false');
    await flattenTrigger.click();
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(heightPicker).toBeVisible();
    await expect.element(heightPicker).toHaveValue('4');

    await page.getByTestId('category-chip-scenery').click();
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(page.getByTestId('sculpt-option-raise')).toBeVisible();
    const legacyLower = page.getByTestId('sculpt-option-lower');
    await expect.element(legacyLower).toBeVisible();
    expect(palette.querySelector('[data-testid="sculpt-option-smooth"]')).toBeNull();
    expect(palette.querySelector('[data-testid="sculpt-option-flatten"]')).toBeNull();
    await legacyLower.click();
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(legacyLower).toHaveAttribute('aria-pressed', 'true');
    await expect.element(heightPicker).not.toBeInTheDocument();
    expect((heightControl.element() as HTMLElement).hidden).toBe(true);
  });

  it('saves and undoes both approaches when raising a corner beside a crosswalk', async () => {
    await page.viewport(1024, 600);
    const city: CityDefinition = {
      ...smallCity(), id: STARTER_CITY_ID,
      blocks: [
        { x: -2, z: 0, pieceId: 'road-straight', rotation: 0 },
        { x: -1, z: 0, pieceId: 'road-crossing', rotation: 0 },
        { x: 0, z: 0, pieceId: 'road-bend', rotation: 0 },
        { x: 0, z: 1, pieceId: 'road-straight', rotation: 90 },
      ],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
    }));
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const original = app.getActiveCity();
    await page.getByRole('button', { name: 'Rise', exact: true }).click();
    const position = projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE, 0);
    const canvas = page.getByTestId('city-stage-canvas');
    await canvas.hover({ position });
    expect(app.getActiveCity()).toEqual(original);
    await canvas.click({ position });
    const raised = app.getActiveCity();
    expect(raised?.blocks).toMatchObject([
      { slope: { uphill: 'east', highElevation: 1 } },
      { elevation: 1, pieceId: 'road-crossing' },
      { elevation: 1, pieceId: 'road-bend' },
      { slope: { uphill: 'north', highElevation: 1 } },
    ]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect(app.getActiveCity()).toEqual(original);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    app.dispose();
    app = mountApp(mountRoot);
    await app.openCityBuilder().waitForReady();
    expect(app.getActiveCity()).toEqual(raised);
  });

  it('auto-saves an elevated tile and restores the whole edit through undo and redo', async () => {
    await page.viewport(1024, 600);
    const coord = { x: 0, z: 0 };
    const fixture = smallCity();
    const city: CityDefinition = {
      ...fixture,
      id: STARTER_CITY_ID,
      blocks: [...fixture.blocks, { ...coord, pieceId: 'road-straight', rotation: 180, elevation: 4 }],
      markers: { ...fixture.markers, routeCheckpoints: [{ ...coord, elevation: 4 }] },
    };
    const otherCity = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city, otherCity],
    }));
    const readCity = (id: string): CityDefinition => {
      const cities: CityDefinition[] = JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities;
      return cities.find((candidate) => candidate.id === id)!;
    };
    app = mountApp(mountRoot);
    let stage = app.openCityBuilder();
    await stage.waitForReady();

    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const trigger = strip.getByRole('button', { name: 'Rise', exact: true });
    const canvas = page.getByTestId('city-stage-canvas');
    const clickTile = (step: number) => canvas.click({
      position: projectGridCellToViewport(stage.getSnapshot(), coord, GRID_CELL_SIZE, step * HEIGHT_STEP),
    });

    await trigger.click();
    await clickTile(4);
    const elevated = readCity(city.id);
    expect(elevated.blocks.map(({ elevation }) => elevation)).toEqual([1, 5]);
    expect(elevated.markers.routeCheckpoints).toEqual([{ ...coord, elevation: 5 }]);
    expect(elevated.terrain?.[0]).toMatchObject({
      ...coord, corners: { northwest: 1, northeast: 1, southeast: 1, southwest: 1 },
    });
    const savedOther = readCity(otherCity.id);
    expect(savedOther.blocks).toEqual(otherCity.blocks);

    await button('Undo').click();
    expect(readCity(city.id).blocks.map(({ elevation }) => elevation ?? 0)).toEqual([0, 4]);
    expect(readCity(city.id).markers).toEqual(city.markers);
    expect(readCity(city.id).terrain ?? []).toEqual([]);
    await button('Redo').click();
    expect(readCity(city.id)).toEqual(elevated);

    app.dispose();
    app = mountApp(mountRoot);
    stage = app.openCityBuilder();
    await stage.waitForReady();
    expect(app.getActiveCity()).toEqual(elevated);
    await trigger.click();
    await trigger.click();
    await strip.getByRole('group', { name: 'Elevate terrain' }).getByRole('button', { name: 'Lower' }).click();
    await clickTile(5);
    expect(readCity(city.id).blocks.map(({ elevation }) => elevation ?? 0)).toEqual([0, 4]);
    expect(readCity(city.id).markers).toEqual(city.markers);
    expect(readCity(otherCity.id)).toEqual(savedOther);
  });

  it('remembers terrain paint, confirms on a second tap and undoes each saved edit separately', async () => {
    await page.viewport(1024, 600);
    const coord = { x: 1, z: 0 };
    const corners = { northwest: 1, northeast: 0, southeast: 0, southwest: 1 };
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      terrain: [{ ...coord, corners, paint: 'rock' }],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city],
    }));
    const savedCity = (): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const trigger = (name: string) => strip.getByRole('button', { name, exact: true }).first();
    const flyout = strip.getByRole('group', { name: 'Paint terrain' });
    const choice = (name: string) => flyout.getByRole('button', { name, exact: true });
    await expect.element(trigger('Pavement')).toHaveAttribute('aria-pressed', 'false');
    await trigger('Pavement').click();
    await expect.element(trigger('Pavement')).toHaveAttribute('aria-expanded', 'false');
    await trigger('Pavement').click();
    await expect.element(flyout).toBeVisible();
    const choices = [...flyout.element().querySelectorAll('button')];
    expect(choices.map((button) => button.textContent)).toEqual([
      'Pavement', 'Asphalt', 'Rock', 'Dirt', 'Sand', 'Grass',
    ]);
    expect(new Set(choices.map((button) => button.querySelector('svg')?.innerHTML)).size).toBe(6);
    const stripRect = trigger('Pavement').element().getBoundingClientRect();
    const flyoutRect = flyout.element().getBoundingClientRect();
    const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    expect(flyoutRect.left).toBeGreaterThan(stripRect.right);
    expect(flyoutRect.bottom).toBeLessThan(trayRect.top);
    expect(flyoutRect.right).toBeLessThan(window.innerWidth);

    await choice('Sand').click();
    await expect.element(trigger('Sand')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(trigger('Sand')).toHaveAttribute('aria-expanded', 'false');
    await trigger('Rise').click();
    await expect.element(trigger('Sand')).toHaveAttribute('aria-pressed', 'false');
    await trigger('Sand').click();
    await expect.element(trigger('Sand')).toHaveAttribute('aria-expanded', 'false');
    await expect.element(trigger('Sand')).toHaveAttribute('aria-pressed', 'true');
    expect(savedCity().terrain).toEqual(city.terrain);

    const point = () => projectGridCellToViewport(stage.getSnapshot(), coord, GRID_CELL_SIZE, HEIGHT_STEP / 2);
    const tapTile = () => {
      const rect = stage.canvas.getBoundingClientRect();
      const { x, y } = point();
      for (const type of ['pointerdown', 'pointerup']) {
        stage.canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerType: 'touch', pointerId: 2, isPrimary: true,
          clientX: rect.left + x, clientY: rect.top + y, buttons: type === 'pointerdown' ? 1 : 0,
        }));
      }
    };
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    tapTile();
    expect(savedCity()).toEqual(city);
    await expect.element(undo).toBeDisabled();
    tapTile();
    const painted = savedCity();
    expect(painted.terrain).toEqual([{ ...coord, corners, paint: 'sand' }]);
    expect(painted.blocks).toEqual(city.blocks);
    expect(painted.markers).toEqual(city.markers);

    await trigger('Sand').click();
    await choice('Grass').click();
    await page.getByTestId('city-stage-canvas').click({ position: point() });
    expect(savedCity().terrain).toEqual([{ ...coord, corners, paint: 'grass' }]);
    await undo.click();
    expect(savedCity()).toEqual(painted);
    await undo.click();
    expect(savedCity()).toEqual(city);
    await expect.element(undo).toBeDisabled();
  });

  it('previews both Roads tool ends and a displaced building as one undoable edit', { timeout: 10_000 }, async () => {
    await page.viewport(1024, 600);
    const origin = { x: 0, z: 0 };
    const adjacent = { x: 1, z: 0 };
    const corners = { northwest: 0, northeast: 0, southeast: 0, southwest: 0 };
    const building = { ...adjacent, pieceId: 'building-shopfront', rotation: 0 } as const;
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      blocks: [building],
      terrain: [{ ...origin, corners, paint: 'dirt' }, { ...adjacent, corners, paint: 'sand' }],
    };
    const otherCity = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city, otherCity],
    }));
    const savedCities = (): CityDefinition[] =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities;
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    const flyout = strip.getByRole('group', { name: 'Roads' });
    const canvas = page.getByTestId('city-stage-canvas');
    const pointer = (coord: typeof origin) => ({
      position: projectGridCellToViewport(stage.getSnapshot(), coord),
    });

    await straight.click();
    await expect.element(straight).toHaveAttribute('aria-pressed', 'true');
    await expect.element(straight).toHaveAttribute('aria-expanded', 'false');
    await straight.click();
    await expect.element(flyout).toBeVisible();
    const choices = [...flyout.element().querySelectorAll('button')];
    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Straight', 'Corner', 'Large Sweeping Corner', 'Launch Ramp',
    ]);
    expect(new Set(choices.map((choice) => choice.querySelector('path')?.getAttribute('d'))).size).toBe(4);
    await page.viewport(375, 420);
    const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
    const flyoutRect = flyout.element().getBoundingClientRect();
    const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    expect(flyoutRect.top).toBeGreaterThan(railRect.bottom);
    expect(flyoutRect.bottom).toBeLessThan(trayRect.top);
    expect(flyoutRect.right).toBeLessThan(window.innerWidth);
    await page.viewport(1024, 600);

    await flyout.getByRole('button', { name: 'Corner', exact: true }).click();
    const corner = strip.getByRole('button', { name: 'Corner', exact: true }).first();
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');
    await strip.getByRole('button', { name: 'Pavement', exact: true }).click();
    await corner.click();
    await expect.element(corner).toHaveAttribute('aria-expanded', 'false');
    await corner.click();
    await flyout.getByRole('button', { name: 'Straight', exact: true }).click();

    await canvas.hover(pointer(origin));
    await expect.poll(() => stage.element.dataset.previewGhostPiece, { timeout: 4000 }).toBe('road-straight');
    await canvas.click(pointer(origin));
    await stage.waitForReady();
    const [started] = savedCities();
    expect(started!.blocks).toEqual([building, { ...origin, pieceId: 'road-straight', rotation: 0 }]);
    expect(started!.terrain).toEqual(city.terrain);

    const westEnd = { ...origin, pieceId: 'road-end', rotation: 180 };
    const eastEnd = { ...adjacent, pieceId: 'road-end', rotation: 0 };
    await canvas.hover(pointer(adjacent));
    const preview = () => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]');
    await expect.poll(preview, { timeout: 4000 }).toEqual([eastEnd, westEnd]);
    expect(JSON.parse(stage.element.dataset.previewHiddenBlocks!)).toEqual([building, started!.blocks[1]]);
    expect(savedCities()[0]).toEqual(started);
    await straight.hover();
    await expect.poll(() => stage.element.dataset.previewGhostVisible).toBe('false');
    expect(stage.element.dataset.previewHiddenBlocks).toBeUndefined();
    expect(savedCities()[0]).toEqual(started);
    await canvas.hover(pointer(adjacent));
    await expect.poll(preview).toEqual([eastEnd, westEnd]);
    await canvas.click(pointer(adjacent));
    await stage.waitForReady();
    const [connected] = savedCities();
    expect(connected!.blocks).toEqual([westEnd, eastEnd]);
    expect(connected!.terrain).toEqual(city.terrain);
    expect(connected!.markers).toEqual(city.markers);
    expect(savedCities()[1]).toEqual(otherCity);

    await button('Undo').click();
    expect(savedCities()[0]).toEqual(started);
    await button('Redo').click();
    expect(savedCities()[0]).toEqual(connected);
    app.dispose();
    app = mountApp(mountRoot);
    await app.openCityBuilder().waitForReady();
    expect(app.getActiveCity()).toEqual(connected);
  });

  it('keeps the selected cell while raising a Straight above an existing street', async () => {
    await page.viewport(1024, 600);
    const origin = { x: 0, z: 0 };
    const city: CityDefinition = {
      ...smallCity(), id: STARTER_CITY_ID,
      blocks: [{ ...origin, pieceId: 'road-straight', rotation: 0 }],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
    }));
    const savedCity = (): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    await strip.getByRole('button', { name: 'Straight', exact: true }).click();
    await userEvent.keyboard('r');
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), origin) });
    const preview = () => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]');
    const ground = { ...origin, pieceId: 'road-straight', rotation: 90 };
    await expect.poll(preview).toEqual([ground]);

    const deck = { ...ground, elevation: 4 };
    await page.getByRole('button', { name: 'Raise road height by 4 steps' }).click();
    await expect.poll(preview).toEqual([deck]);
    expect(savedCity().blocks).toEqual(city.blocks);
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), origin, GRID_CELL_SIZE, 4 * HEIGHT_STEP) });
    expect(savedCity().blocks).toEqual([...city.blocks, deck]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect(savedCity().blocks).toEqual(city.blocks);
  });

  it.each([
    { shape: 'Corner', pieceId: 'road-bend', cells: '0,0' },
    { shape: 'Large Sweeping Corner', pieceId: 'road-curve', cells: '-1,0 0,0 -1,1 0,1' },
  ] as const)('previews and saves the rotated Roads tool $shape at the chosen height', async ({ shape, pieceId, cells }) => {
    await page.viewport(1024, 600);
    const origin = { x: 0, z: 0 };
    const corners = { northwest: 0, northeast: 0, southeast: 0, southwest: 0 };
    const city: CityDefinition = {
      ...smallCity(), id: STARTER_CITY_ID, blocks: [],
      terrain: [{ ...origin, corners, paint: 'dirt' }],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
    }));
    const savedCity = (): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    await straight.click();
    await straight.click();
    await strip.getByRole('group', { name: 'Roads' }).getByRole('button', { name: shape, exact: true }).click();
    expect(app.getSelectedPieceId()).toBe(pieceId);
    await userEvent.keyboard('r');

    const canvas = page.getByTestId('city-stage-canvas');
    const preview = () => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]');
    const ground = { ...origin, pieceId, rotation: 90 } as const;
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), origin) });
    await expect.poll(preview).toEqual([ground]);
    expect(stage.element.dataset.selectedCells).toBe(cells);

    const height = page.getByRole('combobox', { name: 'Road height' });
    const deck = { ...ground, elevation: 4 };
    await height.selectOptions('4');
    await expect.poll(preview).toEqual([deck]);
    await height.selectOptions('auto');
    await expect.poll(preview).toEqual([ground]);
    expect(savedCity()).toEqual(city);

    await height.selectOptions('4');
    let expected: CityDefinition['blocks'][number] = deck;
    if (pieceId === 'road-curve') {
      await page.getByRole('button', { name: 'Ramp up 2 steps' }).click();
      await page.getByRole('combobox', { name: 'Uphill exit' }).selectOptions('north');
      expected = { ...deck, slope: { uphill: 'north', highElevation: 6 } };
    } else {
      await expect.element(page.getByRole('group', { name: 'Road profile' })).not.toBeInTheDocument();
    }
    await expect.poll(preview).toEqual([expected]);
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), origin, GRID_CELL_SIZE, 4 * HEIGHT_STEP) });
    expect(savedCity()).toEqual({ ...city, blocks: [expected] });
  });

  it('previews a crossing when a rotated Roads tool straight completes its fourth arm', { timeout: 10_000 }, async () => {
    await page.viewport(1024, 600);
    const origin = { x: 0, z: 0 };
    const north = { x: 0, z: -1 };
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      blocks: [
        { ...origin, pieceId: 'road-intersection', rotation: 0 },
        { x: -1, z: 0, pieceId: 'road-end', rotation: 180 },
        { x: 1, z: 0, pieceId: 'road-end', rotation: 0 },
        { x: 0, z: 1, pieceId: 'road-end', rotation: 90 },
      ],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
    }));
    const savedCity = (): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const straight = page.getByRole('toolbar', { name: 'Builder tool strip' })
      .getByRole('button', { name: 'Straight', exact: true });
    const canvas = page.getByTestId('city-stage-canvas');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const end = { ...north, pieceId: 'road-end', rotation: 270 };
    const crossing = { ...origin, pieceId: 'road-crossroad', rotation: 0 };

    await straight.click();
    await userEvent.keyboard('r');
    const northPointer = {
      position: projectGridCellToViewport(stage.getSnapshot(), north),
    };
    await canvas.hover(northPointer);
    await expect.poll(() => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]'), { timeout: 4000 })
      .toEqual([end, crossing]);
    expect(savedCity().blocks).toEqual(city.blocks);
    await expect.element(undo).toBeDisabled();
    await canvas.click(northPointer);
    expect(savedCity().blocks).toEqual([crossing, ...city.blocks.slice(1), end]);
    await undo.click();
    expect(savedCity().blocks).toEqual(city.blocks);
    await expect.element(undo).toBeDisabled();
  });

  it('registers singleton Erase on the toolbar strip, omits it from the Build Palette, and clears it on tool switch', async () => {
    await page.viewport(1024, 600);
    app = mountApp(mountRoot, { createCity: smallCity });
    await app.openCityBuilder().waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const palette = page.getByTestId('road-pieces-toolbar');
    const erase = strip.getByRole('button', { name: 'Erase', exact: true });
    const eraseEl = erase.element() as HTMLButtonElement;

    // Build Palette omits Erase and action duplicates; standalone controls remain visible outside it and the toolbar.
    expect(palette.element().querySelector('[data-testid="erase-tool-button"]')).toBeNull();
    expect(
      [...palette.element().querySelectorAll('button')].some((node) => node.textContent?.trim() === 'Erase'),
    ).toBe(false);
    expect(palette.element().querySelector('[data-testid="deselect-road-piece"]')).toBeNull();
    expect(palette.element().querySelector('[data-testid="undo-button"]')).toBeNull();
    expect(palette.element().querySelector('[data-testid="redo-button"]')).toBeNull();
    for (const testId of ['deselect-road-piece', 'undo-button', 'redo-button', 'rotate-piece-button']) {
      const control = page.getByTestId(testId);
      await expect.element(control).toBeVisible();
      expect(control.element().closest('[role="toolbar"]')).toBeNull();
      expect(palette.element().contains(control.element())).toBe(false);
    }

    // Singleton Erase has no flyout, indicator, aria-controls, or aria-expanded, and has a distinct icon.
    const triggers = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')];
    expect(triggers).toHaveLength(6);
    expect(triggers.at(-1)).toBe(eraseEl);
    expect(eraseEl.hasAttribute('aria-controls')).toBe(false);
    expect(eraseEl.hasAttribute('aria-expanded')).toBe(false);
    expect(eraseEl.closest('.builder-tool-strip__slot')?.querySelector('[role="group"]')).toBeNull();
    expect(getComputedStyle(eraseEl, '::after').content).toBe('none');
    const multiToolTriggers = triggers.slice(0, -1);
    for (const trigger of multiToolTriggers) {
      expect(trigger.hasAttribute('aria-controls')).toBe(true);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(getComputedStyle(trigger, '::after').content).not.toBe('none');
    }

    const eraseIcon = eraseEl.querySelector('svg')?.innerHTML;
    expect(eraseIcon).toBeTruthy();
    const otherIcons = new Set(
      [...strip.element().querySelectorAll('button')]
        .filter((button) => button !== eraseEl)
        .map((button) => button.querySelector('svg')?.innerHTML),
    );
    expect(otherIcons.has(eraseIcon)).toBe(false);

    // Visual and accessible pressed states toggle cleanly; repeated press leaves Erase active.
    const inactiveStyle = {
      background: getComputedStyle(eraseEl).backgroundColor,
      color: getComputedStyle(eraseEl).color,
      boxShadow: getComputedStyle(eraseEl).boxShadow,
    };
    await expect.element(erase).toHaveAttribute('aria-pressed', 'false');
    await erase.click();
    await expect.element(erase).toHaveAttribute('aria-pressed', 'true');
    const activeStyle = {
      background: getComputedStyle(eraseEl).backgroundColor,
      color: getComputedStyle(eraseEl).color,
      boxShadow: getComputedStyle(eraseEl).boxShadow,
    };
    expect(activeStyle).not.toEqual(inactiveStyle);

    await erase.click();
    await expect.element(erase).toHaveAttribute('aria-pressed', 'true');
    expect(eraseEl.hasAttribute('aria-expanded')).toBe(false);
    expect(strip.element().querySelectorAll('[role="group"]:not([hidden])')).toHaveLength(0);

    eraseEl.focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(erase).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard(' ');
    await expect.element(erase).toHaveAttribute('aria-pressed', 'true');
    expect(strip.element().querySelectorAll('[role="group"]:not([hidden])')).toHaveLength(0);

    // Escape clears Erase selection immediately (no flyout to close first).
    await userEvent.keyboard('{Escape}');
    await expect.element(erase).toHaveAttribute('aria-pressed', 'false');
    expect(getComputedStyle(eraseEl).boxShadow).toBe(inactiveStyle.boxShadow);

    // Select Corner, switch to Erase, then switch back to remembered Corner without opening Roads.
    const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    await straight.click();
    await straight.click();
    const roadsFlyout = strip.getByRole('group', { name: 'Roads' });
    await roadsFlyout.getByRole('button', { name: 'Corner', exact: true }).click();
    const corner = strip.getByRole('button', { name: 'Corner', exact: true }).first();
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');

    await erase.click();
    await expect.element(erase).toHaveAttribute('aria-pressed', 'true');
    await expect.element(corner).toHaveAttribute('aria-pressed', 'false');
    expect(app.getSelectedPieceId()).toBeNull();

    await corner.click();
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');
    await expect.element(corner).toHaveAttribute('aria-expanded', 'false');
    await expect.element(erase).toHaveAttribute('aria-pressed', 'false');
    expect(getComputedStyle(eraseEl).backgroundColor).toBe(inactiveStyle.background);
    expect(getComputedStyle(eraseEl).boxShadow).toBe(inactiveStyle.boxShadow);
    expect(app.getSelectedPieceId()).toBe('road-bend');

    // Navigation modal renders workspace inert so Erase cannot be activated while blocked.
    const workspaceEl = page.getByTestId('city-builder-workspace').element() as HTMLElement;
    await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
    expect(workspaceEl.inert).toBe(true);
    eraseEl.click();
    expect(eraseEl.getAttribute('aria-pressed')).toBe('false');
    await userEvent.keyboard('{Escape}');
    expect(workspaceEl.inert).toBe(false);

    // Verify all 6 slots (including Erase) and surrounding controls stay reachable without overlap.
    const checkResponsiveLayout = () => {
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      const stripRect = strip.element().getBoundingClientRect();
      const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
      const rotateRect = page.getByTestId('rotate-piece-button').element().getBoundingClientRect();
      const driveRect = page.getByTestId('builder-drive-button').element().getBoundingClientRect();
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(stripRect.bottom).toBeLessThan(trayRect.top);
      expect(stripRect.left).toBeGreaterThanOrEqual(0);
      expect(trayRect.right).toBeLessThanOrEqual(window.innerWidth + 1);
      expect(driveRect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
      expect(rotateRect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
      expect(rotateRect.right).toBeLessThanOrEqual(driveRect.left + 1);
      for (const trigger of triggers) {
        const rect = trigger.getBoundingClientRect();
        expect(rect.bottom).toBeLessThanOrEqual(trayRect.top);
        expect(rect.height).toBeGreaterThanOrEqual(24);
        const centerHit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        expect(trigger.contains(centerHit)).toBe(true);
      }
    };
    checkResponsiveLayout();
    await page.viewport(800, 520);
    checkResponsiveLayout();
    await page.viewport(375, 667);
    checkResponsiveLayout();
    await page.viewport(375, 600);
    checkResponsiveLayout();
    await page.viewport(375, 520);
    checkResponsiveLayout();
    const sceneryTrigger = strip.getByRole('button', { name: 'Woodland', exact: true }).first();
    await sceneryTrigger.click();
    await sceneryTrigger.click();
    const sceneryFlyout = strip.getByRole('group', { name: 'Scenery' });
    await expect.element(sceneryFlyout).toBeVisible();
    const sceneryGroupId = sceneryTrigger.element().getAttribute('aria-controls');
    expect(sceneryGroupId).toBeTruthy();
    const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
    const stripRect = strip.element().getBoundingClientRect();
    const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    const sceneryFlyoutRect = sceneryFlyout.element().getBoundingClientRect();
    expect(sceneryFlyoutRect.top).toBeGreaterThanOrEqual(railRect.bottom);
    expect(sceneryFlyoutRect.left).toBeGreaterThan(stripRect.right);
    expect(sceneryFlyoutRect.bottom).toBeLessThan(trayRect.top);
    expect(sceneryFlyoutRect.right).toBeLessThanOrEqual(window.innerWidth);
    await userEvent.keyboard('{Escape}');
    await expect.element(sceneryTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(sceneryGroupId!)?.hidden).toBe(true);
    await page.viewport(375, 481);
    checkResponsiveLayout();
    await corner.click();
    await corner.click();
    await expect.element(roadsFlyout).toBeVisible();
    const roadsRailRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
    const roadsStripRect = strip.element().getBoundingClientRect();
    const roadsTrayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    const roadsFlyoutRect = roadsFlyout.element().getBoundingClientRect();
    expect(roadsFlyoutRect.top).toBeGreaterThanOrEqual(roadsRailRect.bottom);
    expect(roadsFlyoutRect.left).toBeGreaterThan(roadsStripRect.right);
    expect(roadsFlyoutRect.bottom).toBeLessThan(roadsTrayRect.top);
    expect(roadsFlyoutRect.right).toBeLessThanOrEqual(window.innerWidth);
    await userEvent.keyboard('{Escape}');
    await expect.element(corner).toHaveAttribute('aria-expanded', 'false');
    await page.viewport(375, 480);
    checkResponsiveLayout();
    await page.viewport(375, 420);
    checkResponsiveLayout();
  });

  it.each(['mouse', 'touch'] as const)(
    'removes a misplaced Straight with %s via toolbar Erase while keeping a later Corner and resumes Corner',
    async (input) => {
      await page.viewport(1024, 600);
      const straightCoord = { x: -1, z: 0 };
      const cornerCoord = { x: 1, z: 0 };
      const city: CityDefinition = {
        ...smallCity(),
        id: STARTER_CITY_ID,
        blocks: [],
      };
      localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION,
        cities: [city],
      }));
      const savedCity = (): CityDefinition =>
        JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];
      app = mountApp(mountRoot);
      const stage = app.openCityBuilder();
      await stage.waitForReady();

      const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
      const canvas = page.getByTestId('city-stage-canvas');
      const straightTrigger = strip.getByRole('button', { name: 'Straight', exact: true }).first();
      const roadsFlyout = strip.getByRole('group', { name: 'Roads' });
      const eraseTrigger = strip.getByRole('button', { name: 'Erase', exact: true });
      const project = (coord: { x: number; z: number }) =>
        projectGridCellToViewport(stage.getSnapshot(), coord);

      // Place a Straight first, then switch to Corner and place it elsewhere.
      await straightTrigger.click();
      await canvas.click({ position: project(straightCoord) });
      await stage.waitForReady();
      const straightBlock = { ...straightCoord, pieceId: 'road-straight', rotation: 0 } as const;
      expect(savedCity().blocks).toEqual([straightBlock]);

      await straightTrigger.click();
      await roadsFlyout.getByRole('button', { name: 'Corner', exact: true }).click();
      const cornerTrigger = strip.getByRole('button', { name: 'Corner', exact: true }).first();
      await canvas.click({ position: project(cornerCoord) });
      await stage.waitForReady();
      const cornerBlock = { ...cornerCoord, pieceId: 'road-bend', rotation: 0 } as const;
      expect(savedCity().blocks).toEqual([straightBlock, cornerBlock]);

      // Activate Erase from the vertical strip without interacting with the legacy tray.
      await eraseTrigger.click();
      await expect.element(eraseTrigger).toHaveAttribute('aria-pressed', 'true');
      await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'false');

      const straightPos = project(straightCoord);
      if (input === 'mouse') {
        await canvas.click({ position: straightPos });
      } else {
        const tapStraight = () => {
          const rect = stage.canvas.getBoundingClientRect();
          for (const type of ['pointerdown', 'pointerup']) {
            stage.canvas.dispatchEvent(new PointerEvent(type, {
              bubbles: true,
              pointerType: 'touch',
              pointerId: 5,
              isPrimary: true,
              button: 0,
              clientX: rect.left + straightPos.x,
              clientY: rect.top + straightPos.y,
              buttons: type === 'pointerdown' ? 1 : 0,
            }));
          }
        };
        tapStraight();
        // First touch tap only previews; city remains unchanged until confirmed.
        await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-selection-state', 'ready');
        expect(savedCity().blocks).toEqual([straightBlock, cornerBlock]);
        tapStraight();
      }

      await expect.poll(() => savedCity().blocks).toEqual([cornerBlock]);
      await expect.element(eraseTrigger).toHaveAttribute('aria-pressed', 'true');

      // Resume remembered Corner directly without opening the Roads flyout.
      await cornerTrigger.click();
      await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'true');
      await expect.element(cornerTrigger).toHaveAttribute('aria-expanded', 'false');
      await expect.element(eraseTrigger).toHaveAttribute('aria-pressed', 'false');
      expect(app.getSelectedPieceId()).toBe('road-bend');

      // Right-click erase continues to remove a targeted block directly.
      const cornerPos = project(cornerCoord);
      const rect = stage.canvas.getBoundingClientRect();
      stage.canvas.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + cornerPos.x,
        clientY: rect.top + cornerPos.y,
      }));
      await expect.poll(() => savedCity().blocks).toEqual([]);
    },
  );

  it('erases a whole Large Sweeping Corner from a reopened city via a non-anchor tile and undoes once', async () => {
    await page.viewport(1024, 600);
    const curve = { x: 0, z: 0, pieceId: 'road-curve', rotation: 90 } as const;
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      blocks: [curve],
    };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city],
    }));
    const savedCity = (): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];

    // Reopen fresh so undo history starts empty.
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect.element(undo).toBeDisabled();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    await strip.getByRole('button', { name: 'Erase', exact: true }).click();

    // At rotation 90 and anchor (0, 0), (-1, 1) is an occupied non-anchor cell on the curve deck.
    const nonAnchorPos = projectGridCellToViewport(stage.getSnapshot(), { x: -1, z: 1 });
    await page.getByTestId('city-stage-canvas').click({ position: nonAnchorPos });
    await expect.poll(() => savedCity().blocks).toEqual([]);

    // One Undo restores the entire multi-tile corner at its original position and rotation.
    await undo.click();
    await expect.poll(() => savedCity().blocks).toEqual([curve]);
  });

  it.each([
    [1024, 600],
    [1280, 800],
  ] as const)('flattens terrain via the toolbar at %i×%i without the panel, previews displaced scenery, rejects road edits and persists undo/redo/reload', { timeout: 15_000 }, async (width, height) => {
    await page.viewport(width, height);
    const readScene = observeStageScene();
    const flat = (height: number) => ({
      northwest: height, northeast: height, southeast: height, southwest: height,
    });
    const road = { x: -1, z: 0, pieceId: 'road-straight', rotation: 90 } as const;
    const building = { x: 1, z: 0, pieceId: 'building-shopfront', rotation: 0 } as const;
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      blocks: [road, building],
      terrain: [
        { x: 0, z: 0, corners: flat(0), paint: 'dirt' },
        { x: 1, z: 0, corners: flat(0) },
      ],
    };
    const otherCity: CityDefinition = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city, otherCity],
    }));
    const readCity = (id: string): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities.find((entry: CityDefinition) => entry.id === id);

    app = mountApp(mountRoot);
    let stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const flyout = strip.getByRole('group', { name: 'Elevate terrain' });
    const palette = page.getByTestId('road-pieces-toolbar').element();
    const heightPicker = page.getByRole('combobox', { name: 'Flatten height' });
    const heightControl = page.getByTestId('flatten-height-control');
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    const status = page.getByTestId('builder-status');

    expect(palette.querySelector('[data-testid="sculpt-option-flatten"]')).toBeNull();
    expect(palette.querySelector('[data-testid="flatten-height-picker"]')).toBeNull();
    await expect.element(heightPicker).not.toBeInTheDocument();
    expect((heightControl.element() as HTMLElement).hidden).toBe(true);

    // Activate Flatten via keyboard without touching the legacy panel.
    const trigger = strip.getByRole('button', { name: 'Rise', exact: true }).first().element() as HTMLButtonElement;
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Enter}{Tab}{Tab}{Tab}{Tab}');
    await expect.element(flyout.getByRole('button', { name: 'Flatten', exact: true })).toHaveFocus();
    await userEvent.keyboard(' ');

    const flattenTrigger = strip.getByRole('button', { name: 'Flatten', exact: true }).first();
    await expect.element(flattenTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(flattenTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(heightPicker).toBeVisible();
    await heightPicker.selectOptions('4');
    await expect.element(heightPicker).toHaveValue('4');

    const checkViewport = () => {
      const stripRect = trigger.getBoundingClientRect();
      const pickerRect = heightControl.element().getBoundingClientRect();
      const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      const canvasRect = stage.canvas.getBoundingClientRect();
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(stripRect.bottom).toBeLessThan(trayRect.top);
      expect(pickerRect.left).toBeGreaterThan(stripRect.right);
      expect(pickerRect.right).toBeLessThanOrEqual(window.innerWidth);
      expect(pickerRect.bottom).toBeLessThan(trayRect.top);
      expect(canvasRect.width).toBeGreaterThan(window.innerWidth * 0.9);
      const pickerHit = document.elementFromPoint(
        pickerRect.left + pickerRect.width / 2,
        pickerRect.top + pickerRect.height / 2,
      );
      expect(heightControl.element().contains(pickerHit)).toBe(true);
    };
    checkViewport();

    const pointerAt = (x: number, z: number) => {
      const rect = stage.canvas.getBoundingClientRect();
      const point = projectGridCellToViewport(stage.getSnapshot(), { x, z });
      return { clientX: rect.left + point.x, clientY: rect.top + point.y };
    };
    const dragMouse = (from: readonly [number, number], to: readonly [number, number]) => {
      const start = pointerAt(from[0], from[1]);
      const end = pointerAt(to[0], to[1]);
      stage.canvas.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 1, ...start,
      }));
      stage.canvas.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: -1, buttons: 1, ...end,
      }));
      return () => stage.canvas.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 0, ...end,
      }));
    };

    // Unsafe stroke crossing a ground road rejects atomically with an explanation.
    const releaseUnsafe = dragMouse([0, 0], [-1, 0]);
    await expect.element(stage.element).toHaveAttribute('data-selection-state', 'blocked');
    await expect.element(pill).toMatchTextContent(/ground beneath a road/i);
    expect(readCity(city.id)).toEqual(city);
    releaseUnsafe();
    await expect.element(status).toMatchTextContent(/Cannot sculpt terrain/i);
    expect(readCity(city.id)).toEqual(city);
    await expect.element(undo).toBeDisabled();

    // Valid Flatten drag previews proposed height, differentiates neighbours and omits displaced building.
    const releaseValid = dragMouse([0, 0], [1, 0]);
    await vi.waitFor(() => {
      const preview = readScene().getObjectByName('sculpt-preview');
      expect(preview).toBeDefined();
      const outline = preview!.getObjectByName('sculpt-affected-cells') as THREE.LineSegments;
      expect(outline).toBeInstanceOf(THREE.LineSegments);
      const colors = outline.geometry.getAttribute('color');
      const brightnesses = new Set<number>();
      for (let i = 0; i < colors.count; i += 1) brightnesses.add(Number(colors.getX(i).toFixed(2)));
      expect(brightnesses.size).toBeGreaterThan(1);
    });
    await expect.element(stage.element).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(pill).toMatchTextContent(/6 m/);
    expect(JSON.parse(stage.element.dataset.previewHiddenBlocks ?? '[]')).toEqual([building]);
    expect(readCity(city.id)).toEqual(city);
    expect(app.getActiveCity()).toEqual(city);
    await expect.element(undo).toBeDisabled();

    releaseValid();
    await expect.poll(() => readCity(city.id).blocks).toEqual([road]);
    const flattened = readCity(city.id);
    expect(flattened.terrain).toEqual([
      { x: 0, z: 0, corners: flat(4), paint: 'dirt' },
      { x: 1, z: 0, corners: flat(4) },
    ]);
    expect(readCity(otherCity.id)).toEqual(otherCity);

    // Single undo restores terrain and displaced building together; redo reapplies both.
    await undo.click();
    await expect.poll(() => readCity(city.id)).toEqual(city);
    await redo.click();
    await expect.poll(() => readCity(city.id)).toEqual(flattened);

    // Reload preserves the flattened city and picker retains height across tool switches.
    app.dispose();
    app = mountApp(mountRoot);
    stage = app.openCityBuilder();
    await stage.waitForReady();
    expect(app.getActiveCity()).toEqual(flattened);
    expect(readCity(city.id)).toEqual(flattened);
    await expect.element(canvas).toBeVisible();
  });

  it('smooths a straight strip with touch at 1024×768 without the panel and persists undo/redo/reload', { timeout: 15_000 }, async () => {
    await page.viewport(1024, 768);
    const readScene = observeStageScene();
    const flat = (height: number) => ({
      northwest: height, northeast: height, southeast: height, southwest: height,
    });
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      blocks: [],
      terrain: [
        { x: 0, z: 0, corners: flat(0), paint: 'sand' },
        { x: 4, z: 0, corners: flat(4), paint: 'rock' },
        { x: 5, z: 0, corners: flat(2) },
      ],
    };
    const otherCity: CityDefinition = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city, otherCity],
    }));
    const readCity = (id: string): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities.find((entry: CityDefinition) => entry.id === id);

    app = mountApp(mountRoot);
    let stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const flyout = strip.getByRole('group', { name: 'Elevate terrain' });
    const palette = page.getByTestId('road-pieces-toolbar').element();
    const heightPicker = page.getByRole('combobox', { name: 'Flatten height' });
    const pill = page.getByTestId('stage-placement-pill');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });

    expect(palette.querySelector('[data-testid="sculpt-option-smooth"]')).toBeNull();
    expect(palette.querySelector('[data-testid="flatten-height-picker"]')).toBeNull();

    const touch = cdp();
    const frameOffset = () => {
      const frame = window.frameElement?.getBoundingClientRect();
      return { x: frame?.left ?? 0, y: frame?.top ?? 0 };
    };
    const tapElement = async (el: Element) => {
      const rect = el.getBoundingClientRect();
      const offset = frameOffset();
      const x = rect.left + offset.x + rect.width / 2;
      const y = rect.top + offset.y + rect.height / 2;
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    const riseTrigger = strip.getByRole('button', { name: 'Rise', exact: true }).first();
    await tapElement(riseTrigger.element());
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'true');
    await tapElement(riseTrigger.element());
    await expect.element(riseTrigger).toHaveAttribute('aria-expanded', 'true');
    await tapElement(flyout.getByRole('button', { name: 'Smooth', exact: true }).element());
    const smoothTrigger = strip.getByRole('button', { name: 'Smooth', exact: true }).first();
    await expect.element(smoothTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(smoothTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(heightPicker).not.toBeInTheDocument();
    expect((page.getByTestId('flatten-height-control').element() as HTMLElement).hidden).toBe(true);

    // Verify Stage and controls are visible and touch-operable together at landscape iPad 1024×768.
    const stripRect = smoothTrigger.element().getBoundingClientRect();
    const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
    const canvasRect = stage.canvas.getBoundingClientRect();
    expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
    expect(stripRect.bottom).toBeLessThan(trayRect.top);
    expect(canvasRect.width).toBeGreaterThan(window.innerWidth * 0.9);
    expect(canvasRect.height).toBeGreaterThan(window.innerHeight * 0.9);
    expect(getComputedStyle(stage.canvas).touchAction).toBe('none');

    // Touch drag across the straight strip from (0, 0) notch 0 to (4, 0) notch 4.
    const snapshot = stage.getSnapshot();
    const pointAt = (x: number, y: number) => {
      const projected = projectWorldPointToViewport(snapshot, { x: x * GRID_CELL_SIZE, y: y * HEIGHT_STEP, z: 0 });
      const offset = frameOffset();
      return { x: canvasRect.left + offset.x + projected.x, y: canvasRect.top + offset.y + projected.y };
    };
    const start = pointAt(0, 0);
    const mid = pointAt(2, 0);
    const end = pointAt(4, 4);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [mid] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });

    await vi.waitFor(() => {
      const preview = readScene().getObjectByName('sculpt-preview');
      expect(preview).toBeDefined();
      const startMarker = preview!.getObjectByName('sculpt-smooth-start') as THREE.Mesh;
      const endMarker = preview!.getObjectByName('sculpt-smooth-end') as THREE.Mesh;
      expect(startMarker).toBeInstanceOf(THREE.Mesh);
      expect(endMarker).toBeInstanceOf(THREE.Mesh);
      startMarker.geometry.computeBoundingBox();
      endMarker.geometry.computeBoundingBox();
      expect(startMarker.geometry.boundingBox!.getCenter(new THREE.Vector3()).x).toBeCloseTo(0);
      expect(endMarker.geometry.boundingBox!.getCenter(new THREE.Vector3()).x).toBeCloseTo(4 * GRID_CELL_SIZE);
    });
    await expect.element(pill).toMatchTextContent('Smooth · Steps 0 → 1 → 2 → 3 → 4 (0 → 6 m)');
    expect(readCity(city.id)).toEqual(city);
    expect(app.getActiveCity()).toEqual(city);
    await expect.element(undo).toBeDisabled();

    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => {
      const tiles = new Map((readCity(city.id).terrain ?? []).map((tile) => [`${tile.x},${tile.z}`, tile]));
      return [0, 1, 2, 3, 4].map((x) => tiles.get(`${x},0`)?.corners);
    }).toEqual([flat(0), flat(1), flat(2), flat(3), flat(4)]);
    const smoothed = readCity(city.id);
    const tiles = new Map((smoothed.terrain ?? []).map((tile) => [`${tile.x},${tile.z}`, tile]));
    expect(tiles.get('0,0')?.paint).toBe('sand');
    expect(tiles.get('4,0')?.paint).toBe('rock');
    expect(tiles.get('5,0')?.corners).toEqual(flat(2));
    expect(readCity(otherCity.id)).toEqual(otherCity);

    // Single undo restores original terrain; redo reapplies the graded strip; reload persists it.
    await tapElement(undo.element());
    await expect.poll(() => readCity(city.id)).toEqual(city);
    await tapElement(redo.element());
    await expect.poll(() => readCity(city.id)).toEqual(smoothed);

    app.dispose();
    app = mountApp(mountRoot);
    stage = app.openCityBuilder();
    await stage.waitForReady();
    expect(app.getActiveCity()).toEqual(smoothed);
    expect(readCity(city.id)).toEqual(smoothed);
  });

  it('chooses and remembers Launch Ramp in Roads, omits it from the palette, and builds eastbound across supported layouts', { timeout: 20_000 }, async () => {
    const approach = [
      { x: -2, z: 0, pieceId: 'road-straight', rotation: 0 },
      { x: -1, z: 0, pieceId: 'road-straight', rotation: 0 },
    ] as const;
    const city: CityDefinition = {
      ...smallCity(),
      id: STARTER_CITY_ID,
      name: 'Eastbound Ramp Fixture',
      blocks: [...approach],
    };
    const otherCity: CityDefinition = { ...smallCity(), id: 'other-city', name: 'Other City' };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city, otherCity],
    }));
    const readCity = (id: string): CityDefinition =>
      JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities.find((entry: CityDefinition) => entry.id === id);

    await page.viewport(1024, 768);
    app = mountApp(mountRoot);
    let stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const palette = page.getByTestId('road-pieces-toolbar').element();
    const flyout = strip.getByRole('group', { name: 'Roads' });
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    const straightTrigger = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    const triggerEl = straightTrigger.element() as HTMLButtonElement;

    // Palette must expose no separate Launch Ramp entry and no obsolete Jumps shape option.
    expect(palette.querySelector('[data-piece-id="road-launch-ramp"]')).toBeNull();
    expect(
      [...palette.querySelectorAll('button')].some((node) => node.textContent?.trim() === 'Launch Ramp'),
    ).toBe(false);
    const shapeSelect = page.getByRole('combobox', { name: 'Road shape' }).element() as HTMLSelectElement;
    expect([...shapeSelect.options].map((option) => option.value)).not.toContain('jump');
    const search = page.getByRole('textbox', { name: 'Search palette' });
    await search.fill('launch ramp');
    await expect.element(page.getByText('No matching pieces.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).click();

    // Landscape iPad touch (1024×768): open Roads via touch, verify all four native buttons, select Launch Ramp, and check operability.
    const touch = cdp();
    const frameOffset = () => {
      const frame = window.frameElement?.getBoundingClientRect();
      return { x: frame?.left ?? 0, y: frame?.top ?? 0 };
    };
    const tapElement = async (el: Element) => {
      const rect = el.getBoundingClientRect();
      const offset = frameOffset();
      const x = rect.left + offset.x + rect.width / 2;
      const y = rect.top + offset.y + rect.height / 2;
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    const verifyStageAndToolbar = (flyoutVisible: boolean) => {
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      const stripRect = strip.element().getBoundingClientRect();
      const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
      const canvasRect = stage.canvas.getBoundingClientRect();
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(stripRect.bottom).toBeLessThan(trayRect.top);
      expect(canvasRect.width).toBeGreaterThan(window.innerWidth * 0.9);
      expect(canvasRect.height).toBeGreaterThan(window.innerHeight * 0.9);
      const triggerRect = triggerEl.getBoundingClientRect();
      expect(triggerEl.contains(document.elementFromPoint(
        triggerRect.left + triggerRect.width / 2,
        triggerRect.top + triggerRect.height / 2,
      ))).toBe(true);
      if (flyoutVisible) {
        const flyoutRect = flyout.element().getBoundingClientRect();
        expect(flyoutRect.top).toBeGreaterThanOrEqual(railRect.bottom);
        expect(flyoutRect.left).toBeGreaterThan(stripRect.right);
        expect(flyoutRect.bottom).toBeLessThan(trayRect.top);
        expect(flyoutRect.right).toBeLessThanOrEqual(window.innerWidth);
      }
    };

    await tapElement(triggerEl);
    await expect.element(straightTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(straightTrigger).toHaveAttribute('aria-expanded', 'false');
    await tapElement(triggerEl);
    await expect.element(flyout).toBeVisible();
    await expect.element(straightTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect.element(flyout).toHaveAttribute('id', triggerEl.getAttribute('aria-controls')!);
    verifyStageAndToolbar(true);

    const choices = [...flyout.element().querySelectorAll('button')];
    expect(choices.every((choice) => choice.tagName === 'BUTTON')).toBe(true);
    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Straight', 'Corner', 'Large Sweeping Corner', 'Launch Ramp',
    ]);
    const rampChoice = flyout.getByRole('button', { name: 'Launch Ramp', exact: true });
    const rampIcon = rampChoice.element().querySelector('svg')?.innerHTML;
    expect(rampIcon).toBeTruthy();
    const otherIcons = new Set(
      [...strip.element().querySelectorAll('button')]
        .filter((button) => button !== rampChoice.element())
        .map((button) => button.querySelector('svg')?.innerHTML),
    );
    expect(otherIcons.has(rampIcon)).toBe(false);

    // Choosing Launch Ramp updates the Roads slot and closes the flyout.
    await tapElement(rampChoice.element());
    const rampSlot = strip.getByRole('button', { name: 'Launch Ramp', exact: true }).first();
    expect(rampSlot.element()).toBe(triggerEl);
    await expect.element(rampSlot).toHaveAttribute('aria-pressed', 'true');
    await expect.element(rampSlot).toHaveAttribute('aria-expanded', 'false');
    expect(app.getSelectedPieceId()).toBe('road-launch-ramp');
    expect(triggerEl.querySelector('svg')?.innerHTML).toBe(rampIcon);

    // Switching to another group and returning restores Launch Ramp in one press.
    const eraseButton = strip.getByRole('button', { name: 'Erase', exact: true });
    await tapElement(eraseButton.element());
    await expect.element(eraseButton).toHaveAttribute('aria-pressed', 'true');
    await expect.element(rampSlot).toHaveAttribute('aria-pressed', 'false');
    await tapElement(rampSlot.element());
    await expect.element(rampSlot).toHaveAttribute('aria-pressed', 'true');
    await expect.element(rampSlot).toHaveAttribute('aria-expanded', 'false');
    expect(app.getSelectedPieceId()).toBe('road-launch-ramp');

    // Check layout operability at both laptop viewports (1024×600 and 1280×800) with pointer & keyboard.
    for (const [width, height] of [[1024, 600], [1280, 800]] as const) {
      await page.viewport(width, height);
      verifyStageAndToolbar(false);
      triggerEl.focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(rampSlot).toHaveAttribute('aria-expanded', 'true');
      verifyStageAndToolbar(true);
      await userEvent.keyboard('{Escape}');
      await expect.element(rampSlot).toHaveAttribute('aria-expanded', 'false');
      await expect.element(rampSlot).toHaveAttribute('aria-pressed', 'true');
    }

    // Rotate counterclockwise (L) from 0° to 270° so the low end meets the eastbound approach on the west.
    const expectedRamp = { x: 0, z: 0, pieceId: 'road-launch-ramp', rotation: 270 } as const;
    await page.viewport(1024, 600);
    await userEvent.keyboard('l');
    await expect.element(page.getByTestId('rotation-readout')).toHaveTextContent('270°');

    const anchorPointer = () => ({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }) });
    const previewPieces = () => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]');

    // Invalid elevation rejects without preview, partial placement or history changes.
    await page.getByRole('combobox', { name: 'Road height' }).selectOptions('4');
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE, 4 * HEIGHT_STEP) });
    await expect.element(stage.element).toHaveAttribute('data-selection-state', 'blocked');
    await expect.element(pill).toMatchTextContent(/ground step 0/i);
    expect(previewPieces()).toEqual([]);
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE, 4 * HEIGHT_STEP) });
    expect(readCity(city.id).blocks).toEqual([...approach]);
    await expect.element(undo).toBeDisabled();

    // Return to ground and preview the two-tile ramp against the approach.
    await page.getByRole('combobox', { name: 'Road height' }).selectOptions('auto');
    await canvas.hover(anchorPointer());
    await expect.poll(previewPieces, { timeout: 4000 }).toEqual([expectedRamp]);
    expect(getPlacedRoadOpenings(expectedRamp)).toEqual([
      { direction: 'west', from: [-0.5, 0.4], to: [-0.5, -0.4] },
    ]);
    expect(getPlacedBlockConnections(expectedRamp)).toEqual(['west']);
    const footprint = getPlacedGroundPolygons(expectedRamp);
    expect(groundContainsPoint(footprint, { x: 0, z: 0 })).toBe(true);
    expect(groundContainsPoint(footprint, { x: 1, z: 0 })).toBe(true);
    expect(readCity(city.id).blocks).toEqual([...approach]);

    // Cancel by moving away: preview clears and history stays unchanged.
    await rampSlot.hover();
    await expect.poll(() => stage.element.dataset.previewGhostVisible).toBe('false');
    expect(readCity(city.id).blocks).toEqual([...approach]);
    await expect.element(undo).toBeDisabled();

    // Confirm placement, undo once to restore both tiles and approach, redo, then save and reload.
    await canvas.hover(anchorPointer());
    await expect.poll(previewPieces, { timeout: 4000 }).toEqual([expectedRamp]);
    await canvas.click(anchorPointer());
    await expect.poll(() => readCity(city.id).blocks).toEqual([...approach, expectedRamp]);
    expect(readCity(otherCity.id)).toEqual(otherCity);

    await undo.click();
    await expect.poll(() => readCity(city.id).blocks).toEqual([...approach]);
    await redo.click();
    await expect.poll(() => readCity(city.id).blocks).toEqual([...approach, expectedRamp]);

    app.dispose();
    app = mountApp(mountRoot);
    stage = app.openCityBuilder();
    await stage.waitForReady();
    expect(app.getActiveCity()?.blocks).toEqual([...approach, expectedRamp]);
    expect(readCity(city.id).blocks).toEqual([...approach, expectedRamp]);
  });

  it('clears the active tool and preview via Deselect and Escape while keeping remembered choices', async () => {
    await page.viewport(1024, 600);
    const city: CityDefinition = { ...smallCity(), id: STARTER_CITY_ID, blocks: [] };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city],
    }));
    const readSaved = () => JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0];

    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const roadsFlyout = strip.getByRole('group', { name: 'Roads' });
    const canvas = page.getByTestId('city-stage-canvas');
    const deselect = page.getByRole('button', { name: 'Deselect', exact: true });
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    const palette = page.getByTestId('road-pieces-toolbar').element();
    expect(palette.contains(deselect.element())).toBe(false);
    await expect.element(deselect).toBeDisabled();

    // Choose Corner from Roads without using the palette.
    const straightTrigger = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    await straightTrigger.click();
    await straightTrigger.click();
    await roadsFlyout.getByRole('button', { name: 'Corner', exact: true }).click();
    const cornerTrigger = strip.getByRole('button', { name: 'Corner', exact: true }).first();
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(deselect).toBeEnabled();

    // Click Deselect with an active preview: clears tool and preview, leaves city/history unchanged, remembers Corner.
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }) });
    await expect.element(stage.element).toHaveAttribute('data-preview-ghost-visible', 'true');
    await deselect.click();
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(cornerTrigger).toHaveAttribute('data-tool', 'road-bend');
    await expect.element(stage.element).toHaveAttribute('data-placement-mode', 'none');
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    await expect.element(deselect).toBeDisabled();
    await expect.element(undo).toBeDisabled();
    await expect.element(redo).toBeDisabled();
    expect(readSaved()).toEqual(city);

    // Reactivate Corner in one press without opening the flyout, then tap Deselect.
    await cornerTrigger.click();
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(cornerTrigger).toHaveAttribute('aria-expanded', 'false');
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }) });
    await expect.element(stage.element).toHaveAttribute('data-preview-ghost-visible', 'true');
    const touch = cdp();
    const deselectRect = deselect.element().getBoundingClientRect();
    const frame = window.frameElement?.getBoundingClientRect();
    const tx = deselectRect.left + (frame?.left ?? 0) + deselectRect.width / 2;
    const ty = deselectRect.top + (frame?.top ?? 0) + deselectRect.height / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(stage.element).toHaveAttribute('data-placement-mode', 'none');
    expect(readSaved()).toEqual(city);

    // Escape closes a focused flyout first, restores strip-button focus, then clears active tool while remembering Corner.
    await cornerTrigger.click();
    await cornerTrigger.click();
    await expect.element(roadsFlyout).toBeVisible();
    (roadsFlyout.getByRole('button', { name: 'Corner', exact: true }).element() as HTMLElement).focus();
    await userEvent.keyboard('{Escape}');
    await expect.element(cornerTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(cornerTrigger).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(cornerTrigger).toHaveAttribute('data-tool', 'road-bend');
    await expect.element(stage.element).toHaveAttribute('data-placement-mode', 'none');

    // Escape from the Stage with no flyout clears the tool and preview while keeping Corner remembered.
    await cornerTrigger.click();
    await canvas.hover({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }) });
    await expect.element(stage.element).toHaveAttribute('data-preview-ghost-visible', 'true');
    stage.element.focus();
    expect(document.activeElement).toBe(stage.element);
    await userEvent.keyboard('{Escape}');
    await expect.element(cornerTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(cornerTrigger).toHaveAttribute('data-tool', 'road-bend');
    await expect.element(stage.element).toHaveAttribute('data-placement-mode', 'none');
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
  });

  it('offers only All/Roads/Buildings/Scenery filters, omits removed controls, and filters/searches Roads', async () => {
    await page.viewport(1024, 600);
    app = mountApp(mountRoot, { createCity: smallCity });
    await app.openCityBuilder().waitForReady();

    const palette = page.getByTestId('road-pieces-toolbar').element();
    const categoryBar = page.getByTestId('palette-category-bar');
    const categories = [...categoryBar.element().querySelectorAll('button')].map((node) => node.textContent?.trim());
    expect(categories).toEqual(['All', 'Roads', 'Buildings', 'Scenery']);
    expect(palette.querySelector('[data-testid="palette-section-marker"]')).toBeNull();
    expect(palette.querySelector('[data-testid="category-chip-marker"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-start-finish"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-route-checkpoint"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-repair-slot"]')).toBeNull();
    expect(palette.querySelector('[data-testid="undo-button"]')).toBeNull();
    expect(palette.querySelector('[data-testid="redo-button"]')).toBeNull();
    expect(palette.querySelector('[data-testid="deselect-road-piece"]')).toBeNull();

    // Roads + Corners filter shows corner pieces and hides straight roads and other categories.
    await page.getByTestId('category-chip-road').click();
    await expect.element(page.getByTestId('palette-section-building')).not.toBeVisible();
    await expect.element(page.getByTestId('palette-section-scenery')).not.toBeVisible();
    const shapeSelect = page.getByRole('combobox', { name: 'Road shape' });
    await shapeSelect.selectOptions('corner');
    const roadSection = page.getByTestId('palette-section-road').element();
    const visibleAfterCorner = () =>
      [...roadSection.querySelectorAll<HTMLButtonElement>('.road-toolbar__road-group:not([hidden]) [data-testid="road-piece-option"]:not([hidden])')]
        .map((node) => node.dataset.pieceId);
    expect(visibleAfterCorner().length).toBeGreaterThan(0);
    expect(visibleAfterCorner()).toContain('road-bend');
    expect(visibleAfterCorner()).not.toContain('road-straight');

    // Category-scoped search for "straight" and clearing restores all Roads entries.
    const search = page.getByRole('textbox', { name: 'Search palette' });
    await search.fill('straight');
    const visibleAfterSearch = visibleAfterCorner();
    expect(visibleAfterSearch.length).toBeGreaterThan(0);
    expect(visibleAfterSearch.every((id) => id?.includes('straight') || roadSection.querySelector(`[data-piece-id="${id}"]`)?.textContent?.toLowerCase().includes('straight'))).toBe(true);
    await expect.element(page.getByTestId('palette-section-building')).not.toBeVisible();
    await expect.element(page.getByTestId('palette-section-scenery')).not.toBeVisible();

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect.element(search).toHaveValue('');
    const restoredRoads = visibleAfterCorner();
    expect(restoredRoads).toContain('road-straight');
    expect(restoredRoads).toContain('road-bend');
    expect(restoredRoads.length).toBeGreaterThan(visibleAfterSearch.length);
  });

  it('keeps Builder controls visible, operable, non-overlapping and Stage interactive across supported viewports', async () => {
    const city: CityDefinition = { ...smallCity(), id: STARTER_CITY_ID };
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [city],
    }));
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const rail = page.getByTestId('builder-navigation-rail');
    const actions = page.getByTestId('builder-selection-actions');
    const tray = page.getByTestId('city-builder-side-sheet');
    const drive = page.getByTestId('builder-drive-button');
    const workspaceEl = page.getByTestId('city-builder-workspace').element() as HTMLElement;
    const legendEl = stage.element.querySelector<HTMLElement>('.city-stage__legend');

    const overlaps = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const assertHitTestable = (el: Element) => {
      const r = el.getBoundingClientRect();
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.top).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(window.innerWidth + 1);
      expect(r.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      expect(el.contains(hit)).toBe(true);
    };

    const viewports = [
      { width: 1024, height: 600, mode: 'pointer' as const },
      { width: 1280, height: 800, mode: 'pointer' as const },
      { width: 1024, height: 768, mode: 'touch' as const },
    ];
    for (const { width, height, mode } of viewports) {
      await page.viewport(width, height);
      await expect.poll(() => stage.getSnapshot().viewport).toEqual({ width, height });
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

      // Single collapsed hamburger overlay at every supported width.
      const railButtons = [...rail.element().querySelectorAll('button')];
      expect(railButtons).toHaveLength(1);
      assertHitTestable(railButtons[0]!);

      // Core controls stay visible, hit-testable, and non-overlapping.
      const railRect = rail.element().getBoundingClientRect();
      const stripRect = strip.element().getBoundingClientRect();
      const actionsRect = actions.element().getBoundingClientRect();
      const trayRect = tray.element().getBoundingClientRect();
      const driveRect = drive.element().getBoundingClientRect();
      const canvasRect = stage.canvas.getBoundingClientRect();

      expect(canvasRect.width).toBeGreaterThan(width * 0.9);
      expect(canvasRect.height).toBeGreaterThan(height * 0.9);
      expect(driveRect.left).toBeGreaterThan(width / 2);
      expect(driveRect.top).toBeGreaterThan(height / 2);

      const rects = [railRect, stripRect, actionsRect, trayRect, driveRect];
      if (legendEl && getComputedStyle(legendEl).display !== 'none') {
        rects.push(legendEl.getBoundingClientRect());
      }
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
        }
      }
      for (const control of [
        ...actions.element().querySelectorAll('button'),
        ...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger'),
        drive.element(),
      ]) {
        assertHitTestable(control);
      }

      // Check Stage is interactive and modal navigation blocks editing without moving camera or changing city.
      const snapshotBefore = stage.getSnapshot();
      const framingBefore = {
        cameraPosition: snapshotBefore.cameraPosition,
        cameraTarget: snapshotBefore.cameraTarget,
        viewOffsetY: snapshotBefore.viewOffsetY,
      };
      if (mode === 'touch') {
        const touch = cdp();
        const frame = window.frameElement?.getBoundingClientRect();
        const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first().element();
        const sr = straight.getBoundingClientRect();
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: sr.left + (frame?.left ?? 0) + sr.width / 2, y: sr.top + (frame?.top ?? 0) + sr.height / 2 }],
        });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect.element(strip.getByRole('button', { name: 'Straight', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
        const deselectRect = page.getByTestId('deselect-road-piece').element().getBoundingClientRect();
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: deselectRect.left + (frame?.left ?? 0) + deselectRect.width / 2, y: deselectRect.top + (frame?.top ?? 0) + deselectRect.height / 2 }],
        });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
        await straight.click();
        await expect.element(straight).toHaveAttribute('aria-pressed', 'true');
        await page.getByTestId('deselect-road-piece').click();
      }
      await expect.element(strip.getByRole('button', { name: 'Straight', exact: true }).first()).toHaveAttribute('aria-pressed', 'false');

      await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
      expect(workspaceEl.inert).toBe(true);
      const snapshotOpen = stage.getSnapshot();
      expect({
        cameraPosition: snapshotOpen.cameraPosition,
        cameraTarget: snapshotOpen.cameraTarget,
        viewOffsetY: snapshotOpen.viewOffsetY,
      }).toEqual(framingBefore);
      await userEvent.keyboard('{Escape}');
      expect(workspaceEl.inert).toBe(false);
      const snapshotClosed = stage.getSnapshot();
      expect({
        cameraPosition: snapshotClosed.cameraPosition,
        cameraTarget: snapshotClosed.cameraTarget,
        viewOffsetY: snapshotClosed.viewOffsetY,
      }).toEqual(framingBefore);
      expect(app.getActiveCity()).toEqual(city);
    }

    // Collapsed navigation still shows a single hamburger button outside supported editing widths.
    await page.viewport(375, 667);
    expect(rail.element().querySelectorAll('button')).toHaveLength(1);
    assertHitTestable(rail.element().querySelector('button')!);
  });
});
