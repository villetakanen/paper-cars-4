// @module-tag gameplay-builder

import { afterEach, beforeEach, expect, it } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { mountApp, type AppController } from '../app.js';
import { GRID_CELL_SIZE, type CityDefinition } from '../city/index.js';
import { projectGridCellToViewport, projectWorldPointToViewport, type CityStageHandle, type CityStageSnapshot } from './index.js';

const origin = { x: 0, z: 0 };
const east = { x: 1, z: 0 };
const city: CityDefinition = {
  id: 'navigation-fixture', name: 'Navigation Fixture', cellSize: GRID_CELL_SIZE,
  blocks: [{ ...origin, pieceId: 'road-straight', rotation: 90 }],
  markers: { startFinish: origin, routeCheckpoints: [], repairSlots: [] },
};

type Point = { x: number; y: number };

const canvas = page.getByTestId('city-stage-canvas');
const button = (name: string) => page.getByRole('button', { name, exact: true });
const project = projectGridCellToViewport;
const frame = () => new Promise(requestAnimationFrame);

function expectPoint(actual: Point, expected: Point, tolerance = 2): void {
  expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(tolerance);
}

function cameraOffset({ cameraPosition, cameraTarget }: CityStageSnapshot) {
  return {
    x: cameraPosition.x - cameraTarget.x,
    y: cameraPosition.y - cameraTarget.y,
    z: cameraPosition.z - cameraTarget.z,
  };
}

function distance(snapshot: CityStageSnapshot): number {
  const { x, y, z } = cameraOffset(snapshot);
  return Math.hypot(x, y, z);
}

function centre(snapshot: CityStageSnapshot): Point {
  return { x: snapshot.viewport.width / 2, y: snapshot.viewport.height / 2 - snapshot.viewOffsetY };
}

function pagePoint(stage: CityStageHandle, point: Point): Point {
  const rect = stage.canvas.getBoundingClientRect();
  const iframe = window.frameElement?.getBoundingClientRect();
  return { x: point.x + rect.left + (iframe?.left ?? 0), y: point.y + rect.top + (iframe?.top ?? 0) };
}

async function mouseDrag(key: 'MouseMiddle' | 'MouseRight', from: Point, to: Point) {
  await userEvent.pointer({ target: canvas, coords: from, keys: `[${key}>]` });
  await userEvent.pointer({ target: canvas, coords: to });
  await userEvent.pointer(`[/${key}]`);
}

let root: HTMLDivElement;
let app: AppController;
let stage: CityStageHandle;

beforeEach(async () => {
  await page.viewport(1024, 600);
  root = document.createElement('div');
  document.body.append(root);
  app = mountApp(root, { createCity: () => city });
  stage = app.openCityBuilder();
  await stage.waitForReady();
});

afterEach(() => {
  app?.dispose();
  root?.remove();
});

