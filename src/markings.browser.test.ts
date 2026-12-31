// @module-tag gameplay-builder

import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { mountApp } from './app.js';
import {
  CITY_LIBRARY_STORAGE_KEY,
  MARKING_SURFACE_LIFT,
  ROAD_SURFACE_Y,
  STARTER_CITY,
  openCityLibrary,
  type PlacedMarking,
  type TerrainTile,
} from './city/index.js';
import { HEIGHT_STEP, createHeightProfile } from './city/profile.js';
import { projectWorldPointToViewport } from './stage/index.js';

const MARKING_LABELS = ['Solid line', 'Dashed line', 'Arrow', 'Striped zone', 'Quarter circle'] as const;

function flatAsphalt(minX: number, maxX: number, minZ: number, maxZ: number): TerrainTile[] {
  const tiles: TerrainTile[] = [];
  for (let x = minX; x <= maxX; x += 1) {
    for (let z = minZ; z <= maxZ; z += 1) {
      tiles.push({
        x,
        z,
        paint: 'asphalt',
        corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 },
      });
    }
  }
  return tiles;
}

function getControlledGroup(control: Element): HTMLElement {
  const groupId = control.getAttribute('aria-controls');
  expect(groupId).toBeTruthy();
  const group = document.getElementById(groupId!);
  expect(group).toBeInstanceOf(HTMLElement);
  return group as HTMLElement;
}

async function selectToolbarMarking(nextLabel: (typeof MARKING_LABELS)[number], touch = false): Promise<HTMLButtonElement> {
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const flyout = strip.getByRole('group', { name: 'Markings' });
  const triggerEl = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')]
    .find((node) => MARKING_LABELS.includes(node.getAttribute('aria-label') as (typeof MARKING_LABELS)[number]));
  expect(triggerEl).toBeDefined();
  const currentLabel = triggerEl!.getAttribute('aria-label')!;
  const trigger = strip.getByRole('button', { name: currentLabel, exact: true }).first();
  if (triggerEl!.getAttribute('aria-pressed') !== 'true') {
    if (touch) triggerEl!.click();
    else await trigger.click();
    await expect.element(trigger).toHaveAttribute('aria-pressed', 'true');
  }
  if (currentLabel === nextLabel) return triggerEl!;
  if (triggerEl!.getAttribute('aria-expanded') !== 'true') {
    if (touch) triggerEl!.click();
    else await trigger.click();
    await expect.element(flyout).toBeVisible();
  }
  const choice = flyout.getByRole('button', { name: nextLabel, exact: true });
  if (touch) (choice.element() as HTMLButtonElement).click();
  else await choice.click();
  const updatedTrigger = strip.getByRole('button', { name: nextLabel, exact: true }).first();
  await expect.element(updatedTrigger).toHaveAttribute('aria-pressed', 'true');
  await expect.element(updatedTrigger).toHaveAttribute('aria-expanded', 'false');
  return updatedTrigger.element() as HTMLButtonElement;
}

function dispatchPointer(
  target: Element,
  type: string,
  pos: { x: number; y: number },
  pointerType: 'mouse' | 'touch',
  extras: PointerEventInit = {},
): void {
  const rect = target.getBoundingClientRect();
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    isPrimary: true,
    button: 0,
    pointerId: pointerType === 'touch' ? 9 : 1,
    pointerType,
    clientX: rect.left + pos.x,
    clientY: rect.top + pos.y,
    ...extras,
  }));
}

function tapCanvas(canvasEl: Element, pos: { x: number; y: number }): void {
  dispatchPointer(canvasEl, 'pointerdown', pos, 'touch', { buttons: 1 });
  dispatchPointer(canvasEl, 'pointerup', pos, 'touch', { buttons: 0 });
}

