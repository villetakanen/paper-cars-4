import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  STARTER_CITY,
  STARTER_CITY_ID,
  openCityLibrary,
  type CityLibraryStorage,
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

function parseCssRgba(color: string): { r: number; g: number; b: number; a: number } {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/.exec(
    color.trim(),
  );
  if (!match) {
    throw new Error(`Unexpected computed color format: "${color}"`);
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  };
}

function expectDarkTranslucentSurface(el: Element, label: string): void {
  const style = window.getComputedStyle(el);
  const bg = parseCssRgba(style.backgroundColor);
  expect(bg.r, `${label} red channel`).toBeLessThan(45);
  expect(bg.g, `${label} green channel`).toBeLessThan(55);
  expect(bg.b, `${label} blue channel`).toBeLessThan(70);
  expect(bg.a, `${label} alpha > 0.5`).toBeGreaterThan(0.5);
  expect(bg.a, `${label} alpha < 0.92 (translucent)`).toBeLessThan(0.92);

  const fg = parseCssRgba(style.color);
  expect(fg.r, `${label} text red`).toBeGreaterThan(195);
  expect(fg.g, `${label} text green`).toBeGreaterThan(205);
  expect(fg.b, `${label} text blue`).toBeGreaterThan(215);
  expect(style.fontFamily, `${label} crisp typography`).not.toMatch(/Trebuchet MS/i);
}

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
  await page.getByRole('button', { name: 'City Builder', exact: true }).click();
  await app!.getStage()!.waitForReady();
}

async function openCustom(): Promise<void> {
  await page.getByLabelText('Saved cities').selectOptions('Canal Course');
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-city-id', 'custom');
}

function key(type: 'keydown' | 'keyup', code: string): void {
  window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }));
}

test('stacks exact 1 Player, 2 Player, and City Builder actions on a clean profile and starts starter racing and editing without saves', async () => {
  app = mountApp(root);

  const entryButtons = [...root.querySelectorAll<HTMLButtonElement>('.entry-card__actions button')];
  expect(entryButtons.map((btn) => btn.textContent)).toEqual([
    '1 Player',
    '2 Player',
    'City Builder',
  ]);

  const rects = entryButtons.map((btn) => btn.getBoundingClientRect());
  expect(rects[0]!.height).toBeGreaterThan(36);
  expect(rects[0]!.bottom).toBeLessThanOrEqual(rects[1]!.top);
  expect(rects[1]!.bottom).toBeLessThanOrEqual(rects[2]!.top);
  expect(Math.abs(rects[0]!.left - rects[1]!.left)).toBeLessThan(1);
  expect(Math.abs(rects[1]!.left - rects[2]!.left)).toBeLessThan(1);
  expect(Math.abs(rects[0]!.width - rects[1]!.width)).toBeLessThan(1);
  expect(Math.abs(rects[1]!.width - rects[2]!.width)).toBeLessThan(1);

  expectDarkTranslucentSurface(page.getByTestId('entry-card').element(), 'launch entry-card');

  await page.getByRole('button', { name: '2 Player', exact: true }).click();
  await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
  await expect.element(page.getByText('Next: checkpoint 1 of 4').first()).toBeVisible();
  await expect.poll(() => root.querySelector('[data-mode2-state="playing"]') !== null, { timeout: 7500 }).toBe(true);
  expect(app.getView()).toBe('race');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

  expectDarkTranslucentSurface(root.querySelector('.mode2__header')!, 'mode2 header');
  expectDarkTranslucentSurface(root.querySelector('.mode2__hud')!, 'mode2 player HUD');

  await page.getByRole('button', { name: 'Leave race' }).click();
  expect(app.getView()).toBe('entry');
  expect(document.activeElement).toBe(page.getByRole('button', { name: '2 Player', exact: true }).element());

  await openBuilder();
  expect(app.getStage()!.getSnapshot().blocks).toHaveLength(49);
  expect(app.getActiveCity()).toEqual(STARTER_CITY);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

  expectDarkTranslucentSurface(root.querySelector('.city-builder-header')!, 'builder header');
  expectDarkTranslucentSurface(root.querySelector('.city-builder-workbench')!, 'builder workbench');
  expectDarkTranslucentSurface(root.querySelector('.city-stage__legend')!, 'stage legend');
  await page.getByRole('button', { name: 'Start / Finish', exact: true }).click();
  expectDarkTranslucentSurface(
    root.querySelector('.city-stage__placement-pill')!,
    'stage placement pill',
  );
});

