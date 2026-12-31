import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  areCityDefinitionsEqual,
  type CityDefinition,
} from './city/index.js';
import { HEIGHT_STEP, createHeightProfile } from './city/profile.js';
import { CONTROL_SCHEME_KEY } from './mode2/garage.js';
import { projectGridCellToViewport } from './stage/assets.js';

let root: HTMLElement;
let app: AppController | undefined;

const bestKey = (cityId: string) => `paper-cars-4.time-trial-best:${cityId}`;
const playgroundKey = 'paper-cars-4.playground-defaults';
const soundKey = 'paper-cars-4.sound-muted';

function saveCities(cities: readonly CityDefinition[]): string {
  const raw = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities });
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, raw);
  return raw;
}

function snapshotStorage(): Record<string, string | null> {
  const snapshot: Record<string, string | null> = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key !== null) snapshot[key] = localStorage.getItem(key);
  }
  return snapshot;
}

function parseRgba(colour: string): [number, number, number, number] {
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(colour);
  if (rgb && rgb[1] && rgb[2] && rgb[3]) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  }
  throw new Error(`Unexpected CSS colour format: ${colour}`);
}

function startOnlyHillCity(id = 'test-drive-hills', name = 'Hill Sandbox'): CityDefinition {
  // Straight road heading East (+X) from (-2, 0) to (1, 0), followed by flat grassy terrain at x = 2..8.
  return {
    id,
    name,
    cellSize: GRID_CELL_SIZE,
    blocks: [-2, -1, 0, 1].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    terrain: [2, 3, 4, 5, 6, 7, 8].map((x) => ({
      x,
      z: 0,
      paint: 'grass',
      corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 },
    })),
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [],
      repairSlots: [],
    },
  };
}

function raceReadyCity(id = 'race-ready-test', name = 'Circuit Ready'): CityDefinition {
  return {
    id,
    name,
    cellSize: GRID_CELL_SIZE,
    blocks: [-1, 0, 1, 2, 3].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 1, z: 0 }],
      repairSlots: [{ x: 2, z: 0 }],
    },
  };
}

async function waitForFreeDriveReady(controller: AppController) {
  await expect.poll(() => controller.getMode2?.() ?? null, { timeout: 10_000 }).not.toBeNull();
  const handle = controller.getMode2!()!;
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 15_000,
  }).toBe('playing');
  expect(await handle.ready).toBe(true);
  return handle;
}

function mockCoarsePointer(matches: boolean) {
  const original = window.matchMedia.bind(window);
  return vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    if (query === '(pointer: coarse)') {
      return {
        matches,
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return original(query);
  });
}

function spyAudioContexts() {
  const NativeAudioContext = window.AudioContext;
  const instances: Array<{ closeCalls: number; state: AudioContextState }> = [];
  if (!NativeAudioContext) return instances;
  class TrackedAudioContext extends NativeAudioContext {
    readonly tracker = { closeCalls: 0, get state() { return this.ctx.state; }, ctx: this as AudioContext };
    constructor(options?: AudioContextOptions) {
      super(options);
      instances.push(this.tracker);
    }
    override close(): Promise<void> {
      this.tracker.closeCalls += 1;
      return super.close();
    }
  }
  vi.stubGlobal('AudioContext', TrackedAudioContext);
  return instances;
}

