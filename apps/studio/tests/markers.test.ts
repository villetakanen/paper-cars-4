// @module-tag design-markers

import assert from 'node:assert/strict';
import type { FrameLocator, Locator, Page, Request } from 'playwright';
import { test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

type FixtureId = 'open' | 'stacked';

type ProbeWindow = Window & {
  __markerLifecycleProbe?: string;
  __markerNode?: Element | null;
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

  const waitForIdle = async (quietMs = 1_500, timeoutMs = 30_000) => {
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

async function waitForChapterBuilder(
  course: Locator,
  expectedCity: string,
  expectedFixture: FixtureId,
  waitForIdle: () => Promise<void>,
): Promise<{ frame: FrameLocator; stage: Locator }> {
  await course.getByRole('status').filter({ hasText: 'Production Builder ready' }).waitFor();
  const iframe = course.locator('[data-course-frame]');
  assert.equal(await iframe.count(), 1);
  assert.match(await iframe.getAttribute('src') ?? '', new RegExp(`[?&]fixture=${expectedFixture}(?:&|$)`));
  const frame = course.frameLocator('[data-course-frame]');
  const stage = frame.getByTestId('city-stage');
  await stage.waitFor();
  await stage.locator('[data-testid="stage-status"]').waitFor({ state: 'hidden' });
  assert.equal(await stage.count(), 1);
  assert.equal(await frame.getByTestId('city-name').textContent(), expectedCity);
  await waitForIdle();
  return { frame, stage };
}

async function waitForStandaloneBuilder(
  page: Page,
  expectedCity: string,
  waitForIdle: () => Promise<void>,
): Promise<Locator> {
  const stage = page.getByTestId('city-stage');
  await stage.waitFor();
  await stage.locator('[data-testid="stage-status"]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#marker-course-root > *').count(), 1);
  assert.equal(await stage.count(), 1);
  assert.equal(await page.getByTestId('city-name').textContent(), expectedCity);
  await waitForIdle();
  return stage;
}

async function assertUsableMarkerMode(
  scope: Page | FrameLocator,
  stage: Locator,
  waitForIdle: () => Promise<void>,
): Promise<void> {
  await scope.getByRole('button', { name: 'Repair slot', exact: true }).click();
  assert.equal(await stage.getAttribute('data-placement-mode'), 'marker');
  // Clicking 'Repair slot' scrolls the workbench tray to the bottom, queueing async
  // IntersectionObserver + setTimeout(..., 0) tree GLB thumbnail fetches. Wait unconditionally
  // so those requests have time to start and settle before resets, navigation, or teardown.
  await waitForIdle();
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

  // Probe the clear straight road between CP1 (0, -6) and Start / Finish (0, 0).
  // Downward offsets account for marker label anchors sitting slightly above the asphalt plane.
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

test('auto-loads the isolated production marker workbench, resets, switches fixtures, and isolates storage', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));

    // Root uses Studio study isolation and drops the old standalone art demo and proposal sketch.
    assert.match(await course.getAttribute('class') ?? '', /\bstudio-study\b/);
    assert.equal(await page.locator('marker-arch-study').count(), 0);
    assert.equal(await page.locator('marker-proposal-study').count(), 0);

    // Concise real controls are visible on the workbench page.
    const guideText = (await course.locator('.marker-workbench__guide').textContent()) ?? '';
    assert.match(guideText, /Start \/ Finish/);
    assert.match(guideText, /Route checkpoint/);
    assert.match(guideText, /Repair slot/);
    assert.match(guideText, /Time Trial/);
    assert.match(guideText, /Split-screen/);
    assert.match(guideText, /W\s+A\s+S\s+D/);
    assert.match(guideText, /↑\s+←\s+↓\s+→/);

    // Direct auto-load of the default Open road fixture without clicking an open button.
    const fixtureSelect = course.getByLabel('Course fixture');
    const resetButton = course.getByRole('button', { name: 'Reset course' });
    assert.equal(await fixtureSelect.inputValue(), 'open');
    let { frame, stage } = await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle);

    // Keyboard focus on the workbench controls uses a resolved --ui-feedback outline.
    await fixtureSelect.focus();
    await page.keyboard.press('Tab');
    const focusStyle = await resetButton.evaluate((el) => {
      const style = getComputedStyle(el);
      return { outlineStyle: style.outlineStyle, outlineColor: style.outlineColor };
    });
    assert.deepEqual(focusStyle, { outlineStyle: 'solid', outlineColor: 'rgb(252, 186, 3)' });

    // Marker placement mode activates and clears cleanly on reset while retaining the fixture.
    await assertUsableMarkerMode(frame, stage, waitForIdle);
    await resetButton.click();
    ({ frame, stage } = await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle));
    assert.notEqual(await stage.getAttribute('data-placement-mode'), 'marker');

    // Stacked bridge fixture updates the URL, retains selection on reset, and isolates storage.
    await waitIfActive();
    await fixtureSelect.selectOption('stacked');
    ({ frame, stage } = await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle));
    assert.equal(new URL(page.url()).searchParams.get('fixture'), 'stacked');
    await assertUsableMarkerMode(frame, stage, waitForIdle);
    await resetButton.click();
    ({ frame, stage } = await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle));
    assert.equal(await fixtureSelect.inputValue(), 'stacked');
    assert.equal(new URL(page.url()).searchParams.get('fixture'), 'stacked');
    assert.notEqual(await stage.getAttribute('data-placement-mode'), 'marker');

    // Switching back to Open road keeps a single Builder and leaves player storage untouched.
    await waitIfActive();
    await fixtureSelect.selectOption('open');
    await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle);
    assert.equal(new URL(page.url()).searchParams.get('fixture'), 'open');
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, 'Course edits must not touch the player library');
  }));

