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
  getBlockAt,
  getGridBounds,
  getRoadBlockPiece,
  gridCoordToWorldPosition,
  listCityMarkers,
  openCityLibrary,
  type CityDefinition,
  type GridCoord,
} from './city/index.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from './city/profile.js';
import {
  getTabletopPlinthBounds,
  mountCityStage,
  projectGridCellToViewport,
  projectWorldPointToViewport,
  type CityStageHandle,
  type CityStageSnapshot,
  type RenderedMarkerSummary,
} from './stage/index.js';
import { disposeObject3DResources } from './render/dispose.js';
import { createMarkerRoadQuery, createRaceMarker3D, isStartUnderBridge } from './stage/markers3d.js';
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
  visibleBand: { top: number; bottom: number },
): CanvasSampleStats {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;

  const cornerPixel = new Uint8Array(4);
  gl.readPixels(4, height - 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, cornerPixel);
  expect(cornerPixel[3]).toBe(255);
  const bgR = cornerPixel[0] ?? 0;
  const bgG = cornerPixel[1] ?? 0;
  const bgB = cornerPixel[2] ?? 0;

  // Sample the middle 60% width in the part of the canvas the player can see.
  // DOM overlays cannot affect readPixels, but must not supply hidden geometry to this check.
  const regionX = Math.floor(width * 0.2);
  const regionY = Math.ceil(height * (1 - visibleBand.bottom));
  const regionW = Math.max(1, Math.floor(width * 0.6));
  const regionH = Math.floor(height * (1 - visibleBand.top)) - regionY;
  expect(regionH).toBeGreaterThan(0);

  const pixels = new Uint8Array(regionW * regionH * 4);
  gl.readPixels(regionX, regionY, regionW, regionH, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

  const buckets = new Set<number>();
  let sampledCount = 0;
  let nonBackgroundCount = 0;
  let darkPixelCount = 0;
  let opaqueCount = 0;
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

      if (a === 255) opaqueCount += 1;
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

  expect(opaqueCount).toBe(sampledCount);
  return {
    cornerBackgroundRgb: [bgR, bgG, bgB],
    nonBackgroundRatio: sampledCount > 0 ? nonBackgroundCount / sampledCount : 0,
    distinctColorBuckets: buckets.size,
    luminanceSpan: maxLuma - minLuma,
    darkPixelCount,
  };
}

type Rgb = readonly [number, number, number];

function sampleMarkerPixels(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  snapshot: CityStageSnapshot,
  { marker }: RenderedMarkerSummary,
): Rgb[] {
  // Use the marker mesh only as a screen-space mask. Its colors come from the live framebuffer.
  const { blocks, cellSize } = STARTER_CITY;
  const road = createMarkerRoadQuery(blocks)(marker);
  const { object, checkpointAccent } = createRaceMarker3D(
    marker, road, cellSize, isStartUnderBridge(marker, road, cellSize, blocks),
  );
  const surface = checkpointAccent ?? (
    marker.type === 'start-finish'
      ? object.getObjectByName('start-finish-gantry') ?? object.getObjectByName('start-finish-roof-header')
      : object.getObjectByName('pit-roof-box') ?? object.getObjectByName('pit-road-box')
  );
  expect(surface, marker.type).toBeDefined();

  const triangles: THREE.Triangle[] = [];
  const bounds = new THREE.Box2();
  const scaleX = gl.drawingBufferWidth / snapshot.viewport.width;
  const scaleY = gl.drawingBufferHeight / snapshot.viewport.height;
  surface!.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const positions = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.getIndex();
    const vertices = Array.from({ length: positions.count }, (_, i) => {
      const world = mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(positions, i));
      const { x, y } = projectWorldPointToViewport(snapshot, world);
      const pixel = new THREE.Vector2(x * scaleX, (snapshot.viewport.height - y) * scaleY);
      bounds.expandByPoint(pixel);
      return new THREE.Vector3(pixel.x, pixel.y, 0);
    });

    for (let i = 0; i < (indices?.count ?? vertices.length); i += 3) {
      const a = vertices[indices?.getX(i) ?? i]!;
      const b = vertices[indices?.getX(i + 1) ?? i + 1]!;
      const c = vertices[indices?.getX(i + 2) ?? i + 2]!;
      triangles.push(new THREE.Triangle(a, b, c));
    }
  });
  disposeObject3DResources([object]);
  expect(triangles.length, marker.type).toBeGreaterThan(0);

  const x0 = Math.max(0, Math.floor(bounds.min.x));
  const y0 = Math.max(0, Math.floor(bounds.min.y));
  const width = Math.min(gl.drawingBufferWidth, Math.ceil(bounds.max.x)) - x0;
  const height = Math.min(gl.drawingBufferHeight, Math.ceil(bounds.max.y)) - y0;
  expect(width, marker.type).toBeGreaterThan(0);
  expect(height, marker.type).toBeGreaterThan(0);

  const buffer = new Uint8Array(width * height * 4);
  gl.readPixels(x0, y0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
  const pixels: Rgb[] = [];
  const center = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      center.set(x0 + x + 0.5, y0 + y + 0.5, 0);
      if (triangles.some((triangle) => triangle.containsPoint(center))) {
        const i = (y * width + x) * 4;
        pixels.push([buffer[i]!, buffer[i + 1]!, buffer[i + 2]!]);
      }
    }
  }
  expect(pixels.length, marker.type).toBeGreaterThan(0);
  return pixels;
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

