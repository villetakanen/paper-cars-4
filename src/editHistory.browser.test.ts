// @module-tag gameplay-builder

import { expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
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

test.each(['click', 'tap'] as const)(
  'exposes Undo and Redo beside Rotate outside the palette and toolbar with %s and empty-history state',
  async (action) => {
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
    const canvas = page.getByTestId('city-stage-canvas');
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const rotate = page.getByTestId('rotate-piece-button');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    const readBlocks = () => JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0].blocks;
    const touch = cdp();
    const tapElement = async (el: Element, offset?: { x: number; y: number }) => {
      const rect = el.getBoundingClientRect();
      const frame = window.frameElement?.getBoundingClientRect();
      const x = rect.left + (frame?.left ?? 0) + (offset?.x ?? rect.width / 2);
      const y = rect.top + (frame?.top ?? 0) + (offset?.y ?? rect.height / 2);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const activate = async (locator: typeof undo) => {
      if (action === 'click') await locator.click();
      else await tapElement(locator.element());
    };
    try {
      const stage = app.openCityBuilder();
      await stage.waitForReady();
      const palette = page.getByTestId('road-pieces-toolbar').element();

      // Native buttons visible beside Rotate, outside both Build Palette and vertical toolbar.
      const undoEl = undo.element() as HTMLButtonElement;
      const redoEl = redo.element() as HTMLButtonElement;
      const rotateEl = rotate.element() as HTMLButtonElement;
      expect(undoEl.tagName).toBe('BUTTON');
      expect(redoEl.tagName).toBe('BUTTON');
      expect(palette.contains(undoEl)).toBe(false);
      expect(palette.contains(redoEl)).toBe(false);
      expect(undoEl.closest('[role="toolbar"]')).toBeNull();
      expect(redoEl.closest('[role="toolbar"]')).toBeNull();
      await expect.element(rotate).toBeVisible();
      await expect.element(undo).toBeVisible();
      await expect.element(redo).toBeVisible();
      await expect.element(undo).toBeDisabled();
      await expect.element(redo).toBeDisabled();

      const rotateRect = rotateEl.getBoundingClientRect();
      const undoRect = undoEl.getBoundingClientRect();
      const redoRect = redoEl.getBoundingClientRect();
      expect(undoRect.left).toBeGreaterThanOrEqual(rotateRect.right);
      expect(redoRect.left).toBeGreaterThanOrEqual(undoRect.right);
      expect(Math.abs(undoRect.top - rotateRect.top)).toBeLessThan(8);
      expect(Math.abs(redoRect.top - rotateRect.top)).toBeLessThan(8);

      // Selecting a tool and rotating preview leaves city and history unchanged.
      const straight = strip.getByRole('button', { name: 'Straight', exact: true }).first();
      await activate(straight);
      await userEvent.keyboard('r');
      await expect.element(undo).toBeDisabled();
      await expect.element(redo).toBeDisabled();
      expect(readBlocks()).toEqual([]);

      // Place a road without touching the Build Palette.
      const target = projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE);
      if (action === 'click') {
        await canvas.click({ position: target });
      } else {
        await tapElement(canvas.element(), target);
        await expect.element(page.getByTestId('city-stage')).toHaveAttribute('data-selection-state', 'ready');
        expect(readBlocks()).toEqual([]);
        await tapElement(canvas.element(), target);
      }
      const placed = [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 90 }];
      await expect.poll(readBlocks).toEqual(placed);
      await expect.element(undo).toBeEnabled();
      await expect.element(redo).toBeDisabled();

      await activate(undo);
      await expect.poll(readBlocks).toEqual([]);
      await expect.element(undo).toBeDisabled();
      await expect.element(redo).toBeEnabled();

      await activate(redo);
      await expect.poll(readBlocks).toEqual(placed);
      await expect.element(undo).toBeEnabled();
      await expect.element(redo).toBeDisabled();
    } finally {
      app.dispose();
      root.remove();
      localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    }
  },
);

test.each([
  { label: 'Ctrl+Z / Ctrl+Shift+Z', undo: '{Control>}z{/Control}', redo: '{Control>}{Shift>}z{/Shift}{/Control}' },
  { label: 'Ctrl+Z / Ctrl+Y', undo: '{Control>}z{/Control}', redo: '{Control>}y{/Control}' },
  { label: 'Cmd+Z / Cmd+Shift+Z', undo: '{Meta>}z{/Meta}', redo: '{Meta>}{Shift>}z{/Shift}{/Meta}' },
])('handles Stage keyboard history shortcuts: $label', async ({ undo: undoKeys, redo: redoKeys }) => {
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
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const canvas = page.getByTestId('city-stage-canvas');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const readBlocks = () => JSON.parse(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)!).cities[0].blocks;
  try {
    const stage = app.openCityBuilder();
    await stage.waitForReady();
    await strip.getByRole('button', { name: 'Straight', exact: true }).first().click();
    await canvas.click({ position: projectGridCellToViewport(stage.getSnapshot(), { x: 0, z: 0 }, GRID_CELL_SIZE) });
    const placed = [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 0 }];
    await expect.poll(readBlocks).toEqual(placed);

    stage.element.focus();
    expect(document.activeElement).toBe(stage.element);
    await userEvent.keyboard(undoKeys);
    await expect.poll(readBlocks).toEqual([]);
    await expect.element(undo).toBeDisabled();
    await expect.element(redo).toBeEnabled();

    await userEvent.keyboard(redoKeys);
    await expect.poll(readBlocks).toEqual(placed);
    await expect.element(undo).toBeEnabled();
    await expect.element(redo).toBeDisabled();
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
