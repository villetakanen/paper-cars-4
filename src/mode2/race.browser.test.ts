import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { ROAD_SURFACE_Y, STARTER_CITY, type CityDefinition } from '../city/index.js';
import { HEIGHT_STEP } from '../city/profile.js';
import { CAR_ARCHETYPES } from './cars.js';
import {
  CAMERA_BACK_DISTANCE,
  CAMERA_CLOSE_FOV,
  CAMERA_HEIGHT_ABOVE_ROAD,
  shortestAngleDelta,
} from './camera.js';
import { mountMode2, type Mode2Handle } from './mountMode2.js';
import { getRaceStartCue } from './race.js';
import { formatRaceTime } from './timeTrial.js';

const city: CityDefinition = {
  id: 'saved-race',
  name: 'Saved Race',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => z === -2
    ? { x: 8, z, pieceId: 'tunnel-open', rotation: 90 }
    : { x: 8, z, pieceId: 'pavement-road', rotation: 0 }),
  markers: {
    startFinish: { x: 8, z: 0 },
    routeCheckpoints: [{ x: 8, z: -1 }, { x: 8, z: -2 }],
    repairSlots: [{ x: 8, z: 1 }],
  },
};

function keyboard(type: 'keydown' | 'keyup', ...codes: string[]): Promise<void> {
  return userEvent.keyboard(codes.map((code) => type === 'keydown' ? `[${code}>]` : `[/${code}]`).join(''));
}

async function startRace(mode: Mode2Handle): Promise<void> {
  await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
  expect(await mode.ready).toBe(true);
}

async function waitForGo(mode: Mode2Handle): Promise<void> {
  await expect.poll(() => mode.getRaceState().prestartRemainingSeconds, { timeout: 5000 }).toBe(0);
}

// Vitest's keyboard shorthand re-presses an already held key between calls.
// Send trusted Chromium key events without that implicit keyup across focus changes.
async function sendEnter(type: 'keyDown' | 'keyUp', autoRepeat = false): Promise<void> {
  await cdp().send('Input.dispatchKeyEvent', {
    type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat,
    ...(type === 'keyDown' ? { text: '\r' } : {}),
  });
}

async function sendThrottle(type: 'keyDown' | 'keyUp', autoRepeat = false): Promise<void> {
  await cdp().send('Input.dispatchKeyEvent', {
    type, key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, autoRepeat,
    ...(type === 'keyDown' ? { text: 'w' } : {}),
  });
}

const raceResults = () => page.getByRole('region', { name: 'Race results', exact: true });

function expectFullViewport(root: HTMLElement): void {
  expect(root.querySelector('.mode2__header')).toBeNull();
  const canvas = root.querySelector('canvas')!;
  expect(canvas.getBoundingClientRect()).toMatchObject({ x: 0, y: 0, width: innerWidth, height: innerHeight });
}

async function leaveByKeyboard(key: 'Space' | 'Enter'): Promise<void> {
  const leave = page.getByRole('button', { name: 'Leave race', exact: true });
  await expect.element(leave).toHaveLength(1);
  await userEvent.keyboard('{Tab}');
  await expect.element(leave).toHaveFocus();
  expect(getComputedStyle(leave.element()).outlineStyle).toBe('solid');
  await userEvent.keyboard(`[${key}]`);
}

// Read the real framebuffer during each draw, before Chromium discards it. Project onto
// the road diamond (or the roof diamond under cover), not the HUD or an arbitrary pane pixel.
function observeCheckpointPaint(onDraw?: () => void) {
  let drawnScene: THREE.Scene | undefined;
  const panes: string[][] = [];
  const limeCenters: (boolean | null)[][] = [];
  const activeCues: boolean[][] = [];
  const viewport = new THREE.Vector4();
  const point = new THREE.Vector3();
  const pixel = new Uint8Array(4);
  const spy = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene, camera) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    drawnScene = scene;
    onDraw?.();
    renderer.getCurrentViewport(viewport);
    const gl = renderer.getContext();
    const paint: string[] = [];
    const cues: boolean[] = [];
    const centers: (boolean | null)[] = [];
    const readAt = (glyph: THREE.Object3D, x: number, y: number, z: number) => {
      glyph.localToWorld(point.set(x, y, z)).project(camera);
      if (Math.abs(point.x) >= 1 || Math.abs(point.y) >= 1 || Math.abs(point.z) >= 1) return false;
      gl.readPixels(Math.floor(viewport.x + (point.x + 1) * viewport.z / 2),
        Math.floor(viewport.y + (point.y + 1) * viewport.w / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return true;
    };
    for (const marker of scene.children) {
      if (marker.userData.markerType !== 'route-checkpoint') continue;
      const glyph = marker.getObjectByName('checkpoint-roof-glyph') ?? marker.getObjectByName('checkpoint-road-glyph')!;
      const order = marker.userData.order - 1;
      cues[order] = marker.getObjectByName('checkpoint-occluded-accent')!.visible;
      // In an unobstructed view the center is ivory, not the lime of the occluded echo.
      centers[order] = readAt(glyph, 0, 0.006, 0)
        ? pixel[0]! > 150 && pixel[1]! > 200 && pixel[1]! > pixel[0]! + 15 && pixel[2]! < 115
        : null;
      let color = 'hidden';
      for (const [x, z] of [[0.11, 0], [-0.11, 0], [0, 0.1], [0, -0.1]] as const) {
        if (!readAt(glyph, x, 0.002, z)) continue;
        const [r, g, b] = [pixel[0]!, pixel[1]!, pixel[2]!];
        if (r > 190 && g > 230 && b < 90) { color = 'active'; break; }
        if (r < 120 && g > 160 && b > 185) color = 'ordinary';
      }
      paint[order] = color;
    }
    const stacked = renderer.domElement.parentElement?.classList.contains('mode2__field--stacked');
    const pane = (stacked ? viewport.y === 0 : viewport.x > 0) ? 1 : 0;
    panes[pane] = paint;
    limeCenters[pane] = centers;
    activeCues[pane] = cues;
  });
  return { panes, limeCenters, activeCues, get scene() { return drawnScene; }, restore: () => spy.mockRestore() };
}

test.each(['time-trial', 'split-screen'] as const)(
  'keeps the starter slope and followed car in view in %s',
  { timeout: 20_000 },
  async (kind) => {
    const root = document.createElement('div');
    document.body.append(root);
    const approach: CityDefinition = { ...STARTER_CITY, markers: { ...STARTER_CITY.markers,
      startFinish: { x: 0, z: 0 } } };
    const mode = mountMode2(root, approach, { mode: kind, onLeave: () => {} });
    const slopedShadows = new Set<THREE.Mesh>();
    const crested = new Set<number>();
    const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
      if (!renderer.domElement.matches('.mode2__canvas')) return;
      for (const [player, car] of mode.getRaceState().cars.entries()) {
        if (car!.z < -2.55 && Math.abs(car!.y - HEIGHT_STEP) < 1e-8 && car!.grounded) crested.add(player);
      }
      const shadows = scene.getObjectsByProperty('name', 'car-contact-shadow') as THREE.Mesh[];
      for (const shadow of shadows) {
        const vertices = shadow.geometry.getAttribute('position');
        for (let i = 0; i < vertices.count; i += 1) {
          if (Math.abs(vertices.getY(i)) > 0.001) slopedShadows.add(shadow);
        }
      }
    });
    const keys = kind === 'time-trial' ? ['KeyW'] : ['KeyW', 'ArrowUp'];
    function expectFollowedCarsInView() {
      for (const [player, pose] of mode.getCameraPoses().entries()) {
        const car = mode.getRaceState().cars[player]!;
        const camera = new THREE.PerspectiveCamera(pose!.fov, kind === 'time-trial' ? 1.6 : 0.8, 0.1, 80);
        camera.position.set(pose!.position.x, pose!.position.y, pose!.position.z);
        camera.lookAt(pose!.target.x, pose!.target.y, pose!.target.z);
        camera.updateMatrixWorld();
        const point = new THREE.Vector3(car.x, car.y + CAR_ARCHETYPES[car.archetype].height / 2, car.z).project(camera);
        expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThan(0.85);
      }
    }
    try {
      await startRace(mode);
      await keyboard('keydown', ...keys);
      await waitForGo(mode);
      await expect.poll(() => mode.getRaceState().cars.every((car) => car!.z < -1.75), { timeout: 5000 }).toBe(true);
      const { cars } = mode.getRaceState();
      expect(cars.every((car) => car!.grounded && car!.y >= HEIGHT_STEP / 4)).toBe(true);
      expectFollowedCarsInView();
      await expect.poll(() => crested.size, { timeout: 5000 }).toBe(cars.length);
      expect(slopedShadows.size).toBe(cars.length);
      expectFollowedCarsInView();
    } finally {
      await keyboard('keyup', ...keys);
      draw.mockRestore();
      mode.dispose();
      root.remove();
    }
  },
);

