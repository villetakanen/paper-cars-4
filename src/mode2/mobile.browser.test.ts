// @module-tag gameplay-driving

import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { CityDefinition } from '../city/index.js';
import { metres } from '../city/scale.js';
import { mountMode2 } from './mountMode2.js';

const startFinish = { x: 0, z: 0 };
const checkpoint = { x: 5, z: -5 };
const repair = { x: -8, z: -8 };
const city: CityDefinition = {
  id: 'mobile-race',
  name: 'Mobile Race',
  cellSize: 1,
  blocks: [repair, { x: 8, z: 8 }, startFinish, checkpoint]
    .map((cell) => ({ ...cell, pieceId: 'road-straight', rotation: 90 })),
  markers: { startFinish, routeCheckpoints: [checkpoint], repairSlots: [repair] },
};

function fixture() {
  const root = document.createElement('div');
  document.body.append(root);
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
  };
  const mount = () => mountMode2(root, city, { mode: 'time-trial', onLeave: () => {}, storage });
  return { root, mount };
}

function motionPermission(state: PermissionState) {
  const request = vi.fn(async () => state);
  vi.stubGlobal('DeviceOrientationEvent', class extends DeviceOrientationEvent {
    static requestPermission = request;
  });
  return request;
}

function tilt(beta: number): void {
  window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta, gamma: 0 }));
}

function touch(target: EventTarget, type: 'pointerdown' | 'pointerup' | 'pointercancel', pointerId: number) {
  target.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, bubbles: true, cancelable: true }));
}

function selectRadio(name: string): void {
  (page.getByRole('radio', { name, exact: true }).element() as HTMLInputElement).click();
}

function readSpeed(pane: HTMLElement) {
  const element = pane.querySelector<HTMLElement>('.mode2__speed')!;
  return {
    element,
    value: element.querySelector<HTMLElement>('.mode2__speed-value')?.textContent ?? '',
    unit: element.querySelector<HTMLElement>('.mode2__speed-unit')?.textContent ?? '',
  };
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  const eps = 0.5;
  return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps;
}

function assertMobileSpeedClear(root: HTMLElement): void {
  const pane = root.querySelector<HTMLElement>('.mode2__panel')!;
  const field = root.querySelector<HTMLElement>('.mode2__field')!;
  const speed = readSpeed(pane);
  expect(speed.unit).toBe('km/h');
  const speedRect = speed.element.getBoundingClientRect();
  const paneRect = pane.getBoundingClientRect();
  expect(speedRect.left).toBeGreaterThanOrEqual(paneRect.left - 0.5);
  expect(speedRect.top).toBeGreaterThanOrEqual(paneRect.top - 0.5);
  expect(speedRect.right).toBeLessThanOrEqual(paneRect.right + 0.5);
  expect(speedRect.bottom).toBeLessThanOrEqual(paneRect.bottom + 0.5);
  const blockers = field.querySelectorAll<HTMLElement>(
    '.mode2__clock, .mode2__best, .mode2__progress, .mode2__objective, .mode2__mobile-button, .mode2__race-leave, .mode2__sound, .mode2__start-cue',
  );
  for (const blocker of blockers) {
    if (blocker.hidden || blocker.classList.contains('mode2__start-cue') && !blocker.textContent) continue;
    const style = getComputedStyle(blocker);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    expect(rectsOverlap(speedRect, blocker.getBoundingClientRect())).toBe(false);
  }
}