it('navigates with mouse and keyboard while keeping the selected bend ready for placement', async () => {
  await page.getByTestId('category-chip-road').click();
  const bend = button('Wide Road Corner');
  await bend.click();
  const selectedPiece = app.getSelectedPieceId();
  expect(selectedPiece).toBe('road-bend');
  const initial = stage.getSnapshot();
  const pointer = project(initial, origin);
  expect(initial.markers).toHaveLength(1);

  await cdp().send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', ...pagePoint(stage, pointer), deltaX: 0, deltaY: -120,
  });
  await expect.poll(() => distance(stage.getSnapshot())).toBeLessThan(distance(initial));
  const zoomed = stage.getSnapshot();
  expectPoint(project(zoomed, origin), pointer);

  const pivot = centre(zoomed);
  await mouseDrag('MouseMiddle', pointer, pivot);
  const centred = stage.getSnapshot();
  expectPoint(project(centred, origin), pivot);
  expect(distance(centred)).toBeCloseTo(distance(zoomed));

  // Returning to the starting pixel still counts as a drag and cannot erase the road.
  await userEvent.pointer({ target: canvas, coords: pivot, keys: '[MouseRight>]' });
  await userEvent.pointer({ target: canvas, coords: { x: pivot.x + 60, y: pivot.y } });
  const turned = stage.getSnapshot();
  expect(project(turned, east).y).toBeGreaterThan(project(centred, east).y + 3);
  expectPoint(project(turned, origin), pivot);
  expect(distance(turned)).toBeCloseTo(distance(centred));
  await userEvent.pointer({ target: canvas, coords: pivot });
  await userEvent.pointer('[/MouseRight]');
  expect(app.getActiveCity()).toEqual(city);

  (bend.element() as HTMLButtonElement).focus();
  await expect.element(bend).toHaveFocus();
  const beforeKeyboard = stage.getSnapshot();
  await userEvent.keyboard('{e>}');
  await expect.poll(() => project(stage.getSnapshot(), east).y).toBeGreaterThan(project(beforeKeyboard, east).y + 3);
  await userEvent.keyboard('{/e}');
  const keyboardTurn = stage.getSnapshot();
  expectPoint(project(keyboardTurn, origin), pivot);
  expect(distance(keyboardTurn)).toBeCloseTo(distance(beforeKeyboard));

  await userEvent.keyboard('+');
  const keyboardZoom = stage.getSnapshot();
  expect(distance(keyboardZoom)).toBeLessThan(distance(keyboardTurn));
  expectPoint(project(keyboardZoom, origin), pivot);
  await userEvent.keyboard('-');
  expect(distance(stage.getSnapshot())).toBeCloseTo(distance(keyboardTurn));

  await userEvent.keyboard('{ArrowRight>}');
  await expect.poll(() => project(stage.getSnapshot(), origin).x).toBeLessThan(pivot.x - 12);
  await userEvent.keyboard('{/ArrowRight}');
  const panned = stage.getSnapshot();
  expect(Math.abs(project(panned, origin).y - pivot.y)).toBeLessThan(2);
  const beforePanOffset = cameraOffset(keyboardTurn);
  const panOffset = cameraOffset(panned);
  expect(panOffset.x).toBeCloseTo(beforePanOffset.x);
  expect(panOffset.y).toBeCloseTo(beforePanOffset.y);
  expect(panOffset.z).toBeCloseTo(beforePanOffset.z);
  await frame();
  await frame();
  expect(stage.getSnapshot().cameraTarget).toEqual(panned.cameraTarget);

  const mark = panned.markers[0]!;
  expectPoint(mark.screenPosition, projectWorldPointToViewport(panned, mark.labelAnchor));
  expect(mark.screenPosition).not.toEqual(initial.markers[0]!.screenPosition);
  expect(app.getActiveCity()).toEqual(city);
  expect(app.getSelectedPieceId()).toBe(selectedPiece);

  const target = project(panned, east);
  await canvas.hover({ position: target });
  expect(stage.element.dataset.hoveredCell).toBe('1,0');
  expect(stage.element.dataset.previewRotation).toBe('0');
  await canvas.click({ position: target });
  expect(app.getActiveCity()?.blocks).toContainEqual({ ...east, pieceId: selectedPiece, rotation: 0 });
});

it('lets the Builder toolbar scroll and a focused control use arrow keys', async () => {
  const workbench = root.querySelector<HTMLElement>('.city-builder-workbench')!;
  expect(workbench.scrollHeight).toBeGreaterThan(workbench.clientHeight);
  const start = stage.getSnapshot();
  await userEvent.wheel(workbench, { delta: { y: 180 } });
  await expect.poll(() => workbench.scrollTop).toBeGreaterThan(0);
  expect(stage.getSnapshot().cameraPosition).toEqual(start.cameraPosition);

  const search = page.getByRole('textbox', { name: 'Search palette' });
  await button('Focus stage').click();
  await userEvent.keyboard('{ArrowLeft>}');
  await expect.poll(() => project(stage.getSnapshot(), origin).x).toBeGreaterThan(project(start, origin).x + 12);
  await search.click();
  const before = stage.getSnapshot();
  await frame();
  await frame();
  expect(stage.getSnapshot().cameraTarget).toEqual(before.cameraTarget);
  await userEvent.keyboard('{/ArrowLeft}');

  await search.fill('road');
  await userEvent.keyboard('{End}{ArrowLeft}');
  expect((search.element() as HTMLInputElement).selectionStart).toBe(3);
  expect(stage.getSnapshot().cameraTarget).toEqual(before.cameraTarget);
  expect(stage.getSnapshot().cameraPosition).toEqual(before.cameraPosition);
});

