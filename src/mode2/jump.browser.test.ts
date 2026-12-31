import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp } from '../app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  STARTER_CITY_ID,
  getPlacedBlockConnections,
  openCityLibrary,
  type CityDefinition,
} from '../city/index.js';
import { getPlacedGroundPolygons, getPlacedRoadOpenings, groundContainsPoint } from '../city/footprints.js';
import { projectGridCellToViewport } from '../stage/index.js';
import { JUMP_CITY } from './jump.fixture.js';
import { mountMode2 } from './mountMode2.js';

test('places a rotated Launch Ramp from the Roads toolbar, undoes, redoes, and reopens it', { tags: ['gameplay-builder'], timeout: 20_000 }, async () => {
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const approach = [
    { x: -2, z: 0, pieceId: 'road-straight', rotation: 0 },
    { x: -1, z: 0, pieceId: 'road-straight', rotation: 0 },
  ] as const;
  const starter: CityDefinition = {
    id: STARTER_CITY_ID,
    name: 'Eastbound Jump Builder',
    cellSize: GRID_CELL_SIZE,
    blocks: [...approach],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities: [starter] }));
  let app = mountApp(root);
  try {
    app.openCityBuilder();
    const stage = app.getStage()!;
    await stage.waitForReady();
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const roadsSlot = strip.getByRole('button', { name: 'Straight', exact: true }).first();
    await roadsSlot.click();
    await roadsSlot.click();
    await strip.getByRole('group', { name: 'Roads' }).getByRole('button', { name: 'Launch Ramp', exact: true }).click();
    await expect.element(strip.getByRole('button', { name: 'Launch Ramp', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const shapeSelect = page.getByRole('combobox', { name: 'Road shape' }).element() as HTMLSelectElement;
    expect([...shapeSelect.options].map((option) => option.value)).not.toContain('jump');
    expect(page.getByTestId('road-pieces-toolbar').element().querySelector('[data-piece-id="road-launch-ramp"]')).toBeNull();

    // Rotate 270° clockwise so the low end meets the eastbound approach on the west and the lip faces east.
    const rotate = page.getByRole('button', { name: /Rotate 90° clockwise/ });
    await rotate.click();
    await rotate.click();
    await rotate.click();
    const expected = { x: 0, z: 0, pieceId: 'road-launch-ramp', rotation: 270 } as const;
    const canvas = page.getByTestId('city-stage-canvas');
    const pointer = { position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }) };
    await canvas.hover(pointer);
    await expect.poll(() => JSON.parse(stage.element.dataset.previewGhostPieces ?? '[]')).toEqual([expected]);
    await canvas.click(pointer);
    await expect.poll(() => openCityLibrary(localStorage).get(STARTER_CITY_ID)?.blocks).toEqual([...approach, expected]);

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => openCityLibrary(localStorage).get(STARTER_CITY_ID)?.blocks).toEqual([...approach]);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => openCityLibrary(localStorage).get(STARTER_CITY_ID)?.blocks).toEqual([...approach, expected]);

    app.dispose();
    app = mountApp(root);
    app.openCityBuilder();
    await app.getStage()!.waitForReady();
    const reopened = app.getActiveCity()?.blocks;
    expect(reopened).toEqual([...approach, expected]);
    const ramp = reopened!.at(-1)!;
    expect(getPlacedBlockConnections(ramp)).toEqual(['west']);
    expect(getPlacedRoadOpenings(ramp)).toEqual([
      { direction: 'west', from: [-0.5, 0.4], to: [-0.5, -0.4] },
    ]);
    const footprint = getPlacedGroundPolygons(ramp);
    expect(groundContainsPoint(footprint, { x: 0, z: 0 })).toBe(true);
    expect(groundContainsPoint(footprint, { x: 1, z: 0 })).toBe(true);
    await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-rendered-blocks', String(starter.blocks.length + 1));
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