test('drives both split-screen cars with independent checkpoint paint, finishes, and leaves', { tags: ['smoke'], timeout: 20_000 }, async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let left = false;
  const mode = mountMode2(root, city, { onLeave: () => { left = true; } });
  let firstActiveSpeed: number | undefined;
  const paint = observeCheckpointPaint(() => {
    const { cars, elapsedSeconds, stepRemainderSeconds } = mode.getRaceState();
    // The first GO frame can have only a fractional tick accumulated.
    if (elapsedSeconds - stepRemainderSeconds > 1e-12) firstActiveSpeed ??= cars[0].speed;
  });
  try {
    await expect.element(page.getByRole('heading', { name: city.name })).toBeVisible();
    const p1 = page.getByRole('radiogroup', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('radiogroup', { name: 'Player 2', exact: true });
    const p1Jeep = p1.getByRole('radio', { name: 'Jeep', exact: true });
    const p2Jeep = p2.getByRole('radio', { name: 'Jeep', exact: true });
    await expect.element(p1.getByRole('radio')).toHaveLength(4);
    await expect.element(p2.getByRole('radio')).toHaveLength(4);
    await expect.element(p1).toHaveAccessibleDescription('WASD · Left Shift or Space to drift');
    await expect.element(p2).toHaveAccessibleDescription('Arrow keys · Right Shift or Enter to drift');
    await expect.element(p1Jeep).toHaveAccessibleDescription(/speed\s*1\/4.*drift\s*1\/4.*grip\s*4\/4/i);
    await userEvent.keyboard('{Tab}{ArrowLeft}');
    const p1Rally = p1.getByRole('radio', { name: 'Rally Car', exact: true });
    await expect.element(p1Rally).toHaveFocus();
    await expect.element(p1Rally).toBeChecked();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(p1Jeep).toHaveFocus();
    await expect.element(p1Jeep).toBeChecked();
    await expect.element(p2.getByRole('radio', { name: 'Sports Car' })).toBeChecked();
    await userEvent.keyboard('{Tab}');
    await expect.element(p2.getByRole('radio', { name: 'Sports Car' })).toHaveFocus();
    const p2Rally = p2.getByRole('radio', { name: 'Rally Car', exact: true });
    await p2Rally.click();
    await expect.element(p2Rally).toBeChecked();
    await p1Rally.click();
    await expect.element(p1Rally).toBeChecked();
    await expect.element(p2Rally).toBeChecked();
    await p1Jeep.click();
    await p2Jeep.click();
    await expect.element(p1Jeep).toBeChecked();
    await expect.element(p2Jeep).toBeChecked();
    expect(root.querySelector('.mode2__canvas')).toBeNull();
    const garageKey = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener('keydown', garageKey, { once: true });
    await sendThrottle('keyDown');
    expect(garageKey).toHaveReturnedWith(false);
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'garage');
    await startRace(mode);
    expectFullViewport(root);
    const p1View = page.getByRole('region', { name: 'Player 1 view' });
    const p2View = page.getByRole('region', { name: 'Player 2 view' });
    await expect.element(p1View.getByText('P1', { exact: true })).toBeVisible();
    await expect.element(p2View.getByText('P2', { exact: true })).toBeVisible();
    await expect.element(p1View.getByText('0 / 2', { exact: true })).toBeVisible();
    await expect.element(p2View.getByText('0 / 2', { exact: true })).toBeVisible();
    expect(root.querySelector('.mode2__clock')).toBeNull();
    expect(root.querySelector('.mode2__best')).toBeNull();
    await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
    await expect.element(page.getByRole('region', { name: 'Player 2 view' })).toBeVisible();
    expect(mode.getRaceState().cars.map((car) => [car?.archetype, Math.round(car?.x ?? 0), car?.z]))
      .toEqual([['jeep', 8, 0], ['jeep', 8, 0]]);

    expect(paint.panes.map((pane) => pane[0])).toEqual(['active', 'active']);
    expect(paint.limeCenters.map((pane) => pane[0])).toEqual([false, false]);
    const grid = mode.getRaceState();
    const cue = page.getByRole('status').element();
    expect(getRaceStartCue(grid)).toBe(3);
    expect(cue.textContent).toBe('3');
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'prestart');
    await sendThrottle('keyDown', true);
    await keyboard('keydown', 'KeyA', 'ArrowRight');
    for (const number of [2, 1]) {
      await expect.poll(() => getRaceStartCue(mode.getRaceState()), { timeout: 2500 }).toBe(number);
      expect(cue.textContent).toBe(String(number));
      expect(mode.getRaceState()).toMatchObject({ cars: grid.cars, elapsedSeconds: 0, finishSeconds: null });
    }
    await keyboard('keyup', 'KeyA', 'ArrowRight');
    // No fresh throttle press since Garage. P2 stays at the grid so the
    // independent-checkpoint journey can still distinguish the panes.
    await waitForGo(mode);
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'playing');
    // Rendering may skip the short GO! window, but must show the current cue, not replay it.
    expect(cue.textContent).toBe(getRaceStartCue(mode.getRaceState()) ?? '');
    await expect.poll(() => firstActiveSpeed ?? 0).toBeGreaterThan(0);
    expect(mode.getRaceState().cars[1]).toEqual(grid.cars[1]);
    await expect.poll(() => paint.activeCues, { interval: 16, timeout: 5000 })
      .toEqual([[false, true], [true, false]]);
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 0]);
    expect(cue.textContent).toBe('');
    expect(paint.activeCues).toEqual([[false, false], [true, false]]);
    await expect.element(page.getByRole('region', { name: 'Player 1 view' }).getByText('Next: Start / Finish')).toBeVisible();
    expect(Math.abs(readArrowRadians(root, 1))).toBeGreaterThan(2.9);
    expect(Math.abs(readArrowRadians(root, 2))).toBeLessThan(0.15);

    await expect.element(p1View.getByText('2 / 2', { exact: true })).toBeVisible();
    await expect.element(p2View.getByText('0 / 2', { exact: true })).toBeVisible();
    // Enter is a driving key with the field focused, not activation of the corner exit.
    await keyboard('keydown', 'ArrowUp');
    await sendEnter('keyDown');
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 2]);
    await sendThrottle('keyUp');
    await keyboard('keyup', 'ArrowUp');
    await keyboard('keydown', 'KeyS');
    const results = raceResults();
    const heading = results.getByRole('heading', { name: 'Player 1 wins', exact: true });
    await expect.element(heading, { timeout: 5000 }).toHaveFocus();
    const finished = mode.getRaceState();
    expect(finished.winner).toBe(0);
    expect(results.element()).toHaveAttribute('data-winner', '1');
    expect(results.element().querySelector('.mode2__result-time')).toHaveTextContent(
      `Winning time${formatRaceTime(finished.finishSeconds!)}`,
    );
    expect([...results.element().querySelectorAll('.mode2__result-progress')].map((metric) => metric.textContent))
      .toEqual(['Player 1 checkpoints2 / 2', 'Player 2 checkpoints2 / 2']);
    expectFullViewport(root);
    await keyboard('keyup', 'KeyS');

    // Enter was held as P2's handbrake. Repeat it first on the results heading,
    // then on REMATCH itself, without releasing the original press.
    await sendEnter('keyDown', true);
    await expect.element(heading).toHaveFocus();
    const rematch = results.getByRole('button', { name: 'Rematch', exact: true });
    await userEvent.keyboard('{Tab}');
    await expect.element(rematch).toHaveFocus();
    expect(getComputedStyle(rematch.element()).outlineStyle).toBe('solid');
    const repeats: boolean[] = [];
    rematch.element().addEventListener('keydown', (event) => {
      const key = event as KeyboardEvent;
      if (key.code === 'Enter' && key.isTrusted) repeats.push(key.repeat);
    });
    await sendEnter('keyDown', true);
    expect(repeats).toEqual([true]);
    await expect.element(rematch).toHaveFocus();
    expect(mode.getRaceState()).toEqual(finished);

    const canvas = root.querySelector('canvas');
    const scene = paint.scene;
    await sendEnter('keyUp');
    await userEvent.keyboard('{Enter}');
    await expect.element(results).not.toBeInTheDocument();
    expect(root.querySelector('canvas')).toBe(canvas);
    expect(paint.scene).toBe(scene);
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'prestart');
    expect(getRaceStartCue(mode.getRaceState())).toBe(3);
    expect(mode.getRaceState()).toMatchObject({ cars: grid.cars, elapsedSeconds: 0, finishSeconds: null, winner: null });
    expect(cue.textContent).toBe('3');
    expect(p1View.getByText('0 / 2', { exact: true }).element()).toBeVisible();
    expect(p2View.getByText('0 / 2', { exact: true }).element()).toBeVisible();
    await leaveByKeyboard('Space');
    expect(left).toBe(true);
    expect(root.children).toHaveLength(0);
  } finally {
    await sendEnter('keyUp');
    await sendThrottle('keyUp');
    await keyboard('keyup', 'ArrowUp', 'KeyA', 'ArrowRight', 'KeyS');
    paint.restore();
    mode.dispose();
    root.remove();
  }
});

