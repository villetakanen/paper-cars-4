// @module-tag gameplay-builder

import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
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

function getControlledGroup(control: Element): HTMLElement {
  const groupId = control.getAttribute('aria-controls');
  expect(groupId).toBeTruthy();
  const group = document.getElementById(groupId!);
  expect(group).toBeInstanceOf(HTMLElement);
  return group as HTMLElement;
}

const MARKER_LABELS = ['Start / Finish', 'Route checkpoint', 'Repair slot'] as const;

async function selectToolbarMarker(nextLabel: (typeof MARKER_LABELS)[number]): Promise<void> {
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const flyout = strip.getByRole('group', { name: 'Race markers' });
  const triggerEl = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')]
    .find((node) => MARKER_LABELS.includes(node.getAttribute('aria-label') as (typeof MARKER_LABELS)[number]));
  expect(triggerEl).toBeDefined();
  const currentLabel = triggerEl!.getAttribute('aria-label')!;
  const trigger = strip.getByRole('button', { name: currentLabel, exact: true }).first();
  if (triggerEl!.getAttribute('aria-pressed') !== 'true') {
    await trigger.click();
    await expect.element(trigger).toHaveAttribute('aria-pressed', 'true');
  }
  if (currentLabel === nextLabel) return;
  if (triggerEl!.getAttribute('aria-expanded') !== 'true') {
    await trigger.click();
    await expect.element(flyout).toBeVisible();
  }
  await flyout.getByRole('button', { name: nextLabel, exact: true }).click();
  const updatedTrigger = strip.getByRole('button', { name: nextLabel, exact: true }).first();
  await expect.element(updatedTrigger).toHaveAttribute('aria-pressed', 'true');
  await expect.element(updatedTrigger).toHaveAttribute('aria-expanded', 'false');
}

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
  const expectCheckpointBadgeVisibility = async (order: number, visible: boolean) => {
    await expect.poll(() => {
      const badges = [
        ...stage.element().querySelectorAll<HTMLElement>(
          `[data-testid="stage-marker"][data-marker-type="route-checkpoint"][data-checkpoint-order="${order}"]:not([data-preview-role])`,
        ),
      ];
      if (badges.length !== 1) return `count:${badges.length}`;
      const badgeEl = badges[0]!;
      let isVisible = true;
      for (let node: HTMLElement | null = badgeEl; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (node.hidden || style.display === 'none' || style.visibility === 'hidden') {
          isVisible = false;
          break;
        }
      }
      return isVisible ? 'visible' : 'hidden';
    }).toBe(visible ? 'visible' : 'hidden');
  };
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
    await selectToolbarMarker('Route checkpoint');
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
    await expectCheckpointBadgeVisibility(1, false);
    await expectCheckpointBadgeVisibility(2, true);
    const [below, above] = app.getStage()!.getSnapshot().markers
      .filter(({ marker }) => marker.type === 'route-checkpoint');
    expect(below!.worldPosition.y).toBeCloseTo(3 * HEIGHT_STEP);
    expect(above!.worldPosition.y).toBeCloseTo(7 * HEIGHT_STEP);
    expect(above!.labelAnchor.y - below!.labelAnchor.y).toBeCloseTo(4 * HEIGHT_STEP);

    await picker.selectOptions('3');
    await expectCheckpointBadgeVisibility(1, true);
    await expectCheckpointBadgeVisibility(2, false);
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    await strip.getByRole('button', { name: 'Erase', exact: true }).click();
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
    await expectCheckpointBadgeVisibility(1, true);
    await expect.element(button('Undo')).toBeDisabled();
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

