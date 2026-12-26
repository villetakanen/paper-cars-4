// @module-tag gameplay-circuit

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import type { CityDefinition } from '../city/index.js';
import { mountMode2 } from './mountMode2.js';

const city: CityDefinition = {
  id: 'saved-race',
  name: 'Saved Race',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => z === -2
    ? { x: 8, z, pieceId: 'road-crossing', rotation: 90 }
    : { x: 8, z, pieceId: 'road-straight', rotation: 90 }),
  markers: {
    startFinish: { x: 8, z: 0 },
    routeCheckpoints: [{ x: 8, z: -1 }, { x: 8, z: -2 }],
    repairSlots: [{ x: 8, z: 1 }],
  },
};

function keyboard(type: 'keydown' | 'keyup', ...codes: string[]): Promise<void> {
  return userEvent.keyboard(codes.map((code) => type === 'keydown' ? `[${code}>]` : `[/${code}]`).join(''));
}

// Vitest's keyboard shorthand re-presses an already held key between calls.
// Send trusted Chromium key events without that implicit keyup across focus changes.
async function sendEnter(type: 'keyDown' | 'keyUp', autoRepeat = false): Promise<void> {
  await cdp().send('Input.dispatchKeyEvent', {
    type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat,
    ...(type === 'keyDown' ? { text: '\r' } : {}),
  });
}

async function leaveByKeyboard(key: 'Space' | 'Enter'): Promise<void> {
  const leave = page.getByRole('button', { name: 'Leave race', exact: true });
  await userEvent.keyboard('{Tab}');
  await expect.element(leave).toHaveFocus();
  await userEvent.keyboard(`[${key}]`);
}

test('selects Truck after Sports Car by keyboard and starts both players in their chosen cars', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, city, { onLeave: vi.fn() });
  try {
    const p1 = page.getByRole('radiogroup', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('radiogroup', { name: 'Player 2', exact: true });
    const sports = p1.getByRole('radio', { name: 'Sports Car' });
    (sports.element() as HTMLInputElement).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(p1.getByRole('radio', { name: 'Truck' })).toBeChecked();
    expect(p2.getByRole('radio', { name: 'Sports Car' }).element()).toBeChecked();
    await p2.getByRole('radio', { name: 'Truck' }).click();
    await page.getByRole('button', { name: 'Start Stage' }).click();
    expect(await mode.ready).toBe(true);
    expect(mode.getRaceState().cars.map(car => car?.archetype)).toEqual(['truck', 'truck']);
  } finally {
    mode.dispose();
    root.remove();
  }
}, 20_000);