const blockedCity: CityDefinition = {
  ...city,
  blocks: [
    { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    { x: 0, z: -1, pieceId: 'building-corner-house', rotation: 270 },
    { x: 0, z: -2, pieceId: 'pavement-road', rotation: 0 },
    { x: 0, z: 1, pieceId: 'pavement-road', rotation: 0 },
    { x: 1, z: 0, pieceId: 'pavement-road', rotation: 0 },
  ],
  markers: {
    startFinish: { x: 0, z: 0 },
    routeCheckpoints: [{ x: 0, z: 1 }, { x: 0, z: -2 }],
    repairSlots: [{ x: 1, z: 0 }],
  },
};

test('shows the next checkpoint through the building directly ahead of the north-facing Time Trial start', async () => {
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, {
    ...blockedCity,
    markers: { ...blockedCity.markers, routeCheckpoints: [{ x: 0, z: -2 }] },
  }, { mode: 'time-trial', onLeave: () => {} });
  const paint = observeCheckpointPaint();
  try {
    await startRace(mode);
    expectFullViewport(root);
    expect(paint.limeCenters).toEqual([[true]]);
  } finally {
    paint.restore();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('shows an occluded next checkpoint only in the stacked pane that needs it', { timeout: 15_000 }, async () => {
  await page.viewport(690, 800);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, blockedCity, { onLeave: () => {} });
  const paint = observeCheckpointPaint();
  try {
    await startRace(mode);
    expectFullViewport(root);
    expect(root.querySelector('.mode2__field--stacked')).not.toBeNull();
    expect(paint.panes.map((pane) => pane[1])).toEqual(['hidden', 'hidden']);
    expect(paint.limeCenters).toEqual([[null, false], [null, false]]);
    expect(Math.abs(readArrowRadians(root, 1))).toBeGreaterThan(2.9);
    expect(Math.abs(readArrowRadians(root, 2))).toBeGreaterThan(2.9);

    // Player 1 reverses south across checkpoint 1 without turning the camera away from the building.
    await waitForGo(mode);
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared))
      .toEqual([1, 0]);
    await keyboard('keyup', 'KeyS');
    // Move back toward the building so checkpoint 2 is inside the follow camera's frustum.
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => paint.limeCenters.map((pane) => pane[1]), { timeout: 5000 }).toEqual([true, false]);
    expect(paint.panes[1]?.[1]).toBe('hidden');
    expect(Math.abs(readArrowRadians(root, 1))).toBeLessThan(0.15);
    expect(Math.abs(readArrowRadians(root, 2))).toBeGreaterThan(2.9);
  } finally {
    await keyboard('keyup', 'KeyS', 'KeyW');
    paint.restore();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('keeps both keyboard guides readable in short split panes across the responsive breakpoint', async () => {
  await page.viewport(390, 200);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, city, { onLeave: () => {} });
  try {
    await startRace(mode);
    await document.fonts.ready;
    const field = root.querySelector('.mode2__field')!;
    const panels = [...root.querySelectorAll('.mode2__panel')];
    const leave = root.querySelector('.mode2__race-leave')!;
    const keys = [['W', 'A', 'S', 'D', 'L Shift', 'Space'], ['↑', '←', '↓', '→', 'R Shift', 'Enter']];
    expect(panels).toHaveLength(2);
    await waitForGo(mode);
    for (const width of [390, 720, 719, 390]) {
      await page.viewport(width, 200);
      const stacked = width < 720;
      await expect.poll(() => field.classList.contains('mode2__field--stacked')).toBe(stacked);
      expectFullViewport(root);
      expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'playing');
      for (const [index, panel] of panels.entries()) {
        const pane = panel.getBoundingClientRect();
        expect(pane).toMatchObject(stacked
          ? { x: 0, y: index * 100, width, height: 100 }
          : { x: index * 360, y: 0, width: 360, height: 200 });
        const guide = panel.querySelector('.mode2__controls')!;
        const caps = [...guide.querySelectorAll('kbd')];
        expect(caps.map((cap) => cap.textContent)).toEqual(keys[index]);
        const hudTop = panel.querySelector('.mode2__hud-top')!.getBoundingClientRect();
        const exit = leave.getBoundingClientRect();
        for (const item of [guide, ...guide.querySelectorAll('.mode2__key-group'), ...caps]) {
          const label = `${width}×200 / P${index + 1} / ${item.textContent}`;
          expect(item.checkVisibility({ opacityProperty: true, visibilityProperty: true }), label).toBe(true);
          const bounds = item.getBoundingClientRect();
          expect(bounds.width, label).toBeGreaterThan(0);
          expect(bounds.height, label).toBeGreaterThan(0);
          expect(bounds.left, label).toBeGreaterThanOrEqual(pane.left);
          expect(bounds.right, label).toBeLessThanOrEqual(pane.right);
          expect(bounds.top, label).toBeGreaterThanOrEqual(hudTop.bottom);
          expect(bounds.bottom, label).toBeLessThanOrEqual(pane.bottom);
          expect(bounds.right <= exit.left || bounds.bottom <= exit.top || bounds.top >= exit.bottom, label).toBe(true);
        }
      }
    }
  } finally {
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('covers the framebuffer with both split-screen panes at DPR 1.4 after the shadow pass', async () => {
  const pixelRatio = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1.4);
  const root = document.createElement('div');
  root.style.width = '720px';
  document.body.append(root);
  const mode = mountMode2(root, city, { onLeave: () => {} });
  const panes: Array<{ viewport: number[]; scissor: number[] }> = [];
  let bufferWidth = 0;
  let bufferHeight = 0;
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    if (panes.length === 2) return;
    // Observe the actual GL state after Three.js has restored the canvas render target.
    const gl = renderer.getContext();
    bufferWidth = gl.drawingBufferWidth;
    bufferHeight = gl.drawingBufferHeight;
    panes.push({ viewport: Array.from(gl.getParameter(gl.VIEWPORT)), scissor: Array.from(gl.getParameter(gl.SCISSOR_BOX)) });
  });
  try {
    await startRace(mode);
    expect(bufferWidth).toBe(1007);
    const left = [0, 0, 504, bufferHeight];
    const right = [504, 0, 503, bufferHeight];
    expect(panes).toEqual([{ viewport: left, scissor: left }, { viewport: right, scissor: right }]);
  } finally {
    draw.mockRestore();
    pixelRatio.mockRestore();
    mode.dispose();
    root.remove();
  }
});

