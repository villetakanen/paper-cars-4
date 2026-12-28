// @module-tag design-markers

import assert from 'node:assert/strict';
import type { FrameLocator, Locator, Page, Request } from 'playwright';
import { test } from 'vitest';
import { DEFAULT_MARKER_HUD_CONFIG } from '../../../src/mode2/rallyHud.ts';
import { withStudioPage } from './studioPage.ts';

type FixtureId = 'open' | 'stacked';

type ProbeWindow = Window & {
  __markerLifecycleProbe?: string;
  __markerNode?: Element | null;
  __tiltPermissionCalls?: number;
};

type RequestTracker = {
  waitForIdle(quietMs?: number, timeoutMs?: number): Promise<void>;
  waitIfActive(): Promise<void>;
  dispose(): void;
};

type MarkerPageContext = {
  page: Page;
  open(path: string): Promise<void>;
  waitForIdle(quietMs?: number, timeoutMs?: number): Promise<void>;
  waitIfActive(): Promise<void>;
};

function createRequestTracker(page: Page, baseURL: string): RequestTracker {
  const inFlight = new Set<Request>();
  let requestCount = 0;
  let lastIdleRequestCount = -1;
  let lastSettledAt = Date.now();
  const isSameOrigin = (request: Request) => new URL(request.url()).origin === baseURL;
  const track = (request: Request) => {
    if (!isSameOrigin(request)) return;
    requestCount += 1;
    inFlight.add(request);
  };
  const settle = (request: Request) => {
    if (inFlight.delete(request)) lastSettledAt = Date.now();
  };
  page.on('request', track);
  page.on('requestfinished', settle);
  page.on('requestfailed', settle);

  const waitForIdle = async (quietMs = 800, timeoutMs = 30_000) => {
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    while (Date.now() < deadline) {
      const idleSince = Math.max(startedAt, lastSettledAt);
      if (inFlight.size === 0 && Date.now() - idleSince >= quietMs) {
        lastIdleRequestCount = requestCount;
        return;
      }
      await page.waitForTimeout(50);
    }
    const pending = [...inFlight].map((request) => request.url());
    throw new Error(pending.length
      ? `Timed out waiting for same-origin requests to settle (${pending.join(', ')})`
      : `Timed out waiting for same-origin requests to stay quiet for ${quietMs}ms`);
  };

  const waitIfActive = async () => {
    if (inFlight.size > 0 || requestCount !== lastIdleRequestCount) {
      await waitForIdle();
    }
  };

  const dispose = () => {
    page.off('request', track);
    page.off('requestfinished', settle);
    page.off('requestfailed', settle);
  };

  return { waitForIdle, waitIfActive, dispose };
}

async function withMarkerPage(check: (context: MarkerPageContext) => Promise<void>): Promise<void> {
  await withStudioPage({ width: 1280, height: 800 }, async ({ page, baseURL, open }) => {
    const tracker = createRequestTracker(page, baseURL);
    const trackedOpen = async (path: string) => {
      if (page.url() !== 'about:blank') await tracker.waitIfActive();
      await open(path);
    };
    try {
      await check({
        page,
        open: trackedOpen,
        waitForIdle: tracker.waitForIdle,
        waitIfActive: tracker.waitIfActive,
      });
      await tracker.waitIfActive();
    } finally {
      tracker.dispose();
    }
  });
}

async function waitForChapterInspect(
  course: Locator,
  expectedCity: string,
  expectedFixture: FixtureId,
  waitForIdle: () => Promise<void>,
): Promise<{ frame: FrameLocator; mode2: Locator }> {
  await course.page().locator('marker-course-study[data-course-state="ready"]').waitFor({ timeout: 30_000 });
  await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor();
  const iframe = course.locator('[data-course-frame]');
  assert.equal(await iframe.count(), 1);
  assert.match(await iframe.getAttribute('src') ?? '', new RegExp(`[?&]fixture=${expectedFixture}(?:&|$)`));
  const frame = course.frameLocator('[data-course-frame]');
  const mode2 = frame.locator('.mode2[data-mode2-state="inspect"]');
  await mode2.waitFor({ timeout: 30_000 });
  assert.equal(await mode2.getAttribute('data-city-name'), expectedCity);
  await frame.locator('.mode2__canvas').waitFor({ state: 'visible' });
  await waitForIdle();
  return { frame, mode2 };
}

async function waitForBuilderInFrame(
  course: Locator,
  frame: FrameLocator,
  expectedCity: string,
  waitForIdle: () => Promise<void>,
): Promise<Locator> {
  await course.locator('[data-course-status]').filter({ hasText: 'Builder ready' }).waitFor({ timeout: 30_000 });
  const stage = frame.getByTestId('city-stage');
  await stage.waitFor({ timeout: 30_000 });
  await stage.locator('[data-testid="stage-status"]').waitFor({ state: 'hidden' });
  assert.equal(await frame.getByTestId('city-name').textContent(), expectedCity);
  await waitForIdle();
  return stage;
}

async function waitForStandaloneInspect(
  page: Page,
  expectedCity: string,
  waitForIdle: () => Promise<void>,
): Promise<Locator> {
  const mode2 = page.locator('.mode2[data-mode2-state="inspect"]');
  await mode2.waitFor({ timeout: 30_000 });
  assert.equal(await page.locator('#marker-course-root > *').count(), 1);
  assert.equal(await mode2.getAttribute('data-city-name'), expectedCity);
  await page.locator('.mode2__canvas').waitFor({ state: 'visible' });
  await waitForIdle();
  return mode2;
}

async function parseDistanceFromLocator(distance: Locator): Promise<number> {
  const text = (await distance.textContent()) ?? '';
  const match = text.match(/(\d+)\s*m/);
  assert(match, `Expected numeric metre distance, got "${text}"`);
  return Number(match[1]);
}

async function parseDistanceMetres(frame: FrameLocator): Promise<number> {
  return parseDistanceFromLocator(frame.locator('.mode2__marker-distance'));
}

async function waitForDistanceChange(distance: Locator, before: number, label: string): Promise<number> {
  return distance.evaluate(
    (el, [prev, desc]) => new Promise<number>((resolve, reject) => {
      const deadline = Date.now() + 8_000;
      const check = () => {
        const match = (el.textContent ?? '').match(/(\d+)\s*m/);
        const current = match ? Number(match[1]) : NaN;
        if (Number.isFinite(current) && current !== prev) resolve(current);
        else if (Date.now() > deadline) reject(new Error(`${desc} did not change from ${prev}m`));
        else requestAnimationFrame(check);
      };
      check();
    }),
    [before, label] as const,
  );
}