test('drives both split-screen cars with independent checkpoint cues, finishes, and leaves', { tags: ['smoke', 'gameplay-circuit', 'design-markers', 'design-colours'], timeout: 20_000 }, async () => {
  await page.viewport(720, 400);
  const pixelRatio = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1.4);
  const now = performance.now.bind(performance);
  let countdownOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + countdownOffset);
  const root = document.createElement('div');
  document.body.append(root);
  const left = vi.fn();
  const mode = mountMode2(root, city, { onLeave: left });
  const targets: number[][] = [];
  let sawIndependentCue = false;
  const panes: Array<{ viewport: number[]; scissor: number[]; scissorEnabled: boolean }> = [];
  let bufferHeight = 0;
  const viewport = new THREE.Vector4();
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    renderer.getViewport(viewport);
    const pane = viewport.x >= 1 ? 1 : 0;
    if (!panes[pane] && renderer.getRenderTarget() === null) {
      const gl = renderer.getContext();
      bufferHeight = gl.drawingBufferHeight;
      panes[pane] = {
        viewport: Array.from(gl.getParameter(gl.VIEWPORT)),
        scissor: Array.from(gl.getParameter(gl.SCISSOR_BOX)),
        scissorEnabled: gl.isEnabled(gl.SCISSOR_TEST),
      };
    }
    const checkpoints = scene.children.filter((marker) => marker.userData.markerType === 'route-checkpoint');
    if (checkpoints.length === 0) return;
    targets[pane] = checkpoints
      .filter((marker) => marker.getObjectByName('checkpoint-occluded-accent')!.visible)
      .map((marker) => marker.userData.order as number);
    if (pane === 1 && targets[0]?.[0] === 2 && targets[1]?.[0] === 1) sawIndependentCue = true;
  });
  try {
    const p1 = page.getByRole('radiogroup', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('radiogroup', { name: 'Player 2', exact: true });
    (p1.getByRole('radio', { name: 'Jeep' }).element() as HTMLInputElement).click();
    expect(p2.getByRole('radio', { name: 'Sports Car' }).element()).toBeChecked();
    (p2.getByRole('radio', { name: 'Jeep' }).element() as HTMLInputElement).click();
    (page.getByRole('button', { name: 'Start Stage', exact: true }).element() as HTMLButtonElement).click();
    expect(await mode.ready).toBe(true);
    const grid = mode.getRaceState();
    expect(grid.cars.map((car) => car?.archetype)).toEqual(['jeep', 'jeep']);
    expect(grid.prestartRemainingSeconds).toBeGreaterThan(0);
    expect(targets).toEqual([[1], [1]]);
    const leftPane = [0, 0, 504, bufferHeight];
    const rightPane = [504, 0, 503, bufferHeight];
    expect(panes).toEqual([leftPane, rightPane].map((bounds) => ({
      viewport: bounds, scissor: bounds, scissorEnabled: true,
    })));

    await keyboard('keydown', 'KeyW');
    countdownOffset = 3000;
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 0]);
    expect(targets).toEqual([[], [1]]);
    expect(sawIndependentCue).toBe(true);
    expect(mode.getRaceState().cars[1]).toEqual(grid.cars[1]);
    const p1View = page.getByRole('region', { name: 'Player 1 view' });
    const p2View = page.getByRole('region', { name: 'Player 2 view' });
    expect(p1View.getByText('Next: Start / Finish').element()).toBeVisible();
    expect(p2View.getByText('0 / 2', { exact: true }).element()).toBeVisible();
    const p1Badge = p1View.element().querySelector<HTMLElement>('.mode2__player')!;
    const p2Badge = p2View.element().querySelector<HTMLElement>('.mode2__player')!;
    expect(getComputedStyle(p1Badge).borderInlineStartColor).toBe('rgb(0, 214, 155)');
    expect(getComputedStyle(p2Badge).borderInlineStartColor).toBe('rgb(255, 140, 197)');

    await keyboard('keydown', 'ArrowUp');
    await sendEnter('keyDown');
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 2]);
    await keyboard('keyup', 'KeyW', 'ArrowUp');
    await keyboard('keydown', 'KeyS');

    const results = page.getByRole('region', { name: 'Race results', exact: true });
    await expect.element(results.getByRole('heading', { name: 'Player 1 wins', exact: true }), { timeout: 5000 }).toHaveFocus();
    expect(mode.getRaceState().winner).toBe(0);
    expect(getComputedStyle(results.element().querySelector('.mode2__results-title')!).borderInlineStartColor).toBe('rgb(0, 214, 155)');
    expect(getComputedStyle(results.element().querySelector('.mode2__result-progress[data-player="1"]')!).borderInlineStartColor).toBe('rgb(0, 214, 155)');
    expect(getComputedStyle(results.element().querySelector('.mode2__result-progress[data-player="2"]')!).borderInlineStartColor).toBe('rgb(255, 140, 197)');
    const rematchButton = results.getByRole('button', { name: 'Rematch', exact: true }).element() as HTMLElement;
    expect(getComputedStyle(rematchButton, '::before').backgroundColor).toBe('rgb(0, 214, 155)');
    expect(getComputedStyle(rematchButton).color).toBe('rgb(47, 49, 50)');
    await keyboard('keyup', 'KeyS');

    // Enter held as P2's handbrake must not activate Rematch.
    await userEvent.keyboard('{Tab}');
    const rematch = results.getByRole('button', { name: 'Rematch', exact: true });
    await expect.element(rematch).toHaveFocus();
    await sendEnter('keyDown', true);
    expect(results.element()).toBeVisible();

    const canvas = root.querySelector('.mode2__canvas');
    await sendEnter('keyUp');
    await userEvent.keyboard('{Enter}');
    expect(root.querySelector('.mode2__canvas')).toBe(canvas);
    expect(mode.getRaceState()).toMatchObject({
      cars: grid.cars, elapsedSeconds: 0, finishSeconds: null, winner: null,
    });
    expect(getComputedStyle(p1Badge).borderInlineStartColor).toBe('rgb(0, 214, 155)');
    expect(getComputedStyle(p1Badge).borderInlineStartStyle).toBe('solid');
    expect(getComputedStyle(p2Badge).borderInlineStartColor).toBe('rgb(255, 140, 197)');
    expect(getComputedStyle(p2Badge).borderInlineStartStyle).toBe('double');
    await leaveByKeyboard('Space');
    expect(left).toHaveBeenCalledOnce();
    expect(root.children).toHaveLength(0);
  } finally {
    await sendEnter('keyUp');
    await keyboard('keyup', 'KeyW', 'ArrowUp', 'KeyS');
    draw.mockRestore();
    clock.mockRestore();
    pixelRatio.mockRestore();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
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

test('an unready course leaves the caller in place', () => {
  const root = document.createElement('div');
  root.textContent = 'Previous view';
  const incomplete = { ...city, markers: { ...city.markers, routeCheckpoints: [] } };
  expect(() => mountMode2(root, incomplete, { onLeave: () => {} })).toThrow(/route checkpoint/);
  expect(root.textContent).toBe('Previous view');
});
