import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  createStarterCity,
  getGridBounds,
  getRoadBlockPiece,
  gridCoordToWorldPosition,
  listCityMarkers,
  type CityDefinition,
  type GridCoord,
} from './city/index.js';
import {
  computeTabletopCameraFrame,
  getTabletopPlinthBounds,
  mountCityStage,
  projectGridCellToViewport,
  projectWorldPointToViewport,
  type CityStageHandle,
  type CityStageSnapshot,
  type RenderedMarkerSummary,
} from './stage/index.js';
import { getPiecePlacementTransform } from './stage/pieceRendering.js';

interface CanvasSampleStats {
  readonly cornerBackgroundRgb: readonly [number, number, number];
  readonly nonBackgroundRatio: number;
  readonly distinctColorBuckets: number;
  readonly luminanceSpan: number;
  readonly darkPixelCount: number;
}

function sampleStageCanvasPixels(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
): CanvasSampleStats {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;

  const cornerPixel = new Uint8Array(4);
  gl.readPixels(4, height - 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, cornerPixel);
  expect(cornerPixel[3]).toBe(255);
  const bgR = cornerPixel[0] ?? 0;
  const bgG = cornerPixel[1] ?? 0;
  const bgB = cornerPixel[2] ?? 0;

  // Sample the central tabletop region (middle 60% width x 65% height) where the 7x7 city sits.
  const regionX = Math.floor(width * 0.2);
  const regionY = Math.floor(height * 0.175);
  const regionW = Math.max(1, Math.floor(width * 0.6));
  const regionH = Math.max(1, Math.floor(height * 0.65));

  const pixels = new Uint8Array(regionW * regionH * 4);
  gl.readPixels(regionX, regionY, regionW, regionH, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

  const buckets = new Set<number>();
  let sampledCount = 0;
  let nonBackgroundCount = 0;
  let darkPixelCount = 0;
  let minLuma = 255;
  let maxLuma = 0;

  // Stride by 3 pixels in X and Y for fast, deterministic coverage of the rendered tabletop.
  for (let y = 0; y < regionH; y += 3) {
    for (let x = 0; x < regionW; x += 3) {
      const idx = (y * regionW + x) * 4;
      const r = pixels[idx] ?? 0;
      const g = pixels[idx + 1] ?? 0;
      const b = pixels[idx + 2] ?? 0;
      const a = pixels[idx + 3] ?? 0;

      expect(a).toBe(255);
      sampledCount += 1;

      const colorDist = Math.hypot(r - bgR, g - bgG, b - bgB);
      if (colorDist > 22) {
        nonBackgroundCount += 1;
      }

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
      if (luma < 145) {
        darkPixelCount += 1;
      }

      const bucketKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      buckets.add(bucketKey);
    }
  }

  return {
    cornerBackgroundRgb: [bgR, bgG, bgB],
    nonBackgroundRatio: sampledCount > 0 ? nonBackgroundCount / sampledCount : 0,
    distinctColorBuckets: buckets.size,
    luminanceSpan: maxLuma - minLuma,
    darkPixelCount,
  };
}

function hasWebGlPixelBelowMarker(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  viewport: { readonly width: number; readonly height: number },
  markerScreenPos: { readonly x: number; readonly y: number },
  predicate: (r: number, g: number, b: number) => boolean,
): boolean {
  const scaleX = gl.drawingBufferWidth / Math.max(1, viewport.width);
  const scaleY = gl.drawingBufferHeight / Math.max(1, viewport.height);

  const centerX = Math.round(markerScreenPos.x * scaleX);
  // WebGL readPixels Y=0 is bottom of canvas; 3D marker sits directly below its overhead labelAnchor.
  const anchorGlY = Math.round((viewport.height - markerScreenPos.y) * scaleY);
  const halfSpanX = Math.max(12, Math.round(32 * scaleX));
  const downSpanY = Math.max(24, Math.round(76 * scaleY));
  const upPadY = Math.max(4, Math.round(8 * scaleY));

  const x0 = Math.max(0, centerX - halfSpanX);
  const x1 = Math.min(gl.drawingBufferWidth, centerX + halfSpanX);
  const y0 = Math.max(0, anchorGlY - downSpanY);
  const y1 = Math.min(gl.drawingBufferHeight, anchorGlY + upPadY);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) {
    return false;
  }

  const buf = new Uint8Array(w * h * 4);
  gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);

  for (let i = 0; i < buf.length; i += 4) {
    if (predicate(buf[i] ?? 0, buf[i + 1] ?? 0, buf[i + 2] ?? 0)) {
      return true;
    }
  }
  return false;
}

