import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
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

function menuButton(name: '1 Player' | '2 Player' | 'City Builder') {
  return page.getByRole('button', { name, exact: true });
}

const startButton = () => page.getByRole('button', { name: 'Start race', exact: true });
const leaveButton = () => page.getByRole('button', { name: 'Leave race', exact: true });

async function startFromGarage(): Promise<void> {
  await expect.element(startButton()).toBeVisible();
  expect(root.querySelector('[data-mode2-state="playing"]')).toBeNull();
  await startButton().click();
  await expect.poll(() => root.querySelector('[data-mode2-state="playing"]') !== null, { timeout: 7500 }).toBe(true);
}

async function backToMenu(): Promise<void> {
  await page.getByRole('button', { name: 'Back to menu', exact: true }).click();
  await expect.element(menuButton('City Builder')).toHaveFocus();
  expect(app!.getStage()).toBeNull();
  expect(root.querySelector('canvas')).toBeNull();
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

  await menuButton('2 Player').click();
  await startFromGarage();
  await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
  await expect.element(page.getByRole('region', { name: 'Player 2 view' })).toBeVisible();
  await expect.element(page.getByText('Next: checkpoint 1 of 4').first()).toBeVisible();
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

test('1 Player starts a solo Time Trial on the clean starter and returns without creating a save', async () => {
  app = mountApp(root);
  await menuButton('1 Player').click();
  await expect.element(page.getByRole('heading', { name: STARTER_CITY.name })).toBeVisible();
  const jeep = page.getByRole('radio', { name: 'Jeep', exact: true });
  await expect.element(jeep).toBeInTheDocument();
  await userEvent.click(jeep.element().closest('label')!);
  await expect.element(jeep).toBeChecked();
  await startFromGarage();
  await expect.element(page.getByText('Next: checkpoint 1 of 4', { exact: true })).toBeVisible();
  await expect.element(page.getByRole('region', { name: 'Player 2 view' })).not.toBeInTheDocument();
  expect(app.getView()).toBe('race');
  await leaveButton().click();
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
});

test.each(['1 Player', '2 Player'] as const)('held Enter on Leave race does not relaunch %s', async (name) => {
  app = mountApp(root);
  const launch = menuButton(name);
  (launch.element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.element(startButton()).toBeVisible();

  (leaveButton().element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(launch).toHaveFocus();
  expect(app.getView()).toBe('entry');
  await expect.element(startButton()).not.toBeInTheDocument();

  await userEvent.keyboard('{Enter}');
  await expect.element(startButton()).toBeVisible();
});

test('1 Player uses the latest saved snapshot of the last city opened in this session', { timeout: 20_000 }, async () => {
  seedCourse(true);
  app = mountApp(root);
  await openBuilder();
  await openCustom();
  await backToMenu();

  // Saved edits made while the menu is open must be part of the course, not a cached Builder snapshot.
  const library = openCityLibrary(localStorage);
  library.placeRoadBlock('custom', 'grass-road', { x: 12, z: 8 });
  library.placeMarker('custom', 'route-checkpoint', { x: 12, z: 8 });
  const saved = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);

  await menuButton('2 Player').click();
  await expect.element(page.getByRole('heading', { name: STARTER_CITY.name })).toBeVisible();
  await expect.element(startButton()).toBeVisible();
  await leaveButton().click();
  await expect.element(menuButton('2 Player')).toHaveFocus();

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('heading', { name: 'Canal Course' })).toBeVisible();
  await startFromGarage();
  await expect.element(page.getByText('Next: checkpoint 1 of 3', { exact: true })).toBeVisible();
  await leaveButton().click();
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  app.dispose();
  app = mountApp(root);
  await menuButton('1 Player').click();
  await expect.element(page.getByRole('heading', { name: STARTER_CITY.name })).toBeVisible();
  await leaveButton().click();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test('1 Player reports unreadable storage without starting a race or writing data', async () => {
  const getItem = vi.fn(() => { throw new Error('Storage access blocked'); });
  const setItem = vi.fn();
  app = mountApp(root, { storage: { getItem, setItem } });

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Storage access blocked/);
  await expect.element(menuButton('2 Player')).toBeEnabled();
  expect(app.getView()).toBe('entry');
  expect(setItem).not.toHaveBeenCalled();
});

test('1 Player does not fall back when the last opened city is missing from saves', async () => {
  seedCourse(true);
  app = mountApp(root);
  await openBuilder();
  await openCustom();
  await backToMenu();
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/no longer available/);
  await expect.element(startButton()).not.toBeInTheDocument();
  expect(app.getView()).toBe('entry');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
});

test('passes the supplied storage to Time Trial without writing during car selection or cancellation', async () => {
  const storage: CityLibraryStorage = {
    getItem: vi.fn((key: string) => key === CITY_LIBRARY_STORAGE_KEY ? null : '40'),
    setItem: vi.fn(),
  };
  app = mountApp(root, { storage });
  await menuButton('1 Player').click();
  await expect.element(startButton()).toBeVisible();
  await expect.element(page.getByText('Local best: 0:40.00', { exact: true })).toBeVisible();
  await leaveButton().click();
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(storage.setItem).not.toHaveBeenCalled();
});

test('2 Player and City Builder preserve saved edits to the starter city', async () => {
  const library = openCityLibrary(localStorage);
  library.placeRoadBlock(STARTER_CITY_ID, 'pavement-road', { x: 4, z: 0 });
  library.placeMarker(STARTER_CITY_ID, 'route-checkpoint', { x: 4, z: 0 });
  const savedStarter = library.get(STARTER_CITY_ID)!;
  const savedPayload = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);

  app = mountApp(root);
  await menuButton('2 Player').click();
  await startFromGarage();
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
  const raceCity = page.getByRole('button', { name: 'Race this city', exact: true });
  await raceCity.click();
  await expect.element(startButton()).toBeVisible();
  (leaveButton().element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(raceCity).toHaveFocus();
  await expect.element(startButton()).not.toBeInTheDocument();
  expect(app.getActiveCity()).toEqual(board);
  await app.getStage()!.waitForReady();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  const loads = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
  await userEvent.keyboard('{Enter}');
  await startFromGarage();
  await expect.element(page.getByRole('heading', { name: 'Canal Course' })).toBeVisible();
  expect(loads.mock.calls.map(([url]) => url)).toEqual([expect.stringMatching(/\/grass-road\.glb$/)]);
  const p1 = page.getByRole('region', { name: 'Player 1 view' });
  const p2 = page.getByRole('region', { name: 'Player 2 view' });
  await expect.element(p1.getByText('Next: checkpoint 1 of 2', { exact: true })).toBeVisible();
  await userEvent.keyboard('{w>}');
  await expect.element(p1.getByText('Next: checkpoint 2 of 2', { exact: true }), { timeout: 5000 }).toBeVisible();
  await expect.element(p2.getByText('Next: checkpoint 1 of 2', { exact: true })).toBeVisible();
  await userEvent.keyboard('{/w}{s>}');
  await expect.element(page.getByRole('status'), { timeout: 5000 }).toHaveTextContent('Player 1 wins');
  await userEvent.keyboard('{/s}');
  await leaveButton().click();
  await expect.element(raceCity).toHaveFocus();
  await expect.element(page.getByTestId('city-name')).toHaveTextContent('Canal Course');
  await app.getStage()!.waitForReady();
  expect(app.getActiveCity()).toEqual(board);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test.each(['garage', 'race'] as const)('returns to a saved city when the original is removed during %s', { timeout: 20_000 }, async (phase) => {
  seedCourse(true);
  app = mountApp(root);
  await openBuilder();
  await openCustom();
  await page.getByRole('button', { name: 'Race this city', exact: true }).click();
  await expect.element(startButton()).toBeVisible();
  if (phase === 'race') await startFromGarage();

  // Simulate another tab removing only the custom course while the builder is closed.
  const oldValue = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!;
  const stored = JSON.parse(oldValue);
  stored.cities = stored.cities.filter((city: typeof STARTER_CITY) => city.id !== 'custom');
  const newValue = JSON.stringify(stored);
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, newValue);
  window.dispatchEvent(new StorageEvent('storage', {
    key: CITY_LIBRARY_STORAGE_KEY, oldValue, newValue, storageArea: localStorage,
  }));
  const writes = vi.spyOn(Storage.prototype, 'setItem');

  await leaveButton().click();
  expect(app.getView()).toBe('city-builder');
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Canal Course.*no longer available/);
  await expect.element(page.getByTestId('city-name')).toHaveFocus();
  await expect.element(page.getByLabelText('Saved cities')).toHaveValue(STARTER_CITY_ID);
  await expect.element(page.getByRole('option', { name: 'Canal Course' })).not.toBeInTheDocument();
  await app.getStage()!.waitForReady();
  expect(app.getActiveCity()).toEqual(STARTER_CITY);
  await expect.element(page.getByRole('button', { name: 'Start / Finish', exact: true })).toBeEnabled();
  await backToMenu();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(newValue);
  expect(writes).not.toHaveBeenCalled();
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

test('1 Player rejects the last-opened draft instead of falling back to the race-ready starter', async () => {
  seedCourse(false);
  const saved = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
  app = mountApp(root);
  await openBuilder();
  await openCustom();
  await backToMenu();

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Canal Course.*Repair slot/);
  await expect.element(startButton()).not.toBeInTheDocument();
  expect(app.getView()).toBe('entry');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  await menuButton('2 Player').click();
  await expect.element(startButton()).toBeVisible();
  await leaveButton().click();
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});
