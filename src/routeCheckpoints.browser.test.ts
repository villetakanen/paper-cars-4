import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  listCityMarkers,
  openCityLibrary,
} from './city/index.js';
import { projectWorldPointToViewport } from './stage/index.js';

test('reopens checkpoints in placement order and updates readiness when the only pit road is erased', { timeout: 35_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  const library = openCityLibrary(localStorage);
  const draftId = 'course-draft';
  const draftName = 'Course Draft';
  const start = { x: 0, z: -2 };
  const pit = { x: -1, z: -2 };
  const first = { x: 0, z: 0 };
  const second = { x: 0, z: -1 };
  library.create(draftId, draftName);
  for (const cell of [start, second, first, pit]) {
    library.placeRoadBlock(draftId, 'pavement-road', cell);
  }
  library.placeMarker(draftId, 'start-finish', start);
  library.placeMarker(draftId, 'repair-slot', pit);

  const root = document.createElement('div');
  document.body.append(root);
  let app = mountApp(root);
  const stage = page.getByTestId('city-stage');
  const summary = page.getByTestId('city-summary-badge');
  const enter = async () => {
    await page.getByRole('button', { name: 'City Builder', exact: true }).click();
    await app.getStage()!.waitForReady();
  };
  const openDraft = async () => {
    await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
    await page.getByRole('dialog', { name: 'Saved cities' }).getByRole('button', { name: draftName, exact: true }).click();
    await expect.element(stage).toHaveAttribute('data-city-id', draftId);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };
  const renderedMarkers = () => app.getStage()!.getSnapshot().markers.map(({ marker }) => marker);
  const expected = listCityMarkers({
    startFinish: start,
    repairSlots: [pit],
    routeCheckpoints: [first, second],
  });

  try {
    await enter();
    expect(renderedMarkers()).toEqual(listCityMarkers(STARTER_CITY.markers));
    await openDraft();
    await expect.element(summary).toHaveAttribute('data-readiness', 'draft');
    const before = app.getStage()!.getSnapshot().blocks;
    await page.getByRole('button', { name: 'Route checkpoint', exact: true }).click();
    for (const cell of [first, second]) {
      const snapshot = app.getStage()!.getSnapshot();
      const position = projectWorldPointToViewport(snapshot, { ...cell, y: ROAD_SURFACE_Y });
      await page.getByTestId('city-stage-canvas').click({ position });
    }
    await expect.element(summary).toHaveAttribute('data-readiness', 'race-ready');
    expect(renderedMarkers()).toEqual(expected);

    app.dispose();
    app = mountApp(root);
    await enter();
    expect(renderedMarkers()).toEqual(listCityMarkers(STARTER_CITY.markers));
    await openDraft();
    expect(app.getStage()!.getSnapshot().blocks).toEqual(before);
    expect(renderedMarkers()).toEqual(expected);
    const badges = [...root.querySelectorAll('[data-marker-type="route-checkpoint"]')];
    expect(badges.map((badge) => [badge.textContent, badge.getAttribute('data-grid-z')]))
      .toEqual([['1', '0'], ['2', '-1']]);
    await expect.element(summary).toHaveAttribute('data-readiness', 'race-ready');

    // Erasing the only pit road saves the block and marker change together and updates the chrome.
    await page.getByTestId('erase-tool-button').click();
    const position = projectWorldPointToViewport(app.getStage()!.getSnapshot(), { ...pit, y: ROAD_SURFACE_Y });
    await page.getByTestId('city-stage-canvas').click({ position });
    await expect.element(summary).toHaveAttribute('data-readiness', 'draft');
    const updated = openCityLibrary(localStorage).get(draftId)!;
    expect(updated.blocks).toHaveLength(before.length - 1);
    expect(updated.markers).toEqual({ startFinish: start, repairSlots: [], routeCheckpoints: [first, second] });
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