test('registers Race markers in the vertical strip with remembered selection independently of the Build Palette', async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);

  try {
    await app.openCityBuilder().waitForReady();
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const flyout = strip.getByRole('group', { name: 'Race markers' });
    const startTrigger = strip.getByRole('button', { name: 'Start / Finish', exact: true }).first();
    const palette = page.getByTestId('road-pieces-toolbar').element();
    const deselect = page.getByTestId('deselect-road-piece');

    // Build Palette omits the Race Markers section, Markers filter chip, marker options, and action duplicates.
    expect(palette.querySelector('[data-testid="palette-section-marker"]')).toBeNull();
    expect(palette.querySelector('[data-testid="category-chip-marker"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-start-finish"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-route-checkpoint"]')).toBeNull();
    expect(palette.querySelector('[data-testid="marker-option-repair-slot"]')).toBeNull();
    expect(palette.querySelector('[data-testid="deselect-road-piece"]')).toBeNull();
    expect(palette.querySelector('[data-testid="undo-button"]')).toBeNull();
    expect(palette.querySelector('[data-testid="redo-button"]')).toBeNull();
    expect(palette.contains(deselect.element())).toBe(false);

    await expect.element(strip).toHaveAttribute('aria-orientation', 'vertical');
    const groups = [...strip.element().querySelectorAll('[role="group"]')].map((node) => node.getAttribute('aria-label'));
    expect(groups).toEqual(['Elevate terrain', 'Paint terrain', 'Roads', 'Scenery', 'Markings', 'Race markers']);
    const stripTriggers = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')];
    expect(stripTriggers).toHaveLength(7);
    const eraseSlotTrigger = stripTriggers[6]!;
    expect(eraseSlotTrigger.getAttribute('aria-label')).toBe('Erase');
    expect(eraseSlotTrigger.hasAttribute('aria-controls')).toBe(false);
    expect(eraseSlotTrigger.hasAttribute('aria-expanded')).toBe(false);
    expect(eraseSlotTrigger.closest('.builder-tool-strip__slot')?.querySelector('[role="group"]')).toBeNull();

    const trigger = startTrigger.element() as HTMLButtonElement;
    await expect.element(startTrigger).toHaveAttribute('data-tool', 'start-finish');
    await expect.element(startTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(startTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(getControlledGroup(trigger).hidden).toBe(true);

    // Keyboard activation arms Start / Finish without opening the group; second Enter opens the group.
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(startTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(startTrigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{Enter}');
    await expect.element(startTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect.element(flyout).toBeVisible();
    await expect.element(flyout).toHaveAttribute('id', trigger.getAttribute('aria-controls')!);

    const choices = [...flyout.element().querySelectorAll('button')];
    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Start / Finish',
      'Route checkpoint',
      'Repair slot',
    ]);
    const iconMarkups = choices.map((choice) => choice.querySelector('svg')?.innerHTML ?? '');
    expect(new Set(iconMarkups).size).toBe(3);
    for (const choice of choices) {
      expect(choice.querySelectorAll('svg path').length).toBeGreaterThanOrEqual(4);
    }
    const [startIcon, checkpointIcon, repairIcon] = iconMarkups;
    expect(trigger.querySelector('svg')?.innerHTML).toBe(startIcon);
    await expect.element(flyout.getByRole('button', { name: 'Start / Finish', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect.element(flyout.getByRole('button', { name: 'Route checkpoint', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect.element(flyout.getByRole('button', { name: 'Repair slot', exact: true })).toHaveAttribute('aria-pressed', 'false');

    const checkLayout = () => {
      const stripRect = strip.element().getBoundingClientRect();
      const triggerRect = trigger.getBoundingClientRect();
      const flyoutRect = flyout.element().getBoundingClientRect();
      const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(stripRect.bottom).toBeLessThan(trayRect.top);
      expect(triggerRect.bottom).toBeLessThan(trayRect.top);
      expect(eraseSlotTrigger.getBoundingClientRect().bottom).toBeLessThan(trayRect.top);
      expect(flyoutRect.left).toBeGreaterThan(triggerRect.right);
      expect(flyoutRect.top).toBeGreaterThanOrEqual(railRect.bottom);
      expect(flyoutRect.bottom).toBeLessThan(trayRect.top);
      expect(flyoutRect.right).toBeLessThan(window.innerWidth);
    };
    checkLayout();
    await page.viewport(1024, 768);
    checkLayout();
    await page.viewport(1280, 800);
    checkLayout();
    await page.viewport(1024, 600);

    // Select Repair slot via keyboard; slot button updates in place independently of the palette.
    await userEvent.keyboard('{Tab}{Tab}{Tab}');
    await expect.element(flyout.getByRole('button', { name: 'Repair slot', exact: true })).toHaveFocus();
    await userEvent.keyboard(' ');
    const repairTrigger = strip.getByRole('button', { name: 'Repair slot', exact: true }).first();
    expect(repairTrigger.element()).toBe(trigger);
    await expect.element(repairTrigger).toHaveFocus();
    await expect.element(repairTrigger).toHaveAttribute('data-tool', 'repair-slot');
    await expect.element(repairTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(repairTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger.querySelector('svg')?.innerHTML).toBe(repairIcon);

    // Escape closes an open group first, then clears active selection while preserving the remembered tool.
    await userEvent.keyboard('{Enter}');
    await expect.element(repairTrigger).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    await expect.element(repairTrigger).toHaveFocus();
    await expect.element(repairTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(repairTrigger).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('{Escape}');
    await expect.element(repairTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(repairTrigger).toHaveAttribute('data-tool', 'repair-slot');

    // One-click return works after using another category without disrupting existing categories.
    const riseTrigger = strip.getByRole('button', { name: 'Rise', exact: true }).first();
    await riseTrigger.click();
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(repairTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(repairTrigger).toHaveAttribute('data-tool', 'repair-slot');

    await repairTrigger.click();
    await expect.element(repairTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(repairTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'false');

    // Opening the flyout and choosing Route checkpoint updates the slot icon and remembered tool.
    await repairTrigger.click();
    await flyout.getByRole('button', { name: 'Route checkpoint', exact: true }).click();
    const checkpointTrigger = strip.getByRole('button', { name: 'Route checkpoint', exact: true }).first();
    expect(checkpointTrigger.element()).toBe(trigger);
    await expect.element(checkpointTrigger).toHaveAttribute('data-tool', 'route-checkpoint');
    await expect.element(checkpointTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(checkpointTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger.querySelector('svg')?.innerHTML).toBe(checkpointIcon);

    // Standalone Deselect clears active state while keeping Route checkpoint remembered in the strip.
    await deselect.click();
    await expect.element(checkpointTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(checkpointTrigger).toHaveAttribute('data-tool', 'route-checkpoint');

    // One click returns directly to Route checkpoint.
    await checkpointTrigger.click();
    await expect.element(checkpointTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(checkpointTrigger).toHaveAttribute('aria-expanded', 'false');

    // Legacy palette sculpt tool still clears strip active state without selecting a strip category.
    await page.getByTestId('category-chip-scenery').click();
    const legacyLower = page.getByTestId('sculpt-option-lower');
    await legacyLower.click();
    await expect.element(legacyLower).toHaveAttribute('aria-pressed', 'true');
    await expect.element(checkpointTrigger).toHaveAttribute('aria-pressed', 'false');
    await expect.element(checkpointTrigger).toHaveAttribute('data-tool', 'route-checkpoint');
    await expect.element(riseTrigger).toHaveAttribute('aria-pressed', 'false');
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

test('previews marker place, replace, remove, checkpoint order, relocation, blocked, touch, and disposal', { timeout: 35_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1024, 600);
  const library = openCityLibrary(localStorage);
  const crossing = { x: 0, z: 0 };
  const start = { x: -2, z: 0 };
  const moveTarget = { x: 2, z: 0 };
  const cp1 = { x: 4, z: 0 };
  const cp2 = { x: 6, z: 0 };
  const curve = { x: 8, z: 0 };
  const sliver = { x: 8, z: 1 };
  const lower = { ...crossing, pieceId: 'road-straight', rotation: 180, elevation: 3 } as const;
  const upper = { ...crossing, pieceId: 'road-straight', rotation: 0, elevation: 7 } as const;
  library.restoreLayout(STARTER_CITY, {
    ...STARTER_CITY,
    blocks: [
      lower,
      upper,
      { ...start, pieceId: 'road-straight', rotation: 90 },
      { ...moveTarget, pieceId: 'road-straight', rotation: 90 },
      { ...cp1, pieceId: 'road-straight', rotation: 90 },
      { ...cp2, pieceId: 'road-straight', rotation: 90 },
      { ...curve, pieceId: 'road-curve', rotation: 0 },
    ],
    markers: {
      startFinish: start,
      routeCheckpoints: [cp1, cp2],
      repairSlots: [{ ...crossing, elevation: 3 }, { ...crossing, elevation: 7 }, sliver],
    },
  });

  const update = THREE.Scene.prototype.updateMatrixWorld;
  let builderScene: THREE.Scene | undefined;
  const sceneSpy = vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (this: THREE.Scene, force) {
    if (this.getObjectByName('city-markers')) builderScene = this;
    update.call(this, force);
  });
  const textureDisposeSpy = vi.spyOn(THREE.CanvasTexture.prototype, 'dispose');

  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);
  const stage = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const picker = page.getByRole('combobox', { name: 'Road height' });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const saved = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;
  const initialMarkers = saved().markers;
  const project = (coord: { x: number; z: number }, elevation = 0) =>
    projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
      x: coord.x,
      y: elevation * HEIGHT_STEP + ROAD_SURFACE_Y,
      z: coord.z,
    });
  const movePointer = (pos: { x: number; y: number }, type: 'mouse' | 'touch' = 'mouse') => {
    const rect = canvas.element().getBoundingClientRect();
    canvas.element().dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      pointerType: type,
      clientX: rect.left + pos.x,
      clientY: rect.top + pos.y,
    }));
  };
  const leavePointer = () => {
    canvas.element().dispatchEvent(new PointerEvent('pointerleave', {
      bubbles: true,
      pointerType: 'mouse',
      relatedTarget: document.body,
    }));
  };
  const tap = (pos: { x: number; y: number }) => {
    const rect = canvas.element().getBoundingClientRect();
    const init: PointerEventInit = {
      bubbles: true,
      isPrimary: true,
      button: 0,
      pointerId: 7,
      pointerType: 'touch',
      clientX: rect.left + pos.x,
      clientY: rect.top + pos.y,
    };
    canvas.element().dispatchEvent(new PointerEvent('pointerdown', init));
    canvas.element().dispatchEvent(new PointerEvent('pointerup', init));
  };
  const previewGroup = () => builderScene!.getObjectByName('preview-markers')!;
  const canonicalGroup = () => builderScene!.getObjectByName('city-markers')!;

  try {
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');

    // 1. Ambiguous crossing keeps selection as Incomplete until a road height is chosen.
    await selectToolbarMarker('Route checkpoint');
    await expect.element(picker).toHaveValue('auto');
    movePointer(project(crossing, 7));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'incomplete');
    await expect.element(stage).toHaveAttribute('data-selected-cells', '0,0');
    expect(stage.element().dataset.previewMarkerOperation).toBeUndefined();
    expect(previewGroup().children).toHaveLength(0);
    await canvas.click({ position: project(crossing, 7) });
    expect(saved().markers).toEqual(initialMarkers);
    await expect.element(undo).toBeDisabled();

    // Selecting Step 7 updates the same selection to Ready replace preview with prospective checkpoint #3,
    // while preserving the repair slot on the crossing's lower deck (Step 3).
    await picker.selectOptions('7');
    await expect.element(stage).toHaveAttribute('data-selected-cells', '0,0');
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'replace');
    expect(canonicalGroup().visible).toBe(false);
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === 'added'
      && child.userData.markerType === 'route-checkpoint'
      && child.userData.order === 3
      && child.getObjectByName('checkpoint-number')?.userData.order === 3,
    )).toBe(true);
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === undefined
      && child.userData.markerType === 'repair-slot'
      && child.userData.x === crossing.x
      && child.userData.z === crossing.z
      && child.userData.elevation === 3,
    )).toBe(true);
    await expect.element(page.getByTestId('stage-marker').filter({ hasText: /^3$/ })).toBeVisible();

    // Moving within the same Ready cell reuses the preview without tearing down or disposing textures.
    const previewChildBeforeMove = previewGroup().children[0];
    const disposalsBeforeSameCellMove = textureDisposeSpy.mock.calls.length;
    const step7Pos = project(crossing, 7);
    movePointer({ x: step7Pos.x + 1, y: step7Pos.y + 1 });
    await expect.element(stage).toHaveAttribute('data-selected-cells', '0,0');
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    expect(previewGroup().children[0]).toBe(previewChildBeforeMove);
    expect(textureDisposeSpy.mock.calls.length).toBe(disposalsBeforeSameCellMove);

    // Transitioning directly from an active Ready preview to Incomplete clears the proposal and preserves history.
    const disposalsBeforeIncomplete = textureDisposeSpy.mock.calls.length;
    await picker.selectOptions('auto');
    await expect.element(stage).toHaveAttribute('data-selected-cells', '0,0');
    await expect.element(stage).toHaveAttribute('data-selection-state', 'incomplete');
    expect(stage.element().dataset.previewMarkerOperation).toBeUndefined();
    expect(previewGroup().children).toHaveLength(0);
    expect(canonicalGroup().visible).toBe(true);
    expect(textureDisposeSpy.mock.calls.length).toBeGreaterThan(disposalsBeforeIncomplete);
    expect(saved().markers).toEqual(initialMarkers);

    // Re-selecting Step 7 restores the Ready preview; Escape exits, clears it, and releases preview textures.
    await picker.selectOptions('7');
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'replace');
    const disposalsBeforeClear = textureDisposeSpy.mock.calls.length;
    (stage.element() as HTMLElement).focus();
    await userEvent.keyboard('{Escape}');
    await expect.element(stage).toHaveAttribute('data-placement-mode', 'none');
    expect(previewGroup().children).toHaveLength(0);
    expect(canonicalGroup().visible).toBe(true);
    expect(stage.element().dataset.previewMarkerOperation).toBeUndefined();
    expect(textureDisposeSpy.mock.calls.length).toBeGreaterThan(disposalsBeforeClear);
    expect(saved().markers).toEqual(initialMarkers);

    // 2. Same-type removal preview shows faded removed marker, cancels on leave, and removes once on confirm
    // while preserving the marker on the other crossing deck (Step 3).
    await selectToolbarMarker('Repair slot');
    await picker.selectOptions('7');
    movePointer(project(crossing, 7));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'remove');
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === 'removed'
      && child.userData.markerType === 'repair-slot'
      && child.userData.elevation === 7,
    )).toBe(true);
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === undefined
      && child.userData.markerType === 'repair-slot'
      && child.userData.x === crossing.x
      && child.userData.z === crossing.z
      && child.userData.elevation === 3,
    )).toBe(true);
    await expect.element(page.getByTestId('stage-marker-preview')).toHaveAttribute('data-preview-role', 'removed');
    leavePointer();
    expect(previewGroup().children).toHaveLength(0);
    expect(saved().markers).toEqual(initialMarkers);

    await canvas.click({ position: project(crossing, 7) });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers.repairSlots).toEqual([{ ...crossing, elevation: 3 }, sliver]);
    expect(previewGroup().children).toHaveLength(0);
    expect(canonicalGroup().visible).toBe(true);
    await undo.click();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers).toEqual(initialMarkers);

    // 3. Start / Finish relocation previews both ends (added destination + removed origin).
    await selectToolbarMarker('Start / Finish');
    await picker.selectOptions('auto');
    movePointer(project(moveTarget));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'place');
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === 'added' && child.userData.x === moveTarget.x && child.userData.z === moveTarget.z,
    )).toBe(true);
    expect(previewGroup().children.some((child) =>
      child.userData.previewRole === 'removed' && child.userData.x === start.x && child.userData.z === start.z,
    )).toBe(true);
    await expect.element(page.getByTestId('stage-marker-preview')).toHaveAttribute('data-preview-role', 'removed');
    const addedStartBadge = stage.element().querySelector('[data-testid="stage-marker"][data-preview-role="added"]');
    expect(addedStartBadge?.textContent).toContain('S/F');
    expect(addedStartBadge?.getAttribute('data-grid-x')).toBe(String(moveTarget.x));
    expect(addedStartBadge?.getAttribute('data-grid-z')).toBe(String(moveTarget.z));

    // 4. Transitioning directly from an active Ready preview to a Blocked cell clears the proposal
    // and preserves markers and history.
    expect(previewGroup().children.length).toBeGreaterThan(0);
    movePointer(project(sliver));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'blocked');
    expect(stage.element().dataset.previewMarkerOperation).toBeUndefined();
    expect(previewGroup().children).toHaveLength(0);
    expect(canonicalGroup().visible).toBe(true);
    await canvas.click({ position: project(sliver) });
    expect(saved().markers).toEqual(initialMarkers);
    await expect.element(undo).toBeDisabled();

    // Confirm relocation once via mouse; origin is cleared and Undo restores it.
    movePointer(project(moveTarget));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'place');
    await canvas.click({ position: project(moveTarget) });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers.startFinish).toEqual(moveTarget);
    expect(saved().markers.repairSlots).toEqual(initialMarkers.repairSlots);
    expect(previewGroup().children).toHaveLength(0);
    expect(canonicalGroup().visible).toBe(true);

    // Undo restores original Start / Finish cleanly.
    await undo.click();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers).toEqual(initialMarkers);

    // 5. Touch requires two taps on the same anchor and confirms exactly once.
    await selectToolbarMarker('Repair slot');
    await picker.selectOptions('auto');
    tap(project(moveTarget));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'place');
    await expect.element(page.getByTestId('stage-placement-pill')).toMatchTextContent(/Tap again to place Repair slot/);
    expect(saved().markers).toEqual(initialMarkers);
    tap(project(moveTarget));
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers.repairSlots).toEqual([...initialMarkers.repairSlots, moveTarget]);
    expect(saved().markers.routeCheckpoints).toEqual([cp1, cp2]);
    expect(previewGroup().children).toHaveLength(0);
    await undo.click();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().markers).toEqual(initialMarkers);
  } finally {
    sceneSpy.mockRestore();
    textureDisposeSpy.mockRestore();
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

test('runs vertical-strip marker edits through undo, redo, reload, city switching, and race entry order', { timeout: 45_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1024, 600);
  const library = openCityLibrary(localStorage);
  const starterBefore = library.get(STARTER_CITY.id)!;
  const startOld = { x: -3, z: 0 };
  const startNew = { x: -2, z: 0 };
  const cp1 = { x: -1, z: 0 };
  const cp2 = { x: 1, z: 0 };
  const cp3 = { x: 2, z: 0 };
  const pit = { x: 3, z: 0 };
  const courseId = 'strip-course';
  const courseName = 'Strip Course';
  const base = library.create(courseId, courseName);
  const initialCourse = library.restoreLayout(base, {
    ...base,
    blocks: [-3, -2, -1, 0, 1, 2, 3].map((x) => ({
      x,
      z: 0,
      pieceId: 'road-straight' as const,
      rotation: 0 as const,
    })),
    markers: { startFinish: startOld, routeCheckpoints: [], repairSlots: [pit] },
  });
  expect(initialCourse).toBeDefined();

  const update = THREE.Scene.prototype.updateMatrixWorld;
  let raceScene: THREE.Scene | undefined;
  const sceneSpy = vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (this: THREE.Scene, force) {
    if (!this.getObjectByName('city-markers') && this.children.some((child) => child.userData.kind === 'race-marker')) {
      raceScene = this;
    }
    update.call(this, force);
  });

  const root = document.createElement('div');
  document.body.append(root);
  let app = mountApp(root);
  const stage = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const flyout = strip.getByRole('group', { name: 'Race markers' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const savedCourse = () => openCityLibrary(localStorage).get(courseId)!;
  const savedStarter = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;
  const project = (coord: { x: number; z: number }) =>
    projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
      x: coord.x,
      y: ROAD_SURFACE_Y,
      z: coord.z,
    });
  const movePointer = (pos: { x: number; y: number }) => {
    const rect = canvas.element().getBoundingClientRect();
    canvas.element().dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      pointerType: 'mouse',
      clientX: rect.left + pos.x,
      clientY: rect.top + pos.y,
    }));
  };
  const selectStripMarker = async (currentLabel: string, nextLabel: string) => {
    const trigger = strip.getByRole('button', { name: currentLabel, exact: true }).first();
    if (trigger.element().getAttribute('aria-pressed') !== 'true') {
      await trigger.click();
      await expect.element(trigger).toHaveAttribute('aria-pressed', 'true');
      await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
    }
    if (currentLabel === nextLabel) return trigger;
    await trigger.click();
    await expect.element(flyout).toBeVisible();
    const groupId = trigger.element().getAttribute('aria-controls');
    expect(groupId).toBeTruthy();
    await expect.element(flyout).toHaveAttribute('id', groupId!);
    await flyout.getByRole('button', { name: nextLabel, exact: true }).click();
    const updatedTrigger = strip.getByRole('button', { name: nextLabel, exact: true }).first();
    await expect.element(updatedTrigger).toHaveAttribute('aria-expanded', 'false');
    const closedGroup = getControlledGroup(updatedTrigger.element());
    expect(closedGroup.id).toBe(groupId);
    expect(closedGroup.hidden).toBe(true);
    await expect.element(updatedTrigger).toHaveAttribute('aria-pressed', 'true');
    return updatedTrigger;
  };
  const switchCity = async (name: string, id: string) => {
    await button('Open Builder navigation').click();
    await button('Saved cities').click();
    await button(name).click();
    await expect.element(stage).toHaveAttribute('data-city-id', id);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
  };
  const expectCheckpointBadge = async (order: number, coord: { x: number; z: number }) => {
    await expect.poll(() => {
      const badge = stage.element().querySelector(
        `[data-testid="stage-marker"][data-marker-type="route-checkpoint"][data-checkpoint-order="${order}"]:not([data-preview-role])`,
      );
      return badge
        ? `${badge.getAttribute('data-grid-x')},${badge.getAttribute('data-grid-z')}`
        : null;
    }).toBe(`${coord.x},${coord.z}`);
  };
  const expectStartBadge = async (coord: { x: number; z: number }) => {
    await expect.poll(() => {
      const badge = stage.element().querySelector(
        '[data-testid="stage-marker"][data-marker-type="start-finish"]:not([data-preview-role])',
      );
      return badge
        ? `${badge.getAttribute('data-grid-x')},${badge.getAttribute('data-grid-z')}`
        : null;
    }).toBe(`${coord.x},${coord.z}`);
  };

  try {
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-city-id', STARTER_CITY.id);
    await switchCity(courseName, courseId);
    await expect.element(stage).toHaveAttribute('data-rendered-markers', '2');

    // Select Route checkpoint via the vertical strip and confirm three ordered checkpoints.
    await selectStripMarker('Start / Finish', 'Route checkpoint');
    expect(page.getByTestId('road-pieces-toolbar').element().querySelector('[data-testid="marker-option-route-checkpoint"]')).toBeNull();

    movePointer(project(cp1));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'place');
    await canvas.click({ position: project(cp1) });
    await expect.element(stage).toHaveAttribute('data-rendered-markers', '3');
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');

    await canvas.click({ position: project(cp2) });
    await expect.element(stage).toHaveAttribute('data-rendered-markers', '4');
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');

    await canvas.click({ position: project(cp3) });
    await expect.element(stage).toHaveAttribute('data-rendered-markers', '5');
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(savedCourse().markers.routeCheckpoints).toEqual([cp1, cp2, cp3]);
    await expectCheckpointBadge(1, cp1);
    await expectCheckpointBadge(2, cp2);
    await expectCheckpointBadge(3, cp3);

    // Replace checkpoint 1 with a Repair slot via the vertical strip, then undo and redo once.
    await selectStripMarker('Route checkpoint', 'Repair slot');
    movePointer(project(cp1));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'replace');
    await canvas.click({ position: project(cp1) });
    await expect.poll(() => savedCourse().markers.repairSlots).toEqual([pit, cp1]);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(savedCourse().markers.routeCheckpoints).toEqual([cp2, cp3]);
    await expectCheckpointBadge(1, cp2);
    await expectCheckpointBadge(2, cp3);

    await button('Undo').click();
    await expect.poll(() => savedCourse().markers.routeCheckpoints).toEqual([cp1, cp2, cp3]);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(savedCourse().markers.repairSlots).toEqual([pit]);
    await expectCheckpointBadge(1, cp1);
    await expectCheckpointBadge(2, cp2);
    await expectCheckpointBadge(3, cp3);

    await button('Redo').click();
    await expect.poll(() => savedCourse().markers.routeCheckpoints).toEqual([cp2, cp3]);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(savedCourse().markers.repairSlots).toEqual([pit, cp1]);
    await expectCheckpointBadge(1, cp2);
    await expectCheckpointBadge(2, cp3);

    // Relocate Start / Finish via the vertical strip, then undo and redo once.
    await selectStripMarker('Repair slot', 'Start / Finish');
    movePointer(project(startNew));
    await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
    await expect.element(stage).toHaveAttribute('data-preview-marker-operation', 'place');
    await expect.element(page.getByTestId('stage-marker-preview')).toHaveAttribute('data-preview-role', 'removed');
    await canvas.click({ position: project(startNew) });
    await expect.poll(() => savedCourse().markers.startFinish).toEqual(startNew);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    await expectStartBadge(startNew);

    await button('Undo').click();
    await expect.poll(() => savedCourse().markers.startFinish).toEqual(startOld);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    await expectStartBadge(startOld);

    await button('Redo').click();
    await expect.poll(() => savedCourse().markers.startFinish).toEqual(startNew);
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    await expectStartBadge(startNew);

    const expectedAfterEdits = savedCourse();
    expect(expectedAfterEdits.markers).toEqual({
      startFinish: startNew,
      routeCheckpoints: [cp2, cp3],
      repairSlots: [pit, cp1],
    });
    expect(savedStarter()).toEqual(starterBefore);

    // Reload, verify starter city remained isolated, and switch back to the edited city.
    app.dispose();
    app = mountApp(root);
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-city-id', STARTER_CITY.id);
    expect(app.getActiveCity()).toEqual(starterBefore);

    await switchCity(courseName, courseId);
    await expect.element(stage).toHaveAttribute('data-rendered-markers', '5');
    expect(app.getActiveCity()).toEqual(expectedAfterEdits);
    await expect.element(button('Undo')).toBeDisabled();
    await expect.element(button('Redo')).toBeDisabled();
    await expectStartBadge(startNew);
    await expectCheckpointBadge(1, cp2);
    await expectCheckpointBadge(2, cp3);

    // Switch cities back and forth to confirm isolation after reload.
    await switchCity(STARTER_CITY.name, STARTER_CITY.id);
    expect(app.getActiveCity()).toEqual(starterBefore);
    await switchCity(courseName, courseId);
    expect(app.getActiveCity()).toEqual(expectedAfterEdits);

    // Enter Mode 2 Time Trial from Builder and verify the resulting checkpoint order and markers.
    await button('Open Builder navigation').click();
    await expect.element(page.getByTestId('city-summary-badge')).toHaveAttribute('data-readiness', 'race-ready');
    await button('Race').click();
    await button('Time Trial').click();
    await expect.poll(() => app.getView()).toBe('race');
    await button('Start Stage').click();
    await expect.poll(() => app.getMode2?.() ?? null).not.toBeNull();
    expect(await app.getMode2?.()?.ready).toBe(true);
    await expect.poll(() => app.element.textContent?.includes('0 / 2')).toBe(true);
    expect(app.element.textContent).toContain('Next: checkpoint 1 of 2');
    expect(raceScene).toBeDefined();
    const raceMarkers = raceScene!.children
      .filter((child) => child.userData.kind === 'race-marker')
      .map(({ userData }) => ({
        markerType: userData.markerType,
        x: userData.x,
        z: userData.z,
        order: userData.order,
      }));
    expect(raceMarkers).toEqual([
      { markerType: 'start-finish', x: startNew.x, z: startNew.z, order: undefined },
      { markerType: 'route-checkpoint', x: cp2.x, z: cp2.z, order: 1 },
      { markerType: 'route-checkpoint', x: cp3.x, z: cp3.z, order: 2 },
      { markerType: 'repair-slot', x: pit.x, z: pit.z, order: undefined },
      { markerType: 'repair-slot', x: cp1.x, z: cp1.z, order: undefined },
    ]);
  } finally {
    sceneSpy.mockRestore();
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