test('1 Player displays an inline accessible Time Trial is coming notice while keeping the menu usable without reading or modifying saves', async () => {
  // 1. Clean profile: zero storage side effects, accessible status notice, menu stays usable.
  app = mountApp(root);
  const onePlayerBtn = page.getByRole('button', { name: '1 Player', exact: true });
  const twoPlayerBtn = page.getByRole('button', { name: '2 Player', exact: true });
  const cityBuilderBtn = page.getByRole('button', { name: 'City Builder', exact: true });

  expect((page.getByTestId('entry-notice').element() as HTMLElement).hidden).toBe(true);
  await onePlayerBtn.click();

  const notice = page.getByRole('status');
  await expect.element(notice).toBeVisible();
  await expect.element(notice).toMatchTextContent(/Time Trial is coming/i);
  expect(onePlayerBtn.element().getAttribute('aria-describedby')).toBe(notice.element().id);
  expect((page.getByTestId('entry-alert').element() as HTMLElement).hidden).toBe(true);
  expect(app.getView()).toBe('entry');
  expect((onePlayerBtn.element() as HTMLButtonElement).disabled).toBe(false);
  expect((twoPlayerBtn.element() as HTMLButtonElement).disabled).toBe(false);
  expect((cityBuilderBtn.element() as HTMLButtonElement).disabled).toBe(false);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

  // Menu stays immediately usable after clicking 1 Player without creating a save.
  await openBuilder();
  expect(app.getView()).toBe('city-builder');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
  app.dispose();

  // 2. Populated profile: saved data remains byte-for-byte untouched.
  seedCourse(true);
  const savedSnapshot = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
  expect(savedSnapshot).not.toBeNull();

  app = mountApp(root);
  await page.getByRole('button', { name: '1 Player', exact: true }).click();
  await expect.element(page.getByRole('status')).toMatchTextContent(/Time Trial is coming/i);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(savedSnapshot);
  app.dispose();

  // 3. Throwing storage profile: 1 Player never touches storage or raises errors regardless of profile.
  const getItem = vi.fn(() => {
    throw new Error('Storage access blocked');
  });
  const setItem = vi.fn(() => {
    throw new Error('Storage write blocked');
  });
  const forbiddenStorage: CityLibraryStorage = { getItem, setItem };

  app = mountApp(root, { storage: forbiddenStorage });
  await page.getByRole('button', { name: '1 Player', exact: true }).click();
  await expect.element(page.getByRole('status')).toMatchTextContent(/Time Trial is coming/i);
  expect((page.getByTestId('entry-alert').element() as HTMLElement).hidden).toBe(true);
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
});

test('2 Player and City Builder preserve saved edits to the starter city', async () => {
  const library = openCityLibrary(localStorage);
  library.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: 4, z: 0 });
  library.placeMarker(STARTER_CITY_ID, 'route-checkpoint', { x: 4, z: 0 });
  const savedStarter = library.get(STARTER_CITY_ID)!;
  const savedPayload = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);

  app = mountApp(root);
  await page.getByRole('button', { name: '2 Player', exact: true }).click();
  await expect.poll(() => root.querySelector('[data-mode2-state="playing"]') !== null, { timeout: 7500 }).toBe(true);
  await expect.element(page.getByText('Next: checkpoint 1 of 5').first()).toBeVisible();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(savedPayload);

  await page.getByRole('button', { name: 'Leave race' }).click();
  await openBuilder();
  expect(app.getActiveCity()).toEqual(savedStarter);
  expect(app.getStage()!.getSnapshot().blocks).toHaveLength(50);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(savedPayload);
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
  await page.getByRole('button', { name: '2 Player', exact: true }).click();
  expect(page.getByRole('alert').element().textContent).toMatch(/Paper Harbor Commons.*Repair slot/);
  expect(app.getView()).toBe('entry');

  // Selecting 1 Player clears the stale race-entry alert, shows the Time Trial notice, and preserves saved data.
  await page.getByRole('button', { name: '1 Player', exact: true }).click();
  expect((page.getByTestId('entry-alert').element() as HTMLElement).hidden).toBe(true);
  await expect.element(page.getByRole('status')).toMatchTextContent(/Time Trial is coming/i);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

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