async function placeOpenRoadCheckpoint(page: Page, frame: FrameLocator, stage: Locator): Promise<void> {
  await frame.getByRole('button', { name: 'Race Markers', exact: true }).click();
  await frame.getByRole('button', { name: 'Route checkpoint', exact: true }).click();
  assert.equal(await stage.getAttribute('data-placement-mode'), 'marker');

  await frame.locator('[data-testid="city-stage"][data-stage-busy="false"]').waitFor();
  const canvas = stage.getByTestId('city-stage-canvas');
  await canvas.scrollIntoViewIfNeeded();
  await canvas.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));

  const canvasBox = await canvas.boundingBox();
  assert(canvasBox && canvasBox.width > 0 && canvasBox.height > 0, 'Stage canvas must have a visible bounding box');

  const startMarker = stage.locator('[data-testid="stage-marker"][data-marker-type="start-finish"]');
  const cp1Marker = stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"][data-checkpoint-order="1"]');
  assert.equal(await startMarker.getAttribute('data-grid-x'), '0');
  assert.equal(await startMarker.getAttribute('data-grid-z'), '0');
  assert.equal(await cp1Marker.getAttribute('data-grid-x'), '0');
  assert.equal(await cp1Marker.getAttribute('data-grid-z'), '-6');

  const readMarkerScreenPos = async (marker: Locator) => {
    const x = Number(await marker.getAttribute('data-screen-x'));
    const y = Number(await marker.getAttribute('data-screen-y'));
    assert(Number.isFinite(x) && Number.isFinite(y), 'Expected finite marker screen coordinates');
    return { x, y };
  };
  const startPos = await readMarkerScreenPos(startMarker);
  const cp1Pos = await readMarkerScreenPos(cp1Marker);

  let placedCell: string | null = null;
  let targetPoint: { x: number; y: number } | null = null;
  for (const dy of [0, 6, 12, -6]) {
    for (const t of [0.5, 0.35, 0.65, 0.25, 0.75]) {
      const localX = cp1Pos.x + (startPos.x - cp1Pos.x) * t;
      const localY = cp1Pos.y + (startPos.y - cp1Pos.y) * t + dy;
      if (localX <= 0 || localX >= canvasBox.width || localY <= 0 || localY >= canvasBox.height) continue;
      const pageX = canvasBox.x + localX;
      const pageY = canvasBox.y + localY;
      await page.mouse.move(pageX, pageY);
      const status = await stage.getAttribute('data-target-status');
      const cell = await stage.getAttribute('data-hovered-cell');
      if (status === 'free' && cell && /^0,-[1-5]$/.test(cell)) {
        placedCell = cell;
        targetPoint = { x: pageX, y: pageY };
        break;
      }
    }
    if (targetPoint) break;
  }
  assert(targetPoint && placedCell, 'Could not find an eligible unmarked Open road deck between CP1 and Start / Finish');

  await page.mouse.click(targetPoint.x, targetPoint.y);
  const cp2Marker = stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"][data-checkpoint-order="2"]');
  await cp2Marker.waitFor();
  assert.equal(`${await cp2Marker.getAttribute('data-grid-x')},${await cp2Marker.getAttribute('data-grid-z')}`, placedCell);
  assert.equal(await stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"]').count(), 2);
  assert.match(await stage.getByTestId('stage-legend').textContent() ?? '', /Route Checkpoints \(2 in order, any route\)/);
}

test('auto-loads live production Inspect without Garage, suppresses prose, styles dynamic chips, supports markers/views/occlusion/states, and stays responsive', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');

    // Workbench isolates itself and omits legacy studies, chapter summary, guide, footer, and article prose.
    assert.match(await course.getAttribute('class') ?? '', /\bstudio-study\b/);
    assert.equal(await page.locator('marker-arch-study').count(), 0);
    assert.equal(await page.locator('marker-proposal-study').count(), 0);
    assert.equal(await page.locator('.studio-article__heading > div').count(), 0);
    assert.equal(await page.locator('.marker-workbench__guide').count(), 0);
    assert.equal(await page.locator('article h2').filter({ hasText: /^(Fixtures|Source)$/ }).count(), 0);
    assert.equal(await page.locator('footer').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Open Studio menu', exact: true }).isVisible(), true);

    // Enters live production Inspect directly without clicking through Garage.
    const { frame, mode2 } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);
    assert.equal(await frame.locator('.mode2__garage').count(), 0);
    assert.equal(await course.getAttribute('data-course-mode'), 'inspect');

    // Unrelated race HUD chrome is hidden in Inspect while the projected cue stays visible.
    for (const selector of [
      '.mode2__hud-top',
      '.mode2__controls',
      '.mode2__start-cue',
      '.mode2__race-leave',
      '.mode2__sound',
      '.mode2__leave',
    ]) {
      const hiddenDisplays = await frame.locator(selector).evaluateAll(
        (els) => els.map((el) => getComputedStyle(el).display),
      );
      assert(hiddenDisplays.every((display) => display === 'none'), `Expected ${selector} hidden in Inspect, got ${JSON.stringify(hiddenDisplays)}`);
    }

    // Keyboard focus on workbench controls resolves --ui-feedback outline.
    const resetButton = course.getByRole('button', { name: 'Reset course' });
    await resetButton.focus();
    const focusStyle = await resetButton.evaluate((el) => {
      const style = getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
    });
    assert.deepEqual(focusStyle, { outlineStyle: 'solid', outlineColor: 'rgb(252, 186, 3)' });

    // Dynamically created target chips match static view button styling and selected contrast.
    const cp1Chip = course.getByRole('button', { name: 'CP 01', exact: true });
    const startChip = course.getByRole('button', { name: 'Start / Finish', exact: true });
    const chaseChip = course.getByRole('button', { name: 'Chase', exact: true });
    const readChipStyle = (loc: Locator) => loc.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        appearance: style.appearance,
        backgroundColor: style.backgroundColor,
        color: style.color,
        minHeight: style.minHeight,
      };
    });
    assert.deepEqual(await readChipStyle(cp1Chip), await readChipStyle(chaseChip));
    const unselectedStartStyle = await readChipStyle(startChip);
    assert.notEqual(unselectedStartStyle.backgroundColor, (await readChipStyle(cp1Chip)).backgroundColor);

    // CP 01 starts active with projected beam, label, number, and distance.
    const beam = frame.locator('.mode2__marker-beam');
    const label = frame.locator('.mode2__marker-label');
    const markerNumber = frame.locator('.mode2__marker-number');
    const markerDistance = frame.locator('.mode2__marker-distance');
    assert.equal(await beam.isVisible(), true);
    assert.equal(await label.isVisible(), true);
    assert.equal(await markerDistance.isVisible(), true);
    assert.equal(await markerNumber.textContent(), '01');

    // Active / Inactive state toggles the real projected HUD cue.
    await course.getByRole('button', { name: 'Inactive', exact: true }).click();
    await beam.waitFor({ state: 'hidden' });
    await label.waitFor({ state: 'hidden' });
    await course.locator('[data-cue-state="inactive"][aria-pressed="true"]').waitFor();
    await course.getByRole('button', { name: 'Active', exact: true }).click();
    await beam.waitFor({ state: 'visible' });
    await label.waitFor({ state: 'visible' });
    await course.locator('[data-cue-state="active"][aria-pressed="true"]').waitFor();

    // Camera views update live framing while keeping the car-relative distance from Chase.
    const chaseDist = await parseDistanceMetres(frame);
    await course.getByRole('button', { name: 'Near', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="near"]').waitFor();
    await course.locator('[data-inspect-view="near"][aria-pressed="true"]').waitFor();
    const nearDist = await parseDistanceMetres(frame);
    assert.equal(nearDist, chaseDist, `Expected Near distance (${nearDist}m) to equal Chase (${chaseDist}m)`);
    await course.getByRole('button', { name: 'Far', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="far"]').waitFor();
    await course.locator('[data-inspect-view="far"][aria-pressed="true"]').waitFor();
    const farDist = await parseDistanceMetres(frame);
    assert.equal(farDist, chaseDist, `Expected Far distance (${farDist}m) to equal Chase (${chaseDist}m)`);

    await course.getByRole('button', { name: 'Side', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="side"]').waitFor();
    await course.locator('[data-inspect-view="side"][aria-pressed="true"]').waitFor();
    const sideDist = await parseDistanceMetres(frame);
    assert.equal(sideDist, chaseDist, `Expected Side distance (${sideDist}m) to equal Chase (${chaseDist}m)`);
    await chaseChip.click();
    await frame.locator('.mode2[data-inspect-view="chase"]').waitFor();
    await course.locator('[data-inspect-view="chase"][aria-pressed="true"]').waitFor();

    // Genuine building occlusion hides the physical marker while keeping projected HUD visible.
    await course.getByRole('button', { name: 'Occluded', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="occluded"][data-inspect-occluded="true"]').waitFor();
    await course.locator('[data-occlusion-note][data-occluded="true"]').waitFor({ state: 'visible' });
    assert.equal(await beam.isVisible(), true);
    assert.equal(await label.isVisible(), true);
    const occludedDist = await parseDistanceMetres(frame);
    assert.equal(occludedDist, chaseDist, `Expected Occluded distance (${occludedDist}m) to equal Chase (${chaseDist}m)`);

    // Keyboard activation of a dynamic target chip preserves focus and visible focus ring.
    await startChip.focus();
    await page.keyboard.press('Enter');
    await frame.locator('.mode2[data-inspect-target="start-finish"]').waitFor();
    await course.locator('[data-marker-type="start-finish"][aria-pressed="true"]').waitFor();
    const retainedStartFocus = await startChip.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        focused: document.activeElement === el,
        outlineStyle: style.outlineStyle,
        outlineColor: style.outlineColor,
      };
    });
    assert.deepEqual(retainedStartFocus, {
      focused: true,
      outlineStyle: 'solid',
      outlineColor: 'rgb(252, 186, 3)',
    });
    await chaseChip.click();
    await frame.locator('.mode2[data-inspect-view="chase"]').waitFor();
    await course.locator('[data-inspect-view="chase"][aria-pressed="true"]').waitFor();
    assert.equal(await markerNumber.textContent(), 'FINISH');
    assert.equal(await label.getAttribute('data-target'), 'start-finish');

    await course.getByRole('button', { name: 'Repair', exact: true }).click();
    await frame.locator('.mode2[data-inspect-target="repair-slot-1"]').waitFor();
    await course.locator('[data-cue-state="active"]:disabled').waitFor();
    await beam.waitFor({ state: 'hidden' });
    assert.equal(await mode2.isVisible(), true);

    // Mobile viewport keeps the live canvas visible without horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await frame.locator('.mode2__canvas').isVisible(), true);
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    assert.equal(hasOverflow, false, 'Workbench should not overflow horizontally at 390px');
  }));

