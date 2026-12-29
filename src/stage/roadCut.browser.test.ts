// @module-tag gameplay-builder

import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp } from '../app.js';
import { CITY_LIBRARY_STORAGE_KEY, STARTER_CITY } from '../city/index.js';
import { createHeightProfile, HEIGHT_STEP } from '../city/profile.js';
import { projectGridCellToViewport } from './index.js';

test('raises the West Ridge road cut from the Builder and preserves it through undo', async () => {
  const saved = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  const host = document.createElement('main');
  document.body.append(host);
  const app = mountApp(host);
  try {
    await page.viewport(1024, 600);
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    const cell = { x: -12, z: 1 };
    const bend = STARTER_CITY.blocks.find(block => block.x === cell.x && block.z === cell.z)!;
    await page.getByRole('toolbar', { name: 'Builder tool strip' }).getByRole('button', { name: 'Rise', exact: true }).click();
    await page.getByTestId('city-stage-canvas').click({
      position: projectGridCellToViewport(stage.getSnapshot(), cell, STARTER_CITY.cellSize, 3 * HEIGHT_STEP),
    });
    const city = app.getActiveCity()!;
    const raised = city.blocks.find(block => block.x === cell.x && block.z === cell.z)!;
    expect(raised).toEqual({ ...bend, elevation: 4 });
    expect(createHeightProfile(city).cutRoads.has(raised)).toBe(true);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    const undone = app.getActiveCity()!;
    const restored = undone.blocks.find(block => block.x === cell.x && block.z === cell.z)!;
    expect(restored).toEqual(bend);
    expect(createHeightProfile(undone).cutRoads.has(restored)).toBe(true);
  } finally {
    app.dispose();
    host.remove();
    if (saved === null) localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    else localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, saved);
  }
});
