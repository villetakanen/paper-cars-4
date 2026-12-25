import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const chapter = '/studio/world/industrial/';
const replay = chapter + '?fixture=bare&seed=42';

async function withStudioServer(serverURL, check) {
  if (serverURL) return check(new URL(serverURL).origin);

  // Astro owns its environment and content store in a separate process.
  const child = fork(fileURLToPath(import.meta.url), [], {
    cwd: new URL('../', import.meta.url),
    // Keep the Astro content loader independent of the parent test environment.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PAPER_CARS_STUDIO: '1', ASTRO_TELEMETRY_DISABLED: '1' },
  });
  const exited = once(child, 'exit');
  const timeout = AbortSignal.timeout(20_000);
  try {
    const baseURL = await Promise.race([
      once(child, 'message', { signal: timeout }).then(([url]) => url),
      exited.then(([code, signal]) => { throw new Error(`Astro exited before startup (${code ?? signal})`); }),
    ]);
    return await check(baseURL);
  } finally {
    if (child.connected) child.disconnect();
    await exited;
  }
}

export async function checkIndustrial(openPage, serverURL) {
  await withStudioServer(serverURL, async (baseURL) => {
    const url = new URL(replay, baseURL).href;
    const page = await openPage();
    try {
      page.setDefaultTimeout(7_500);
      page.setDefaultNavigationTimeout(12_000);
      const failures = [];
      page.on('pageerror', (error) => failures.push(error.message));
      page.on('response', (response) => {
        if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
          failures.push(`HTTP ${response.status()} ${response.url()}`);
        }
      });
      page.on('requestfailed', (request) => {
        if (new URL(request.url()).origin === baseURL) {
          failures.push(`${request.failure().errorText} ${request.url()}`);
        }
      });

      const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
      assert(response?.ok(), `HTTP ${response?.status()}`);
      await page.getByRole('heading', { name: 'Industrial streets', level: 1 }).waitFor();

      const district = page.locator('district-study');
      const seed = district.getByRole('spinbutton', { name: 'Seed' });
      const footprint = district.getByRole('checkbox', { name: 'Footprints' });
      const viewport = district.locator('[data-viewport]');
      const ready = () => page.locator('district-study[data-state="ready"]')
        .getByRole('img', { name: 'Rendered industrial district' }).waitFor();
      const waitForSettings = (fixture, seed, view = 'builder', showFootprint = false) =>
        page.waitForURL(({ pathname, searchParams }) =>
          pathname === chapter &&
          searchParams.get('fixture') === fixture &&
          searchParams.get('seed') === String(seed) &&
          (searchParams.get('view') ?? 'builder') === view &&
          (searchParams.get('footprint') ?? '0') === (showFootprint ? '1' : '0'));
      const counts = async () => {
        await ready();
        const read = async (type) => {
          const label = (await district.locator(`[data-count="${type}"]`).innerText()).trim();
          assert.match(label, /^\d+$/, `Invalid ${type} count`);
          return Number(label);
        };
        return [await read('workshop'), await read('warehouse')];
      };
      const select = async (fixture) => {
        await district.locator(`button[data-fixture="${fixture}"]`).click();
        await waitForSettings(fixture, 42);
        return counts();
      };

      await viewport.scrollIntoViewIfNeeded();
      assert.equal(await seed.inputValue(), '42');
      assert.deepEqual(await counts(), [0, 0], 'Unserved lot should stay undeveloped');
      await district.locator('button[data-pin]').click();
      assert.deepEqual(await select('bridge'), [0, 0], 'Elevated bridge should keep the lot undeveloped');

      const street = await select('street');
      assert(street.every(count => count > 0), 'Street should produce both workshops and warehouses');
      await district.locator('button[data-compare]').click();
      assert.deepEqual(await counts(), [0, 0], 'Comparison should display the pinned bare lot');
      await district.locator('button[data-compare]').click();
      assert.deepEqual(await counts(), street, 'Leaving comparison should restore the serving street');
      const corner = await select('corner');
      assert(corner[0] > street[0], 'Corner extension should add workshops');

      const roadFirst = await select('road-first');
      assert(roadFirst.every(count => count > 0), 'Road-first fixture should develop');
      assert.deepEqual(await select('paint-first'), roadFirst, 'Placement orders should produce the same counts');

      const raised = await select('raised');
      const flat = await select('flat');
      assert(raised[0] > 0, 'Raised terrain should leave some buildable frontage');
      assert(flat[1] > raised[1], 'Flattening should allow a deeper building');

      const wide = await select('wide');
      assert(wide[0] > corner[0], 'Wide district should read as a working street');
      await seed.fill('11');
      await seed.press('Enter');
      await district.locator('button[data-camera="chase"]').click();
      await footprint.check();
      await waitForSettings('wide', 11, 'chase', true);
      const variant = await counts();
      assert.notDeepEqual(variant, wide, 'Seed change should regenerate the wide district');

      const reload = await page.reload({ waitUntil: 'domcontentloaded' });
      assert(reload?.ok(), `HTTP ${reload?.status()} after reloading the fixture`);
      await viewport.scrollIntoViewIfNeeded();
      await waitForSettings('wide', 11, 'chase', true);
      assert.deepEqual(await counts(), variant, 'Reload should reproduce the same district');
      assert.equal(await seed.inputValue(), '11');
      assert.equal(await district.locator('button[data-camera="chase"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await footprint.isChecked(), true);

      await district.locator('button[data-reset]').click();
      await waitForSettings('bare', 42);
      assert.deepEqual(await counts(), [0, 0], 'Reset should restore the bare lot');
      assert.equal(await seed.inputValue(), '42');
      assert.equal(await footprint.isChecked(), false);
      assert.equal(await district.locator('button[data-compare]').isDisabled(), true);

      // Exercise the real disclosure and controls before simulating loss of WebGL.
      await page.getByText('Single workshop', { exact: true }).click();
      const workshop = page.locator('industrial-study');
      const launch = workshop.locator('[data-launch]');
      await launch.click();
      await workshop.locator('select[name=seed]').selectOption('87');
      await workshop.locator('select[name=rotation]').selectOption('east');
      await workshop.locator('select[name=view]').selectOption('chase');
      await workshop.locator('[name=footprint]').check();
      const status = workshop.getByRole('status');
      await status.filter({ hasText: 'Seed 87 · East frontage (90°) · Chase · Footprint shown' }).waitFor();
      await workshop.getByRole('button', { name: 'Reset' }).click();
      await status.filter({ hasText: 'Seed 42 · South frontage (0°) · Builder · Footprint hidden' }).waitFor();
      const released = await workshop.evaluate(element => {
        const context = element.querySelector('canvas').getContext('webgl2');
        element.remove();
        return context.isContextLost();
      });
      assert(released, 'Removing a workshop should release its WebGL context');

      await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...args) {
          return type === 'webgl2' ? null : getContext.call(this, type, ...args);
        };
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await viewport.scrollIntoViewIfNeeded();
      await district.getByText(/live district could not run/).waitFor();
      if (!(await launch.isVisible())) await page.locator('details.workshop-reference summary').click();
      await launch.click();
      await status.filter({ hasText: 'The live view could not run' }).waitFor();
      assert(await launch.isEnabled(), 'Readers should be able to retry');

      assert.deepEqual(failures, [], 'Browser errors or failed requests');
    } catch (error) {
      throw new Error(`Industrial study failed at ${page.url()}\nStart the replay at ${url}\n${error.message}`, { cause: error });
    } finally {
      await page.close();
    }
  });
}

if (import.meta.main) {
  if (process.send) {
    const { dev } = await import('astro');
    const studio = await dev({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
    if (process.connected) {
      process.on('disconnect', async () => { await studio.stop(); });
      process.send(`http://127.0.0.1:${studio.address.port}`);
    } else {
      await studio.stop();
    }
  } else {
    const [serverURL, ...extra] = process.argv.slice(2);
    assert(!extra.length, 'Usage: node scripts/check-industrial.mjs [server-url]');
    const browser = await chromium.launch();
    try {
      await checkIndustrial(() => browser.newPage({ viewport: { width: 1280, height: 800 } }), serverURL);
      console.log('Industrial Studio study passed');
    } finally {
      await browser.close();
    }
  }
}