test('tunes projected HUD live across Inspect, Drive, and Split-screen, copies reusable config fallback, and resets defaults', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const { frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);

    const beam = frame.locator('.mode2__marker-beam');
    const number = frame.locator('.mode2__marker-number');
    const distance = frame.locator('.mode2__marker-distance');
    const panel = frame.locator('.mode2__panel').first();
    const colorPicker = course.getByLabel('Jade colour');
    const colorOutput = course.locator('[data-tune-value="jadeColor"]');

    const readHudStyles = async (target: Locator) => target.evaluate((el) => {
      const b = el.querySelector('.mode2__marker-beam')!;
      const n = el.querySelector('.mode2__marker-number')!;
      const d = el.querySelector('.mode2__marker-distance')!;
      return {
        inlineWidth: (el as HTMLElement).style.getPropertyValue('--marker-beam-width'),
        inlineOpacity: (el as HTMLElement).style.getPropertyValue('--marker-beam-opacity'),
        inlineColor: (el as HTMLElement).style.getPropertyValue('--marker-color'),
        opacity: getComputedStyle(b).opacity,
        width: getComputedStyle(b).width,
        color: getComputedStyle(b).backgroundColor,
        labelSize: getComputedStyle(n).fontSize,
        distanceSize: getComputedStyle(d).fontSize,
        distanceDisplay: getComputedStyle(d).display,
      };
    });

    // DEFAULT_MARKER_HUD_CONFIG is always applied as the single source of truth.
    assert.equal(DEFAULT_MARKER_HUD_CONFIG.jadeColor, 'var(--ui-brand)');
    assert.equal(await colorPicker.inputValue(), '#00d69b');
    assert.equal(await colorOutput.textContent(), DEFAULT_MARKER_HUD_CONFIG.jadeColor);
    const defaultStyles = await readHudStyles(panel);
    assert.equal(defaultStyles.inlineWidth, DEFAULT_MARKER_HUD_CONFIG.beamWidth);
    assert.equal(defaultStyles.inlineOpacity, String(DEFAULT_MARKER_HUD_CONFIG.beamOpacity));
    assert.equal(defaultStyles.inlineColor, DEFAULT_MARKER_HUD_CONFIG.jadeColor);
    assert.equal(defaultStyles.opacity, String(DEFAULT_MARKER_HUD_CONFIG.beamOpacity));
    assert.equal(defaultStyles.color, 'rgb(0, 214, 155)');
    assert.equal(await panel.getAttribute('data-marker-distance'), null);
    assert.notEqual(defaultStyles.distanceDisplay, 'none');

    // Tune every projected HUD parameter and verify immediate visual application.
    await course.getByLabel('Beam opacity').fill('0.9');
    await course.getByLabel('Beam width').fill('128');
    await colorPicker.fill('#ff5500');
    await course.getByLabel('Label size').fill('48');
    await course.getByLabel('Distance size').fill('20');
    await course.getByLabel('Show distance').uncheck();

    await frame.locator('.mode2__panel[data-marker-distance="hidden"]').first().waitFor();
    assert.equal(await colorOutput.textContent(), '#ff5500');
    const readComputed = async (target: Locator) => {
      const styles = await readHudStyles(target);
      return {
        opacity: styles.opacity,
        width: styles.width,
        color: styles.color,
        labelSize: styles.labelSize,
        distanceSize: styles.distanceSize,
        distanceDisplay: styles.distanceDisplay,
      };
    };
    const expectedTuned = {
      opacity: '0.9',
      width: '128px',
      color: 'rgb(255, 85, 0)',
      labelSize: '48px',
      distanceSize: '20px',
      distanceDisplay: 'none',
    };
    assert.deepEqual(await readComputed(panel), expectedTuned);

    // Tuning survives switching camera views, Drive, and Split-screen (both panes).
    await course.getByRole('button', { name: 'Far', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="far"]').waitFor();
    assert.deepEqual(await readComputed(panel), expectedTuned);

    await course.getByRole('button', { name: 'Drive', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.deepEqual(await readComputed(panel), expectedTuned);

    await course.getByRole('button', { name: 'Split-screen', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Split-screen ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__panel').count(), 2);
    assert.deepEqual(await readComputed(frame.locator('.mode2__panel').nth(0)), expectedTuned);
    assert.deepEqual(await readComputed(frame.locator('.mode2__panel').nth(1)), expectedTuned);

    // Returning from Split-screen to Inspect remounts solo Inspect and keeps tuning.
    await course.getByRole('button', { name: 'Inspect', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__panel').count(), 1);
    assert.deepEqual(await readComputed(frame.locator('.mode2__panel').first()), expectedTuned);

    // Force clipboard failure to exercise the selectable reusable config fallback.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('Clipboard unavailable')) },
      });
    });
    await course.getByRole('button', { name: 'Copy config' }).click();
    const fallback = course.locator('[data-config-fallback]');
    await fallback.waitFor({ state: 'visible' });
    const parsed = JSON.parse(await fallback.inputValue()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), Object.keys(DEFAULT_MARKER_HUD_CONFIG).sort());
    assert.equal(parsed.beamOpacity, 0.9);
    assert.equal(parsed.beamWidth, '128px');
    assert.equal(parsed.jadeColor, '#ff5500');
    assert.equal(parsed.labelFontSize, '48px');
    assert.equal(parsed.distanceFontSize, '20px');
    assert.equal(parsed.distanceVisible, false);

    // Reset defaults restores the exact initial computed and applied DEFAULT_MARKER_HUD_CONFIG styles.
    await course.getByRole('button', { name: 'Reset defaults' }).click();
    await fallback.waitFor({ state: 'hidden' });
    await course.locator('[data-course-status]').filter({ hasText: 'Defaults restored' }).waitFor();
    await frame.locator('.mode2__panel:not([data-marker-distance])').first().waitFor();
    assert.equal(await colorPicker.inputValue(), '#00d69b');
    assert.equal(await colorOutput.textContent(), DEFAULT_MARKER_HUD_CONFIG.jadeColor);
    const resetStyles = await readHudStyles(frame.locator('.mode2__panel').first());
    assert.deepEqual(resetStyles, defaultStyles);
    assert.equal(await beam.first().isVisible(), true);
    assert.equal(await number.first().isVisible(), true);
    assert.equal(await distance.first().isVisible(), true);
  }));

