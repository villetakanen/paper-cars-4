import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  listCityMarkers,
  type GridCoord,
} from './city/index.js';
import { projectGridCellToViewport, projectWorldPointToViewport } from './stage/index.js';

test('places and moves Start / Finish and adds a pit on the saved starter streets', { timeout: 35_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  const root = document.createElement('div');
  document.body.append(root);
  let app = mountApp(root);
  const stageLocator = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const enter = async () => {
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();
  };
  const selectCity = async (label: string, id: string) => {
    await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
    await page.getByRole('dialog', { name: 'Saved cities' }).getByRole('button', { name: label, exact: true }).click();
    await expect.element(stageLocator).toHaveAttribute('data-city-id', id);
    await expect.element(stageLocator).toHaveAttribute('data-stage-busy', 'false');
  };
  const selectTool = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true });
    await button.click();
    await expect.element(button).toHaveAttribute('aria-pressed', 'true');
  };
  const clickTile = async (cell: GridCoord, y: number) => {
    const snapshot = app.getStage()!.getSnapshot();
    const position = projectWorldPointToViewport(snapshot, { ...cell, y });
    const element = canvas.element();
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + position.x, rect.top + position.y);
    expect(hit === element, `Stage target (${cell.x}, ${cell.z}) hit ${hit?.className}`).toBe(true);
    await canvas.click({ position });
  };
  const shownMarkers = () => app.getStage()!.getSnapshot().markers.map(({ marker }) => marker);
  const start = () => shownMarkers().find((marker) => marker.type === 'start-finish');

  try {
    await enter();
    await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
    await page.getByLabelText('New city name').fill('Other Streets');
    await page.getByRole('button', { name: 'Create city', exact: true }).click();
    await expect.element(stageLocator).toHaveAttribute('data-city-id', 'city-other-streets');
    await selectTool('Urban Straight Road');
    await canvas.click({ position: projectGridCellToViewport(app.getStage()!.getSnapshot(), { x: 0, z: 0 }) });
    await expect.element(stageLocator).toHaveAttribute('data-rendered-blocks', '1');
    const other = app.getStage()!.getSnapshot().blocks;

    await selectCity(STARTER_CITY.name, STARTER_CITY.id);
    // The selected road persists across the switch. Extend the starter to expose an empty perimeter cell.
    await expect.element(page.getByRole('button', { name: 'Urban Straight Road', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
    await canvas.click({ position: projectGridCellToViewport(app.getStage()!.getSnapshot(), { x: 4, z: 0 }) });
    await expect.element(stageLocator).toHaveAttribute('data-rendered-blocks', String(STARTER_CITY.blocks.length + 1));
    const streets = app.getStage()!.getSnapshot().blocks;
    expect(streets).toContainEqual(expect.objectContaining({ x: 4, z: 0, pieceId: 'pavement-road', rotation: 0 }));

    await selectTool('Start / Finish');
    await clickTile({ x: -2, z: 3 }, ROAD_SURFACE_Y);
    expect(start()).toEqual({ x: -2, z: 3, type: 'start-finish' });
    const movedStart = { x: 1, z: 0 };
    await clickTile(movedStart, ROAD_SURFACE_Y);
    expect(start()).toEqual({ ...movedStart, type: 'start-finish' });
    expect(shownMarkers().filter((marker) => marker.type === 'start-finish')).toHaveLength(1);

    await selectTool('Repair slot');
    await clickTile({ x: -3, z: 2 }, ROAD_SURFACE_Y);
    const expected = listCityMarkers({
      ...STARTER_CITY.markers,
      startFinish: movedStart,
      repairSlots: [...STARTER_CITY.markers.repairSlots, { x: -3, z: 2 }],
    });
    expect(shownMarkers()).toEqual(expected);
    const payload = localStorage.getItem(CITY_LIBRARY_STORAGE_KEY);
    await clickTile({ x: 4, z: -2 }, 0);
    expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(payload);
    expect(app.getStage()!.getSnapshot().blocks).toEqual(streets);

    app.dispose();
    app = mountApp(root);
    await enter();
    expect(shownMarkers()).toEqual(expected);
    expect(app.getStage()!.getSnapshot().blocks).toEqual(streets);
    await selectCity('Other Streets', 'city-other-streets');
    expect(shownMarkers()).toEqual([]);
    expect(app.getStage()!.getSnapshot().blocks).toEqual(other);
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