beforeEach(() => {
  localStorage.clear();
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(async () => {
  app?.dispose();
  app = undefined;
  root.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (window.innerWidth !== 1280 || window.innerHeight !== 800) await page.viewport(1280, 800);
});

test('shows a standalone Light Jade lower-right DRIVE action outside rail and Build Palette, blocks modals and prevents click-through', {
  tags: ['gameplay-builder', 'design-colours'],
  timeout: 25_000,
}, async () => {
  const city = startOnlyHillCity();
  const saved = saveCities([city]);
  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();

  const drive = page.getByTestId('builder-drive-button');
  const driveEl = drive.element() as HTMLButtonElement;
  const railEl = page.getByTestId('builder-navigation-rail').element() as HTMLElement;
  const workbenchEl = page.getByTestId('city-builder-side-sheet').element() as HTMLElement;
  const roadToolbarEl = page.getByTestId('road-pieces-toolbar').element() as HTMLElement;
  const workspaceEl = page.getByTestId('city-builder-workspace').element() as HTMLElement;
  const canvasEl = page.getByTestId('city-stage-canvas').element() as HTMLCanvasElement;

  await expect.element(drive).toBeVisible();
  await expect.element(drive).toHaveTextContent('DRIVE');
  expect(railEl.contains(driveEl)).toBe(false);
  expect(workbenchEl.contains(driveEl)).toBe(false);
  expect(roadToolbarEl.contains(driveEl)).toBe(false);

  // DESIGN.md §5 Light Jade CTA styling & lower-right placement on desktop.
  const rect = driveEl.getBoundingClientRect();
  expect(rect.height).toBeGreaterThanOrEqual(44);
  expect(rect.right).toBeGreaterThan(window.innerWidth - 40);
  expect(rect.bottom).toBeGreaterThan(window.innerHeight - 40);
  expect(parseRgba(getComputedStyle(driveEl, '::before').backgroundColor)).toEqual([0, 214, 155, 1]);
  expect(parseRgba(getComputedStyle(driveEl).color)).toEqual([47, 49, 50, 1]);
  expect(getComputedStyle(driveEl, '::before').transform).not.toBe('none');

  // Verify the button sits above the Stage canvas (no click-through target).
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  expect(hit).toBe(driveEl);
  expect(hit).not.toBe(canvasEl);

  // Tool strip multi-tool flyouts start closed; singleton tools omit flyout ARIA attributes.
  const triggers = [...root.querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')];
  const multiToolTriggers = triggers.filter((trigger) => trigger.hasAttribute('aria-controls'));
  const singletonTriggers = triggers.filter((trigger) => !trigger.hasAttribute('aria-controls'));
  expect(multiToolTriggers.length).toBeGreaterThan(0);
  expect(singletonTriggers.length).toBeGreaterThan(0);
  expect(multiToolTriggers.every((trigger) => trigger.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(singletonTriggers.every((trigger) => !trigger.hasAttribute('aria-expanded'))).toBe(true);

  // Hover shows Orange Yellow leading edge feedback.
  await drive.hover();
  expect(getComputedStyle(driveEl, '::before').borderInlineStartWidth).toBe('4px');
  expect(parseRgba(getComputedStyle(driveEl, '::before').borderInlineStartColor)).toEqual([252, 186, 3, 1]);

  // Expanded navigation rail makes DRIVE inert and hidden.
  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: 'Builder navigation', exact: true })).toBeVisible();
  expect(workspaceEl.inert).toBe(true);
  expect(getComputedStyle(driveEl).visibility).toBe('hidden');
  expect(app.getMode2?.() ?? null).toBeNull();
  await userEvent.keyboard('{Escape}');
  await expect.element(drive).toBeVisible();

  // Saved cities modal also blocks DRIVE via inert workspace.
  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: 'Saved cities', exact: true })).toBeVisible();
  expect(workspaceEl.inert).toBe(true);
  await userEvent.keyboard('{Escape}');
  expect(workspaceEl.inert).toBe(false);

  // Check lower-right placement on narrow mobile viewport too.
  await page.viewport(375, 667);
  await expect.poll(() => driveEl.getBoundingClientRect().right).toBeGreaterThan(335);
  const mobileRect = driveEl.getBoundingClientRect();
  expect(mobileRect.height).toBeGreaterThanOrEqual(44);
  expect(mobileRect.bottom).toBeGreaterThan(627);
  const workbenchRect = workbenchEl.getBoundingClientRect();
  expect(workbenchRect.bottom).toBeLessThanOrEqual(mobileRect.top + 1);

  // Arm an editing tool before clicking DRIVE; no Stage edit or flyout opening should occur.
  await page.viewport(1280, 800);
  await page.getByRole('button', { name: 'Wide Straight Road', exact: true }).click();
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-placement-mode', 'piece');
  await drive.click();
  const handle = await waitForFreeDriveReady(app);
  expect(app.getView()).toBe('race');
  expect(app.getActiveCity()).toEqual(city);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
  expect(multiToolTriggers.every((trigger) => trigger.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(singletonTriggers.every((trigger) => !trigger.hasAttribute('aria-expanded'))).toBe(true);
  expect(handle.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 0, y: 0, heading: Math.PI / 2, archetype: 'rally', speed: 0, grounded: true, surface: 'road',
  });

  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(drive).toBeVisible();
  await expect.element(drive).toHaveFocus();
  await expect.element(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  expect(app.getActiveCity()).toEqual(city);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test('keeps Builder open on missing or invalid Start / Finish without fallback or save changes', {
  tags: ['gameplay-builder', 'gameplay-driving'],
  timeout: 25_000,
}, async () => {
  const missing: CityDefinition = {
    ...startOnlyHillCity('missing-start', 'No Start City'),
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
  const invalid: CityDefinition = {
    ...startOnlyHillCity('invalid-start', 'Narrow Start City'),
    blocks: [
      { x: 0, z: 0, pieceId: 'road-curve', rotation: 0 },
      { x: 1, z: 2, pieceId: 'road-straight', rotation: 90 },
    ],
    terrain: [],
    markers: { startFinish: { x: 0, z: 1 }, routeCheckpoints: [], repairSlots: [] },
  };
  const saved = saveCities([missing, invalid]);
  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();

  const drive = page.getByTestId('builder-drive-button');
  await drive.click();
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Cannot start Test Drive.*Start \/ Finish/);
  expect(app.getView()).toBe('city-builder');
  expect(app.getActiveCity()).toEqual(missing);
  expect(app.getMode2?.() ?? null).toBeNull();
  expect(root.querySelector('.test-drive-host')).toBeNull();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  // Switch to the invalid Start / Finish city and verify the same refusal.
  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
  await page.getByRole('dialog', { name: 'Saved cities', exact: true })
    .getByRole('button', { name: invalid.name, exact: true }).click();
  await expect.poll(() => app!.getActiveCity()?.id).toBe(invalid.id);

  await drive.click();
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Cannot start Test Drive.*safe starting poses/);
  expect(app.getView()).toBe('city-builder');
  expect(app.getActiveCity()).toEqual(invalid);
  expect(app.getMode2?.() ?? null).toBeNull();
  expect(root.querySelector('.test-drive-host')).toBeNull();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test('drives by keyboard, returns with identical camera and working undo/redo, preserves storage, raises a grassy hill and relaunches cleanly', {
  tags: ['gameplay-builder', 'gameplay-driving'],
  timeout: 45_000,
}, async () => {
  const audioInstances = spyAudioContexts();
  const baseCity = startOnlyHillCity();
  saveCities([baseCity]);
  localStorage.setItem(bestKey(baseCity.id), JSON.stringify(12.34));
  localStorage.setItem(CONTROL_SCHEME_KEY, 'tilt');
  localStorage.setItem(playgroundKey, JSON.stringify({ mode: 'sandbox', grip: 1 }));
  localStorage.setItem(soundKey, '0');

  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();

  // Use the Build Palette's terrain Raise tool to raise grass hills away from Start / Finish.
  await page.getByTestId('sculpt-option-raise').click();
  const canvas = page.getByTestId('city-stage-canvas');
  const hillCells = [{ x: 4, z: 0 }, { x: 5, z: 0 }, { x: 6, z: 0 }, { x: 7, z: 0 }];
  for (const cell of hillCells) {
    const pos = projectGridCellToViewport(stage.getSnapshot(), cell, baseCity.cellSize);
    await canvas.click({ position: pos });
    await expect.poll(() => app!.getActiveCity()?.terrain?.find((t) => t.x === cell.x && t.z === cell.z)?.corners.northwest).toBe(1);
  }
  // Undo the last edit so BOTH Undo and Redo are populated before Test Drive.
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true });
  const redoButton = page.getByRole('button', { name: 'Redo', exact: true });
  await undoButton.click();
  await expect.poll(() => app!.getActiveCity()?.terrain?.find((t) => t.x === 7 && t.z === 0)?.corners.northwest).toBe(0);
  await expect.element(undoButton).toBeEnabled();
  await expect.element(redoButton).toBeEnabled();

  // Adjust Builder camera (zoom + pan) to frame the hill before launching.
  const canvasEl = canvas.element() as HTMLCanvasElement;
  const cRect = canvasEl.getBoundingClientRect();
  canvasEl.dispatchEvent(new WheelEvent('wheel', {
    deltaY: -180, clientX: cRect.left + cRect.width / 2, clientY: cRect.top + cRect.height / 2, bubbles: true, cancelable: true,
  }));
  await userEvent.keyboard('{ArrowRight>4/}');
  const cameraSnapshot = () => {
    const { viewport, cameraPosition, cameraTarget, viewOffsetY } = stage.getSnapshot();
    return { viewport, cameraPosition, cameraTarget, viewOffsetY };
  };
  const savedCamera = cameraSnapshot();
  const cityBeforeDrive = app.getActiveCity()!;
  const storageBeforeDrive = snapshotStorage();

  // Launch #1 via DRIVE: stationary Rally Car at Start / Finish, solo view, zero speed, no race chrome.
  const drive = page.getByTestId('builder-drive-button');
  await drive.click();
  const firstHandle = await waitForFreeDriveReady(app);
  expect(root.querySelectorAll('.mode2')).toHaveLength(1);
  expect(root.querySelectorAll('.mode2__canvas')).toHaveLength(1);
  expect(root.querySelector('[aria-label="Player 2 view"]')).toBeNull();
  expect(root.querySelector('.mode2__start-cue')).toBeNull();
  expect(root.querySelector('.mode2__clock')).toBeNull();
  expect(root.querySelector('.mode2__speed-value')?.textContent).toBe('0');
  const firstStartCar = firstHandle.getRaceState().cars[0];
  expect(firstStartCar).toMatchObject({ x: 0, z: 0, y: 0, heading: Math.PI / 2, archetype: 'rally', speed: 0 });
  const audioCountAfterLaunch1 = audioInstances.length;

  // Drive East over the grassy plateau centered at (5, 0) at height step 1.
  let maxY1 = 0;
  let maxSpeed1 = 0;
  let reachedHill1 = false;
  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => {
      const car = firstHandle.getRaceState().cars[0];
      if (car.speed > maxSpeed1) maxSpeed1 = car.speed;
      if (car.x >= 4.2 && car.x <= 5.8) {
        reachedHill1 = true;
        if (car.y > maxY1) maxY1 = car.y;
      }
      return car.x;
    }, { timeout: 10_000 }).toBeGreaterThan(5.6);
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }
  expect(reachedHill1).toBe(true);
  expect(maxSpeed1).toBeGreaterThan(0);
  expect(Number(root.querySelector('.mode2__speed-value')?.textContent)).toBeGreaterThan(0);
  const expectedHillY1 = createHeightProfile(cityBeforeDrive).offset(5, 0);
  expect(expectedHillY1).toBeGreaterThan(0);
  expect(maxY1).toBeCloseTo(expectedHillY1, 2);

  // Exit Free Drive: check cleanup, preserved Builder session, camera, undo/redo, and storage.
  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(drive).toBeVisible();
  expect(root.querySelectorAll('.mode2')).toHaveLength(0);
  expect(root.querySelectorAll('.mode2__canvas')).toHaveLength(0);
  if (audioCountAfterLaunch1 > 0) {
    expect(audioInstances[0]!.closeCalls).toBeGreaterThanOrEqual(1);
  }
  expect(app.getView()).toBe('city-builder');
  expect(areCityDefinitionsEqual(app.getActiveCity()!, cityBeforeDrive)).toBe(true);
  expect(cameraSnapshot()).toEqual(savedCamera);
  expect(snapshotStorage()).toEqual(storageBeforeDrive);

  // Verify Undo and Redo are both intact and functional on return!
  await expect.element(undoButton).toBeEnabled();
  await expect.element(redoButton).toBeEnabled();
  await redoButton.click();
  await expect.poll(() => app!.getActiveCity()?.terrain?.find((t) => t.x === 7 && t.z === 0)?.corners.northwest).toBe(1);
  await undoButton.click();
  await expect.poll(() => app!.getActiveCity()?.terrain?.find((t) => t.x === 7 && t.z === 0)?.corners.northwest).toBe(0);

  // Raise the grassy hill cells (4, 0), (5, 0), (6, 0) by one MORE notch (step 1 -> step 2).
  for (const cell of [{ x: 4, z: 0 }, { x: 5, z: 0 }, { x: 6, z: 0 }]) {
    const pos = projectGridCellToViewport(stage.getSnapshot(), cell, baseCity.cellSize);
    await canvas.click({ position: pos });
    await expect.poll(() => app!.getActiveCity()?.terrain?.find((t) => t.x === cell.x && t.z === cell.z)?.corners.northwest).toBe(2);
  }

  // Launch #2: car starts stationary at Start / Finish again, only one chase view, traverses hill at NEW height (2 * HEIGHT_STEP)!
  await drive.click();
  const secondHandle = await waitForFreeDriveReady(app);
  expect(secondHandle).not.toBe(firstHandle);
  expect(root.querySelectorAll('.mode2')).toHaveLength(1);
  expect(root.querySelectorAll('.mode2__canvas')).toHaveLength(1);
  expect(secondHandle.getRaceState().cars[0]).toMatchObject({ x: 0, z: 0, y: 0, heading: Math.PI / 2, speed: 0 });
  if (audioCountAfterLaunch1 > 0) {
    expect(audioInstances.length).toBe(audioCountAfterLaunch1 + 1);
  }
  const frozenFirstCar = { ...firstHandle.getRaceState().cars[0] };

  let maxY2 = 0;
  let reachedHill2 = false;
  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => {
      const car = secondHandle.getRaceState().cars[0];
      if (car.x >= 4.2 && car.x <= 5.8) {
        reachedHill2 = true;
        if (car.y > maxY2) maxY2 = car.y;
      }
      return car.x;
    }, { timeout: 10_000 }).toBeGreaterThan(5.6);
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }
  expect(reachedHill2).toBe(true);
  const cityAfterRaise = app.getActiveCity()!;
  const expectedHillY2 = createHeightProfile(cityAfterRaise).offset(5, 0);
  expect(expectedHillY2).toBeGreaterThan(expectedHillY1 + HEIGHT_STEP * 0.5);
  expect(maxY2).toBeGreaterThan(maxY1 + HEIGHT_STEP * 0.5);
  expect(maxY2).toBeCloseTo(expectedHillY2, 2);
  // Old launch session remained completely stopped and unaffected by new inputs.
  expect(firstHandle.getRaceState().cars[0]).toEqual(frozenFirstCar);

  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(drive).toBeVisible();
  expect(root.querySelectorAll('.mode2')).toHaveLength(0);
  if (audioCountAfterLaunch1 > 0) {
    expect(audioInstances[audioCountAfterLaunch1]!.closeCalls).toBeGreaterThanOrEqual(1);
  }
});