test('edits Open road in real Builder, drives with keyboard in Drive and Split-screen, restores driving focus after tuning without trapping keyboard access, isolates storage, and resets', { timeout: 120_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const resetButton = course.getByRole('button', { name: 'Reset course' });
    let { frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);

    // Seed sentinels so memory-only isolation is proven against existing browser storage.
    const storageBefore = await page.evaluate(() => {
      localStorage.setItem('paper-cars-4.saved-cities', '{"sentinel":"keep"}');
      return {
        local: JSON.stringify(localStorage),
        session: JSON.stringify(sessionStorage),
      };
    });
    const assertStorageUnchanged = async (context: string) => {
      const storageNow = await page.evaluate(() => ({
        local: JSON.stringify(localStorage),
        session: JSON.stringify(sessionStorage),
      }));
      assert.deepEqual(storageNow, storageBefore, context);
    };

    // Open real City Builder and place a real second checkpoint.
    await course.getByRole('button', { name: 'Build', exact: true }).click();
    const stage = await waitForBuilderInFrame(course, frame, 'Open road', waitForIdle);
    assert.equal(await stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"]').count(), 1);
    await placeOpenRoadCheckpoint(page, frame, stage);
    await assertStorageUnchanged('Placing a checkpoint must not modify saved browser storage');

    // Return to Inspect and verify the newly authored CP 02 appears immediately.
    await waitIfActive();
    await course.getByRole('button', { name: 'Inspect', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
    await course.getByRole('button', { name: 'CP 02', exact: true }).waitFor({ state: 'visible' });

    // Switch to Drive and drive forward with real keyboard input after countdown.
    await course.getByRole('button', { name: 'Drive', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__next').textContent(), 'Next: checkpoint 1 of 2');
    assert.equal(await frame.locator('.mode2__count').textContent(), '0 / 2');

    await frame.locator('.mode2[data-mode2-state="playing"]').waitFor({ timeout: 15_000 });
    const startDist = await parseDistanceMetres(frame);
    const iframeEl = course.locator('[data-course-frame]');
    await iframeEl.focus();
    await frame.locator('.mode2__field').focus();
    await page.keyboard.down('KeyW');
    try {
      await waitForDistanceChange(
        frame.locator('.mode2__marker-distance'),
        startDist,
        'Car distance under held KeyW',
      );
    } finally {
      await page.keyboard.up('KeyW');
    }
    await assertStorageUnchanged('Driving must not modify saved browser storage');

    // Keyboard adjustment in tuning panel keeps focus without trapping; Escape and pointer toggles return focus to driving.
    const opacityInput = course.getByLabel('Beam opacity');
    await opacityInput.focus();
    const opacityBefore = Number(await opacityInput.inputValue());
    await page.keyboard.press('ArrowRight');
    assert(Number(await opacityInput.inputValue()) > opacityBefore, 'Expected ArrowRight to adjust opacity');
    assert.equal(await opacityInput.evaluate((el) => document.activeElement === el), true, 'Keyboard tuning must not steal focus mid-adjustment');
    await page.keyboard.press('Escape');
    assert.equal(await iframeEl.evaluate((el) => document.activeElement === el), true, 'Escape from tuning should return focus to the driving frame');

    await course.getByLabel('Show distance').click();
    assert.equal(await iframeEl.evaluate((el) => document.activeElement === el), true, 'Pointer tuning toggle should return focus to the driving frame');
    await course.getByLabel('Show distance').click();
    await course.getByRole('button', { name: 'Reset defaults' }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Defaults restored' }).waitFor();

    // Switch to Split-screen, verify both real panes reflect the edited 2-checkpoint course, and drive both players.
    await course.getByRole('button', { name: 'Split-screen', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Split-screen ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__panel').count(), 2);
    assert.equal(await frame.locator('.mode2__count').nth(0).textContent(), '0 / 2');
    assert.equal(await frame.locator('.mode2__count').nth(1).textContent(), '0 / 2');
    await frame.locator('.mode2[data-mode2-state="playing"]').waitFor({ timeout: 15_000 });
    const p1Distance = frame.locator('.mode2__panel[data-player="1"] .mode2__marker-distance');
    const p2Distance = frame.locator('.mode2__panel[data-player="2"] .mode2__marker-distance');
    await p1Distance.waitFor({ state: 'visible' });
    await p2Distance.waitFor({ state: 'visible' });
    const p1StartDist = await parseDistanceFromLocator(p1Distance);
    await iframeEl.focus();
    await frame.locator('.mode2__field').focus();
    await page.keyboard.down('KeyW');
    try {
      await waitForDistanceChange(p1Distance, p1StartDist, 'Player 1 distance under held KeyW');
    } finally {
      await page.keyboard.up('KeyW');
    }
    const p2StartDist = await parseDistanceFromLocator(p2Distance);
    await page.keyboard.down('ArrowUp');
    try {
      await waitForDistanceChange(p2Distance, p2StartDist, 'Player 2 distance under held ArrowUp');
    } finally {
      await page.keyboard.up('ArrowUp');
    }
    await assertStorageUnchanged('Split-screen must not modify saved browser storage');

    // Reset course restores the original 1-checkpoint Open road fixture in live Inspect.
    await waitIfActive();
    await resetButton.click();
    ({ frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle));
    assert.equal(await course.getByRole('button', { name: 'CP 01', exact: true }).isVisible(), true);
    assert.equal(await course.getByRole('button', { name: 'CP 02', exact: true }).count(), 0);
    await assertStorageUnchanged('Resetting the course must not modify saved browser storage');
  }));

test('uses touch without tilt prompt on coarse pointers, accelerates with touch Gas, and disposes controls on return to Inspect', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle }) => {
    await page.addInitScript(() => {
      const origMatchMedia = window.matchMedia.bind(window);
      const probe = window as ProbeWindow;
      probe.__tiltPermissionCalls = 0;
      const doe = (window as Window & { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
      if (doe) {
        Object.defineProperty(doe, 'requestPermission', {
          configurable: true,
          value: () => {
            probe.__tiltPermissionCalls = (probe.__tiltPermissionCalls ?? 0) + 1;
            return Promise.resolve('granted');
          },
        });
      }
      window.matchMedia = (query: string) => {
        if (query === '(pointer: coarse)') {
          return {
            matches: true,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          } as MediaQueryList;
        }
        return origMatchMedia(query);
      };
    });

    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const { frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);
    assert.equal(await frame.locator('.mode2__mobile').count(), 0);

    await course.getByRole('button', { name: 'Drive', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    await frame.locator('.mode2__mobile[data-controls="touch"]').waitFor({ state: 'visible' });
    const tiltCalls = await frame.locator('.mode2').evaluate(() => (window as ProbeWindow).__tiltPermissionCalls ?? 0);
    assert.equal(tiltCalls, 0, 'Coarse-pointer workbench must not request tilt permission');

    await frame.locator('.mode2[data-mode2-state="playing"]').waitFor({ timeout: 15_000 });
    const gasButton = frame.locator('.mode2__mobile-button--gas');
    await frame.locator('.mode2__mobile-button--gas:enabled').waitFor();
    await gasButton.scrollIntoViewIfNeeded();
    const touchDistance = frame.locator('.mode2__marker-distance');
    await touchDistance.waitFor({ state: 'visible' });
    const touchStartDist = await parseDistanceFromLocator(touchDistance);
    const gasBox = await gasButton.boundingBox();
    assert(gasBox && gasBox.width > 0 && gasBox.height > 0, 'Touch Gas button must have a visible bounding box');
    const touchX = Math.round(gasBox.x + gasBox.width / 2);
    const touchY = Math.round(gasBox.y + gasBox.height / 2);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await gasButton.evaluate((el) => {
        const target = el as HTMLElement & { __lastPointerType?: string };
        target.__lastPointerType = undefined;
        target.addEventListener('pointerdown', (event) => {
          target.__lastPointerType = event.pointerType;
        }, { once: true });
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: touchX, y: touchY, id: 1 }],
      });
      try {
        await frame.locator('.mode2__mobile-button--gas[data-held]').waitFor();
        const pointerType = await gasButton.evaluate(
          (el) => (el as HTMLElement & { __lastPointerType?: string }).__lastPointerType,
        );
        assert.equal(pointerType, 'touch', 'Expected Gas button to receive genuine touch pointer input');
        await waitForDistanceChange(touchDistance, touchStartDist, 'Car distance under held touch Gas');
      } finally {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
      }
      await frame.locator('.mode2__mobile-button--gas:not([data-held])').waitFor();
    } finally {
      await cdp.detach().catch(() => {});
    }

    await course.getByRole('button', { name: 'Inspect', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__mobile').count(), 0, 'Returning to Inspect must dispose touch controls');
  }));

test('disables mode buttons during transitions and settles rapid Split-screen → Drive → Inspect without a detached race', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const { frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);

    // Switching from Inspect to Split-screen disables mode buttons synchronously until ready.
    const disabledDuringSwitch = await course.evaluate((el) => {
      const split = el.querySelector<HTMLButtonElement>('[data-workbench-mode="split-screen"]');
      if (!split) return null;
      split.click();
      return [...el.querySelectorAll<HTMLButtonElement>('[data-workbench-mode]')].every((btn) => btn.disabled);
    });
    assert.equal(disabledDuringSwitch, true, 'Mode buttons must stay disabled while a mode transition is in flight');
    await course.locator('[data-course-status]').filter({ hasText: 'Split-screen ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__panel').count(), 2);
    const enabledAfterSwitch = await course.evaluate(
      (el) => [...el.querySelectorAll<HTMLButtonElement>('[data-workbench-mode]')].every((btn) => !btn.disabled),
    );
    assert.equal(enabledAfterSwitch, true, 'Mode buttons must re-enable after Split-screen settles');

    // Trigger overlapping Drive → Inspect messages directly so Inspect arrives while Drive is mounting.
    await course.locator('[data-course-frame]').evaluate(async (el) => {
      const win = (el as HTMLIFrameElement).contentWindow;
      if (!win) throw new Error('Missing course frame window');
      win.postMessage({ type: 'marker-course-set-mode', mode: 'drive' }, location.origin);
      await new Promise((resolve) => setTimeout(resolve, 10));
      win.postMessage({ type: 'marker-course-set-mode', mode: 'inspect' }, location.origin);
    });

    await page.waitForFunction(() => {
      const el = document.querySelector('marker-course-study');
      return el?.getAttribute('data-course-mode') === 'inspect'
        && el.querySelector('[data-course-status]')?.textContent?.trim() === 'Inspect ready';
    }, undefined, { timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2__panel').count(), 1);

    // Let several animation frames pass and confirm no pending Drive mount starts a countdown or race loop.
    await page.waitForTimeout(300);
    assert.equal(await course.getAttribute('data-course-mode'), 'inspect');
    assert.equal(await frame.locator('.mode2').getAttribute('data-mode2-state'), 'inspect');
    const cueDisplay = await frame.locator('.mode2__start-cue').evaluate((el) => getComputedStyle(el).display);
    assert.equal(cueDisplay, 'none', 'Start cue must stay hidden in Inspect after overlapping mode switches');
  }));

test('supports chapter fixture links, direct stacked URL, fallback, URL preservation, Back, and persisted restoration', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/racing/markers/?fixture=stacked');
    const course = page.locator('marker-course-study');
    const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));

    const openLink = page.getByRole('link', { name: 'Open road', exact: true });
    const stackedLink = page.getByRole('link', { name: 'Stacked bridge', exact: true });
    assert.equal(await openLink.isVisible(), true);
    assert.equal(await stackedLink.isVisible(), true);
    assert.equal(await openLink.getAttribute('href'), '/studio/racing/markers/?fixture=open');
    assert.equal(await stackedLink.getAttribute('href'), '/studio/racing/markers/?fixture=stacked');
    assert.equal(await stackedLink.getAttribute('aria-current'), 'true');

    // Stacked bridge exposes both overlapping checkpoint elevations.
    let { frame } = await waitForChapterInspect(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);
    assert.equal(await course.getByRole('button', { name: 'CP 03 · e7', exact: true }).isVisible(), true);
    assert.equal(await course.getByRole('button', { name: 'CP 04 · e3', exact: true }).isVisible(), true);
    await course.getByRole('button', { name: 'CP 04 · e3', exact: true }).click();
    await frame.locator('.mode2[data-inspect-target="route-checkpoint-4"]').waitFor();
    await course.locator('[data-marker-type="route-checkpoint"][data-marker-index="4"][aria-pressed="true"]').waitFor();
    await course.getByRole('button', { name: 'Side', exact: true }).click();
    await frame.locator('.mode2[data-inspect-view="side"]').waitFor();
    await course.locator('[data-inspect-view="side"][aria-pressed="true"]').waitFor();

    // Following a visible fixture link updates the URL and Back restores Stacked bridge.
    await waitIfActive();
    await openLink.click();
    await page.waitForURL((url) => url.pathname === '/studio/racing/markers/' && url.searchParams.get('fixture') === 'open');
    await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);

    await waitIfActive();
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/studio/racing/markers/' && url.searchParams.get('fixture') === 'stacked');
    await waitForChapterInspect(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);

    // Invalid fixture falls back to Open road; switching preserves unrelated query params and hash.
    await open('/studio/racing/markers/?fixture=invalid&keep=1#fixtures');
    await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);
    let currentUrl = new URL(page.url());
    assert.equal(currentUrl.searchParams.get('fixture'), 'invalid');
    assert.equal(currentUrl.searchParams.get('keep'), '1');
    assert.equal(currentUrl.hash, '#fixtures');

    await waitIfActive();
    await stackedLink.click();
    await waitForChapterInspect(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);
    currentUrl = new URL(page.url());
    assert.equal(currentUrl.searchParams.get('fixture'), 'stacked');
    assert.equal(currentUrl.searchParams.get('keep'), '1');
    assert.equal(currentUrl.hash, '#fixtures');

    // Explicit persisted pagehide/pageshow restoration without reload restores one live Inspect iframe.
    await waitIfActive();
    await page.evaluate(() => {
      (window as ProbeWindow).__markerLifecycleProbe = 'same-document';
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    assert.equal(await course.locator('[data-course-frame]').count(), 0);
    assert.match(await course.locator('[data-course-status]').textContent() ?? '', /Course editor paused\./);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    assert.equal(await course.locator('[data-course-frame]').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    ({ frame } = await waitForChapterInspect(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle));
    assert.equal(await page.evaluate(() => (window as ProbeWindow).__markerLifecycleProbe), 'same-document');

    const keptSameFrame = await page.evaluate(() => {
      const probe = window as ProbeWindow;
      const before = document.querySelector('[data-course-frame]');
      probe.__markerNode = before;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const after = document.querySelector('[data-course-frame]');
      return after !== null && after === before && after.isConnected;
    });
    assert.equal(keptSameFrame, true);
    assert.equal(await course.locator('[data-course-frame]').count(), 1);
    assert.equal(await frame.locator('.mode2[data-mode2-state="inspect"]').count(), 1);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, 'Course edits must not touch the player library');
  }));

test('supports standalone course direct URLs, fallback, Back, and persisted restoration', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/_marker-course/?fixture=invalid');
    const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));
    await waitForStandaloneInspect(page, 'Open road', waitForIdle);

    await open('/studio/_marker-course/?fixture=stacked');
    await waitForStandaloneInspect(page, 'Paper Harbor · Stacked bridge', waitForIdle);

    await waitIfActive();
    await page.evaluate(() => {
      const probe = window as ProbeWindow;
      probe.__markerLifecycleProbe = 'same-document';
      probe.__markerNode = document.querySelector('.mode2');
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    assert.equal(await page.locator('#marker-course-root > *').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    assert.equal(await page.locator('.mode2').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await waitForStandaloneInspect(page, 'Paper Harbor · Stacked bridge', waitForIdle);
    const restoredState = await page.evaluate(() => {
      const probe = window as ProbeWindow;
      return {
        probe: probe.__markerLifecycleProbe,
        oldDisconnected: probe.__markerNode?.isConnected === false,
      };
    });
    assert.deepEqual(restoredState, { probe: 'same-document', oldDisconnected: true });

    const keptSameNode = await page.evaluate(() => {
      const probe = window as ProbeWindow;
      const before = document.querySelector('.mode2');
      probe.__markerNode = before;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const after = document.querySelector('.mode2');
      return after !== null && after === before && after.isConnected;
    });
    assert.equal(keptSameNode, true);
    assert.equal(await page.locator('#marker-course-root > *').count(), 1);

    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/studio/_marker-course/' && url.searchParams.get('fixture') === 'invalid');
    await waitForStandaloneInspect(page, 'Open road', waitForIdle);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, 'Course edits must not touch the player library');
  }));

test('disposes a ready standalone course and its window listeners when its root is removed', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    type TrackedListener = {
      type: string;
      listener: EventListenerOrEventListenerObject;
      capture: boolean;
      signal?: AbortSignal;
      removed: boolean;
    };
    type ListenerProbeWindow = ProbeWindow & {
      __markerTrackedListeners?: TrackedListener[];
    };

    await page.addInitScript(() => {
      const tracked: TrackedListener[] = [];
      const origAdd = window.addEventListener.bind(window);
      const origRemove = window.removeEventListener.bind(window);
      const captureOf = (options?: boolean | AddEventListenerOptions | EventListenerOptions) =>
        typeof options === 'boolean' ? options : Boolean(options?.capture);

      window.addEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (!listener) return;
        const capture = captureOf(options);
        const duplicate = tracked.some(
          (item) => !item.removed && !item.signal?.aborted
            && item.type === type && item.listener === listener && item.capture === capture,
        );
        if (!duplicate) {
          const signal = typeof options === 'object' && options !== null ? options.signal : undefined;
          tracked.push({ type, listener, capture, signal, removed: false });
        }
        return origAdd(type, listener, options);
      }) as typeof window.addEventListener;

      window.removeEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (!listener) return;
        const capture = captureOf(options);
        const entry = tracked.find(
          (item) => !item.removed && !item.signal?.aborted
            && item.type === type && item.listener === listener && item.capture === capture,
        );
        if (entry) entry.removed = true;
        return origRemove(type, listener, options);
      }) as typeof window.removeEventListener;

      (window as ListenerProbeWindow).__markerTrackedListeners = tracked;
    });

    await open('/studio/_marker-course/?fixture=open');
    await waitForStandaloneInspect(page, 'Open road', waitForIdle);

    const countActive = () => page.evaluate(() => {
      const tracked = (window as ListenerProbeWindow).__markerTrackedListeners ?? [];
      const active = (type: string) => tracked.filter(
        (item) => item.type === type && !item.removed && !item.signal?.aborted,
      ).length;
      return {
        dispose: active('marker-course-dispose'),
        pagehide: active('pagehide'),
        pageshow: active('pageshow'),
        message: active('message'),
        keydown: active('keydown'),
      };
    });

    const beforeRemoval = await countActive();
    assert.equal(beforeRemoval.dispose, 1);
    assert.equal(beforeRemoval.pagehide, 1);
    assert.equal(beforeRemoval.pageshow, 1);
    assert.equal(beforeRemoval.message, 1);
    assert(beforeRemoval.keydown >= 1, 'Expected active Mode 2 keydown listener before removal');

    await waitIfActive();
    await page.evaluate(() => {
      const root = document.querySelector('#marker-course-root');
      (window as ProbeWindow).__markerNode = root;
      root?.remove();
    });

    await page.waitForFunction((keydownBefore: number) => {
      const detachedRoot = (window as ProbeWindow).__markerNode;
      const tracked = (window as ListenerProbeWindow).__markerTrackedListeners ?? [];
      const active = (type: string) => tracked.filter(
        (item) => item.type === type && !item.removed && !item.signal?.aborted,
      ).length;
      return detachedRoot !== null
        && detachedRoot !== undefined
        && !detachedRoot.isConnected
        && detachedRoot.childElementCount === 0
        && active('marker-course-dispose') === 0
        && active('pagehide') === 0
        && active('pageshow') === 0
        && active('message') === 0
        && active('keydown') < keydownBefore;
    }, beforeRemoval.keydown);

    const afterRemoval = await countActive();
    assert.deepEqual(
      {
        dispose: afterRemoval.dispose,
        pagehide: afterRemoval.pagehide,
        pageshow: afterRemoval.pageshow,
        message: afterRemoval.message,
      },
      { dispose: 0, pagehide: 0, pageshow: 0, message: 0 },
    );
    assert(afterRemoval.keydown < beforeRemoval.keydown, 'Expected Mode 2 keydown listener to be removed on disposal');
    assert.equal(await page.locator('.mode2').count(), 0);

    // Persisted pageshow after root removal must not remount or re-register listeners.
    await waitIfActive();
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    const afterPageshow = await page.evaluate(() => {
      const detachedRoot = (window as ProbeWindow).__markerNode;
      const tracked = (window as ListenerProbeWindow).__markerTrackedListeners ?? [];
      const active = (type: string) => tracked.filter(
        (item) => item.type === type && !item.removed && !item.signal?.aborted,
      ).length;
      return {
        childCount: detachedRoot?.childElementCount ?? -1,
        dispose: active('marker-course-dispose'),
        pagehide: active('pagehide'),
        pageshow: active('pageshow'),
        message: active('message'),
        keydown: active('keydown'),
      };
    });
    assert.deepEqual(afterPageshow, {
      childCount: 0,
      dispose: 0,
      pagehide: 0,
      pageshow: 0,
      message: 0,
      keydown: afterRemoval.keydown,
    });
    assert.equal(await page.locator('.mode2').count(), 0);
    await waitForIdle();
  }));