test('registers Markings in the toolbar with accessible states and fits supported Builder viewports', async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1024, 600);
  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);

  try {
    await app.openCityBuilder().waitForReady();
    const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
    const palette = page.getByTestId('road-pieces-toolbar').element();
    const flyout = strip.getByRole('group', { name: 'Markings' });

    // Build Palette omits Markings.
    expect(palette.textContent).not.toContain('Quarter circle');
    expect(palette.textContent).not.toContain('Striped zone');

    const groups = [...strip.element().querySelectorAll('[role="group"]')].map((node) => node.getAttribute('aria-label'));
    expect(groups).toEqual(['Elevate terrain', 'Paint terrain', 'Roads', 'Scenery', 'Markings', 'Race markers']);

    const triggers = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')];
    expect(triggers).toHaveLength(7);
    const triggerEl = triggers[4]!;
    expect(triggerEl.getAttribute('aria-label')).toBe('Solid line');
    expect(triggerEl.getAttribute('aria-pressed')).toBe('false');
    expect(triggerEl.getAttribute('aria-expanded')).toBe('false');
    expect(getControlledGroup(triggerEl).hidden).toBe(true);

    // First press activates without opening flyout; second press opens flyout.
    const trigger = strip.getByRole('button', { name: 'Solid line', exact: true }).first();
    await trigger.click();
    await expect.element(trigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    await expect.element(flyout).toBeVisible();
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(getControlledGroup(triggerEl).id).toBe(flyout.element().id);

    const choices = [...flyout.element().querySelectorAll('button')];
    expect(choices.map((c) => c.textContent)).toEqual([...MARKING_LABELS]);

    // No freehand, resize, arbitrary positioning, or custom artwork controls exist.
    const controlsText = `${strip.element().textContent ?? ''} ${page.getByTestId('builder-selection-actions').element().textContent ?? ''}`;
    expect(controlsText).not.toMatch(/freehand|resize|custom artwork|brush/i);

    const checkLayout = () => {
      const stripRect = strip.element().getBoundingClientRect();
      const flyoutRect = flyout.element().getBoundingClientRect();
      const railRect = page.getByTestId('builder-navigation-rail').element().getBoundingClientRect();
      const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
      const stageRect = page.getByTestId('city-stage').element().getBoundingClientRect();
      expect(stageRect.width).toBeGreaterThan(600);
      expect(stageRect.height).toBeGreaterThan(300);
      expect(stripRect.top).toBeGreaterThanOrEqual(railRect.bottom - 1);
      expect(stripRect.bottom).toBeLessThanOrEqual(trayRect.top + 1);
      expect(flyoutRect.left).toBeGreaterThan(triggerEl.getBoundingClientRect().right);
      expect(flyoutRect.right).toBeLessThanOrEqual(window.innerWidth);
      expect(flyoutRect.top).toBeGreaterThanOrEqual(railRect.bottom - 1);
      expect(flyoutRect.bottom).toBeLessThanOrEqual(trayRect.top + 1);
    };

    for (const [width, height] of [[1024, 600], [1024, 768], [1280, 800]] as const) {
      await page.viewport(width, height);
      await expect.poll(() => {
        const trayRect = page.getByTestId('city-builder-side-sheet').element().getBoundingClientRect();
        return strip.element().getBoundingClientRect().bottom <= trayRect.top + 1;
      }).toBe(true);
      checkLayout();
    }

    // Choose Quarter circle; flyout closes and slot remembers choice.
    await flyout.getByRole('button', { name: 'Quarter circle', exact: true }).click();
    const qcTrigger = strip.getByRole('button', { name: 'Quarter circle', exact: true }).first();
    await expect.element(qcTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(qcTrigger).toHaveAttribute('aria-expanded', 'false');

    await page.getByTestId('deselect-road-piece').click();
    await expect.element(qcTrigger).toHaveAttribute('aria-pressed', 'false');
    await qcTrigger.click();
    await expect.element(qcTrigger).toHaveAttribute('aria-pressed', 'true');
    await expect.element(qcTrigger).toHaveAttribute('aria-expanded', 'false');
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

function assertStageAndControlsOperable(options: { roadHeight?: boolean } = {}): void {
  const withinViewport = (el: Element) => {
    const rect = el.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
    expect(rect.left).toBeGreaterThanOrEqual(-1);
    expect(rect.top).toBeGreaterThanOrEqual(-1);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth + 1);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
  };

  const stageRect = page.getByTestId('city-stage').element().getBoundingClientRect();
  expect(stageRect.width).toBeGreaterThanOrEqual(600);
  expect(stageRect.height).toBeGreaterThanOrEqual(300);
  withinViewport(page.getByRole('toolbar', { name: 'Builder tool strip' }).element());
  withinViewport(page.getByTestId('builder-selection-actions').element());
  withinViewport(page.getByTestId('rotate-piece-button').element());
  withinViewport(page.getByRole('button', { name: 'Undo', exact: true }).element());
  if (options.roadHeight) {
    withinViewport(page.getByRole('combobox', { name: 'Road height' }).element());
  }
}

function projectThroughCameraPose(
  pose: {
    readonly position: { readonly x: number; readonly y: number; readonly z: number };
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    readonly fov: number;
  },
  width: number,
  height: number,
  worldPoint: { readonly x: number; readonly y: number; readonly z: number },
): { x: number; y: number; inFront: boolean; inside: boolean } {
  const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 80);
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  camera.updateMatrixWorld(true);
  const viewPoint = new THREE.Vector3(worldPoint.x, worldPoint.y, worldPoint.z)
    .applyMatrix4(camera.matrixWorldInverse);
  const inFront = viewPoint.z < -camera.near;
  const projected = viewPoint.clone().applyMatrix4(camera.projectionMatrix);
  const x = (projected.x * 0.5 + 0.5) * width;
  const y = (1 - (projected.y * 0.5 + 0.5)) * height;
  const inside = inFront && projected.z <= 1 && x >= 0 && x < width && y >= 0 && y < height;
  return { x, y, inFront, inside };
}

function createCanvasSampler(canvas: HTMLCanvasElement) {
  const probe = document.createElement('canvas');
  const ctx = probe.getContext('2d', { willReadFrequently: true })!;
  const sync = () => {
    if (probe.width !== canvas.width || probe.height !== canvas.height) {
      probe.width = Math.max(1, canvas.width);
      probe.height = Math.max(1, canvas.height);
    }
    ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
  };
  const luminanceAt = (cssX: number, cssY: number) => {
    const rect = canvas.getBoundingClientRect();
    const px = Math.min(probe.width - 1, Math.max(0, Math.round((cssX / rect.width) * probe.width)));
    const py = Math.min(probe.height - 1, Math.max(0, Math.round((cssY / rect.height) * probe.height)));
    const data = ctx.getImageData(px, py, 1, 1).data;
    return 0.2126 * data[0]! + 0.7152 * data[1]! + 0.0722 * data[2]!;
  };
  return { sync, luminanceAt };
}

const SUPPORTED_BUILDER_CONFIGS = [
  { input: 'mouse', width: 1280, height: 800 },
  { input: 'mouse', width: 1024, height: 600 },
  { input: 'touch', width: 1024, height: 768 },
] as const;

test('supports rotation, drag guard, braking stripes, slalom cues, and continuous ring across supported Builder layouts', { timeout: 120_000 }, async () => {
  for (const { input, width, height } of SUPPORTED_BUILDER_CONFIGS) {
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    await page.viewport(width, height);
    const library = openCityLibrary(localStorage);
    const base = library.create('asphalt-pad', 'Asphalt Pad');
    library.restoreLayout(base, {
      ...base,
      blocks: [],
      terrain: flatAsphalt(-2, 3, -2, 3),
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    });

    const root = document.createElement('div');
    document.body.append(root);
    const app = mountApp(root);
    const stage = page.getByTestId('city-stage');
    const canvas = page.getByTestId('city-stage-canvas');
    const rotateButton = page.getByTestId('rotate-piece-button');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const saved = () => openCityLibrary(localStorage).get('asphalt-pad')!;
    const project = (x: number, z: number) =>
      projectWorldPointToViewport(app.getStage()!.getSnapshot(), { x, y: ROAD_SURFACE_Y, z });

    const confirmAt = async (x: number, z: number) => {
      const pos = project(x, z);
      if (input === 'mouse') {
        await canvas.click({ position: pos });
      } else {
        const expectedAnchor = `${x},${z}`;
        const alreadySelected = stage.element().dataset.selectedCells?.split(' ').includes(expectedAnchor)
          && stage.element().dataset.selectionState === 'ready'
          && stage.element().dataset.previewMarking?.includes(`@${x},${z}@`);
        if (!alreadySelected) {
          tapCanvas(canvas.element(), pos);
          await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        }
        tapCanvas(canvas.element(), pos);
      }
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    };

    try {
      await app.openCityBuilder().waitForReady();
      const canvasEl = canvas.element();
      assertStageAndControlsOperable();
      // Keep the Build Palette closed throughout the journey.
      expect(page.getByTestId('road-pieces-toolbar').element().textContent).not.toContain('Quarter circle');
      await page.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
      await page.getByRole('button', { name: 'Saved cities', exact: true }).click();
      await page.getByRole('button', { name: 'Asphalt Pad', exact: true }).click();
      await expect.element(stage).toHaveAttribute('data-city-id', 'asphalt-pad');
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
      assertStageAndControlsOperable();

      // Rotate Quarter circle preview around anchor using R, icon click/tap, L, Shift-click.
      await selectToolbarMarking('Quarter circle', input === 'touch');
      const anchor = { x: 1, z: -1 };
      const anchorPos = project(anchor.x, anchor.z);
      if (input === 'mouse') dispatchPointer(canvasEl, 'pointermove', anchorPos, 'mouse');
      else tapCanvas(canvasEl, anchorPos);
      await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
      await expect.element(stage).toHaveAttribute('data-preview-rotation', '0');
      expect(stage.element().dataset.previewMarking).toBe('quarter-circle@1,-1@0@terrain');

      await userEvent.keyboard('r');
      await expect.element(stage).toHaveAttribute('data-preview-rotation', '90');
      expect(stage.element().dataset.previewMarking).toBe('quarter-circle@1,-1@90@terrain');

      if (input === 'touch') (rotateButton.element() as HTMLButtonElement).click();
      else await rotateButton.click();
      await expect.element(stage).toHaveAttribute('data-preview-rotation', '180');
      await userEvent.keyboard('l');
      await expect.element(stage).toHaveAttribute('data-preview-rotation', '90');
      if (input === 'mouse') {
        await rotateButton.click({ modifiers: ['Shift'] });
        await expect.element(stage).toHaveAttribute('data-preview-rotation', '0');
      } else {
        await userEvent.keyboard('l');
        await expect.element(stage).toHaveAttribute('data-preview-rotation', '0');
      }
      // Selection & rotation leave city and history unchanged.
      expect(saved().markings ?? []).toHaveLength(0);
      await expect.element(undo).toBeDisabled();

      // Dragging never places a marking; finger drag preserves selection.
      const beforeSelected = stage.element().dataset.selectedCells;
      const dragEnd = project(0, 0);
      dispatchPointer(canvasEl, 'pointerdown', anchorPos, input, { buttons: 1 });
      dispatchPointer(canvasEl, 'pointermove', dragEnd, input, { buttons: 1 });
      dispatchPointer(canvasEl, 'pointerup', dragEnd, input, { buttons: 0 });
      expect(saved().markings ?? []).toHaveLength(0);
      if (input === 'touch') {
        expect(stage.element().dataset.selectedCells).toBe(beforeSelected);
      }

      // Place four Quarter circles meeting in one broad continuous ring around (0.5, 0.5).
      const ringPlacements: Array<{ x: number; z: number; rot: 0 | 90 | 180 | 270 }> = [
        { x: 1, z: -1, rot: 0 },
        { x: 2, z: 1, rot: 90 },
        { x: 0, z: 2, rot: 180 },
        { x: -1, z: 0, rot: 270 },
      ];
      for (const piece of ringPlacements) {
        while (Number(stage.element().dataset.previewRotation) !== piece.rot) {
          await userEvent.keyboard('r');
        }
        await confirmAt(piece.x, piece.z);
      }

      // Place aligned braking stripes on painted Asphalt (Solid line rotated 0° across N–S path).
      await selectToolbarMarking('Solid line', input === 'touch');
      while (Number(stage.element().dataset.previewRotation) !== 0) {
        await userEvent.keyboard('r');
      }
      await confirmAt(-2, 0);
      await confirmAt(-2, 1);

      // Place alternating slalom cues along a path (Arrow alternating 90° and 270°).
      await selectToolbarMarking('Arrow', input === 'touch');
      while (Number(stage.element().dataset.previewRotation) !== 90) {
        await userEvent.keyboard('r');
      }
      await confirmAt(3, -1);
      while (Number(stage.element().dataset.previewRotation) !== 270) {
        await userEvent.keyboard('r');
      }
      await confirmAt(3, 1);

      const finalMarkings = saved().markings ?? [];
      expect(finalMarkings).toHaveLength(8);
      expect(finalMarkings.filter((m) => m.id === 'quarter-circle')).toHaveLength(4);
      expect(finalMarkings.filter((m) => m.id === 'solid-line')).toHaveLength(2);
      expect(finalMarkings.filter((m) => m.id === 'arrow')).toHaveLength(2);
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '8');
    } finally {
      app.dispose();
      root.remove();
      localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    }
  }
});