test.each(['side-by-side', 'stacked'] as const)('renders low chase framing and pane-local cutaways with split=%s', { timeout: 15_000 }, async (layout) => {
  const originalUrl = window.location.href;
  const url = new URL(originalUrl);
  url.searchParams.set('split', layout);
  history.replaceState(history.state, '', url);
  const pixelRatio = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1.5);
  const root = document.createElement('div');
  root.style.width = '701px';
  document.body.append(root);
  const mode = mountMode2(root, {
    ...city,
    blocks: [...city.blocks.map((block) => block.z === 1
      ? { ...block, pieceId: 'building-corner-house' as const, rotation: 0 as const } : block),
    { x: 9, z: 0, pieceId: 'pavement-road', rotation: 0 }],
    markers: { ...city.markers, repairSlots: [{ x: 9, z: 0 }] },
  }, { onLeave: () => {} });
  const stacked = layout === 'stacked';
  const panes: Array<{
    viewport: number[]; fov: number; aspect: number; eye: THREE.Vector3;
    outline: number[]; buildingVisible: boolean;
  }> = [];
  let building: THREE.Object3D | undefined;
  let canvasSize: number[] = [];
  const viewport = new THREE.Vector4();
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene, camera) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    renderer.getCurrentViewport(viewport);
    const pane = (stacked ? viewport.y === 0 : viewport.x > 0) ? 1 : 0;
    building = scene.getObjectByName('city-blocks')?.children.find((block) => block.position.z === 1);
    const hull = scene.getObjectByName('graphic-hull') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    canvasSize = [renderer.domElement.width, renderer.domElement.height];
    panes[pane] = {
      viewport: viewport.toArray(), fov: (camera as THREE.PerspectiveCamera).fov,
      aspect: (camera as THREE.PerspectiveCamera).aspect, eye: camera.position.clone(),
      outline: hull.material.uniforms.uViewportSize!.value.toArray(), buildingVisible: building!.visible,
    };
  });
  try {
    await startRace(mode);
    expect(root.querySelector('.mode2__field--stacked') !== null).toBe(stacked);
    const panels = [...root.querySelectorAll('.mode2__panel')].map((panel) => panel.getBoundingClientRect());
    const first = panes[0]!.viewport;
    const second = panes[1]!.viewport;
    const [width, height] = canvasSize as [number, number];
    if (stacked) {
      expect(first).toEqual([0, second[3], width, height - second[3]!]);
      expect(second.slice(0, 3)).toEqual([0, 0, width]);
      expect(panels[0]!.height).toBe(Math.floor((panels[0]!.height + panels[1]!.height) / 2));
    } else {
      expect(first.slice(0, 2)).toEqual([0, 0]);
      expect(first[3]).toBe(height);
      expect(second).toEqual([first[2], 0, width - first[2]!, height]);
      expect(panels.map((panel) => panel.width)).toEqual([350, 351]);
    }
    for (const pane of panes) {
      expect(pane.fov).toBe(CAMERA_CLOSE_FOV);
      expect(pane.eye.y).toBeCloseTo(ROAD_SURFACE_Y + CAMERA_HEIGHT_ABOVE_ROAD);
      expect(pane.eye.z).toBeCloseTo(CAMERA_BACK_DISTANCE);
      expect(pane.aspect).toBe(pane.viewport[2]! / pane.viewport[3]!);
      expect(pane.outline).toEqual(pane.viewport.slice(2).map((dimension) => dimension / 1.5));
    }
    // At the closer chase distance the cameras start clear of the townhouse.
    // Reverse both cars so its wall actually intervenes in each pane.
    const walls = new THREE.Box3().setFromObject(building!.getObjectByName('building-walls')!);
    expect(panes.map((pane) => pane.buildingVisible)).toEqual([true, true]);
    await waitForGo(mode);
    await keyboard('keydown', 'KeyS', 'ArrowDown');
    await expect.poll(() => panes.map((pane) => pane.buildingVisible)).toEqual([false, false]);
    await keyboard('keyup', 'KeyS', 'ArrowDown');
    expect(panes.every(({ eye }) => walls.containsPoint(eye))).toBe(true);
    expect(building?.visible).toBe(true); // The shared root (including its ink) is restored after the draws.

    await keyboard('keydown', 'KeyW');
    await expect.poll(() => panes.map((pane) => pane.buildingVisible)).toEqual([true, false]);
    await expect.poll(() => panes[0]!.fov).toBeGreaterThan(CAMERA_CLOSE_FOV + 1);
    expect(panes[0]!.fov).toBeCloseTo(mode.getCameraPoses()[0].fov);
    // P2 can still be settling after reversing into the wall.
    expect(panes[1]!.fov).toBeCloseTo(mode.getCameraPoses()[1]!.fov);
    expect(panes[1]!.fov).toBeLessThan(panes[0]!.fov);
    expect(panes.map((pane) => pane.buildingVisible)).toEqual([true, false]);
    expect(building?.visible).toBe(true);

    const hull = building!.getObjectByName('graphic-hull') as THREE.Mesh;
    const creases = building!.getObjectByName('graphic-creases') as THREE.LineSegments;
    expect(hull.parent).toBeInstanceOf(THREE.Mesh);
    expect(creases.parent).toBeInstanceOf(THREE.Mesh);
    const wall = building!.getObjectByName('building-walls') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    expect(wall.material.map).toBeInstanceOf(THREE.DataTexture);
    const disposeLayers = [(hull.parent as THREE.Mesh).geometry, hull.geometry, creases.geometry, wall.material.map!]
      .map((resource) => vi.spyOn(resource, 'dispose'));
    mode.dispose();
    for (const dispose of disposeLayers) {
      expect(dispose).toHaveBeenCalledOnce();
      dispose.mockRestore();
    }
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyS', 'ArrowDown');
    draw.mockRestore();
    pixelRatio.mockRestore();
    mode.dispose();
    root.remove();
    history.replaceState(history.state, '', originalUrl);
  }
});