it('follows a two-finger slide, pinch and twist without committing the pending tap', async () => {
  await button('Wide Straight Road').click();
  const start = stage.getSnapshot();
  // Use an empty cell so an accidental first-finger placement changes the city.
  const midpoint = project(start, east);
  const movedMidpoint = { x: midpoint.x - 42, y: midpoint.y + 16 };
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: Point[]) =>
    cdp().send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map((point, id) => ({ ...pagePoint(stage, point), id })),
    });
  const left = { x: midpoint.x - 42, y: midpoint.y };
  const right = { x: midpoint.x + 42, y: midpoint.y };
  const scroll = [window.scrollX, window.scrollY, window.visualViewport!.scale];

  await touch('touchStart', right);
  expect(app.getActiveCity()).toEqual(city);
  await touch('touchStart', right, left);
  await touch('touchMove',
    { x: movedMidpoint.x + 62, y: movedMidpoint.y + 34 },
    { x: movedMidpoint.x - 62, y: movedMidpoint.y - 34 },
  );
  await touch('touchEnd');

  const moved = stage.getSnapshot();
  expectPoint(project(moved, east), movedMidpoint, 3);
  expect(distance(moved)).toBeLessThan(distance(start));
  const angle = (snapshot: CityStageSnapshot) => {
    const anchor = project(snapshot, east);
    const beyond = project(snapshot, { x: 2, z: 0 });
    return Math.atan2(beyond.y - anchor.y, beyond.x - anchor.x);
  };
  expect(angle(moved)).toBeGreaterThan(angle(start) + 0.1);
  expect(getComputedStyle(stage.canvas).touchAction).toBe('none');
  expect([window.scrollX, window.scrollY, window.visualViewport!.scale]).toEqual(scroll);
  expect(app.getActiveCity()).toEqual(city);

  const tap = async (position: Point) => {
    await touch('touchStart', position);
    await touch('touchEnd');
  };
  const away = project(moved, { x: 2, z: 0 });
  await tap(away);
  expect(stage.element.dataset.selectedCells).toBe('2,0');
  await tap(project(moved, east));
  expect(stage.element.dataset.selectedCells).toBe('1,0');
  expect(app.getActiveCity()).toEqual(city);
  await touch('touchStart', project(moved, east));
  await touch('touchMove', away);
  await touch('touchEnd');
  expect(stage.element.dataset.selectedCells).toBe('1,0');
  expect(app.getActiveCity()).toEqual(city);
  await tap(project(moved, east));
  expect(stage.element.dataset.selectedCells).toBeUndefined();
  expect(app.getActiveCity()?.blocks).toContainEqual({ ...east, pieceId: 'road-straight', rotation: 0 });
  await tap(project(stage.getSnapshot(), { x: 2, z: 0 }));
  expect(stage.element.dataset.selectedCells).toBe('2,0');
  expect(app.getActiveCity()?.blocks).toHaveLength(2);
});

it('cancels a pending confirmation when a second finger lands and ignores the remaining finger', async () => {
  await button('Wide Straight Road').click();
  const snapshot = stage.getSnapshot();
  const rect = stage.canvas.getBoundingClientRect();
  const send = (type: string, point: Point, pointerId = 1) => stage.canvas.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: 'touch', pointerId, isPrimary: pointerId === 1,
    button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
    clientX: rect.left + point.x, clientY: rect.top + point.y,
  }));
  const first = project(snapshot, { x: -1, z: 1 });
  const other = { x: first.x + 48, y: first.y };
  send('pointerdown', first);
  send('pointerup', first);
  expect(stage.element.dataset.selectedCells).toBe('-1,1');
  send('pointerdown', first);
  expect(app.getActiveCity()).toEqual(city);

  send('pointerdown', other, 2);
  send('pointermove', { x: first.x - 48, y: first.y });
  send('pointermove', { x: other.x - 48, y: other.y }, 2);
  send('pointerup', { x: other.x - 48, y: other.y }, 2);
  const remaining = project(stage.getSnapshot(), east);
  send('pointermove', remaining);
  send('pointerup', remaining);

  expect(project(stage.getSnapshot(), origin).x).toBeLessThan(project(snapshot, origin).x - 30);
  await expect.element(button('Undo')).toBeDisabled();
  expect(app.getActiveCity()).toEqual(city);
});
