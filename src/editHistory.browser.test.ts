// @module-tag gameplay-builder

import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  STARTER_CITY,
} from './city/index.js';
import { projectGridCellToViewport } from './stage/index.js';

test('ignores a drag, saves a click and gives focused text fields their own undo shortcut', async () => {
  await page.viewport(1024, 600);
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
    version: CITY_LIBRARY_FORMAT_VERSION,
    cities: [{
      ...STARTER_CITY, blocks: [], terrain: [],
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    }],
  }));
  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const canvas = page.getByTestId('city-stage-canvas');
  try {
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    await button('Wide Straight Road').click();
    const snapshot = stage.getSnapshot();
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: projectGridCellToViewport(snapshot, { x: -1, z: 0 }, GRID_CELL_SIZE),
      targetPosition: projectGridCellToViewport(snapshot, { x: 1, z: 0 }, GRID_CELL_SIZE),
    });
    const readSave = () => localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!;
    expect(JSON.parse(readSave()).cities[0].blocks).toEqual([]);
    await expect.element(button('Undo')).toBeDisabled();
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE) });
    const painted = readSave();
    const expected = [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 0 }];
    expect(JSON.parse(painted).cities[0].blocks).toEqual(expected);

    const search = page.getByRole('textbox', { name: 'Search palette' });
    search.element().focus();
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(readSave()).toBe(painted);

    await button('Undo').click();
    expect(JSON.parse(readSave()).cities[0].blocks).toEqual([]);
    await expect.element(button('Undo')).toBeDisabled();
    await userEvent.keyboard('{Control>}y{/Control}');
    expect(readSave()).toBe(painted);
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