// This journey creates three race renderers and now also renders Garage previews between visits.
test('finishes a Time Trial with the keyboard and restores the city best on remount', { timeout: 25_000 }, async () => {
  const soloCity = { ...city, id: 'receiver-solo-browser-fixture' };
  const bestKey = `paper-cars-4.time-trial-best:${soloCity.id}`;
  const libraryBefore = localStorage.getItem('paper-cars-4.saved-cities');
  localStorage.removeItem(bestKey);
  const root = document.createElement('div');
  document.body.append(root);
  const left = vi.fn();
  const options = { mode: 'time-trial' as const, onLeave: left };
  let mode = mountMode2(root, soloCity, options);
  const paint = observeCheckpointPaint();
  try {
    await expect.element(page.getByText('Local best: —')).toBeVisible();
    await expect.element(page.getByRole('radiogroup', { name: 'Player 2', exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByRole('heading', { name: 'Choose your car' })).toHaveFocus();
    await expect.element(page.getByRole('radio', { name: 'Sports Car', exact: true })).toBeChecked();
    const soloPreview = root.querySelectorAll('.mode2__garage-media');
    expect(soloPreview).toHaveLength(1);
    await expect.element(page.elementLocator(soloPreview[0]!)).toHaveAttribute('data-preview-state', 'ready');
    const jeep = page.getByRole('radio', { name: 'Jeep' });
    // Native radio keyboard navigation must not accidentally start the race.
    await userEvent.keyboard('{Tab}{ArrowRight}{ArrowRight}');
    await expect.element(jeep).toBeChecked();
    await expect.element(jeep).toHaveFocus();
    expect(getComputedStyle(jeep.element().nextElementSibling!).outlineStyle).toBe('solid');
    expect(root.querySelector('.mode2__canvas')).toBeNull();
    await userEvent.keyboard('{Tab}');
    const start = page.getByRole('button', { name: 'Start Stage', exact: true });
    await expect.element(start).toHaveFocus();
    expect(getComputedStyle(start.element()).outlineStyle).toBe('solid');
    await userEvent.keyboard('{Enter}');
    expect(await mode.ready).toBe(true);
    expect(root.querySelector('.mode2__field--solo')).not.toBeNull();
    await expect.element(page.elementLocator(root.querySelector('.mode2__best')!)).toHaveTextContent('Local Best: —');
    expect(mode.getRaceState().cars.map((car) => car?.archetype)).toEqual(['jeep']);
    expect(mode.getCameraStates()).toHaveLength(1);
    expect(mode.getCameraPoses()).toHaveLength(1);
    expect(mode.getRaceState().cars[0]).toMatchObject({ x: 8, z: 0 });
    expect(paint.panes[0]?.[0]).toBe('active');

    await waitForGo(mode);
    await keyboard('keydown', 'ArrowUp');
    await expect.poll(() => mode.getRaceState().elapsedSeconds).toBeGreaterThan(0.25);
    await keyboard('keyup', 'ArrowUp');
    expect(mode.getRaceState().cars[0].z).toBe(0);
    expect(localStorage.getItem(bestKey)).toBeNull();

    await keyboard('keydown', 'KeyW');
    await expect.poll(() => paint.activeCues, { interval: 16, timeout: 5000 }).toEqual([[false, true]]);
    await expect.poll(() => mode.getRaceState().cars[0].checkpointsCleared, { timeout: 5000 }).toBe(2);
    expect(paint.activeCues).toEqual([[false, false]]);
    await keyboard('keyup', 'KeyW');
    await expect.element(page.getByText('Next: Start / Finish')).toBeVisible();
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => mode.getRaceState().finishSeconds, { timeout: 5000 }).not.toBeNull();
    await keyboard('keyup', 'KeyS');
    const final = mode.getRaceState().finishSeconds!;
    const results = raceResults();
    await expect.element(results.getByRole('heading', { name: 'Time Trial complete', exact: true })).toBeVisible();
    expect(results.element()).toHaveAttribute('data-new-best', 'true');
    expect(results.element().querySelector('.mode2__result-time')).toHaveTextContent(`Final time${formatRaceTime(final)}`);
    expect(results.element().querySelector('.mode2__result-best')).toHaveTextContent(`Best${formatRaceTime(final)}New personal best`);
    const clock = page.elementLocator(root.querySelector('.mode2__clock')!);
    await expect.element(clock).toHaveTextContent(`Final time: ${formatRaceTime(final)}`);
    await expect.element(page.elementLocator(root.querySelector('.mode2__best')!)).toHaveTextContent(`Local Best: ${formatRaceTime(final)}`);
    expect(JSON.parse(localStorage.getItem(bestKey)!)).toBe(final);
    const finishedScene = paint.scene!;
    await results.getByRole('button', { name: 'Garage', exact: true }).click();
    expect(finishedScene.children).toHaveLength(0);
    await expect.element(page.getByRole('heading', { name: 'Choose your car' })).toHaveFocus();
    await expect.element(page.getByRole('heading', { name: soloCity.name })).toBeVisible();
    await expect.element(jeep).toBeChecked();
    await expect.element(page.getByRole('radiogroup', { name: 'Player 2', exact: true })).not.toBeInTheDocument();
    await userEvent.keyboard('{Tab}{ArrowLeft}');
    await expect.element(page.getByRole('radio', { name: 'Family Car' })).toBeChecked();
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'garage');
    expect(root.querySelector('.mode2__canvas')).toBeNull();
    await expect.element(results).not.toBeInTheDocument();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    const leave = page.getByRole('button', { name: 'Leave race', exact: true });
    await expect.element(leave).toHaveFocus();
    expect(getComputedStyle(leave.element()).outlineStyle).toBe('solid');
    await startRace(mode);
    expect(paint.scene).not.toBe(finishedScene);
    expect(mode.getRaceState().cars[0].archetype).toBe('family');
    expect(paint.panes[0]?.[0]).toBe('active');
    await leaveByKeyboard('Enter');
    expect(left).toHaveBeenCalledOnce();

    mode = mountMode2(root, { ...soloCity, name: 'Same saved city, edited' }, options);
    await expect.element(page.getByText(`Local best: ${formatRaceTime(final)}`)).toBeVisible();
    await startRace(mode);
    expect(paint.panes[0]?.[0]).toBe('active');
    await expect.element(page.elementLocator(root.querySelector('.mode2__best')!)).toHaveTextContent(`Local Best: ${formatRaceTime(final)}`);
    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(JSON.parse(localStorage.getItem(bestKey)!)).toBe(final);
    expect(localStorage.getItem('paper-cars-4.saved-cities')).toBe(libraryBefore);
  } finally {
    await keyboard('keyup', 'ArrowUp', 'KeyW', 'KeyS');
    paint.restore();
    mode.dispose();
    root.remove();
    localStorage.removeItem(bestKey);
  }
});

