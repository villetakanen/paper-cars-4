import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  listCityMarkers,
  openCityLibrary,
  type GridCoord,
} from './city/index.js';
import { HEIGHT_STEP } from './city/profile.js';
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
    await selectTool('Straight Road');
    await canvas.click({ position: projectGridCellToViewport(app.getStage()!.getSnapshot(), { x: 0, z: 0 }) });
    await expect.element(stageLocator).toHaveAttribute('data-rendered-blocks', '1');
    const other = app.getStage()!.getSnapshot().blocks;

    await selectCity(STARTER_CITY.name, STARTER_CITY.id);
    // The selected road persists across the switch. Extend the starter to expose an empty perimeter cell.
    await expect.element(page.getByRole('button', { name: 'Straight Road', exact: true }))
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

test('places and edits vertically aligned checkpoints on the selected road deck', { timeout: 35_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  const library = openCityLibrary(localStorage);
  const cell = { x: 0, z: 0 };
  const lower = { ...cell, pieceId: 'pavement-road', rotation: 90, elevation: 3 } as const;
  const upper = { ...lower, rotation: 0, elevation: 7 } as const;
  const crossing = library.restoreLayout(STARTER_CITY, {
    ...STARTER_CITY,
    blocks: [lower, upper],
    terrain: [],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  });
  expect(crossing).toBeDefined();

  const root = document.createElement('div');
  document.body.append(root);
  let app = mountApp(root);
  const stage = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const picker = page.getByRole('combobox', { name: 'Road height' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const saved = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;
  const badge = (order: number) => page.getByTestId('stage-marker').filter({ hasText: String(order) });
  const markerCoords = [{ ...cell, elevation: 3 }, { ...cell, elevation: 7 }];
  const clickDeck = async (elevation: number) => {
    const position = projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
      ...cell, y: elevation * HEIGHT_STEP + ROAD_SURFACE_Y,
    });
    await canvas.click({ position });
  };
  const openCrossing = async () => {
    await button('City Builder').click();
    await app.getStage()!.waitForReady();
    await expect.element(stage).toHaveAttribute('data-city-id', STARTER_CITY.id);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };
  const waitForMarkers = async (count: number) => {
    await expect.element(stage).toHaveAttribute('data-rendered-markers', String(count));
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };

  try {
    await openCrossing();
    await button('Route checkpoint').click();
    await expect.element(picker).toHaveValue('auto');
    await clickDeck(7);
    await expect.element(page.getByTestId('stage-placement-pill')).toMatchTextContent(/Choose a road height/);
    expect(saved().markers.routeCheckpoints).toEqual([]);

    await picker.selectOptions('3');
    await clickDeck(3);
    await waitForMarkers(1);
    expect(saved().markers.routeCheckpoints).toEqual([markerCoords[0]]);
    await picker.selectOptions('7');
    await clickDeck(7);
    await waitForMarkers(2);
    expect(saved().markers.routeCheckpoints).toEqual(markerCoords);
    await expect.element(badge(1)).not.toBeVisible();
    await expect.element(badge(2)).toBeVisible();
    const [below, above] = app.getStage()!.getSnapshot().markers;
    expect(below!.worldPosition.y).toBeCloseTo(3 * HEIGHT_STEP);
    expect(above!.worldPosition.y).toBeCloseTo(7 * HEIGHT_STEP);
    expect(above!.labelAnchor.y - below!.labelAnchor.y).toBeCloseTo(4 * HEIGHT_STEP);

    await clickDeck(7);
    expect(saved().markers.routeCheckpoints).toEqual(markerCoords);
    await picker.selectOptions('3');
    await expect.element(badge(1)).toBeVisible();
    await expect.element(badge(2)).not.toBeVisible();
    await button('Erase').click();
    await clickDeck(3);
    await waitForMarkers(1);
    expect(saved().blocks).toEqual([upper]);
    expect(saved().markers.routeCheckpoints).toEqual([markerCoords[1]]);
    await button('Undo').click();
    await waitForMarkers(2);
    expect(saved().markers.routeCheckpoints).toEqual(markerCoords);

    app.dispose();
    app = mountApp(root);
    await openCrossing();
    await waitForMarkers(2);
    expect(app.getStage()!.getSnapshot().markers.map(({ marker }) => marker)).toEqual(listCityMarkers(saved().markers));
    await expect.element(badge(1)).toBeVisible();
    await expect.element(badge(2)).toBeVisible();
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