test('stages a tilted device in landscape, previews the front wheels, and recenters during the run', { timeout: 20_000 }, async () => {
  await page.viewport(360, 640);
  const request = motionPermission('granted');
  const angle = vi.spyOn(window.screen.orientation, 'angle', 'get').mockReturnValue(90);
  const { root, mount } = fixture();
  const mode = mount();
  const now = performance.now.bind(performance);
  let clockOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + clockOffset);
  const wheelYaws: number[] = [];
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((_renderer, scene) => {
    const wheels = scene.getObjectsByProperty('name', 'wheel-steering');
    if (wheels.length) wheelYaws.splice(0, wheelYaws.length, ...wheels.map((wheel) => wheel.rotation.y));
  });
  try {
    selectRadio('Rally Car');
    selectRadio('Tilt');
    expect(request).not.toHaveBeenCalled();
    await page.getByRole('button', { name: 'Start Stage' }).click();
    expect(request).toHaveBeenCalledTimes(1);
    tilt(13);
    await expect.element(page.getByText('Rotate your device to landscape.')).toBeVisible();
    const staged = mode.getRaceState();
    expect(staged.elapsedSeconds).toBe(0);

    await page.viewport(640, 360);
    await expect.element(page.getByText('Hold your device comfortably.')).toBeVisible();
    tilt(18);
    await expect.element(page.getByText('3', { exact: true })).toBeVisible();
    expect(readSpeed(root.querySelector<HTMLElement>('.mode2__panel')!)).toMatchObject({ value: '0', unit: 'km/h' });
    assertMobileSpeedClear(root);
    expect(wheelYaws.map(Math.abs)).toEqual([0, 0]);
    tilt(-12);
    await expect.poll(() => wheelYaws.every((yaw) => yaw > 0.15) && wheelYaws.length === 2).toBe(true);
    expect(mode.getRaceState().cars).toEqual(staged.cars);
    expect(mode.getRaceState().elapsedSeconds).toBe(0);
    expect(await mode.ready).toBe(true);
    expect(mode.getRaceState().cars[0].archetype).toBe('rally');
    // Keep real device events and renders while advancing the countdown clock.
    clockOffset = 3000;
    await expect.poll(() => mode.getRaceState().elapsedSeconds).toBeGreaterThan(0);
    await expect.poll(() => mode.getRaceState().cars[0].steeringLevel).toBeLessThan(-0.2);
    await page.getByRole('button', { name: 'Recenter' }).click();
    await expect.poll(() => mode.getRaceState().cars[0].steeringLevel).toBe(0);
    expect(mode.getRaceState().cars[0]).toMatchObject(startFinish);
    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(root.children).toHaveLength(0);
  } finally {
    draw.mockRestore();
    angle.mockRestore();
    clock.mockRestore();
    vi.unstubAllGlobals();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});

test('uses Touch after denied motion permission and clears held inputs while keeping Tilt selected', { timeout: 20_000 }, async () => {
  await page.viewport(640, 360);
  const request = motionPermission('denied');
  const { root, mount } = fixture();
  const mode = mount();
  const now = performance.now.bind(performance);
  let clockOffset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + clockOffset);
  try {
    selectRadio('Tilt');
    await page.getByRole('button', { name: 'Start Stage' }).click();
    await expect.element(page.getByText('Motion input unavailable. Using Touch.')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(await mode.ready).toBe(true);

    const gas = page.getByRole('button', { name: 'Gas' }).element();
    const brake = page.getByRole('button', { name: 'Brake' }).element();
    const left = page.getByRole('button', { name: 'Steer left' }).element();
    touch(gas, 'pointerdown', 1);
    expect(mode.getRaceState().prestartRemainingSeconds).toBeGreaterThan(0);
    expect(mode.getRaceState().elapsedSeconds).toBe(0);
    const pane = root.querySelector<HTMLElement>('.mode2__panel')!;
    expect(readSpeed(pane)).toMatchObject({ value: '0', unit: 'km/h' });
    assertMobileSpeedClear(root);
    clockOffset = 3000;
    await expect.poll(() => mode.getRaceState().cars[0].speed, { timeout: 6000 }).toBeGreaterThan(0.1);
    const car = mode.getRaceState().cars[0];
    expect(readSpeed(pane).value).toBe(String(Math.round(metres(Math.hypot(car.velocityX, car.velocityZ)) * 3.6)));
    assertMobileSpeedClear(root);
    touch(brake, 'pointerdown', 2);
    touch(left, 'pointerdown', 3);
    await expect.poll(() => mode.getRaceState().cars[0].speed).toBeGreaterThan(0.5);
    await expect.poll(() => mode.getRaceState().cars[0].steeringLevel).toBeLessThan(-0.2);
    touch(brake, 'pointerup', 2);
    touch(left, 'pointercancel', 3);
    await expect.poll(() => mode.getRaceState().cars[0].steeringLevel).toBe(0);
    expect(gas.hasAttribute('data-held')).toBe(true);
    expect(brake.hasAttribute('data-held')).toBe(false);
    window.dispatchEvent(new Event('blur'));
    expect(gas.hasAttribute('data-held')).toBe(false);
    await page.getByRole('button', { name: 'Leave race' }).click();

    const reopened = mount();
    try {
      await expect.element(page.getByRole('radio', { name: 'Tilt' })).toBeChecked();
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      reopened.dispose();
    }
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
    mode.dispose();
    root.remove();
    await page.viewport(1280, 800);
  }
});
