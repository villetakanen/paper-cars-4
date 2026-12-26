// @module-tag studio

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import type { Locator, Request } from 'playwright';
import { inject, test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

const landing = '/studio/';
const colours = '/studio/art-direction/colours/';
const industrial = '/studio/world/industrial/';
const menu = '/studio/ux/menu/';
const chapterLinks = [
  ['Art Direction', 'Colours', colours],
  ['Art Direction', 'Cars', '/studio/art-direction/cars/'],
  ['Art Direction', 'Look-Dev', '/studio/art-direction/look-dev/'],
  ['Interface', 'Typography', '/studio/interface/typography/'],
  ['Interface', 'Rally Chrome', '/studio/interface/chrome/'],
  ['World', 'Industrial streets', industrial],
  ['UX', 'Menu', menu],
] as const;
const studioImages = [
  '/studio/_assets/apps/studio/content/art-direction/references/shirow-ghibli-street.jpg',
  '/studio/_assets/apps/studio/content/ux/harbor.png',
];
// The standalone pages that Studio chapters replaced.
const retiredPages = ['/cars.html', '/chrome.html', '/lookdev.html', '/typography.html'];
const content = new URL('../content/', import.meta.url);
const design = new URL('../../../DESIGN.md', import.meta.url);

test('the drawer reaches every chapter, and the game stays free of Studio', { timeout: 180_000 }, () =>
  withStudioPage({ width: 1280, height: 720 }, async ({ page, open }) => {
    const gameRequests: string[] = [];
    const recordRequest = (request: Request) => gameRequests.push(new URL(request.url()).pathname);
    page.on('request', recordRequest);
    await open('/');
    await page.getByRole('heading', { level: 1, name: 'Paper Cars', exact: true }).waitFor();
    // Some game assets load after the heading appears. Keep the audit active until
    // those requests finish so navigation does not cancel them on a hosted preview.
    await page.waitForLoadState('networkidle');
    page.off('request', recordRequest);
    assert.deepEqual(gameRequests.filter((path) =>
      /\/studio(?:\/|\.|$)|\/(?:colours|DistrictStudy|IndustrialStudy|BuilderColourControls|BuilderMenu|MarkerArchStudy|CarStudy|LookDevBoard|ChromeSpecimen|TypographySpecimen)[._]/i.test(path)), [],
    'The game requested Studio resources');

    const chapters = (await readdir(content, { recursive: true }))
      .filter((file) => file.endsWith('.mdx'))
      .map((file) => `/studio/${file.slice(0, -4)}/`);
    if (inject('publicBuild')) {
      for (const path of [landing, ...chapters, ...studioImages, ...retiredPages]) {
        const response = await page.request.get(path);
        assert.equal(response.status(), 404, `Public build exposes ${path}`);
      }
    } else {
      for (const path of studioImages) {
        const image = await page.request.get(path);
        assert(image.ok(), `Failed to load ${path} (HTTP ${image.status()})`);
      }
      await open(landing);
      const guide = await readFile(design, 'utf8');
      const heading = guide.match(/^# (.+)$/m)?.[1];
      assert(heading, 'DESIGN.md has no level-one heading');
      const main = page.getByRole('main');
      await main.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor();

      const opener = page.getByRole('button', { name: 'Open Studio menu', exact: true });
      const drawer = page.getByRole('dialog', { name: 'Studio menu', exact: true });
      const close = drawer.getByRole('button', { name: 'Close Studio menu', exact: true });
      const index = drawer.getByRole('navigation', { name: 'Studio index', exact: true });
      const scrollY = () => page.evaluate(() => window.scrollY);
      const isFocused = (locator: Locator) => locator.evaluate((element) => document.activeElement === element);

      const showDrawer = async () => {
        await opener.waitFor({ state: 'visible' });
        assert(await drawer.isHidden(), `Studio menu should be closed at ${page.url()}`);
        const openerBox = await opener.boundingBox();
        await opener.click();
        await close.waitFor();
        assert(await isFocused(close), 'Opening Studio menu should focus its Close button');
        const closeBox = await close.boundingBox();
        assert(openerBox && closeBox && Math.abs(closeBox.x - openerBox.x) < 1 && Math.abs(closeBox.y - openerBox.y) < 1,
          `The menu button should not move when the drawer opens (${JSON.stringify(openerBox)} to ${JSON.stringify(closeBox)})`);
        const backdrop = await drawer.evaluate((dialog) => getComputedStyle(dialog, '::backdrop').backgroundImage);
        assert(backdrop.includes('linear-gradient'), 'The Studio drawer should fade toward the page, not cover it flat');
        assert.equal(await drawer.locator('.menu-plate').count(), 0,
          'The Studio drawer is a contents list, so it uses no action plates');
      };

      const openIndex = async (path: string) => {
        await showDrawer();
        const links = await index.getByRole('link').evaluateAll((anchors) =>
          (anchors as HTMLAnchorElement[]).map((anchor) => anchor.pathname + anchor.hash));
        assert.deepEqual(links.toSorted(), [landing, ...chapters].toSorted(),
          `Studio index should list the published pages and nothing else at ${path}`);
        assert.equal(await index.getByRole('link', { name: 'Design guide', exact: true }).getAttribute('href'), landing);
        for (const [chapter, title, href] of chapterLinks) {
          const group = index.locator('.studio-menu-chapter').filter({ hasText: chapter }).locator('xpath=ancestor::li[1]');
          assert.equal(await group.getByRole('link', { name: title, exact: true }).getAttribute('href'), href);
        }

        const current = index.locator('[aria-current="page"]');
        assert.equal(await current.count(), 1, `Expected one current page at ${path}`);
        assert.equal(await current.getAttribute('href'), path);
      };

      const follow = async (name: string, path: string) => {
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
      const dismissals: [string, () => Promise<void>][] = [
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
        assert(liveCanvas, 'Missing live district canvas');
        const url = new URL(page.url());
        const readingPosition = await page.evaluate(() => {
          window.scrollTo(0, 400);
          return window.scrollY;
        });
        assert(readingPosition > 0, 'Expected a scrolled reading position');
        const button = await opener.boundingBox();
        assert(button && button.y >= 0 && button.y + button.height <= page.viewportSize()!.height,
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
  }));
