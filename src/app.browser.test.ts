import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import { GRID_CELL_SIZE, createStarterCity, type CityDefinition } from './city/index.js';
import { mountCityStage } from './stage/index.js';

function smallCity(): CityDefinition {
  return {
    id: 'browser-fixture',
    name: 'Browser Fixture',
    cellSize: GRID_CELL_SIZE,
    blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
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
        { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
        { x: 0, z: 1, pieceId: 'grass-road-transition', rotation: 0 },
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
      if (url.includes('pavement-road.glb')) {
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

    await page.getByRole('button', { name: 'City Builder', exact: true }).click();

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
    const corner = page.getByRole('button', { name: 'Road Corner', exact: true });
    const rotation = page.getByTestId('rotation-readout');
    await page.getByTestId('category-chip-road').click();
    await corner.click();
    await search.click();
    await userEvent.keyboard('repair');
    await expect.element(search).toHaveValue('repair');
    await expect.element(rotation).toHaveTextContent('0°');
    await expect.element(page.getByText('No matching pieces or markers.', { exact: true })).toBeVisible();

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
});