test('updates each split-screen Garage preview and stats independently and starts with both choices', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, city, { onLeave: () => {} });
  try {
    const p1 = page.getByRole('radiogroup', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('radiogroup', { name: 'Player 2', exact: true });
    const p1Sports = p1.getByRole('radio', { name: 'Sports Car', exact: true });
    const p1Jeep = p1.getByRole('radio', { name: 'Jeep', exact: true });
    const p2Sports = p2.getByRole('radio', { name: 'Sports Car', exact: true });
    const p2Rally = p2.getByRole('radio', { name: 'Rally Car', exact: true });
    await expect.element(p1Sports).toBeChecked();
    await expect.element(p2Sports).toBeChecked();

    const preview = (pane: Element) => {
      const media = pane.querySelectorAll<HTMLElement>('.mode2__garage-media');
      expect(media).toHaveLength(1);
      const canvas = media[0]!.querySelector('canvas')!;
      const bounds = pane.getBoundingClientRect();
      const rendered = canvas.getBoundingClientRect();
      expect(rendered.width).toBeCloseTo(bounds.width, 0);
      expect(rendered.height).toBeCloseTo(bounds.height, 0);
      return { media: media[0]!, canvas };
    };
    const first = preview(p1.element());
    const second = preview(p2.element());
    const previews = [first, second];
    await expect.poll(() => previews.map(({ media }) => media.dataset.previewState)).toEqual(['ready', 'ready']);
    for (const { canvas } of previews) {
      const context = canvas.getContext('2d')!;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      expect(data.some((value, index) => index % 4 === 3 && value === 255)).toBe(true);
    }

    const sports = first.canvas.toDataURL();
    const secondSports = second.canvas.toDataURL();
    expect(secondSports === sports, 'Sports Cars use distinct player paints').toBe(false);
    const stats = (pane: Element) => pane.querySelector('.mode2__garage-details:not([hidden]) .mode2__garage-stats');
    expect(stats(p1.element())).toMatchTextContent(/Speed\s*4\/4.*Drift\s*4\/4.*Grip\s*1\/4/);
    expect(stats(p2.element())).toMatchTextContent(/Speed\s*4\/4.*Drift\s*4\/4.*Grip\s*1\/4/);

    await p1Jeep.click();
    await expect.element(p1Jeep).toBeChecked();
    await expect.element(p2Sports).toBeChecked();
    await expect.element(page.elementLocator(first.media)).toHaveAttribute('data-preview-state', 'ready');
    expect(first.canvas.toDataURL() === sports, 'Player 1 preview should change').toBe(false);
    expect(second.canvas.toDataURL() === secondSports, 'Player 2 preview should remain on the Sports Car').toBe(true);
    expect(stats(p1.element())).toMatchTextContent(/Speed\s*1\/4.*Drift\s*1\/4.*Grip\s*4\/4/);
    expect(stats(p2.element())).toMatchTextContent(/Speed\s*4\/4.*Drift\s*4\/4.*Grip\s*1\/4/);

    await p2Rally.click();
    await expect.element(p1Jeep).toBeChecked();
    await expect.element(p2Rally).toBeChecked();
    await expect.element(page.elementLocator(second.media)).toHaveAttribute('data-preview-state', 'ready');
    expect(second.canvas.toDataURL() === secondSports, 'Player 2 preview should change').toBe(false);
    expect(stats(p2.element())).toMatchTextContent(/Speed\s*3\/4.*Drift\s*2\/4.*Grip\s*3\/4/);
    expect(root.firstElementChild).toHaveAttribute('data-mode2-state', 'garage');
    expect(root.querySelector('.mode2__canvas')).toBeNull();

    await startRace(mode);
    expect(mode.getRaceState().cars.map((car) => car?.archetype)).toEqual(['jeep', 'rally']);
  } finally {
    mode.dispose();
    root.remove();
  }
});

test('leaving or disposing the garage settles readiness without loading a race', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let leaves = 0;
  const options = { onLeave: () => { leaves += 1; } };
  const mode = mountMode2(root, city, options);
  let remount: Mode2Handle | undefined;
  try {
    // From the Garage heading, Shift+Tab goes to the only exit above the car choices.
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    const leave = page.getByRole('button', { name: 'Leave race', exact: true });
    await expect.element(leave).toHaveFocus();
    expect(getComputedStyle(leave.element()).outlineStyle).toBe('solid');
    await userEvent.keyboard('[Space]');
    expect(await mode.ready).toBe(false);
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
    remount = mountMode2(root, city, options);
    remount.dispose();
    expect(await remount.ready).toBe(false);
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
  } finally {
    mode.dispose();
    remount?.dispose();
    root.remove();
  }
});

test('disposal during asset loading cancels readiness and an asset error remains leaveable', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let leaves = 0;
  // Supply an invalid model body without introducing a failed HTTP request in the suite.
  const options = { onLeave: () => { leaves += 1; }, assetBaseUrl: 'data:text/plain,not-a-glb#' };
  let mode = mountMode2(root, city, options);
  try {
    root.querySelector<HTMLButtonElement>('.mode2__start')!.click();
    expect(root.querySelector('[data-mode2-state="loading"]')).not.toBeNull();
    mode.dispose();
    expect(await mode.ready).toBe(false);
    expect(root.children).toHaveLength(0);

    mode = mountMode2(root, city, options);
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await mode.ready).toBe(false);
    await expect.element(page.getByRole('alert')).toMatchTextContent(/^Could not load road piece/);
    expectFullViewport(root);
    await leaveByKeyboard('Enter');
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
  } finally {
    mode.dispose();
    root.remove();
  }
});

test('can leave by keyboard while race setup is waiting for its road assets', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let finishLoad!: () => void;
  const pending = new Promise<void>((resolve) => { finishLoad = resolve; });
  const lateGeometries: THREE.BufferGeometry[] = [];
  const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => {
    await pending;
    const gltf = await new GLTFLoader().parseAsync(JSON.stringify({
      asset: { version: '2.0' }, scenes: [{}], scene: 0,
    }), '');
    const geometry = new THREE.BoxGeometry();
    lateGeometries.push(geometry);
    gltf.scene.add(new THREE.Mesh(geometry));
    return gltf;
  });
  const left = vi.fn();
  // Use a distinct model so a cached load from another run cannot bypass this gate.
  const mode = mountMode2(root, city, { assetBaseUrl: '/loading-race-fixture/', onLeave: left });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(load).toHaveBeenCalled();
    await expect.element(page.getByRole('status')).toHaveTextContent('Setting up the tabletop…');
    expectFullViewport(root);
    await leaveByKeyboard('Space');
    expect(await mode.ready).toBe(false);
    expect(left).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
    const disposedGeometry = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    try {
      finishLoad();
      await expect.poll(() => lateGeometries.filter((geo) => disposedGeometry.mock.contexts.includes(geo)).length)
        .toBe(load.mock.calls.length);
      expect(await mode.ready).toBe(false);
      expect(root.children).toHaveLength(0);
    } finally {
      disposedGeometry.mockRestore();
    }
  } finally {
    finishLoad();
    load.mockRestore();
    mode.dispose();
    root.remove();
  }
});