test('supports chapter fixture links, direct URLs, fallback, URL preservation, Back, and persisted restoration', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    // Direct URL selects the requested fixture and exposes visible fixture links.
    await open('/studio/racing/markers/?fixture=stacked');
    const course = page.locator('marker-course-study');
    const fixtureSelect = course.getByLabel('Course fixture');
    const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));

    assert.equal(await fixtureSelect.inputValue(), 'stacked');
    await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);

    const openLink = page.getByRole('link', { name: 'Open road', exact: true });
    const stackedLink = page.getByRole('link', { name: 'Stacked bridge', exact: true });
    assert.equal(await openLink.isVisible(), true);
    assert.equal(await stackedLink.isVisible(), true);
    assert.equal(await openLink.getAttribute('href'), '/studio/racing/markers/?fixture=open');
    assert.equal(await stackedLink.getAttribute('href'), '/studio/racing/markers/?fixture=stacked');

    // Following a visible fixture link updates the route and browser Back restores the prior fixture.
    await waitIfActive();
    await openLink.click();
    await page.waitForURL((url) => url.pathname === '/studio/racing/markers/' && url.searchParams.get('fixture') === 'open');
    assert.equal(await fixtureSelect.inputValue(), 'open');
    await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle);

    await waitIfActive();
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/studio/racing/markers/' && url.searchParams.get('fixture') === 'stacked');
    assert.equal(await fixtureSelect.inputValue(), 'stacked');
    let { frame, stage } = await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);
    await assertUsableMarkerMode(frame, stage, waitForIdle);

    // Invalid fixture queries fall back to Open road; switching preserves unrelated query params and hash.
    await open('/studio/racing/markers/?fixture=invalid&keep=1#fixtures');
    assert.equal(await fixtureSelect.inputValue(), 'open');
    await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle);
    let currentUrl = new URL(page.url());
    assert.equal(currentUrl.searchParams.get('fixture'), 'invalid');
    assert.equal(currentUrl.searchParams.get('keep'), '1');
    assert.equal(currentUrl.hash, '#fixtures');

    await waitIfActive();
    await fixtureSelect.selectOption('stacked');
    await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle);
    currentUrl = new URL(page.url());
    assert.equal(currentUrl.searchParams.get('fixture'), 'stacked');
    assert.equal(currentUrl.searchParams.get('keep'), '1');
    assert.equal(currentUrl.hash, '#fixtures');

    // Explicit persisted pagehide/pageshow restoration without a full reload restores one usable Builder.
    await waitIfActive();
    await page.evaluate(() => {
      (window as ProbeWindow).__markerLifecycleProbe = 'same-document';
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    assert.equal(await course.locator('[data-course-frame]').count(), 0);
    assert.match(await course.getByRole('status').textContent() ?? '', /Course editor paused\./);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    assert.equal(await course.locator('[data-course-frame]').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    ({ frame, stage } = await waitForChapterBuilder(course, 'Paper Harbor · Stacked bridge', 'stacked', waitForIdle));
    assert.equal(await page.evaluate(() => (window as ProbeWindow).__markerLifecycleProbe), 'same-document');

    // Repeated persisted pageshow while already mounted must not replace or duplicate the iframe.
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
    assert.equal(await stage.count(), 1);
    await assertUsableMarkerMode(frame, stage, waitForIdle);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, 'Course edits must not touch the player library');
  }));

