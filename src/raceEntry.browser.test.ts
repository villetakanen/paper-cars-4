import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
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
import { createShellThumbnailRenderer } from './stage/shellPreviews.js';

vi.mock('./mode2/mountMode2.js', { spy: true });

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

function menuButton(name: '1 Player' | '2 Player' | 'Track Builder') {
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

test('1 Player starts a solo Time Trial on the clean starter and returns without creating a save', { tags: ['smoke', 'gameplay-circuit'], timeout: 20_000 }, async () => {
  await page.viewport(720, 440);
  app = mountApp(root);
  expect([...page.getByTestId('entry-actions').element().querySelectorAll('button')])
    .toEqual((['1 Player', '2 Player', 'Track Builder'] as const).map((name) => menuButton(name).element()));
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
