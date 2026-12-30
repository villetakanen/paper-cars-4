// @module-tag gameplay-circuit

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { STARTER_CITY, type CityDefinition } from '../city/index.js';
import { metres } from '../city/scale.js';
import { mountFreeDrive } from './freeDrive.js';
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

function expectedSpeedKmh(car: { readonly velocityX: number; readonly velocityZ: number }): number {
  return Math.round(metres(Math.hypot(car.velocityX, car.velocityZ)) * 3.6);
}

function readSpeed(view: HTMLElement) {
  const element = view.querySelector<HTMLElement>('.mode2__speed')!;
  const valueElement = element.querySelector<HTMLElement>('.mode2__speed-value')!;
  const unitElement = element.querySelector<HTMLElement>('.mode2__speed-unit')!;
  const value = valueElement.textContent ?? '';
  const unit = unitElement.textContent ?? '';
  return {
    element,
    valueElement,
    unitElement,
    value,
    unit,
    kmh: /^\d+$/.test(value) ? Number.parseInt(value, 10) : NaN,
  };
}

function parseRgba(color: string): [number, number, number, number] {
  const match = color.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/);
  if (!match) throw new Error(`Unsupported color format: ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])];
}

function luminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

function contrastRatio(fg: string, bg: string, backdrop: [number, number, number]): number {
  const [fr, fgC, fb] = parseRgba(fg);
  const [br, bgC, bb, ba] = parseRgba(bg);
  const composited: [number, number, number] = [
    br * ba + backdrop[0] * (1 - ba),
    bgC * ba + backdrop[1] * (1 - ba),
    bb * ba + backdrop[2] * (1 - ba),
  ];
  const l1 = luminance([fr, fgC, fb]);
  const l2 = luminance(composited);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  const eps = 0.5;
  return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps;
}

function assertRectVisible(node: HTMLElement, paneRect: DOMRect): DOMRect {
  const style = getComputedStyle(node);
  expect(style.display).not.toBe('none');
  expect(style.visibility).not.toBe('hidden');
  expect(Number.parseFloat(style.opacity)).toBeGreaterThan(0);
  const rect = node.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.right).toBeGreaterThan(paneRect.left);
  expect(rect.left).toBeLessThan(paneRect.right);
  expect(rect.bottom).toBeGreaterThan(paneRect.top);
  expect(rect.top).toBeLessThan(paneRect.bottom);
  return rect;
}

function assertSpeedHudLayout(pane: HTMLElement, field: HTMLElement): void {
  const speed = readSpeed(pane);
  expect(speed.unit).toBe('km/h');
  const speedStyle = getComputedStyle(speed.element);
  const valueStyle = getComputedStyle(speed.valueElement);
  const unitStyle = getComputedStyle(speed.unitElement);
  const scrimBg = getComputedStyle(speed.element, '::before').backgroundColor;
  expect(speedStyle.fontFamily).toContain('JetBrains Mono');
  expect(speedStyle.fontStyle).toBe('normal');
  expect(valueStyle.fontStyle).toBe('normal');
  expect(unitStyle.fontStyle).toBe('normal');
  expect(speedStyle.fontVariantNumeric).toContain('tabular-nums');
  expect(speedStyle.mixBlendMode).toBe('normal');
  for (const backdrop of [[255, 255, 255], [0, 0, 0]] as const) {
    expect(contrastRatio(valueStyle.color, scrimBg, [...backdrop])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(unitStyle.color, scrimBg, [...backdrop])).toBeGreaterThanOrEqual(4.5);
  }
  const paneRect = pane.getBoundingClientRect();
  const speedRect = speed.element.getBoundingClientRect();
  expect(speedRect.left).toBeGreaterThanOrEqual(paneRect.left - 0.5);
  expect(speedRect.top).toBeGreaterThanOrEqual(paneRect.top - 0.5);
  expect(speedRect.right).toBeLessThanOrEqual(paneRect.right + 0.5);
  expect(speedRect.bottom).toBeLessThanOrEqual(paneRect.bottom + 0.5);
  const roadway = new DOMRect(
    paneRect.left + paneRect.width * 0.25,
    paneRect.top + paneRect.height * 0.42,
    paneRect.width * 0.5,
    paneRect.height * 0.3,
  );
  expect(rectsOverlap(speedRect, roadway)).toBe(false);
  const blockers = [
    ...pane.querySelectorAll<HTMLElement>(
      '.mode2__clock, .mode2__best, .mode2__player, .mode2__progress, .mode2__objective, .mode2__controls',
    ),
    ...field.querySelectorAll<HTMLElement>('.mode2__race-leave, .mode2__sound, .mode2__start-cue'),
  ];
  for (const blocker of blockers) {
    if (blocker.hidden || blocker.classList.contains('mode2__start-cue') && !blocker.textContent) continue;
    const style = getComputedStyle(blocker);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    expect(rectsOverlap(speedRect, blocker.getBoundingClientRect())).toBe(false);
  }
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
    expect(readSpeed(p1View.element() as HTMLElement)).toMatchObject({ value: '0', unit: 'km/h' });
    expect(readSpeed(p2View.element() as HTMLElement)).toMatchObject({ value: '0', unit: 'km/h' });
    const fieldEl = root.querySelector<HTMLElement>('.mode2__field')!;
    assertSpeedHudLayout(p1View.element() as HTMLElement, fieldEl);
    assertSpeedHudLayout(p2View.element() as HTMLElement, fieldEl);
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
    const p1Moving = mode.getRaceState().cars[0];
    expect(expectedSpeedKmh(p1Moving)).toBeGreaterThan(0);
    expect(readSpeed(p1View.element() as HTMLElement).value).toBe(String(expectedSpeedKmh(p1Moving)));
    expect(readSpeed(p2View.element() as HTMLElement).value).toBe('0');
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
    expect(readSpeed(p1View.element() as HTMLElement)).toMatchObject({ value: '0', unit: 'km/h' });
    expect(readSpeed(p2View.element() as HTMLElement)).toMatchObject({ value: '0', unit: 'km/h' });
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

test('shows horizontal km/h speed across acceleration, braking, reverse, sideways slide, and vertical motion in Time Trial', { tags: ['gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(640, 360);
  const padCity: CityDefinition = {
    id: 'speed-pad',
    name: 'Speed Pad',
    cellSize: 1,
    blocks: [
      { x: 0, z: 3, pieceId: 'road-straight', rotation: 90 },
      { x: 0, z: 2, pieceId: 'road-straight', rotation: 90 },
      ...[-1, 0, 1].flatMap((x) => [0, 1].map((z) => ({ x, z, pieceId: 'road-crossing' as const, rotation: 0 as const }))),
    ],
    markers: {
      startFinish: { x: 0, z: 2 },
      routeCheckpoints: [{ x: 0, z: 1 }],
      repairSlots: [{ x: 0, z: 3 }],
    },
  };
  const rampCity: CityDefinition = {
    id: 'speed-ramp',
    name: 'Speed Ramp',
    cellSize: 1,
    blocks: [
      ...[3, 2, 1, 0, -1].map((z) => ({ x: 0, z, pieceId: 'road-straight' as const, rotation: 90 as const })),
      { x: 0, z: -2, pieceId: 'road-launch-ramp', rotation: 180 },
    ],
    markers: {
      startFinish: { x: 0, z: 2 },
      routeCheckpoints: [{ x: 0, z: 1 }],
      repairSlots: [{ x: 0, z: 3 }],
    },
  };
  const now = performance.now.bind(performance);
  let countdownOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + countdownOffset);
  const root = document.createElement('div');
  document.body.append(root);
  let mode = mountMode2(root, padCity, { mode: 'time-trial', skipGarage: true, onLeave: () => {} });
  let observer: MutationObserver | undefined;
  try {
    expect(await mode.ready).toBe(true);
    let view = page.getByRole('region', { name: 'Player 1 view' }).element() as HTMLElement;
    let field = root.querySelector<HTMLElement>('.mode2__field')!;
    const gridSpeed = readSpeed(view);
    expect(gridSpeed).toMatchObject({ value: '0', unit: 'km/h' });
    const widthAtZero = gridSpeed.valueElement.getBoundingClientRect().width;
    await expect.poll(() => field.querySelector('.mode2__start-cue')?.textContent).toBe('3');
    assertSpeedHudLayout(view, field);

    const mismatches: Array<{ dom: number; expected: number }> = [];
    let sawAccel = false;
    let sawBraking = false;
    let sawReverse = false;
    let sawSideways = false;
    let brakingPhase = false;
    let peakForward = 0;
    let widthAtMoving = -1;
    const sampleSpeed = () => {
      const car = mode.getRaceState().cars[0];
      const speed = readSpeed(view);
      const expected = expectedSpeedKmh(car);
      if (speed.kmh !== expected) mismatches.push({ dom: speed.kmh, expected });
      if (speed.kmh >= 10 && widthAtMoving < 0) widthAtMoving = speed.valueElement.getBoundingClientRect().width;
      if (car.speed > 0.6) {
        sawAccel = true;
        peakForward = Math.max(peakForward, car.speed);
      }
      if (brakingPhase && car.speed > 0.1 && car.speed < peakForward - 0.15) sawBraking = true;
      if (car.speed < -0.25 && expected > 0) sawReverse = true;
      const longitudinalKmh = Math.round(metres(Math.abs(car.speed)) * 3.6);
      const lateral = car.velocityX * Math.cos(car.heading) + car.velocityZ * Math.sin(car.heading);
      if (Math.abs(lateral) > 0.15 && expected !== longitudinalKmh) sawSideways = true;
    };
    observer = new MutationObserver(sampleSpeed);
    observer.observe(readSpeed(view).element, { subtree: true, childList: true, characterData: true });

    countdownOffset = 3000;
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 5000 }).toBeGreaterThan(0.9);
    sampleSpeed();
    expect(sawAccel).toBe(true);
    expect(widthAtMoving).toBeGreaterThan(0);
    expect(Math.abs(widthAtMoving - widthAtZero)).toBeLessThanOrEqual(0.5);

    brakingPhase = true;
    await keyboard('keyup', 'KeyW');
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 5000 }).toBeLessThan(-0.3);
    sampleSpeed();
    expect(sawBraking).toBe(true);
    expect(sawReverse).toBe(true);

    brakingPhase = false;
    await keyboard('keyup', 'KeyS');
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 5000 }).toBeGreaterThan(1.0);
    await keyboard('keydown', 'KeyD', 'Space');
    await expect.poll(() => {
      sampleSpeed();
      return sawSideways;
    }, { timeout: 5000 }).toBe(true);
    await keyboard('keyup', 'KeyW', 'KeyD', 'Space');
    expect(mismatches).toEqual([]);

    observer.disconnect();
    mode.dispose();
    countdownOffset = 0;
    mode = mountMode2(root, rampCity, { mode: 'time-trial', skipGarage: true, onLeave: () => {} });
    expect(await mode.ready).toBe(true);
    view = page.getByRole('region', { name: 'Player 1 view' }).element() as HTMLElement;
    field = root.querySelector<HTMLElement>('.mode2__field')!;
    expect(readSpeed(view)).toMatchObject({ value: '0', unit: 'km/h' });
    let sawVerticalExcluded = false;
    const rampMismatches: Array<{ dom: number; expected: number }> = [];
    const sampleRamp = () => {
      const car = mode.getRaceState().cars[0];
      const speed = readSpeed(view);
      const expected = expectedSpeedKmh(car);
      if (speed.kmh !== expected) rampMismatches.push({ dom: speed.kmh, expected });
      const withVertical = Math.round(metres(Math.hypot(car.velocityX, car.vy, car.velocityZ)) * 3.6);
      if (Math.abs(car.vy) > 0.2 && withVertical !== expected && speed.kmh === expected) sawVerticalExcluded = true;
    };
    observer = new MutationObserver(sampleRamp);
    observer.observe(readSpeed(view).element, { subtree: true, childList: true, characterData: true });
    countdownOffset = 3000;
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => {
      sampleRamp();
      return sawVerticalExcluded;
    }, { timeout: 5000 }).toBe(true);
    await keyboard('keyup', 'KeyW');
    expect(rampMismatches).toEqual([]);
  } finally {
    observer?.disconnect();
    await keyboard('keyup', 'KeyW', 'KeyS', 'KeyD', 'Space');
    clock.mockRestore();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('keeps stacked split-screen speed readouts independent when players swap motion and retry', { tags: ['gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(640, 360);
  const stackedCity: CityDefinition = {
    id: 'stacked-speed',
    name: 'Stacked Speed',
    cellSize: 1,
    blocks: [1, 0, -1, -2, -3].map((z) => ({ x: 8, z, pieceId: 'road-straight', rotation: 90 })),
    markers: {
      startFinish: { x: 8, z: 0 },
      routeCheckpoints: [{ x: 8, z: -1 }],
      repairSlots: [{ x: 8, z: 1 }],
    },
  };
  const now = performance.now.bind(performance);
  let countdownOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + countdownOffset);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, stackedCity, { mode: 'split-screen', skipGarage: true, onLeave: () => {} });
  try {
    expect(await mode.ready).toBe(true);
    const field = root.querySelector<HTMLElement>('.mode2__field')!;
    expect(field.classList.contains('mode2__field--stacked')).toBe(true);
    const p1View = page.getByRole('region', { name: 'Player 1 view' }).element() as HTMLElement;
    const p2View = page.getByRole('region', { name: 'Player 2 view' }).element() as HTMLElement;
    expect(readSpeed(p1View)).toMatchObject({ value: '0', unit: 'km/h' });
    expect(readSpeed(p2View)).toMatchObject({ value: '0', unit: 'km/h' });
    await expect.poll(() => field.querySelector('.mode2__start-cue')?.textContent).toBe('3');
    assertSpeedHudLayout(p1View, field);
    assertSpeedHudLayout(p2View, field);

    countdownOffset = 3000;
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].checkpointsCleared, { timeout: 5000 }).toBe(1);
    const p1First = mode.getRaceState().cars[0];
    expect(expectedSpeedKmh(p1First)).toBeGreaterThan(20);
    expect(readSpeed(p1View).value).toBe(String(expectedSpeedKmh(p1First)));
    expect(readSpeed(p2View).value).toBe('0');

    await keyboard('keyup', 'KeyW');
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 5000 }).toBeLessThanOrEqual(0.05);
    await keyboard('keyup', 'KeyS');
    await keyboard('keydown', 'ArrowUp');
    await expect.poll(() => expectedSpeedKmh(mode.getRaceState().cars[1]!), { timeout: 5000 }).toBeGreaterThan(20);
    await expect.poll(() => readSpeed(p1View).value, { timeout: 5000 }).toBe('0');
    expect(readSpeed(p2View).value).toBe(String(expectedSpeedKmh(mode.getRaceState().cars[1]!)));
    await keyboard('keyup', 'ArrowUp');

    // Reverse P1 back onto Start / Finish to complete the run and verify Rematch resets both readouts.
    await keyboard('keydown', 'KeyS');
    const results = page.getByRole('region', { name: 'Race results', exact: true });
    await expect.element(results.getByRole('heading', { name: 'Player 1 wins', exact: true }), { timeout: 5000 }).toBeVisible();
    await keyboard('keyup', 'KeyS');
    await results.getByRole('button', { name: 'Rematch', exact: true }).click();
    expect(readSpeed(p1View)).toMatchObject({ value: '0', unit: 'km/h' });
    expect(readSpeed(p2View)).toMatchObject({ value: '0', unit: 'km/h' });
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyS', 'ArrowUp');
    clock.mockRestore();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('keeps stacked Starter City speed clear of projected checkpoint 01 and HUD controls at GO', { tags: ['gameplay-circuit', 'design-markers'], timeout: 30_000 }, async () => {
  await page.viewport(640, 360);
  let fakeNow = Math.floor(performance.now());
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, STARTER_CITY, { mode: 'split-screen', skipGarage: true, onLeave: () => {} });
  try {
    expect(await mode.ready).toBe(true);
    const field = root.querySelector<HTMLElement>('.mode2__field')!;
    expect(field.classList.contains('mode2__field--stacked')).toBe(true);
    const p1View = page.getByRole('region', { name: 'Player 1 view' }).element() as HTMLElement;
    const p2View = page.getByRole('region', { name: 'Player 2 view' }).element() as HTMLElement;

    fakeNow += 3000;
    await expect.poll(() => field.querySelector('.mode2__start-cue')?.textContent, { interval: 16, timeout: 5000 })
      .toBe('GO!');
    const state = mode.getRaceState();
    expect(state.prestartRemainingSeconds).toBe(0);
    expect(state.cars.map((car) => [car?.velocityX, car?.velocityZ])).toEqual([[0, 0], [0, 0]]);

    for (const pane of [p1View, p2View]) {
      const speed = readSpeed(pane);
      expect(speed).toMatchObject({ value: '0', unit: 'km/h' });
      assertSpeedHudLayout(pane, field);
      const marker = readMarker(pane);
      expect(marker).toMatchObject({ visible: true, number: '01', target: 'checkpoint' });
      expect(marker.distance).toMatch(/^\d+ m$/);
      expect(marker.metres).toBeGreaterThan(0);

      const paneRect = pane.getBoundingClientRect();
      const speedRect = assertRectVisible(speed.element, paneRect);
      const markerLabel = pane.querySelector<HTMLElement>('.mode2__marker-label')!;
      const markerNumber = pane.querySelector<HTMLElement>('.mode2__marker-number')!;
      const markerDistance = pane.querySelector<HTMLElement>('.mode2__marker-distance')!;
      expect(rectsOverlap(speedRect, assertRectVisible(markerLabel, paneRect))).toBe(false);
      expect(rectsOverlap(speedRect, assertRectVisible(markerNumber, paneRect))).toBe(false);
      expect(rectsOverlap(speedRect, assertRectVisible(markerDistance, paneRect))).toBe(false);
    }
  } finally {
    clock.mockRestore();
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

test('Free Drive exits cleanly, reopens on touch and leaves race entry intact', async () => {
  const startOnly: CityDefinition = {
    ...city,
    id: 'start-only-drive',
    name: 'Start Only Drive',
    blocks: [
      { x: 3, z: 4, pieceId: 'road-straight', rotation: 90 },
      { x: 3, z: 3, pieceId: 'road-straight', rotation: 90 },
      { x: 1, z: 2, pieceId: 'road-straight', rotation: 0 },
      { x: 2, z: 2, pieceId: 'road-straight', rotation: 0 },
    ],
    markers: { startFinish: { x: 3, z: 4 }, routeCheckpoints: [], repairSlots: [] },
    terrain: Array.from({ length: 49 }, (_, i) => ({
      x: i % 7, z: Math.floor(i / 7), paint: 'asphalt',
      corners: { northwest: 0, northeast: 0, southwest: 0, southeast: 0 },
    })),
  };
  const saved = new Map([
    ['paper-cars-4.saved-cities', JSON.stringify([startOnly])],
    [`paper-cars-4.time-trial-best:${city.id}`, '12.5'],
    ['paper-cars-4.time-trial-controls', 'tilt'],
  ]);
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: vi.fn() };
  const root = document.createElement('div');
  root.textContent = 'Playground';
  document.body.append(root);
  const onLeave = vi.fn(() => { root.textContent = 'Playground'; });
  const close = vi.spyOn(AudioContext.prototype, 'close');
  const media = window.matchMedia.bind(window);
  const pointer = vi.spyOn(window, 'matchMedia');
  expect(() => mountFreeDrive(root, { ...startOnly, markers: { ...startOnly.markers, startFinish: null } }, { onLeave, storage }))
    .toThrow(/Start \/ Finish/);
  expect(() => mountFreeDrive(root, { ...startOnly, markers: { ...startOnly.markers, startFinish: { x: 5, z: 5 } } }, { onLeave, storage }))
    .toThrow(/drivable road/);
  expect(root.textContent).toBe('Playground');
  expect(root.querySelector('canvas')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();

  const first = mountFreeDrive(root, startOnly, { onLeave, storage });
  let active = first;
  try {
    expect(await first.ready).toBe(true);
    expect(root.querySelector('.mode2')?.getAttribute('data-mode2-state')).toBe('playing');
    expect(root.querySelectorAll('.mode2__panel')).toHaveLength(1);
    expect(root.querySelector('.mode2__garage, .mode2__start-cue, .mode2__times, .mode2__target, .mode2__marker-label, .mode2__results')).toBeNull();
    expect(readSpeed(root).kmh).toBe(0);
    expect(first.getRaceState().cars[0]).toMatchObject({ x: 3, z: 4, heading: 0, speed: 0, archetype: 'rally' });
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => readSpeed(root).kmh).toBeGreaterThan(0);
    expect(first.getRaceState().cars[0].z).toBeLessThan(4);
    await page.getByRole('button', { name: 'Leave Free Drive' }).click();
    await keyboard('keyup', 'KeyW');
    const stopped = first.getRaceState();
    expect(root.textContent).toBe('Playground');
    expect(close).toHaveBeenCalledTimes(1);
    for (const mode of ['time-trial', 'split-screen'] as const) {
      expect(() => mountMode2(root, startOnly, { mode, onLeave, storage })).toThrow();
      expect(root.textContent).toBe('Playground');
    }

    pointer.mockImplementation(query => media(query === '(pointer: coarse)' ? 'all' : query));
    const relocated: CityDefinition = {
      ...startOnly,
      markers: { startFinish: { x: 1, z: 2 }, routeCheckpoints: [], repairSlots: [] },
    };
    active = mountFreeDrive(root, relocated, { onLeave, storage });
    expect(await active.ready).toBe(true);
    pointer.mockRestore();
    expect(root.querySelectorAll('canvas')).toHaveLength(1);
    expect(root.querySelectorAll('.mode2__panel')).toHaveLength(1);
    expect(active.getRaceState().cars[0]).toMatchObject({ x: 1, z: 2, heading: Math.PI / 2, speed: 0, archetype: 'rally' });
    expect(readSpeed(root).kmh).toBe(0);
    const gas = page.getByRole('button', { name: 'Gas' }).element();
    gas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch' }));
    await expect.poll(() => active.getRaceState().cars[0].x).toBeGreaterThan(1);
    expect(first.getRaceState()).toBe(stopped);
    await page.getByRole('button', { name: 'Leave Free Drive' }).click();
    expect(onLeave).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(root.textContent).toBe('Playground');

    active = mountMode2(root, city, { mode: 'time-trial', skipGarage: true, onLeave, storage });
    expect(await active.ready).toBe(true);
    expect(active.getRaceState().cars).toHaveLength(1);
    expect(active.getRaceState().cars[0]).toMatchObject({ x: 8, z: 0, speed: 0 });
    expect(root.querySelector('.mode2__start-cue')?.textContent).toBe('3');
    expect(root.querySelector('.mode2__best')?.textContent).toContain('0:12.50');
    active.dispose();

    active = mountMode2(root, city, { mode: 'split-screen', skipGarage: true, onLeave, storage });
    expect(await active.ready).toBe(true);
    expect(root.querySelectorAll('.mode2__panel')).toHaveLength(2);
    expect(active.getRaceState().cars).toHaveLength(2);
    expect(active.getRaceState().cars.every((car) => car?.z === 0 && car.speed === 0)).toBe(true);
    expect(root.querySelector('.mode2__start-cue')?.textContent).toBe('3');
    expect(storage.setItem).not.toHaveBeenCalled();
  } finally {
    active.dispose();
    pointer.mockRestore();
    close.mockRestore();
    root.remove();
    await keyboard('keyup', 'KeyW');
  }
}, 30_000);
