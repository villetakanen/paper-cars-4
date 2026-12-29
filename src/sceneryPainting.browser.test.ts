// @module-tag gameplay-builder

import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import { CITY_LIBRARY_FORMAT_VERSION, CITY_LIBRARY_STORAGE_KEY, GRID_CELL_SIZE, STARTER_CITY_ID,
  type CityDefinition, type GridCoord } from './city/index.js';
import { makeDistrict, warehouseSculptCell, type FixtureId } from './city/fixtures/industrial.js';
import { projectGridCellToViewport, type CityStageHandle } from './stage/index.js';

const origin = { x: 0, z: 0 };
const lot = { x: 1, z: 0 };
const adjacent = { x: 2, z: 0 };
const scenerySeed = 172;
const city: CityDefinition = {
  id: STARTER_CITY_ID,
  name: 'Scenery test',
  cellSize: GRID_CELL_SIZE,
  blocks: [{ ...origin, pieceId: 'road-straight', rotation: 0 }],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  scenerySeed,
};
const otherCity: CityDefinition = {
  ...city,
  id: 'other-city',
  name: 'Other city',
  blocks: [],
  scenery: [{ ...adjacent, use: 'industrial' }],
};

const strip = () => page.getByRole('toolbar', { name: 'Builder tool strip' });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const trigger = (name: string) => strip().getByRole('button', { name, exact: true }).first();
const canvas = () => page.getByTestId('city-stage-canvas');
const pointer = (stage: CityStageHandle, coord: GridCoord) => ({
  position: projectGridCellToViewport(stage.getSnapshot(), coord),
});

function tap(stage: CityStageHandle, coord: GridCoord): void {
  const rect = stage.canvas.getBoundingClientRect();
  const { x, y } = pointer(stage, coord).position;
  for (const type of ['pointerdown', 'pointerup']) {
    stage.canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: 'touch', pointerId: 2, isPrimary: true,
      clientX: rect.left + x, clientY: rect.top + y, buttons: type === 'pointerdown' ? 1 : 0,
    }));
  }
}

