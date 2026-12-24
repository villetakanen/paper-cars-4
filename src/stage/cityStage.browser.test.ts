import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  CURB_SURFACE_Y,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  createStarterCity,
  type CityDefinition,
  type GridCoord,
  type PlacedRoadBlock,
} from '../city/index.js';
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

describe('Stage grid targeting, placement overlay, & prompt city updates', () => {
  let hostEl: HTMLDivElement;
  let stage: CityStageHandle | null = null;

  beforeEach(async () => {
    await page.viewport(768, 520);
    hostEl = document.createElement('div');
    // Keep the targeting aspect ratio while reducing the software WebGL buffer.
    hostEl.style.width = '704px';
    hostEl.style.height = '374px';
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

  it('previews paint on inactive ground without saving and restores it on pointer exit', async () => {
    const readScene = observeStageScene();
    const commit = vi.fn();
    stage = mountCityStage(hostEl, createEmptyCity(), { onTargetCell: commit });
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    const grid = readScene().getObjectByName('placement-grid')!;
    const terrainGrid = grid.getObjectByName('terrain-grid-lines');
    expect(terrainGrid).toBeInstanceOf(THREE.LineSegments);
    stage.setPlacementMode('paint');
    expect(grid.getObjectByName('terrain-grid-lines')).toBe(terrainGrid);
    const origin = { x: 0, z: 0 };
    for (const material of ['grass', 'pavement'] as const) {
      stage.setPaintTool(material);
      sendPaintPointer(stage, stage.getSnapshot(), 'pointermove', origin, { buttons: 0 });
      const preview = readScene().getObjectByName('paint-preview')!;
      const reticle = grid.getObjectByName('placement-hover-reticle')!;
      expect(reticle.visible).toBe(true);
      expect(reticle.children).toHaveLength(1);
      expect(reticle.getObjectByName('paint-hover-outline')).toBeInstanceOf(THREE.LineSegments);
      const ray = new THREE.Raycaster(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0));
      expect(ray.intersectObject(preview)[0]?.point.y).toBeCloseTo(material === 'grass' ? 0 : CURB_SURFACE_Y, 5);
      sendPaintPointer(stage, stage.getSnapshot(), 'pointerleave', origin);
      expect(readScene().getObjectByName('paint-preview')).toBeUndefined();
    }
    stage.setPlacementMode('piece');
    expect(grid.getObjectByName('terrain-grid-lines')).toBe(terrainGrid);
    expect(grid.children.map(child => child.name).sort()).toEqual(['placement-hover-reticle', 'terrain-grid-lines']);
    expect(grid.getObjectByName('placement-hover-reticle')!.children.map(child => child.name))
      .toEqual(['placement-hover-reticle-outline']);
    expect(commit).not.toHaveBeenCalled();
  });

  it('switches line-only placement guides between terrain and road decks and shows rejected targets without a ghost', async () => {
    const slope = { x: 2, z: 0, corners: { northwest: 0, southwest: 0, northeast: 1, southeast: 1 } };
    const city = { ...createEmptyCity(), terrain: [slope] };
    const commit = vi.fn();
    const readScene = observeStageScene();
    const handle = mountCityStage(hostEl, city, { onTargetCell: commit });
    stage = handle;
    await handle.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const position = (x: number, y: number) => projectWorldPointToViewport(handle.getSnapshot(), { x, y, z: 0 });
    const grid = readScene().getObjectByName('placement-grid')!;
    const reticle = () => grid.getObjectByName('placement-hover-reticle')!;
    const outline = () => reticle().children[0] as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;

    handle.setPlacementMode('piece');
    handle.setPlacementPreview('building-shopfront', 0);
    await canvas.hover({ position: position(0, 0) });
    await expect.poll(() => handle.element.dataset.previewGhostVisible).toBe('true');
    expect(reticle().visible).toBe(true);
    expect(reticle().children).toHaveLength(1);
    expect(outline()).toBeInstanceOf(THREE.LineSegments);
    expect(outline().geometry.getAttribute('position').count).toBe(8);
    expect(outline().visible).toBe(false);
    const anchorMark = () => handle.element.querySelector('.selection-focus__mark')?.getAttribute('d');
    await expect.poll(anchorMark).toBeTruthy();
    const terrainGrid = grid.getObjectByName('terrain-grid-lines');
    expect(terrainGrid).toBeInstanceOf(THREE.LineSegments);
    expect(grid.children).toHaveLength(2);

    const slopePosition = position(slope.x, HEIGHT_STEP / 2);
    await canvas.hover({ position: slopePosition });
    await expect.element(pill).toHaveTextContent('Choose level ground for this piece.');
    expect(handle.element.dataset.targetStatus).toBe('occupied');
    expect(handle.element.dataset.previewGhostVisible).toBe('false');
    expect(reticle().visible).toBe(true);
    expect(anchorMark()).toBeTruthy();
    expect(outline().visible).toBe(false);
    outline().geometry.computeBoundingBox();
    const edgeBounds = outline().geometry.boundingBox!;
    expect(edgeBounds.min.x).toBe(slope.x - 0.5);
    expect(edgeBounds.max.x).toBe(slope.x + 0.5);
    const edgeHeights = createHeightProfile(city).terrainTriangles(slope.x, slope.z).flat()
      .filter(({ x, z }) => x === edgeBounds.min.x || x === edgeBounds.max.x || Math.abs(z) === 0.5)
      .map(({ y }) => y);
    const riseAcrossEdge = Math.max(...edgeHeights) - Math.min(...edgeHeights);
    expect(riseAcrossEdge).toBeGreaterThan(0);
    expect(edgeBounds.max.y - edgeBounds.min.y).toBeCloseTo(riseAcrossEdge);
    await canvas.click({ position: slopePosition });
    expect(handle.element.dataset.selectedCells).toBe('2,0');
    expect(reticle().visible).toBe(true);
    expect(commit).not.toHaveBeenCalled();

    handle.setPlacementMode('sculpt');
    expect(grid.getObjectByName('terrain-grid-lines')).toBe(terrainGrid);
    await canvas.hover({ position: position(0, 0) });
    expect(reticle().children.map(child => child.name)).toEqual(['sculpt-hover-outline']);

    handle.setPlacementMode('road');
    handle.setPlacementPreview('pavement-road', 90);
    handle.setRoadHeight(4, 0);
    const deckGrid = grid.getObjectByName('deck-grid-lines')!;
    expect(deckGrid).toBeInstanceOf(THREE.LineSegments);
    expect(deckGrid.position.y).toBeCloseTo(4 * HEIGHT_STEP);
    expect(grid.getObjectByName('terrain-grid-lines')).toBeUndefined();
    expect(grid.children).toHaveLength(2);
    await canvas.hover({ position: position(0, 4 * HEIGHT_STEP) });
    await expect.poll(() => handle.element.dataset.previewGhostVisible).toBe('true');
    expect(reticle().visible).toBe(true);
    expect(outline().visible).toBe(false);
    handle.setPlacementMode('erase');
    expect(deckGrid.visible).toBe(false);
    expect(reticle().visible).toBe(false);
    expect(handle.element.dataset.previewGhostVisible).toBe('false');
  });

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
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'lower', height: 0, cells: [origin, east] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));
    expect(actions).toEqual(['start', 'end', 'start', 'end', 'start', 'commit', 'end']);
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
  });

  it('previews Rise and Lower and moves an occupied tile and its marker only on valid release', async () => {
    const readScene = observeStageScene();
    const origin = { x: 0, z: 0 };
    let city: CityDefinition = {
      ...createEmptyCity(),
      blocks: [{ ...origin, pieceId: 'pavement-road', rotation: 0 }],
      markers: { startFinish: origin, routeCheckpoints: [], repairSlots: [] },
    };
    const commit = vi.fn((stroke: Parameters<typeof planSculpt>[1]) => {
      const { reason, blocks, terrain, markers } = planSculpt(city, stroke);
      if (reason) return;
      city = { ...city, blocks, terrain, markers };
      void stage!.updateCity(city);
    });
    const start = vi.fn();
    const handle = mountCityStage(hostEl, city, { onSculpt: commit, onStrokeStart: start });
    stage = handle;
    await handle.waitForReady();
    handle.setPlacementMode('sculpt');
    handle.setSculptTool('elevate', 0);

    const before = handle.getSnapshot();
    const markerHeight = before.markers[0]!.worldPosition.y;
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const position = (step: number) => projectWorldPointToViewport(handle.getSnapshot(), { ...origin, y: step * HEIGHT_STEP });
    await canvas.hover({ position: position(0) });
    await expect.element(pill).toHaveTextContent('Rise · Notch 0 → 1 (0 → 1.5 m) · Click to move tile and contents');
    const outline = readScene().getObjectByName('sculpt-hover-outline') as THREE.LineSegments;
    outline.geometry.computeBoundingBox();
    expect(outline.geometry.boundingBox!.min.y).toBeCloseTo(HEIGHT_STEP + 0.014 * city.cellSize);
    expect(handle.getSnapshot().blocks[0]!.position.y).toBeCloseTo(0);
    expect(handle.getSnapshot().markers[0]!.worldPosition.y).toBeCloseTo(markerHeight);
    const preview = readScene().getObjectByName('placement-preview')!;
    expect(preview.children[0]!.position.y).toBeCloseTo(HEIGHT_STEP);
    expect(readScene().getObjectByName('preview-markers')!.children).toHaveLength(1);
    expect(readScene().getObjectByName('city-markers')!.visible).toBe(false);
    sendPaintPointer(handle, before, 'pointerleave', origin);
    expect(preview.children).toHaveLength(0);
    expect(readScene().getObjectByName('city-markers')!.visible).toBe(true);

    sendPaintPointer(handle, before, 'pointerdown', origin);
    expect(readScene().getObjectByName('sculpt-preview')).toBeUndefined();
    sendPaintPointer(handle, before, 'pointermove', { x: 1, z: 0 });
    sendPaintPointer(handle, before, 'pointermove', origin);
    sendPaintPointer(handle, before, 'pointerup', origin);
    expect(commit).not.toHaveBeenCalled();

    const boundary = (z: number) => projectWorldPointToViewport(before, { x: 1, y: 0, z });
    const from = boundary(0.47);
    const to = boundary(0.53);
    expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThan(12);
    const rect = handle.canvas.getBoundingClientRect();
    sendPaintPointer(handle, before, 'pointerdown', origin, { clientX: rect.left + from.x, clientY: rect.top + from.y });
    expect(handle.element.dataset.hoveredCell).toBe('1,0');
    sendPaintPointer(handle, before, 'pointerup', origin, { clientX: rect.left + to.x, clientY: rect.top + to.y });
    expect(handle.element.dataset.hoveredCell).toBe('1,1');
    expect(commit).not.toHaveBeenCalled();

    sendPaintPointer(handle, before, 'pointerdown', origin);
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(commit).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    sendPaintPointer(handle, before, 'pointerup', origin);
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'elevate', height: 0, cells: [origin] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));
    expect(handle.getSnapshot().blocks[0]!.position.y).toBeCloseTo(HEIGHT_STEP);
    expect(handle.getSnapshot().markers[0]!.worldPosition.y).toBeCloseTo(markerHeight + HEIGHT_STEP);

    handle.setSculptTool('de-elevate', 0);
    await canvas.hover({ position: position(1) });
    await expect.element(pill).toHaveTextContent('Lower · Notch 1 → 0 (1.5 → 0 m) · Click to move tile and contents');
    await canvas.click({ position: position(1) });
    expect(commit).toHaveBeenNthCalledWith(2, { tool: 'de-elevate', height: 0, cells: [origin] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));
    expect(handle.getSnapshot().blocks[0]!.position.y).toBeCloseTo(0);
    expect(handle.getSnapshot().markers[0]!.worldPosition.y).toBeCloseTo(markerHeight);

    const stroke = { tool: 'de-elevate', height: 0, cells: [origin] } as const;
    const { reason } = planSculpt(city, stroke);
    expect(reason).toBeTruthy();
    await expect.element(pill).toHaveTextContent(reason!);
    await canvas.click({ position: position(0) });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
    expect(handle.getSnapshot().blocks[0]!.position.y).toBeCloseTo(0);
  });

  it('targets the roundabout overhang and its adjacent exit road as separate elevation tiles', async () => {
    const roundabout = { x: 0, z: 0, pieceId: 'pavement-road-roundabout-assembled-grid', rotation: 90 } as const;
    const approach = { x: 1, z: 0, pieceId: 'empty-road', rotation: 0 } as const;
    const city = { ...createEmptyCity(), blocks: [roundabout, approach] };
    const commit = vi.fn();
    const handle = mountCityStage(hostEl, city, { onSculpt: commit });
    stage = handle;
    await handle.waitForReady();
    handle.setPlacementMode('sculpt');
    handle.setSculptTool('elevate', 0);
    const canvas = page.getByTestId('city-stage-canvas');
    const position = (x: number, z: number) => projectWorldPointToViewport(handle.getSnapshot(), { x, y: CURB_SURFACE_Y, z });

    await canvas.hover({ position: position(0.61, 0.61) });
    expect(handle.element.dataset.hoveredCell).toBe('1,1');
    await canvas.click({ position: position(0.61, 0.61) });
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'elevate', height: 0, cells: [{ x: 1, z: 1 }] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));

    await canvas.hover({ position: position(0.8, 0) });
    expect(handle.element.dataset.hoveredCell).toBe('1,0');
    await canvas.click({ position: position(0.8, 0) });
    expect(commit).toHaveBeenNthCalledWith(2, { tool: 'elevate', height: 0, cells: [{ x: 1, z: 0 }] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));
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
    expect(commit).toHaveBeenCalledExactlyOnceWith({ tool: 'smooth', height: 0, cells: [origin, pointer] }, undefined, expect.objectContaining({ terrain: expect.any(Array) }));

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

  it('keeps the sweeping corner anchored while rotating and raising it at the tool controls', async () => {
    const readScene = observeStageScene();
    const target = vi.fn();
    const controls = document.createElement('button');
    controls.textContent = 'Raise deck';
    const change = vi.fn();
    const confirm = vi.fn();
    const city = { ...createEmptyCity(), blocks: [{ x: 1, z: 1, pieceId: 'empty-road', rotation: 0 } as const] };
    const handle = mountCityStage(hostEl, city, {
      onTargetCell: target, toolControls: controls, onSelectionChange: change, onSelectionConfirm: confirm,
    });
    Object.assign(controls.style, { position: 'fixed', top: '400px', left: '250px', zIndex: '50' });
    stage = handle;
    await handle.waitForReady();
    hostEl.append(controls);
    handle.setPlacementMode('roads');
    handle.setSelectionModel('2×2');
    const pieceId = 'empty-road-corner-large';
    handle.setPlacementPreview(pieceId, 0);
    const origin = { x: 0, z: 0 };
    const canvas = page.getByTestId('city-stage-canvas');
    const data = handle.element.dataset;
    const visibleReticles = () => readScene().getObjectByName('placement-grid')!.children
      .filter(({ name, visible }) => name === 'placement-hover-reticle' && visible);
    const position = projectGridCellToViewport(handle.getSnapshot(), origin);
    await canvas.hover({ position });
    expect(data.selectionState).toBe('blocked');
    expect(data.selectedCells).toBe('0,0 1,0 0,1 1,1');
    expect(data.previewGhostPieces).toBeUndefined();
    const focus = handle.element.querySelector<HTMLElement>('.selection-focus')!;
    expect(focus.hidden).toBe(false);
    expect(focus.textContent).toContain('blocked');
    expect(focus.querySelector('small')?.textContent).toMatch(/occupied/i);
    const symbol = () => focus.querySelector('.selection-focus__mark')?.getAttribute('d');
    const footprint = () => focus.querySelector('.selection-focus__outline')?.getAttribute('d');
    const anchorCorners = () => focus.querySelector('.selection-focus__anchor-corners')?.getAttribute('d');
    const interior = () => focus.querySelector('.selection-focus__interior')?.getAttribute('d');
    await expect.poll(symbol).toBeTruthy();
    const blockedSymbol = symbol();
    const blockedFootprint = footprint();
    const blockedAnchorCorners = anchorCorners();
    const flag = focus.querySelector<HTMLElement>('.selection-focus__flag')!;
    expect(blockedFootprint).toBeTruthy();
    expect(blockedAnchorCorners).toBeTruthy();
    expect(interior()).toBeTruthy();
    expect(flag.checkVisibility()).toBe(true);
    const blockedReticles = visibleReticles();
    expect(blockedReticles).toHaveLength(4);
    await canvas.click({ position });
    expect(data.selectionState).toBe('blocked');
    expect(data.selectedCells).toBe('0,0 1,0 0,1 1,1');
    expect(confirm).not.toHaveBeenCalled();
    expect(target).not.toHaveBeenCalled();
    handle.setPlacementPreview(pieceId, 90);
    expect(data.selectionState).toBe('ready');
    expect(data.selectedCells).toBe('-1,0 0,0 -1,1 0,1');

    await expect.poll(footprint).not.toBe(blockedFootprint);
    expect(footprint()).toBeTruthy();
    expect(symbol()).not.toBe(blockedSymbol);
    expect(anchorCorners()).toBe(blockedAnchorCorners);
    expect(interior()).toBeTruthy();
    expect(flag.checkVisibility()).toBe(false);
    const readySymbol = symbol();
    const readyFootprint = footprint();
    handle.setPlacementPreview(pieceId, 270);
    expect(data.selectedCells).toBe('0,-1 1,-1 0,0 1,0');
    await expect.poll(footprint).not.toBe(readyFootprint);
    expect(symbol()).toBe(readySymbol);
    expect(anchorCorners()).toBe(blockedAnchorCorners);
    const anchorBounds = focus.querySelector<SVGPathElement>('.selection-focus__anchor-corners')!.getBBox();
    const symbolBounds = focus.querySelector<SVGPathElement>('.selection-focus__mark')!.getBBox();
    expect(getComputedStyle(focus.querySelector('.selection-focus__mark')!).stroke).toBe('none');
    expect(symbolBounds.width / anchorBounds.width).toBeGreaterThan(0.35);
    expect(symbolBounds.x + symbolBounds.width / 2).toBeLessThan(anchorBounds.x + anchorBounds.width / 2);
    expect(symbolBounds.y + symbolBounds.height / 2).toBeGreaterThan(anchorBounds.y + anchorBounds.height / 2);

    handle.setPlacementPreview(pieceId, 90);
    const rotated = {
      anchor: origin, cells: [{ x: -1, z: 0 }, origin, { x: -1, z: 1 }, { x: 0, z: 1 }],
    };
    expect(change).toHaveBeenLastCalledWith(rotated);
    controls.onclick = () => handle.setRoadHeight(4, 0);
    await page.getByRole('button', { name: 'Raise deck' }).click();
    expect(data.hoveredCell).toBe('0,0');
    expect(data.selectedCells).toBe('-1,0 0,0 -1,1 0,1');
    const candidate = { ...origin, pieceId, rotation: 90, elevation: 4 };
    await expect.poll(() => JSON.parse(data.previewGhostPieces ?? '[]')).toEqual([candidate]);
    expect(target).not.toHaveBeenCalled();
    await canvas.click({ position: projectGridCellToViewport(handle.getSnapshot(), origin, GRID_CELL_SIZE, 4 * HEIGHT_STEP) });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(rotated);
    expect(target).toHaveBeenCalledExactlyOnceWith(origin, { kind: 'place', plan: { candidate } });
    await page.getByRole('button', { name: 'Raise deck' }).hover();
    const outside = document.createElement('button');
    outside.textContent = 'Outside tool controls';
    Object.assign(outside.style, { position: 'fixed', top: '400px', left: '20px', zIndex: '50' });
    hostEl.append(outside);
    await page.getByRole('button', { name: 'Outside tool controls' }).hover();
    expect(change).toHaveBeenLastCalledWith(null);
    expect(focus.hidden).toBe(true);
    expect(data.selectedCells).toBeUndefined();
    expect(data.selectionState).toBeUndefined();
    expect(data.previewGhostPieces).toBeUndefined();
  });

  it('previews Sand on a slope, ignores a returning mouse drag and confirms only the clicked cell', async () => {
    const readScene = observeStageScene();
    const target = vi.fn();
    const confirm = vi.fn();
    const origin = { x: 0, z: 0 };
    const corners = { northwest: 0, southwest: 0, northeast: 1, southeast: 1 };
    const city = { ...createEmptyCity(), terrain: [{ ...origin, corners, paint: 'grass' as const }] };
    const handle = mountCityStage(hostEl, city, { onTargetCell: target, onSelectionConfirm: confirm });
    stage = handle;
    await handle.waitForReady();
    handle.setPlacementMode('paint');
    handle.setPaintTool('grass');
    const canvas = page.getByTestId('city-stage-canvas');
    const snapshot = handle.getSnapshot();
    const position = projectGridCellToViewport(snapshot, origin, GRID_CELL_SIZE, HEIGHT_STEP / 2);
    const data = handle.element.dataset;
    await canvas.hover({ position });
    expect(data.selectionState).toBe('unchanged');
    const flag = handle.element.querySelector<HTMLElement>('.selection-focus__flag')!;
    expect(flag.checkVisibility()).toBe(true);
    expect(flag.textContent).toContain('Already painted grass');
    expect(readScene().getObjectByName('paint-preview')).toBeUndefined();
    await canvas.click({ position });
    expect(data.selectionState).toBe('unchanged');
    expect(data.selectedCells).toBe('0,0');
    expect(confirm).not.toHaveBeenCalled();
    expect(target).not.toHaveBeenCalled();

    handle.setPaintTool('sand');
    await canvas.hover({ position });
    expect(data.selectionState).toBe('ready');
    expect(data.selectedCells).toBe('0,0');
    const preview = readScene().getObjectByName('paint-preview')!;
    const profile = createHeightProfile(city);
    for (const x of [-0.25, 0.25]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 5, 0), new THREE.Vector3(0, -1, 0));
      expect(ray.intersectObject(preview)[0]?.point.y).toBeCloseTo(profile.terrainOffset(x, 0), 5);
    }
    await userEvent.pointer({ target: canvas, coords: position, keys: '[MouseLeft>]' });
    expect(target).not.toHaveBeenCalled();
    await userEvent.pointer({ target: canvas, coords: projectGridCellToViewport(snapshot, { x: 2, z: 0 }) });
    await userEvent.pointer({ target: canvas, coords: position });
    await userEvent.pointer('[/MouseLeft]');
    expect(target).not.toHaveBeenCalled();
    await canvas.click({ position });
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ anchor: origin, cells: [origin] });
    expect(target).toHaveBeenCalledExactlyOnceWith(origin);
  });

  it.each(['pointercancel', 'lostpointercapture'])('cancels Erase on %s without deleting a piece', async (interruption) => {
    const blocks = [-1, 0, 1].map((x) => ({ x, z: 0, pieceId: 'pavement-road', rotation: 0 }) as const);
    const target = vi.fn();
    const handle = mountCityStage(hostEl, { ...createEmptyCity(), blocks }, { onTargetCell: target });
    stage = handle;
    await handle.waitForReady();
    handle.setPlacementMode('erase');
    const snapshot = handle.getSnapshot();
    const origin = { x: 0, z: 0 };
    sendPaintPointer(handle, snapshot, 'pointerdown', origin);
    sendPaintPointer(handle, snapshot, interruption, origin);
    sendPaintPointer(handle, snapshot, 'pointerup', origin);
    expect(target).not.toHaveBeenCalled();
    sendPaintPointer(handle, snapshot, 'pointerdown', origin);
    sendPaintPointer(handle, snapshot, 'pointermove', { x: 1, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: 1, z: 0 });
    expect(target).not.toHaveBeenCalled();
    await page.getByTestId('city-stage-canvas').click({ position: projectGridCellToViewport(snapshot, origin) });
    expect(target).toHaveBeenCalledExactlyOnceWith(origin, { kind: 'erase', target: blocks[1] });
  });

  it('places an uncached piece once and ignores clicks while the city is loading', async () => {
    let city = createEmptyCity();
    const actions: string[] = [];
    const updates: Promise<void>[] = [];
    stage = mountCityStage(hostEl, city, {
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
    sendPaintPointer(handle, snapshot, 'pointerup', { x: -2, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerdown', { x: 2, z: 0 });
    sendPaintPointer(handle, snapshot, 'pointerup', { x: 2, z: 0 });

    expect(actions).toEqual(['-2']);
    expect(handle.element.dataset.stageBusy).toBe('true');
    release();
    await updates[0];
    await vi.waitFor(() => {
      expect(actions).toEqual(['-2']);
      expect(handle.getSnapshot().renderedBlockCount).toBe(1);
      expect(handle.element.dataset.stageBusy).toBe('false');
    });
  });

  it('preserves starter city markers while extending perimeter roads and blocks off-grid, occupied, 3D-occluded, and DOM-occluded clicks', { tags: ['smoke'] }, async () => {
    const targeted: GridCoord[] = [];
    const starter = createStarterCity();

    stage = mountCityStage(hostEl, starter, {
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

    // 3. DOM surface occlusion: a floating toolbar over a free perimeter cell
    // must prevent Stage from treating clicks there as placements.
    const freeEast = { x: 6, z: 2 };
    const behindEast = { x: 6, z: 1 };
    const freeEastPt = projectGridCellToViewport(snapBefore, freeEast);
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

    await canvasLocator.click({ position: freeEastPt });
    expect(targeted).toEqual([freeEast]);

    // Add a tall perimeter block and verify all starter markers remain intact.
    const extendedStarter: CityDefinition = {
      ...starter,
      blocks: [
        ...starter.blocks,
        { ...freeEast, pieceId: 'terrain-sand-block', rotation: 0 },
      ],
    };
    await stage.updateCity(extendedStarter);

    const snapAfterExtend = stage.getSnapshot();
    expect(snapAfterExtend.renderedBlockCount).toBe(extendedStarter.blocks.length);
    expect(snapAfterExtend.renderedMarkerCount).toBe(7);
    expect(page.getByTestId('stage-marker').elements()).toHaveLength(7);

    // 4. The near ground behind the block is occluded, but the center of that free tile is visible.
    const occludedBehindBuildingPt = projectWorldPointToViewport(snapAfterExtend, {
      ...behindEast,
      y: 0,
      z: behindEast.z + 0.22,
    });
    await canvasLocator.click({ position: occludedBehindBuildingPt });
    expect(targeted).toEqual([freeEast]);

    const visibleNorthCenterPt = projectGridCellToViewport(snapAfterExtend, behindEast);
    await canvasLocator.click({ position: visibleNorthCenterPt });
    expect(targeted).toEqual([freeEast, behindEast]);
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
    const mark = handle.element.querySelector<SVGPathElement>('.selection-focus__mark')!;
    const markContains = (alongX: number, alongZ: number) => {
      const snapshot = handle.getSnapshot();
      const center = projectGridCellToViewport(snapshot, coord);
      const east = projectGridCellToViewport(snapshot, { x: coord.x + 1, z: coord.z });
      const south = projectGridCellToViewport(snapshot, { x: coord.x, z: coord.z + 1 });
      const bounds = mark.getBBox();
      return mark.isPointInFill(new DOMPoint(
        bounds.x + bounds.width / 2 + alongX * (east.x - center.x) + alongZ * (south.x - center.x),
        bounds.y + bounds.height / 2 + alongX * (east.y - center.y) + alongZ * (south.y - center.y),
      ));
    };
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
    handle.setPlacementPreview(lower.pieceId, lower.rotation);
    await canvas.click({ position: position(0) });
    expect(handle.element.dataset.selectionState).toBe('unchanged');
    expect(handle.element.dataset.previewGhostVisible).toBe('false');
    expect(target).not.toHaveBeenCalled();
    handle.setPlacementPreview(lower.pieceId, 270);
    await canvas.hover({ position: position(0) });
    await expect.element(pill).toMatchTextContent(/Click to replace/);
    // The placement mark reaches along a tile axis, with a gap on its diagonal.
    await expect.poll(() => markContains(0.22, 0)).toBe(true);
    expect(markContains(0.22, 0.22)).toBe(false);
    expect(handle.element.dataset.previewGhostPos).toBe('0,0,0');
    await canvas.click({ position: position(0) });
    expect(target).toHaveBeenLastCalledWith(coord, {
      kind: 'place', plan: { candidate: { ...lower, rotation: 270 }, target: lower },
    });

    handle.setPlacementMode('erase');
    await canvas.hover({ position: position(0) });
    // The erase mark crosses the tile diagonally and leaves the axis clear.
    await expect.poll(() => markContains(0.22, 0.22)).toBe(true);
    expect(markContains(0.22, 0)).toBe(false);
    await canvas.click({ position: position(0) });
    expect(target).toHaveBeenLastCalledWith(coord, { kind: 'erase', target: lower });
    await canvas.click({ position: position(0), button: 'right' });
    expect(erase).toHaveBeenLastCalledWith(coord, lower);
    handle.setRoadHeight(4, 0);
    expect(fascia.material).toBe(opaque);
    await canvas.click({ position: position(4), button: 'right' });
    expect(erase).toHaveBeenLastCalledWith(coord, upper);
  });

  it('keeps a crossing selected until the marker tool has a road deck', async () => {
    const origin = { x: 0, z: 0 };
    const lower = { ...origin, pieceId: 'pavement-road', rotation: 90, elevation: 3 } as const;
    const upper = { ...lower, rotation: 0, elevation: 7 } as const;
    const target = vi.fn();
    const confirm = vi.fn();
    const city = { ...createEmptyCity(), blocks: [lower, upper] };
    const handle = mountCityStage(hostEl, city, { onTargetCell: target, onSelectionConfirm: confirm });
    stage = handle;
    await handle.waitForReady();
    handle.setPlacementMode('marker');
    handle.setMarkerPlacementType('route-checkpoint');
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const data = handle.element.dataset;
    const position = (step: number) => projectWorldPointToViewport(handle.getSnapshot(), {
      ...origin, y: step * HEIGHT_STEP + ROAD_SURFACE_Y,
    });

    await canvas.hover({ position: position(upper.elevation) });
    expect(data.selectedCells).toBe('0,0');
    expect(data.selectionState).toBe('incomplete');
    await expect.element(pill).toMatchTextContent(/Choose a road height/);
    const flag = handle.element.querySelector<HTMLElement>('.selection-focus__flag')!;
    expect(flag.checkVisibility()).toBe(true);
    expect(flag.textContent).toContain('Choose a road height');
    await canvas.click({ position: position(upper.elevation) });
    expect(data.selectedCells).toBe('0,0');
    expect(data.selectionState).toBe('incomplete');
    expect(confirm).not.toHaveBeenCalled();
    expect(target).not.toHaveBeenCalled();

    handle.setRoadHeight(lower.elevation, 0);
    expect(data.selectedCells).toBe('0,0');
    expect(data.selectionState).toBe('ready');
    expect(target).not.toHaveBeenCalled();
    await canvas.click({ position: position(lower.elevation) });
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ anchor: origin, cells: [origin] });
    expect(target).toHaveBeenCalledExactlyOnceWith({ ...origin, elevation: lower.elevation });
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

  it('draws each proposed road with its finished materials and restores the replaced road on exit', async () => {
    const readScene = observeStageScene();
    const commit = vi.fn();
    const origin = { x: 0, z: 0 };
    const extension = { x: 1, z: 0 };
    const elevation = 4;
    stage = mountCityStage(hostEl, {
      ...createEmptyCity(),
      blocks: [{ ...origin, elevation, pieceId: 'empty-road', rotation: 0 }],
    }, { onTargetCell: commit });
    await stage.waitForReady();
    stage.setPlacementMode('roads');
    stage.setPlacementPreview('empty-road', 0);
    stage.setRoadHeight(elevation, 0);

    const scene = readScene();
    const preview = scene.getObjectByName('placement-preview')!;
    const originalRoad = scene.getObjectByName('block-empty-road-0-0')!;
    const originalDraw = vi.fn();
    originalRoad.traverse(part => {
      if (part instanceof THREE.Mesh) part.onBeforeRender = originalDraw;
    });
    const rect = stage.canvas.getBoundingClientRect();
    const point = projectWorldPointToViewport(stage.getSnapshot(), { ...extension, y: elevation * HEIGHT_STEP });
    const atExtension = { clientX: rect.left + point.x, clientY: rect.top + point.y, bubbles: true };

    stage.canvas.dispatchEvent(new PointerEvent('pointermove', atExtension));
    await expect.poll(() => stage?.element.dataset.previewGhostVisible, { timeout: 5000 }).toBe('true');
    const ghosts = JSON.parse(stage.element.dataset.previewGhostPieces!) as PlacedRoadBlock[];
    expect(ghosts).toEqual([
      expect.objectContaining({ ...extension, elevation, pieceId: 'empty-road-end' }),
      expect.objectContaining({ ...origin, elevation, pieceId: 'empty-road-end' }),
    ]);
    expect(preview.children).toHaveLength(2);
    await expect.element(page.getByTestId('stage-placement-pill')).toMatchTextContent(/Updates 1 adjoining road/);
    for (const ghost of preview.children) {
      expect(ghost.position.y).toBeCloseTo(elevation * HEIGHT_STEP);
      const surfaces = celSurfaces(ghost);
      expect(surfaces.length).toBeGreaterThan(0);
      expect(surfaces.some(({ material }) => !material.transparent && material.opacity === 1)).toBe(true);
    }

    originalDraw.mockClear();
    stage.resize();
    expect(originalDraw).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    stage.canvas.dispatchEvent(new PointerEvent('pointerleave'));
    expect(preview.children).toHaveLength(0);
    expect(stage.element.dataset.previewGhostPieces).toBeUndefined();
    expect(originalDraw).toHaveBeenCalled();

    stage.canvas.dispatchEvent(new PointerEvent('pointermove', atExtension));
    stage.canvas.dispatchEvent(new MouseEvent('click', atExtension));
    expect(commit).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledWith(extension, {
      kind: 'place',
      plan: { candidate: ghosts[0], neighbours: [{ target: originalRoad.userData.block, candidate: ghosts[1] }] },
    });
  });

  it('shows a finished sweeping road through its proposed hillside cut and restores the hill on exit', async () => {
    const readScene = observeStageScene();
    const commit = vi.fn();
    const origin = { x: 0, z: 0 };
    const corner = { ...origin, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
    stage = mountCityStage(hostEl, {
      ...createEmptyCity(),
      terrain: [{
        x: 1, z: 0, corners: { northwest: 4, northeast: 4, southwest: 4, southeast: 4 }, paint: 'pavement',
      }],
    }, { onTargetCell: commit });
    await stage.waitForReady();
    stage.setPlacementMode('roads');
    stage.setPlacementPreview(corner.pieceId, corner.rotation);
    const snapshot = stage.getSnapshot();
    sendPaintPointer(stage, snapshot, 'pointermove', origin, { buttons: 0 });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible, { timeout: 5000 }).toBe('true');

    const scene = readScene();
    const terrain = scene.getObjectByName('city-terrain')!;
    const proposedCut = scene.getObjectByName('road-placement-terrain-preview');
    expect(proposedCut).toBeDefined();
    const hill = terrain.children.filter(part => part instanceof THREE.Mesh);
    expect(hill.length).toBeGreaterThan(0);
    expect(hill.every(part => !part.visible)).toBe(true);

    sendPaintPointer(stage, snapshot, 'pointerdown', origin);
    sendPaintPointer(stage, snapshot, 'pointerup', origin);
    expect(commit).toHaveBeenCalledExactlyOnceWith(origin, { kind: 'place', plan: { candidate: corner } });
    expect(scene.getObjectByName('road-placement-terrain-preview')).toBe(proposedCut);
    stage.canvas.dispatchEvent(new PointerEvent('pointerleave'));
    expect(scene.getObjectByName('road-placement-terrain-preview')).toBeUndefined();
    expect(hill.every(part => part.visible)).toBe(true);
  });

  it.each([
    { pieceId: 'pavement-road-roundabout-assembled-grid', rotation: 90 },
    { pieceId: 'pavement-road-roundabout-assembled-grid-three', rotation: 180 },
  ] as const)('picks the roundabout overhang owner and reserves empty tiles for $pieceId', async (piece) => {
    const roundabout = { x: 0, z: 0, ...piece };
    const city = { ...createEmptyCity(), blocks: [roundabout] };
    const target = vi.fn<(coord: GridCoord, edit?: CityStageBlockEdit) => void>();
    const erase = vi.fn<(coord: GridCoord, target: PlacedRoadBlock) => void>();
    const confirm = vi.fn();
    stage = mountCityStage(hostEl, city, { onTargetCell: target, onEraseCell: erase, onSelectionConfirm: confirm });
    await stage.waitForReady();
    const canvas = page.getByTestId('city-stage-canvas');
    const position = (x: number, y: number, z: number) => projectWorldPointToViewport(stage!.getSnapshot(), { x, y, z });
    const overhang = () => position(0.61, CURB_SURFACE_Y, 0.61);
    const empty = () => position(1, 0, 0);
    const data = stage.element.dataset;

    stage.setPlacementMode('erase');
    await canvas.hover({ position: empty() });
    expect(data.selectionState).toBe('unchanged');
    await canvas.click({ position: empty() });
    await canvas.click({ position: empty(), button: 'right' });
    expect(data.selectedCells).toBe('1,0');
    expect(data.selectionState).toBe('unchanged');
    expect(target).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    await canvas.hover({ position: overhang() });
    expect(data.selectionState).toBe('ready');
    await canvas.click({ position: overhang() });
    await canvas.click({ position: overhang(), button: 'right' });
    expect(target).toHaveBeenLastCalledWith({ x: 0, z: 0 }, { kind: 'erase', target: roundabout });
    expect(erase).toHaveBeenCalledExactlyOnceWith({ x: 0, z: 0 }, roundabout);

    stage.setPlacementMode('piece');
    stage.setPlacementPreview('empty-road-small', 0);
    target.mockClear();
    await canvas.hover({ position: empty() });
    await canvas.click({ position: empty() });
    expect(target).not.toHaveBeenCalled();

    stage.setPlacementPreview('empty-road-end', 0);
    await canvas.hover({ position: empty() });
    await expect.poll(() => stage?.element.dataset.previewGhostVisible).toBe('true');
    await canvas.click({ position: empty() });
    expect(target).toHaveBeenLastCalledWith({ x: 1, z: 0 }, {
      kind: 'place', plan: { candidate: { x: 1, z: 0, pieceId: 'empty-road-end', rotation: 0 } },
    });
    stage.setPlacementPreview('empty-road-small', 0);
    await canvas.click({ position: overhang() });
    expect(target).toHaveBeenLastCalledWith({ x: 0, z: 0 }, {
      kind: 'place', plan: { candidate: { x: 0, z: 0, pieceId: 'empty-road-small', rotation: 0 }, target: roundabout },
    });
  });

  it('draws a translucent GLB ghost, survives preview load failure, and disposes loaded textures', async () => {
    const originalLoadAsync = GLTFLoader.prototype.loadAsync;
    const targeted: GridCoord[] = [];
    const emptyCity = createEmptyCity('ghost-city', 'Ghost Preview Harbor');
    const getScene = observeStageScene();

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

    const countCanopyPixels = (worldPt: { x: number; y: number; z: number }): number => {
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
      let warmOrangePixels = 0;
      for (let i = 0; i < buf.length; i += 4) {
        const r = buf[i] ?? 0;
        const g = buf[i + 1] ?? 0;
        const b = buf[i + 2] ?? 0;
        if (r > 180 && g > 105 && b < 135 && r - b > 65) {
          warmOrangePixels += 1;
        }
      }
      return warmOrangePixels;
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
    const canopy = { x: 0, y: 0.65, z: 0 };
    const baselineCanopyPixels = countCanopyPixels(canopy);

    // Select Nature Kit 'tree-oak-fall' at 270 deg: ghost must load, apply groundOffsetY = 0.05, and render translucent orange canopy.
    stage.setPlacementPreview('tree-oak-fall', 270);
    await expect
      .poll(() => stage?.element.dataset.previewGhostVisible, { timeout: 4000 })
      .toBe('true');

    const ghost = getScene().getObjectByName('placement-ghost-tree-oak-fall')!;
    expect(ghost.position.toArray()).toEqual([0, 0.05, 0]);
    expect(ghost.rotation.y).toBeCloseTo((-3 * Math.PI) / 2);
    const surfaces = celSurfaces(ghost);
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces.every(({ material }) => material.transparent && material.opacity < 1)).toBe(true);
    expect(countCanopyPixels(canopy)).toBeGreaterThan(baselineCanopyPixels + 10);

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
      const roadGhost = getScene().getObjectByName('placement-ghost-pavement-road')!;
      stage.setPlacementPreview('pavement-road', 180);
      expect(roadGhost.rotation.y).toBeCloseTo(-Math.PI);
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
    stage = mountCityStage(hostEl, city, { onTargetCell: target });
    await stage.waitForReady();
    stage.setPlacementMode('piece');
    const loadGlb = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
    const style = 'building-shopfront';
    const getGhost = () => getStageScene().getObjectByName(`placement-ghost-${style}`);
    const canvas = page.getByTestId('city-stage-canvas');
    const origin = { x: 0, z: 0 };
    const neighbor = { x: 1, z: 0 };
    const hover = (coord: GridCoord) => sendPaintPointer(stage!, stage!.getSnapshot(), 'pointermove', coord, { buttons: 0 });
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
    hover(origin);
    const firstGhost = getGhost()!;
    const firstDisposal = watchDisposal(firstGhost);
    expect(stage.element.dataset.previewGhostPos).toBe('0,0,0');
    expect(celSurfaces(firstGhost).every((mesh) =>
      mesh.material.transparent && mesh.material.opacity === GHOST_PREVIEW_OPACITY && !mesh.castShadow,
    )).toBe(true);
    stage.setPlacementPreview(style, 90);
    expect(getGhost()).toBe(firstGhost);
    expect(firstGhost.rotation.y).toBe(-Math.PI / 2);
    expect(firstDisposal.geometry).not.toHaveBeenCalled();
    expect(firstDisposal.bake).not.toHaveBeenCalled();

    hover(neighbor);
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

    hover(neighbor);
    const anotherCityAppearance = buildingAppearance(getGhost()!);
    expect(anotherCityAppearance).not.toEqual(neighborAppearance); // Same cell and rotation, different city.
    const modeDisposal = watchDisposal(getGhost()!);
    stage.setPlacementMode('erase');
    expect(getGhost()).toBeUndefined();
    expect(modeDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(modeDisposal.material).toHaveBeenCalledTimes(1);
    expect(modeDisposal.bake).toHaveBeenCalledOnce();

    stage.setPlacementMode('piece');
    hover(origin);
    const teardownDisposal = watchDisposal(getGhost()!);
    expect(loadGlb).not.toHaveBeenCalled();
    const gl = stage.canvas.getContext('webgl2')!;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    stage.dispose();
    expect(teardownDisposal.geometry).toHaveBeenCalledTimes(1);
    expect(teardownDisposal.material).toHaveBeenCalledTimes(1);
    expect(teardownDisposal.bake).toHaveBeenCalledOnce();
  });

});