test('shows exact cleared and total counts with bounded pips on a long route through the return cue', { timeout: 25_000 }, async () => {
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const route = Array.from({ length: 20 }, (_, i) => ({ x: 8, z: -i - 1 })).filter(({ z }) => ![-1, -6, -12].includes(z));
  const left = vi.fn();
  const mode = mountMode2(root, {
    ...city,
    blocks: [{ x: 8, z: 0 }, { x: 8, z: 1 }, ...route].map((cell) => ({ ...cell, pieceId: 'pavement-road', rotation: 0 })),
    markers: { ...city.markers, routeCheckpoints: route },
  }, { mode: 'time-trial', onLeave: left });
  const lit = () => root.querySelectorAll('.mode2__pip--lit').length;
  try {
    await startRace(mode);
    expectFullViewport(root);
    const count = page.elementLocator(root.querySelector('.mode2__count')!);
    await expect.element(count).toHaveTextContent('0 / 17');
    expect(root.querySelectorAll('.mode2__pip')).toHaveLength(12);
    expect(lit()).toBe(0);
    await waitForGo(mode);
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].checkpointsCleared, { timeout: 8000 }).toBeGreaterThanOrEqual(5);
    const cleared = mode.getRaceState().cars[0].checkpointsCleared;
    expect(cleared).toBeLessThan(17);
    expect(count.element().textContent).toBe(`${cleared} / 17`);
    expect(lit()).toBe(Math.floor(cleared * 12 / 17));
    await expect.element(page.getByText('Next: Start / Finish'), { timeout: 15000 }).toBeVisible();
    await keyboard('keyup', 'KeyW');
    await expect.element(count).toHaveTextContent('17 / 17');
    expect(lit()).toBe(12);
    expect(Math.abs(readArrowRadians(root, 1))).toBeGreaterThan(2.9);
    await leaveByKeyboard('Enter');
    expect(left).toHaveBeenCalledTimes(1);
  } finally {
    await keyboard('keyup', 'KeyW');
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('an unready course leaves the caller in place', () => {
  const root = document.createElement('div');
  root.textContent = 'Previous view';
  const incomplete = { ...city, markers: { ...city.markers, routeCheckpoints: [] } };
  expect(() => mountMode2(root, incomplete, { onLeave: () => {} })).toThrow(/route checkpoint/);
  expect(root.textContent).toBe('Previous view');
});

function readArrowRadians(root: HTMLElement, player: 1 | 2): number {
  const transform = root.querySelector<HTMLElement>(`.mode2__panel[data-player="${player}"] .mode2__direction`)?.style.transform ?? '';
  const match = /rotate\(([-\d.eE]+)rad\)/.exec(transform);
  return match ? Number(match[1]) : Number.NaN;
}

function expectedArrowRadians(
  car: { readonly x: number; readonly z: number },
  target: { readonly x: number; readonly z: number },
  cameraYaw: number,
): number {
  const worldBearing = Math.atan2(target.x - car.x, -(target.z - car.z));
  const relativeBearing = shortestAngleDelta(cameraYaw, worldBearing);
  return relativeBearing;
}

test('follows Player 1 across heading wraparound independently of Player 2 and updates HUD arrows', { timeout: 15_000 }, async () => {
  const checkpoint = { x: 0, z: 20 };
  const southRoad = Array.from({ length: checkpoint.z }, (_, index) => {
    const z = index + 1;
    return {
      x: 0,
      z,
      pieceId: z === 2 ? 'pavement-road-crossing' as const : 'pavement-road' as const,
      rotation: 0 as const,
    };
  });
  const southCourse: CityDefinition = {
    id: 'south-wrap-course',
    name: 'South Wrap Course',
    cellSize: 1,
    blocks: [
      { x: 0, z: 0, pieceId: 'pavement-road-end', rotation: 180 },
      { x: -1, z: 2, pieceId: 'pavement-road', rotation: 90 },
      { x: 1, z: 2, pieceId: 'pavement-road', rotation: 90 },
      ...southRoad,
    ],
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [checkpoint],
      repairSlots: [{ x: -1, z: 2 }],
    },
  };

  const root = document.createElement('div');
  root.style.width = '960px';
  root.style.height = '600px';
  document.body.append(root);
  const mode = mountMode2(root, southCourse, { onLeave: () => {} });
  try {
    await startRace(mode);
    const [initialCar1, initialCar2] = mode.getRaceState().cars;
    const [initialCam1, initialCam2] = mode.getCameraStates();
    const [initialPose1, initialPose2] = mode.getCameraPoses();
    if (!initialCar2 || !initialCam2 || !initialPose2) throw new Error('Expected two active players');
    // Both cars spawn facing South (heading = pi), so cameras initialize North (-Z) behind them.
    expect(initialPose1.position.z).toBeLessThan(initialPose1.target.z);
    expect(initialPose2.position.z).toBeLessThan(initialPose2.target.z);
    expect(readArrowRadians(root, 1)).toBeCloseTo(
      expectedArrowRadians(initialCar1, checkpoint, initialCam1.yaw),
      4,
    );
    expect(readArrowRadians(root, 2)).toBeCloseTo(
      expectedArrowRadians(initialCar2, checkpoint, initialCam2.yaw),
      4,
    );
    expect(Math.abs(readArrowRadians(root, 1))).toBeLessThan(0.05);
    expect(Math.abs(readArrowRadians(root, 2))).toBeLessThan(0.05);

    // Steer Player 1 clearly East of South (positive yaw well below +pi) while Player 2 drives straight South.
    await waitForGo(mode);
    await keyboard('keydown', 'KeyW', 'KeyA', 'ArrowUp');
    await expect.poll(() => {
      const [cam0] = mode.getCameraStates();
      return cam0.yaw > 1.75 && cam0.yaw < 2.75;
    }, { interval: 16, timeout: 4000 }).toBe(true);
    await keyboard('keyup', 'KeyA');

    // Now steer Player 1 Westward across the +/-pi wraparound seam while sampling every frame.
    const sampledYaws: number[] = [mode.getCameraStates()[0].yaw];
    let sampling = true;
    const sampleFrame = () => {
      if (!sampling) return;
      sampledYaws.push(mode.getCameraStates()[0].yaw);
      requestAnimationFrame(sampleFrame);
    };
    requestAnimationFrame(sampleFrame);

    await keyboard('keydown', 'KeyD');
    await expect.poll(() => {
      const [cam0] = mode.getCameraStates();
      return cam0.yaw > -2.55 && cam0.yaw < -1.6;
    }, { interval: 16, timeout: 4000 }).toBe(true);
    sampling = false;
    const finalObservedYaw = mode.getCameraStates()[0].yaw;
    if (sampledYaws.at(-1) !== finalObservedYaw) {
      sampledYaws.push(finalObservedYaw);
    }
    await keyboard('keyup', 'KeyW', 'KeyD', 'ArrowUp');

    expect(sampledYaws.length).toBeGreaterThan(3);
    expect(sampledYaws[0]!).toBeGreaterThan(1.75);
    expect(sampledYaws.at(-1)!).toBeLessThan(-1.6);
    expect(sampledYaws.some((yaw, i) => i > 0 && sampledYaws[i - 1]! > 2.5 && yaw < -2.5)).toBe(true);
    for (let i = 1; i < sampledYaws.length; i += 1) {
      const delta = shortestAngleDelta(sampledYaws[i - 1]!, sampledYaws[i]!);
      expect(Math.abs(delta)).toBeLessThan(0.45);
      // Stays in the Southern/side sector and never swings around through North (0).
      expect(Math.abs(sampledYaws[i]!)).toBeGreaterThan(1.2);
    }

    const finalRace = mode.getRaceState();
    const finalCams = mode.getCameraStates();
    const car2 = finalRace.cars[1];
    const cam2 = finalCams[1];
    if (!car2 || !cam2) throw new Error('Expected two active players');
    const p1Arrow = readArrowRadians(root, 1);
    const p2Arrow = readArrowRadians(root, 2);

    // Player 2 drove straight South toward the distant checkpoint without clearing it; its camera yaw stayed South.
    expect(car2.z).toBeGreaterThan(1);
    expect(car2.checkpointsCleared).toBe(0);
    expect(cam2.lookAhead).toBeGreaterThan(0.2);
    expect(Math.abs(shortestAngleDelta(cam2.yaw, Math.PI))).toBeLessThan(1e-6);
    expect(p2Arrow).toBeCloseTo(expectedArrowRadians(car2, checkpoint, cam2.yaw), 4);
    expect(Math.abs(p2Arrow)).toBeLessThan(0.05);

    // Player 1 turned meaningfully West of South, so checkpoint (0, 20) lies counter-clockwise (South-East) of P1's view.
    expect(finalRace.cars[0].checkpointsCleared).toBe(0);
    const p1CheckpointBearing = Math.atan2(
      checkpoint.x - finalRace.cars[0].x,
      -(checkpoint.z - finalRace.cars[0].z),
    );
    const p1RelativeBearing = shortestAngleDelta(finalCams[0].yaw, p1CheckpointBearing);
    expect(p1RelativeBearing).toBeLessThan(-0.45);
    expect(p1Arrow).toBeCloseTo(expectedArrowRadians(finalRace.cars[0], checkpoint, finalCams[0].yaw), 4);
    expect(p1Arrow).toBeLessThan(-0.45);
    expect(Math.abs(p1Arrow - p2Arrow)).toBeGreaterThan(0.45);
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyA', 'KeyD', 'ArrowUp');
    mode.dispose();
    root.remove();
  }
});