test('supports touch entry and touch driving controls on coarse pointer devices', {
  tags: ['gameplay-builder', 'gameplay-driving'],
  timeout: 25_000,
}, async () => {
  mockCoarsePointer(true);
  const city = startOnlyHillCity();
  const saved = saveCities([city]);
  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();

  // Arm an editing tool before tapping DRIVE so a tap-through onto the Stage would alter the city and undo stack.
  await page.getByRole('button', { name: 'Wide Straight Road', exact: true }).click();
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-placement-mode', 'piece');
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true });
  const redoButton = page.getByRole('button', { name: 'Redo', exact: true });
  await expect.element(undoButton).toBeDisabled();
  await expect.element(redoButton).toBeDisabled();

  const drive = page.getByTestId('builder-drive-button');
  await expect.element(drive).toBeVisible();
  const driveEl = drive.element() as HTMLButtonElement;
  const rect = driveEl.getBoundingClientRect();
  const frameRect = window.frameElement?.getBoundingClientRect();
  const tapX = (frameRect?.left ?? 0) + rect.left + rect.width / 2;
  const tapY = (frameRect?.top ?? 0) + rect.top + rect.height / 2;
  const session = cdp();
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: tapX, y: tapY, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }

  const handle = await waitForFreeDriveReady(app);
  expect(app.getView()).toBe('race');
  expect(app.getActiveCity()).toEqual(city);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
  const gas = page.getByRole('button', { name: 'Gas', exact: true });
  const left = page.getByRole('button', { name: 'Steer left', exact: true });
  const right = page.getByRole('button', { name: 'Steer right', exact: true });
  const brake = page.getByRole('button', { name: 'Brake', exact: true });
  const exit = page.getByRole('button', { name: 'Leave Free Drive', exact: true });
  await expect.element(gas).toBeVisible();
  await expect.element(left).toBeVisible();
  await expect.element(right).toBeVisible();
  await expect.element(brake).toBeVisible();
  await expect.element(exit).toBeVisible();

  const gasEl = gas.element() as HTMLButtonElement;
  gasEl.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 2, button: 0, bubbles: true, cancelable: true }));
  try {
    await expect.poll(() => handle.getRaceState().cars[0].x, { timeout: 6_000 }).toBeGreaterThan(0.2);
    expect(Number(root.querySelector('.mode2__speed-value')?.textContent)).toBeGreaterThan(0);
  } finally {
    window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 2, button: 0, bubbles: true, cancelable: true }));
  }

  await exit.click();
  await expect.element(drive).toBeVisible();
  expect(root.querySelectorAll('.mode2__mobile')).toHaveLength(0);
  expect(app.getActiveCity()).toEqual(city);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
  await expect.element(undoButton).toBeDisabled();
  await expect.element(redoButton).toBeDisabled();
});

