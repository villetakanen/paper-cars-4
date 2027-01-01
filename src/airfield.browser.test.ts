// @module-tag gameplay-driving

import * as THREE from 'three';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import { ENGINE_VOICES } from './audio/engineTone.js';
import {
  AIRFIELD_CITY,
  AIRFIELD_CITY_NAME,
  AIRFIELD_PAINT_ORDER,
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  MARKING_SURFACE_LIFT,
  STARTER_CITY,
  STARTER_CITY_ID,
  areCityLayoutsEqual,
  type CityDefinition,
} from './city/index.js';
import { CONTROL_SCHEME_KEY } from './mode2/garage.js';
import { CAR_ARCHETYPES, CAR_IDS } from './mode2/cars.js';
import { projectWorldPointToViewport } from './stage/index.js';

const starterBestKey = `paper-cars-4.time-trial-best:${STARTER_CITY_ID}`;
const soundKey = 'paper-cars-4.sound-muted';

let root: HTMLElement;
let app: AppController | undefined;

function saveCities(cities: readonly CityDefinition[]): string {
  const raw = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities });
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, raw);
  return raw;
}

function snapshotStorage(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key !== null) out[key] = localStorage.getItem(key);
  }
  return out;
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
}

function expectInsideViewport(el: Element, label: string): DOMRect {
  const rect = el.getBoundingClientRect();
  expect(rect.width, `${label} width`).toBeGreaterThan(0);
  expect(rect.height, `${label} height`).toBeGreaterThan(0);
  expect(rect.left, `${label} left`).toBeGreaterThanOrEqual(-1);
  expect(rect.top, `${label} top`).toBeGreaterThanOrEqual(-1);
  expect(rect.right, `${label} right`).toBeLessThanOrEqual(window.innerWidth + 1);
  expect(rect.bottom, `${label} bottom`).toBeLessThanOrEqual(window.innerHeight + 1);
  return rect;
}

function spyAudioContexts() {
  const NativeAudioContext = window.AudioContext;
  const instances: Array<{ closeCalls: number; engineStarts: number[] }> = [];
  if (!NativeAudioContext) return instances;
  class TrackedAudioContext extends NativeAudioContext {
    readonly tracker = { closeCalls: 0, engineStarts: [] as number[] };
    constructor(options?: AudioContextOptions) {
      super(options);
      instances.push(this.tracker);
    }
    override close(): Promise<void> {
      this.tracker.closeCalls += 1;
      return super.close();
    }
    override createOscillator(): OscillatorNode {
      const oscillator = super.createOscillator();
      const start = oscillator.start.bind(oscillator);
      oscillator.start = (when) => {
        if (when === undefined && oscillator.type === 'sawtooth') {
          this.tracker.engineStarts.push(oscillator.frequency.value);
        }
        start(when);
      };
      return oscillator;
    }
  }
  vi.stubGlobal('AudioContext', TrackedAudioContext);
  return instances;
}

function projectThroughCameraPose(
  pose: {
    readonly position: { readonly x: number; readonly y: number; readonly z: number };
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    readonly fov: number;
  },
  width: number,
  height: number,
  worldPoint: { readonly x: number; readonly y: number; readonly z: number },
): { x: number; y: number; inFront: boolean; inside: boolean } {
  const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 80);
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  camera.updateMatrixWorld(true);
  const viewPoint = new THREE.Vector3(worldPoint.x, worldPoint.y, worldPoint.z)
    .applyMatrix4(camera.matrixWorldInverse);
  const inFront = viewPoint.z < -camera.near;
  const projected = viewPoint.clone().applyMatrix4(camera.projectionMatrix);
  const x = (projected.x * 0.5 + 0.5) * width;
  const y = (1 - (projected.y * 0.5 + 0.5)) * height;
  const inside = inFront && projected.z <= 1 && x >= 0 && x < width && y >= 0 && y < height;
  return { x, y, inFront, inside };
}