test('shows a sustained handbrake slide in the rendered Time Trial view, then realigns', { timeout: 15_000 }, async () => {
  const start = { x: 0, z: 0 };
  const checkpoint = { x: 0, z: -6 };
  const repair = { x: 0, z: 1 };
  const slideCourse: CityDefinition = {
    id: 'handbrake-camera-course',
    name: 'Handbrake Camera Course',
    cellSize: 1,
    // Face the open edges together to form a wide asphalt lane for the right-hand slide.
    blocks: [
      ...Array.from({ length: 8 }, (_, index) => index - 6).flatMap((z) => [
        { x: 0, z, pieceId: 'pavement-road-open-side', rotation: 90 } as const,
        { x: 1, z, pieceId: 'pavement-road-open-side', rotation: 270 } as const,
      ]),
      // Leave space beyond the lane to realign without hitting the board edge.
      { x: -8, z: -8, pieceId: 'terrain-grass', rotation: 0 },
      { x: 8, z: 8, pieceId: 'terrain-grass', rotation: 0 },
    ],
    markers: { startFinish: start, routeCheckpoints: [checkpoint], repairSlots: [repair] },
  };
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, slideCourse, { mode: 'time-trial', onLeave: () => {} });
  const direction = new THREE.Vector3();
  let consecutiveSlideFrames = 0;
  let showedSlide = false;
  let aligned = false;
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, _scene, camera) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    const car = mode.getRaceState().cars[0];
    camera.getWorldDirection(direction);
    const viewYaw = Math.atan2(direction.x, -direction.z);
    const travelYaw = Math.atan2(car.velocityX, -car.velocityZ);
    const slip = shortestAngleDelta(travelYaw, car.heading);
    const viewToNose = shortestAngleDelta(viewYaw, car.heading);
    const viewToTravel = shortestAngleDelta(viewYaw, travelYaw);
    // In this right turn the moving view should lag travel, not simply lag the nose
    // by a small amount and already be pointed inside the slide.
    const showsSlide = car.speed > 1.3 && slip > 0.4 && viewToNose > 0.55
      && viewToTravel > 0.08 && viewToTravel < 0.45;
    consecutiveSlideFrames = showsSlide ? consecutiveSlideFrames + 1 : 0;
    showedSlide ||= consecutiveSlideFrames >= 3;
    aligned = car.speed > 1.8 && Math.abs(slip) < 0.04 && Math.abs(viewToNose) < 0.08;
  });
  try {
    await page.getByRole('radio', { name: 'Sports Car' }).click();
    await startRace(mode);
    await waitForGo(mode);
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 4000 }).toBeGreaterThan(2.35);
    await keyboard('keydown', 'KeyD', 'Space');
    await expect.poll(() => showedSlide, { timeout: 4000 }).toBe(true);
    await keyboard('keyup', 'KeyD', 'Space');
    await expect.poll(() => aligned, { timeout: 4000 }).toBe(true);
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyD', 'Space');
    draw.mockRestore();
    mode.dispose();
    root.remove();
  }
});

test('shifts camera aim ahead with forward speed, settles without flipping in reverse, and does not advance on resize', { timeout: 15_000 }, async () => {
  const longCourse: CityDefinition = {
    id: 'straight-camera-course',
    name: 'Straight Camera Course',
    cellSize: 1,
    blocks: [-4, -3, -2, -1, 0, 1, 2].map((z) => ({ x: 4, z, pieceId: 'pavement-road', rotation: 0 })),
    markers: {
      startFinish: { x: 4, z: 0 },
      routeCheckpoints: [{ x: 4, z: 1 }],
      repairSlots: [{ x: 4, z: 2 }],
    },
  };

  const root = document.createElement('div');
  root.style.width = '1000px';
  root.style.height = '600px';
  document.body.append(root);
  const mode = mountMode2(root, longCourse, { onLeave: () => {} });
  try {
    await startRace(mode);
    expect(mode.getCameraStates()[0].lookAhead).toBe(0);

    // Accelerate Player 1 forward (North = -Z).
    await waitForGo(mode);
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getCameraStates()[0].lookAhead, { timeout: 4000 }).toBeGreaterThan(0.3);
    const forwardPose = mode.getCameraPoses()[0];
    const forwardCar = mode.getRaceState().cars[0];
    expect(forwardPose.target.z).toBeLessThan(forwardCar.z - 0.25);
    expect(forwardPose.position.z).toBeGreaterThan(forwardCar.z);
    expect(mode.getCameraStates()[1]?.lookAhead).toBe(0);

    // Slow to a stop and reverse South (+Z) through checkpoint 1 at z = 1:
    // look-ahead settles back toward the car and view does not flip around.
    await keyboard('keyup', 'KeyW');
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => {
      const car0 = mode.getRaceState().cars[0];
      const cam0 = mode.getCameraStates()[0];
      return car0.speed < -0.9 && cam0.lookAhead < 0.04 && car0.checkpointsCleared === 1;
    }, { timeout: 6000 }).toBe(true);
    await keyboard('keyup', 'KeyS');

    const reverseCam = mode.getCameraStates()[0];
    const reversePose = mode.getCameraPoses()[0];
    expect(reverseCam.lookAhead).toBeGreaterThanOrEqual(0);
    expect(reverseCam.lookAhead).toBeLessThan(0.04);
    expect(Math.abs(shortestAngleDelta(reverseCam.yaw, 0))).toBeLessThan(1e-6);
    expect(reversePose.position.z).toBeGreaterThan(reversePose.target.z);

    // Accelerate forward while steering right into Start / Finish so the race finishes mid-turn
    // with unsettled yaw/look-ahead, then verify ResizeObserver re-render does not advance camera state.
    await keyboard('keydown', 'KeyW', 'KeyD');
    await expect.poll(() => mode.getRaceState().winner, { timeout: 5000 }).toBe(0);
    await keyboard('keyup', 'KeyW', 'KeyD');

    const camsBeforeResize = mode.getCameraStates();
    const raceBeforeResize = mode.getRaceState();
    expect(camsBeforeResize[0].lookAhead).toBeGreaterThan(0.05);
    expect(Math.abs(shortestAngleDelta(camsBeforeResize[0].yaw, raceBeforeResize.cars[0].heading))).toBeGreaterThan(0.01);

    root.style.width = '560px';
    await expect.poll(() => root.querySelector('.mode2__field')?.classList.contains('mode2__field--stacked'), { timeout: 3000 })
      .toBe(true);
    expect(mode.getCameraStates()).toEqual(camsBeforeResize);
    expect(mode.getRaceState()).toEqual(raceBeforeResize);
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyS', 'KeyD');
    mode.dispose();
    root.remove();
  }
});
