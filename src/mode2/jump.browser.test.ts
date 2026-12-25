import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp } from '../app.js';
import { CITY_LIBRARY_FORMAT_VERSION, CITY_LIBRARY_STORAGE_KEY, openCityLibrary, STARTER_CITY_ID } from '../city/index.js';
import { projectGridCellToViewport } from '../stage/index.js';
import { JUMP_CITY } from './jump.fixture.js';
import { mountMode2 } from './mountMode2.js';

test('places a rotated Launch Ramp from the City Builder palette and reopens it', { tags: ['gameplay-builder'], timeout: 20_000 }, async () => {
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const starter = { ...JUMP_CITY, id: STARTER_CITY_ID, blocks: JUMP_CITY.blocks.slice(0, -1) };
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [starter] }));
  let app = mountApp(root);
  try {
    app.openCityBuilder();
    const stage = app.getStage()!;
    await stage.waitForReady();
    await page.getByRole('combobox', { name: 'Road shape' }).selectOptions('jump');
    await page.getByRole('button', { name: 'Launch Ramp', exact: true }).click();
    await page.getByRole('button', { name: /Rotate 90° clockwise/ }).click();
    await page.getByRole('button', { name: /Rotate 90° clockwise/ }).click();
    await page.getByTestId('city-stage-canvas').click({
      position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }),
    });
    const expected = JUMP_CITY.blocks.at(-1)!;
    await expect.poll(() => openCityLibrary(localStorage).get(STARTER_CITY_ID)?.blocks).toContainEqual(expected);
    app.dispose();
    app = mountApp(root);
    app.openCityBuilder();
    await app.getStage()!.waitForReady();
    expect(app.getActiveCity()?.blocks).toContainEqual(expected);
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', String(JUMP_CITY.blocks.length));
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    await page.viewport(1280, 800);
  }
});

for (const mode of ['time-trial', 'split-screen'] as const) {
  test(`drives the launch ramp in ${mode}`, { tags: ['gameplay-driving'], timeout: 20_000 }, async () => {
    await page.viewport(768, 480);
    const root = document.createElement('div');
    document.body.append(root);
    const now = performance.now.bind(performance);
    let countdownOffset = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + countdownOffset);
    const errors = vi.spyOn(console, 'error');
    const race = mountMode2(root, JUMP_CITY, { mode, onLeave: () => {} });
    let drewRamp = false;
    let drewFlight = false;
    const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
      if (!renderer.domElement.matches('.mode2__canvas')) return;
      scene.getObjectByName('track-road-wide-straight-hill-beginning')?.traverse(object => {
        if (object instanceof THREE.Mesh && object.geometry.getAttribute('position').count > 0) drewRamp = true;
      });
      const car = race.getRaceState().cars[0];
      if (!car.grounded && car.y > 0.45 && car.z < -1.5) drewFlight = true;
    });
    try {
      await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
      expect(await race.ready).toBe(true);
      expect(drewRamp).toBe(true);
      await userEvent.keyboard('[KeyW>]');
      countdownOffset = 3000;
      await expect.poll(() => race.getRaceState().cars[0].checkpointsCleared, { timeout: 9000 }).toBe(1);
      expect(drewFlight).toBe(true);
      expect(race.getRaceState().cars[0]).toMatchObject({ grounded: true, vy: 0 });
      if (mode === 'split-screen') {
        expect(race.getRaceState().cars[1]).toMatchObject({ grounded: true, checkpointsCleared: 0, z: 5 });
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      await userEvent.keyboard('[/KeyW]');
      draw.mockRestore();
      clock.mockRestore();
      errors.mockRestore();
      race.dispose();
      root.remove();
      await page.viewport(1280, 800);
    }
  });
}
