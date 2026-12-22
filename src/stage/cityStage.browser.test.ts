import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
  CURB_SURFACE_Y,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  createStarterCity,
  generateBuildingDescriptor,
  openCityLibrary,
  type CityDefinition,
  type GridCoord,
  type PlacedRoadBlock,
} from '../city/index.js';
import { prepareRaceCourse } from '../mode2/race.js';
import { loadRaceBlocks, populateRaceScenery } from '../mode2/scene.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  mountCityStage,
  computeWorkingGridBounds,
  projectGridCellToViewport,
  projectWorldPointToViewport,
  type CityStageHandle,
} from './index.js';
import { GHOST_PREVIEW_OPACITY } from './pieceRendering.js';
import type { CityStageBlockEdit } from './cityStage.js';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { getPlacedRoadSurface, groundContainsPoint } from '../city/footprints.js';
import { placeCityBlock } from '../city/markers.js';
import { planSculpt } from '../city/sculpt.js';

function observeStageScene(): () => THREE.Scene {
  const update = THREE.Scene.prototype.updateMatrixWorld;
  let scene: THREE.Scene;
  vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (
    this: THREE.Scene,
    force?: boolean,
  ) {
    if (this.getObjectByName('placement-preview')) scene = this;
    update.call(this, force);
  });
  return () => scene;
}

function celSurfaces(root: THREE.Object3D): THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>[] {
  const meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>[] = [];
  root.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshLambertMaterial) {
      meshes.push(child);
    }
  });
  return meshes;
}

function buildingAppearance(root: THREE.Object3D) {
  root.updateWorldMatrix(true, true);
  return celSurfaces(root).map((mesh) => ({
    worldMatrix: mesh.matrixWorld.toArray(),
    positions: mesh.geometry.getAttribute('position').array,
    normals: mesh.geometry.getAttribute('normal').array,
    vertexColors: mesh.geometry.getAttribute('color')?.array,
    indices: mesh.geometry.index?.array,
    color: mesh.material.color.getHex(),
    bake: mesh.material.map instanceof THREE.DataTexture ? mesh.material.map.image.data : null,
    uvs: mesh.geometry.getAttribute('uv')?.array,
    celShader: mesh.material.customProgramCacheKey(),
  }));
}

function createEmptyCity(id: string = 'new-city-1', name: string = 'Blank Harbor'): CityDefinition {
  return {
    id,
    name,
    cellSize: GRID_CELL_SIZE,
    blocks: [],
    markers: {
      startFinish: null,
      routeCheckpoints: [],
      repairSlots: [],
    },
  };
}

function readCentralPixelHash(gl: WebGLRenderingContext | WebGL2RenderingContext): {
  readonly distinctBuckets: number;
  readonly lightPaperPixels: number;
  readonly checksum: number;
} {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const rx = Math.floor(width * 0.25);
  const ry = Math.floor(height * 0.22);
  const rw = Math.max(1, Math.floor(width * 0.5));
  const rh = Math.max(1, Math.floor(height * 0.55));

  const buf = new Uint8Array(rw * rh * 4);
  gl.readPixels(rx, ry, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);

  const buckets = new Set<number>();
  let lightPaperPixels = 0;
  let checksum = 0;

  for (let y = 0; y < rh; y += 2) {
    for (let x = 0; x < rw; x += 2) {
      const idx = (y * rw + x) * 4;
      const r = buf[idx] ?? 0;
      const g = buf[idx + 1] ?? 0;
      const b = buf[idx + 2] ?? 0;
      const bucket = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      buckets.add(bucket);
      // Free-cell snap pads (#f4f6fb drafting white) render clearly brighter than the emerald ground.
      if (r > 195 && g > 200 && b > 200) {
        lightPaperPixels += 1;
      }
      checksum = (checksum * 31 + r + (g << 2) + (b << 4)) >>> 0;
    }
  }

  return {
    distinctBuckets: buckets.size,
    lightPaperPixels,
    checksum,
  };
}