function createCanvasSampler(canvas: HTMLCanvasElement) {
  const probe = document.createElement('canvas');
  const ctx = probe.getContext('2d', { willReadFrequently: true })!;
  const sync = () => {
    if (probe.width !== canvas.width || probe.height !== canvas.height) {
      probe.width = Math.max(1, canvas.width);
      probe.height = Math.max(1, canvas.height);
    }
    ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
  };
  const luminanceAt = (cssX: number, cssY: number) => {
    const rect = canvas.getBoundingClientRect();
    const px = Math.min(probe.width - 1, Math.max(0, Math.round((cssX / rect.width) * probe.width)));
    const py = Math.min(probe.height - 1, Math.max(0, Math.round((cssY / rect.height) * probe.height)));
    const data = ctx.getImageData(px, py, 1, 1).data;
    return 0.2126 * data[0]! + 0.7152 * data[1]! + 0.0722 * data[2]!;
  };
  return { sync, luminanceAt };
}

async function selectStripTool(currentLabel: string, choice?: { group: string; label: string }): Promise<void> {
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const button = (label: string) => strip.getByRole('button', { name: label, exact: true }).first();
  const trigger = button(currentLabel);
  if (trigger.element().getAttribute('aria-pressed') !== 'true') await trigger.click();
  if (choice) {
    await trigger.click();
    await strip.getByRole('group', { name: choice.group })
      .getByRole('button', { name: choice.label, exact: true }).click();
  }
  await expect.element(button(choice?.label ?? currentLabel)).toHaveAttribute('aria-pressed', 'true');
}

function stageSafeRect(): { left: number; top: number; right: number; bottom: number } {
  const canvasRect = page.getByTestId('city-stage-canvas').element().getBoundingClientRect();
  const stripRect = page.getByRole('toolbar', { name: 'Builder tool strip' }).element().getBoundingClientRect();
  const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
  const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
  return {
    left: Math.max(24, stripRect.right - canvasRect.left + 16),
    top: Math.max(24, railRect.bottom - canvasRect.top + 16),
    right: canvasRect.width - 24,
    bottom: Math.min(canvasRect.height - 24, trayRect.top - canvasRect.top - 24),
  };
}

async function frameCell(
  controller: AppController,
  x: number,
  z: number,
  worldY = 0,
): Promise<{ x: number; y: number }> {
  const stage = controller.getStage()!;
  const project = () => projectWorldPointToViewport(stage.getSnapshot(), { x: x * GRID_CELL_SIZE, y: worldY, z: z * GRID_CELL_SIZE });
  const isSafe = (pt: { x: number; y: number }) => {
    const safe = stageSafeRect();
    return pt.x >= safe.left && pt.x <= safe.right && pt.y >= safe.top && pt.y <= safe.bottom;
  };
  let pt = project();
  if (isSafe(pt)) return pt;

  const canvasEl = page.getByTestId('city-stage-canvas').element() as HTMLCanvasElement;
  for (let attempt = 0; attempt < 30 && !isSafe(pt); attempt += 1) {
    const safe = stageSafeRect();
    if (attempt < 10) {
      await userEvent.wheel(canvasEl, { delta: { y: 200 } });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    } else {
      const code = pt.x < safe.left ? 'ArrowLeft' : pt.x > safe.right ? 'ArrowRight' : pt.y < safe.top ? 'ArrowUp' : 'ArrowDown';
      await userEvent.keyboard(`{${code}>}`);
      await new Promise<void>((resolve) => setTimeout(resolve, 60));
      await userEvent.keyboard(`{/${code}}`);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    pt = project();
  }
  if (!isSafe(pt)) {
    throw new Error(`Cell (${x}, ${z}) remained outside safe viewport area: ${JSON.stringify(pt)}`);
  }
  return pt;
}

async function waitForPlaying(controller: AppController) {
  await expect.poll(() => controller.getMode2?.() ?? null, { timeout: 10_000 }).not.toBeNull();
  const handle = controller.getMode2!()!;
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 15_000,
  }).toBe('playing');
  expect(await handle.ready).toBe(true);
  return handle;
}

function assertNoRaceChrome(): void {
  expect(root.querySelectorAll('.mode2')).toHaveLength(1);
  expect(root.querySelectorAll('.mode2__canvas')).toHaveLength(1);
  expect(root.querySelector('[aria-label="Player 2 view"]')).toBeNull();
  expect(root.querySelector('.mode2__start-cue')).toBeNull();
  expect(root.querySelector('.mode2__clock')).toBeNull();
  expect(root.querySelector('.mode2__best')).toBeNull();
  expect(root.querySelector('.mode2__objective')).toBeNull();
  expect(root.querySelector('.mode2__progress')).toBeNull();
  expect(root.querySelector('.mode2__marker-beam')).toBeNull();
  expect(root.querySelector('.mode2__marker-label')).toBeNull();
  expect(root.querySelector('.mode2__results-overlay')).toBeNull();
  expect(root.querySelector('.mode2__garage')).toBeNull();
}