function findRenderedMarker(
  markers: readonly RenderedMarkerSummary[],
  type: RenderedMarkerSummary['marker']['type'],
  coord: GridCoord,
): RenderedMarkerSummary {
  const match = markers.find(
    (entry) =>
      entry.marker.type === type && entry.marker.x === coord.x && entry.marker.z === coord.z,
  );
  expect(match).toBeDefined();
  return match!;
}

const isRedGantryPixel = (r: number, g: number, b: number): boolean =>
  r > 65 && r - g > 42 && r - b > 45;
const isBlueCheckpointPixel = (r: number, g: number, b: number): boolean =>
  b > 170 && g > 145 && g - r > 65 && b - g > 8;
const isPetrolPitPixel = (r: number, g: number, b: number): boolean =>
  r < 65 && g > 75 && g < 120 && g - r > 42 && Math.abs(g - b) < 14;

function expectHealthyWebGlTabletopFrame(
  stage: CityStageHandle,
  snapshot: CityStageSnapshot,
): void {
  const gl = stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl');
  expect(gl).not.toBeNull();
  expect(gl!.isContextLost()).toBe(false);
  expect(gl!.getError()).toBe(gl!.NO_ERROR);
  expect(gl!.drawingBufferWidth).toBeGreaterThanOrEqual(snapshot.viewport.width);
  expect(gl!.drawingBufferHeight).toBeGreaterThanOrEqual(snapshot.viewport.height);

  const pixelStats = sampleStageCanvasPixels(gl!);
  const [bgR, bgG, bgB] = pixelStats.cornerBackgroundRgb;
  const bgLuma = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;
  // Assert rendered emerald-pine dusk ground backdrop rather than unrendered dark/white clear or legacy warm beige.
  expect(bgLuma).toBeGreaterThan(65);
  expect(bgLuma).toBeLessThan(175);
  expect(Math.min(bgR, bgG, bgB)).toBeGreaterThan(45);
  expect(Math.max(bgR, bgG, bgB)).toBeLessThan(210);
  expect(bgG).toBeGreaterThanOrEqual(bgR - 12);
  expect(bgG).toBeGreaterThan(bgB);
  expect(pixelStats.nonBackgroundRatio).toBeGreaterThan(0.22);
  expect(pixelStats.distinctColorBuckets).toBeGreaterThanOrEqual(12);
  expect(pixelStats.luminanceSpan).toBeGreaterThan(60);
  expect(pixelStats.darkPixelCount).toBeGreaterThan(25);
}