test('isolates crossing decks, handles independent erase, undo/redo, and reload persistence across supported Builder layouts', { timeout: 120_000 }, async () => {
  for (const { input, width, height } of SUPPORTED_BUILDER_CONFIGS) {
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    await page.viewport(width, height);
    const library = openCityLibrary(localStorage);
    const lowerEW = { x: 0, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 3 } as const;
    const upperNS = { x: 0, z: 0, pieceId: 'road-straight', rotation: 90, elevation: 7 } as const;
    const extraEW = { x: 1, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 3 } as const;
    library.restoreLayout(STARTER_CITY, {
      ...STARTER_CITY,
      blocks: [lowerEW, upperNS, extraEW],
      terrain: flatAsphalt(-1, 2, -1, 1),
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    });

    const root = document.createElement('div');
    document.body.append(root);
    let app = mountApp(root);
    const stage = page.getByTestId('city-stage');
    const canvas = page.getByTestId('city-stage-canvas');
    const picker = page.getByRole('combobox', { name: 'Road height' });
    const pill = page.getByTestId('stage-placement-pill');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const saved = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;
    const project = (x: number, z: number, elevation: number) =>
      projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
        x,
        y: elevation * HEIGHT_STEP + ROAD_SURFACE_Y + MARKING_SURFACE_LIFT,
        z,
      });
    const confirmDeckAt = async (x: number, z: number, elevation: number) => {
      const pos = project(x, z, elevation);
      if (input === 'mouse') {
        await canvas.click({ position: pos });
      } else {
        const expectedAnchor = `${x},${z}`;
        const alreadySelected = stage.element().dataset.selectedCells?.split(' ').includes(expectedAnchor)
          && stage.element().dataset.selectionState === 'ready'
          && stage.element().dataset.previewMarking?.includes(`@${x},${z}@`);
        if (!alreadySelected) {
          tapCanvas(canvas.element(), pos);
          await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        }
        tapCanvas(canvas.element(), pos);
      }
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    };

    try {
      await app.openCityBuilder().waitForReady();
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
      assertStageAndControlsOperable({ roadHeight: true });

      await selectToolbarMarking('Solid line', input === 'touch');
      // Ambiguous crossing in Auto mode reports Incomplete and does not place.
      await expect.element(picker).toHaveValue('auto');
      if (input === 'mouse') dispatchPointer(canvas.element(), 'pointermove', project(0, 0, 7), 'mouse');
      else tapCanvas(canvas.element(), project(0, 0, 7));
      await expect.element(stage).toHaveAttribute('data-selection-state', 'incomplete');
      if (input === 'mouse') await canvas.click({ position: project(0, 0, 7) });
      else tapCanvas(canvas.element(), project(0, 0, 7));
      expect(saved().markings ?? []).toHaveLength(0);

      // Choose step 3 (east–west deck): 0° aligns and confirms, preserving deck isolation.
      await picker.selectOptions('3');
      await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
      expect(stage.element().dataset.previewMarking).toBe('solid-line@0,0@0@road:3');
      await confirmDeckAt(0, 0, 3);
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');

      // Place a second marking on the step-3 road at (1, 0).
      await confirmDeckAt(1, 0, 3);
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '2');

      const m1: PlacedMarking = { id: 'solid-line', x: 0, z: 0, rotation: 0, surface: { kind: 'road', elevation: 3 } };
      const m2: PlacedMarking = { id: 'solid-line', x: 1, z: 0, rotation: 0, surface: { kind: 'road', elevation: 3 } };
      expect(saved().markings).toEqual([m1, m2]);

      // Undo second placement leaves first intact; redo restores exact pose & surface.
      if (input === 'touch') (button('Undo').element() as HTMLButtonElement).click();
      else await button('Undo').click();
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');
      expect(saved().markings).toEqual([m1]);
      if (input === 'touch') (button('Redo').element() as HTMLButtonElement).click();
      else await button('Redo').click();
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '2');
      expect(saved().markings).toEqual([m1, m2]);

      // Place a perpendicular marking on step 7 deck.
      await picker.selectOptions('7');
      await userEvent.keyboard('r');
      await expect.element(stage).toHaveAttribute('data-preview-rotation', '90');
      await confirmDeckAt(0, 0, 7);
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '3');
      const mUpper: PlacedMarking = { id: 'solid-line', x: 0, z: 0, rotation: 90, surface: { kind: 'road', elevation: 7 } };
      expect(saved().markings).toEqual([m1, m2, mUpper]);

      // Switch back to step 3 and select Erase.
      await picker.selectOptions('3');
      const eraseButton = page.getByRole('toolbar', { name: 'Builder tool strip' }).getByRole('button', { name: 'Erase', exact: true });
      if (input === 'touch') (eraseButton.element() as HTMLButtonElement).click();
      else await eraseButton.click();

      if (input === 'touch') {
        // Touch regression: tapping marking ink then bare road in the same cell must NOT delete the road.
        const markingInkPos = project(0, 0, 3);
        const bareRoadPos = project(0, 0.28, 3);
        tapCanvas(canvas.element(), markingInkPos);
        await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        await expect.element(pill).toHaveTextContent('Tap again to erase Solid line');
        expect(saved().markings).toEqual([m1, m2, mUpper]);
        expect(saved().blocks).toEqual([lowerEW, upperNS, extraEW]);

        // Second tap lands on bare road within the same cell: preview switches without deleting anything.
        tapCanvas(canvas.element(), bareRoadPos);
        await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        await expect.element(pill).toHaveTextContent('Tap the same cell again to confirm');
        expect(saved().markings).toEqual([m1, m2, mUpper]);
        expect(saved().blocks).toEqual([lowerEW, upperNS, extraEW]);

        // Tap marking ink again to switch preview back to the marking, then confirm erase on marking ink.
        tapCanvas(canvas.element(), markingInkPos);
        await expect.element(pill).toHaveTextContent('Tap again to erase Solid line');
        expect(saved().markings).toEqual([m1, m2, mUpper]);
        expect(saved().blocks).toEqual([lowerEW, upperNS, extraEW]);
        tapCanvas(canvas.element(), markingInkPos);
      } else {
        await canvas.click({ position: project(0, 0, 3) });
      }

      await expect.element(stage).toHaveAttribute('data-rendered-markings', '2');
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
      expect(saved().markings).toEqual([m2, mUpper]);
      expect(saved().blocks).toEqual([lowerEW, upperNS, extraEW]);

      // Undo erase restores m1 exactly; redo and reopen keep only m2 and mUpper.
      if (input === 'touch') (button('Undo').element() as HTMLButtonElement).click();
      else await button('Undo').click();
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '3');
      expect(saved().markings).toEqual([m1, m2, mUpper]);
      if (input === 'touch') (button('Redo').element() as HTMLButtonElement).click();
      else await button('Redo').click();
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '2');
      const expectedAfterRedo = saved();
      expect(expectedAfterRedo.markings).toEqual([m2, mUpper]);

      app.dispose();
      app = mountApp(root);
      await app.openCityBuilder().waitForReady();
      assertStageAndControlsOperable({ roadHeight: true });
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '2');
      expect(app.getActiveCity()?.markings).toEqual([m2, mUpper]);
      expect(app.getActiveCity()?.blocks).toEqual([lowerEW, upperNS, extraEW]);
      await expect.element(button('Undo')).toBeDisabled();
    } finally {
      app.dispose();
      root.remove();
      localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    }
  }
});