test('supports standalone course direct URLs, fallback, Back, and persisted restoration', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    // Invalid query falls back to Open road on the standalone course route.
    await open('/studio/_marker-course/?fixture=invalid');
    const storageBefore = await page.evaluate(() => JSON.stringify(localStorage));
    await waitForStandaloneBuilder(page, 'Open road', waitForIdle);

    // Direct URL opens Stacked bridge.
    await open('/studio/_marker-course/?fixture=stacked');
    await waitForStandaloneBuilder(page, 'Paper Harbor · Stacked bridge', waitForIdle);

    // Explicit persisted pagehide/pageshow restoration without a full reload mounts one fresh usable Builder.
    await waitIfActive();
    await page.evaluate(() => {
      const probe = window as ProbeWindow;
      probe.__markerLifecycleProbe = 'same-document';
      probe.__markerNode = document.querySelector('[data-testid="city-stage"]');
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    assert.equal(await page.locator('#marker-course-root > *').count(), 0);
    assert.equal(await page.getByTestId('city-stage').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    assert.equal(await page.getByTestId('city-stage').count(), 0);
    await waitIfActive();

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    let stage = await waitForStandaloneBuilder(page, 'Paper Harbor · Stacked bridge', waitForIdle);
    const restoredState = await page.evaluate(() => {
      const probe = window as ProbeWindow;
      return {
        probe: probe.__markerLifecycleProbe,
        oldDisconnected: probe.__markerNode?.isConnected === false,
      };
    });
    assert.deepEqual(restoredState, { probe: 'same-document', oldDisconnected: true });

    // Repeated persisted pageshow while already mounted must not replace or duplicate the Builder.
    const keptSameStage = await page.evaluate(() => {
      const probe = window as ProbeWindow;
      const before = document.querySelector('[data-testid="city-stage"]');
      probe.__markerNode = before;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      const after = document.querySelector('[data-testid="city-stage"]');
      return after !== null && after === before && after.isConnected;
    });
    assert.equal(keptSameStage, true);
    assert.equal(await page.locator('#marker-course-root > *').count(), 1);
    assert.equal(await stage.count(), 1);
    await assertUsableMarkerMode(page, stage, waitForIdle);

    // Browser Back returns to the prior standalone URL with fallback Open road and one usable Builder.
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/studio/_marker-course/' && url.searchParams.get('fixture') === 'invalid');
    stage = await waitForStandaloneBuilder(page, 'Open road', waitForIdle);
    await assertUsableMarkerMode(page, stage, waitForIdle);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), storageBefore, 'Course edits must not touch the player library');
  }));

