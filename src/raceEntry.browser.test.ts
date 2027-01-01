import * as THREE from 'three';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { version } from '../package.json';
import { mountApp, type AppController } from './app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  GRID_CELL_SIZE,
  STARTER_CITY,
  STARTER_CITY_ID,
  getRoadBlockPiece,
  type CityDefinition,
} from './city/index.js';
import { mountMode2 } from './mode2/mountMode2.js';
import { createRoadPiecesToolbar } from './roadToolbar.js';
import { createShellThumbnailRenderer, mountStarterBackdrop } from './stage/shellPreviews.js';

vi.mock('./mode2/mountMode2.js', { spy: true });
vi.mock('./stage/shellPreviews.js', { spy: true });

let root: HTMLElement;
let app: AppController | undefined;
const starterBestKey = `paper-cars-4.time-trial-best:${STARTER_CITY_ID}`;

beforeEach(() => {
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  localStorage.removeItem(starterBestKey);
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(async () => {
  app?.dispose();
  app = undefined;
  root.remove();
  localStorage.removeItem(CITY_LIBRARY_STORAGE_KEY);
  localStorage.removeItem(starterBestKey);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  if (window.innerWidth !== 1280 || window.innerHeight !== 800) await page.viewport(1280, 800);
});

function menuButton(name: '1 Player' | '2 Player' | 'Track Builder' | 'Playground') {
  return page.getByRole('button', { name, exact: true });
}

const startButton = () => page.getByRole('button', { name: 'Start Stage', exact: true });
const leaveButton = () => page.getByRole('button', { name: 'Leave race', exact: true });

function activate(control: Locator): void {
  (control.element() as HTMLElement).click();
}

async function pressEnter(control: Locator): Promise<void> {
  (control.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
}

const editedStarter: CityDefinition = {
  id: STARTER_CITY_ID,
  name: 'Old Harbor Avenue',
  cellSize: GRID_CELL_SIZE,
  blocks: [4, 5, 6, 7].map((z) => ({ x: 12, z, pieceId: 'road-straight', rotation: 270 })),
  markers: {
    startFinish: { x: 12, z: 6 },
    routeCheckpoints: [{ x: 12, z: 4 }, { x: 12, z: 5 }],
    repairSlots: [{ x: 12, z: 7 }],
  },
};
const customCity = { ...editedStarter, id: 'custom', name: 'Canal Course' };

const navigationToggle = () => page.getByRole('button', { name: 'Open Builder navigation', exact: true });
const navigationDialog = () => page.getByRole('dialog', { name: 'Builder navigation', exact: true });
const navigationAction = (name: 'Race' | 'Saved cities' | 'Back to menu') =>
  navigationDialog().getByRole('button', { name, exact: true });

function save(cities: readonly CityDefinition[]): string {
  const raw = JSON.stringify({ version: CITY_LIBRARY_FORMAT_VERSION, cities });
  localStorage.setItem(CITY_LIBRARY_STORAGE_KEY, raw);
  return raw;
}

async function startFromGarage(): Promise<void> {
  await pressEnter(startButton());
  // The countdown can finish before Chromium returns from the keyboard action.
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'),
    { timeout: 7500 }).toMatch(/^(prestart|playing)$/);
}

test('Builder shows only the navigation toggle at every width and dismisses without editing the city', { tags: ['gameplay-builder'] }, async () => {
  const saved = save([editedStarter]);
  app = mountApp(root);
  const stage = app.openCityBuilder();
  await stage.waitForReady();
  const rail = page.getByRole('navigation', { name: 'Builder navigation', exact: true });
  const toggle = navigationToggle();
  const navigation = navigationDialog();

  for (const width of [1280, 600, 599]) {
    await page.viewport(width, 667);
    await expect.element(toggle).toBeVisible();
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(rail.getByRole('button').elements()).toEqual([toggle.element()]);
    await expect.element(navigation).not.toBeInTheDocument();
  }

  const straight = page.getByRole('button', { name: 'Wide Straight Road', exact: true });
  const workspace = page.getByTestId('city-builder-workspace').element() as HTMLElement;
  const railElement = rail.element() as HTMLElement;
  expect(railElement.parentElement).toBe(workspace.parentElement);
  expect(workspace.querySelector('.builder-left-controls')).toContainElement(
    page.getByRole('toolbar', { name: 'Builder tool strip' }).element(),
  );
  const placement = page.getByTestId('city-stage');
  const rotation = page.getByTestId('rotation-readout');
  await straight.click();
  await expect.element(placement).toHaveAttribute('data-placement-mode', 'piece');
  const stageFraming = () => {
    const { viewport, cameraPosition, cameraTarget, viewOffsetY } = stage.getSnapshot();
    return { viewport, cameraPosition, cameraTarget, viewOffsetY };
  };
  await expect.poll(() => stageFraming().viewport).toEqual({ width: 599, height: 667 });
  const framing = stageFraming();
  await pressEnter(toggle);
  await expect.element(navigation).toBeVisible();
  await expect.element(navigation.getByRole('button', { name: 'Close Builder navigation' })).toHaveFocus();
  await expect.element(navigation.getByRole('heading', { name: editedStarter.name })).toBeVisible();
  await expect.element(navigation.getByTestId('city-summary-badge')).toMatchTextContent(/Race-ready/);
  expect(workspace.inert).toBe(true);
  expect(railElement.inert).toBe(true);
  expect(stageFraming()).toEqual(framing);
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await expect.element(navigation.getByRole('button', { name: 'Race', exact: true })).toHaveFocus();
  await userEvent.keyboard('r{Escape}');
  await expect.element(navigation).not.toBeInTheDocument();
  await expect.element(toggle).toHaveFocus();
  await expect.element(rotation).toHaveTextContent('0°');
  await expect.element(placement).toHaveAttribute('data-placement-mode', 'piece');

  await toggle.click();
  const scrim = page.getByTestId('builder-navigation-scrim');
  const scrimRect = scrim.element().getBoundingClientRect();
  await scrim.click({ position: { x: scrimRect.width - 16, y: scrimRect.height / 2 } });
  await expect.element(navigation).not.toBeInTheDocument();
  await expect.element(toggle).toHaveFocus();
  expect(workspace.inert).toBe(false);
  expect(stageFraming()).toEqual(framing);
  await expect.element(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  expect(app.getActiveCity()).toEqual(editedStarter);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

test('opens Race, Saved cities and the launch menu from narrow Builder navigation', { tags: ['gameplay-builder', 'gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(375, 667);
  const draft = { ...customCity, markers: { ...customCity.markers, repairSlots: [] } };
  const saved = save([editedStarter, draft]);
  app = mountApp(root);
  await menuButton('Track Builder').click();
  await app.getStage()!.waitForReady();
  const toggle = navigationToggle();
  const navigation = navigationDialog();
  const chooser = page.getByRole('dialog', { name: 'Choose race mode' });
  const sheet = page.getByRole('dialog', { name: 'Saved cities' });

  await toggle.click();
  await navigationAction('Race').click();
  await expect.element(navigation).not.toBeInTheDocument();
  await expect.element(chooser).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(toggle).toHaveFocus();

  await toggle.click();
  await navigationAction('Race').click();
  await chooser.getByRole('button', { name: 'Time Trial', exact: true }).click();
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(editedStarter);
  await leaveButton().click();
  await expect.element(navigationAction('Race')).toHaveFocus();
  expect(app.getActiveCity()).toEqual(editedStarter);
  await userEvent.keyboard('{Escape}');
  await expect.element(toggle).toHaveFocus();

  await toggle.click();
  await navigationAction('Saved cities').click();
  await expect.element(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.element(toggle).toHaveFocus();

  await toggle.click();
  await navigationAction('Saved cities').click();
  await sheet.getByRole('button', { name: draft.name, exact: true }).click();
  await expect.element(toggle).toHaveFocus();
  expect(app.getActiveCity()).toEqual(draft);
  await toggle.click();
  await expect.element(navigation.getByRole('heading', { name: draft.name })).toBeVisible();
  await expect.element(navigation.getByTestId('city-summary-badge')).toMatchTextContent(/Draft/);
  await navigationAction('Race').click();
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Canal Course.*not race-ready.*Repair slot/);
  await expect.element(toggle).toHaveFocus();
  expect(mountMode2).toHaveBeenCalledTimes(1);

  await toggle.click();
  await navigationAction('Back to menu').click();
  await expect.element(menuButton('Track Builder')).toHaveFocus();
  expect(app.getView()).toBe('entry');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});

function parseRgba(colour: string): [number, number, number, number] {
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(colour);
  if (rgb && rgb[1] && rgb[2] && rgb[3]) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  }
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(colour);
  if (srgb && srgb[1] && srgb[2] && srgb[3]) {
    return [
      Math.round(Number(srgb[1]) * 255),
      Math.round(Number(srgb[2]) * 255),
      Math.round(Number(srgb[3]) * 255),
      srgb[4] === undefined ? 1 : Number(srgb[4]),
    ];
  }
  throw new Error(`Unexpected CSS colour format: ${colour}`);
}

test('the launch screen opens the shared menu in place and starts Track Builder from it', { tags: ['design-menu', 'gameplay-builder'], timeout: 20_000 }, async () => {
  app = mountApp(root);
  const opener = page.getByRole('button', { name: 'Open Paper Cars menu', exact: true });
  const drawer = page.getByRole('dialog', { name: 'Paper Cars menu', exact: true });
  const close = drawer.getByRole('button', { name: 'Close Paper Cars menu', exact: true });
  await expect.element(opener).toBeVisible();
  await expect.element(drawer).not.toBeInTheDocument();

  // Race stays first in keyboard order; the menu button follows the launch choices.
  (document.activeElement as HTMLElement | null)?.blur?.();
  await userEvent.keyboard('{Tab}');
  await expect.element(menuButton('1 Player')).toHaveFocus();

  const openerBox = opener.element().getBoundingClientRect();
  await opener.click();
  await expect.element(close).toHaveFocus();
  const closeBox = close.element().getBoundingClientRect();
  expect([closeBox.x, closeBox.y, closeBox.width, closeBox.height])
    .toEqual([openerBox.x, openerBox.y, openerBox.width, openerBox.height]);
  expect(close.element().querySelector('.menu-glyph')).not.toBeNull();
  expect(getComputedStyle(page.getByTestId('entry-navigation-scrim').element()).backgroundImage)
    .toContain('linear-gradient');
  expect(getComputedStyle(page.getByTestId('entry-card').element()).visibility).toBe('hidden');
  expect([...drawer.element().querySelectorAll('.menu-plate')].map((plate) => plate.textContent))
    .toEqual(['Split-screen', 'Track Builder', 'Studio', 'Race']);
  expect(drawer.element().querySelectorAll('.menu-plate--primary')).toHaveLength(1);
  await expect.element(drawer.getByRole('link', { name: 'Studio', exact: true }))
    .toHaveAttribute('href', '/studio/');

  await userEvent.keyboard('{Escape}');
  await expect.element(drawer).not.toBeInTheDocument();
  await expect.element(opener).toHaveFocus();
  await expect.element(menuButton('1 Player')).toBeVisible();

  await opener.click();
  const scrim = page.getByTestId('entry-navigation-scrim');
  const scrimBox = scrim.element().getBoundingClientRect();
  await scrim.click({ position: { x: scrimBox.width - 16, y: scrimBox.height / 2 } });
  await expect.element(drawer).not.toBeInTheDocument();

  await opener.click();
  await drawer.getByRole('button', { name: 'Track Builder', exact: true }).click();
  await expect.element(navigationToggle()).toBeVisible();
  expect(app.getView()).toBe('city-builder');
});

test('launch menu uses the shared palette with Race as the sole primary action', { tags: ['design-colours'] }, async () => {
  app = mountApp(root);
  const entryScreen = page.getByTestId('entry-screen').element() as HTMLElement;
  const actions = page.getByTestId('entry-actions').element() as HTMLElement;
  const buttons = [...actions.querySelectorAll('button')];
  const [race, splitScreen, builder, playground] = buttons as [
    HTMLButtonElement,
    HTMLButtonElement,
    HTMLButtonElement,
    HTMLButtonElement,
  ];
  await expect.element(menuButton('1 Player')).toBeVisible();

  const tokens = getComputedStyle(entryScreen);
  expect([
    tokens.getPropertyValue('--light-jade'),
    tokens.getPropertyValue('--orange-yellow'),
    tokens.getPropertyValue('--ceramic-white'),
    tokens.getPropertyValue('--iron-ore'),
    tokens.getPropertyValue('--ui-brand'),
    tokens.getPropertyValue('--ui-feedback'),
    tokens.getPropertyValue('--ui-white'),
    tokens.getPropertyValue('--ui-black'),
  ]).toEqual([
    '#00d69b',
    '#fcba03',
    '#eff2f1',
    '#2f3132',
    '#00d69b',
    '#fcba03',
    '#eff2f1',
    '#2f3132',
  ]);

  expect(buttons).toEqual([
    menuButton('1 Player').element(),
    menuButton('2 Player').element(),
    menuButton('Track Builder').element(),
    menuButton('Playground').element(),
  ]);
  expect(buttons.map((button) => button.dataset.testid)).toEqual([
    'launch-1-player',
    'launch-2-player',
    'open-city-builder',
    'launch-playground',
  ]);
  expect(buttons.map((button) => button.querySelector('.entry-menu__label')?.textContent)).toEqual([
    'Race',
    'Split-screen',
    'Track Builder',
    'Playground',
  ]);
  expect(buttons.map((button) => button.querySelector('.entry-menu__players')?.textContent)).toEqual([
    '1 Player',
    '2 Player',
    undefined,
    undefined,
  ]);
  expect(buttons.filter((button) => button.classList.contains('entry-menu__action--primary'))).toEqual([race]);

  const expectSecondaryNeutral = (button: HTMLButtonElement) => {
    const [r, g, b, a] = parseRgba(getComputedStyle(button, '::before').backgroundColor);
    expect([r, g, b]).toEqual([47, 49, 50]);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(1);
    expect(parseRgba(getComputedStyle(button).color)).toEqual([239, 242, 241, 1]);
  };

  expect(parseRgba(getComputedStyle(race, '::before').backgroundColor)).toEqual([0, 214, 155, 1]);
  expect(parseRgba(getComputedStyle(race).color)).toEqual([47, 49, 50, 1]);
  expect(getComputedStyle(race, '::before').borderInlineStartWidth).toBe('0px');
  expectSecondaryNeutral(splitScreen);
  expectSecondaryNeutral(builder);
  expectSecondaryNeutral(playground);

  await page.getByTestId('launch-1-player').hover();
  expect(parseRgba(getComputedStyle(race, '::before').backgroundColor)).toEqual([0, 214, 155, 1]);
  expect(parseRgba(getComputedStyle(race).color)).toEqual([47, 49, 50, 1]);
  expect(getComputedStyle(race, '::before').borderInlineStartWidth).toBe('4px');
  expect(parseRgba(getComputedStyle(race, '::before').borderInlineStartColor)).toEqual([252, 186, 3, 1]);

  for (const [testId, button] of [
    ['launch-2-player', splitScreen],
    ['open-city-builder', builder],
    ['launch-playground', playground],
  ] as const) {
    await page.getByTestId(testId).hover();
    expect(parseRgba(getComputedStyle(button, '::before').backgroundColor)).toEqual([252, 186, 3, 1]);
    expect(parseRgba(getComputedStyle(button).color)).toEqual([47, 49, 50, 1]);
  }

  await page.getByRole('heading', { name: 'Paper Cars', exact: true }).hover();
  (document.activeElement as HTMLElement | null)?.blur?.();

  await userEvent.keyboard('{Tab}');
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(parseRgba(getComputedStyle(race, '::before').backgroundColor)).toEqual([0, 214, 155, 1]);
  expect(parseRgba(getComputedStyle(race).color)).toEqual([47, 49, 50, 1]);
  expect(getComputedStyle(race, '::before').borderInlineStartWidth).toBe('4px');
  expect(parseRgba(getComputedStyle(race, '::before').borderInlineStartColor)).toEqual([252, 186, 3, 1]);
  expect(getComputedStyle(race).outlineStyle).toBe('solid');
  expect(getComputedStyle(race).outlineWidth).toBe('2px');
  expect(parseRgba(getComputedStyle(race).outlineColor)).toEqual([252, 186, 3, 1]);

  for (const [name, button] of [
    ['2 Player', splitScreen],
    ['Track Builder', builder],
    ['Playground', playground],
  ] as const) {
    await userEvent.keyboard('{Tab}');
    await expect.element(menuButton(name)).toHaveFocus();
    expect(parseRgba(getComputedStyle(button, '::before').backgroundColor)).toEqual([252, 186, 3, 1]);
    expect(parseRgba(getComputedStyle(button).color)).toEqual([47, 49, 50, 1]);
    expect(getComputedStyle(button).outlineStyle).toBe('solid');
    expect(getComputedStyle(button).outlineWidth).toBe('2px');
    expect(parseRgba(getComputedStyle(button).outlineColor)).toEqual([252, 186, 3, 1]);
  }

  for (const button of buttons) button.disabled = true;
  for (const button of buttons) {
    expect(getComputedStyle(button).opacity).toBe('0.55');
    expect(getComputedStyle(button).cursor).toBe('wait');
  }
  expect(parseRgba(getComputedStyle(race, '::before').backgroundColor)).toEqual([0, 214, 155, 1]);
  expect(parseRgba(getComputedStyle(race).color)).toEqual([47, 49, 50, 1]);
  expect(getComputedStyle(race, '::before').borderInlineStartWidth).toBe('0px');
  expectSecondaryNeutral(splitScreen);
  expectSecondaryNeutral(builder);
  expectSecondaryNeutral(playground);

  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--light-jade', '#6c70c1');
  try {
    expect(parseRgba(getComputedStyle(race, '::before').backgroundColor)).toEqual([108, 112, 193, 1]);
  } finally {
    rootStyle.removeProperty('--light-jade');
  }
});

test('1 Player starts a solo Time Trial on the clean starter and returns without creating a save', { tags: ['smoke', 'gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(720, 440);
  app = mountApp(root);
  expect([...page.getByTestId('entry-actions').element().querySelectorAll('button')])
    .toEqual((['1 Player', '2 Player', 'Track Builder', 'Playground'] as const).map((name) => menuButton(name).element()));
  await pressEnter(menuButton('1 Player'));
  await expect.element(page.getByRole('heading', { name: STARTER_CITY.name })).toBeVisible();
  const jeep = page.getByRole('radio', { name: 'Jeep', exact: true });
  await expect.element(jeep).toBeInTheDocument();
  activate(jeep);
  expect(jeep.element()).toBeChecked();
  await startFromGarage();
  await expect.element(page.getByText('Next: checkpoint 1 of 4', { exact: true })).toBeVisible();
  await expect.element(page.getByRole('region', { name: 'Player 2 view' })).not.toBeInTheDocument();
  expect(app.getView()).toBe('race');
  expect(root.querySelector('.mode2__canvas')).toBeInstanceOf(HTMLCanvasElement);
  await pressEnter(leaveButton());
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
});

test.each(['1 Player', '2 Player'] as const)('held Enter on Leave race does not relaunch %s', { tags: ['gameplay-circuit'] }, async (name) => {
  app = mountApp(root);
  const launch = menuButton(name);
  (launch.element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.element(startButton()).toBeVisible();

  (leaveButton().element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(launch).toHaveFocus();
  expect(app.getView()).toBe('entry');
  await expect.element(startButton()).not.toBeInTheDocument();

  await userEvent.keyboard('{Enter}');
  await expect.element(startButton()).toBeVisible();
});

test('1 Player reports unreadable storage without starting a race or writing data', { tags: ['gameplay-circuit'] }, async () => {
  const getItem = vi.fn(() => { throw new Error('Storage access blocked'); });
  const setItem = vi.fn();
  app = mountApp(root, { storage: { getItem, setItem } });

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Storage access blocked/);
  await expect.element(menuButton('2 Player')).toBeEnabled();
  expect(app.getView()).toBe('entry');
  expect(setItem).not.toHaveBeenCalled();
});

test('locks Builder during handoff, rechecks the saved city and restores it on return', { tags: ['gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(680, 420);
  save([editedStarter, customCity]);
  app = mountApp(root);
  activate(menuButton('Track Builder'));
  activate(navigationToggle());
  activate(navigationAction('Saved cities'));
  activate(page.getByRole('dialog', { name: 'Saved cities' })
    .getByRole('button', { name: customCity.name, exact: true }));

  const stage = app.getStage()!;
  const workspace = page.getByTestId('city-builder-workspace').element() as HTMLElement;
  const race = navigationAction('Race');
  const modeChooser = page.getByRole('dialog', { name: 'Choose race mode' });

  const startFinishTool = page.getByRole('button', { name: 'Start / Finish', exact: true });
  activate(startFinishTool);
  activate(startFinishTool);
  activate(page.getByRole('button', { name: 'Repair slot', exact: true }));
  expect(stage.element.dataset.placementMode).toBe('marker');
  activate(navigationToggle());
  activate(race);
  activate(modeChooser.getByRole('button', { name: 'Time Trial', exact: true }));
  expect(workspace.inert).toBe(true);
  expect(stage.element.dataset.placementMode).toBe('none');

  const draft = { ...customCity, markers: { ...customCity.markers, repairSlots: [] } };
  const draftSave = save([editedStarter, draft]);
  await expect.element(page.getByTestId('builder-error')).toMatchTextContent(/Canal Course.*not race-ready.*Repair slot/);
  expect(workspace.inert).toBe(false);
  expect(app.getStage()).toBe(stage);
  expect(stage.element.dataset.placementMode).toBe('marker');
  expect(mountMode2).not.toHaveBeenCalled();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(draftSave);

  save([editedStarter, customCity]);
  activate(navigationToggle());
  activate(race);
  activate(modeChooser.getByRole('button', { name: 'Split-screen', exact: true }));
  const updated = {
    ...customCity,
    markers: { ...customCity.markers, routeCheckpoints: [...customCity.markers.routeCheckpoints].reverse() },
  };
  const latestSave = save([editedStarter, updated]);
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(updated);
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.mode).toBe('split-screen');
  activate(leaveButton());
  expect(race.element()).toHaveFocus();
  expect(app.getActiveCity()).toEqual(updated);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(latestSave);

  activate(navigationAction('Back to menu'));
  activate(menuButton('1 Player'));
  await expect.element(page.getByRole('heading', { name: customCity.name, exact: true })).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(updated);
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.mode).toBe('time-trial');
  activate(leaveButton());

  save([editedStarter]);
  activate(menuButton('1 Player'));
  expect(page.getByRole('alert').element()).toMatchTextContent(/no longer available/);
  expect(app.getView()).toBe('entry');
  activate(menuButton('2 Player'));
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(editedStarter);
});

test('decodes a palette thumbnail after moving it from edge contact into view', { tags: ['gameplay-builder'], timeout: 10_000 }, async () => {
  const renderer = createShellThumbnailRenderer();
  const renderThumbnail = vi.fn(renderer.piece);
  const toolbar = createRoadPiecesToolbar({
    idSuffix: 'thumbnail-edge',
    pieces: [getRoadBlockPiece('building-cottage')!],
    onSelectTool() {},
    onFocusStage() {},
    renderThumbnail,
  });
  const preview = toolbar.element.querySelector<HTMLElement>('.tool-thumbnail')!;
  // Pin the thumbnail to the viewport edge before the first observer delivery,
  // without depending on the palette layout or loaded fonts.
  const edge = window.innerHeight;
  Object.assign(root.style, { position: 'fixed', inset: '0 auto auto 0', width: '320px', height: `${edge + 40}px` });
  Object.assign(preview.style, { position: 'absolute', top: `${edge}px`, left: '8px' });
  root.append(toolbar.element);
  let firstEntry: IntersectionObserverEntry | undefined;
  const probe = new IntersectionObserver(([entry]) => { firstEntry ??= entry; });
  probe.observe(preview);
  try {
    await expect.poll(() => firstEntry?.isIntersecting).toBe(true);
    expect(firstEntry?.intersectionRatio).toBe(0);
    expect(renderThumbnail).not.toHaveBeenCalled();

    preview.style.top = `${edge - 48}px`;
    await expect.poll(() => preview.querySelector('img') !== null, { timeout: 5_000 }).toBe(true);
    const image = preview.querySelector('img')!;
    await image.decode();
    expect(image.naturalWidth).toBeGreaterThan(0);
  } finally {
    probe.disconnect();
    toolbar.dispose();
    renderer.dispose();
  }
});

test('split-screen uses the injected storage for sound settings', { tags: ['gameplay-circuit'] }, async () => {
  const soundKey = 'paper-cars-4.sound-muted';
  const initialSound = localStorage.getItem(soundKey);
  const memory = new Map<string, string>([[soundKey, '1']]);
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
  };
  app = mountApp(root, { storage });
  activate(menuButton('2 Player'));
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.storage).toBe(storage);
  const sound = page.getByRole('button', { name: 'Sound off' });
  await expect.element(sound).toBeVisible();
  activate(sound);
  expect(memory.get(soundKey)).toBe('0');
  expect(localStorage.getItem(soundKey)).toBe(initialSound);
});

const VERSION_REPO_URL = 'https://github.com/villetakanen/paper-cars-4';
const expectedVersionLabel = `v${version}`;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function captureBackdropFrames() {
  const frames: Array<{ canvas: HTMLCanvasElement; cameraX: number; cameraZ: number; pixels: Uint8ClampedArray }> = [];
  const sample = document.createElement('canvas');
  sample.width = 32;
  sample.height = 18;
  const ctx = sample.getContext('2d', { willReadFrequently: true })!;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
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

  const originalSetViewOffset = THREE.PerspectiveCamera.prototype.setViewOffset;
  vi.spyOn(THREE.PerspectiveCamera.prototype, 'setViewOffset').mockImplementation(function (
    this: THREE.PerspectiveCamera,
    ...args
  ) {
    originalSetViewOffset.apply(this, args);
    const canvas = root.querySelector<HTMLCanvasElement>('.entry-backdrop .shell-backdrop-canvas');
    if (canvas) {
      ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
      const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
      frames.push({
        canvas,
        cameraX: this.position.x,
        cameraZ: this.position.z,
        pixels: data.slice(),
      });
    }
  });
  return {
    frames,
    sampleCanvas(canvas: HTMLCanvasElement): Uint8ClampedArray {
      ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
      return ctx.getImageData(0, 0, sample.width, sample.height).data.slice();
    },
  };
}

function pixelDelta(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    diff += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
  }
  return diff / (a.length / 4);
}

test('shows the exact tagline, summary, and one bottom version link clear of actions on mobile and desktop', { tags: ['design-menu'] }, async () => {
  for (const [width, height] of [[844, 390], [1280, 800]] as const) {
    app?.dispose();
    await page.viewport(width, height);
    app = mountApp(root);

    const entryScreen = page.getByTestId('entry-screen').element() as HTMLElement;
    const eyebrow = entryScreen.querySelector('.entry-menu__eyebrow')!;
    const summary = entryScreen.querySelector('.entry-menu__summary')!;
    expect(eyebrow.textContent).toBe('Slicks & Stunts over three.js');
    expect(eyebrow.textContent).not.toContain(version);
    expect(summary.textContent).toBe('Build open-grid streets and race across the tracks.');

    const link = page.getByRole('link', {
      name: new RegExp(`${escapeRegExp(expectedVersionLabel)}.*Paper Cars 4.*GitHub`, 'i'),
    });
    await expect.element(link).toBeVisible();
    await expect.element(link).toHaveAttribute('href', VERSION_REPO_URL);
    await expect.element(link).toHaveTextContent(expectedVersionLabel);
    expect(entryScreen.querySelectorAll('a[data-testid="entry-version-link"]')).toHaveLength(1);
    const versionMatches = () => (entryScreen.textContent ?? '').match(new RegExp(escapeRegExp(version), 'g')) ?? [];
    expect(versionMatches()).toHaveLength(1);

    const linkEl = link.element() as HTMLAnchorElement;
    expect(parseFloat(getComputedStyle(linkEl).fontSize)).toBeGreaterThanOrEqual(11);
    const linkRect = linkEl.getBoundingClientRect();
    expect(linkRect.left).toBeGreaterThanOrEqual(0);
    expect(linkRect.top).toBeGreaterThanOrEqual(0);
    expect(linkRect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(linkRect.bottom).toBeLessThanOrEqual(window.innerHeight);

    for (const action of entryScreen.querySelectorAll('.entry-menu__action')) {
      const actionRect = action.getBoundingClientRect();
      expect(rectsOverlap(linkRect, actionRect)).toBe(false);
      expect(linkRect.top).toBeGreaterThanOrEqual(actionRect.bottom);
    }
    const openerRect = page.getByRole('button', { name: 'Open Paper Cars menu', exact: true }).element().getBoundingClientRect();
    expect(rectsOverlap(linkRect, openerRect)).toBe(false);

    // Tab reaches the version link with visible focus and Enter activates its href.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await userEvent.keyboard('{Tab}');
    await expect.element(menuButton('1 Player')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(menuButton('2 Player')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(menuButton('Track Builder')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(menuButton('Playground')).toHaveFocus();
    await userEvent.keyboard('{Tab}');
    await expect.element(link).toHaveFocus();
    expect(getComputedStyle(linkEl).outlineStyle).toBe('solid');
    expect(getComputedStyle(linkEl).outlineWidth).toBe('2px');
    expect(parseRgba(getComputedStyle(linkEl).outlineColor)).toEqual([252, 186, 3, 1]);

    let defaultPreventedOnClick: boolean | undefined;
    const interceptNavigation = (event: MouseEvent) => {
      defaultPreventedOnClick = event.defaultPrevented;
      event.preventDefault();
    };
    linkEl.addEventListener('click', interceptNavigation, { once: true });
    await userEvent.keyboard('{Enter}');
    expect(defaultPreventedOnClick).toBe(false);
    expect(linkEl.href).toBe(VERSION_REPO_URL);

    // Drawer must not duplicate the version.
    await page.getByRole('button', { name: 'Open Paper Cars menu', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Paper Cars menu', exact: true });
    await expect.element(drawer).toBeVisible();
    expect(drawer.element().textContent).not.toContain(version);
    expect(versionMatches()).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await expect.element(drawer).not.toBeInTheDocument();
  }
});

test('previews the current map on fresh launch and after returning from another city, and routes shortcuts to the right cities', { tags: ['gameplay-circuit'], timeout: 45_000 }, async () => {
  await page.viewport(1280, 800);
  const { frames, sampleCanvas } = captureBackdropFrames();
  const backdropSpy = vi.mocked(mountStarterBackdrop);

  // Clean profile fresh launch renders starter with gentle camera motion without writing saves.
  app = mountApp(root);
  await expect.poll(() => backdropSpy.mock.calls.length, { timeout: 10_000 }).toBe(1);
  expect(backdropSpy.mock.lastCall?.[1]).toEqual(STARTER_CITY);
  await expect.poll(() => frames.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  const starterFrame = frames[0]!;
  await expect.poll(() => frames.some((frame) =>
    frame.canvas === starterFrame.canvas &&
    (Math.abs(frame.cameraX - starterFrame.cameraX) > 1e-4 || Math.abs(frame.cameraZ - starterFrame.cameraZ) > 1e-4),
  ), { timeout: 10_000 }).toBe(true);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
  const starterDisposeSpy = vi.spyOn(backdropSpy.mock.results[0]!.value, 'dispose');

  // Opening Builder disposes the title backdrop.
  await menuButton('Track Builder').click();
  await app.getStage()!.waitForReady();
  expect(starterDisposeSpy).toHaveBeenCalledTimes(1);
  app.dispose();

  // Save edited starter plus two distinct custom cities, open A then B in Builder, then update B in storage.
  const cityA: CityDefinition = { ...editedStarter, id: 'city-a', name: 'Harbor Run' };
  const cityB: CityDefinition = {
    id: 'city-b',
    name: 'Mesa Loop',
    cellSize: GRID_CELL_SIZE,
    blocks: [0, 1, 2, 3, 4].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    markers: {
      startFinish: { x: 2, z: 0 },
      routeCheckpoints: [{ x: 1, z: 0 }],
      repairSlots: [{ x: 3, z: 0 }],
    },
  };
  const updatedCityB: CityDefinition = {
    ...cityB,
    markers: {
      ...cityB.markers,
      routeCheckpoints: [{ x: 1, z: 0 }, { x: 4, z: 0 }],
    },
  };
  save([editedStarter, cityA, cityB]);
  frames.length = 0;
  backdropSpy.mockClear();

  app = mountApp(root);
  await expect.poll(() => frames.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  expect(backdropSpy.mock.lastCall?.[1]).toEqual(editedStarter);
  const editedStarterPixels = sampleCanvas(frames.at(-1)!.canvas);

  await menuButton('Track Builder').click();
  await app.getStage()!.waitForReady();
  await navigationToggle().click();
  await navigationAction('Saved cities').click();
  const sheet = page.getByRole('dialog', { name: 'Saved cities' });
  await sheet.getByRole('button', { name: cityA.name, exact: true }).click();
  await expect.poll(() => app!.getActiveCity()?.id).toBe(cityA.id);
  await navigationToggle().click();
  await navigationAction('Saved cities').click();
  await sheet.getByRole('button', { name: cityB.name, exact: true }).click();
  await expect.poll(() => app!.getActiveCity()?.id).toBe(cityB.id);

  // Update City B's save after opening it in Builder, then return to launch menu.
  const latestSaved = save([editedStarter, cityA, updatedCityB]);
  frames.length = 0;
  backdropSpy.mockClear();
  await navigationToggle().click();
  await navigationAction('Back to menu').click();

  await expect.poll(() => frames.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  expect(backdropSpy.mock.lastCall?.[1]).toEqual(updatedCityB);
  const cityBPixels = sampleCanvas(frames.at(-1)!.canvas);
  expect(pixelDelta(editedStarterPixels, cityBPixels)).toBeGreaterThan(0.5);

  // Time Trial uses City B's latest saved layout and ordered markers.
  await menuButton('1 Player').click();
  await expect.element(page.getByRole('heading', { name: cityB.name, exact: true })).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(updatedCityB);
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.mode).toBe('time-trial');
  await leaveButton().click();
  await expect.element(menuButton('1 Player')).toHaveFocus();

  // Split-screen and Track Builder still target the edited starter.
  await menuButton('2 Player').click();
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(editedStarter);
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.mode).toBe('split-screen');
  await leaveButton().click();
  await expect.element(menuButton('2 Player')).toHaveFocus();

  await menuButton('Track Builder').click();
  await expect.poll(() => app!.getActiveCity()).toEqual(editedStarter);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(latestSaved);
});

test('refreshes the current-map preview on storage changes and keeps the menu usable when rendering fails', { tags: ['gameplay-circuit'], timeout: 25_000 }, async () => {
  await page.viewport(1024, 768);
  const backdropSpy = vi.mocked(mountStarterBackdrop);
  const cityB: CityDefinition = {
    id: 'city-b',
    name: 'Mesa Loop',
    cellSize: GRID_CELL_SIZE,
    blocks: [0, 1, 2, 3, 4].map((x) => ({ x, z: 0, pieceId: 'road-straight', rotation: 0 })),
    markers: {
      startFinish: { x: 2, z: 0 },
      routeCheckpoints: [{ x: 1, z: 0 }],
      repairSlots: [{ x: 3, z: 0 }],
    },
  };
  const expandedCityB: CityDefinition = {
    ...cityB,
    blocks: [...cityB.blocks, { x: 5, z: 0, pieceId: 'road-straight', rotation: 0 }],
  };
  save([editedStarter, cityB]);
  app = mountApp(root);

  await menuButton('Track Builder').click();
  await app.getStage()!.waitForReady();
  await navigationToggle().click();
  await navigationAction('Saved cities').click();
  await page.getByRole('dialog', { name: 'Saved cities' }).getByRole('button', { name: cityB.name, exact: true }).click();
  await expect.poll(() => app!.getActiveCity()?.id).toBe(cityB.id);
  await navigationToggle().click();
  await navigationAction('Back to menu').click();

  await expect.poll(() => backdropSpy.mock.lastCall?.[1]).toEqual(cityB);
  backdropSpy.mockClear();
  save([editedStarter, expandedCityB]);
  window.dispatchEvent(new StorageEvent('storage', {
    key: CITY_LIBRARY_STORAGE_KEY,
    storageArea: window.localStorage,
  }));
  await expect.poll(() => backdropSpy.mock.calls.length, { timeout: 10_000 }).toBe(1);
  expect(backdropSpy.mock.lastCall?.[1]).toEqual(expandedCityB);
  app.dispose();

  // If preview rendering throws, the launch menu stays visible and operable.
  backdropSpy.mockImplementationOnce(() => { throw new Error('WebGL init failed'); });
  app = mountApp(root);
  await expect.element(menuButton('1 Player')).toBeVisible();
  await expect.element(menuButton('1 Player')).toBeEnabled();
  await expect.element(menuButton('2 Player')).toBeEnabled();
  await expect.element(menuButton('Track Builder')).toBeEnabled();
  await expect.element(menuButton('Playground')).toBeEnabled();
  expect(root.querySelector('.entry-backdrop canvas')).toBeNull();
});

test('clean profile 2 Player and Track Builder use starter without writing saves', { tags: ['gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(1280, 800);
  app = mountApp(root);
  await menuButton('2 Player').click();
  await expect.element(startButton()).toBeVisible();
  expect(vi.mocked(mountMode2).mock.lastCall?.[1]).toEqual(STARTER_CITY);
  expect(vi.mocked(mountMode2).mock.lastCall?.[2]?.mode).toBe('split-screen');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();

  await leaveButton().click();
  await expect.element(menuButton('2 Player')).toHaveFocus();
  await menuButton('Track Builder').click();
  await expect.poll(() => app!.getActiveCity()).toEqual(STARTER_CITY);
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBeNull();
});

test.each(['1 Player', '2 Player'] as const)('%s refuses invalid grids, missing repair slots, unsafe start poses, and unavailable cities without substituting or saving', { tags: ['gameplay-circuit'], timeout: 20_000 }, async (action) => {
  const overlappingGrid: CityDefinition = {
    ...editedStarter,
    blocks: [
      ...editedStarter.blocks,
      { x: 12, z: 4, pieceId: 'road-straight', rotation: 0 },
    ],
  };
  const missingRepair: CityDefinition = {
    ...editedStarter,
    markers: { ...editedStarter.markers, repairSlots: [] },
  };
  const unsafeStart: CityDefinition = {
    ...editedStarter,
    blocks: [
      ...editedStarter.blocks,
      { x: 10, z: 6, pieceId: 'road-curve', rotation: 0 },
    ],
    markers: {
      ...editedStarter.markers,
      startFinish: { x: 10, z: 7 },
    },
  };

  // Invalid Grid: overlapping ordinary ground blocks on the same tile.
  const overlappingRaw = save([overlappingGrid]);
  app = mountApp(root);
  await menuButton(action).click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Overlapping block at \(12, 4\)/i);
  expect(app.getView()).toBe('entry');
  expect(mountMode2).not.toHaveBeenCalled();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(overlappingRaw);
  app.dispose();

  // Missing Repair slot.
  const noRepairRaw = save([missingRepair]);
  app = mountApp(root);
  await menuButton(action).click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/not race-ready.*Repair slot/i);
  expect(app.getView()).toBe('entry');
  expect(mountMode2).not.toHaveBeenCalled();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(noRepairRaw);
  app.dispose();

  // Unsafe Start / Finish poses with all required markers present.
  const unsafeRaw = save([unsafeStart]);
  app = mountApp(root);
  await menuButton(action).click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Start \/ Finish.*safe starting poses/i);
  expect(app.getView()).toBe('entry');
  expect(mountMode2).not.toHaveBeenCalled();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(unsafeRaw);
  app.dispose();

  // Unavailable city (no starter saved for 2 Player or missing last-opened custom city for 1 Player).
  const onlyCustomRaw = save([customCity]);
  app = mountApp(root);
  await menuButton(action).click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/no longer available/i);
  expect(app.getView()).toBe('entry');
  expect(mountMode2).not.toHaveBeenCalled();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(onlyCustomRaw);
  app.dispose();
});

test.each(['cancel car selection', 'leave the race'] as const)('returning from %s restores the menu and initiating focus even if the course became unavailable', { tags: ['gameplay-circuit'], timeout: 20_000 }, async (exitAction) => {
  const initialSave = save([editedStarter, customCity]);
  app = mountApp(root);
  await menuButton('1 Player').click();
  await expect.element(startButton()).toBeVisible();
  if (exitAction === 'leave the race') await startFromGarage();

  // Delete the starter city while away so the course is unavailable on return.
  const withoutStarter = save([customCity]);
  await leaveButton().click();
  await expect.element(menuButton('1 Player')).toBeVisible();
  await expect.element(menuButton('1 Player')).toHaveFocus();
  expect(app.getView()).toBe('entry');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(withoutStarter);
  expect(withoutStarter).not.toBe(initialSave);
});

test('Playground opens Airfield Garage past unready saves, guards held Enter, and restores return focus', { tags: ['gameplay-driving'], timeout: 35_000 }, async () => {
  const unreadyStarter: CityDefinition = {
    ...editedStarter,
    markers: { ...editedStarter.markers, startFinish: null, repairSlots: [] },
  };
  const saved = save([unreadyStarter]);
  localStorage.setItem(starterBestKey, JSON.stringify(14.5));
  app = mountApp(root);
  const playground = menuButton('Playground');
  const opener = page.getByRole('button', { name: 'Open Paper Cars menu', exact: true });
  const garageHeading = page.getByRole('heading', { name: 'Choose your car', exact: true });
  const sports = page.getByRole('radio', { name: 'Sports Car', exact: true });
  const truck = page.getByRole('radio', { name: 'Truck', exact: true });
  const jeep = page.getByRole('radio', { name: 'Jeep', exact: true });
  await expect.element(playground).toBeVisible();
  (menuButton('Track Builder').element() as HTMLElement).focus();
  await userEvent.keyboard('{Tab}');
  await expect.element(playground).toHaveFocus();
  expect(getComputedStyle(playground.element()).outlineStyle).not.toBe('none');

  // The launch handler reaches the pending import before this click listener runs.
  playground.element().addEventListener('click', () => activate(opener), { once: true });
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(garageHeading).toHaveFocus();
  await expect.element(sports).toBeChecked();
  await userEvent.keyboard('{Tab}{ArrowRight}');
  await expect.element(truck).toBeChecked();
  await expect.element(truck).toHaveFocus();
  expect(getComputedStyle(truck.element().nextElementSibling!).outlineStyle).not.toBe('none');

  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  (cancel.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(playground).toHaveFocus();
  await expect.element(opener).toBeEnabled();
  await expect.element(opener).toHaveAttribute('aria-expanded', 'false');
  expect(app.getMode2?.() ?? null).toBeNull();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);

  await userEvent.keyboard('{Enter}');
  await expect.element(sports).toBeChecked();
  await userEvent.keyboard('{Tab}{ArrowLeft}');
  await expect.element(jeep).toBeChecked();
  await userEvent.keyboard('{Tab}');
  const start = page.getByRole('button', { name: 'Start Free Drive', exact: true });
  await expect.element(start).toHaveFocus();
  expect(getComputedStyle(start.element()).outlineStyle).not.toBe('none');
  await userEvent.keyboard('{Enter>4/}');
  await expect.poll(() => root.querySelector('[data-mode2-state]')?.getAttribute('data-mode2-state'), {
    timeout: 15_000,
  }).toBe('playing');
  expect(app.getView()).toBe('race');
  expect(app.getMode2?.()?.getRaceState().cars[0]).toMatchObject({
    x: 0, z: 3, y: 0, heading: 0, archetype: 'jeep', speed: 0,
  });
  expect(root.querySelector('.mode2__garage')).toBeNull();
  expect(root.querySelector('.mode2__start-cue')).toBeNull();
  expect(root.querySelector('.mode2__clock')).toBeNull();
  expect(root.querySelector('.mode2__objective')).toBeNull();
  expect(root.querySelector('[aria-label="Player 2 view"]')).toBeNull();

  // Held Enter on Leave Free Drive must not immediately relaunch Playground.
  const exit = page.getByRole('button', { name: 'Leave Free Drive', exact: true });
  (exit.element() as HTMLButtonElement).focus();
  await userEvent.keyboard('{Enter>4/}');
  await expect.element(playground).toHaveFocus();
  await expect.element(opener).toBeEnabled();
  await expect.element(opener).toHaveAttribute('aria-expanded', 'false');
  expect(app.getView()).toBe('entry');
  expect(app.getMode2?.() ?? null).toBeNull();
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
  expect(localStorage.getItem(starterBestKey)).toBe(JSON.stringify(14.5));

  // Unready starter remains refused by Time Trial and Split-screen without substitution.
  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/not race-ready.*Repair slot/i);
  expect(app.getView()).toBe('entry');
  expect(localStorage.getItem(CITY_LIBRARY_STORAGE_KEY)).toBe(saved);
});