test('automatic Erase and right-click target a nearer elevated road over a concealed ground marking', { timeout: 60_000 }, async () => {
  const groundMarking: PlacedMarking = {
    id: 'solid-line',
    x: 0,
    z: 0,
    rotation: 0,
    surface: { kind: 'terrain' },
  };
  const elevatedRoad = {
    x: 0,
    z: 0,
    pieceId: 'road-straight',
    rotation: 90,
    elevation: 4,
  } as const;
  const roadTopY = elevatedRoad.elevation * HEIGHT_STEP + ROAD_SURFACE_Y;
  const groundMarkingY = MARKING_SURFACE_LIFT;

  for (const { input, width, height } of [
    { input: 'mouse', width: 1280, height: 800 },
    { input: 'touch', width: 1024, height: 768 },
  ] as const) {
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    await page.viewport(width, height);
    const library = openCityLibrary(localStorage);
    library.restoreLayout(STARTER_CITY, {
      ...STARTER_CITY,
      blocks: [elevatedRoad],
      terrain: flatAsphalt(-1, 1, -1, 1),
      markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
      markings: [groundMarking],
    });

    const root = document.createElement('div');
    document.body.append(root);
    const app = mountApp(root);
    const stage = page.getByTestId('city-stage');
    const canvas = page.getByTestId('city-stage-canvas');
    const pill = page.getByTestId('stage-placement-pill');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const saved = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;

    try {
      await app.openCityBuilder().waitForReady();
      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
      await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');
      await expect.element(page.getByRole('combobox', { name: 'Road height' })).toHaveValue('auto');

      // Aim through the elevated road deck directly into the concealed ground marking at (0, 0).
      const snapshot = app.getStage()!.getSnapshot();
      const cam = snapshot.cameraPosition;
      const tRoad = (roadTopY - cam.y) / (groundMarkingY - cam.y);
      const hitX = cam.x + (0 - cam.x) * tRoad;
      const hitZ = cam.z + (0 - cam.z) * tRoad;
      expect(Math.abs(hitX), 'ray must pass through elevated road width').toBeLessThan(0.35);
      expect(Math.abs(hitZ), 'ray must pass through elevated road length').toBeLessThan(0.45);
      const pos = projectWorldPointToViewport(snapshot, { x: 0, y: groundMarkingY, z: 0 });

      const eraseButton = page.getByRole('toolbar', { name: 'Builder tool strip' }).getByRole('button', { name: 'Erase', exact: true });
      if (input === 'touch') (eraseButton.element() as HTMLButtonElement).click();
      else await eraseButton.click();
      await expect.element(eraseButton).toHaveAttribute('aria-pressed', 'true');

      if (input === 'touch') {
        tapCanvas(canvas.element(), pos);
        await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        await expect.element(pill).not.toHaveTextContent('Solid line');
        expect(saved().blocks).toEqual([elevatedRoad]);
        expect(saved().markings).toEqual([groundMarking]);
        tapCanvas(canvas.element(), pos);
      } else {
        dispatchPointer(canvas.element(), 'pointermove', pos, 'mouse');
        await expect.element(stage).toHaveAttribute('data-selection-state', 'ready');
        await expect.element(pill).not.toHaveTextContent('Solid line');
        await canvas.click({ position: pos });
      }

      await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
      expect(saved().blocks).toEqual([]);
      expect(saved().markings).toEqual([groundMarking]);

      if (input === 'mouse') {
        // Undo to restore the elevated road over the ground marking, then verify right-click Erase.
        await undo.click();
        await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
        expect(saved().blocks).toEqual([elevatedRoad]);
        expect(saved().markings).toEqual([groundMarking]);

        const rect = canvas.element().getBoundingClientRect();
        const clientX = rect.left + pos.x;
        const clientY = rect.top + pos.y;
        canvas.element().dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true,
          isPrimary: true,
          button: 2,
          buttons: 2,
          pointerId: 2,
          pointerType: 'mouse',
          clientX,
          clientY,
        }));
        canvas.element().dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX,
          clientY,
        }));
        canvas.element().dispatchEvent(new PointerEvent('pointerup', {
          bubbles: true,
          isPrimary: true,
          button: 2,
          buttons: 0,
          pointerId: 2,
          pointerType: 'mouse',
          clientX,
          clientY,
        }));
        await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
        expect(saved().blocks).toEqual([]);
        expect(saved().markings).toEqual([groundMarking]);

        // With the elevated road gone, the same ray now hits and erases the exposed ground marking.
        await canvas.click({ position: pos });
        await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
        await expect.element(stage).toHaveAttribute('data-rendered-markings', '0');
        expect(saved().markings).toEqual([]);
      }
    } finally {
      app.dispose();
      root.remove();
      localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
    }
  }
});

