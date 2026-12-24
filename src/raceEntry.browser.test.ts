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
  blocks: [4, 5, 6, 7].map((z) => ({ x: 12, z, pieceId: 'grass-road', rotation: 180 })),
  markers: {
    startFinish: { x: 12, z: 6 },
    routeCheckpoints: [{ x: 12, z: 4 }, { x: 12, z: 5 }],
    repairSlots: [{ x: 12, z: 7 }],
  },
};
const customCity = { ...editedStarter, id: 'custom', name: 'Canal Course' };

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

test('1 Player starts a solo Time Trial on the clean starter and returns without creating a save', { tags: ['smoke'], timeout: 20_000 }, async () => {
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

test.each(['1 Player', '2 Player'] as const)('held Enter on Leave race does not relaunch %s', async (name) => {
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

test('1 Player reports unreadable storage without starting a race or writing data', async () => {
  const getItem = vi.fn(() => { throw new Error('Storage access blocked'); });
  const setItem = vi.fn();
  app = mountApp(root, { storage: { getItem, setItem } });

  await menuButton('1 Player').click();
  await expect.element(page.getByRole('alert')).toMatchTextContent(/Storage access blocked/);
  await expect.element(menuButton('2 Player')).toBeEnabled();
  expect(app.getView()).toBe('entry');
  expect(setItem).not.toHaveBeenCalled();
});

test('locks Builder during handoff, rechecks the saved city and restores it on return', { timeout: 20_000 }, async () => {
  await page.viewport(680, 420);
  save([editedStarter, customCity]);
  app = mountApp(root);
  activate(menuButton('Track Builder'));
  activate(page.getByRole('button', { name: 'Saved cities', exact: true }));
  activate(page.getByRole('dialog', { name: 'Saved cities' })
    .getByRole('button', { name: customCity.name, exact: true }));

  const stage = app.getStage()!;
  const workspace = page.getByTestId('city-builder-workspace').element() as HTMLElement;
  const race = page.getByRole('button', { name: 'Race', exact: true });
  const modeChooser = page.getByRole('dialog', { name: 'Choose race mode' });

  activate(page.getByRole('button', { name: 'Repair slot', exact: true }));
  expect(stage.element.dataset.placementMode).toBe('marker');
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

  activate(page.getByRole('button', { name: 'Back to menu', exact: true }));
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

test('decodes a palette thumbnail after moving it from edge contact into view', { timeout: 10_000 }, async () => {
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
