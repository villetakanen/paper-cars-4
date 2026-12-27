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

function readMarker(view: HTMLElement) {
  const label = view.querySelector<HTMLElement>('.mode2__marker-label');
  const beam = view.querySelector<HTMLElement>('.mode2__marker-beam');
  const distance = view.querySelector('.mode2__marker-distance')?.textContent ?? '';
  return {
    visible: Boolean(label && !label.hidden && beam && !beam.hidden),
    number: view.querySelector('.mode2__marker-number')?.textContent ?? '',
    distance,
    metres: /^\d+ m$/.test(distance) ? Number.parseInt(distance, 10) : NaN,
    target: label?.dataset.target ?? '',
  };
}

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
  let sawIndependentHud = false;
  let sawDecreasingCp1 = false;
  let sawOccludedAccent = false;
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
    if (scene.getObjectByName('checkpoint-occluded-accent')) sawOccludedAccent = true;
  });
  let observer: MutationObserver | undefined;
  try {
    const p1 = page.getByRole('radiogroup', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('radiogroup', { name: 'Player 2', exact: true });
    (p1.getByRole('radio', { name: 'Jeep' }).element() as HTMLInputElement).click();
    expect(p2.getByRole('radio', { name: 'Sports Car' }).element()).toBeChecked();
    (p2.getByRole('radio', { name: 'Jeep' }).element() as HTMLInputElement).click();
    (page.getByRole('button', { name: 'Start Stage', exact: true }).element() as HTMLButtonElement).click();
    expect(await mode.ready).toBe(true);
    const p1View = page.getByRole('region', { name: 'Player 1 view' });
    const p2View = page.getByRole('region', { name: 'Player 2 view' });
    const grid = mode.getRaceState();
    expect(grid.cars.map((car) => car?.archetype)).toEqual(['jeep', 'jeep']);
    expect(grid.prestartRemainingSeconds).toBeGreaterThan(0);
    expect(sawOccludedAccent).toBe(false);
    // Marker stays visible immediately at mode.ready during the keyboard countdown.
    const p1GridMarker = readMarker(p1View.element() as HTMLElement);
    const p2GridMarker = readMarker(p2View.element() as HTMLElement);
    expect(p1GridMarker).toMatchObject({ visible: true, number: '01', target: 'checkpoint' });
    expect(p1GridMarker.distance).toMatch(/^\d+ m$/);
    expect(p1GridMarker.metres).toBeGreaterThan(0);
    expect(p2GridMarker).toMatchObject({ visible: true, number: '01', target: 'checkpoint' });
    expect(p2GridMarker.distance).toMatch(/^\d+ m$/);
    const checkHud = () => {
      const m1 = readMarker(p1View.element() as HTMLElement);
      const m2 = readMarker(p2View.element() as HTMLElement);
      if (m1.visible && m1.number === '01' && m1.metres < p1GridMarker.metres) sawDecreasingCp1 = true;
      if (m1.visible && m1.number === '02' && m2.visible && m2.number === '01') sawIndependentHud = true;
    };
    observer = new MutationObserver(checkHud);
    observer.observe(p1View.element(), { subtree: true, childList: true, characterData: true, attributes: true });
    observer.observe(p2View.element(), { subtree: true, childList: true, characterData: true, attributes: true });
    const leftPane = [0, 0, 504, bufferHeight];
    const rightPane = [504, 0, 503, bufferHeight];
    expect(panes).toEqual([leftPane, rightPane].map((bounds) => ({
      viewport: bounds, scissor: bounds, scissorEnabled: true,
    })));

    await keyboard('keydown', 'KeyW');
    countdownOffset = 3000;
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 0]);
    expect(sawDecreasingCp1).toBe(true);
    expect(sawIndependentHud).toBe(true);
    expect(sawOccludedAccent).toBe(false);
    // Wait until Start / Finish at z = 0 is actually behind P1's chase camera before checking hidden.
    await expect.poll(() => mode.getCameraPoses()[0]!.position.z, { timeout: 5000 }).toBeLessThan(0);
    await expect.poll(() => readMarker(p1View.element() as HTMLElement).visible, { timeout: 5000 }).toBe(false);
    expect(p1View.element().querySelector<HTMLElement>('.mode2__objective')?.hidden).toBe(false);
    expect(readMarker(p2View.element() as HTMLElement)).toMatchObject({ visible: true, number: '01', target: 'checkpoint' });
    expect(mode.getRaceState().cars[1]).toEqual(grid.cars[1]);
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
    expect(readMarker(p1View.element() as HTMLElement).visible).toBe(false);
    expect(readMarker(p2View.element() as HTMLElement).visible).toBe(false);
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
    await expect.poll(() => readMarker(p1View.element() as HTMLElement)).toMatchObject({
      visible: true, number: '01', target: 'checkpoint',
    });
    await leaveByKeyboard('Space');
    expect(left).toHaveBeenCalledOnce();
    expect(root.children).toHaveLength(0);
  } finally {
    observer?.disconnect();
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

test('hands off to a visible FINISH marker with decreasing metres after clearing the final checkpoint', { tags: ['design-markers', 'gameplay-circuit'], timeout: 20_000 }, async () => {
  const finishCourse: CityDefinition = {
    id: 'finish-handoff',
    name: 'Finish Handoff',
    cellSize: 1,
    blocks: [-1, 0, 1, 2, 3, 4].map((z) => ({ x: 0, z, pieceId: 'road-straight', rotation: 90 })),
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 0, z: 1 }],
      repairSlots: [{ x: 0, z: -1 }],
    },
  };
  const now = performance.now.bind(performance);
  let countdownOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + countdownOffset);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, finishCourse, { mode: 'time-trial', onLeave: () => {} });
  let observer: MutationObserver | undefined;
  let peakFinishMetres = 0;
  let sawDecreasingFinish = false;
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await mode.ready).toBe(true);
    const view = page.getByRole('region', { name: 'Player 1 view' });
    // Reverse south over CP1 while still facing north so Start / Finish is directly ahead on handoff.
    await keyboard('keydown', 'KeyS');
    countdownOffset = 3000;
    await expect.poll(() => mode.getRaceState().cars[0].checkpointsCleared, { timeout: 5000 }).toBe(1);
    await expect.poll(() => mode.getRaceState().cars[0].z, { timeout: 5000 }).toBeGreaterThan(1.5);
    await expect.poll(() => readMarker(view.element() as HTMLElement), { timeout: 5000 }).toMatchObject({
      visible: true, number: 'FINISH', target: 'start-finish',
    });
    const finishMarker = readMarker(view.element() as HTMLElement);
    expect(finishMarker.distance).toMatch(/^\d+ m$/);
    expect(finishMarker.metres).toBeGreaterThan(0);
    peakFinishMetres = finishMarker.metres;
    expect(view.getByText('Next: Start / Finish').element()).toBeVisible();

    observer = new MutationObserver(() => {
      const current = readMarker(view.element() as HTMLElement);
      if (!current.visible || current.number !== 'FINISH' || current.target !== 'start-finish' || !Number.isFinite(current.metres)) {
        return;
      }
      if (current.metres > peakFinishMetres) {
        peakFinishMetres = current.metres;
      } else if (current.metres < peakFinishMetres) {
        sawDecreasingFinish = true;
      }
    });
    observer.observe(view.element(), { subtree: true, childList: true, characterData: true, attributes: true });

    await keyboard('keyup', 'KeyS');
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().finishSeconds, { timeout: 5000 }).not.toBeNull();
    expect(sawDecreasingFinish).toBe(true);
    expect(readMarker(view.element() as HTMLElement).visible).toBe(false);
  } finally {
    observer?.disconnect();
    await keyboard('keyup', 'KeyS', 'KeyW');
    clock.mockRestore();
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