test('drives past practice markings legibly in solo Test Drive and preserves phone touch driving layout', { timeout: 45_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1280, 800);
  const library = openCityLibrary(localStorage);
  const markings: PlacedMarking[] = [
    // Braking stripes ahead of Start / Finish heading north (-Z)
    { id: 'solid-line', x: 0, z: -1, rotation: 0, surface: { kind: 'terrain' } },
    { id: 'solid-line', x: 0, z: -2, rotation: 0, surface: { kind: 'terrain' } },
    // Alternating slalom cues ahead along the driving corridor
    { id: 'arrow', x: -1, z: -3, rotation: 90, surface: { kind: 'terrain' } },
    { id: 'arrow', x: 1, z: -4, rotation: 270, surface: { kind: 'terrain' } },
    // Broad continuous ring made from four Quarter circles
    { id: 'quarter-circle', x: 1, z: -8, rotation: 0, surface: { kind: 'terrain' } },
    { id: 'quarter-circle', x: 2, z: -6, rotation: 90, surface: { kind: 'terrain' } },
    { id: 'quarter-circle', x: 0, z: -5, rotation: 180, surface: { kind: 'terrain' } },
    { id: 'quarter-circle', x: -1, z: -7, rotation: 270, surface: { kind: 'terrain' } },
  ];
  library.restoreLayout(STARTER_CITY, {
    ...STARTER_CITY,
    blocks: [{ x: 0, z: 0, pieceId: 'road-straight', rotation: 90 }],
    terrain: flatAsphalt(-2, 3, -9, 1),
    markers: { startFinish: { x: 0, z: 0 }, routeCheckpoints: [], repairSlots: [] },
    markings,
  });

  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const contextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
    options?: unknown,
  ) {
    if (contextId === 'webgl2' || contextId === 'webgl') {
      return originalGetContext.call(this, contextId, {
        ...(options && typeof options === 'object' ? options : {}),
        preserveDrawingBuffer: true,
      });
    }
    return originalGetContext.call(this, contextId, options as never);
  } as typeof HTMLCanvasElement.prototype.getContext);

  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);

  try {
    await app.openCityBuilder().waitForReady();
    await page.getByTestId('builder-drive-button').click();
    await expect.poll(() => app.getView()).toBe('race');
    await expect.poll(() => app.getMode2?.() ?? null).not.toBeNull();
    const mode2 = app.getMode2!()!;
    expect(await mode2.ready).toBe(true);

    const driveCanvas = root.querySelector<HTMLCanvasElement>('.mode2__canvas');
    expect(driveCanvas).toBeInstanceOf(HTMLCanvasElement);
    const sampler = createCanvasSampler(driveCanvas!);
    const markingY = MARKING_SURFACE_LIFT;
    let maxSpeed = 0;

    const assertArrangementContrast = (
      label: string,
      inkPoints: ReadonlyArray<{ x: number; z: number }>,
      asphaltPoint: { x: number; z: number },
    ) => {
      const pose = mode2.getCameraPoses()[0]!;
      const rect = driveCanvas!.getBoundingClientRect();
      sampler.sync();
      const baseProj = projectThroughCameraPose(pose, rect.width, rect.height, {
        x: asphaltPoint.x,
        y: markingY,
        z: asphaltPoint.z,
      });
      expect(baseProj.inside, `${label} bare asphalt reference must be inside driving camera`).toBe(true);
      const baseLum = sampler.luminanceAt(baseProj.x, baseProj.y);

      const deltas: number[] = [];
      for (const point of inkPoints) {
        const proj = projectThroughCameraPose(pose, rect.width, rect.height, {
          x: point.x,
          y: markingY,
          z: point.z,
        });
        expect(proj.inside, `${label} (${point.x}, ${point.z}) must be inside driving camera`).toBe(true);
        const lum = sampler.luminanceAt(proj.x, proj.y);
        const delta = lum - baseLum;
        deltas.push(Number(delta.toFixed(1)));
        expect(delta, `${label} (${point.x}, ${point.z}) luminance contrast over asphalt`).toBeGreaterThan(25);
      }
      const car = mode2.getRaceState().cars[0];
      console.info(`[markings-drive] ${label} car=(${car.x.toFixed(2)}, ${car.z.toFixed(2)}) speed=${car.speed.toFixed(2)} baseLum=${baseLum.toFixed(1)} deltas=${deltas.join(',')}`);
    };

    // Drive north at speed through all three marking arrangements using real keyboard input.
    const field = root.querySelector<HTMLElement>('.mode2__field')!;
    field.focus();
    await userEvent.keyboard('{w>}');
    try {
      // 1. Braking stripes ahead of the car as it accelerates past Start / Finish.
      await expect.poll(() => {
        const car = mode2.getRaceState().cars[0];
        maxSpeed = Math.max(maxSpeed, car.speed);
        return car.speed > 0.4 && car.z <= -0.05;
      }, { timeout: 10_000 }).toBe(true);
      assertArrangementContrast(
        'braking-stripes',
        [{ x: 0, z: -1 }, { x: 0, z: -2 }],
        { x: 0, z: -1.5 },
      );

      // 2. Alternating slalom cues visible left and right ahead at driving speed.
      await expect.poll(() => {
        const car = mode2.getRaceState().cars[0];
        maxSpeed = Math.max(maxSpeed, car.speed);
        return car.speed > 1.2 && car.z <= -1.6;
      }, { timeout: 10_000 }).toBe(true);
      assertArrangementContrast(
        'slalom-cues',
        [{ x: -1, z: -3 }, { x: 1, z: -4 }],
        { x: 0, z: -3.5 },
      );

      // 3. Broad continuous ring including both near-side arcs and their south seam at driving speed.
      await expect.poll(() => {
        const car = mode2.getRaceState().cars[0];
        maxSpeed = Math.max(maxSpeed, car.speed);
        return car.speed > 1.5 && car.z <= -3.2;
      }, { timeout: 10_000 }).toBe(true);
      assertArrangementContrast(
        'continuous-ring',
        [
          { x: -0.56, z: -5.44 },
          { x: 0.5, z: -5.0 },
          { x: 1.56, z: -5.44 },
        ],
        { x: 0.5, z: -6.5 },
      );
      expect(maxSpeed).toBeGreaterThan(1.5);
    } finally {
      await userEvent.keyboard('{/w}');
    }

    // Verify phone landscape viewports keep the driving canvas and HUD visible.
    for (const [w, h] of [[844, 390], [915, 412]] as const) {
      await page.viewport(w, h);
      await expect.poll(() => {
        const rect = driveCanvas!.getBoundingClientRect();
        return rect.width >= w - 2 && rect.height >= h - 2;
      }).toBe(true);
    }
  } finally {
    contextSpy.mockRestore();
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

const ELEVATE_LABELS = ['Rise', 'Lower', 'Smooth', 'Flatten'] as const;

async function selectElevateTool(nextLabel: 'Rise' | 'Lower'): Promise<void> {
  const strip = page.getByRole('toolbar', { name: 'Builder tool strip' });
  const flyout = strip.getByRole('group', { name: 'Elevate terrain' });
  const triggerEl = [...strip.element().querySelectorAll<HTMLButtonElement>('.builder-tool-strip__trigger')]
    .find((node) => ELEVATE_LABELS.includes(node.getAttribute('aria-label') as (typeof ELEVATE_LABELS)[number]));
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
  await expect.element(strip.getByRole('button', { name: nextLabel, exact: true }).first())
    .toHaveAttribute('aria-pressed', 'true');
}

test('keeps a road marking on its straight road deck across Rise, Lower, undo, redo, and reload', { timeout: 60_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1280, 800);
  const library = openCityLibrary(localStorage);
  const road = { x: 0, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 1 } as const;
  const initialMarking: PlacedMarking = {
    id: 'solid-line',
    x: 0,
    z: 0,
    rotation: 0,
    surface: { kind: 'road', elevation: 1 },
  };
  library.restoreLayout(STARTER_CITY, {
    ...STARTER_CITY,
    blocks: [road],
    terrain: [{ x: 0, z: 0, paint: 'asphalt', corners: { northwest: 1, northeast: 1, southeast: 1, southwest: 1 } }],
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
    markings: [initialMarking],
  });

  const root = document.createElement('div');
  document.body.append(root);
  let app = mountApp(root);
  const stage = page.getByTestId('city-stage');
  const canvas = page.getByTestId('city-stage-canvas');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const saved = () => openCityLibrary(localStorage).get(STARTER_CITY.id)!;
  const project = (elevation: number) =>
    projectWorldPointToViewport(app.getStage()!.getSnapshot(), {
      x: 0,
      y: elevation * HEIGHT_STEP + ROAD_SURFACE_Y,
      z: 0,
    });

  try {
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');

    // Raise the marked straight road from step 1 -> step 2.
    await selectElevateTool('Rise');
    await canvas.click({ position: project(1) });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().blocks[0]?.elevation).toBe(2);
    expect(saved().markings).toEqual([{ ...initialMarking, surface: { kind: 'road', elevation: 2 } }]);

    // Undo restores both road and marking to step 1; redo reapplies step 2.
    await button('Undo').click();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().blocks[0]?.elevation).toBe(1);
    expect(saved().markings).toEqual([initialMarking]);

    await button('Redo').click();
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().blocks[0]?.elevation).toBe(2);
    expect(saved().markings).toEqual([{ ...initialMarking, surface: { kind: 'road', elevation: 2 } }]);

    // Lower returns both road and marking to step 1.
    await selectElevateTool('Lower');
    await canvas.click({ position: project(2) });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().blocks[0]?.elevation).toBe(1);
    expect(saved().markings).toEqual([initialMarking]);

    // Raise once more and verify reload keeps the marking on its raised deck.
    await selectElevateTool('Rise');
    await canvas.click({ position: project(1) });
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');
    expect(saved().blocks[0]?.elevation).toBe(2);
    expect(saved().markings).toEqual([{ ...initialMarking, surface: { kind: 'road', elevation: 2 } }]);

    app.dispose();
    app = mountApp(root);
    await app.openCityBuilder().waitForReady();
    await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');
    expect(app.getActiveCity()?.blocks[0]?.elevation).toBe(2);
    expect(app.getActiveCity()?.markings).toEqual([{ ...initialMarking, surface: { kind: 'road', elevation: 2 } }]);
  } finally {
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});

