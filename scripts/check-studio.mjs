import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [server, mode, ...extra] = process.argv.slice(2);
assert(server && (!mode || mode === '--public') && !extra.length,
  'Usage: node scripts/check-studio.mjs <server-url> [--public]');
const baseURL = new URL(server).origin;
const landing = '/studio/';
const colours = '/studio/art-direction/colours/';
const industrial = '/studio/world/industrial/';
const menu = '/studio/ux/menu/';
const chapterLinks = [
  ['Art Direction', 'Colours', colours],
  ['World', 'Industrial streets', industrial],
  ['UX', 'Menu', menu],
];
const studioImages = [
  '/studio/_assets/apps/studio/content/art-direction/references/shirow-ghibli-street.jpg',
  '/studio/_assets/apps/studio/content/ux/harbor.png',
];
const content = new URL('../apps/studio/content/', import.meta.url);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).origin === baseURL) {
      errors.push(`${request.failure().errorText} ${request.url()}`);
    }
  });
  const open = async (path) => {
    const response = await page.goto(path);
    assert(response?.ok(), `Failed to open ${path} (HTTP ${response?.status()})`);
  };

  const gameRequests = [];
  const recordRequest = (request) => gameRequests.push(new URL(request.url()).pathname);
  page.on('request', recordRequest);
  await open('/');
  await page.getByRole('heading', { level: 1, name: 'Paper Cars', exact: true }).waitFor();
  // Some game assets load after the heading appears. Keep the audit active until
  // those requests finish so navigation does not cancel them on a hosted preview.
  await page.waitForLoadState('networkidle');
  page.off('request', recordRequest);
  assert.deepEqual(gameRequests.filter((path) =>
    /\/studio(?:\/|\.|$)|\/(?:colours|DistrictStudy|IndustrialStudy|BuilderColourControls|BuilderMenu)[._]/i.test(path)), [],
  'The game requested Studio resources');

  const chapters = (await readdir(content, { recursive: true }))
    .filter((file) => file.endsWith('.mdx'))
    .map((file) => `/studio/${file.slice(0, -4)}/`);
  if (mode === '--public') {
    for (const path of [landing, ...chapters, ...studioImages]) {
      const response = await page.request.get(path);
      assert.equal(response.status(), 404, `Public build exposes ${path}`);
    }
  } else {
    for (const path of studioImages) {
      const image = await page.request.get(path);
      assert(image.ok(), `Failed to load ${path} (HTTP ${image.status()})`);
    }
    await open(landing);
    const design = await readFile(new URL('../DESIGN.md', import.meta.url), 'utf8');
    const heading = design.match(/^# (.+)$/m)?.[1];
    assert(heading, 'DESIGN.md has no level-one heading');
    const main = page.getByRole('main');
    await main.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor();

    const opener = page.getByRole('button', { name: 'Open Studio menu', exact: true });
    const drawer = page.getByRole('dialog', { name: 'Studio menu', exact: true });
    const close = drawer.getByRole('button', { name: 'Close Studio menu', exact: true });
    const index = drawer.getByRole('navigation', { name: 'Studio index', exact: true });
    const scrollY = () => page.evaluate(() => window.scrollY);
    const isFocused = (locator) => locator.evaluate((element) => document.activeElement === element);

    const showDrawer = async () => {
      await opener.waitFor({ state: 'visible' });
      assert(await drawer.isHidden(), `Studio menu should be closed at ${page.url()}`);
      await opener.click();
      await close.waitFor();
      assert(await isFocused(close), 'Opening Studio menu should focus its Close button');
    };

    const openIndex = async (path) => {
      await showDrawer();
      const links = await index.getByRole('link').evaluateAll((anchors) =>
        anchors.map((anchor) => ({ path: anchor.pathname, hash: anchor.hash })));
      assert.deepEqual(links.filter(({ hash }) => !hash).map(({ path }) => path).sort(),
        [landing, ...chapters].sort(), `Studio index does not match published pages at ${path}`);
      assert.equal(await index.getByRole('link', { name: 'Design guide', exact: true }).getAttribute('href'), landing);
      for (const [chapter, title, href] of chapterLinks) {
        const group = index.locator('.studio-menu-chapter').filter({ hasText: chapter }).locator('xpath=ancestor::li[1]');
        assert.equal(await group.getByRole('link', { name: title, exact: true }).getAttribute('href'), href);
      }

      const current = index.locator('[aria-current="page"]');
      assert.equal(await current.count(), 1, `Expected one current page at ${path}`);
      assert.equal(await current.getAttribute('href'), path);
      const headings = await main.locator(':scope > article > :is(h2, h3)').evaluateAll((elements) =>
        elements.map((element) => [element.textContent.trim(), element.id]));
      assert(headings.every(([, id]) => id), `Missing heading permalink at ${path}`);
      const outline = await current.locator('xpath=ancestor::li[1]').locator('a[href^="#"]').evaluateAll((anchors) =>
        anchors.map((anchor) => [anchor.textContent.trim(), decodeURIComponent(anchor.hash.slice(1))]));
      assert.deepEqual(outline, headings, `Studio index does not match the current page headings at ${path}`);
      assert.equal(links.filter(({ hash }) => hash).length, headings.length,
        `Found headings for another page at ${path}`);
    };

    const follow = async (name, path) => {
      await index.getByRole('link', { name, exact: true }).click();
      await page.waitForURL(path);
      await main.getByRole('heading', { level: 1, name: name === 'Design guide' ? heading : name, exact: true }).waitFor();
    };

    await openIndex(landing);
    await follow('Colours', colours);
    const response = await page.reload();
    assert(response?.ok(), `Failed to reload ${colours} (HTTP ${response?.status()})`);
    await page.getByRole('group', { name: 'Pale paving' }).getByRole('button', { name: 'Race', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Race activated in the preview.' }).waitFor();

    const scrim = async () => {
      const box = await drawer.boundingBox();
      const panel = await drawer.locator('.studio-menu-panel').boundingBox();
      assert(box && panel && box.x + box.width > panel.x + panel.width, 'Studio menu needs a clickable scrim');
      await page.mouse.click((panel.x + panel.width + box.x + box.width) / 2, box.y + box.height / 2);
    };
    const dismissals = [
      ['Escape', () => page.keyboard.press('Escape')],
      ['scrim', scrim],
      ['Close button', () => close.click()],
    ];
    const exerciseReading = async () => {
      const district = page.locator('district-study');
      const canvas = page.locator('district-study[data-state=ready]')
        .getByRole('img', { name: 'Rendered industrial district' });
      const seed = district.getByRole('spinbutton', { name: 'Seed' });
      await seed.fill('87');
      await seed.press('Enter');
      await page.waitForURL(({ searchParams }) => searchParams.get('seed') === '87');
      await district.locator('[data-viewport]').scrollIntoViewIfNeeded();
      await canvas.waitFor();
      const liveCanvas = await canvas.elementHandle();
      const url = new URL(page.url());
      const readingPosition = await page.evaluate(() => {
        window.scrollTo(0, 400);
        return window.scrollY;
      });
      assert(readingPosition > 0, 'Expected a scrolled reading position');
      const button = await opener.boundingBox();
      assert(button && button.y >= 0 && button.y + button.height <= page.viewportSize().height,
        'Studio menu button should stay within reach after scrolling');

      for (const [method, dismiss] of dismissals) {
        await showDrawer();
        await dismiss();
        await drawer.waitFor({ state: 'hidden' });
        assert(await isFocused(opener), `${method} should return focus to the Studio menu button`);
        assert.equal(await scrollY(), readingPosition, `${method} changed the reading position`);
        assert.equal(page.url(), url.href, `${method} changed the study URL`);
        assert.equal(await seed.inputValue(), '87', `${method} changed the seed`);
      }

      await showDrawer();
      const section = 'Develop from the street';
      const jump = index.getByRole('link', { name: section, exact: true });
      const hash = await jump.getAttribute('href');
      await jump.click();
      await page.waitForURL(({ pathname, search, hash: fragment }) =>
        pathname === industrial && search === url.search && fragment === hash);
      await drawer.waitFor({ state: 'hidden' });
      const target = main.getByRole('heading', { level: 2, name: section, exact: true });
      await page.waitForFunction(() => {
        const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        const bounds = target?.getBoundingClientRect();
        if (!bounds || bounds.top < 0 || bounds.bottom > innerHeight) return false;
        return target.contains(document.elementFromPoint(bounds.left + 1, (bounds.top + bounds.bottom) / 2));
      });
      assert.notEqual(await scrollY(), readingPosition, 'Heading jump did not move the reading position');
      assert.equal(await target.getAttribute('id'), decodeURIComponent(hash.slice(1)));
      assert.equal(await seed.inputValue(), '87', 'Heading jump changed the live seed');
      assert(await liveCanvas.evaluate((element) => element.isConnected), 'Heading jump remounted the live district');
    };

    const continueFromColours = async () => {
      await openIndex(colours);
      await follow('Industrial streets', industrial);
      await exerciseReading();
      await openIndex(industrial);
      await follow('Menu', menu);
      await openIndex(menu);
      await follow('Design guide', landing);
    };
    await continueFromColours();

    await page.setViewportSize({ width: 390, height: 844 });
    await openIndex(landing);
    await follow('Colours', colours);
    await continueFromColours();
  }

  assert.deepEqual(errors, [], 'Browser errors or failed requests');
  console.log(mode === '--public' ? 'Public build isolation passed' : 'Studio integration passed');
} finally {
  await browser.close();
}