test('Builder Race chooser launches Time Trial and Split-screen with tuning, no Garage, synced parent mode, and matching reused Drive aria-label', { timeout: 120_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const { frame } = await waitForChapterInspect(course, 'Open road', 'open', waitForIdle);

    const readComputedHud = async (target: Locator) => target.evaluate((el) => {
      const b = el.querySelector('.mode2__marker-beam')!;
      const n = el.querySelector('.mode2__marker-number')!;
      const d = el.querySelector('.mode2__marker-distance')!;
      return {
        opacity: getComputedStyle(b).opacity,
        width: getComputedStyle(b).width,
        color: getComputedStyle(b).backgroundColor,
        labelSize: getComputedStyle(n).fontSize,
        distanceSize: getComputedStyle(d).fontSize,
        distanceDisplay: getComputedStyle(d).display,
      };
    });
    const modeButtonsEnabled = () => course.evaluate(
      (el) => [...el.querySelectorAll<HTMLButtonElement>('[data-workbench-mode]')].every((btn) => !btn.disabled),
    );
    const chooseFromBuilder = async (choice: 'Time Trial' | 'Split-screen') => {
      await frame.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
      await frame.getByRole('button', { name: 'Race', exact: true }).click();
      const chooser = frame.getByRole('dialog', { name: 'Choose race mode' });
      await chooser.waitFor({ state: 'visible' });
      await chooser.getByRole('button', { name: choice, exact: true }).click();
    };

    const expectedTuned = {
      opacity: '0.85',
      width: '96px',
      color: 'rgb(255, 85, 0)',
      labelSize: '42px',
      distanceSize: '18px',
      distanceDisplay: 'none',
    };

    // Tune projected HUD via real workbench controls before entering Builder.
    await course.getByLabel('Beam opacity').fill('0.85');
    await course.getByLabel('Beam width').fill('96');
    await course.getByLabel('Jade colour').fill('#ff5500');
    await course.getByLabel('Label size').fill('42');
    await course.getByLabel('Distance size').fill('18');
    await course.getByLabel('Show distance').uncheck();
    await frame.locator('.mode2__panel[data-marker-distance="hidden"]').first().waitFor();
    assert.deepEqual(await readComputedHud(frame.locator('.mode2__panel').first()), expectedTuned);

    // Builder Race → Time Trial retains city and tuning, skips Garage, and synchronizes parent mode.
    await course.getByRole('button', { name: 'Build', exact: true }).click();
    await waitForBuilderInFrame(course, frame, 'Open road', waitForIdle);
    await chooseFromBuilder('Time Trial');
    await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await course.getAttribute('data-course-mode'), 'drive');
    assert.equal(await course.locator('[data-workbench-mode="drive"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await modeButtonsEnabled(), true);
    assert.equal(await frame.locator('.mode2__garage').count(), 0);
    assert.equal(await frame.locator('.mode2').getAttribute('data-city-name'), 'Open road');
    const freshTimeTrialLabel = await frame.locator('.mode2').getAttribute('aria-label');
    assert.equal(freshTimeTrialLabel, 'Open road · Time Trial');
    assert.deepEqual(await readComputedHud(frame.locator('.mode2__panel').first()), expectedTuned);

    // Returning to Inspect and reusing Drive restores the exact fresh Time Trial accessible label.
    await waitIfActive();
    await course.getByRole('button', { name: 'Inspect', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
    assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), 'Open road · Marker inspection');

    await course.getByRole('button', { name: 'Drive', exact: true }).click();
    await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await course.getAttribute('data-course-mode'), 'drive');
    assert.equal(await frame.locator('.mode2__garage').count(), 0);
    assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), freshTimeTrialLabel);
    assert.deepEqual(await readComputedHud(frame.locator('.mode2__panel').first()), expectedTuned);

    // Builder Race → Split-screen retains city and tuning on both panes, skips Garage, and synchronizes parent mode.
    await waitIfActive();
    await course.getByRole('button', { name: 'Build', exact: true }).click();
    await waitForBuilderInFrame(course, frame, 'Open road', waitForIdle);
    await chooseFromBuilder('Split-screen');
    await course.locator('[data-course-status]').filter({ hasText: 'Split-screen ready' }).waitFor({ timeout: 30_000 });
    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    assert.equal(await course.getAttribute('data-course-mode'), 'split-screen');
    assert.equal(await course.locator('[data-workbench-mode="split-screen"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await modeButtonsEnabled(), true);
    assert.equal(await frame.locator('.mode2__garage').count(), 0);
    assert.equal(await frame.locator('.mode2').getAttribute('data-city-name'), 'Open road');
    assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), 'Open road · Split-screen race');
    assert.equal(await frame.locator('.mode2__panel').count(), 2);
    assert.deepEqual(await readComputedHud(frame.locator('.mode2__panel').nth(0)), expectedTuned);
    assert.deepEqual(await readComputedHud(frame.locator('.mode2__panel').nth(1)), expectedTuned);
  }));