test('places a checkpoint on Open road via visible controls, launches Time Trial, checks HUD, isolates storage, and resets', { timeout: 90_000 }, () =>
  withMarkerPage(async ({ page, open, waitForIdle, waitIfActive }) => {
    await open('/studio/racing/markers/');
    const course = page.locator('marker-course-study');
    const resetButton = course.getByRole('button', { name: 'Reset course' });
    let { frame, stage } = await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle);

    // Seed a sentinel in browser storage so isolation is checked against existing saved data.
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

    // Original Open road fixture starts with one checkpoint at (0, -6).
    assert.equal(await stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"]').count(), 1);
    await placeOpenRoadCheckpoint(page, frame, stage);
    await assertStorageUnchanged('Placing a checkpoint must not modify saved browser storage');

    // Launch Race -> Time Trial -> Start Stage through visible controls.
    // Wait unconditionally because placeOpenRoadCheckpoint clicks into Race Markers, which can scroll tree thumbnails into view.
    await waitForIdle();
    await frame.getByRole('button', { name: 'Open Builder navigation', exact: true }).click();
    await frame.getByRole('button', { name: 'Race', exact: true }).click();
    await frame.getByRole('dialog', { name: 'Choose race mode' }).getByRole('button', { name: 'Time Trial', exact: true }).click();
    await frame.getByRole('button', { name: 'Start Stage', exact: true }).waitFor();
    // Wait for Mode 2 chunk and Garage preview GLBs (including tree-oak-fall.glb) before starting the race.
    await waitForIdle();
    await frame.getByRole('button', { name: 'Start Stage', exact: true }).click();

    await frame.locator('.mode2[data-mode2-state="prestart"], .mode2[data-mode2-state="playing"]').waitFor({ timeout: 30_000 });
    await waitForIdle();
    const nextObjective = frame.locator('.mode2__next');
    const checkpointCount = frame.locator('.mode2__count');
    assert.equal(await nextObjective.isVisible(), true);
    assert.equal(await nextObjective.textContent(), 'Next: checkpoint 1 of 2');
    assert.equal(await checkpointCount.textContent(), '0 / 2');
    await assertStorageUnchanged('Launching Time Trial must not modify saved browser storage');

    // Resetting restores the original one-checkpoint Open road fixture and leaves storage untouched.
    await waitIfActive();
    await resetButton.click();
    ({ frame, stage } = await waitForChapterBuilder(course, 'Open road', 'open', waitForIdle));
    assert.equal(await stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"]').count(), 1);
    const restoredCp = stage.locator('[data-testid="stage-marker"][data-marker-type="route-checkpoint"][data-checkpoint-order="1"]');
    assert.equal(await restoredCp.getAttribute('data-grid-x'), '0');
    assert.equal(await restoredCp.getAttribute('data-grid-z'), '-6');
    assert.equal(await stage.locator('[data-testid="stage-marker"][data-checkpoint-order="2"]').count(), 0);
    assert.match(await stage.getByTestId('stage-legend').textContent() ?? '', /Route Checkpoints \(1 in order, any route\)/);
    await assertStorageUnchanged('Resetting the course must not modify saved browser storage');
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
    await waitForStandaloneBuilder(page, 'Open road', waitForIdle);

    const countActive = () => page.evaluate(() => {
      const tracked = (window as ListenerProbeWindow).__markerTrackedListeners ?? [];
      const active = (type: string) => tracked.filter(
        (item) => item.type === type && !item.removed && !item.signal?.aborted,
      ).length;
      return {
        dispose: active('marker-course-dispose'),
        pagehide: active('pagehide'),
        pageshow: active('pageshow'),
        resize: active('resize'),
      };
    });

    const beforeRemoval = await countActive();
    assert.equal(beforeRemoval.dispose, 1);
    assert.equal(beforeRemoval.pagehide, 1);
    assert.equal(beforeRemoval.pageshow, 1);
    assert(beforeRemoval.resize >= 1, 'Expected active Builder window resize listener before removal');

    // Remove the ready root directly without dispatching pagehide or marker-course-dispose.
    await waitIfActive();
    await page.evaluate(() => {
      const root = document.querySelector('#marker-course-root');
      (window as ProbeWindow).__markerNode = root;
      root?.remove();
    });

    await page.waitForFunction((resizeBefore: number) => {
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
        && active('resize') < resizeBefore;
    }, beforeRemoval.resize);

    const afterRemoval = await countActive();
    assert.deepEqual(
      { dispose: afterRemoval.dispose, pagehide: afterRemoval.pagehide, pageshow: afterRemoval.pageshow },
      { dispose: 0, pagehide: 0, pageshow: 0 },
    );
    assert(afterRemoval.resize < beforeRemoval.resize, 'Expected Builder resize listener to be removed on disposal');
    assert.equal(await page.getByTestId('city-stage').count(), 0);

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
        resize: active('resize'),
      };
    });
    assert.deepEqual(afterPageshow, {
      childCount: 0,
      dispose: 0,
      pagehide: 0,
      pageshow: 0,
      resize: afterRemoval.resize,
    });
    assert.equal(await page.getByTestId('city-stage').count(), 0);
    await waitForIdle();
  }));