describe('Builder scenery painting', () => {
  let host: HTMLDivElement;
  let app: AppController;
  let stageScene: THREE.Scene | undefined;

  beforeEach(async () => {
    await page.viewport(1024, 600);
    localStorage.clear();
    sessionStorage.clear();
    host = document.createElement('div');
    host.id = 'app';
    document.body.append(host);
    const updateWorld = THREE.Scene.prototype.updateMatrixWorld;
    vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (this: THREE.Scene, force?: boolean) {
      if (this.getObjectByName('city-painted-scenery')) stageScene = this;
      updateWorld.call(this, force);
    });
  });

  afterEach(async () => {
    app?.dispose();
    host.remove();
    stageScene = undefined;
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    await page.viewport(1280, 800);
  });

  function open(saved: CityDefinition): Promise<CityStageHandle> {
    localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
      version: CITY_LIBRARY_FORMAT_VERSION,
      cities: [saved, otherCity],
    }));
    return reopen();
  }

  async function reopen(): Promise<CityStageHandle> {
    app = mountApp(host);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    return stage;
  }

  function savedCities(): CityDefinition[] {
    return JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities;
  }

  function visibleScenery(preview = false) {
    const root = stageScene?.getObjectByName(preview ? 'painted-scenery-preview' : 'city-painted-scenery');
    if (!root?.visible) return undefined;
    return root.children.map(({ name, position, rotation }) => [name, ...position.toArray(), rotation.y]);
  }

  it('previews and saves one scenery cell with touch, replacement, clearing and history', { timeout: 15_000 }, async () => {
    const start = { ...city, scenery: [{ ...adjacent, use: 'woodland' }] } satisfies CityDefinition;
    let stage = await open(start);
    const woodland = trigger('Woodland');
    const group = strip().getByRole('group', { name: 'Scenery' });
    const choice = (name: string) => group.getByRole('button', { name, exact: true });
    const sample = (coord: GridCoord) => pointer(stage, coord);
    const initial = visibleScenery();

    await woodland.click();
    await woodland.click();
    await expect.element(group).toBeVisible();
    expect([...group.element().querySelectorAll('button')].map(button => button.textContent))
      .toEqual(['Woodland', 'Industrial', 'Clear scenery']);
    await choice('Woodland').click();
    await expect.element(woodland).toHaveAttribute('aria-pressed', 'true');

    await canvas().hover(sample({ x: 1, z: 1 }));
    expect(stage.element.dataset.selectedCells).toBe('1,1');
    await canvas().hover(sample(lot));
    expect(stage.element.dataset.selectedCells).toBe('1,0');
    expect(visibleScenery(true)).not.toEqual(initial);
    expect(visibleScenery()).toBeUndefined();
    expect(savedCities()[0]).toEqual(start);
    await expect.element(button('Undo')).toBeDisabled();

    await canvas().click(sample(origin));
    expect(stage.element.dataset.selectionState).toBe('blocked');
    expect(stage.element.dataset.selectedCells).toBe('0,0');
    expect(visibleScenery(true)).toBeUndefined();
    expect(visibleScenery()).toEqual(initial);
    expect(savedCities()[0]).toEqual(start);
    await expect.element(button('Undo')).toBeDisabled();

    tap(stage, lot);
    const woodlandPreview = visibleScenery(true);
    expect(woodlandPreview?.some(([name]) => name === 'painted-tree')).toBe(true);
    expect(savedCities()[0]).toEqual(start);
    tap(stage, lot);
    const [painted] = savedCities();
    expect(painted).toEqual({ ...start, scenery: [{ ...lot, use: 'woodland' }, ...start.scenery] });
    expect(visibleScenery()).toEqual(woodlandPreview);

    await woodland.click();
    await choice('Industrial').click();
    await expect.element(trigger('Industrial')).toHaveAttribute('aria-pressed', 'true');
    await canvas().hover(sample(lot));
    const industrialPreview = visibleScenery(true);
    expect(industrialPreview).not.toEqual(woodlandPreview);
    await canvas().click(sample(lot));
    const [replaced] = savedCities();
    expect(replaced).toEqual({ ...start, scenery: [{ ...lot, use: 'industrial' }, ...start.scenery] });
    expect(visibleScenery()).toEqual(industrialPreview);

    await trigger('Industrial').click();
    await choice('Clear scenery').click();
    await canvas().click(sample(lot));
    expect(savedCities()[0]).toEqual(start);
    expect(visibleScenery()).toEqual(initial);
    await button('Undo').click();
    expect(savedCities()[0]).toEqual(replaced);
    await button('Undo').click();
    expect(savedCities()[0]).toEqual(painted);
    expect(visibleScenery()).toEqual(woodlandPreview);
    await button('Redo').click();
    expect(savedCities()).toEqual([replaced, otherCity]);

    app.dispose();
    stage = await reopen();
    expect(app.getActiveCity()).toEqual(replaced);
    expect(visibleScenery()).toEqual(industrialPreview);

    await button('Open Builder navigation').click();
    await button('Saved cities').click();
    const savedCity = button(otherCity.name);
    await expect.poll(() => savedCity.element().querySelector('img')?.naturalWidth ?? 0).toBeGreaterThan(0);
    await savedCity.click();
    expect(app.getActiveCity()).toEqual(otherCity);
    expect(visibleScenery()?.length).toBeGreaterThan(0);
  });

  it('previews the woodland cut by a street, restores it on undo and recovers it after erasure', { timeout: 15_000 }, async () => {
    const start = {
      ...city, scenery: [{ ...lot, use: 'woodland' }, { ...adjacent, use: 'woodland' }],
    } satisfies CityDefinition;
    const stage = await open(start);
    const initial = visibleScenery();
    expect(initial?.length).toBeGreaterThan(0);
    await trigger('Straight').click();
    await canvas().hover(pointer(stage, lot));
    await expect.poll(() => stage.element.dataset.previewGhostVisible).toBe('true');
    const roadPreview = visibleScenery(true);
    expect(roadPreview).toBeDefined();
    expect(roadPreview).not.toEqual(initial);
    expect(savedCities()[0]).toEqual(start);
    await canvas().click(pointer(stage, lot));
    expect(savedCities()[0]?.scenery).toEqual(start.scenery);
    expect(visibleScenery()).toEqual(roadPreview);
    await button('Undo').click();
    expect(savedCities()[0]).toEqual(start);
    expect(visibleScenery()).toEqual(initial);

    await button('Redo').click();
    await canvas().click({ ...pointer(stage, lot), button: 'right' });
    expect(savedCities()[0]?.scenery).toEqual(start.scenery);
    expect(savedCities()[0]?.blocks).toHaveLength(1);
    expect(visibleScenery()).toEqual(initial);
  });

  it('previews a warehouse refitted to sculpted ground and restores its full footprint on undo', { timeout: 15_000 }, async () => {
    const fixture = (id: FixtureId) => ({ ...makeDistrict(id, scenerySeed), id: city.id, name: city.name });
    const start = fixture('road-first');
    const stage = await open(start);
    const warehouses = (preview = false) => {
      const root = stageScene?.getObjectByName(preview ? 'painted-scenery-preview' : 'city-painted-scenery');
      return root?.children.filter(({ name }) => name === 'painted-warehouse')
        .map(object => new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).z) ?? [];
    };
    const initial = visibleScenery();
    expect(warehouses().some(depth => depth > GRID_CELL_SIZE)).toBe(true);

    await trigger('Rise').click();
    await canvas().hover(pointer(stage, warehouseSculptCell));
    expect(stage.element.dataset.selectionState).toBe('ready');
    const terrainPreview = visibleScenery(true);
    expect(terrainPreview).toBeDefined();
    expect(terrainPreview).not.toEqual(initial);
    expect(warehouses(true).every(depth => depth < GRID_CELL_SIZE)).toBe(true);
    expect(savedCities()[0]).toEqual(start);
    await canvas().click(pointer(stage, warehouseSculptCell));
    expect(savedCities()).toEqual([fixture('raised'), otherCity]);
    // Sculpt immediately prepares the next notch under the pointer.
    await trigger('Pavement').hover();
    expect(visibleScenery()).toEqual(terrainPreview);
    await button('Undo').click();
    expect(savedCities()).toEqual([fixture('flat'), otherCity]);
    expect(visibleScenery()).toEqual(initial);
  });
});