test('portrait coarse-pointer Build → Drive → Inspect completes without rotation or countdown and preserves the Time Trial accessible label', { timeout: 90_000 }, () =>
  withStudioPage({ width: 390, height: 844 }, async ({ page, baseURL, open }) => {
    const tracker = createRequestTracker(page, baseURL);
    try {
      await page.addInitScript(() => {
        const origMatchMedia = window.matchMedia.bind(window);
        const probe = window as ProbeWindow;
        probe.__tiltPermissionCalls = 0;
        const doe = (window as Window & { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
        if (doe) {
          Object.defineProperty(doe, 'requestPermission', {
            configurable: true,
            value: () => {
              probe.__tiltPermissionCalls = (probe.__tiltPermissionCalls ?? 0) + 1;
              return Promise.resolve('granted');
            },
          });
        }
        window.matchMedia = (query: string) => {
          if (query === '(pointer: coarse)') {
            return {
              matches: true,
              media: query,
              onchange: null,
              addListener: () => {},
              removeListener: () => {},
              addEventListener: () => {},
              removeEventListener: () => {},
              dispatchEvent: () => false,
            } as MediaQueryList;
          }
          return origMatchMedia(query);
        };
      });

      await open('/studio/racing/markers/');
      const course = page.locator('marker-course-study');
      const { frame } = await waitForChapterInspect(course, 'Open road', 'open', tracker.waitForIdle);
      const isLandscape = await frame.locator('.mode2').evaluate(
        () => window.matchMedia('(orientation: landscape)').matches,
      );
      assert.equal(isLandscape, false, 'Expected portrait iframe viewport at 390×844');

      const modeButtonsEnabled = () => course.evaluate(
        (el) => [...el.querySelectorAll<HTMLButtonElement>('[data-workbench-mode]')].every((btn) => !btn.disabled),
      );

      // Build → Drive settles in staging with the rotation prompt and no countdown.
      await course.getByRole('button', { name: 'Build', exact: true }).click();
      await waitForBuilderInFrame(course, frame, 'Open road', tracker.waitForIdle);
      await course.getByRole('button', { name: 'Drive', exact: true }).click();
      await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
      await frame.locator('.mode2[data-mode2-state="staging"]').waitFor({ timeout: 30_000 });
      assert.equal(await course.getAttribute('data-course-mode'), 'drive');
      assert.equal(await modeButtonsEnabled(), true);
      assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), 'Open road · Time Trial');
      assert.equal(await frame.locator('.mode2__mobile[data-controls="touch"]').isVisible(), true);
      assert.equal(await frame.locator('.mode2__mobile-status').textContent(), 'Rotate your device to landscape.');
      assert.equal(await frame.locator('.mode2__mobile-button--gas').isDisabled(), true);
      assert.equal(await frame.locator('.mode2__start-cue').textContent(), '');
      assert.equal(
        await frame.locator('.mode2').evaluate(() => (window as ProbeWindow).__tiltPermissionCalls ?? 0),
        0,
        'Portrait workbench must not request tilt permission',
      );

      // Drive → Inspect completes without rotating or starting a countdown and disposes touch controls.
      await course.getByRole('button', { name: 'Inspect', exact: true }).click();
      await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
      await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
      assert.equal(await course.getAttribute('data-course-mode'), 'inspect');
      assert.equal(await modeButtonsEnabled(), true);
      assert.equal(await frame.locator('.mode2__mobile').count(), 0);
      assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), 'Open road · Marker inspection');

      // Reused Inspect → Drive in portrait restores the Time Trial label and still returns cleanly to Inspect.
      await course.getByRole('button', { name: 'Drive', exact: true }).click();
      await course.locator('[data-course-status]').filter({ hasText: 'Drive ready' }).waitFor({ timeout: 30_000 });
      await frame.locator('.mode2[data-mode2-state="staging"]').waitFor({ timeout: 30_000 });
      assert.equal(await frame.locator('.mode2').getAttribute('aria-label'), 'Open road · Time Trial');
      assert.equal(await frame.locator('.mode2__mobile-status').textContent(), 'Rotate your device to landscape.');
      await course.getByRole('button', { name: 'Inspect', exact: true }).click();
      await course.locator('[data-course-status]').filter({ hasText: 'Inspect ready' }).waitFor({ timeout: 30_000 });
      await frame.locator('.mode2[data-mode2-state="inspect"]').waitFor({ timeout: 30_000 });
      assert.equal(await frame.locator('.mode2__mobile').count(), 0);
      await tracker.waitIfActive();
    } finally {
      tracker.dispose();
    }
  }));