test('keeps Race readiness independent for start-only cities and preserves normal countdown on race-ready cities', {
  tags: ['gameplay-builder', 'gameplay-circuit'],
  timeout: 25_000,
}, async () => {
  const startOnly = startOnlyHillCity('start-only', 'Start Only City');
  const ready = raceReadyCity('race-ready', 'Race Ready City');
  const saved = saveCities([startOnly, ready]);
  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();

  // Test Drive works on the start-only city.
  await page.getByTestId('builder-drive-button').click();
  await waitForFreeDriveReady(app);
  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(page.getByTestId('builder-drive-button')).toBeVisible();

  // Race still rejects the start-only city and shows Draft readiness.
  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await expect.element(page.getByTestId('city-summary-badge')).toMatchTextContent(/Draft/);
  await page.getByRole('button', { name: 'Race', exact: true }).click();
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Start Only City.*not race-ready/);
  expect(app.getView()).toBe('city-builder');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  // Switch to the race-ready city and confirm Race enters Garage -> prestart countdown.
  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
  await page.getByRole('dialog', { name: 'Saved cities', exact: true })
    .getByRole('button', { name: ready.name, exact: true }).click();
  await expect.poll(() => app!.getActiveCity()?.id).toBe(ready.id);

  await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
  await expect.element(page.getByTestId('city-summary-badge')).toMatchTextContent(/Race-ready/);
  await page.getByRole('button', { name: 'Race', exact: true }).click();
  await page.getByRole('dialog', { name: 'Choose race mode', exact: true })
    .getByRole('button', { name: 'Time Trial', exact: true }).click();
  await expect.element(page.getByRole('button', { name: 'Start Stage', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 10_000,
  }).toMatch(/^(prestart|playing)$/);
  expect(app.getMode2!()!.getRaceState().prestartRemainingSeconds).toBeGreaterThanOrEqual(0);
  await page.getByRole('button', { name: 'Leave race', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: 'Builder navigation', exact: true })
    .getByRole('button', { name: 'Race', exact: true })).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByTestId('builder-drive-button')).toBeVisible();
});

