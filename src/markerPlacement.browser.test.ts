// @module-tag gameplay-builder

import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  listCityMarkers,
  openCityLibrary,
} from './city/index.js';
import { HEIGHT_STEP } from './city/profile.js';
import { projectWorldPointToViewport } from './stage/index.js';

test('saves crossing checkpoints on their selected decks through erase, undo, redo, and reload', { timeout: 35_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1024, 600);
  const library = openCityLibrary(localStorage);
  const cell = { x: 0, z: 0 };
  const lower = { ...cell, pieceId: 'road-straight', rotation: 180, elevation: 3 } as const;
  const upper = { ...lower, rotation: 0, elevation: 7 } as const;
  const start = { x: 0, z: -1 };
  const pit = { x: 1, z: 0 };
  const otherRoads = [start, pit].map((coord) => ({ ...coord, pieceId: lower.pieceId, rotation: 0 as const }));
  const terrain = [{
    ...cell, paint: 'pavement' as const, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 },
  }];
  const crossing = library.restoreLayout(STARTER_CITY, {
    ...STARTER_CITY,
    blocks: [lower, upper, ...otherRoads],
    terrain,
    markers: { startFinish: start, routeCheckpoints: [], repairSlots: [pit] },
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
  const badge = (order: number) => page.getByTestId('stage-marker').filter({ hasText: new RegExp(`^${order}$`) });
  const markerCoords = [{ ...cell, elevation: 3 }, { ...cell, elevation: 7 }];
  const clickDeck = async (elevation: number) => {
    const position = projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
      ...cell, y: elevation * HEIGHT_STEP + ROAD_SURFACE_Y,
    });
    await canvas.click({ position });
  };
  const openCrossing = async () => {
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-city-id', STARTER_CITY.id);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };
  const waitForMarkers = async (count: number) => {
    await expect.element(stage).toHaveAttribute('data-rendered-markers', String(count + 2));
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };

  try {
    await openCrossing();
    const summary = page.getByTestId('city-summary-badge');
    await expect.element(summary).toHaveAttribute('data-readiness', 'draft');
    await button('Route checkpoint').click();
    await expect.element(picker).toHaveValue('auto');
    await clickDeck(7);
    await expect.element(page.getByTestId('stage-placement-pill')).toMatchTextContent(/Choose a road height/);
    expect(saved().markers.routeCheckpoints).toEqual([]);

    await picker.selectOptions('3');
    await clickDeck(3);
    await waitForMarkers(1);
    expect(saved().markers.routeCheckpoints).toEqual([markerCoords[0]]);
    await button('Open Builder navigation').click();
    await expect.element(summary).toBeVisible();
    await expect.element(summary).toHaveAttribute('data-readiness', 'race-ready');
    await userEvent.keyboard('{Escape}');
    await picker.selectOptions('7');
    await clickDeck(7);
    await waitForMarkers(2);
    expect(saved().markers.routeCheckpoints).toEqual(markerCoords);
    await expect.element(badge(1)).not.toBeVisible();
    await expect.element(badge(2)).toBeVisible();
    const [below, above] = app.getStage()!.getSnapshot().markers
      .filter(({ marker }) => marker.type === 'route-checkpoint');
    expect(below!.worldPosition.y).toBeCloseTo(3 * HEIGHT_STEP);
    expect(above!.worldPosition.y).toBeCloseTo(7 * HEIGHT_STEP);
    expect(above!.labelAnchor.y - below!.labelAnchor.y).toBeCloseTo(4 * HEIGHT_STEP);

    await picker.selectOptions('3');
    await expect.element(badge(1)).toBeVisible();
    await expect.element(badge(2)).not.toBeVisible();
    await button('Erase').click();
    await clickDeck(3);
    await waitForMarkers(1);
    expect(saved().blocks).toEqual([upper, ...otherRoads]);
    expect(saved().terrain).toEqual(terrain);
    expect(saved().markers.routeCheckpoints).toEqual([markerCoords[1]]);
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitForMarkers(2);
    expect(saved().markers.routeCheckpoints).toEqual(markerCoords);

    await button('Redo').click();
    await waitForMarkers(1);
    const afterRedo = saved();
    expect(afterRedo.blocks).toEqual([upper, ...otherRoads]);
    expect(afterRedo.markers.routeCheckpoints).toEqual([markerCoords[1]]);
    expect(afterRedo.terrain).toEqual(terrain);

    app.dispose();
    app = mountApp(root);
    await openCrossing();
    await waitForMarkers(1);
    expect(app.getActiveCity()).toEqual(afterRedo);
    expect(app.getStage()!.getSnapshot().markers.map(({ marker }) => marker)).toEqual(listCityMarkers(afterRedo.markers));
    await expect.element(badge(1)).toBeVisible();
    await expect.element(button('Undo')).toBeDisabled();
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