describe('Stage grid targeting, placement overlay, & prompt city updates', () => {
  let hostEl: HTMLDivElement;
  let stage: CityStageHandle | null = null;

  beforeEach(async () => {
    await page.viewport(1280, 800);
    hostEl = document.createElement('div');
    hostEl.style.width = '100%';
    hostEl.style.height = '680px';
    hostEl.style.display = 'flex';
    document.body.append(hostEl);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    stage?.dispose();
    stage = null;
    hostEl.remove();
  });

  function sendPaintPointer(
    handle: CityStageHandle,
    snapshot: ReturnType<CityStageHandle['getSnapshot']>,
    type: string,
    coord: GridCoord,
    pointer: PointerEventInit = {},
  ): void {
    const rect = handle.canvas.getBoundingClientRect();
    const point = projectGridCellToViewport(snapshot, coord);
    handle.canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true,
      pointerType: 'mouse',
      pointerId: 1,
      isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
      clientX: rect.left + point.x,
      clientY: rect.top + point.y,
      ...pointer,
    }));
  }

  it('previews lowered terrain and neighbouring facets, cancels cleanly, and submits a returned sculpt stroke once', async () => {
    const readScene = observeStageScene();
    const actions: string[] = [];
    const commit = vi.fn(() => actions.push('commit'));
    const corners = { northwest: 2, northeast: 2, southwest: 2, southeast: 2 };
    const terrain = [-1, 0, 1].flatMap(x => [-1, 0, 1].map(z => ({ x, z, corners })));
    const city = { ...createEmptyCity(), terrain };
    stage = mountCityStage(hostEl, city, {
      onSculpt: commit, onStrokeStart: () => actions.push('start'), onStrokeEnd: () => actions.push('end'),
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('sculpt');
    handle.setSculptTool('lower', 0);
    const snapshot = handle.getSnapshot();
    const origin = { x: 0, z: 0 };
    const east = { x: 1, z: 0 };
    const dispatch = (type: string, coord: GridCoord, pointerOptions?: PointerEventInit) => {
      const elevated = projectWorldPointToViewport(snapshot, { ...coord, y: 2 * HEIGHT_STEP });
      const rect = handle.canvas.getBoundingClientRect();
      sendPaintPointer(handle, snapshot, type, coord, {
        clientX: rect.left + elevated.x, clientY: rect.top + elevated.y, ...pointerOptions,
      });
    };

    const pill = page.getByTestId('stage-placement-pill');
    dispatch('pointermove', origin, { buttons: 0 });
    await expect.element(pill).toHaveTextContent('Lower · Step 2 → 1 (3 → 1.5 m)');
    handle.setSculptTool('raise', 0);
    await expect.element(pill).toHaveTextContent('Raise · Step 2 → 3 (3 → 4.5 m)');
    handle.setSculptTool('flatten', 4);
    await expect.element(pill).toHaveTextContent('Flatten · Step 2 → 4 (3 → 6 m)');
    handle.setSculptTool('lower', 0);
    dispatch('pointerdown', origin);
    await expect.element(pill).toHaveTextContent('Lower · Step 2 → 1 (3 → 1.5 m)');
    const lowered = planSculpt(city, { tool: 'lower', height: 0, cells: [origin] });
    const loweredProfile = createHeightProfile({ ...city, terrain: lowered.terrain });
    await vi.waitFor(() => {
      const scene = readScene();
      const original = scene.getObjectByName('city-terrain')!.getObjectByName('terrain-grass-facets') as THREE.Mesh;
      const preview = scene.getObjectByName('sculpt-preview')!;
      const facets = preview.getObjectByName('terrain-grass-facets') as THREE.Mesh;
      const outline = preview.getObjectByName('sculpt-affected-cells') as THREE.LineSegments;
      const verticalRay = new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0));
      expect(original.visible).toBe(false);
      expect(verticalRay.intersectObject(original)[0]?.point.y).toBeCloseTo(2 * HEIGHT_STEP);
      const loweredCentre = verticalRay.intersectObject(facets)[0]!.point.y;
      expect(loweredCentre).toBeLessThan(1.75 * HEIGHT_STEP);
      expect(loweredCentre).toBeCloseTo(loweredProfile.terrainOffset(0, 0), 5);
      outline.geometry.computeBoundingBox();
      expect(outline.geometry.boundingBox!.max.x).toBeGreaterThan(0.5);
    });
    expect(commit).not.toHaveBeenCalled();
    dispatch('pointercancel', origin);
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
    expect(actions).toEqual(['start', 'end']);

    dispatch('pointerdown', origin);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    dispatch('pointerup', origin);
    expect(commit).not.toHaveBeenCalled();
    expect(actions).toEqual(['start', 'end', 'start', 'end']);

    dispatch('pointerdown', origin);
    dispatch('pointermove', east);
    dispatch('pointermove', origin);
    expect(commit).not.toHaveBeenCalled();
    dispatch('pointerup', origin);
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'lower', height: 0, cells: [origin, east] }, undefined);
    expect(actions).toEqual(['start', 'end', 'start', 'end', 'start', 'commit', 'end']);
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
  });

  it('keeps the ground visible and the frame stable when extending the board with a sculpt stroke', async () => {
    const readScene = observeStageScene();
    const city = createEmptyCity();
    stage = mountCityStage(hostEl, city, {
      onSculpt: (stroke, reason) => {
        expect(reason).toBeUndefined();
        void stage!.updateCity({ ...city, terrain: planSculpt(city, stroke).terrain });
      },
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('sculpt');
    handle.setSculptTool('flatten', 5);
    const before = handle.getSnapshot();
    const outerCell = { x: 3, z: 0 };
    const scene = readScene();
    const workingGrid = scene.getObjectByName('placement-grid')!;
    const gridHeight = (grid: THREE.Object3D) => {
      const lines = grid.getObjectByName('sculpt-grid-lines') as THREE.LineSegments;
      lines.geometry.computeBoundingBox();
      return lines.geometry.boundingBox!.max.y;
    };

    expect(workingGrid.getObjectByName('placement-free-cell-pads')).toBeUndefined();
    expect(workingGrid.getObjectByName('placement-free-cell-frames')).toBeUndefined();
    expect(gridHeight(workingGrid)).toBeCloseTo(0);
    sendPaintPointer(handle, before, 'pointermove', outerCell, { buttons: 0 });
    await expect.element(page.getByTestId('stage-placement-pill')).toHaveTextContent('Flatten · Step 0 → 5 (0 → 7.5 m)');
    expect(workingGrid.getObjectByName('sculpt-hover-outline')).toBeInstanceOf(THREE.LineSegments);

    sendPaintPointer(handle, before, 'pointerdown', outerCell);
    await vi.waitFor(() => {
      const proposed = scene.getObjectByName('sculpt-preview')!;
      expect(gridHeight(proposed)).toBeCloseTo(5 * HEIGHT_STEP);
      expect(workingGrid.visible).toBe(false);
    });
    expect(handle.getSnapshot().cameraPosition).toEqual(before.cameraPosition);
    sendPaintPointer(handle, before, 'pointerup', outerCell);
    await vi.waitFor(() => {
      expect(scene.getObjectByName('sculpt-preview')).toBeUndefined();
      expect(gridHeight(workingGrid)).toBeCloseTo(5 * HEIGHT_STEP);
    });
    expect(computeWorkingGridBounds([], 1, [outerCell]).maxX).toBe(4);
    expect(hostEl.querySelector('[data-grid-bounds]')?.getAttribute('data-grid-bounds')).toMatch(/^-3,4,/);
    expect(handle.getSnapshot().cameraPosition).toEqual(before.cameraPosition);
    const trees = () => scene.getObjectByName('autumn-foliage')!.children.map(tree => tree.position.toArray());
    const afterStroke = trees();
    handle.setPlacementMode(null);
    expect(workingGrid.visible).toBe(false);
    expect(trees()).toEqual(afterStroke);
    expect(handle.getSnapshot().cameraPosition).toEqual(before.cameraPosition);
    expect(handle.getSnapshot().cameraTarget).toEqual(before.cameraTarget);

    handle.setPlacementMode('piece');
    expect(workingGrid.getObjectByName('placement-free-cell-pads')).toBeInstanceOf(THREE.Mesh);
    expect(workingGrid.getObjectByName('sculpt-grid-lines')).toBeUndefined();
  });

  it('submits a road-obstructed sculpt click with a rejection reason and keeps the rendered city', async () => {
    const readScene = observeStageScene();
    const commit = vi.fn();
    const target = vi.fn();
    const road = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 } as const;
    stage = mountCityStage(hostEl, { ...createEmptyCity(), blocks: [road] }, {
      onSculpt: commit, onTargetCell: target,
    });
    await stage.waitForReady();
    stage.setPlacementMode('sculpt');
    stage.setSculptTool('flatten', 6);
    const snapshot = stage.getSnapshot();
    const position = projectWorldPointToViewport(snapshot, { x: 0, y: ROAD_SURFACE_Y, z: 0 });
    const rect = stage.canvas.getBoundingClientRect();
    sendPaintPointer(stage, snapshot, 'pointermove', { x: 0, z: 0 }, {
      buttons: 0, clientX: rect.left + position.x, clientY: rect.top + position.y,
    });
    await expect.element(page.getByTestId('stage-placement-pill')).toMatchTextContent(/road/);
    await page.getByTestId('city-stage-canvas').click({ position });

    expect(commit).toHaveBeenCalledExactlyOnceWith(
      { tool: 'flatten', height: 6, cells: [{ x: 0, z: 0 }] },
      expect.stringMatching(/road/i),
    );
    expect(target).not.toHaveBeenCalled();
    expect(stage.getSnapshot().renderedBlockCount).toBe(1);
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
  });

  it('shows Smooth steps and snapped endpoints for changed, unchanged, and rejected strips', async () => {
    const readScene = observeStageScene();
    const commit = vi.fn();
    const corners = { northwest: 4, northeast: 4, southeast: 4, southwest: 4 };
    stage = mountCityStage(hostEl, { ...createEmptyCity(), terrain: [{ x: 4, z: 0, corners }] }, {
      onSculpt: commit,
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('sculpt');
    handle.setSculptTool('smooth', 0);
    expect(getComputedStyle(handle.canvas).touchAction).toBe('pinch-zoom');
    const snapshot = handle.getSnapshot();
    const pill = page.getByTestId('stage-placement-pill');
    const origin = { x: 0, z: 0 };
    const pointer = { x: 4, z: 1 };
    const dispatch = (type: string, cell: GridCoord, pointerOptions?: PointerEventInit) =>
      sendPaintPointer(handle, snapshot, type, cell, pointerOptions);
    const endpointCenter = (name: 'start' | 'end') => {
      const marker = readScene().getObjectByName(`sculpt-smooth-${name}`) as THREE.Mesh;
      marker.geometry.computeBoundingBox();
      return marker.geometry.boundingBox!.getCenter(new THREE.Vector3());
    };

    dispatch('pointermove', origin, { buttons: 0 });
    await expect.element(pill).toHaveTextContent('Smooth · Step 0 (0 m) · Drag to grade');
    dispatch('pointerdown', origin);
    await expect.element(pill).toHaveTextContent('Smooth · Step 0 (0 m) · Drag farther to smooth this approach without a cliff.');
    dispatch('pointermove', { x: 1, z: 0 });
    await expect.element(pill).toHaveTextContent('Smooth · Steps 0 → 0 (0 → 0 m)');
    expect(endpointCenter('start').x).toBeCloseTo(0);
    expect(endpointCenter('end').x).toBeCloseTo(GRID_CELL_SIZE);

    dispatch('pointermove', pointer);
    await expect.element(pill).toHaveTextContent('Smooth · Steps 0 → 1 → 2 → 3 → 4 (0 → 6 m) · Snapped');
    expect(endpointCenter('end').x).toBeCloseTo(4 * GRID_CELL_SIZE);
    expect(endpointCenter('end').z).toBeCloseTo(0);
    expect(commit).not.toHaveBeenCalled();
    dispatch('pointerup', pointer);
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'smooth', height: 0, cells: [origin, pointer] }, undefined);

    const touch = { pointerType: 'touch' };
    dispatch('pointerdown', { x: 3, z: 0 }, touch);
    const high = projectWorldPointToViewport(snapshot, { x: 4 * GRID_CELL_SIZE, z: 0, y: 4 * HEIGHT_STEP });
    const rect = handle.canvas.getBoundingClientRect();
    dispatch('pointermove', { x: 4, z: 0 }, { ...touch, clientX: rect.left + high.x, clientY: rect.top + high.y });
    await expect.element(pill).toHaveTextContent('Smooth · Steps 0 → 4 (0 → 6 m) · Drag farther to smooth this approach without a cliff.');
    expect(endpointCenter('start').x).toBeCloseTo(3 * GRID_CELL_SIZE);
    expect(endpointCenter('end').x).toBeCloseTo(4 * GRID_CELL_SIZE);
    dispatch('pointerdown', origin, { ...touch, pointerId: 2, isPrimary: false });
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('leaves a two-finger gesture free of paint and applies a single touch on release', async () => {
    const target = vi.fn();
    const start = vi.fn();
    const end = vi.fn();
    stage = mountCityStage(hostEl, createEmptyCity(), {
      onTargetCell: target, onStrokeStart: start, onStrokeEnd: end,
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('piece');
    handle.setPlacementPreview('pavement-road', 90);
    const snapshot = handle.getSnapshot();
    const origin = { x: 0, z: 0 };
    const touch = { pointerType: 'touch' };
    sendPaintPointer(handle, snapshot, 'pointerdown', origin, touch);
    expect(target).not.toHaveBeenCalled();
    sendPaintPointer(handle, snapshot, 'pointerdown', { x: 1, z: 0 }, {
      ...touch, pointerId: 2, isPrimary: false,
    });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: -1, z: 0 }, touch);
    sendPaintPointer(handle, snapshot, 'pointerup', origin, touch);
    expect(target).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();

    sendPaintPointer(handle, snapshot, 'pointerdown', origin, touch);
    expect(target).not.toHaveBeenCalled();
    sendPaintPointer(handle, snapshot, 'pointerup', origin, touch);
    expect(target).toHaveBeenCalledExactlyOnceWith(origin, {
      kind: 'place',
      plan: { candidate: { ...origin, pieceId: 'pavement-road', rotation: 90 } },
    });
    expect(start).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
  });

  it('fills a fast paint path, respects an interactive overlay, and deduplicates a return pass', async () => {
    const actions: string[] = [];
    stage = mountCityStage(hostEl, createEmptyCity(), {
      onStrokeStart: () => actions.push('start'),
      onStrokeEnd: () => actions.push('end'),
      onTargetCell: ({ x, z }, edit) => {
        expect(edit).toMatchObject({ kind: 'place', plan: { candidate: { rotation: 90 } } });
        actions.push(`${x},${z}`);
      },
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('piece');
    handle.setPlacementPreview('pavement-road', 90);
    const snapshot = handle.getSnapshot();
    const left = projectWorldPointToViewport(snapshot, { x: -0.51 * GRID_CELL_SIZE, y: 0, z: 0 });
    const right = projectWorldPointToViewport(snapshot, { x: 0.51 * GRID_CELL_SIZE, y: 0, z: 0 });
    const canvasRect = handle.canvas.getBoundingClientRect();
    const covering = document.createElement('button');
    Object.assign(covering.style, {
      position: 'fixed', top: '0', height: '100vh', width: `${right.x - left.x}px`,
      left: `${canvasRect.left + left.x}px`, zIndex: '2147483647',
    });
    hostEl.append(covering);

    sendPaintPointer(handle, snapshot, 'pointerdown', { x: 0, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: -3, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: -3, z: 0 });
    expect(actions).toEqual([]);

    sendPaintPointer(handle, snapshot, 'pointerdown', { x: -3, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: 3, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: -3, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: -3, z: 0 });

    expect(actions).toEqual(['start', '-3,0', '-2,0', '-1,0', '1,0', '2,0', '3,0', 'end']);
  });

  it.each(['pointercancel', 'lostpointercapture'])('ends an erase stroke on %s and keeps completed cells', async (interruption) => {
    const blocks = [-1, 0, 1].map((x) => ({ x, z: 0, pieceId: 'pavement-road', rotation: 0 }) as const);
    let city = { ...createEmptyCity(), blocks };
    const actions: string[] = [];
    stage = mountCityStage(hostEl, city, {
      onStrokeStart: () => actions.push('start'),
      onStrokeEnd: () => actions.push('end'),
      onTargetCell: ({ x }, edit) => {
        expect(edit).toMatchObject({ kind: 'erase', target: { x, z: 0 } });
        actions.push(String(x));
        city = { ...city, blocks: city.blocks.filter((block) => block.x !== x) };
        void stage!.updateCity(city);
      },
    });
    const handle = stage;
    await handle.waitForReady();
    handle.setPlacementMode('erase');
    const snapshot = handle.getSnapshot();
    sendPaintPointer(handle, snapshot, 'pointerdown', { x: -1, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: 0, z: 0 });
    sendPaintPointer(handle, snapshot, interruption, { x: 0, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: 1, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: 1, z: 0 });

    expect(actions).toEqual(['start', '-1', '0', 'end']);
    expect(handle.getSnapshot().blocks.map(({ x }) => x)).toEqual([1]);
  });

  it('finishes a released path after an uncached piece has loaded', async () => {
    let city = createEmptyCity();
    const actions: string[] = [];
    const updates: Promise<void>[] = [];
    stage = mountCityStage(hostEl, city, {
      onStrokeStart: () => actions.push('start'),
      onStrokeEnd: () => actions.push('end'),
      onTargetCell: ({ x }, edit) => {
        if (edit?.kind !== 'place') throw new Error('Expected a piece edit');
        actions.push(String(x));
        city = { ...city, blocks: [...city.blocks, edit.plan.candidate] };
        updates.push(stage!.updateCity(city));
      },
    });
    const handle = stage;
    await handle.waitForReady();
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    let release!: () => void;
    const assetGate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async function (this: GLTFLoader, url) {
      if (url.endsWith('/pavement-road.glb')) await assetGate;
      return originalLoadAsync.call(this, url);
    });
    handle.setPlacementMode('piece');
    handle.setPlacementPreview('pavement-road', 90);
    const snapshot = handle.getSnapshot();
    sendPaintPointer(handle, snapshot, 'pointerdown', { x: -2, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointermove', { x: 2, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: 2, z: 0 });

    expect(actions).toEqual(['start', '-2']);
    expect(handle.element.dataset.stageBusy).toBe('true');
    release();
    await updates[0];
    await vi.waitFor(() => {
      expect(actions).toEqual(['start', '-2', '-1', '0', '1', '2', 'end']);
      expect(handle.getSnapshot().renderedBlockCount).toBe(5);
      expect(handle.element.dataset.stageBusy).toBe('false');
    });
  });

  it('renders an empty new city without grid in inspect mode, reveals a usable snapping grid when placement is enabled, and maps clicks to integer coordinates', async () => {
    const targeted: GridCoord[] = [];
    const emptyCity = createEmptyCity();

    stage = mountCityStage(hostEl, emptyCity, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });

    const inspectSnapshot = await stage.waitForReady();
    expect(inspectSnapshot.state).toBe('ready');
    expect(inspectSnapshot.cityId).toBe(emptyCity.id);
    expect(inspectSnapshot.renderedBlockCount).toBe(0);
    expect(inspectSnapshot.renderedMarkerCount).toBe(0);
    expect(stage.element.dataset.placementEnabled).toBe('false');

    const placementOverlay = page.getByTestId('stage-placement-overlay').element() as HTMLElement;
    expect(placementOverlay.hidden).toBe(true);

    const gl = (stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl'))!;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const inspectPixels = readCentralPixelHash(gl);

    // Clicking the tabletop in inspect mode must not fire onTargetCell.
    const canvasLocator = page.getByTestId('city-stage-canvas');
    const originInspectPt = projectGridCellToViewport(inspectSnapshot, { x: 0, z: 0 });
    await canvasLocator.click({ position: originInspectPt });
    expect(targeted).toEqual([]);

    // Enabling placement mode reveals the snapping grid overlay on the WebGL tabletop.
    stage.setPlacementEnabled(true);
    expect(stage.element.dataset.placementEnabled).toBe('true');
    expect(placementOverlay.hidden).toBe(false);

    const placementPixels = readCentralPixelHash(gl);
    expect(placementPixels.checksum).not.toBe(inspectPixels.checksum);
    expect(placementPixels.lightPaperPixels).toBeGreaterThan(inspectPixels.lightPaperPixels + 150);

    // Click center, negative/positive corners, and interior cells on the 7x7 [-3..3] grid.
    const activeSnapshot = stage.getSnapshot();
    const expectedTargets: GridCoord[] = [
      { x: 0, z: 0 },
      { x: -3, z: -3 },
      { x: 3, z: 3 },
      { x: 2, z: -1 },
      { x: -2, z: 3 },
    ];

    for (const coord of expectedTargets) {
      const clickPos = projectGridCellToViewport(activeSnapshot, coord);
      await canvasLocator.click({ position: clickPos });
    }
    expect(targeted).toEqual(expectedTargets);

    // Disabling placement mode hides the grid overlay and restores clean inspect-mode pixels.
    stage.setPlacementEnabled(false);
    expect(stage.element.dataset.placementEnabled).toBe('false');
    expect(placementOverlay.hidden).toBe(true);
    const restoredInspectPixels = readCentralPixelHash(gl);
    expect(restoredInspectPixels.checksum).toBe(inspectPixels.checksum);

    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 1, z: 1 }),
    });
    expect(targeted).toHaveLength(expectedTargets.length);
  });

  it('updates canonical city layouts promptly in place without remounting Stage and expands working bounds beyond outer roads', async () => {
    const targeted: GridCoord[] = [];
    let currentCity = createEmptyCity('growing-city', 'Growing Commons');

    stage = mountCityStage(hostEl, currentCity, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });
    await stage.waitForReady();
    stage.setPlacementEnabled(true);

    const initialCanvas = stage.canvas;
    const initialGl = stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl');
    const canvasLocator = page.getByTestId('city-stage-canvas');

    expect(stage.element.dataset.gridBounds).toBe('-3,3,-3,3');

    // Step-by-step build eastward from (0, 0) out past the initial x = 3 border to (4, 0).
    const sequence: GridCoord[] = [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 3, z: 0 },
      { x: 4, z: 0 },
    ];

    for (let step = 0; step < sequence.length; step += 1) {
      const targetCoord = sequence[step]!;
      const pt = projectGridCellToViewport(stage.getSnapshot(), targetCoord);
      await canvasLocator.click({ position: pt });
      expect(targeted[targeted.length - 1]).toEqual(targetCoord);

      currentCity = {
        ...currentCity,
        blocks: [
          ...currentCity.blocks,
          {
            x: targetCoord.x,
            z: targetCoord.z,
            pieceId: step % 2 === 0 ? 'pavement-road' : 'pavement-road-crossing',
            rotation: 90,
          },
        ],
      };

      await stage.updateCity(currentCity);

      const snap = stage.getSnapshot();
      expect(stage.canvas).toBe(initialCanvas);
      expect(stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl')).toBe(initialGl);
      expect(snap.renderedBlockCount).toBe(step + 1);
      expect(stage.element.dataset.renderedBlocks).toBe(String(step + 1));
      expect(snap.blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual(
        currentCity.blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId })),
      );
    }

    // Working grid expanded east to x = 5 after placing at x = 4, while keeping west anchored at -3.
    expect(stage.element.dataset.gridBounds).toBe('-3,5,-3,3');

    // Clicking already-occupied cells must not emit duplicate writes.
    const countBeforeOccupiedClick = targeted.length;
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }),
    });
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 4, z: 0 }),
    });
    expect(targeted).toHaveLength(countBeforeOccupiedClick);
    expect(stage.element.dataset.targetStatus).toBe('occupied');

    // Newly exposed eastern extension cell (5, 0) is immediately targetable!
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 5, z: 0 }),
    });
    expect(targeted[targeted.length - 1]).toEqual({ x: 5, z: 0 });

    // Placing at (5, 0) extends east to x = 6 while keeping default west columns (-3..-1) intact (no shrink/jump).
    currentCity = {
      ...currentCity,
      blocks: [
        ...currentCity.blocks,
        { x: 5, z: 0, pieceId: 'pavement-road', rotation: 90 },
      ],
    };
    await stage.updateCity(currentCity);
    expect(stage.element.dataset.gridBounds).toBe('-3,6,-3,3');

    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: -3, z: 0 }),
    });
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 6, z: 0 }),
    });
    expect(targeted.slice(-2)).toEqual([
      { x: -3, z: 0 },
      { x: 6, z: 0 },
    ]);
  });

  it('preserves starter city markers while extending perimeter roads and blocks off-grid, occupied, 3D-occluded, and DOM-occluded clicks', { tags: ['smoke'] }, async () => {
    const targeted: GridCoord[] = [];
    const starter = createStarterCity();

    stage = mountCityStage(hostEl, starter, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });

    await stage.waitForReady();
    stage.setPlacementEnabled(true);

    // The starter working grid includes a free border around the terrain and roads.
    const { minX, maxX, minZ, maxZ } = computeWorkingGridBounds(starter.blocks, 1, starter.terrain);
    expect(stage.element.dataset.gridBounds).toBe([minX, maxX, minZ, maxZ].join(','));
    const canvasLocator = page.getByTestId('city-stage-canvas');
    const snapBefore = stage.getSnapshot();
    expect(snapBefore.renderedBlockCount).toBe(starter.blocks.length);
    expect(snapBefore.renderedMarkerCount).toBe(7);

    // 1. Off-grid background corner clicks must not write.
    await canvasLocator.click({ position: { x: 8, y: 8 } });
    await canvasLocator.click({ position: { x: snapBefore.viewport.width - 8, y: 8 } });
    expect(targeted).toEqual([]);

    // 2. Occupied road, building, and marker cells must not write.
    await canvasLocator.click({
      position: projectGridCellToViewport(snapBefore, { x: 0, z: 0 }),
    });
    await canvasLocator.click({
      position: projectGridCellToViewport(snapBefore, STARTER_CITY.markers.startFinish!),
    });
    expect(targeted).toEqual([]);

    // 3. DOM surface occlusion: a floating UI toolbar/button positioned over free cell (4, 0)
    // must prevent Stage from treating clicks at those coordinates as grid placements.
    const freeEastPt = projectGridCellToViewport(snapBefore, { x: 4, z: 0 });
    const canvasRect = stage.canvas.getBoundingClientRect();
    const floatingUi = document.createElement('button');
    floatingUi.type = 'button';
    floatingUi.textContent = 'Floating Toolbar Control';
    Object.assign(floatingUi.style, {
      position: 'fixed',
      left: `${Math.round(canvasRect.left + freeEastPt.x - 24)}px`,
      top: `${Math.round(canvasRect.top + freeEastPt.y - 16)}px`,
      width: '48px',
      height: '32px',
      zIndex: '50',
    });
    document.body.append(floatingUi);

    // Dispatch click directly with the occluded client coordinates on canvas to verify elementFromPoint guard.
    stage.canvas.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        clientX: canvasRect.left + freeEastPt.x,
        clientY: canvasRect.top + freeEastPt.y,
      }),
    );
    expect(targeted).toEqual([]);
    floatingUi.remove();

    // Once unoccluded, clicking free perimeter cell (4, 0) targets { x: 4, z: 0 } cleanly.
    await canvasLocator.click({ position: freeEastPt });
    expect(targeted).toEqual([{ x: 4, z: 0 }]);

    // Update starter city with a tall building block at (4, 0) and verify all 7 starter markers remain intact.
    const extendedStarter: CityDefinition = {
      ...starter,
      blocks: [
        ...starter.blocks,
        { x: 4, z: 0, pieceId: 'terrain-sand-block', rotation: 0 },
      ],
    };
    await stage.updateCity(extendedStarter);

    const snapAfterExtend = stage.getSnapshot();
    expect(snapAfterExtend.renderedBlockCount).toBe(extendedStarter.blocks.length);
    expect(snapAfterExtend.renderedMarkerCount).toBe(7);
    expect(page.getByTestId('stage-marker').elements()).toHaveLength(7);

    // 4. 3D mesh surface occlusion:
    // Cell (4, 0) now holds a tall 0.55-unit building block, and cell (4, -1) directly north of it is FREE.
    // A ray aimed at ground point (4, 0, -0.78) (inside free cell (4, -1)) passes through the upper roof
    // of the building at (4, 0) (at z = -0.5, ray height ~0.38 < 0.55), so 3D occlusion must block it!
    const occludedBehindBuildingPt = projectWorldPointToViewport(snapAfterExtend, {
      x: 4,
      y: 0,
      z: -0.78,
    });
    await canvasLocator.click({ position: occludedBehindBuildingPt });
    expect(targeted).toEqual([{ x: 4, z: 0 }]);

    // Clicking the visible center of free cell (4, -1) clears the roof (height ~0.68 > 0.55) and succeeds!
    const visibleNorthCenterPt = projectGridCellToViewport(snapAfterExtend, { x: 4, z: -1 });
    await canvasLocator.click({ position: visibleNorthCenterPt });
    expect(targeted).toEqual([
      { x: 4, z: 0 },
      { x: 4, z: -1 },
    ]);
  });

  it('ignores clicks while busy loading assets and converges on the latest canonical layout across rapid out-of-order updates', async () => {
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    const targeted: GridCoord[] = [];
    const baseEmpty = createEmptyCity('rapid-city', 'Rapid Junction');

    stage = mountCityStage(hostEl, baseEmpty, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });
    await stage.waitForReady();
    stage.setPlacementEnabled(true);

    const gatesByPiece = new Map<string, () => void>();
    const trackedBitmaps: ImageBitmap[] = [];
    const startedResolvers = new Map<string, () => void>();
    const startedByPiece = new Map<string, Promise<void>>();
    for (const pieceId of ['pavement-road', 'pavement-road-corner', 'pavement-road-crossing']) {
      startedByPiece.set(
        pieceId,
        new Promise<void>((resolve) => {
          startedResolvers.set(pieceId, resolve);
        }),
      );
    }

    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader,
      url: string,
    ): Promise<GLTF> {
      const matchedPiece = ['pavement-road-crossing', 'pavement-road-corner', 'pavement-road'].find(
        (id) => url.endsWith(`/${id}.glb`),
      );
      return originalLoadAsync.call(this, url).then(async (gltf) => {
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial && mat.map?.source?.data instanceof ImageBitmap) {
                trackedBitmaps.push(mat.map.source.data);
              }
            }
          }
        });

        if (matchedPiece) {
          let release!: () => void;
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          gatesByPiece.set(matchedPiece, release);
          startedResolvers.get(matchedPiece)?.();
          await gate;
        }
        return gltf;
      });
    });

    const city1: CityDefinition = {
      ...baseEmpty,
      blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
    };
    const city2: CityDefinition = {
      ...baseEmpty,
      blocks: [
        { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
        { x: 0, z: 1, pieceId: 'pavement-road-corner', rotation: 0 },
      ],
    };
    const city3: CityDefinition = {
      ...baseEmpty,
      blocks: [
        { x: 0, z: 0, pieceId: 'pavement-road-crossing', rotation: 0 },
        { x: 0, z: 1, pieceId: 'pavement-road-corner', rotation: 0 },
        { x: 1, z: 1, pieceId: 'pavement-road-crossing', rotation: 90 },
      ],
    };

    // Fire 3 rapid updates without awaiting intermediate ones.
    const p1 = stage.updateCity(city1);
    const p2 = stage.updateCity(city2);
    const p3 = stage.updateCity(city3);

    expect(stage.element.dataset.stageBusy).toBe('true');

    // Clicking free cells while Stage is busy updating must not produce accidental writes.
    const canvasLocator = page.getByTestId('city-stage-canvas');
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: -2, z: -2 }),
    });
    expect(targeted).toEqual([]);

    await Promise.all([
      startedByPiece.get('pavement-road'),
      startedByPiece.get('pavement-road-corner'),
      startedByPiece.get('pavement-road-crossing'),
    ]);

    // Complete city3's assets FIRST, and stale city1's asset LAST (out-of-order completion).
    gatesByPiece.get('pavement-road-corner')!();
    gatesByPiece.get('pavement-road-crossing')!();
    await p3;

    expect(stage.element.dataset.stageBusy).toBe('false');
    expect(stage.getSnapshot().blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road-crossing' },
      { x: 0, z: 1, pieceId: 'pavement-road-corner' },
      { x: 1, z: 1, pieceId: 'pavement-road-crossing' },
    ]);

    // Now release the stale first piece load and verify it never overwrites city3 or leaks bitmaps.
    gatesByPiece.get('pavement-road')!();
    await Promise.all([p1, p2]);

    const finalSnapshot = stage.getSnapshot();
    expect(finalSnapshot.renderedBlockCount).toBe(3);
    expect(finalSnapshot.blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual([
      { x: 0, z: 0, pieceId: 'pavement-road-crossing' },
      { x: 0, z: 1, pieceId: 'pavement-road-corner' },
      { x: 1, z: 1, pieceId: 'pavement-road-crossing' },
    ]);

    const gl = (stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl'))!;
    expect(gl.getError()).toBe(gl.NO_ERROR);

    // Stage is idle again and accepts free-cell targeting.
    await canvasLocator.click({
      position: projectGridCellToViewport(finalSnapshot, { x: -2, z: -2 }),
    });
    expect(targeted).toEqual([{ x: -2, z: -2 }]);

    // Disposing Stage releases all cached template ImageBitmaps (including ones loaded by superseded updates).
    expect(trackedBitmaps.length).toBeGreaterThanOrEqual(3);
    stage.dispose();
    stage = null;
    for (const bmp of trackedBitmaps) {
      expect(bmp.width).toBe(0);
      expect(bmp.height).toBe(0);
    }
  });

  it('supports synchronous setPlacementEnabled(true) before initial ready, suppresses mid-load/drag/non-primary clicks, and snaps accurately on mobile viewports', async () => {
    const targeted: GridCoord[] = [];
    const starter = createStarterCity();

    stage = mountCityStage(hostEl, starter, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });

    // Enable placement immediately while Stage is still in 'loading' state.
    expect(stage.getState()).toBe('loading');
    stage.setPlacementEnabled(true);

    // Click during initial 'loading' must be ignored.
    const rectDuringLoad = stage.canvas.getBoundingClientRect();
    stage.canvas.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        clientX: rectDuringLoad.left + rectDuringLoad.width * 0.5,
        clientY: rectDuringLoad.top + rectDuringLoad.height * 0.5,
      }),
    );
    expect(targeted).toEqual([]);

    await stage.waitForReady();
    expect(stage.element.dataset.placementEnabled).toBe('true');
    const { minX, maxX, minZ, maxZ } = computeWorkingGridBounds(starter.blocks, 1, starter.terrain);
    expect(stage.element.dataset.gridBounds).toBe([minX, maxX, minZ, maxZ].join(','));

    // Resize to mobile portrait (375x667) and verify perimeter targeting & gesture guards.
    await page.viewport(375, 667);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    stage.resize();

    const mobileSnap = stage.getSnapshot();
    const southPerimeterPt = projectGridCellToViewport(mobileSnap, { x: 0, z: maxZ });
    const mobileRect = stage.canvas.getBoundingClientRect();

    // Non-primary mouse button (right-click) must not target.
    stage.canvas.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 2,
        clientX: mobileRect.left + southPerimeterPt.x,
        clientY: mobileRect.top + southPerimeterPt.y,
      }),
    );
    expect(targeted).toEqual([]);

    // Pointer drag exceeding slop distance must not accidentally place on release.
    stage.canvas.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        clientX: mobileRect.left + southPerimeterPt.x - 30,
        clientY: mobileRect.top + southPerimeterPt.y - 30,
      }),
    );
    stage.canvas.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        button: 0,
        clientX: mobileRect.left + southPerimeterPt.x,
        clientY: mobileRect.top + southPerimeterPt.y,
      }),
    );
    expect(targeted).toEqual([]);

    // Clean taps snap accurately at the south and west edges of the working grid.
    const canvasLocator = page.getByTestId('city-stage-canvas');
    await canvasLocator.click({ position: southPerimeterPt });
    await canvasLocator.click({
      position: projectGridCellToViewport(mobileSnap, { x: minX, z: 0 }),
    });
    expect(targeted).toEqual([
      { x: 0, z: maxZ },
      { x: minX, z: 0 },
    ]);
  });

  it('keeps strictly monotonic updateCity revisions when an intermediate update fails so an older slow load never prematurely applies a newer uncached city', async () => {
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    const targeted: GridCoord[] = [];
    const baseEmpty = createEmptyCity('monotonic-city', 'Monotonic Crossing');

    stage = mountCityStage(hostEl, baseEmpty, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });
    await stage.waitForReady();
    stage.setPlacementEnabled(true);

    interface ControlledLoad {
      release: () => void;
      reject: (err: Error) => void;
    }

    const controlledByPiece = new Map<string, ControlledLoad>();
    const startedResolvers = new Map<string, () => void>();
    const startedByPiece = new Map<string, Promise<void>>();

    const prepareGate = (pieceId: string): void => {
      startedByPiece.set(
        pieceId,
        new Promise<void>((resolve) => {
          startedResolvers.set(pieceId, resolve);
        }),
      );
    };

    for (const pieceId of [
      'pavement-road',
      'pavement-road-junction',
      'pavement-road-crossing',
      'pavement-road-pedestrian',
    ]) {
      prepareGate(pieceId);
    }

    const interceptedPieces = new Set([
      'pavement-road',
      'pavement-road-junction',
      'pavement-road-crossing',
      'pavement-road-pedestrian',
    ]);

    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader,
      url: string,
    ): Promise<GLTF> {
      const matchedPiece = [...interceptedPieces].find((id) => url.endsWith(`/${id}.glb`));
      if (!matchedPiece) {
        return originalLoadAsync.call(this, url);
      }

      return new Promise<void>((resolve, reject) => {
        controlledByPiece.set(matchedPiece, {
          release: resolve,
          reject,
        });
        startedResolvers.get(matchedPiece)?.();
      }).then(() => originalLoadAsync.call(this, url));
    });

    const slowCity1: CityDefinition = {
      ...baseEmpty,
      blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
    };
    const failingCity2: CityDefinition = {
      ...baseEmpty,
      blocks: [{ x: 1, z: 0, pieceId: 'pavement-road-junction', rotation: 90 }],
    };
    const newerSlowCity3: CityDefinition = {
      ...baseEmpty,
      blocks: [
        { x: -1, z: 0, pieceId: 'pavement-road-crossing', rotation: 0 },
        { x: 2, z: 0, pieceId: 'pavement-road-corner', rotation: 180 },
      ],
    };

    // 1. Start slow p1 (rev 1), then failing p2 (rev 2).
    const p1 = stage.updateCity(slowCity1);
    const p2 = stage.updateCity(failingCity2);
    expect(stage.element.dataset.stageBusy).toBe('true');

    await Promise.all([
      startedByPiece.get('pavement-road'),
      startedByPiece.get('pavement-road-junction'),
    ]);

    // p2 fails while p1 is still in-flight: p2 rejects, Stage stays 'ready' without competing error banner.
    controlledByPiece
      .get('pavement-road-junction')!
      .reject(new Error('Simulated 503 on road-junction.glb'));
    await expect(p2).rejects.toThrow(/Simulated 503 on road-junction\.glb/);

    const stageErrorEl = page.getByTestId('stage-error').element() as HTMLElement;
    expect(stage.getState()).toBe('ready');
    expect(stageErrorEl.hidden).toBe(true);
    expect(stage.element.dataset.stageBusy).toBe('false');
    expect(stage.getSnapshot().renderedBlockCount).toBe(0);

    // 2. Immediately request p3 (rev 3, uncached pavement-road-crossing) before p1 finishes.
    const p3 = stage.updateCity(newerSlowCity3);
    expect(stage.element.dataset.stageBusy).toBe('true');
    await startedByPiece.get('pavement-road-crossing');

    // 3. Release older p1 FIRST while p3's pavement-road-crossing GLB is still uncached!
    // Must NOT reuse rev 1 or throw TypeError attempting to clone uncached pavement-road-crossing.
    controlledByPiece.get('pavement-road')!.release();
    await expect(p1).resolves.toBeUndefined();

    // p3 is still pending so Stage must remain busy, keep rendered blocks untouched, and block clicks.
    expect(stage.element.dataset.stageBusy).toBe('true');
    expect(stage.getSnapshot().renderedBlockCount).toBe(0);
    const canvasLocator = page.getByTestId('city-stage-canvas');
    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 2 }),
    });
    expect(targeted).toEqual([]);

    // 4. Release p3's GLB: p3 applies newerSlowCity3 cleanly and restores idle targeting.
    controlledByPiece.get('pavement-road-crossing')!.release();
    await p3;

    expect(stage.element.dataset.stageBusy).toBe('false');
    expect(stage.getSnapshot().blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual([
      { x: -1, z: 0, pieceId: 'pavement-road-crossing' },
      { x: 2, z: 0, pieceId: 'pavement-road-corner' },
    ]);

    // 5. Also verify an older slow FAILING update superseded by a newer succeeding update does not clobber Stage,
    // and that retrying the previously failed piece ('pavement-road-junction') succeeds once network recovers.
    interceptedPieces.delete('pavement-road-junction');

    const slowFailingCity4: CityDefinition = {
      ...baseEmpty,
      blocks: [{ x: 0, z: 1, pieceId: 'pavement-road-pedestrian', rotation: 0 }],
    };
    const recoveredCity5: CityDefinition = {
      ...baseEmpty,
      blocks: [
        { x: -1, z: 0, pieceId: 'pavement-road-crossing', rotation: 0 },
        { x: 1, z: 0, pieceId: 'pavement-road-junction', rotation: 90 },
      ],
    };

    const p4 = stage.updateCity(slowFailingCity4);
    await startedByPiece.get('pavement-road-pedestrian');
    const p5 = stage.updateCity(recoveredCity5);

    await p5;
    expect(stage.element.dataset.stageBusy).toBe('false');
    expect(stage.getSnapshot().blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual([
      { x: -1, z: 0, pieceId: 'pavement-road-crossing' },
      { x: 1, z: 0, pieceId: 'pavement-road-junction' },
    ]);

    controlledByPiece
      .get('pavement-road-pedestrian')!
      .reject(new Error('Late failure on superseded pedestrian.glb'));
    await expect(p4).rejects.toThrow(/Late failure on superseded pedestrian\.glb/);

    // Superseded p4 failure leaves Stage ready, idle, error-free, and displaying recoveredCity5.
    expect(stage.getState()).toBe('ready');
    expect(stageErrorEl.hidden).toBe(true);
    expect(stage.element.dataset.stageBusy).toBe('false');
    expect(stage.getSnapshot().blocks.map((b) => ({ x: b.x, z: b.z, pieceId: b.pieceId }))).toEqual([
      { x: -1, z: 0, pieceId: 'pavement-road-crossing' },
      { x: 1, z: 0, pieceId: 'pavement-road-junction' },
    ]);

    await canvasLocator.click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 2 }),
    });
    expect(targeted).toEqual([{ x: 0, z: 2 }]);
  });

  it('keeps decorative autumn trees off a sweeping corner beside a hill after deselecting', async () => {
    const getScene = observeStageScene();
    const hill = { x: 1, z: 0, corners: { northwest: 4, northeast: 4, southwest: 4, southeast: 4 } };
    const city = { ...createEmptyCity(), terrain: [hill] };
    const corner = { x: 0, z: 0, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
    stage = mountCityStage(hostEl, city);
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    const updated = placeCityBlock(city, corner.pieceId, corner, corner.rotation)!;
    await stage.updateCity(updated);
    stage.setPlacementMode(null);

    expect(stage.getSnapshot().renderedBlockCount).toBe(1);
    const trees = getScene().getObjectByName('autumn-foliage')!.children;
    expect(trees.length).toBeGreaterThan(0);
    const road = getPlacedRoadSurface(corner)!.polygons;
    expect(trees.filter(({ position }) => groundContainsPoint(road, {
      x: position.x / city.cellSize,
      z: position.z / city.cellSize,
    }))).toHaveLength(0);
  });

  it('renders visible off-grid autumn foliage without blocking road or marker picking and shares plinth-free cel-styled scenery with Mode 2', async () => {
    const targeted: GridCoord[] = [];
    const starter = createStarterCity();
    const getScene = observeStageScene();

    stage = mountCityStage(hostEl, starter, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => {
        targeted.push(coord);
      },
    });

    await stage.waitForReady();
    expect(Number(stage.element.dataset.renderedFoliage)).toBeGreaterThanOrEqual(16);

    const gl = (stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl'))!;
    expect(gl.getError()).toBe(gl.NO_ERROR);

    function visibleTreeCanopies(snapshot: ReturnType<CityStageHandle['getSnapshot']>, inset: number) {
      return getScene().getObjectByName('autumn-foliage')!.children
        .map(({ position, scale }) => projectWorldPointToViewport(snapshot, {
          x: position.x,
          y: position.y + 0.45 * scale.y,
          z: position.z,
        }))
        .filter((point) => point.x > inset && point.x < snapshot.viewport.width - inset &&
          point.y > inset && point.y < snapshot.viewport.height - inset);
    }

    // Confirm warm autumn canopy pixels (#ff9241 / #f2b035 / #d95a2b / #e89e30) rendered around projected off-grid trees
    // using compact targeted readPixels patches (avoiding multi-megabyte full-canvas GPU readback stalls).
    const inspectSnap = stage.getSnapshot();
    const scaleX = gl.drawingBufferWidth / Math.max(1, inspectSnap.viewport.width);
    const scaleY = gl.drawingBufferHeight / Math.max(1, inspectSnap.viewport.height);
    const sampleTrees = visibleTreeCanopies(inspectSnap, 30).slice(0, 6);
    expect(sampleTrees.length).toBeGreaterThanOrEqual(4);

    let autumnCanopyPixels = 0;
    const patchSize = 36;
    const patchBuf = new Uint8Array(patchSize * patchSize * 4);
    for (const pt of sampleTrees) {
      const px = Math.max(
        0,
        Math.min(gl.drawingBufferWidth - patchSize, Math.round(pt.x * scaleX - patchSize / 2)),
      );
      const py = Math.max(
        0,
        Math.min(
          gl.drawingBufferHeight - patchSize,
          Math.round((inspectSnap.viewport.height - pt.y) * scaleY - patchSize / 2),
        ),
      );
      gl.readPixels(px, py, patchSize, patchSize, gl.RGBA, gl.UNSIGNED_BYTE, patchBuf);
      for (let i = 0; i < patchBuf.length; i += 4) {
        const r = patchBuf[i] ?? 0;
        const g = patchBuf[i + 1] ?? 0;
        const b = patchBuf[i + 2] ?? 0;
        if (r > 175 && g > 75 && g < 190 && b < 95 && r - b > 105 && r - g > 25) {
          autumnCanopyPixels += 1;
        }
      }
    }
    expect(autumnCanopyPixels).toBeGreaterThan(30);

    const canvasLocator = page.getByTestId('city-stage-canvas');

    // Road placement mode: clicking projected off-grid decorative trees never emits placement targets.
    stage.setPlacementMode('road');
    const roadSnap = stage.getSnapshot();
    const workingTrees = visibleTreeCanopies(roadSnap, 24);
    expect(workingTrees.length).toBeGreaterThanOrEqual(4);
    for (const treePt of workingTrees.slice(0, 3)) {
      await canvasLocator.click({ position: treePt });
    }
    expect(targeted).toEqual([]);

    // Valid perimeter grid cell targeting still works cleanly.
    await canvasLocator.click({
      position: projectGridCellToViewport(roadSnap, { x: 4, z: 0 }),
    });
    expect(targeted).toEqual([{ x: 4, z: 0 }]);

    // Marker placement mode: clicking off-grid trees never targets a cell, while unmarked road tiles remain pickable.
    targeted.length = 0;
    stage.setPlacementMode('marker');
    const markerSnap = stage.getSnapshot();
    const inspectTrees = visibleTreeCanopies(markerSnap, 24);
    expect(inspectTrees.length).toBeGreaterThanOrEqual(4);
    for (const treePt of inspectTrees.slice(0, 2)) {
      await canvasLocator.click({ position: treePt });
    }
    expect(targeted).toEqual([]);

    await canvasLocator.click({
      position: projectWorldPointToViewport(markerSnap, { x: -2, y: ROAD_SURFACE_Y, z: 3 }),
    });
    expect(targeted).toEqual([{ x: -2, z: 3 }]);

    // Mode 2 shared scene parity: northern-dusk sky, plinth-free graphic-ground, shadow-casting sun, silhouette foliage & inked blocks.
    const raceScene = new THREE.Scene();
    const course = prepareRaceCourse(STARTER_CITY);
    populateRaceScenery(raceScene, course);
    await loadRaceBlocks(raceScene, course, import.meta.env.BASE_URL, () => false);
    try {
      const raceSky = raceScene.getObjectByName('graphic-sky');
      const raceGround = raceScene.getObjectByName('graphic-ground');
      const raceSun = raceScene.getObjectByName('graphic-sun');
      expect(raceSky).toBeDefined();
      expect(raceGround).toBeDefined();
      expect(raceSun).toBeInstanceOf(THREE.DirectionalLight);
      expect((raceSun as THREE.DirectionalLight).castShadow).toBe(true);

      const kraftColors = new Set([0xcaa776, 0xdcc39c, 0xb08d5b]);
      raceScene.traverse((obj) => {
        expect(obj.name).not.toBe('tabletop-plinth');
        if (
          obj instanceof THREE.Mesh &&
          (obj.material instanceof THREE.MeshStandardMaterial ||
            obj.material instanceof THREE.MeshLambertMaterial)
        ) {
          expect(kraftColors.has(obj.material.color.getHex())).toBe(false);
        }
      });
      const raceBlocks = raceScene.getObjectByName('city-blocks');
      const raceFoliage = raceScene.getObjectByName('autumn-foliage');
      expect(raceBlocks?.children.length).toBe(STARTER_CITY.blocks.length);
      expect(raceFoliage?.children.length).toBeGreaterThanOrEqual(16);

      const countNamedObjects = (root: THREE.Object3D, name: string): number => {
        let count = 0;
        root.traverse((obj) => {
          if (obj.name === name) count += 1;
        });
        return count;
      };
      // Ground paint supplies the new curbs and the scenery keeps its cel creases.
      expect(raceScene.getObjectByName('terrain-pavement-curbs')).toBeInstanceOf(THREE.Mesh);
      expect(countNamedObjects(raceBlocks!, 'graphic-creases')).toBeGreaterThan(0);
      expect(countNamedObjects(raceFoliage!, 'graphic-hull')).toBeGreaterThanOrEqual(
        raceFoliage!.children.length,
      );
      expect(countNamedObjects(raceFoliage!, 'graphic-creases')).toBe(0);
    } finally {
      disposeObject3DResources([raceScene]);
    }
  });

  it('uses the visible Start / Finish marker structure owner for replacement and both kinds of erase, but not through a house', async () => {
    const owner = { x: 0, z: 0 };
    const neighbor = { x: 0, z: -1 };
    const city: CityDefinition = {
      ...createEmptyCity(),
      blocks: [
        { ...owner, pieceId: 'pavement-road-crossing', rotation: 180 },
        { ...neighbor, pieceId: 'pavement-road', rotation: 0 },
      ],
      markers: { startFinish: owner, routeCheckpoints: [], repairSlots: [] },
    };
    const target = vi.fn<(coord: GridCoord) => void>();
    const erase = vi.fn<(coord: GridCoord) => void>();
    stage = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const header = (z: number) => projectWorldPointToViewport(stage!.getSnapshot(), {
      x: 0, y: CURB_SURFACE_Y + 0.39, z,
    });
    const position = header(-0.38); // The ray continues down onto the neighboring road.

    stage.setPlacementMode('piece');
    stage.setPlacementPreview('pavement-road', 90);
    await canvas.hover({ position });
    expect(stage.element.dataset.hoveredCell).toBe('0,0');
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position });
    expect(target).toHaveBeenLastCalledWith(owner, {
      kind: 'place', plan: { candidate: { ...owner, pieceId: 'pavement-road', rotation: 90 }, target: city.blocks[0] },
    });

    stage.setPlacementMode('erase');
    await canvas.click({ position });
    expect(target).toHaveBeenLastCalledWith(owner, { kind: 'erase', target: city.blocks[0] });
    stage.setPlacementMode(null);
    await canvas.click({ position, button: 'right' });
    expect(erase).toHaveBeenLastCalledWith(owner, city.blocks[0]);

    stage.setPlacementMode('marker');
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), neighbor) });
    expect(target).toHaveBeenLastCalledWith(neighbor);

    const house = { x: 0, z: 1, pieceId: 'building-corner-house', rotation: 270 } as const;
    await stage.updateCity({ ...city, blocks: [{ ...city.blocks[0]!, rotation: 0 }, city.blocks[1]!, house] });
    await canvas.click({ position: header(0.42), button: 'right' });
    expect(erase.mock.calls).toEqual([[owner, city.blocks[0]], [{ x: house.x, z: house.z }, house]]);
  });

  it('targets the visible vendor gantry beam for erase and the road beneath it for placement', async () => {
    const coord = { x: 0, z: 0 };
    const road = { ...coord, pieceId: 'pavement-road', rotation: 0 } as const;
    const gantry = { ...coord, pieceId: 'overhead-lights', rotation: 0 } as const;
    const approach = { ...road, z: -1 };
    const city = { ...createEmptyCity(), blocks: [road, gantry, approach] };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    stage = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    // Project the middle of the GLB beam in the active tool's camera frame.
    const beam = () => projectWorldPointToViewport(stage!.getSnapshot(), { x: 0, y: 0.675, z: 0 });

    stage.setPlacementMode('piece');
    stage.setPlacementPreview('grass-road', 90);
    const placementPosition = beam();
    await canvas.hover({ position: placementPosition });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position: placementPosition });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, {
      kind: 'place', plan: { candidate: { ...road, pieceId: 'grass-road', rotation: 90 }, target: road },
    });
    target.mockClear();
    await canvas.click({ position: placementPosition, button: 'right' });
    expect(erase).toHaveBeenCalledExactlyOnceWith(coord, gantry);

    stage.setPlacementMode('erase');
    await canvas.click({ position: beam() });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, { kind: 'erase', target: gantry });

    const openRoad = projectWorldPointToViewport(stage.getSnapshot(), { x: 0, y: ROAD_SURFACE_Y, z: 0.3 });
    await canvas.click({ position: openRoad, button: 'right' });
    expect(erase.mock.calls).toEqual([[coord, gantry], [coord, road]]);
  });

  it('preserves elevated and sloped road identity in erase and replacement targets', async () => {
    const coord = { x: 0, z: 0 };
    const elevated = { ...coord, pieceId: 'pavement-road', rotation: 0, elevation: 3 } as const;
    const sloped = { ...elevated, slope: { highElevation: 4, uphill: 'east' } } as const;
    const city = { ...createEmptyCity(), blocks: [elevated] };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    const handle = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const roadCenter = () => projectWorldPointToViewport(handle.getSnapshot(), { x: 0, y: ROAD_SURFACE_Y, z: 0 });

    await canvas.click({ position: roadCenter(), button: 'right' });
    expect(erase).toHaveBeenCalledExactlyOnceWith(coord, elevated);

    await handle.updateCity({ ...city, blocks: [sloped] });
    handle.setPlacementMode('erase');
    await canvas.click({ position: roadCenter() });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, { kind: 'erase', target: sloped });

    handle.setPlacementMode('piece');
    handle.setPlacementPreview('grass-road', 90);
    await canvas.hover({ position: roadCenter() });
    await expect.poll(() => handle.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position: roadCenter() });
    expect(target).toHaveBeenLastCalledWith(coord, {
      kind: 'place',
      plan: { candidate: { ...sloped, pieceId: 'grass-road', rotation: 90 }, target: sloped },
    });
  });

  it('requires a direct hit to erase a single suspended road deck', async () => {
    const coord = { x: 0, z: 0 };
    const deck = { ...coord, pieceId: 'pavement-road', rotation: 0, elevation: 7 } as const;
    const groundStep = 3;
    const corners = { northwest: groundStep, northeast: groundStep, southwest: groundStep, southeast: groundStep };
    const terrain = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => ({ x, z, corners })));
    const city = { ...createEmptyCity(), blocks: [deck], terrain };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    const handle = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');

    handle.setPlacementMode('erase');
    const snapshot = handle.getSnapshot();
    // Grass beside the visible road lies inside the deck's cell footprint.
    const grass = projectWorldPointToViewport(snapshot, { x: -0.42, y: groundStep * HEIGHT_STEP, z: 0.3 });
    await canvas.click({ position: grass });
    await canvas.click({ position: grass, button: 'right' });
    expect(target).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();

    const road = projectWorldPointToViewport(snapshot, { x: 0, y: deck.elevation * HEIGHT_STEP + ROAD_SURFACE_Y, z: 0 });
    await canvas.click({ position: road });
    await canvas.click({ position: road, button: 'right' });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, { kind: 'erase', target: deck });
    expect(erase).toHaveBeenCalledExactlyOnceWith(coord, deck);
  });

  it('rejects road edits across stacked decks and paints the ground beneath them across reload', async () => {
    const coord = { x: 0, z: 0 };
    const lower = { ...coord, pieceId: 'pavement-road', rotation: 90, elevation: 3 } as const;
    const upper = { ...lower, rotation: 0, elevation: 7 } as const;
    const corners = { northwest: 3, northeast: 3, southwest: 3, southeast: 3 };
    const terrain = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => ({ x, z, corners })));
    let payload: string | null = null;
    const storage = {
      getItem: () => payload,
      setItem: (_key: string, value: string) => { payload = value; },
    };
    const library = openCityLibrary(storage);
    const empty = library.create('stacked-edit', 'Stacked Crossing');
    const city = { ...empty, blocks: [lower, upper], terrain };
    library.restoreLayout(empty, city);
    const saved = payload;
    const getScene = observeStageScene();
    const erase = vi.fn();
    const target = vi.fn();
    const handle = mountCityStage(hostEl, city, {
      onEraseCell: erase,
      onTargetCell: (targetCoord, edit) => {
        target(targetCoord, edit);
        if (handle.element.dataset.placementMode === 'paint') {
          const painted = library.applyEdit(city.id, { kind: 'paint', coord: targetCoord, paint: 'pavement' })!;
          void handle.updateCity(painted.after);
        }
      },
    });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const rejection = 'This cell has multiple road decks.';
    const position = () => projectWorldPointToViewport(handle.getSnapshot(), {
      x: 0, y: upper.elevation * HEIGHT_STEP + ROAD_SURFACE_Y, z: 0,
    });

    await canvas.click({ position: position(), button: 'right' });
    await expect.element(pill).toHaveTextContent(rejection);
    handle.setPlacementEnabled(true);
    handle.setPlacementPreview('grass-road', 90);
    await canvas.click({ position: position() });
    await expect.element(pill).toHaveTextContent(rejection);
    handle.setPlacementMode('piece');
    await canvas.click({ position: position() });
    await expect.element(pill).toHaveTextContent(rejection);
    handle.setPlacementMode('erase');
    const rect = handle.canvas.getBoundingClientRect();
    const { x, y } = position();
    sendPaintPointer(handle, handle.getSnapshot(), 'pointerdown', coord, { clientX: rect.left + x - 10, clientY: rect.top + y });
    sendPaintPointer(handle, handle.getSnapshot(), 'pointermove', coord, { clientX: rect.left + x + 10, clientY: rect.top + y });
    sendPaintPointer(handle, handle.getSnapshot(), 'pointerup', coord, { clientX: rect.left + x + 10, clientY: rect.top + y });
    await expect.element(pill).toHaveTextContent(rejection);
    expect(target).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
    expect(payload).toBe(saved);

    handle.setPlacementMode('paint');
    await canvas.hover({ position: position() });
    expect(handle.element.dataset.hoveredCell).toBe('0,0');
    expect(getScene().getObjectByName('placement-hover-reticle')?.position.y).toBeCloseTo(lower.elevation * HEIGHT_STEP);
    await canvas.click({ position: position() });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, undefined);
    expect(openCityLibrary(storage).get(city.id)).toEqual({
      ...city, terrain: terrain.map((tile) => tile.x === 0 && tile.z === 0 ? { ...tile, paint: 'pavement' } : tile),
    });
  });

  it('inspects, replaces and erases just the selected road deck beneath a faded bridge', async () => {
    const coord = { x: 0, z: 0 };
    const lower = { ...coord, pieceId: 'pavement-road', rotation: 90, elevation: 0 } as const;
    const upper = { ...lower, rotation: 0, elevation: 4 } as const;
    const city = { ...createEmptyCity(), blocks: [lower, upper] };
    const getScene = observeStageScene();
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    const handle = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const position = (step: number) => projectWorldPointToViewport(handle.getSnapshot(), {
      x: 0, y: step * HEIGHT_STEP, z: 0,
    });
    const span = getScene().getObjectByName('bridge-span')!;
    const fascia = span.getObjectByName('bridge-fascia') as THREE.Mesh;
    const opaque = fascia.material as THREE.Material;
    expect(opaque.opacity).toBe(1);

    handle.setRoadHeight(0, 0);
    await canvas.hover({ position: position(0) });
    await expect.element(pill).toHaveTextContent('Road Step 0 (0 m) · Urban Straight Road');
    expect((fascia.material as THREE.Material).opacity).toBeLessThan(0.3);
    expect(fascia.castShadow).toBe(false);

    handle.setPlacementMode('piece');
    handle.setPlacementPreview(lower.pieceId, 270);
    await canvas.hover({ position: position(0) });
    await expect.element(pill).toMatchTextContent(/Click or drag to replace/);
    expect(handle.element.dataset.previewGhostPos).toBe('0,0,0');
    await canvas.click({ position: position(0) });
    expect(target).toHaveBeenLastCalledWith(coord, {
      kind: 'place', plan: { candidate: { ...lower, rotation: 270 }, target: lower },
    });

    handle.setPlacementMode('erase');
    await canvas.click({ position: position(0) });
    expect(target).toHaveBeenLastCalledWith(coord, { kind: 'erase', target: lower });
    await canvas.click({ position: position(0), button: 'right' });
    expect(erase).toHaveBeenLastCalledWith(coord, lower);
    handle.setRoadHeight(4, 0);
    expect(fascia.material).toBe(opaque);
    await canvas.click({ position: position(4), button: 'right' });
    expect(erase).toHaveBeenLastCalledWith(coord, upper);
  });

  it('previews the rotated ramp at its deck height and explains blocked clearance', async () => {
    const coord = { x: 0, z: 0 };
    const upper = { ...coord, pieceId: 'pavement-road', rotation: 0, elevation: 7 } as const;
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const handle = mountCityStage(hostEl, { ...createEmptyCity(), blocks: [upper] }, { onTargetCell: target });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const position = (step: number) => projectWorldPointToViewport(handle.getSnapshot(), {
      x: 0, y: step * HEIGHT_STEP, z: 0,
    });
    handle.setPlacementMode('piece');
    handle.setPlacementPreview(upper.pieceId, 90);
    handle.setRoadHeight(3, 1);
    await canvas.hover({ position: position(3) });
    await expect.element(pill).toMatchTextContent(/four steps of clearance/);
    await canvas.click({ position: position(3) });
    expect(target).not.toHaveBeenCalled();

    handle.setRoadHeight(2, 1);
    await canvas.hover({ position: position(2) });
    await expect.element(pill).toMatchTextContent(/east exit Step 3 [(]4[.]5 m[)]/);
    expect(Number(handle.element.dataset.previewGhostPos?.split(',')[1])).toBeCloseTo(2.5 * HEIGHT_STEP);
    await canvas.click({ position: position(2) });
    expect(target).toHaveBeenCalledExactlyOnceWith(coord, {
      kind: 'place', plan: { candidate: {
        ...coord, pieceId: upper.pieceId, rotation: 90, elevation: 2, slope: { uphill: 'east', highElevation: 3 },
      } },
    });
  });

  it('picks the roundabout overhang owner but keeps the empty part of a touched cell editable', async () => {
    const roundabout = { x: 0, z: 0, pieceId: 'pavement-road-roundabout-assembled-grid', rotation: 90 } as const;
    const city = { ...createEmptyCity(), blocks: [roundabout] };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    stage = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase });
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const position = (x: number, y: number, z: number) => projectWorldPointToViewport(stage!.getSnapshot(), { x, y, z });
    const overhang = () => position(0.61, CURB_SURFACE_Y, 0.61);
    const empty = () => position(1, 0, 0);

    stage.setPlacementMode('erase');
    await canvas.click({ position: empty() });
    await canvas.click({ position: empty(), button: 'right' });
    expect(target).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
    await canvas.click({ position: overhang() });
    await canvas.click({ position: overhang(), button: 'right' });
    expect(target).toHaveBeenLastCalledWith({ x: 0, z: 0 }, { kind: 'erase', target: roundabout });
    expect(erase).toHaveBeenCalledExactlyOnceWith({ x: 0, z: 0 }, roundabout);

    stage.setPlacementMode('piece');
    stage.setPlacementPreview('empty-road-small', 0);
    await canvas.hover({ position: empty() });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position: empty() });
    expect(target).toHaveBeenLastCalledWith({ x: 1, z: 0 }, {
      kind: 'place', plan: { candidate: { x: 1, z: 0, pieceId: 'empty-road-small', rotation: 0 } },
    });
    await canvas.click({ position: overhang() });
    expect(target).toHaveBeenLastCalledWith({ x: 0, z: 0 }, {
      kind: 'place', plan: { candidate: { x: 0, z: 0, pieceId: 'empty-road-small', rotation: 0 }, target: roundabout },
    });
  });

  it('previews a disjoint partial road on empty ground at a shared anchor', async () => {
    const first = { x: 0, z: 0, pieceId: 'empty-road-roundabout-corner', rotation: 0 } as const;
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    stage = mountCityStage(hostEl, { ...createEmptyCity(), blocks: [first] }, { onTargetCell: target });
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    stage.setPlacementPreview(first.pieceId, 180);
    const canvas = page.getByTestId('city-stage-canvas');
    // Aim into the empty part of the footprint bounds, clear of the raised curb in perspective.
    const position = projectWorldPointToViewport(stage.getSnapshot(), { x: 0.16, y: 0, z: -0.12 });
    await canvas.hover({ position });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position });
    expect(target).toHaveBeenCalledExactlyOnceWith({ x: 0, z: 0 }, {
      kind: 'place', plan: { candidate: { ...first, rotation: 180 } },
    });
  });

  it('shows a road placement preview above existing pavement at its flush placement coordinate', async () => {
    const city = {
      ...createEmptyCity(),
      terrain: [{ x: 0, z: 0, paint: 'pavement',
        corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } }],
    } satisfies CityDefinition;
    const getScene = observeStageScene();
    stage = mountCityStage(hostEl, city);
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    stage.setPlacementPreview('pavement-road', 0);
    const position = projectWorldPointToViewport(stage.getSnapshot(), { x: 0, y: CURB_SURFACE_Y, z: 0 });
    await page.getByTestId('city-stage-canvas').hover({ position });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    expect(stage.element.dataset.previewGhostPos).toBe('0,0,0');
    expect(getScene().getObjectByName('placement-preview')?.position.y).toBe(CURB_SURFACE_Y);
  });

  it('uses the marked cell and selected marker eligibility instead of the road anchor', async () => {
    const curve = { x: 0, z: 0, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
    const target = vi.fn<(coord: GridCoord) => void>();
    stage = mountCityStage(hostEl, { ...createEmptyCity(), blocks: [curve] }, { onTargetCell: target });
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const project = (x: number, z: number) => projectWorldPointToViewport(
      stage!.getSnapshot(), { x, y: ROAD_SURFACE_Y, z },
    );
    const sliver = project(0.45, 0.58);
    stage.setPlacementMode('marker');
    // The smaller cars can enter this patch, but a full starting grid cannot fit.
    stage.setMarkerPlacementType('start-finish');
    await canvas.hover({ position: sliver });
    expect(stage.element.dataset.targetStatus).toBe('occupied');
    await canvas.click({ position: sliver });
    expect(target).not.toHaveBeenCalled();

    stage.setMarkerPlacementType('repair-slot');
    expect(stage.element.dataset.hoveredCell).toBe('0,1');
    await canvas.click({ position: sliver });
    expect(target).toHaveBeenCalledExactlyOnceWith({ x: 0, z: 1 });
    stage.setMarkerPlacementType('route-checkpoint');
    await canvas.click({ position: sliver });
    expect(target).toHaveBeenNthCalledWith(2, { x: 0, z: 1 });
    await canvas.click({ position: project(0.9, 1) });
    expect(target).toHaveBeenLastCalledWith({ x: 1, z: 1 });
  });

  it('validates a gantry rotation live and submits only the add-only pose that fits', async () => {
    const road = { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 } as const;
    const neighbor = { ...road, z: 1 };
    const city = { ...createEmptyCity(), blocks: [road, neighbor] };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    stage = mountCityStage(hostEl, city, { onTargetCell: target });
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    stage.setPlacementPreview('overhead-lights', 0);
    const canvas = page.getByTestId('city-stage-canvas');
    const position = projectWorldPointToViewport(stage.getSnapshot(), { ...road, y: ROAD_SURFACE_Y });
    await canvas.hover({ position });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');

    stage.setPlacementPreview('overhead-lights', 90); // The north/south posts now hit the adjacent road.
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    expect(stage.element.dataset.targetStatus).toBe('occupied');
    await canvas.click({ position });
    expect(target).not.toHaveBeenCalled();

    stage.setPlacementPreview('overhead-lights', 0);
    expect(stage.element.dataset.previewGhostVisible).toBe('true');
    expect(stage.element.dataset.previewGhostYaw).toBe('0');
    await canvas.click({ position });
    expect(target).toHaveBeenCalledExactlyOnceWith({ x: 0, z: 0 }, {
      kind: 'place', plan: { candidate: { ...road, pieceId: 'overhead-lights' } },
    });
  });

  it('targets empty and occupied cells (including tall building tops) in piece and erase modes, and gates right-click onEraseCell on read-only state', async () => {
    const targeted: GridCoord[] = [];
    const erasedRightClick: GridCoord[] = [];

    const cityWithBuilding: CityDefinition = {
      ...createEmptyCity('suburban-city', 'Suburban Heights'),
      blocks: [
        { x: 0, z: 0, pieceId: 'building-corner-house', rotation: 0 },
        { x: 2, z: 1, pieceId: 'tree-oak-fall', rotation: 90 },
        { x: -2, z: 0, pieceId: 'pavement-road', rotation: 0 },
      ],
    };

    const { wallHeight, roof } = generateBuildingDescriptor(
      cityWithBuilding.id, { x: 0, z: 0 }, 'building-corner-house',
    );
    const upperRoof = { x: 0, y: wallHeight + roof.height * 0.25, z: 0 };

    // 1. Read-only mount (no onEraseCell callback): right-clicking an existing building must NOT intercept contextmenu.
    const readOnlyStage = mountCityStage(hostEl, cityWithBuilding, {
      preserveDrawingBuffer: true,
    });
    const roSnap = await readOnlyStage.waitForReady();
    const roRect = readOnlyStage.canvas.getBoundingClientRect();
    const roRoofPt = projectWorldPointToViewport(roSnap, upperRoof);
    const roContextEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: roRect.left + roRoofPt.x,
      clientY: roRect.top + roRoofPt.y,
    });
    readOnlyStage.canvas.dispatchEvent(roContextEvent);
    expect(roContextEvent.defaultPrevented).toBe(false);
    readOnlyStage.dispose();

    // 2. Editable mount with onTargetCell and onEraseCell.
    stage = mountCityStage(hostEl, cityWithBuilding, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => targeted.push(coord),
      onEraseCell: (coord) => erasedRightClick.push(coord),
    });
    await stage.waitForReady();

    // Verify placed block transforms include Nature Kit groundOffsetY = 0.05 on tree-oak-fall.
    const initialSnap = stage.getSnapshot();
    const treeBlockSnap = initialSnap.blocks.find((b) => b.pieceId === 'tree-oak-fall');
    const buildingBlockSnap = initialSnap.blocks.find((b) => b.pieceId === 'building-corner-house');
    expect(treeBlockSnap?.position).toEqual({ x: 2, y: 0.05, z: 1 });
    expect(buildingBlockSnap?.position).toEqual({ x: 0, y: 0, z: 0 });

    const canvasLocator = page.getByTestId('city-stage-canvas');

    // Right-click erase works even in inspect mode (placementMode === null) when editing is enabled,
    // including the upper roof of a generated building, not the cell behind it.
    const inspectBuildingRoofPt = projectWorldPointToViewport(initialSnap, upperRoof);
    const inspectRect = stage.canvas.getBoundingClientRect();
    const activeContextEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: inspectRect.left + inspectBuildingRoofPt.x,
      clientY: inspectRect.top + inspectBuildingRoofPt.y,
    });
    stage.canvas.dispatchEvent(activeContextEvent);
    expect(activeContextEvent.defaultPrevented).toBe(true);
    expect(erasedRightClick).toEqual([{ x: 0, z: 0 }]);

    // Right-clicking an empty cell does not emit onEraseCell.
    const emptyInspectPt = projectGridCellToViewport(initialSnap, { x: 1, z: 1 });
    await canvasLocator.click({ button: 'right', position: emptyInspectPt });
    expect(erasedRightClick).toEqual([{ x: 0, z: 0 }]);

    // Disabling erase via setEraseEnabled(false) (e.g. storage read-only transition) stops intercepting contextmenu.
    stage.setEraseEnabled(false);
    const disabledContextEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: inspectRect.left + inspectBuildingRoofPt.x,
      clientY: inspectRect.top + inspectBuildingRoofPt.y,
    });
    stage.canvas.dispatchEvent(disabledContextEvent);
    expect(disabledContextEvent.defaultPrevented).toBe(false);
    expect(erasedRightClick).toEqual([{ x: 0, z: 0 }]);
    stage.setEraseEnabled(true);

    // 3. 'piece' mode: left-click targets empty valid grid cells AND occupied cells (including tall building tops).
    stage.setPlacementMode('piece');
    const pieceSnap = stage.getSnapshot();

    // Empty cell (1, -1)
    await canvasLocator.click({
      position: projectGridCellToViewport(pieceSnap, { x: 1, z: -1 }),
    });
    // Top of the generated building at (0, 0).
    await canvasLocator.click({
      position: projectWorldPointToViewport(pieceSnap, upperRoof),
    });
    // Placed autumn tree canopy at (2, 1)
    await canvasLocator.click({
      position: projectWorldPointToViewport(pieceSnap, { x: 2, y: 0.75, z: 1 }),
    });
    expect(targeted).toEqual([
      { x: 1, z: -1 },
      { x: 0, z: 0 },
      { x: 2, z: 1 },
    ]);

    // 4. 'erase' mode: left-click targets occupied cells (including building top), ignores empty cells.
    targeted.length = 0;
    stage.setPlacementMode('erase');
    const eraseSnap = stage.getSnapshot();

    // Empty cell (1, 0) in erase mode -> ignored!
    await canvasLocator.click({
      position: projectGridCellToViewport(eraseSnap, { x: 1, z: 0 }),
    });
    expect(targeted).toEqual([]);

    // Top of tall building at (0, 0) and road at (-2, 0) -> targeted!
    await canvasLocator.click({
      position: projectWorldPointToViewport(eraseSnap, upperRoof),
    });
    await canvasLocator.click({
      position: projectWorldPointToViewport(eraseSnap, { x: -2, y: ROAD_SURFACE_Y, z: 0 }),
    });
    expect(targeted).toEqual([
      { x: 0, z: 0 },
      { x: -2, z: 0 },
    ]);
  });

  it('renders translucent actual GLB ghost previews at exact placement transform (including groundOffsetY and live rotation), survives preview load failure, and disposes resources', async () => {
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    const targeted: GridCoord[] = [];
    const emptyCity = createEmptyCity('ghost-city', 'Ghost Preview Harbor');

    stage = mountCityStage(hostEl, emptyCity, {
      preserveDrawingBuffer: true,
      onTargetCell: (coord) => targeted.push(coord),
    });
    await stage.waitForReady();
    stage.setPlacementMode('piece');

    const gl = (stage.canvas.getContext('webgl2') ?? stage.canvas.getContext('webgl'))!;
    const snap = stage.getSnapshot();
    const scaleX = gl.drawingBufferWidth / Math.max(1, snap.viewport.width);
    const scaleY = gl.drawingBufferHeight / Math.max(1, snap.viewport.height);

    const readPatchStats = (worldPt: { x: number; y: number; z: number }): {
      checksum: number;
      warmOrangePixels: number;
    } => {
      const vp = projectWorldPointToViewport(stage!.getSnapshot(), worldPt);
      const size = 44;
      const buf = new Uint8Array(size * size * 4);
      const px = Math.max(
        0,
        Math.min(gl.drawingBufferWidth - size, Math.round(vp.x * scaleX - size / 2)),
      );
      const py = Math.max(
        0,
        Math.min(
          gl.drawingBufferHeight - size,
          Math.round((snap.viewport.height - vp.y) * scaleY - size / 2),
        ),
      );
      gl.readPixels(px, py, size, size, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let checksum = 0;
      let warmOrangePixels = 0;
      for (let i = 0; i < buf.length; i += 4) {
        const r = buf[i] ?? 0;
        const g = buf[i + 1] ?? 0;
        const b = buf[i + 2] ?? 0;
        checksum = (checksum * 33 + r + (g << 3) + (b << 5)) >>> 0;
        if (r > 180 && g > 105 && b < 135 && r - b > 65) {
          warmOrangePixels += 1;
        }
      }
      return { checksum, warmOrangePixels };
    };

    const rect = stage.canvas.getBoundingClientRect();
    const originGroundPt = projectGridCellToViewport(snap, { x: 0, z: 0 });
    const hoverOrigin = (): void => {
      stage!.canvas.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          clientX: rect.left + originGroundPt.x,
          clientY: rect.top + originGroundPt.y,
        }),
      );
    };

    // Hover (0, 0) with no preview selected: reticle only, no ghost.
    hoverOrigin();
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    const baselineCanopyArea = readPatchStats({ x: 0, y: 0.65, z: 0 });

    // Select Nature Kit 'tree-oak-fall' at 270 deg: ghost must load, apply groundOffsetY = 0.05, and render translucent orange canopy.
    stage.setPlacementPreview('tree-oak-fall', 270);
    await expect
      .poll(() => stage?.element.dataset.previewGhostVisible, { timeout: 4000 })
      .toBe('true');

    expect(stage.element.dataset.previewGhostPiece).toBe('tree-oak-fall');
    expect(stage.element.dataset.previewGhostPos).toBe('0,0.05,0');
    expect(Number(stage.element.dataset.previewGhostYaw)).toBeCloseTo((-3 * Math.PI) / 2, 5);

    const ghostTreeCanopyArea = readPatchStats({ x: 0, y: 0.65, z: 0 });
    expect(ghostTreeCanopyArea.checksum).not.toBe(baselineCanopyArea.checksum);
    expect(ghostTreeCanopyArea.warmOrangePixels).toBeGreaterThan(
      baselineCanopyArea.warmOrangePixels + 30,
    );

    // Switch to asymmetric 'pavement-road-corner' at rotation 0, then rotate live to 180 without moving pointer.
    stage.setPlacementPreview('pavement-road-corner', 0);
    await expect
      .poll(() => stage?.element.dataset.previewGhostPiece, { timeout: 4000 })
      .toBe('pavement-road-corner');
    expect(stage.element.dataset.previewGhostPos).toBe('0,0,0');
    expect(Number(stage.element.dataset.previewGhostYaw)).toBe(0);
    const cornerRot0 = readPatchStats({ x: 0, y: 0.15, z: 0 });

    stage.setPlacementPreview('pavement-road-corner', 180);
    expect(Number(stage.element.dataset.previewGhostYaw)).toBeCloseTo(-Math.PI, 5);
    const cornerRot180 = readPatchStats({ x: 0, y: 0.15, z: 0 });
    expect(cornerRot180.checksum).not.toBe(cornerRot0.checksum);

    // Rapid out-of-order preview switching + simulated preview load failure + ImageBitmap disposal check.
    const trackedBitmaps: ImageBitmap[] = [];
    let releaseSlowRoad!: () => void;
    const slowRoadGate = new Promise<void>((resolve) => {
      releaseSlowRoad = resolve;
    });
    let slowRoad: THREE.Object3D | undefined;

    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (
      this: GLTFLoader,
      url: string,
    ): Promise<GLTF> {
      if (url.endsWith('/pavement-road-junction.glb')) {
        return Promise.reject(new Error('Simulated 503 loading preview junction'));
      }
      return originalLoadAsync.call(this, url).then(async (gltf) => {
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (
                mat instanceof THREE.MeshStandardMaterial &&
                mat.map?.source?.data instanceof ImageBitmap
              ) {
                trackedBitmaps.push(mat.map.source.data);
              }
            }
          }
        });
        if (url.endsWith('/pavement-road-crossing.glb')) {
          slowRoad = gltf.scene;
          await slowRoadGate;
        }
        return gltf;
      });
    });

    // Hold the crossing after decode, then supersede its preview with a different GLB.
    stage.setPlacementPreview('pavement-road-crossing', 0);
    try {
      await expect.poll(() => slowRoad, { timeout: 4000 }).toBeDefined();
      stage.setPlacementPreview('pavement-road', 90);
      await expect
        .poll(() => stage?.element.dataset.previewGhostPiece, { timeout: 4000 })
        .toBe('pavement-road');
      expect(stage.element.dataset.previewGhostVisible).toBe('true');
    } finally {
      releaseSlowRoad();
    }
    await expect.poll(() => celSurfaces(slowRoad!).length).toBeGreaterThan(0);
    expect(stage.element.dataset.previewGhostPiece).toBe('pavement-road');

    // A failed preview request must leave Stage ready and the hovered cell targetable.
    stage.setPlacementPreview('pavement-road-junction', 0);
    await Promise.resolve();
    expect(stage.getState()).toBe('ready');
    expect((page.getByTestId('stage-error').element() as HTMLElement).hidden).toBe(true);
    expect(stage.element.dataset.previewGhostVisible).toBe('false');

    const canvasLocator = page.getByTestId('city-stage-canvas');
    await canvasLocator.click({ position: originGroundPt });
    expect(targeted).toEqual([{ x: 0, z: 0 }]);

    // Disposing Stage releases ImageBitmaps decoded purely for unplaced preview templates.
    expect(trackedBitmaps.length).toBeGreaterThanOrEqual(2);
    stage.dispose();
    stage = null;
    for (const bmp of trackedBitmaps) {
      expect(bmp.width).toBe(0);
      expect(bmp.height).toBe(0);
    }
  });

  it('matches a generated ghost to placement and releases cell-specific resources on transitions', async () => {
    const city = createEmptyCity('generated-preview-city');
    const getStageScene = observeStageScene();
    const target = vi.fn<(coord: GridCoord) => void>();
    stage = mountCityStage(hostEl, city, { preserveDrawingBuffer: true, onTargetCell: target });
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    const loadGlb = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
    const style = 'building-shopfront';
    const getGhost = () => getStageScene().getObjectByName(`placement-ghost-${style}`);
    const canvas = page.getByTestId('city-stage-canvas');
    const origin = { x: 0, z: 0 };
    const neighbor = { x: 1, z: 0 };
    const hover = (coord: GridCoord) => canvas.hover({
      position: projectGridCellToViewport(stage!.getSnapshot(), coord),
    });
    const watchDisposal = (root: THREE.Object3D) => {
      const wall = celSurfaces(root).find(({ name }) => name === 'building-walls')!;
      const bake = wall.material.map!;
      expect(bake).toBeInstanceOf(THREE.DataTexture);
      const callbacks = { geometry: vi.fn(), material: vi.fn(), bake: vi.fn() };
      wall.geometry.addEventListener('dispose', callbacks.geometry);
      wall.material.addEventListener('dispose', callbacks.material);
      bake.addEventListener('dispose', callbacks.bake);
      return callbacks;
    };

    stage.setPlacementPreview(style, 0);
    expect(getGhost()).toBeUndefined();
    await hover(origin);
    const firstGhost = getGhost()!;
    const firstDisposal = watchDisposal(firstGhost);
    expect(stage.element.dataset.previewGhostPos).toBe('0,0,0');
    expect(celSurfaces(firstGhost).every((mesh) =>
      mesh.material.transparent && mesh.material.opacity === GHOST_PREVIEW_OPACITY && !mesh.castShadow,
    )).toBe(true);
    const withinOrigin = projectGridCellToViewport(stage.getSnapshot(), origin);
    await canvas.hover({ position: { x: withinOrigin.x + 3, y: withinOrigin.y } });
    expect(getGhost()).toBe(firstGhost);
    stage.setPlacementPreview(style, 90);
    expect(getGhost()).toBe(firstGhost);
    expect(firstGhost.rotation.y).toBe(-Math.PI / 2);
    expect(firstDisposal.geometry).not.toHaveBeenCalled();
    expect(firstDisposal.bake).not.toHaveBeenCalled();

    await hover(neighbor);
    const neighborGhost = getGhost()!;
    const neighborAppearance = buildingAppearance(neighborGhost);
    expect(neighborAppearance.map(({ positions }) => positions)).not.toEqual(
      buildingAppearance(firstGhost).map(({ positions }) => positions),
    );
    expect(stage.element.dataset.previewGhostPos).toBe('1,0,0');
    expect(firstDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(firstDisposal.material).toHaveBeenCalledTimes(1);
    expect(firstDisposal.bake).toHaveBeenCalledOnce();
    const neighborDisposal = watchDisposal(neighborGhost);

    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), neighbor) });
    const placed = { ...neighbor, pieceId: style, rotation: 90 } as const;
    expect(target).toHaveBeenCalledExactlyOnceWith(neighbor, { kind: 'place', plan: { candidate: placed } });
    const placedCity = { ...city, blocks: [placed] };
    await stage.updateCity(placedCity);
    const getPlaced = () => getStageScene().getObjectByName(`block-${style}-1-0`)!;
    const firstPlaced = getPlaced();
    expect(buildingAppearance(firstPlaced)).toEqual(neighborAppearance);
    expect(neighborDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(neighborDisposal.material).toHaveBeenCalledTimes(1);
    expect(neighborDisposal.bake).toHaveBeenCalledOnce();
    expect(getGhost()).toBeUndefined();

    const placedDisposal = watchDisposal(firstPlaced);
    await stage.updateCity({ ...placedCity, blocks: [{ ...placed, rotation: 180 }] });
    expect(getPlaced()).toBe(firstPlaced);
    expect(firstPlaced.rotation.y).toBe(-Math.PI);
    expect(placedDisposal.bake).not.toHaveBeenCalled();
    await stage.updateCity({ ...city, id: 'another-generated-preview-city' });
    expect(placedDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(placedDisposal.material).toHaveBeenCalledTimes(1);
    expect(placedDisposal.bake).toHaveBeenCalledOnce();

    await hover(neighbor);
    const anotherCityAppearance = buildingAppearance(getGhost()!);
    expect(anotherCityAppearance).not.toEqual(neighborAppearance); // Same cell and rotation, different city.
    const modeDisposal = watchDisposal(getGhost()!);
    stage.setPlacementMode('erase');
    expect(getGhost()).toBeUndefined();
    expect(modeDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(modeDisposal.material).toHaveBeenCalledTimes(1);
    expect(modeDisposal.bake).toHaveBeenCalledOnce();

    stage.setPlacementMode('piece');
    await hover(origin);
    const teardownDisposal = watchDisposal(getGhost()!);
    expect(loadGlb).not.toHaveBeenCalled();
    const gl = stage.canvas.getContext('webgl2')!;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    stage.dispose();
    expect(teardownDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(teardownDisposal.material).toHaveBeenCalledTimes(1);
    expect(teardownDisposal.bake).toHaveBeenCalledOnce();
  });

  it('shows the rotated replacement ghost over an occupied generated building without changing roof picking', async () => {
    const cell = { x: 50, z: 0 };
    const city: CityDefinition = {
      ...createEmptyCity('review'),
      blocks: [{ ...cell, pieceId: 'building-corner-house', rotation: 0 }],
    };
    const target = vi.fn<(coord: GridCoord) => void>();
    const erase = vi.fn<(coord: GridCoord) => void>();
    stage = mountCityStage(hostEl, city, {
      preserveDrawingBuffer: true,
      onTargetCell: target,
      onEraseCell: erase,
    });
    await stage.waitForReady();
    stage.setPlacementMode('piece');

    const canvas = page.getByTestId('city-stage-canvas');
    const snapshot = stage.getSnapshot();
    const { footprint, wallHeight, roof } = generateBuildingDescriptor(city.id, cell, 'building-corner-house');
    // Pick the parapet beyond its ground footprint: this ray would otherwise snap behind the house.
    const overhang = projectWorldPointToViewport(snapshot, {
      x: cell.x, y: wallHeight + roof.height, z: footprint.minZ - roof.overhang / 2,
    });
    const empty = projectGridCellToViewport(snapshot, { x: cell.x + 2, z: 0 });
    const gl = stage.canvas.getContext('webgl2')!;
    const checksum = () => readCentralPixelHash(gl).checksum;
    const roofCenter = projectWorldPointToViewport(snapshot, {
      x: cell.x, y: wallHeight + roof.height * 0.26, z: -0.22,
    });
    const roofPixels = () => {
      const x = Math.round(roofCenter.x * gl.drawingBufferWidth / snapshot.viewport.width);
      const y = Math.round((1 - roofCenter.y / snapshot.viewport.height) * gl.drawingBufferHeight);
      const pixels = new Uint8Array(12 * 12 * 4);
      gl.readPixels(x - 6, y - 6, 12, 12, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const idlePixels = checksum();
    const opaqueRoof = roofPixels();

    await canvas.hover({ position: overhang });
    expect(stage.element.dataset.hoveredCell).toBe('50,0');
    const occupiedPixels = checksum();
    const occupiedRoof = roofPixels();
    stage.setPlacementPreview('building-cottage', 90);
    expect(stage.element.dataset.previewGhostPos).toBe('50,0,0');
    // The tall, opaque roof must give way to the smaller replacement at its actual height.
    expect(roofPixels()).not.toEqual(occupiedRoof);
    const rotatedPixels = checksum();
    stage.setPlacementPreview('building-cottage', 0);
    expect(checksum()).not.toBe(rotatedPixels); // The ghost itself draws, not just the missing house.
    stage.setPlacementPreview('building-cottage', 90);
    expect(checksum()).toBe(rotatedPixels);

    const rect = stage.canvas.getBoundingClientRect();
    stage.canvas.dispatchEvent(new PointerEvent('pointerdown', {
      button: 0, clientX: rect.left + empty.x, clientY: rect.top + empty.y,
    }));
    stage.canvas.dispatchEvent(new MouseEvent('click', {
      button: 0, clientX: rect.left + overhang.x, clientY: rect.top + overhang.y,
    }));
    expect(target).not.toHaveBeenCalled();

    await canvas.click({ position: overhang });
    expect(target).toHaveBeenCalledExactlyOnceWith(cell, {
      kind: 'place', plan: { candidate: { ...cell, pieceId: 'building-cottage', rotation: 90 }, target: city.blocks[0] },
    });
    await canvas.click({ position: overhang, button: 'right' });
    expect(erase).toHaveBeenCalledExactlyOnceWith(cell, city.blocks[0]);
    expect(checksum()).toBe(rotatedPixels);

    stage.setPlacementPreview(null, 0);
    expect(checksum()).toBe(occupiedPixels);
    stage.setPlacementPreview('building-cottage', 90);
    await canvas.hover({ position: empty });
    expect(stage.element.dataset.previewGhostPos).toBe('52,0,0');
    expect(roofPixels()).toEqual(opaqueRoof);

    await canvas.hover({ position: overhang });
    expect(checksum()).toBe(rotatedPixels);
    await canvas.hover({ position: { x: 10, y: snapshot.viewport.height - 10 } });
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    expect(checksum()).toBe(idlePixels);

    await canvas.hover({ position: overhang });
    await page.getByTestId('stage-legend').hover();
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    expect(checksum()).toBe(idlePixels);

    await canvas.hover({ position: overhang });
    expect(checksum()).toBe(rotatedPixels);
    await stage.updateCity(city);
    expect(stage.element.dataset.previewGhostVisible).toBe('false');
    expect(checksum()).toBe(idlePixels);
    expect(gl.getError()).toBe(gl.NO_ERROR);
  });

  it('renders the same generated building geometry and materials in Stage and Mode 2', async () => {
    const getStageScene = observeStageScene();
    const mixedCity: CityDefinition = {
      id: 'mixed-kits-course',
      name: 'Autumn Suburban Circuit',
      cellSize: GRID_CELL_SIZE,
      blocks: [
        { x: 0, z: -1, pieceId: 'pavement-road', rotation: 0 },
        { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
        { x: 0, z: 1, pieceId: 'pavement-road', rotation: 0 },
        { x: -1, z: 0, pieceId: 'building-rowhouse', rotation: 90 },
        { x: 1, z: 0, pieceId: 'tree-oak-fall', rotation: 180 },
      ],
      markers: {
        startFinish: { x: 0, z: 0 },
        routeCheckpoints: [{ x: 0, z: -1 }],
        repairSlots: [{ x: 0, z: 1 }],
      },
    };

    stage = mountCityStage(hostEl, mixedCity, { preserveDrawingBuffer: true });
    const stageSnap = await stage.waitForReady();
    expect(stageSnap.renderedBlockCount).toBe(5);
    expect(stageSnap.blocks.find((b) => b.pieceId === 'tree-oak-fall')?.position.y).toBe(0.05);
    const stageBuilding = getStageScene().getObjectByName('block-building-rowhouse--1-0')!;
    expect(stageBuilding.position.y).toBe(0);

    const raceScene = new THREE.Scene();
    const course = prepareRaceCourse(mixedCity);
    populateRaceScenery(raceScene, course);
    try {
      await loadRaceBlocks(raceScene, course, import.meta.env.BASE_URL, () => false);
      const raceBlocks = raceScene.getObjectByName('city-blocks')!;
      expect(raceBlocks.children).toHaveLength(5);

      const countNamed = (root: THREE.Object3D, name: string): number => {
        let count = 0;
        root.traverse((obj) => {
          if (obj.name === name) count += 1;
        });
        return count;
      };

      const placedTree = raceBlocks.children.find(
        (child) => Math.round(child.position.x) === 1 && Math.round(child.position.z) === 0,
      )!;
      expect(placedTree.position.y).toBeCloseTo(0.05, 5);
      expect(countNamed(placedTree, 'graphic-hull')).toBeGreaterThanOrEqual(1);
      expect(countNamed(placedTree, 'graphic-creases')).toBe(0);

      let checkedLeafMaterial = false;
      placedTree.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshLambertMaterial) {
          if (obj.material.name === 'leafsFall') {
            expect(`#${obj.material.color.getHexString()}`).toBe('#ff9241');
            checkedLeafMaterial = true;
          }
        }
      });
      expect(checkedLeafMaterial).toBe(true);

      const placedHouse = raceBlocks.children.find(
        (child) => Math.round(child.position.x) === -1 && Math.round(child.position.z) === 0,
      )!;
      expect(placedHouse.position.y).toBe(0);
      for (const building of [stageBuilding, placedHouse]) {
        expect(countNamed(building, 'graphic-hull')).toBeGreaterThanOrEqual(1);
        expect(countNamed(building, 'graphic-creases')).toBeGreaterThanOrEqual(1);
      }
      const appearance = buildingAppearance(stageBuilding);
      expect(appearance.some(({ bake }) => bake !== null)).toBe(true);
      expect(buildingAppearance(placedHouse)).toEqual(appearance);
    } finally {
      disposeObject3DResources([raceScene]);
    }
  });
});