test('tears down retained Builder when openRace replaces Test Drive and restores a fresh Builder on race exit', {
  tags: ['gameplay-builder', 'gameplay-circuit'],
  timeout: 25_000,
}, async () => {
  const ready = raceReadyCity('open-race-during-test-drive', 'Transition City');
  saveCities([ready]);

  const trackedTypes = new Set(['keydown', 'storage']);
  const builderListeners: Array<{
    type: string;
    listener: EventListenerOrEventListenerObject;
    signal?: AbortSignal;
  }> = [];
  const removedListeners: Array<{ type: string; listener: EventListenerOrEventListenerObject }> = [];
  const nativeAdd = window.addEventListener.bind(window);
  const nativeRemove = window.removeEventListener.bind(window);
  app = mountApp(root);
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, listenerOptions) => {
    if (trackedTypes.has(type) && listener !== null) {
      const signal = typeof listenerOptions === 'object' && listenerOptions !== null
        ? listenerOptions.signal
        : undefined;
      builderListeners.push({ type, listener, signal });
    }
    return nativeAdd(type, listener, listenerOptions);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, listenerOptions) => {
    if (trackedTypes.has(type) && listener !== null) {
      removedListeners.push({ type, listener });
    }
    return nativeRemove(type, listener, listenerOptions);
  });

  const firstStage = app.openCityBuilder();
  await firstStage.waitForReady();
  addSpy.mockImplementation(nativeAdd);
  expect(builderListeners.some((entry) => entry.type === 'keydown')).toBe(true);
  expect(builderListeners.some((entry) => entry.type === 'storage')).toBe(true);

  const disposeSpy = vi.spyOn(firstStage, 'dispose');

  await page.getByTestId('builder-drive-button').click();
  const freeDriveHandle = await waitForFreeDriveReady(app);
  expect(root.querySelector('.test-drive-host')).not.toBeNull();
  expect(app.getStage()).toBe(firstStage);
  expect(disposeSpy).not.toHaveBeenCalled();

  const raceHandle = await app.openRace!({ skipGarage: true });
  expect(raceHandle).not.toBeNull();
  expect(raceHandle).not.toBe(freeDriveHandle);
  expect(root.querySelector('.test-drive-host')).toBeNull();
  expect(disposeSpy).toHaveBeenCalledTimes(1);
  expect(app.getStage()).toBeNull();
  expect(app.getView()).toBe('race');
  expect(root.querySelectorAll('.mode2')).toHaveLength(1);
  for (const registered of builderListeners) {
    const removed = removedListeners.some(
      (entry) => entry.type === registered.type && entry.listener === registered.listener,
    );
    expect(removed || registered.signal?.aborted === true).toBe(true);
  }

  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 10_000,
  }).toMatch(/^(prestart|playing)$/);

  await page.getByRole('button', { name: 'Leave race', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: 'Builder navigation', exact: true })
    .getByRole('button', { name: 'Race', exact: true })).toHaveFocus();
  expect(app.getView()).toBe('city-builder');
  expect(root.querySelectorAll('.mode2')).toHaveLength(0);
  const restoredStage = app.getStage();
  expect(restoredStage).not.toBeNull();
  expect(restoredStage).not.toBe(firstStage);
  await restoredStage!.waitForReady();
  expect(app.getActiveCity()?.id).toBe(ready.id);

  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByTestId('builder-drive-button')).toBeVisible();
});

