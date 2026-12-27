// @module-tag design-menu

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

const menuPath = '/studio/ux/menu/';
const backdropPath = '/studio/_assets/apps/studio/content/ux/harbor.png';

test('the Menu article runs two independent Builder drawers on desktop and phone', { timeout: 90_000 }, () =>
  withStudioPage({ width: 1280, height: 800 }, async ({ page, open }) => {
    const openMenu = async () => {
      await open(menuPath);
      await page.getByRole('heading', { level: 1, name: 'Menu', exact: true }).waitFor();
      await page.locator('#wide [data-testid="builder-navigation-toggle"]').waitFor({ state: 'visible' });
      await page.locator('#compact [data-testid="builder-navigation"]').waitFor({ state: 'visible' });
    };

    type MenuParts = ReturnType<typeof parts>;
    const parts = (selector: string) => {
      const host = page.locator(selector);
      return {
        host,
        frame: host.locator('.builder-menu__frame'),
        image: host.locator('.builder-menu__backdrop'),
        rail: host.getByTestId('builder-navigation-rail'),
        scrim: host.getByTestId('builder-navigation-scrim'),
        panel: host.getByTestId('builder-navigation'),
        toggle: host.getByTestId('builder-navigation-toggle'),
        close: host.getByTestId('builder-navigation-close'),
        city: host.getByTestId('city-name'),
        readiness: host.getByTestId('city-summary-badge'),
        savedCities: host.getByTestId('builder-navigation-saved-cities'),
        back: host.getByTestId('builder-navigation-back'),
        race: host.getByTestId('builder-navigation-race'),
        output: host.getByRole('status'),
      };
    };

    const assertNoGlobalEffects = async (label: string) => {
      const state = await page.evaluate(() => ({
        pathname: location.pathname,
        localStorageLength: localStorage.length,
        sessionStorageLength: sessionStorage.length,
        builderCount: document.querySelectorAll('.city-builder-view').length,
        canvasCount: document.querySelectorAll('canvas').length,
        ariaModalCount: document.querySelectorAll('[aria-modal="true"]').length,
        pageInertCount: document.querySelectorAll('html[inert], body[inert], header[inert], main[inert], article[inert]').length,
        h1Count: document.querySelectorAll('h1').length,
      }));
      assert.equal(state.pathname, menuPath, `${label}: navigated away from ${menuPath}`);
      assert.equal(state.localStorageLength, 0, `${label}: wrote to localStorage`);
      assert.equal(state.sessionStorageLength, 0, `${label}: wrote to sessionStorage`);
      assert.equal(state.builderCount, 0, `${label}: mounted Track Builder`);
      assert.equal(state.canvasCount, 0, `${label}: mounted a canvas`);
      assert.equal(state.ariaModalCount, 0, `${label}: set aria-modal="true"`);
      assert.equal(state.pageInertCount, 0, `${label}: marked page chrome inert`);
      assert.equal(state.h1Count, 1, `${label}: expected a single h1 on the article`);
    };

    const assertContained = async (menu: MenuParts, label: string) => {
      const frameStyle = await menu.frame.evaluate((el) => {
        const style = getComputedStyle(el);
        return { position: style.position, isolation: style.isolation, containerType: style.containerType };
      });
      assert.equal(frameStyle.position, 'relative', `${label}: frame must be position relative`);
      assert.equal(frameStyle.isolation, 'isolate', `${label}: frame must isolate stacking`);
      assert.equal(frameStyle.containerType, 'size', `${label}: frame must establish a size container`);

      const frameBox = await menu.frame.boundingBox();
      assert(frameBox, `${label}: missing frame bounding box`);
      for (const [name, locator] of ([
        ['scrim', menu.scrim],
        ['panel', menu.panel],
        ['close', menu.close],
        ['savedCities', menu.savedCities],
        ['back', menu.back],
        ['race', menu.race],
      ] as const)) {
        const box = await locator.boundingBox();
        assert(box, `${label}: missing ${name} bounding box`);
        assert(box.x >= frameBox.x - 1, `${label}: ${name} overflows frame left`);
        assert(box.y >= frameBox.y - 1, `${label}: ${name} overflows frame top`);
        assert(box.x + box.width <= frameBox.x + frameBox.width + 1, `${label}: ${name} overflows frame right`);
        assert(box.y + box.height <= frameBox.y + frameBox.height + 1, `${label}: ${name} overflows frame bottom`);
      }

      const sizes = await menu.host.evaluate((host) => {
        const frame = host.querySelector('.builder-menu__frame')!;
        const panel = host.querySelector('.builder-navigation')!;
        const race = panel.querySelector('[data-icon="race"]')!;
        const identity = panel.querySelector('.builder-navigation__identity')!;
        return {
          panelGutter: parseFloat(getComputedStyle(panel).paddingRight),
          identityPadding: parseFloat(getComputedStyle(identity).paddingTop),
          raceMinimum: parseFloat(getComputedStyle(race).minHeight),
          width: frame.clientWidth,
          height: frame.clientHeight,
        };
      });
      const clamp = (min: number, value: number, max: number) => Math.max(min, Math.min(value, max));
      assert(Math.abs(sizes.panelGutter - clamp(16, 0.028 * sizes.width, 42)) < 0.1,
        `${label}: panel gutter should follow the frame width`);
      assert(Math.abs(sizes.identityPadding - clamp(8, 0.024 * sizes.height, 20)) < 0.1,
        `${label}: identity padding should follow the frame height`);
      assert(Math.abs(sizes.raceMinimum - clamp(48, 0.093 * sizes.height, 56)) < 0.1,
        `${label}: Race button height should follow the frame height`);

      const overflow = await menu.panel.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      assert(overflow.scrollHeight <= overflow.clientHeight + 1,
        `${label}: panel overflows vertically (${overflow.scrollHeight} > ${overflow.clientHeight})`);
      assert(overflow.scrollWidth <= overflow.clientWidth + 1,
        `${label}: panel overflows horizontally (${overflow.scrollWidth} > ${overflow.clientWidth})`);
    };

    const assertBackdrop = async (menu: MenuParts, label: string) => {
      const info = await menu.image.evaluate((el: HTMLImageElement) => ({
        src: el.getAttribute('src'),
        complete: el.complete,
        naturalWidth: el.naturalWidth,
        naturalHeight: el.naturalHeight,
        objectFit: getComputedStyle(el).objectFit,
        objectPosition: getComputedStyle(el).objectPosition,
      }));
      assert.equal(info.src, backdropPath, `${label}: unexpected backdrop src`);
      assert(info.complete && info.naturalWidth === 1280 && info.naturalHeight === 800,
        `${label}: backdrop image failed to load (${info.naturalWidth}x${info.naturalHeight})`);
      assert.equal(info.objectFit, 'cover', `${label}: backdrop should use object-fit: cover`);
      assert.equal(info.objectPosition, '40% 21%', `${label}: backdrop should frame checkpoint 3`);
    };

    const asset = await page.request.get(backdropPath);
    assert(asset.ok(), `Failed to fetch ${backdropPath} (HTTP ${asset.status()})`);

    // Desktop verification.
    await openMenu();
    const wide = parts('#wide');
    const compact = parts('#compact');

    assert.equal(await page.evaluate(() => document.activeElement === document.body), true,
      'Expected no initial autofocus on desktop');
    await assertNoGlobalEffects('desktop initial');
    await assertBackdrop(wide, 'wide desktop');
    await assertBackdrop(compact, 'compact desktop');

    // Initial states and unique IDs.
    assert.equal(await wide.panel.isHidden(), true, '#wide should start closed');
    assert.equal(await wide.scrim.isHidden(), true, '#wide scrim should start hidden');
    assert.equal(await wide.toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await compact.panel.isVisible(), true, '#compact should start open');
    assert.equal(await compact.scrim.isVisible(), true, '#compact scrim should start visible');
    assert.equal(await compact.toggle.getAttribute('aria-expanded'), 'true');
    assert.equal((await compact.city.textContent())?.trim(), 'Paper Harbor Commons');
    assert.equal((await compact.readiness.textContent())?.trim(), 'Race-ready · 110 blocks');
    assert.equal(await compact.readiness.getAttribute('data-readiness'), 'race-ready');

    const ids = await page.evaluate(() => {
      const collect = (sel: string) => {
        const root = document.querySelector(sel)!;
        const panel = root.querySelector('[data-testid="builder-navigation"]')!;
        const toggle = root.querySelector('[data-testid="builder-navigation-toggle"]')!;
        const identity = root.querySelector('.builder-navigation__identity')!;
        return {
          panelId: panel.id,
          controls: toggle.getAttribute('aria-controls'),
          describedBy: panel.getAttribute('aria-describedby'),
          identityId: identity.id,
        };
      };
      return { wide: collect('#wide'), compact: collect('#compact') };
    });
    assert.notEqual(ids.wide.panelId, ids.compact.panelId, 'Panels must have unique IDs');
    assert.notEqual(ids.wide.identityId, ids.compact.identityId, 'Identity blocks must have unique IDs');
    assert.equal(ids.wide.controls, ids.wide.panelId);
    assert.equal(ids.wide.describedBy, ids.wide.identityId);
    assert.equal(ids.compact.controls, ids.compact.panelId);
    assert.equal(ids.compact.describedBy, ids.compact.identityId);

    const wideBox = await wide.frame.boundingBox();
    const compactBox = await compact.frame.boundingBox();
    assert(wideBox && compactBox, 'Missing example frames');
    assert(compactBox.width < wideBox.width,
      `Expected #compact (${compactBox.width}) narrower than #wide (${wideBox.width}) on desktop`);
    await assertContained(compact, 'compact desktop');

    // Open #wide concurrently with #compact.
    const wideToggleBox = await wide.toggle.boundingBox();
    await wide.toggle.click();
    assert.equal(await wide.panel.isVisible(), true, '#wide should open');
    const wideCloseBox = await wide.close.boundingBox();
    assert(wideToggleBox && wideCloseBox && Math.abs(wideCloseBox.x - wideToggleBox.x) < 1
      && Math.abs(wideCloseBox.y - wideToggleBox.y) < 1, 'The menu button should not move when the drawer opens');
    assert.equal(await wide.host.locator('.menu-button > .menu-glyph').count(), 2,
      'The example should show the real menu button, with no overlay drawn on top');
    assert.equal(await wide.frame.locator(':scope > .menu-glyph').count(), 0, 'No glyph should be laid over the frame');
    assert.equal(await wide.scrim.isVisible(), true, '#wide scrim should appear');
    assert.equal(await compact.panel.isVisible(), true, '#compact should remain open');
    assert.equal(await wide.close.evaluate((el) => document.activeElement === el), true,
      'Opening #wide should focus its Close button');
    await assertContained(wide, 'wide desktop');

    // Tabbing should not be trapped inside #wide.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
    assert.equal(await wide.panel.evaluate((el) => el.contains(document.activeElement)), false,
      'Focus should be able to leave the open menu panel');

    // Destination buttons show local visible feedback only.
    await wide.savedCities.click();
    await wide.output.filter({ hasText: 'Saved cities opens the saved-city sheet' }).waitFor();
    await wide.back.click();
    await wide.output.filter({ hasText: 'Back to menu returns to the launch screen' }).waitFor();
    await wide.race.click();
    await wide.output.filter({ hasText: 'Race opens the mode chooser' }).waitFor();
    await compact.savedCities.click();
    await compact.output.filter({ hasText: 'Saved cities opens the saved-city sheet' }).waitFor();
    await wide.output.filter({ hasText: 'Race opens the mode chooser' }).waitFor();
    await assertNoGlobalEffects('desktop after destination clicks');

    // Escape in #compact dismisses only #compact and returns focus to its toggle.
    await compact.close.focus();
    await page.keyboard.press('Escape');
    assert.equal(await compact.panel.isHidden(), true, 'Escape should close #compact');
    assert.equal(await wide.panel.isVisible(), true, 'Escape in #compact must leave #wide open');
    assert.equal(await compact.toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await compact.toggle.evaluate((el) => document.activeElement === el), true,
      'Escape should return focus to #compact toggle');

    // Scrim click dismisses #wide and returns focus to its toggle.
    const wideScrimBox = await wide.scrim.boundingBox();
    assert(wideScrimBox, '#wide scrim missing bounding box');
    await wide.scrim.click({ position: { x: wideScrimBox.width - 20, y: wideScrimBox.height / 2 } });
    assert.equal(await wide.panel.isHidden(), true, 'Scrim click should close #wide');
    assert.equal(await wide.scrim.isHidden(), true, '#wide scrim should hide after dismissal');
    assert.equal(await wide.toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await wide.toggle.evaluate((el) => document.activeElement === el), true,
      'Scrim click should return focus to #wide toggle');
    await wide.output.filter({ hasText: 'No piece placed' }).waitFor();

    // Close button dismisses #compact and returns focus to its toggle.
    await compact.toggle.click();
    await compact.close.click();
    assert.equal(await compact.panel.isHidden(), true, 'Close button should close #compact');
    assert.equal(await compact.toggle.evaluate((el) => document.activeElement === el), true,
      'Close button should return focus to #compact toggle');
    await assertNoGlobalEffects('desktop after dismissals');

    // Phone verification.
    await page.setViewportSize({ width: 390, height: 844 });
    await openMenu();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true,
      'Expected no initial autofocus on phone');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true,
      'Phone layout should not overflow horizontally');
    await assertContained(compact, 'compact phone');
    await wide.toggle.click();
    assert.equal(await wide.panel.isVisible(), true);
    assert.equal(await compact.panel.isVisible(), true);
    await assertContained(wide, 'wide phone');

    // Escape in #wide closes only #wide on phone.
    await page.keyboard.press('Escape');
    assert.equal(await wide.panel.isHidden(), true);
    assert.equal(await compact.panel.isVisible(), true);
    assert.equal(await wide.toggle.evaluate((el) => document.activeElement === el), true);

    // Scrim click closes #compact on phone.
    const compactScrimBox = await compact.scrim.boundingBox();
    assert(compactScrimBox, '#compact scrim missing bounding box');
    await compact.scrim.click({ position: { x: compactScrimBox.width - 16, y: compactScrimBox.height / 2 } });
    assert.equal(await compact.panel.isHidden(), true);
    assert.equal(await compact.toggle.evaluate((el) => document.activeElement === el), true);
    await assertNoGlobalEffects('phone end');
  }));