const isRedGantryPixel = ([r, g, b]: Rgb): boolean =>
  r > 65 && r - g > 42 && r - b > 45;
const isBlueCheckpointPixel = ([r, g, b]: Rgb): boolean =>
  b > 170 && g > 145 && g - r > 65 && b - g > 8;
const isPetrolPitPixel = ([r, g, b]: Rgb): boolean =>
  r < 65 && g > 75 && g < 120 && g - r > 42 && Math.abs(g - b) < 14;

function getBuilderVisibleBand(): { top: number; bottom: number } {
  const header = page.getByTestId('city-builder-view').element().querySelector('.city-builder-header')!;
  const tray = page.getByRole('complementary', { name: 'City editing tray' }).element();
  return { top: header.getBoundingClientRect().bottom, bottom: tray.getBoundingClientRect().top };
}

function expectHealthyWebGlTabletopFrame(
  stage: CityStageHandle,
  snapshot: CityStageSnapshot,
  expectGroundCorner = true,
): void {
  const gl = stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl');
  expect(gl).not.toBeNull();
  expect(gl!.isContextLost()).toBe(false);
  expect(gl!.getError()).toBe(gl!.NO_ERROR);
  expect(gl!.drawingBufferWidth).toBeGreaterThanOrEqual(snapshot.viewport.width);
  expect(gl!.drawingBufferHeight).toBeGreaterThanOrEqual(snapshot.viewport.height);

  const band = getBuilderVisibleBand();
  const pixelStats = sampleStageCanvasPixels(gl!, {
    top: band.top / snapshot.viewport.height,
    bottom: band.bottom / snapshot.viewport.height,
  });
  const [bgR, bgG, bgB] = pixelStats.cornerBackgroundRgb;
  const bgLuma = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;
  // The full-height responsive frame can put sky, not ground, in the upper corner.
  // Retain the pine-ground palette check on desktop and reject blank frames at every size.
  expect(bgLuma).toBeGreaterThan(65);
  expect(bgLuma).toBeLessThan(expectGroundCorner ? 175 : 245);
  if (expectGroundCorner) {
    expect(Math.min(bgR, bgG, bgB)).toBeGreaterThan(45);
    expect(Math.max(bgR, bgG, bgB)).toBeLessThan(210);
    expect(bgG).toBeGreaterThanOrEqual(bgR - 12);
    expect(bgG).toBeGreaterThan(bgB);
  }
  expect(pixelStats.nonBackgroundRatio).toBeGreaterThan(0.22);
  expect(pixelStats.distinctColorBuckets).toBeGreaterThanOrEqual(12);
  expect(pixelStats.luminanceSpan).toBeGreaterThan(60);
  expect(pixelStats.darkPixelCount, `dark city detail at ${snapshot.viewport.width}×${snapshot.viewport.height}`)
    .toBeGreaterThan(25);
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
    expect(mountRoot.querySelector('[data-testid="city-stage-canvas"]')).toBeNull();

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
    const heightProfile = createHeightProfile(STARTER_CITY);
    const expectedBlocks = STARTER_CITY.blocks.map((block) => {
      const transform = getPiecePlacementTransform(block.pieceId, block, block.rotation, STARTER_CITY.cellSize);
      const { x, z } = transform.position;
      const height = getRoadBlockPiece(block.pieceId)?.drivable
        ? roadHeightOffset(block, STARTER_CITY.cellSize, x, z)
        : block.elevation === undefined ? heightProfile.terrainOffset(block.x, block.z) : block.elevation * HEIGHT_STEP;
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
    expect(snapshot.blocks).toEqual(expectedBlocks);

    // 2. Every starter city marker matches its exact cell, type, 1..4 checkpoint order, 3D anchor, and perspective screen order.
    const expectedMarkers = listCityMarkers(STARTER_CITY.markers);
    expect(snapshot.markers.map((entry) => entry.marker)).toEqual(expectedMarkers);

    for (const entry of snapshot.markers) {
      const underlyingBlock = getBlockAt(STARTER_CITY.blocks, entry.marker)!;
      const expectedWorld = gridCoordToWorldPosition(
        entry.marker,
        STARTER_CITY.cellSize,
        ROAD_SURFACE_Y + roadHeightOffset(underlyingBlock, STARTER_CITY.cellSize, entry.marker.x, entry.marker.z),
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

    // Check the colors of the 3D gantry, checkpoint glyphs and pit bays in the live drawing buffer.
    const gantryPixels = sampleMarkerPixels(gl, snapshot, startFinish);
    expect(gantryPixels.some(isRedGantryPixel)).toBe(true);
    expect(gantryPixels.some(isPetrolPitPixel)).toBe(false);

    for (const checkpoint of [cp1, cp2, cp3, cp4]) {
      const pixels = sampleMarkerPixels(gl, snapshot, checkpoint);
      expect(pixels.some(isBlueCheckpointPixel), `checkpoint at (${checkpoint.marker.x}, ${checkpoint.marker.z})`).toBe(true);
      if (checkpoint === cp1) expect(pixels.some(isRedGantryPixel)).toBe(false);
    }

    for (const pitSlot of [pitSouth, pitNorth]) {
      const pixels = sampleMarkerPixels(gl, snapshot, pitSlot);
      expect(pixels.some(isPetrolPitPixel), `pit at (${pitSlot.marker.x}, ${pitSlot.marker.z})`).toBe(true);
      if (pitSlot === pitSouth) expect(pixels.some(isBlueCheckpointPixel)).toBe(false);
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
    expect(sampleMarkerPixels(thirdGl, thirdSnapshot, startFinish).some(isRedGantryPixel)).toBe(true);
    expect(sampleMarkerPixels(thirdGl, thirdSnapshot, cp1).some(isBlueCheckpointPixel)).toBe(true);
    expect(sampleMarkerPixels(thirdGl, thirdSnapshot, pitSouth).some(isPetrolPitPixel)).toBe(true);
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

  it('keeps the tabletop, starter blocks and marker badges framed on desktop, portrait and short windows', async () => {
    app = mountApp(mountRoot, { preserveDrawingBuffer: true });
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const bounds = getGridBounds(STARTER_CITY.blocks);
    const framingBounds = getTabletopPlinthBounds(bounds, STARTER_CITY.cellSize);
    const testViewports = [
      { width: 1280, height: 800, label: 'desktop 1280x800' },
      { width: 844, height: 390, label: 'short landscape 844x390' },
      { width: 640, height: 360, label: 'short landscape 640x360' },
      { width: 375, height: 667, label: 'narrow portrait 375x667' },
    ] as const;

    for (const vp of testViewports) {
      await page.viewport(vp.width, vp.height);
      await expect.poll(() => stage.getSnapshot().viewport).toEqual({ width: vp.width, height: vp.height });

      const snapshot = stage.getSnapshot();
      expect(snapshot.state).toBe('ready');

      // No horizontal document overflow at any responsive width.
      expect(
        document.documentElement.scrollWidth,
        `${vp.label} horizontal overflow`,
      ).toBeLessThanOrEqual(vp.width);

      const band = getBuilderVisibleBand();
      function expectPointInEditableBand(x: number, y: number, z: number, subject: string): void {
        const projected = projectWorldPointToViewport(snapshot, { x, y, z });
        expect(Math.abs((projected.x / vp.width) * 2 - 1), `${vp.label} ${subject} ndcX`)
          .toBeLessThanOrEqual(0.95);
        expect(projected.y, `${vp.label} ${subject} below header`).toBeGreaterThan(band.top);
        expect(projected.y, `${vp.label} ${subject} above tray`).toBeLessThan(band.bottom);
      }

      const halfFrameX = framingBounds.rimWidth * 0.5;
      const halfFrameZ = framingBounds.rimDepth * 0.5;
      for (const x of [framingBounds.centerX - halfFrameX, framingBounds.centerX + halfFrameX]) {
        for (const y of [framingBounds.minY, framingBounds.maxY]) {
          for (const z of [
            framingBounds.centerZ - halfFrameZ,
            framingBounds.centerZ + halfFrameZ,
          ]) {
            expectPointInEditableBand(x, y, z, 'framing envelope');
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
              expectPointInEditableBand(block.position.x + lx, block.position.y + ly, block.position.z + lz, 'block');
            }
          }
        }
      }

      // Canvas remains edge to edge, but the live marker badges are clear of both overlays.
      const viewportRect = stage.canvas.getBoundingClientRect();
      expect([viewportRect.left, viewportRect.top, viewportRect.width, viewportRect.height], vp.label)
        .toEqual([0, 0, vp.width, vp.height]);

      const badgeElements = page
        .getByTestId('stage-marker')
        .elements()
        .map((el) => el as HTMLElement);
      expect(badgeElements).toHaveLength(snapshot.renderedMarkerCount);

      for (const badgeEl of badgeElements) {
        const rect = badgeEl.getBoundingClientRect();
        expect(rect.left, `${vp.label} badge left`).toBeGreaterThanOrEqual(viewportRect.left);
        expect(rect.right, `${vp.label} badge right`).toBeLessThanOrEqual(viewportRect.right);
        expect(rect.top, `${vp.label} badge top`).toBeGreaterThanOrEqual(band.top);
        expect(rect.bottom, `${vp.label} badge bottom`).toBeLessThanOrEqual(band.bottom);
      }

      // Live WebGL framebuffer remains healthy and shaded after responsive resize.
      expectHealthyWebGlTabletopFrame(stage, snapshot, vp.width === 1280);
      if (vp.width === 375) {
        const checkpoint = findRenderedMarker(snapshot.markers, 'route-checkpoint', STARTER_CITY.markers.routeCheckpoints[0]!);
        expect(sampleMarkerPixels(stage.canvas.getContext('webgl2')!, snapshot, checkpoint)
          .some(isBlueCheckpointPixel)).toBe(true);
      }
    }
  });

  it('can target the full starter Start / Finish tile above the tray in short landscape', async () => {
    await page.viewport(640, 360);
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    const stage = app.getStage()!;
    await stage.waitForReady();
    await page.getByTestId('erase-tool-button').click();

    const snapshot = stage.getSnapshot();
    const tile = STARTER_CITY.markers.startFinish!;
    const center = gridCoordToWorldPosition(tile, STARTER_CITY.cellSize, ROAD_SURFACE_Y);
    const half = STARTER_CITY.cellSize / 2;
    for (const dx of [-half, half]) {
      for (const dz of [-half, half]) {
        const point = projectWorldPointToViewport(snapshot, { ...center, x: center.x + dx, z: center.z + dz });
        expect(document.elementFromPoint(point.x, point.y)).toBe(stage.canvas);
      }
    }

    const canvas = page.getByTestId('city-stage-canvas');
    await canvas.click({ position: projectWorldPointToViewport(snapshot, center) });
    await expect.poll(() => stage.getSnapshot().blocks.some((block) => block.x === tile.x && block.z === tile.z))
      .toBe(false);
    expect(openCityLibrary(localStorage).get(STARTER_CITY.id)?.markers.startFinish).toBeNull();
    await expect.element(page.getByTestId('erase-tool-button')).toHaveAttribute('aria-pressed', 'true');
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

  it('browses distinct road shapes and saves a rotated corner from its rendered palette choice', async () => {
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();
    await page.getByTestId('category-chip-road').click();

    function groupTitle(pieceId: string): string | undefined {
      return mountRoot.querySelector(`[data-piece-id="${pieceId}"]`)
        ?.closest('.road-toolbar__road-group')?.querySelector('h3')?.textContent ?? undefined;
    }
    expect(groupTitle('pavement-road-corner')).toBe('Corners');
    expect(groupTitle('grass-road-corner')).toBeUndefined();
    expect(groupTitle('empty-road-corner')).toBeUndefined();
    expect(groupTitle('pavement-road-corner-large')).toBe('Corners');
    expect(groupTitle('pavement-road-roundabout-exit')).toBe('Roundabouts');
    expect(groupTitle('pavement-road-roundabout-assembled-grid')).toBe('Roundabouts');
    expect(groupTitle('dirt-path-straight')).toBe('Dirt roads');
    expect(groupTitle('tunnel-open')).toBe('Underpass');

    const search = page.getByRole('textbox', { name: 'Search palette' });
    await search.fill('large sweeping corner');
    expect(visiblePaletteLabels()).toEqual(['Large Sweeping Corner']);
    const visibleHeadings = [...mountRoot.querySelectorAll('.road-toolbar__road-group-title')]
      .filter((heading) => heading.checkVisibility())
      .map((heading) => heading.textContent);
    expect(visibleHeadings).toEqual(['Corners']);

    await page.getByRole('button', { name: 'Clear search' }).click();
    const shape = page.getByRole('combobox', { name: 'Road shape' });
    expect([...((shape.element() as HTMLSelectElement).options)].map((option) => option.label))
      .toEqual(expect.arrayContaining(['Straights', 'Corners', 'Junctions', 'Crossings', 'Parking',
        'Narrow roads', 'Transitions', 'Ends', 'Open edges', 'Roundabouts', 'Dirt roads', 'Underpass']));
    await shape.selectOptions(shape.getByRole('option', { name: 'Corners', exact: true }));
    expect(visiblePaletteLabels()).toEqual(expect.arrayContaining([
      'Road Corner', 'Large Sweeping Corner', 'Large Open Sweeping Corner',
    ]));
    expect(visiblePaletteLabels()).not.toContain('Straight Road');
    const corner = page.getByRole('button', { name: 'Road Corner', exact: true });
    await corner.click();
    await expect.poll(() => corner.element().querySelector('img')?.naturalWidth ?? 0, { timeout: 5000 })
      .toBeGreaterThan(32);
    await userEvent.keyboard('r');
    const cell = { x: 4, z: 0 };
    await page.getByTestId('city-stage-canvas').click({
      position: projectGridCellToViewport(app.getStage()!.getSnapshot(), cell),
    });
    const placed = { ...cell, pieceId: 'pavement-road-corner', rotation: 90 };
    expect(openCityLibrary(localStorage).get(STARTER_CITY.id)?.blocks).toContainEqual(placed);
    await expect.poll(() => app!.getStage()!.getSnapshot().blocks).toContainEqual(expect.objectContaining(placed));
  });

  it('explains a sideways road on the starter hill and saves the aligned replacement', async () => {
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    await page.getByRole('button', { name: 'Wide Straight Road', exact: true }).click();
    const canvas = page.getByTestId('city-stage-canvas');
    const position = projectWorldPointToViewport(stage.getSnapshot(), { x: 3, z: -2, y: ROAD_SURFACE_Y + 0.1 });
    await canvas.hover({ position });
    await expect.element(page.getByTestId('stage-placement-pill')).toHaveTextContent('Align a straight road with the slope.');
    await canvas.click({ position });
    expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
    await userEvent.keyboard('rrr');
    await canvas.click({ position });
    const saved = openCityLibrary(localStorage).get(STARTER_CITY.id)!;
    expect(saved.blocks).toContainEqual({
      x: 3, z: -2, rotation: 270, pieceId: 'road-straight', elevation: 0,
      slope: { uphill: 'north', highElevation: 1 },
    });
    expect(saved.markers).toEqual(STARTER_CITY.markers);
  });

  it('paints across a marked road, reverses the stroke and reopens the ground after erasing', async () => {
    app = mountApp(mountRoot);
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();
    await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
    await page.getByRole('textbox', { name: 'New city name' }).fill('Paint Crossing');
    await page.getByRole('button', { name: 'Create city', exact: true }).click();
    const canvas = page.getByTestId('city-stage-canvas');
    const stage = page.getByTestId('city-stage');
    const position = (x: number, y = 0) => projectWorldPointToViewport(app!.getStage()!.getSnapshot(), { x, y, z: 0 });
    const savedCity = () => openCityLibrary(localStorage).get('city-paint-crossing')!;
    const paintedCells = () => savedCity().terrain?.filter(({ paint }) => paint === 'pavement').map(({ x }) => x).sort();

    await expect.element(stage).toHaveAttribute('data-rendered-blocks', '0');
    await page.getByTestId('category-chip-scenery').click();
    expect(visiblePaletteLabels()).toEqual(expect.arrayContaining([
      'Paint Grass', 'Paint Pavement', 'Raised Park Terrace Block',
    ]));
    expect(visiblePaletteLabels()).not.toContain('Park Lawn Tile');
    await page.getByTestId('paint-option-pavement').click();
    await expect.element(page.getByTestId('rotate-piece-button')).toBeDisabled();
    await canvas.click({ position: position(-1) });
    expect(paintedCells()).toEqual([-1]);

    await page.getByTestId('category-chip-road').click();
    await page.getByRole('button', { name: 'Straight Road', exact: true }).click();
    await page.getByTestId('rotate-piece-button').click();
    await canvas.click({ position: position(0) });
    await expect.element(stage).toHaveAttribute('data-rendered-blocks', '1');
    await page.getByTestId('category-chip-marker').click();
    await page.getByTestId('marker-option-repair-slot').click();
    await canvas.click({ position: position(0, ROAD_SURFACE_Y) });
    const beforeStroke = savedCity();
    expect(beforeStroke.blocks).toMatchObject([{ x: 0, z: 0, rotation: 90 }]);
    expect(listCityMarkers(beforeStroke.markers)).toHaveLength(1);

    await page.getByTestId('category-chip-scenery').click();
    await page.getByTestId('paint-option-pavement').click();
    await canvas.dropTo(canvas, { sourcePosition: position(0, ROAD_SURFACE_Y), targetPosition: position(1) });
    await expect.poll(paintedCells).toEqual([-1, 0, 1]);
    expect(savedCity().blocks).toEqual(beforeStroke.blocks);
    expect(savedCity().markers).toEqual(beforeStroke.markers);

    await page.getByTestId('undo-button').click();
    expect(savedCity()).toEqual(beforeStroke);
    await page.getByTestId('redo-button').click();
    expect(paintedCells()).toEqual([-1, 0, 1]);
    await canvas.click({ button: 'right', position: position(0, ROAD_SURFACE_Y) });
    await expect.element(stage).toHaveAttribute('data-rendered-blocks', '0');
    expect(paintedCells()).toEqual([-1, 0, 1]);

    const savedCities = page.getByRole('button', { name: 'Saved cities', exact: true });
    await savedCities.click();
    await page.getByRole('button', { name: STARTER_CITY.name, exact: false }).click();
    await expect.element(stage).toHaveAttribute('data-rendered-blocks', String(STARTER_CITY.blocks.length));
    await savedCities.click();
    await page.getByRole('button', { name: 'Paint Crossing', exact: false }).click();
    await expect.element(stage).toHaveAttribute('data-rendered-blocks', '0');
    expect(app.getActiveCity()).toEqual(savedCity());
    await page.getByTestId('paint-option-grass').click();
    await canvas.click({ position: position(0) });
    expect(paintedCells()).toEqual([-1, 1]);
  }, 30_000);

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
    const corner = page.getByRole('button', { name: 'Road Corner', exact: true });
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
    const corner = page.getByRole('button', { name: 'Road Corner', exact: true });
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
    expect(visiblePaletteLabels()).toContain('Corner Market');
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
    const corner = page.getByRole('button', { name: 'Road Corner', exact: true });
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

  it('overlays a slim tray on the full viewport with category filtering, rotation, Erase and Escape deselect', async () => {
    app = mountApp(mountRoot);
    const stage = app.openCityBuilder();
    await stage.waitForReady();

    const canvas = page.getByTestId('city-stage-canvas').element();
    const tray = page.getByRole('complementary', { name: 'City editing tray' }).element();
    const bounds = canvas.getBoundingClientRect();
    expect([bounds.left, bounds.top, bounds.width, bounds.height]).toEqual([0, 0, innerWidth, innerHeight]);
    expect(tray.getBoundingClientRect().height).toBeLessThan(bounds.height / 2);
    await expect.element(page.getByTestId('city-summary-badge')).toHaveAttribute('data-readiness', 'race-ready');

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

    const toolbarEl = page.getByTestId('road-pieces-toolbar').element() as HTMLElement;
    await page.getByRole('button', { name: 'Road Corner', exact: true }).click();
    expect(toolbarEl.dataset.rotation).toBe('0');

    await page.getByTestId('rotate-piece-button').click();
    expect(toolbarEl.dataset.rotation).toBe('90');
    for (const rotation of ['180', '270', '0']) {
      await userEvent.keyboard('r');
      expect(toolbarEl.dataset.rotation).toBe(rotation);
    }

    // Typing in the saved-city form does not rotate. Escape closes only the sheet.
    const opener = page.getByRole('button', { name: 'Saved cities', exact: true });
    opener.element().focus();
    await userEvent.keyboard('{Enter}');
    const sheet = page.getByRole('dialog', { name: 'Saved cities' });
    const first = sheet.getByRole('button', { name: STARTER_CITY.name, exact: true });
    await expect.element(sheet.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(first).toHaveFocus();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    await expect.element(sheet.getByRole('button', { name: 'Close', exact: true })).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(first).toHaveFocus();
    const input = sheet.getByRole('textbox', { name: 'New city name' });
    await input.click();
    await userEvent.keyboard('r');
    await expect.element(input).toHaveValue('r');
    expect(toolbarEl.dataset.rotation).toBe('0');
    await userEvent.keyboard('{Escape}');
    await expect.element(opener).toHaveFocus();
    expect(toolbarEl.dataset.selectedTool).toBe('pavement-road-corner');
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

    const race = page.getByRole('button', { name: 'Race', exact: true });
    race.element().focus();
    await userEvent.keyboard('{Enter>4/}');
    const chooser = page.getByRole('dialog', { name: 'Choose race mode' });
    await expect.element(chooser.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(chooser.getByRole('button', { name: 'Time Trial' })).toHaveFocus();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    await expect.element(chooser.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('r{Escape}');
    await expect.element(race).toHaveFocus();
    expect(toolbarEl.dataset.rotation).toBe('0');
    expect(toolbarEl.dataset.selectedTool).toBe('pavement-road-corner');
    expect(window.localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

    // Erase tool toggles active state and Escape outside inputs deselects it.
    const eraseBtn = page.getByTestId('erase-tool-button');
    await eraseBtn.click();
    await expect.element(eraseBtn).toHaveAttribute('aria-pressed', 'true');
    expect(toolbarEl.dataset.selectedTool).toBe('erase');

    await userEvent.keyboard('{Escape}');
    await expect.element(eraseBtn).toHaveAttribute('aria-pressed', 'false');
    expect(toolbarEl.dataset.selectedTool).toBe('');
  });
});