test('restores the retained Builder stage and stops Free Drive when openCityBuilder is called during Test Drive', {
  tags: ['gameplay-builder', 'gameplay-driving'],
  timeout: 25_000,
}, async () => {
  const audioInstances = spyAudioContexts();
  const city = startOnlyHillCity('open-builder-during-test-drive', 'Return Builder City');
  saveCities([city]);

  app = mountApp(root);
  const firstStage = app.openCityBuilder();
  await firstStage.waitForReady();
  const disposeSpy = vi.spyOn(firstStage, 'dispose');

  const drive = page.getByTestId('builder-drive-button');
  const builderViewEl = page.getByTestId('city-builder-view').element() as HTMLElement;
  const workspaceEl = page.getByTestId('city-builder-workspace').element() as HTMLElement;
  const railEl = page.getByTestId('builder-navigation-rail').element() as HTMLElement;

  await drive.click();
  const freeDriveHandle = await waitForFreeDriveReady(app);
  expect(app.getView()).toBe('race');
  expect(root.querySelector('.test-drive-host')).not.toBeNull();
  expect(builderViewEl.inert).toBe(true);
  expect(getComputedStyle(builderViewEl).visibility).toBe('hidden');
  const audioCountAfterLaunch = audioInstances.length;

  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => freeDriveHandle.getRaceState().cars[0].x, { timeout: 6_000 }).toBeGreaterThan(0.2);
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }

  const returnedStage = app.openCityBuilder();
  const stoppedCar = { ...freeDriveHandle.getRaceState().cars[0] };

  expect(returnedStage).toBe(firstStage);
  expect(app.getStage()).toBe(firstStage);
  expect(disposeSpy).not.toHaveBeenCalled();
  expect(app.getMode2?.() ?? null).toBeNull();
  expect(root.querySelector('.test-drive-host')).toBeNull();
  expect(root.querySelectorAll('.mode2')).toHaveLength(0);
  expect(root.querySelectorAll('.mode2__canvas')).toHaveLength(0);
  expect(app.getView()).toBe('city-builder');
  expect(app.element.dataset.view).toBe('city-builder');
  expect(builderViewEl.inert).toBe(false);
  expect(builderViewEl.getAttribute('aria-hidden')).toBeNull();
  expect(getComputedStyle(builderViewEl).visibility).toBe('visible');
  expect(workspaceEl.inert).toBe(false);
  expect(railEl.inert).toBe(false);
  await expect.element(drive).toBeVisible();
  await expect.element(drive).toHaveFocus();

  if (audioCountAfterLaunch > 0) {
    expect(audioInstances[0]!.closeCalls).toBeGreaterThanOrEqual(1);
  }

  // Confirm the stopped Free Drive ignores subsequent frames and input.
  await userEvent.keyboard('{KeyW>}');
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }
  expect(freeDriveHandle.getRaceState().cars[0]).toEqual(stoppedCar);

  // Confirm the retained Builder stage is interactive again.
  await page.getByRole('button', { name: 'Wide Straight Road', exact: true }).click();
  await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-placement-mode', 'piece');
});