function practiceStart() {
  return page.getByRole('button', { name: 'Start Free Drive', exact: true });
}

function practiceCar(name: string) {
  return page.getByRole('radio', { name, exact: true });
}

async function assertPracticeGarage(name: string): Promise<void> {
  await expect.element(page.getByRole('heading', { name: AIRFIELD_CITY_NAME, exact: true })).toBeVisible();
  await expect.element(practiceCar(name)).toBeChecked();
  expect([...root.querySelectorAll('.mode2__garage-car')].map((choice) => choice.textContent))
    .toEqual(CAR_IDS.map((id) => CAR_ARCHETYPES[id].name));
  const details = root.querySelector('.mode2__garage-details:not([hidden])')!;
  expect(details.querySelector('.mode2__garage-selected-name')?.textContent).toBe(name);
  expect([...details.querySelectorAll('.mode2__garage-stat')].map((stat) => stat.textContent))
    .toEqual([expect.stringMatching(/^Speed\d\/\d$/), expect.stringMatching(/^Drift\d\/\d$/), expect.stringMatching(/^Grip\d\/\d$/)]);
  expect(root.querySelector('.mode2__scheme')).toBeNull();
  expect(root.querySelector('.mode2__garage-footer p')).toBeNull();
  expect(root.querySelector('.mode2__canvas')).toBeNull();
  await expect.poll(() => root.querySelector('.mode2__garage-media')?.getAttribute('data-preview-state'),
    { timeout: 10_000 }).toBe('ready');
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

test('reconstructs Playground Airfield with the Builder toolbar and verifies its cues in Test Drive', {
  tags: ['gameplay-builder', 'design-markers'],
  timeout: 150_000,
}, async () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
    options?: unknown,
  ) {
    if (contextId === 'webgl2' || contextId === 'webgl') {
      return originalGetContext.call(this, contextId, {
        ...(options && typeof options === 'object' ? options : {}),
        preserveDrawingBuffer: true,
      });
    }
    return originalGetContext.call(this, contextId, options as never);
  } as typeof HTMLCanvasElement.prototype.getContext);

  await page.viewport(1280, 800);
  app = mountApp(root);

  const stage = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const trackBuilder = page.getByRole('button', { name: 'Track Builder', exact: true });
  const navigationToggle = page.getByRole('button', { name: 'Open Builder navigation', exact: true });
  const navigation = page.getByRole('dialog', { name: 'Builder navigation', exact: true });
  const savedCities = page.getByRole('dialog', { name: 'Saved cities', exact: true });
  const openSavedCities = async () => {
    await navigationToggle.click();
    await navigation.getByRole('button', { name: 'Saved cities', exact: true }).click();
  };

  await trackBuilder.click();
  await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  await openSavedCities();
  await savedCities.getByRole('textbox', { name: 'New city name' }).fill(AIRFIELD_CITY_NAME);
  await savedCities.getByRole('button', { name: 'Create city', exact: true }).click();
  const empty = app.getActiveCity()!;
  expect(empty).toMatchObject({
    name: AIRFIELD_CITY_NAME,
    blocks: [],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  });
  expect(empty.terrain ?? []).toEqual([]);
  expect(empty.markings ?? []).toEqual([]);
  const expected = { ...AIRFIELD_CITY, id: empty.id };
  await expect.element(stage).toHaveAttribute('data-city-id', expected.id);
  await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');

  const palette = page.getByTestId('road-pieces-toolbar');
  await expect.element(palette).toBeVisible();
  const paletteClicks = vi.fn();
  palette.element().addEventListener('click', paletteClicks);

  const confirmAt = async (x: number, z: number, worldY = 0) => {
    const position = await frameCell(app!, x, z, worldY);
    await canvas.click({ position });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };

  const rotateTo = async (target: 0 | 90 | 180 | 270) => {
    const rotate = page.getByTestId('rotate-piece-button');
    const rotation = String(target);
    for (let turn = 0; turn < 3 && stage.element().dataset.previewRotation !== rotation; turn += 1) {
      await rotate.click();
    }
    await expect.element(stage).toHaveAttribute('data-preview-rotation', rotation);
  };

  // Zoom out so that the corners of the growing pad remain reachable.
  for (let step = 0; step < 8; step += 1) {
    await userEvent.wheel(canvas.element(), { delta: { y: 220 } });
  }

  await selectStripTool('Pavement', { group: 'Paint terrain', label: 'Asphalt' });
  for (const { x, z } of AIRFIELD_PAINT_ORDER) {
    await confirmAt(x, z);
  }

  await selectStripTool('Straight');
  await rotateTo(90);
  await confirmAt(0, 3);

  await selectStripTool('Start / Finish');
  await confirmAt(0, 3);

  // 4. Place braking stripes: solid-line at (0, 2) and (0, 1), rotation 0°.
  await selectStripTool('Solid line');
  await rotateTo(0);
  await confirmAt(0, 2, MARKING_SURFACE_LIFT);
  await confirmAt(0, 1, MARKING_SURFACE_LIFT);

  // 5. Place alternating slalom cues: arrow (-1, 0) 90° and (1, -1) 270°.
  await selectStripTool('Solid line', { group: 'Markings', label: 'Arrow' });
  await rotateTo(90);
  await confirmAt(-1, 0, MARKING_SURFACE_LIFT);
  await rotateTo(270);
  await confirmAt(1, -1, MARKING_SURFACE_LIFT);

  // 6. Place continuous four-quarter practice ring centered at (0.5, -3.5).
  await selectStripTool('Arrow', { group: 'Markings', label: 'Quarter circle' });
  for (const piece of [
    { x: 1, z: -5, rot: 0 as const },
    { x: 2, z: -3, rot: 90 as const },
    { x: 0, z: -2, rot: 180 as const },
    { x: -1, z: -4, rot: 270 as const },
  ]) {
    await rotateTo(piece.rot);
    await confirmAt(piece.x, piece.z, MARKING_SURFACE_LIFT);
  }

  expect(paletteClicks).not.toHaveBeenCalled();
  expect(areCityLayoutsEqual(app.getActiveCity()!, expected)).toBe(true);
  await expect.element(stage).toHaveAttribute('data-rendered-markings', '8');

  // Leave Builder and select the reconstruction from its saved-city entry.
  await navigationToggle.click();
  await navigation.getByRole('button', { name: 'Back to menu', exact: true }).click();
  await trackBuilder.click();
  await openSavedCities();
  await savedCities.getByRole('button', { name: AIRFIELD_CITY_NAME, exact: true }).click();
  await expect.element(stage).toHaveAttribute('data-city-id', expected.id);
  await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  await expect.element(stage).toHaveAttribute('data-rendered-markings', '8');
  expect(areCityLayoutsEqual(app.getActiveCity()!, expected)).toBe(true);

  const drive = page.getByTestId('builder-drive-button');
  await drive.click();
  const mode2 = await waitForPlaying(app);
  assertNoRaceChrome();
  expect(mode2.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 3, y: 0, heading: 0, archetype: 'rally', speed: 0,
  });

  const driveCanvas = root.querySelector<HTMLCanvasElement>('.mode2__canvas')!;
  const sampler = createCanvasSampler(driveCanvas);
  const assertContrast = (
    label: string,
    inkPoints: ReadonlyArray<{ x: number; z: number }>,
    asphaltPoint: { x: number; z: number },
  ) => {
    const pose = mode2.getCameraPoses()[0]!;
    const rect = driveCanvas.getBoundingClientRect();
    sampler.sync();
    const baseProj = projectThroughCameraPose(pose, rect.width, rect.height, {
      x: asphaltPoint.x,
      y: MARKING_SURFACE_LIFT,
      z: asphaltPoint.z,
    });
    expect(baseProj.inside, `${label} bare asphalt ref`).toBe(true);
    const baseLum = sampler.luminanceAt(baseProj.x, baseProj.y);
    for (const pt of inkPoints) {
      const proj = projectThroughCameraPose(pose, rect.width, rect.height, {
        x: pt.x,
        y: MARKING_SURFACE_LIFT,
        z: pt.z,
      });
      expect(proj.inside, `${label} (${pt.x}, ${pt.z}) in camera`).toBe(true);
      const delta = sampler.luminanceAt(proj.x, proj.y) - baseLum;
      expect(delta, `${label} (${pt.x}, ${pt.z}) contrast over asphalt`).toBeGreaterThan(25);
    }
  };

  const field = root.querySelector<HTMLElement>('.mode2__field')!;
  field.focus();
  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => {
      const car = mode2.getRaceState().cars[0];
      return car.speed > 0.4 && car.z <= 2.95;
    }, { timeout: 10_000 }).toBe(true);
    assertContrast('braking-stripes', [{ x: 0, z: 2 }, { x: 0, z: 1 }], { x: 0, z: 1.5 });

    await expect.poll(() => {
      const car = mode2.getRaceState().cars[0];
      return car.speed > 1.2 && car.z <= 1.4;
    }, { timeout: 10_000 }).toBe(true);
    assertContrast('slalom-cues', [{ x: -1, z: 0 }, { x: 1, z: -1 }], { x: 0, z: -0.5 });

    await expect.poll(() => {
      const car = mode2.getRaceState().cars[0];
      return car.speed > 1.5 && car.z <= -0.2;
    }, { timeout: 10_000 }).toBe(true);
    assertContrast(
      'continuous-ring',
      [{ x: -0.56, z: -2.44 }, { x: 0.5, z: -2.0 }, { x: 1.56, z: -2.44 }],
      { x: 0.5, z: -3.5 },
    );
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }

  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(drive).toBeVisible();
  await expect.element(drive).toHaveFocus();
  expect(areCityLayoutsEqual(app.getActiveCity()!, expected)).toBe(true);
});