test('keeps Striped zone ink visible above an isolated raised painted Asphalt tile in Builder and Test Drive', { timeout: 45_000 }, async () => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  await page.viewport(1280, 800);
  const terrain: TerrainTile[] = [];
  for (let x = -2; x <= 2; x += 1) {
    for (let z = -3; z <= 1; z += 1) {
      const raised = x === 0 && z === -2;
      const h = raised ? 2 : 0;
      terrain.push({
        x,
        z,
        paint: 'asphalt',
        corners: { northwest: h, northeast: h, southeast: h, southwest: h },
      });
    }
  }
  const city = {
    ...STARTER_CITY,
    blocks: [{ x: 0, z: 0, pieceId: 'road-straight' as const, rotation: 90 as const }],
    terrain,
    markers: { startFinish: { x: 0, z: 0 }, routeCheckpoints: [], repairSlots: [] },
    markings: [{ id: 'striped-zone' as const, x: 0, z: -2, rotation: 0 as const, surface: { kind: 'terrain' as const } }],
  };
  const profile = createHeightProfile(city);
  const library = openCityLibrary(localStorage);
  library.restoreLayout(STARTER_CITY, city);

  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const contextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
    options?: unknown,
  ) {
    if (contextId === 'webgl2' || contextId === 'webgl') {
      return originalGetContext.call(this, contextId, {
        ...(options && typeof options === 'object' ? options : {}),
        preserveDrawingBuffer: true,
      });
    }
    return originalGetContext.call(this, contextId, options as never);
  } as typeof HTMLCanvasElement.prototype.getContext);

  const root = document.createElement('div');
  document.body.append(root);
  const app = mountApp(root);

  try {
    await app.openCityBuilder().waitForReady();
    const stage = page.getByTestId('city-stage');
    await expect.element(stage).toHaveAttribute('data-rendered-markings', '1');
    await expect.element(stage).toHaveAttribute('data-stage-busy', 'false');

    // Verify all four Striped zone bars (diagonal bands + north/south borders) render legibly in Builder.
    const builderCanvas = root.querySelector<HTMLCanvasElement>('.city-stage__canvas');
    expect(builderCanvas).toBeInstanceOf(HTMLCanvasElement);
    const builderSampler = createCanvasSampler(builderCanvas!);
    builderSampler.sync();
    const stageSnap = app.getStage()!.getSnapshot();
    const builderRef = projectWorldPointToViewport(stageSnap, {
      x: 0.45,
      y: profile.terrainOffset(0.45, -2) + MARKING_SURFACE_LIFT,
      z: -2,
    });
    const builderBaseLum = builderSampler.luminanceAt(builderRef.x, builderRef.y);
    const maxNeighborDelta = (
      sampler: ReturnType<typeof createCanvasSampler>,
      x: number,
      y: number,
      baseLum: number,
      radius: number,
    ) => {
      let best = -Infinity;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          best = Math.max(best, sampler.luminanceAt(x + dx, y + dy) - baseLum);
        }
      }
      return best;
    };

    const stripedSamples: ReadonlyArray<{ wx: number; wz: number; radius: number }> = [
      { wx: -0.08, wz: 0.0, radius: 0 },   // center diagonal band
      { wx: 0.2, wz: 0.0, radius: 0 },     // eastern diagonal band
      { wx: -0.14, wz: -0.35, radius: 1 }, // pure north border bar (between diagonal bands)
      { wx: 0.0, wz: 0.35, radius: 1 },    // pure south border bar (between diagonal bands)
    ];

    for (const { wx, wz, radius } of stripedSamples) {
      const worldX = wx;
      const worldZ = -2 + wz;
      const worldY = profile.terrainOffset(worldX, worldZ) + MARKING_SURFACE_LIFT;
      const proj = projectWorldPointToViewport(stageSnap, { x: worldX, y: worldY, z: worldZ });
      const delta = maxNeighborDelta(builderSampler, proj.x, proj.y, builderBaseLum, radius);
      expect(delta, `Builder striped-zone (${worldX}, ${worldZ}) contrast over curved asphalt`).toBeGreaterThan(25);
    }

    await page.getByTestId('builder-drive-button').click();
    await expect.poll(() => app.getView()).toBe('race');
    await expect.poll(() => app.getMode2?.() ?? null).not.toBeNull();
    const mode2 = app.getMode2!()!;
    expect(await mode2.ready).toBe(true);

    const driveCanvas = root.querySelector<HTMLCanvasElement>('.mode2__canvas');
    expect(driveCanvas).toBeInstanceOf(HTMLCanvasElement);
    const sampler = createCanvasSampler(driveCanvas!);

    // Check contrast across the raised tile crest from the driving camera.
    const pose = mode2.getCameraPoses()[0]!;
    const rect = driveCanvas!.getBoundingClientRect();
    sampler.sync();
    const refPoint = { x: 0.45, y: profile.terrainOffset(0.45, -2) + MARKING_SURFACE_LIFT, z: -2 };
    const refProj = projectThroughCameraPose(pose, rect.width, rect.height, refPoint);
    expect(refProj.inside).toBe(true);
    const baseLum = sampler.luminanceAt(refProj.x, refProj.y);

    for (const { wx, wz, radius } of stripedSamples) {
      const worldX = wx;
      const worldZ = -2 + wz;
      const worldY = profile.terrainOffset(worldX, worldZ) + MARKING_SURFACE_LIFT;
      const proj = projectThroughCameraPose(pose, rect.width, rect.height, { x: worldX, y: worldY, z: worldZ });
      expect(proj.inside, `striped-zone crest (${worldX}, ${worldZ}) must be inside driving camera`).toBe(true);
      const delta = maxNeighborDelta(sampler, proj.x, proj.y, baseLum, radius);
      expect(delta, `Test Drive striped-zone crest (${worldX}, ${worldZ}) contrast over curved asphalt`).toBeGreaterThan(25);
    }
  } finally {
    contextSpy.mockRestore();
    app.dispose();
    root.remove();
    localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  }
});
