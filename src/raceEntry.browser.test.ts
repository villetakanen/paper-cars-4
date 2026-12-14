import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  STARTER_CITY,
  STARTER_CITY_ID,
  openCityLibrary,
} from './city/index.js';

let root: HTMLElement;
let app: AppController | undefined;

beforeEach(() => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  app?.dispose();
  app = undefined;
  root.remove();
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  vi.restoreAllMocks();
});

function seedCourse(ready: boolean): void {
  const library = openCityLibrary(localStorage);
  library.create('custom', 'Canal Course');
  const x = 12;
  for (const z of [4, 5, 6, 7]) library.placeRoadBlock('custom', 'grass-road', { x, z });
  library.placeMarker('custom', 'start-finish', { x, z: 6 });
  // Place the farther checkpoint first, so the cars have to come back for number 2.
  library.placeMarker('custom', 'route-checkpoint', { x, z: 4 });
  library.placeMarker('custom', 'route-checkpoint', { x, z: 5 });
  if (ready) library.placeMarker('custom', 'repair-slot', { x, z: 7 });
}

async function openBuilder(): Promise<void> {
  await page.getByRole('button', { name: 'Open City Builder' }).click();
  await app!.getStage()!.waitForReady();
}

async function openCustom(): Promise<void> {
  await page.getByLabelText('Saved cities').selectOptions('Canal Course');
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-city-id', 'custom');
}

function key(type: 'keydown' | 'keyup', code: string): void {
  window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }));
}

test('clean launch starts the actual starter race and can then open the unsaved starter for editing', async () => {
  app = mountApp(root);
  await page.getByRole('button', { name: 'Race starter city' }).click();
  await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
  await expect.element(page.getByText('Next: checkpoint 1 of 4').first()).toBeVisible();
  await expect.poll(() => root.querySelector('[data-mode2-state="playing"]') !== null, { timeout: 7500 }).toBe(true);
  expect(app.getView()).toBe('race');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
  await page.getByRole('button', { name: 'Leave race' }).click();
  await openBuilder();
  expect(app.getStage()!.getSnapshot().blocks).toHaveLength(49);
  expect(app.getActiveCity()).toEqual(STARTER_CITY);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
});

test('races the reopened custom layout in its authored checkpoint order and returns to it', { timeout: 20_000 }, async () => {
  seedCourse(true);
  const saved = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
  app = mountApp(root);
  await openBuilder();
  await openCustom();
  const board = app.getActiveCity();
  expect(board?.blocks.map(({ x, z }) => [x, z])).toEqual([[12, 4], [12, 5], [12, 6], [12, 7]]);
  const loads = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
  await page.getByRole('button', { name: 'Race this city' }).click();
  await expect.poll(() => root.querySelector('[data-mode2-state="playing"]') !== null, { timeout: 7500 }).toBe(true);
  await expect.element(page.getByRole('heading', { name: 'Canal Course' })).toBeVisible();
  expect(loads.mock.calls.map(([url]) => url)).toEqual([expect.stringMatching(/\/grass-road\.glb$/)]);
  const p1 = page.getByRole('region', { name: 'Player 1 view' });
  const p2 = page.getByRole('region', { name: 'Player 2 view' });
  await expect.element(p1.getByText('Next: checkpoint 1 of 2', { exact: true })).toBeVisible();
  key('keydown', 'KeyW');
  await expect.element(p1.getByText('Next: checkpoint 2 of 2', { exact: true }), { timeout: 5000 }).toBeVisible();
  await expect.element(p2.getByText('Next: checkpoint 1 of 2', { exact: true })).toBeVisible();
  key('keyup', 'KeyW');
  key('keydown', 'KeyS');
  await expect.element(page.getByRole('status'), { timeout: 5000 }).toHaveTextContent('Player 1 wins');
  key('keyup', 'KeyS');
  await page.getByRole('button', { name: 'Leave race' }).click();
  await expect.element(page.getByTestId('city-name')).toHaveTextContent('Canal Course');
  await app.getStage()!.waitForReady();
  expect(app.getActiveCity()).toEqual(board);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test('a draft and an edited unready starter cannot start or fall back to another race', async () => {
  seedCourse(false);
  const stored = JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!);
  stored.cities = stored.cities.map((city: typeof STARTER_CITY) => city.id === STARTER_CITY_ID
    ? { ...city, markers: { ...city.markers, repairSlots: [] } } : city);
  const saved = JSON.stringify(stored);
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, saved);
  app = mountApp(root);
  await page.getByRole('button', { name: 'Race starter city' }).click();
  expect(page.getByRole('alert').element().textContent).toMatch(/Paper Harbor Commons.*Repair slot/);
  expect(app.getView()).toBe('entry');
  await openBuilder();
  await openCustom();
  const draft = app.getActiveCity();
  await page.getByRole('button', { name: 'Race this city' }).click();
  expect(page.getByTestId('builder-error').element().textContent).toMatch(/Canal Course.*Repair slot/);
  expect(app.getView()).toBe('city-builder');
  expect(app.getActiveCity()).toEqual(draft);
  expect(root.querySelector('[data-mode2-state]')).toBeNull();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});