test('drives Sports Car and Truck on Airfield, resets Garage on each visit and preserves both race modes', {
  timeout: 60_000,
}, async () => {
  const audioInstances = spyAudioContexts();
  const readyStarter: CityDefinition = {
    ...STARTER_CITY,
    id: STARTER_CITY_ID,
    name: 'Ready Starter',
    blocks: [-1, 0, 1, 2, 3].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    terrain: [],
    scenery: [],
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 1, z: 0 }],
      repairSlots: [{ x: 2, z: 0 }],
    },
  };
  const saved = saveCities([readyStarter]);
  localStorage.setItem(starterBestKey, JSON.stringify(9.75));
  localStorage.setItem(CONTROL_SCHEME_KEY, 'tilt');
  localStorage.setItem(soundKey, '0');
  const storageBefore = snapshotStorage();

  await page.viewport(1280, 800);
  app = mountApp(root);
  const playground = page.getByRole('button', { name: 'Playground', exact: true });
  await expect.element(playground).toBeVisible();
  await playground.click();
  await assertPracticeGarage('Sports Car');
  if (audioInstances.length) expect(audioInstances[0]!.engineStarts).toEqual([]);
  await practiceStart().click();

  const first = await waitForPlaying(app);
  assertNoRaceChrome();
  expect(root.querySelector('.mode2__speed-value')?.textContent).toBe('0');
  expect(first.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 3, y: 0, heading: 0, archetype: 'sports', speed: 0, grounded: true, surface: 'road',
  });
  const audioAfterFirst = audioInstances.length;
  if (audioAfterFirst > 0) {
    expect(audioInstances[0]!.engineStarts).toEqual([ENGINE_VOICES.sports.idleHz, ENGINE_VOICES.sports.idleHz]);
  }

  // Accelerate, steer, and brake using keyboard input.
  const field = root.querySelector<HTMLElement>('.mode2__field')!;
  field.focus();
  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => first.getRaceState().cars[0].speed, { timeout: 6_000 }).toBeGreaterThan(0.5);
    expect(Number(root.querySelector('.mode2__speed-value')?.textContent)).toBeGreaterThan(0);
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }

  const speedBeforeBrake = first.getRaceState().cars[0].speed;
  await userEvent.keyboard('{KeyS>}');
  try {
    await expect.poll(() => first.getRaceState().cars[0].speed, { timeout: 5_000 }).toBeLessThan(speedBeforeBrake * 0.7);
  } finally {
    await userEvent.keyboard('{/KeyS}');
  }

  const headingBeforeSteer = first.getRaceState().cars[0].heading;
  await userEvent.keyboard('{KeyW>}{KeyD>}');
  try {
    await expect.poll(() => Math.abs(first.getRaceState().cars[0].heading - headingBeforeSteer), { timeout: 6_000 }).toBeGreaterThan(0.08);
  } finally {
    await userEvent.keyboard('{/KeyD}{/KeyW}');
  }

  // Exit restores launch focus to Playground, cleans up audio and preserves storage.
  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(playground).toBeVisible();
  await expect.element(playground).toHaveFocus();
  expect(root.querySelectorAll('.mode2')).toHaveLength(0);
  if (audioAfterFirst > 0) {
    expect(audioInstances[0]!.closeCalls).toBeGreaterThanOrEqual(1);
  }
  expect(snapshotStorage()).toEqual(storageBefore);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  // Restart fresh: stationary at Start / Finish, unaffected by previous session.
  const frozenFirst = { ...first.getRaceState().cars[0] };
  await playground.click();
  await assertPracticeGarage('Sports Car');
  await practiceCar('Truck').click();
  await assertPracticeGarage('Truck');
  await practiceStart().click();
  const second = await waitForPlaying(app);
  expect(second).not.toBe(first);
  assertNoRaceChrome();
  expect(second.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 3, y: 0, heading: 0, archetype: 'truck', speed: 0,
  });
  expect(root.querySelector('.mode2__speed-value')?.textContent).toBe('0');
  if (audioAfterFirst > 0) {
    expect(audioInstances.length).toBe(audioAfterFirst + 1);
    expect(audioInstances.at(-1)?.engineStarts).toEqual([ENGINE_VOICES.truck.idleHz, ENGINE_VOICES.truck.idleHz]);
  }
  await userEvent.keyboard('{KeyW>}');
  try {
    await expect.poll(() => second.getRaceState().cars[0].speed, { timeout: 6_000 }).toBeGreaterThan(0.4);
  } finally {
    await userEvent.keyboard('{/KeyW}');
  }
  expect(first.getRaceState().cars[0]).toEqual(frozenFirst);

  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(playground).toHaveFocus();
  await playground.click();
  await assertPracticeGarage('Sports Car');
  await practiceStart().click();
  const third = await waitForPlaying(app);
  expect(third.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 3, y: 0, heading: 0, archetype: 'sports', speed: 0,
  });
  await page.getByRole('button', { name: 'Leave Free Drive', exact: true }).click();
  await expect.element(playground).toHaveFocus();
  expect(snapshotStorage()).toEqual(storageBefore);

  // After exit, Time Trial and Split-screen retain their own targets, grid starts, countdown and progress.
  await page.getByRole('button', { name: '1 Player', exact: true }).click();
  await expect.element(page.getByRole('heading', { name: readyStarter.name, exact: true })).toBeVisible();
  await expect.element(practiceCar('Sports Car')).toBeChecked();
  await expect.element(practiceCar('Tilt')).toBeChecked();
  expect(root.querySelector('.mode2__garage-footer p')?.textContent).toContain('9.75');
  await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 10_000,
  }).toMatch(/^(prestart|playing)$/);
  expect(root.querySelector('.mode2__clock')).not.toBeNull();
  await page.getByRole('button', { name: 'Leave race', exact: true }).click();
  await expect.element(page.getByRole('button', { name: '1 Player', exact: true })).toHaveFocus();

  await page.getByRole('button', { name: '2 Player', exact: true }).click();
  await expect.element(page.getByRole('button', { name: 'Start Stage', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 10_000,
  }).toMatch(/^(prestart|playing)$/);
  expect(root.querySelectorAll('[aria-label="Player 2 view"]')).toHaveLength(1);
  expect(root.querySelector('.mode2__clock')).toBeNull();
  await page.getByRole('button', { name: 'Leave race', exact: true }).click();
  await expect.element(page.getByRole('button', { name: '2 Player', exact: true })).toHaveFocus();
});

