import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  getRoadBlockPiece,
  openCityLibrary,
  type GridCoord,
} from './city/index.js';
import { createHeightProfile, HEIGHT_STEP } from './city/profile.js';
import { projectGridCellToViewport, projectWorldPointToViewport } from './stage/index.js';

const button = (name: string) => page.getByRole('button', { name, exact: true });
const canvas = () => page.getByTestId('city-stage-canvas');
const stage = () => page.getByTestId('city-stage');
const summary = () => page.getByTestId('city-summary-badge');
const savedCities = () => page.getByRole('dialog', { name: 'Saved cities' });

describe('City Builder edit history', () => {
  let root: HTMLDivElement;
  let app: AppController | undefined;

  beforeEach(() => {
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    app?.dispose();
    app = undefined;
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  });

  function libraryWithSmallStarter() {
    const library = openCityLibrary(localStorage);
    // Keep a separate saved city for switching without loading the full starter scene.
    const starter = library.restoreLayout(STARTER_CITY, {
      ...STARTER_CITY,
      blocks: [{ x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 }],
      terrain: [],
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    });
    expect(starter).toBeDefined();
    return library;
  }

  async function enterBuilder() {
    app = mountApp(root);
    await button('City Builder').click();
    await app.getStage()!.waitForReady();
  }

  async function waitForBlocks(count: number) {
    await expect.element(stage()).toHaveAttribute('data-rendered-blocks', String(count));
    await expect.element(stage()).toHaveAttribute('data-stage-busy', 'false');
  }

  async function openCity(id: string, name: string) {
    await button('Saved cities').click();
    await savedCities().getByRole('button', { name, exact: true }).click();
    await expect.element(stage()).toHaveAttribute('data-city-id', id);
    await expect.element(stage()).toHaveAttribute('data-stage-busy', 'false');
  }

  function position(cell: GridCoord, y = 0) {
    return projectGridCellToViewport(app!.getStage()!.getSnapshot(), cell, GRID_CELL_SIZE, y);
  }

  async function drag(from: GridCoord, to: GridCoord, y = 0) {
    await userEvent.dragAndDrop(canvas(), canvas(), {
      sourcePosition: position(from, y),
      targetPosition: position(to, y),
    });
  }

  async function expectHistory({ undo, redo }: { undo: boolean; redo: boolean }) {
    await expect.element(button('Undo'))[undo ? 'toBeEnabled' : 'toBeDisabled']();
    await expect.element(button('Redo'))[redo ? 'toBeEnabled' : 'toBeDisabled']();
  }

  it('builds a bridge over an existing road and erases just the selected lower deck', { timeout: 35_000 }, async () => {
    const library = libraryWithSmallStarter();
    const city = library.create('editable-crossing', 'Editable Crossing');
    const crossing = { x: 0, z: 0 };
    library.placeBlock(city.id, 'pavement-road', crossing, 0);
    const savedCity = () => openCityLibrary(localStorage).get(city.id)!;
    const deckSteps = () => savedCity().blocks.map(({ elevation }) => elevation ?? 0).sort((a, b) => a - b);
    const picker = page.getByRole('combobox', { name: 'Road height' });
    const raiseFour = button('Raise road height by 4 steps');
    const lowerOne = button('Lower road height by 1 step');
    const raiseOne = button('Raise road height by 1 step');
    const ramp = button('Ramp up 3 steps');

    await enterBuilder();
    await openCity(city.id, city.name);
    await expect.element(picker).toHaveValue('auto');
    await button('Straight Road').click();
    await expect.element(ramp).toBeDisabled();
    raiseFour.element().focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(picker).toHaveValue('4');
    await ramp.click();
    await expect.element(ramp).toHaveAttribute('aria-pressed', 'true');
    await expect.element(page.getByText('Exit step 7', { exact: true })).toBeVisible();
    await button('Flat').click();
    await canvas().element().focus();
    await userEvent.keyboard('r');

    await lowerOne.click();
    await canvas().click({ position: position(crossing, 3 * HEIGHT_STEP) });
    expect(deckSteps()).toEqual([0]);
    await expectHistory({ undo: false, redo: false });

    await raiseOne.click();
    await canvas().click({ position: position(crossing, 4 * HEIGHT_STEP) });
    await waitForBlocks(2);
    expect(deckSteps()).toEqual([0, 4]);
    const stackedCity = savedCity();

    await button('Erase').click();
    await picker.selectOptions('0');
    await canvas().click({ position: position(crossing, ROAD_SURFACE_Y) });
    await waitForBlocks(1);
    expect(deckSteps()).toEqual([4]);

    await button('Undo').click();
    await waitForBlocks(2);
    expect(savedCity()).toEqual(stackedCity);
    await button('Redo').click();
    await waitForBlocks(1);
    expect(deckSteps()).toEqual([4]);

    const editedCity = savedCity();
    app?.dispose();
    await enterBuilder();
    await openCity(city.id, city.name);
    expect(app?.getActiveCity()).toEqual(editedCity);
  });

  it('sculpts and reopens a saved approach and preserves redo after rejecting a stroke over a road', { timeout: 35_000 }, async () => {
    const library = libraryWithSmallStarter();
    const city = library.create('sculpt-bay', 'Sculpt Bay');
    const roadCell = { x: 0, z: 2 };
    library.placeBlock(city.id, 'pavement-road', roadCell, 90);
    const savedCity = () => openCityLibrary(localStorage).get(city.id)!;
    const strip = [-2, -1, 0, 1, 2].map((x) => ({ x, z: 0 }));
    const summit = { x: 2, z: 0 };
    const cornerSteps = (cell: GridCoord) => {
      const tile = savedCity().terrain?.find(({ x, z }) => x === cell.x && z === cell.z);
      return tile ? Object.values(tile.corners) : [0, 0, 0, 0];
    };
    const expectSteps = (steps: number[]) => expect(strip.map(cornerSteps)).toEqual(steps.map((step) => Array(4).fill(step)));
    const status = page.getByTestId('builder-status');

    await enterBuilder();
    await openCity(city.id, city.name);
    const flatten = button('Flatten');
    await flatten.click();
    const scale = page.getByText('16 × 16 m cell · 1.5 m per step');
    const picker = page.getByTestId('flatten-height-picker');
    await expect.element(picker).toHaveAccessibleName('Flatten height');
    await expect.element(scale).toBeVisible();
    const tray = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
    expect(flatten.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(tray.top);
    expect(scale.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(tray.bottom);
    expect(picker.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(tray.bottom);
    expect(picker.getByRole('option').elements().map((option) => (option as HTMLOptionElement).value))
      .toEqual(Array.from({ length: 21 }, (_, index) => String(index)));
    await expect.element(picker.getByRole('option', { name: '30 m (step 20)' })).toBeInTheDocument();
    await picker.selectOptions('4');
    await expect.element(status).toMatchTextContent(/Flatten to 6 m \(step 4\)/);
    await expect.element(button('Rotate 90° clockwise (R), current 0°')).toBeDisabled();
    await canvas().click({ position: position(summit) });
    await expect.element(status).toMatchTextContent(/Sculpted terrain.*Auto-saved/);
    expectSteps([0, 0, 0, 0, 4]);
    const plateau = savedCity();

    await button('Smooth').click();
    await expect.element(picker).not.toBeVisible();
    await userEvent.dragAndDrop(canvas(), canvas(), {
      sourcePosition: position({ x: -2, z: 0 }),
      targetPosition: position(summit, 4 * HEIGHT_STEP),
    });
    await expect.element(status).toMatchTextContent(/Sculpted terrain.*Auto-saved/);
    expectSteps([0, 1, 2, 3, 4]);
    expect(savedCity().terrain).toHaveLength(4);
    const approach = savedCity();

    await button('Undo').click();
    await expect.element(status).toMatchTextContent(/Undid edit/);
    expect(savedCity()).toEqual(plateau);
    await expectHistory({ undo: true, redo: true });

    await button('Raise').click();
    await drag({ x: -1, z: 2 }, { x: 1, z: 2 });
    await expect.element(status).toMatchTextContent(/Cannot sculpt terrain.*road/i);
    expect(savedCity()).toEqual(plateau);
    await expectHistory({ undo: true, redo: true });

    await button('Redo').click();
    await expect.element(status).toMatchTextContent(/Redid edit/);
    expect(savedCity()).toEqual(approach);
    app?.dispose();
    await enterBuilder();
    await openCity(city.id, city.name);
    expect(app?.getActiveCity()).toEqual(approach);
    await expectHistory({ undo: false, redo: false });

    await button('Autumn Scenery & Terrain').click();
    const exposedTile = { x: -2, z: -2 };
    await button('Raise').click();
    await canvas().click({ position: position(exposedTile) });
    await expect.element(status).toMatchTextContent(/Sculpted terrain.*Auto-saved/);
    expect(cornerSteps(exposedTile)).toEqual([1, 1, 1, 1]);
    await button('Lower').click();
    await canvas().click({ position: position(exposedTile, HEIGHT_STEP) });
    await expect.element(status).toMatchTextContent(/Sculpted terrain.*Auto-saved/);
    expect(cornerSteps(exposedTile)).toEqual([0, 0, 0, 0]);
  });

  it('cuts a large bend through a painted hill and restores the hill after erase', { timeout: 35_000 }, async () => {
    const city = libraryWithSmallStarter().create('cut-bend', 'Cut Bend');
    const hill = { x: 1, z: 0 };
    const anchor = { x: 0, z: 0 };
    const saved = () => openCityLibrary(localStorage).get(city.id)!;

    await enterBuilder();
    await openCity(city.id, city.name);
    await button('Flatten').click();
    await page.getByTestId('flatten-height-picker').selectOptions('4');
    await canvas().click({ position: position(hill) });
    await expect.element(page.getByTestId('builder-status')).toMatchTextContent(/Sculpted terrain.*Auto-saved/);
    await button('Paint Pavement').click();
    await canvas().click({ position: position(hill, 4 * HEIGHT_STEP) });
    await waitForBlocks(0);
    const original = saved();
    expect(original.terrain).toEqual([{
      ...hill, paint: 'pavement',
      corners: { northwest: 4, northeast: 4, southeast: 4, southwest: 4 },
    }]);

    await page.getByTestId('category-chip-road').click();
    await page.getByRole('textbox', { name: 'Search palette' }).fill('large sweeping corner');
    await button('Large Sweeping Corner').click();
    await canvas().click({ position: position(anchor) });
    await waitForBlocks(1);
    const withBend = saved();
    expect(withBend.blocks).toEqual([expect.objectContaining({
      ...anchor, pieceId: 'pavement-road-corner-large', rotation: 0,
    })]);
    expect(withBend.blocks[0]!.elevation ?? 0).toBe(0);
    expect(withBend.terrain).toEqual(original.terrain);
    expect(createHeightProfile(withBend).cutWalls.length).toBeGreaterThan(0);

    await button('Undo').click();
    await waitForBlocks(0);
    expect(saved()).toEqual(original);

    await button('Redo').click();
    await waitForBlocks(1);
    expect(saved()).toEqual(withBend);

    app?.dispose();
    await enterBuilder();
    await openCity(city.id, city.name);
    await waitForBlocks(1);
    expect(app?.getActiveCity()).toEqual(withBend);
    await expectHistory({ undo: false, redo: false });

    await page.getByTestId('erase-tool-button').click();
    // Click through the excavated part, beyond the bend's anchor cell.
    const cutRoad = projectWorldPointToViewport(app!.getStage()!.getSnapshot(), {
      x: 0.85 * GRID_CELL_SIZE, y: 0, z: 0.45 * GRID_CELL_SIZE,
    });
    await canvas().click({ position: cutRoad });
    await waitForBlocks(0);
    expect(saved()).toEqual(original);
  });

  it('paints and erases intervening cells in one edit per primary drag', { timeout: 35_000 }, async () => {
    const city = libraryWithSmallStarter().create('paint-bay', 'Paint Bay');
    const west = { x: -1, z: 0 };
    const center = { x: 0, z: 0 };
    const east = { x: 1, z: 0 };
    const road = getRoadBlockPiece('pavement-road')!;
    const expected = [west, center, east].map((cell) => ({ ...cell, pieceId: road.id, rotation: 90 }));
    const savedBlocks = () => [...openCityLibrary(localStorage).get(city.id)!.blocks].sort((a, b) => a.x - b.x);

    await enterBuilder();
    await openCity(city.id, city.name);
    await expectHistory({ undo: false, redo: false });
    await button('Straight Road').click();
    await userEvent.keyboard('r');
    await expectHistory({ undo: false, redo: false });

    await drag(west, east);
    await waitForBlocks(3);
    expect(savedBlocks()).toEqual(expected);
    await expectHistory({ undo: true, redo: false });
    await button('Undo').click();
    await waitForBlocks(0);
    expect(savedBlocks()).toEqual([]);
    await expectHistory({ undo: false, redo: true });

    await page.getByTestId('erase-tool-button').click();
    await canvas().click({ position: position(center) });
    await expectHistory({ undo: false, redo: true });
    await userEvent.keyboard('{Control>}y{/Control}');
    await waitForBlocks(3);
    expect(savedBlocks()).toEqual(expected);

    // An editable field keeps both shortcuts even with history available.
    const search = page.getByRole('textbox', { name: 'Search palette' });
    await search.click();
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(savedBlocks()).toEqual(expected);
    await drag(east, west, ROAD_SURFACE_Y);
    await waitForBlocks(0);
    expect(savedBlocks()).toEqual([]);
    await userEvent.keyboard('{Meta>}z{/Meta}');
    await waitForBlocks(3);
    expect(savedBlocks()).toEqual(expected);
    await search.click();
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(savedBlocks()).toEqual(expected);
    await button('Redo').click();
    await waitForBlocks(0);
    expect(savedBlocks()).toEqual([]);

    await button('Undo').click();
    await waitForBlocks(3);
    await button('Route checkpoint').click();
    const savedCheckpoints = () => openCityLibrary(localStorage).get(city.id)?.markers.routeCheckpoints;
    await drag(west, east, ROAD_SURFACE_Y);
    expect(savedCheckpoints()).toEqual([]);
    await expectHistory({ undo: true, redo: true });
    await canvas().click({ position: position(center, ROAD_SURFACE_Y) });
    expect(savedCheckpoints()).toEqual([center]);
    await expectHistory({ undo: true, redo: false });
    await button('Undo').click();
    expect(savedCheckpoints()).toEqual([]);
  });

  it('restores ordered checkpoints and race readiness, saves in place, and clears history when another city opens', { timeout: 35_000 }, async () => {
    const library = openCityLibrary(localStorage);
    const city = library.create('history-course', 'History Course');
    const start = { x: 0, z: -2 };
    const pit = { x: -1, z: -2 };
    const first = { x: 0, z: 0 };
    const second = { x: 0, z: -1 };
    for (const cell of [start, second, first, pit]) {
      library.placeBlock(city.id, 'pavement-road', cell, 90);
    }
    library.placeMarker(city.id, 'start-finish', start);
    library.placeMarker(city.id, 'route-checkpoint', first);
    library.placeMarker(city.id, 'route-checkpoint', second);
    library.placeMarker(city.id, 'repair-slot', pit);
    const original = library.get(city.id)!;
    const starter = library.get(STARTER_CITY.id);
    const saved = () => openCityLibrary(localStorage).get(city.id);
    const checkpointBadges = () => root.querySelectorAll<HTMLElement>('[data-marker-type="route-checkpoint"]');
    const displayedCheckpoints = () => Array.from(checkpointBadges(), (badge) => [
      Number(badge.dataset.checkpointOrder), Number(badge.dataset.gridZ),
    ]);

    await enterBuilder();
    await openCity(city.id, city.name);
    await expect.element(summary()).toHaveAttribute('data-readiness', 'race-ready');
    expect(displayedCheckpoints()).toEqual([[1, first.z], [2, second.z]]);

    await page.getByTestId('erase-tool-button').click();
    await canvas().click({ position: position(first, ROAD_SURFACE_Y) });
    await waitForBlocks(3);
    expect(displayedCheckpoints()).toEqual([[1, second.z]]);
    await canvas().click({ position: position(pit, ROAD_SURFACE_Y) });
    await waitForBlocks(2);
    await expect.element(summary()).toHaveAttribute('data-readiness', 'draft');
    const erased = saved();

    await userEvent.keyboard('{Control>}z{/Control}');
    await waitForBlocks(3);
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitForBlocks(4);
    await expect.element(summary()).toHaveAttribute('data-readiness', 'race-ready');
    expect(displayedCheckpoints()).toEqual([[1, first.z], [2, second.z]]);
    expect(saved()).toEqual(original);

    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitForBlocks(3);
    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}');
    await waitForBlocks(2);
    expect(saved()).toEqual(erased);
    expect(displayedCheckpoints()).toEqual([[1, second.z]]);
    await expect.element(summary()).toHaveAttribute('data-readiness', 'draft');

    await button('Undo').click();
    await waitForBlocks(3);
    await expectHistory({ undo: true, redo: true });
    const partiallyRestored = saved();
    await openCity(STARTER_CITY.id, STARTER_CITY.name);
    await expectHistory({ undo: false, redo: false });
    await openCity(city.id, city.name);
    await waitForBlocks(3);
    await expectHistory({ undo: false, redo: false });
    expect(displayedCheckpoints()).toEqual([[1, second.z]]);
    expect(saved()).toEqual(partiallyRestored);
    const reopenedLibrary = openCityLibrary(localStorage);
    expect(reopenedLibrary.list().map(({ id }) => id)).toEqual([STARTER_CITY.id, city.id]);
    expect(reopenedLibrary.get(STARTER_CITY.id)).toEqual(starter);
  });
});