describe('City Builder clean-session browser flow & WebGL starter city stage', () => {
  let mountRoot: HTMLDivElement;
  let app: AppController | null = null;

  beforeEach(() => {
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

  it('starts from clean storage, enters City Builder via user click, and renders the starter city blocks and discernible race markers on a real WebGL stage', async () => {
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(THREE.Cache.enabled).toBe(false);

    app = mountApp(mountRoot, { preserveDrawingBuffer: true });
    expect(app.getView()).toBe('entry');
    expect(app.getStage()).toBeNull();
    expect(mountRoot.querySelector('canvas')).toBeNull();

    const openBuilderButton = page.getByRole('button', { name: 'City Builder', exact: true });
    await expect.element(openBuilderButton).toBeVisible();
    await openBuilderButton.click();

    expect(app.getView()).toBe('city-builder');
    const stage = app.getStage();
    expect(stage).not.toBeNull();

    const snapshot = await stage!.waitForReady();
    expect(stage!.getState()).toBe('ready');
    expect(snapshot.state).toBe('ready');
    expect(snapshot.errorMessage).toBeNull();
    expect(snapshot.cityId).toBe(STARTER_CITY.id);
    expect(snapshot.cityName).toBe(STARTER_CITY.name);

    await expect.element(page.getByRole('heading', { name: STARTER_CITY.name })).toBeVisible();
    await expect
      .element(page.getByTestId('city-stage'))
      .toHaveAttribute('data-stage-state', 'ready');

    const statusEl = page.getByTestId('stage-status').element();
    const errorEl = page.getByTestId('stage-error').element();
    expect((statusEl as HTMLElement).hidden).toBe(true);
    expect((errorEl as HTMLElement).hidden).toBe(true);

    // Clean session remains free of localStorage / sessionStorage side effects.
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // 1. Every starter city block is placed with its exact piece, grid cell, rotation, and 3D world transform.
    const expectedBlocks = STARTER_CITY.blocks.map((block) => {
      const transform = getPiecePlacementTransform(block.pieceId, block, block.rotation, STARTER_CITY.cellSize);
      return {
        pieceId: block.pieceId,
        x: block.x,
        z: block.z,
        rotation: block.rotation,
        position: transform.position,
        yawRadians: transform.yawRadians,
        scale: transform.scale,
      };
    });
    expect(snapshot.blocks).toEqual(expectedBlocks);

    // 2. Every starter city marker matches its exact cell, type, 1..4 checkpoint order, 3D anchor, and perspective screen order.
    const expectedMarkers = listCityMarkers(STARTER_CITY.markers);
    expect(snapshot.markers.map((entry) => entry.marker)).toEqual(expectedMarkers);

    for (const entry of snapshot.markers) {
      const expectedWorld = gridCoordToWorldPosition(
        entry.marker,
        STARTER_CITY.cellSize,
        ROAD_SURFACE_Y,
      );
      expect(entry.worldPosition).toEqual(expectedWorld);
      expect(Math.abs(entry.labelAnchor.x - expectedWorld.x)).toBeLessThan(STARTER_CITY.cellSize / 2);
      expect(Math.abs(entry.labelAnchor.z - expectedWorld.z)).toBeLessThan(STARTER_CITY.cellSize / 2);
      expect(entry.labelAnchor.y).toBeGreaterThan(expectedWorld.y);

      expect(entry.screenPosition.x).toBeGreaterThan(0);
      expect(entry.screenPosition.x).toBeLessThan(snapshot.viewport.width);
      expect(entry.screenPosition.y).toBeGreaterThan(0);
      expect(entry.screenPosition.y).toBeLessThan(snapshot.viewport.height);
    }

    for (let i = 0; i < snapshot.markers.length; i += 1) {
      for (let j = i + 1; j < snapshot.markers.length; j += 1) {
        const a = snapshot.markers[i]!.screenPosition;
        const b = snapshot.markers[j]!.screenPosition;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(35);
      }
    }

    const startFinish = findRenderedMarker(
      snapshot.markers,
      'start-finish',
      STARTER_CITY.markers.startFinish!,
    );
    const cp1 = findRenderedMarker(
      snapshot.markers,
      'route-checkpoint',
      STARTER_CITY.markers.routeCheckpoints[0]!,
    );
    const cp2 = findRenderedMarker(
      snapshot.markers,
      'route-checkpoint',
      STARTER_CITY.markers.routeCheckpoints[1]!,
    );
    const cp3 = findRenderedMarker(
      snapshot.markers,
      'route-checkpoint',
      STARTER_CITY.markers.routeCheckpoints[2]!,
    );
    const cp4 = findRenderedMarker(
      snapshot.markers,
      'route-checkpoint',
      STARTER_CITY.markers.routeCheckpoints[3]!,
    );
    const pitSouth = findRenderedMarker(
      snapshot.markers,
      'repair-slot',
      STARTER_CITY.markers.repairSlots[0]!,
    );
    const pitNorth = findRenderedMarker(
      snapshot.markers,
      'repair-slot',
      STARTER_CITY.markers.repairSlots[1]!,
    );

    // Overhead southern tabletop camera maps north (-Z) higher on screen and east (+X) to the right.
    expect(cp2.screenPosition.y).toBeLessThan(pitNorth.screenPosition.y);
    expect(pitNorth.screenPosition.y).toBeLessThan(cp4.screenPosition.y);
    expect(cp4.screenPosition.y).toBeLessThan(startFinish.screenPosition.y);

    expect(cp4.screenPosition.x).toBeLessThan(cp1.screenPosition.x);
    expect(cp1.screenPosition.x).toBeLessThan(cp2.screenPosition.x);
    expect(cp4.screenPosition.x).toBeLessThan(cp3.screenPosition.x);
    expect(startFinish.screenPosition.x).toBeLessThan(pitSouth.screenPosition.x);

    // 3. Player-discernible marker badges and legend communicate Start/Finish, checkpoint order 1..4, and repair slots.
    const viewportRect = page.getByTestId('city-stage-viewport').element().getBoundingClientRect();
    const badgeElements = page
      .getByTestId('stage-marker')
      .elements()
      .map((el) => el as HTMLElement);
    expect(badgeElements).toHaveLength(expectedMarkers.length);

    for (const badgeEl of badgeElements) {
      const rect = badgeEl.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(16);
      expect(rect.height).toBeGreaterThan(16);
      expect(rect.left).toBeGreaterThanOrEqual(viewportRect.left);
      expect(rect.right).toBeLessThanOrEqual(viewportRect.right);
      expect(rect.top).toBeGreaterThanOrEqual(viewportRect.top);
      expect(rect.bottom).toBeLessThanOrEqual(viewportRect.bottom);
    }

    const sfBadges = badgeElements.filter((el) => el.dataset.markerType === 'start-finish');
    expect(sfBadges).toHaveLength(1);
    const sfBadge = sfBadges[0]!;
    expect(sfBadge.textContent?.trim()).toBe('S/F');
    expect(sfBadge.querySelector('.stage-marker__checkers')).not.toBeNull();
    expect(Number(sfBadge.dataset.gridX)).toBe(STARTER_CITY.markers.startFinish!.x);
    expect(Number(sfBadge.dataset.gridZ)).toBe(STARTER_CITY.markers.startFinish!.z);
    expect(sfBadge.getAttribute('aria-label')).toBe('Start / Finish checkpoint at (-1, 3)');

    const cpBadges = badgeElements.filter((el) => el.dataset.markerType === 'route-checkpoint');
    expect(
      cpBadges.map((el) => ({
        order: Number(el.dataset.checkpointOrder),
        label: el.textContent?.trim(),
        x: Number(el.dataset.gridX),
        z: Number(el.dataset.gridZ),
      })),
    ).toEqual(
      STARTER_CITY.markers.routeCheckpoints.map((coord, idx) => ({
        order: idx + 1,
        label: String(idx + 1),
        x: coord.x,
        z: coord.z,
      })),
    );

    const pitBadges = badgeElements.filter((el) => el.dataset.markerType === 'repair-slot');
    expect(
      pitBadges.map((el) => ({
        label: el.textContent?.trim(),
        x: Number(el.dataset.gridX),
        z: Number(el.dataset.gridZ),
      })),
    ).toEqual(
      STARTER_CITY.markers.repairSlots.map((coord) => ({
        label: '+PIT',
        x: coord.x,
        z: coord.z,
      })),
    );

    const sfStyle = window.getComputedStyle(sfBadge);
    const cpStyle = window.getComputedStyle(cpBadges[0]!);
    const pitStyle = window.getComputedStyle(pitBadges[0]!);
    expect(
      new Set([sfStyle.backgroundColor, cpStyle.backgroundColor, pitStyle.backgroundColor]).size,
    ).toBe(3);
    expect(Number.parseFloat(cpStyle.borderTopLeftRadius)).toBeGreaterThan(
      Number.parseFloat(sfStyle.borderTopLeftRadius),
    );

    const legend = page.getByRole('complementary', { name: 'Race markers legend' });
    await expect.element(legend).toBeVisible();
    await expect.element(legend.getByText('Start / Finish (1)')).toBeVisible();
    await expect
      .element(legend.getByText('Route Checkpoints (4 in order, any route)'))
      .toBeVisible();
    await expect.element(legend.getByText('Repair Slots (2 pit bays)')).toBeVisible();

    // 4. Real WebGL framebuffer verification: active GL context with shaded, textured 3D tabletop output.
    expect(THREE.Cache.enabled).toBe(false);
    expectHealthyWebGlTabletopFrame(stage!, snapshot);
    const gl = (stage!.canvas.getContext('webgl2') ?? stage!.canvas.getContext('webgl'))!;
    expect(gl.getContextAttributes()?.preserveDrawingBuffer).toBe(true);

    // Confirm the 3D WebGL scene itself rendered the distinct red gantry, blue checkpoint gates,
    // and emerald pit bays directly beneath each projected marker callout (HTML badges are outside <canvas>).

    expect(
      hasWebGlPixelBelowMarker(gl, snapshot.viewport, startFinish.screenPosition, isRedGantryPixel),
    ).toBe(true);
    expect(
      hasWebGlPixelBelowMarker(gl, snapshot.viewport, cp1.screenPosition, isRedGantryPixel),
    ).toBe(false);
    expect(
      hasWebGlPixelBelowMarker(
        gl,
        snapshot.viewport,
        startFinish.screenPosition,
        isPetrolPitPixel,
      ),
    ).toBe(false);
    expect(
      hasWebGlPixelBelowMarker(
        gl,
        snapshot.viewport,
        pitSouth.screenPosition,
        isBlueCheckpointPixel,
      ),
    ).toBe(false);

    for (const checkpoint of [cp1, cp2, cp3, cp4]) {
      expect(
        hasWebGlPixelBelowMarker(
          gl,
          snapshot.viewport,
          checkpoint.screenPosition,
          isBlueCheckpointPixel,
        ),
      ).toBe(true);
    }

    for (const pitSlot of [pitSouth, pitNorth]) {
      expect(
        hasWebGlPixelBelowMarker(gl, snapshot.viewport, pitSlot.screenPosition, isPetrolPitPixel),
      ).toBe(true);
    }
  });

  it('defaults preserveDrawingBuffer to false in production mounts and renders cleanly across same-realm teardown and remount without detached ImageBitmap textures', async () => {
    // 1. Default production mount keeps preserveDrawingBuffer disabled and never enables global THREE.Cache.
    const defaultApp = mountApp(mountRoot);
    const firstDefaultStage = defaultApp.openCityBuilder();
    await firstDefaultStage.waitForReady();
    const defaultGl =
      firstDefaultStage.canvas.getContext('webgl2') ?? firstDefaultStage.canvas.getContext('webgl');
    expect(defaultGl).not.toBeNull();
    expect(defaultGl!.getContextAttributes()?.preserveDrawingBuffer).toBe(false);
    expect(defaultGl!.isContextLost()).toBe(false);
    expect(defaultGl!.getError()).toBe(defaultGl!.NO_ERROR);
    expect(THREE.Cache.enabled).toBe(false);
    defaultApp.dispose();

    // 2. Subsequent same-realm mounts (with preserveDrawingBuffer enabled for framebuffer readback)
    // must upload fresh, non-detached textures with zero GL errors and full shaded tabletop output.
    const secondApp = mountApp(mountRoot, { preserveDrawingBuffer: true });
    const secondStage = secondApp.openCityBuilder();
    const secondSnapshot = await secondStage.waitForReady();
    expectHealthyWebGlTabletopFrame(secondStage, secondSnapshot);
    secondApp.dispose();

    // 3. Third same-realm remount after closing ImageBitmaps on secondApp teardown.
    app = mountApp(mountRoot, { preserveDrawingBuffer: true });
    const thirdStage = app.openCityBuilder();
    const thirdSnapshot = await thirdStage.waitForReady();
    expect(THREE.Cache.enabled).toBe(false);
    expectHealthyWebGlTabletopFrame(thirdStage, thirdSnapshot);

    const thirdGl = (thirdStage.canvas.getContext('webgl2') ??
      thirdStage.canvas.getContext('webgl'))!;
    const startFinish = findRenderedMarker(
      thirdSnapshot.markers,
      'start-finish',
      STARTER_CITY.markers.startFinish!,
    );
    const cp1 = findRenderedMarker(
      thirdSnapshot.markers,
      'route-checkpoint',
      STARTER_CITY.markers.routeCheckpoints[0]!,
    );
    const pitSouth = findRenderedMarker(
      thirdSnapshot.markers,
      'repair-slot',
      STARTER_CITY.markers.repairSlots[0]!,
    );
    expect(
      hasWebGlPixelBelowMarker(
        thirdGl,
        thirdSnapshot.viewport,
        startFinish.screenPosition,
        isRedGantryPixel,
      ),
    ).toBe(true);
    expect(
      hasWebGlPixelBelowMarker(
        thirdGl,
        thirdSnapshot.viewport,
        cp1.screenPosition,
        isBlueCheckpointPixel,
      ),
    ).toBe(true);
    expect(
      hasWebGlPixelBelowMarker(
        thirdGl,
        thirdSnapshot.viewport,
        pitSouth.screenPosition,
        isPetrolPitPixel,
      ),
    ).toBe(true);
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

  it('frames the tabletop perimeter envelope, all starter blocks, and all marker badges inside Stage across desktop (1280x800), narrow mobile portrait (375x667), and short windows (844x390)', async () => {
    app = mountApp(mountRoot, { preserveDrawingBuffer: true });
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const bounds = getGridBounds(STARTER_CITY.blocks);
    const framingBounds = getTabletopPlinthBounds(bounds, STARTER_CITY.cellSize);
    const projectPoint = new THREE.Vector3();

    const testViewports = [
      { width: 1280, height: 800, label: 'desktop 1280x800' },
      { width: 375, height: 667, label: 'narrow portrait 375x667' },
      { width: 844, height: 390, label: 'short landscape 844x390' },
    ] as const;

    for (const vp of testViewports) {
      await page.viewport(vp.width, vp.height);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      stage.resize();

      const snapshot = stage.getSnapshot();
      expect(snapshot.state).toBe('ready');

      // No horizontal document overflow at any responsive width.
      expect(
        document.documentElement.scrollWidth,
        `${vp.label} horizontal overflow`,
      ).toBeLessThanOrEqual(vp.width);

      // Reconstruct the active PerspectiveCamera from the live Stage viewport and verify
      // the outer tabletop framing envelope + all placed block bounding boxes stay strictly within [-0.95, 0.95] NDC.
      const frame = computeTabletopCameraFrame(
        bounds,
        STARTER_CITY.cellSize,
        snapshot.viewport.width,
        snapshot.viewport.height,
      );
      expect(snapshot.cameraPosition).toEqual(frame.position);
      expect(snapshot.cameraTarget).toEqual(frame.target);

      const camera = new THREE.PerspectiveCamera(
        frame.fovDegrees,
        frame.aspect,
        frame.near,
        frame.far,
      );
      camera.position.set(frame.position.x, frame.position.y, frame.position.z);
      camera.lookAt(frame.target.x, frame.target.y, frame.target.z);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      const halfFrameX = framingBounds.rimWidth * 0.5;
      const halfFrameZ = framingBounds.rimDepth * 0.5;
      for (const x of [framingBounds.centerX - halfFrameX, framingBounds.centerX + halfFrameX]) {
        for (const y of [framingBounds.minY, framingBounds.maxY]) {
          for (const z of [
            framingBounds.centerZ - halfFrameZ,
            framingBounds.centerZ + halfFrameZ,
          ]) {
            projectPoint.set(x, y, z).project(camera);
            expect(
              Math.abs(projectPoint.x),
              `${vp.label} framing envelope ndcX`,
            ).toBeLessThanOrEqual(0.95);
            expect(
              Math.abs(projectPoint.y),
              `${vp.label} framing envelope ndcY`,
            ).toBeLessThanOrEqual(0.95);
          }
        }
      }

      for (const block of snapshot.blocks) {
        const piece = getRoadBlockPiece(block.pieceId)!;
        const [minLx, minLy, minLz] = piece.bounds.min;
        const [maxLx, maxLy, maxLz] = piece.bounds.max;
        for (const lx of [minLx, maxLx]) {
          for (const ly of [minLy, maxLy]) {
            for (const lz of [minLz, maxLz]) {
              projectPoint
                .set(block.position.x + lx, block.position.y + ly, block.position.z + lz)
                .project(camera);
              expect(Math.abs(projectPoint.x), `${vp.label} block ndcX`).toBeLessThanOrEqual(0.95);
              expect(Math.abs(projectPoint.y), `${vp.label} block ndcY`).toBeLessThanOrEqual(0.95);
            }
          }
        }
      }

      // Every live DOM marker badge bounding box remains completely inside the Stage viewport.
      const viewportRect = page
        .getByTestId('city-stage-viewport')
        .element()
        .getBoundingClientRect();
      expect(viewportRect.width).toBeGreaterThanOrEqual(320);
      expect(viewportRect.height).toBeGreaterThanOrEqual(350);

      const badgeElements = page
        .getByTestId('stage-marker')
        .elements()
        .map((el) => el as HTMLElement);
      expect(badgeElements).toHaveLength(snapshot.renderedMarkerCount);

      for (const badgeEl of badgeElements) {
        const rect = badgeEl.getBoundingClientRect();
        expect(rect.left, `${vp.label} badge left`).toBeGreaterThanOrEqual(viewportRect.left);
        expect(rect.right, `${vp.label} badge right`).toBeLessThanOrEqual(viewportRect.right);
        expect(rect.top, `${vp.label} badge top`).toBeGreaterThanOrEqual(viewportRect.top);
        expect(rect.bottom, `${vp.label} badge bottom`).toBeLessThanOrEqual(viewportRect.bottom);
      }

      // Live WebGL framebuffer remains healthy and shaded after responsive resize.
      expectHealthyWebGlTabletopFrame(stage, snapshot);
    }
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

  function visiblePaletteLabels(): string[] {
    return [...mountRoot.querySelectorAll('.road-piece-button__label')]
      .filter((label) => label.checkVisibility())
      .map((label) => label.textContent!);
  }

  it('groups palette roads by shape and verge, with dirt and the underpass kept distinct', async () => {
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();
    await page.getByTestId('category-chip-road').click();

    function groupTitles(pieceId: string): string[] {
      let element = mountRoot.querySelector(`[data-piece-id="${pieceId}"]`)!
        .closest('.road-toolbar__road-group');
      const titles: string[] = [];
      while (element) {
        titles.unshift(element.querySelector(':scope > :is(h3, h4)')!.textContent!);
        element = element.parentElement!.closest('.road-toolbar__road-group');
      }
      return titles;
    }
    expect(groupTitles('pavement-road-corner')).toEqual(['Corners', 'Pavement verge']);
    expect(groupTitles('grass-road-corner')).toEqual(['Corners', 'Grass verge']);
    expect(groupTitles('empty-road-corner-large')).toEqual(['Corners', 'No verge']);
    expect(groupTitles('grass-road-roundabout-exit')).toEqual(['Roundabouts', 'Grass verge']);
    expect(groupTitles('dirt-path-straight')).toEqual(['Dirt roads']);
    expect(groupTitles('tunnel-open')).toEqual(['Underpass']);

    const search = page.getByRole('textbox', { name: 'Search palette' });
    await search.fill('verge-free large sweeping corner');
    expect(visiblePaletteLabels()).toEqual(['Verge-Free Large Sweeping Corner']);
    const visibleHeadings = [...mountRoot.querySelectorAll('.road-toolbar__road-group-title')]
      .filter((heading) => heading.checkVisibility())
      .map((heading) => heading.textContent);
    expect(visibleHeadings).toEqual(['Corners', 'No verge']);
  });

  it('places road and repair-slot search results and restores each category without deselecting', async () => {
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    const stage = app.getStage()!;
    await stage.waitForReady();

    const search = page.getByRole('textbox', { name: 'Search palette' });
    const clear = page.getByRole('button', { name: 'Clear search' });
    const canvas = page.getByTestId('city-stage-canvas');
    const roads = page.getByTestId('category-chip-road');
    const markers = page.getByTestId('category-chip-marker');
    const corner = page.getByRole('button', { name: 'Urban Road Corner', exact: true });
    const repair = page.getByRole('button', { name: 'Repair slot', exact: true });
    const roadCell = { x: 4, z: 0 };
    const repairCell = { x: -3, z: 2 };

    await roads.click();
    const roadLabels = visiblePaletteLabels();
    await search.click();
    await userEvent.keyboard('CORNER');
    expect(visiblePaletteLabels()).toEqual(roadLabels.filter((label) => /corner/i.test(label)));
    await corner.click();
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), roadCell) });
    expect(app.getActiveCity()!.blocks).toContainEqual({
      ...roadCell, pieceId: 'pavement-road-corner', rotation: 0,
    });

    await clear.click();
    await expect.element(search).toHaveValue('');
    await expect.element(search).toHaveFocus();
    expect(visiblePaletteLabels()).toEqual(roadLabels);
    await expect.element(roads).toHaveAttribute('aria-pressed', 'true');
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');

    await markers.click();
    const markerLabels = visiblePaletteLabels();
    await search.click();
    await userEvent.keyboard('PAIR');
    expect(visiblePaletteLabels()).toEqual(['Repair slot']);
    await repair.click();
    await canvas.click({
      position: projectWorldPointToViewport(stage.getSnapshot(), { ...repairCell, y: ROAD_SURFACE_Y }),
    });
    expect(app.getActiveCity()!.markers.repairSlots).toContainEqual(repairCell);

    await clear.click();
    expect(visiblePaletteLabels()).toEqual(markerLabels);
    await expect.element(markers).toHaveAttribute('aria-pressed', 'true');
    await expect.element(repair).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps hidden tools selected, searches across All, and restores stage editing via keyboard', async () => {
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    const stage = app.getStage()!;
    await stage.waitForReady();

    const search = page.getByRole('textbox', { name: 'Search palette' });
    const clear = page.getByRole('button', { name: 'Clear search' });
    const focusStage = page.getByRole('button', { name: 'Focus stage' });
    const roads = page.getByTestId('category-chip-road');
    const all = page.getByTestId('category-chip-all');
    const toolbar = page.getByTestId('road-pieces-toolbar');
    const rotation = page.getByTestId('rotation-readout');
    const corner = page.getByRole('button', { name: 'Urban Road Corner', exact: true });
    const noMatches = page.getByText('No matching pieces or markers.', { exact: true });

    await roads.click();
    await corner.click();
    await expect.element(rotation).toHaveTextContent('0°');
    await search.click();
    await userEvent.keyboard('r');
    await expect.element(search).toHaveValue('r');
    await expect.element(rotation).toHaveTextContent('0°');
    await userEvent.keyboard('{Escape}epair');
    await expect.element(search).toHaveValue('repair');
    await expect.element(rotation).toHaveTextContent('0°');
    await expect.element(noMatches).toBeVisible();
    expect(visiblePaletteLabels()).toEqual([]);
    await expect.element(roads).toHaveAttribute('aria-pressed', 'true');
    await expect.element(toolbar).toHaveAttribute('data-selected-tool', 'pavement-road-corner');

    await all.click();
    await expect.element(noMatches).not.toBeVisible();
    expect(visiblePaletteLabels()).toEqual(['Repair slot']);
    await expect.element(toolbar).toHaveAttribute('data-selected-tool', 'pavement-road-corner');
    await roads.click();
    await expect.element(noMatches).toBeVisible();

    // Clear is reachable from search; activating it returns focus there even as it disappears.
    await search.click();
    await userEvent.keyboard('{Tab}');
    await expect.element(clear).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.element(search).toHaveFocus();
    await expect.element(roads).toHaveAttribute('aria-pressed', 'true');
    await expect.element(corner).toHaveAttribute('aria-pressed', 'true');

    await userEvent.keyboard('{Tab}');
    await expect.element(focusStage).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(stage.element);
    await userEvent.keyboard('r');
    await expect.element(rotation).toHaveTextContent('90°');
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-preview-rotation', '90');

    await all.click();
    const allLabels = visiblePaletteLabels();
    await search.click();
    await userEvent.keyboard('corner');
    expect(visiblePaletteLabels()).toEqual(allLabels.filter((label) => /corner/i.test(label)));
    expect(visiblePaletteLabels()).toContain('Corner Townhouse');
  });

  it('moves keyboard focus from palette search to the visible read-only stage when storage is unavailable', async () => {
    const corruptPayload = '{invalid-json';
    window.localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, corruptPayload);
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();

    const stage = page.getByTestId('city-stage');
    const search = page.getByRole('textbox', { name: 'Search palette' });
    const clear = page.getByRole('button', { name: 'Clear search' });
    const focusStage = page.getByRole('button', { name: 'Focus stage' });
    const corner = page.getByRole('button', { name: 'Urban Road Corner', exact: true });
    await expect.element(page.getByTestId('city-summary-badge')).toHaveTextContent('Storage unavailable · Read-only');
    await expect.element(stage).toBeVisible();

    await search.click();
    await userEvent.keyboard('corner');
    await expect.element(search).toHaveValue('corner');
    await expect.element(corner).toBeVisible();
    await userEvent.keyboard('{Tab}');
    await expect.element(clear).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(focusStage).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.element(stage).toHaveFocus();

    await userEvent.keyboard('r');
    await expect.element(page.getByTestId('rotation-readout')).toHaveTextContent('0°');
    await expect.element(page.getByTestId('rotate-piece-button')).toBeDisabled();
    await expect.element(corner).toBeDisabled();
    await expect.element(stage).toHaveAttribute('data-placement-enabled', 'false');
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(corruptPayload);
  });

  it('provides a docked Material-style side sheet with category filtering, rotation (button + R outside inputs), Erase toggle, and Escape deselect', async () => {
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    // All four categorized palette sections are visible by default.
    await expect.element(page.getByTestId('palette-section-road')).toBeVisible();
    await expect.element(page.getByTestId('palette-section-building')).toBeVisible();
    await expect.element(page.getByTestId('palette-section-scenery')).toBeVisible();
    await expect.element(page.getByTestId('palette-section-marker')).toBeVisible();

    // Category filter chips filter to a single category and toggle back to All.
    await page.getByTestId('category-chip-scenery').click();
    expect((page.getByTestId('palette-section-scenery').element() as HTMLElement).hidden).toBe(false);
    expect((page.getByTestId('palette-section-road').element() as HTMLElement).hidden).toBe(true);
    expect((page.getByTestId('palette-section-building').element() as HTMLElement).hidden).toBe(true);
    expect((page.getByTestId('palette-section-marker').element() as HTMLElement).hidden).toBe(true);

    await page.getByTestId('category-chip-all').click();
    expect((page.getByTestId('palette-section-road').element() as HTMLElement).hidden).toBe(false);
    expect((page.getByTestId('palette-section-marker').element() as HTMLElement).hidden).toBe(false);

    // Rotate button cycles clockwise 0 -> 90, and R outside editable controls cycles 90 -> 180.
    const toolbarEl = page.getByTestId('road-pieces-toolbar').element() as HTMLElement;
    expect(toolbarEl.dataset.rotation).toBe('0');

    await page.getByTestId('rotate-piece-button').click();
    expect(toolbarEl.dataset.rotation).toBe('90');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    expect(toolbarEl.dataset.rotation).toBe('180');

    // Typing 'r' inside an editable input must NOT rotate placement.
    const cityNameInput = page.getByLabelText('New city name').element() as HTMLInputElement;
    cityNameInput.focus();
    cityNameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    expect(toolbarEl.dataset.rotation).toBe('180');
    cityNameInput.blur();

    // Erase tool toggles active state and Escape outside inputs deselects it.
    const eraseBtn = page.getByTestId('erase-tool-button');
    await eraseBtn.click();
    await expect.element(eraseBtn).toHaveAttribute('aria-pressed', 'true');
    expect(toolbarEl.dataset.selectedTool).toBe('erase');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect.element(eraseBtn).toHaveAttribute('aria-pressed', 'false');
    expect(toolbarEl.dataset.selectedTool).toBe('');
  });
});