test.each([
  [844, 390],
  [915, 412],
] as const)('keeps Playground Airfield touch driving unobscured and operable at %i×%i', {
  timeout: 30_000,
}, async (width, height) => {
  localStorage.setItem(CONTROL_SCHEME_KEY, 'keyboard');
  await page.viewport(width, height);
  app = mountApp(root);
  const playground = page.getByRole('button', { name: 'Playground', exact: true });
  await expect.element(playground).toBeVisible();

  const session = cdp();
  const tap = async (target: Element) => {
    const rect = expectInsideViewport(target, target.textContent ?? 'touch target');
    const frameRect = window.frameElement?.getBoundingClientRect();
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{
        x: (frameRect?.left ?? 0) + rect.left + rect.width / 2,
        y: (frameRect?.top ?? 0) + rect.top + rect.height / 2,
        id: 1, radiusX: 1, radiusY: 1, force: 1,
      }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  try {
    expect(window.matchMedia('(pointer: coarse)').matches).toBe(true);
    await tap(playground.element());
    await assertPracticeGarage('Sports Car');
    for (const id of CAR_IDS) expectInsideViewport(practiceCar(CAR_ARCHETYPES[id].name).element(), id);
    const choice = width === 844 ? 'Rally Car' : 'Family Car';
    await tap(practiceCar(choice).element());
    await assertPracticeGarage(choice);
    await tap(practiceStart().element());
    const drive = await waitForPlaying(app);
    expect(drive.getRaceState().cars[0]).toMatchObject({
      archetype: width === 844 ? 'rally' : 'family', x: 0, z: 3, speed: 0,
    });
  } finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }

  const handle = await waitForPlaying(app);
  assertNoRaceChrome();

  const driveCanvas = root.querySelector<HTMLCanvasElement>('.mode2__canvas')!;
  const canvasRect = driveCanvas.getBoundingClientRect();
  expect(canvasRect.width).toBeGreaterThanOrEqual(width - 2);
  expect(canvasRect.height).toBeGreaterThanOrEqual(height - 2);

  const speedEl = root.querySelector<HTMLElement>('.mode2__speed')!;
  const gas = page.getByRole('button', { name: 'Gas', exact: true });
  const brake = page.getByRole('button', { name: 'Brake', exact: true });
  const left = page.getByRole('button', { name: 'Steer left', exact: true });
  const right = page.getByRole('button', { name: 'Steer right', exact: true });
  const exit = page.getByRole('button', { name: 'Leave Free Drive', exact: true });
  const sound = root.querySelector<HTMLButtonElement>('.mode2__sound')!;

  const controlRects = [
    ['speed', expectInsideViewport(speedEl, 'speed')],
    ['left', expectInsideViewport(left.element(), 'Steer left')],
    ['right', expectInsideViewport(right.element(), 'Steer right')],
    ['brake', expectInsideViewport(brake.element(), 'Brake')],
    ['gas', expectInsideViewport(gas.element(), 'Gas')],
    ['exit', expectInsideViewport(exit.element(), 'Leave Free Drive')],
    ['sound', expectInsideViewport(sound, 'Sound')],
  ] as const;

  for (let i = 0; i < controlRects.length; i += 1) {
    for (let j = i + 1; j < controlRects.length; j += 1) {
      expect(
        rectsOverlap(controlRects[i]![1], controlRects[j]![1]),
        `${controlRects[i]![0]} vs ${controlRects[j]![0]} overlap at ${width}×${height}`,
      ).toBe(false);
    }
  }

  // Verify touch gas accelerates, steering turns, and brake decelerates.
  const press = (el: Element, id: number) =>
    el.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: id, button: 0, bubbles: true, cancelable: true }));
  const release = (id: number) =>
    window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: id, button: 0, bubbles: true, cancelable: true }));

  press(gas.element(), 10);
  try {
    await expect.poll(() => handle.getRaceState().cars[0].speed, { timeout: 6_000 }).toBeGreaterThan(0.5);
    expect(Number(root.querySelector('.mode2__speed-value')?.textContent)).toBeGreaterThan(0);
    const heading0 = handle.getRaceState().cars[0].heading;
    press(right.element(), 11);
    try {
      await expect.poll(() => Math.abs(handle.getRaceState().cars[0].heading - heading0), { timeout: 6_000 }).toBeGreaterThan(0.08);
    } finally {
      release(11);
    }
  } finally {
    release(10);
  }

  const speedBeforeBrake = handle.getRaceState().cars[0].speed;
  press(brake.element(), 12);
  try {
    await expect.poll(() => handle.getRaceState().cars[0].speed, { timeout: 5_000 }).toBeLessThan(speedBeforeBrake * 0.7);
  } finally {
    release(12);
  }

  await exit.click();
  await expect.element(playground).toBeVisible();
  await expect.element(playground).toHaveFocus();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem(CONTROL_SCHEME_KEY)).toBe('keyboard');
});
