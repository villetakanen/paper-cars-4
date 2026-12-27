// @module-tag design-chrome

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

const chapter = '/studio/interface/chrome/';

test('Rally Chrome runs independent specimens by keyboard and leaves game state alone', { timeout: 90_000 }, () =>
  withStudioPage({ width: 1280, height: 800 }, async ({ page, open }) => {
    // The specimen has to hold its layout on fallback fonts.
    await page.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
    const storage = () => page.evaluate(() =>
      [Object.entries(localStorage).sort(), Object.entries(sessionStorage).sort()]);

    await open(chapter);
    const before = await storage();
    await page.getByRole('heading', { level: 1, name: 'Rally Chrome', exact: true }).waitFor();

    // The Studio drawer is the way between the studies.
    await page.getByRole('button', { name: 'Open Studio menu', exact: true }).click();
    const index = page.getByRole('navigation', { name: 'Studio index', exact: true });
    assert.equal(await index.getByRole('link', { name: 'Rally Chrome', exact: true }).getAttribute('aria-current'), 'page');
    for (const name of ['Typography', 'Look-Dev', 'Cars']) {
      await index.getByRole('link', { name, exact: true }).waitFor();
    }
    await page.keyboard.press('Escape');

    const specimen = page.locator('.chrome-sheet');
    const samples = specimen.getByRole('button', { name: 'Stage ready' });
    assert.equal(await samples.count(), 6);
    await samples.first().focus();
    await page.keyboard.press('Space');
    assert.equal(await samples.first().getAttribute('aria-pressed'), 'true');
    assert.equal(await samples.nth(1).getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight');
    const gravel = specimen.getByRole('group', { name: '4° category tabs' }).getByRole('radio', { name: 'Gravel' });
    assert(await gravel.isChecked(), 'Arrow keys should move the category selection');
    const plate = await gravel.evaluate((radio) => {
      const style = getComputedStyle(radio.nextElementSibling!);
      return { outline: style.outlineStyle, transform: style.transform };
    });
    assert.deepEqual(plate, { outline: 'solid', transform: 'none' });

    await specimen.getByRole('radio', { name: 'Sports Car' }).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert(await specimen.getByRole('radio', { name: 'Jeep' }).isChecked(), 'Arrow keys should reach the Jeep');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await specimen.locator('#stage-status').filter({ hasText: 'Jeep · Demo only. No race started.' }).waitFor();

    for (const [pane, telemetry] of [
      ['Time Trial HUD', ['00:38.42', 'CP 02/04', 'CP 03 · 28° right']],
      ['Player 1 HUD', ['00:24.08', 'CP 02/04', 'CP 03 · 34° left']],
      ['Player 2 HUD', ['00:24.08', 'CP 01/04', 'CP 02 · 51° right']],
    ] as const) {
      const hud = specimen.getByRole('group', { name: pane });
      for (const value of telemetry) await hud.getByText(value, { exact: true }).waitFor();
    }

    const surfaces = await specimen.evaluate((sheet) => {
      const optical = sheet.querySelector('[data-backing="hard-light"] button')!;
      return {
        backgrounds: [...new Set([...sheet.querySelectorAll('.street')].map((scene) => getComputedStyle(scene).backgroundImage))],
        sheen: getComputedStyle(optical, '::after').mixBlendMode,
        label: getComputedStyle(optical.firstElementChild!).mixBlendMode,
      };
    });
    assert.equal(surfaces.backgrounds.length, 1, 'Every study should reuse one street frame');
    assert.match(surfaces.backgrounds[0]!, /dusk-low-chase/);
    assert.equal(surfaces.sheen, 'hard-light');
    assert.equal(surfaces.label, 'normal');

    await page.setViewportSize({ width: 320, height: 800 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      'The specimen should not scroll sideways on a narrow phone');
    for (const [car, ratings] of [
      ['Sports Car', [3, 3, 1]],
      ['Family Car', [2, 2, 2]],
      ['Jeep', [1, 1, 3]],
    ] as const) {
      const rows = await specimen.getByRole('radio', { name: car, exact: true }).evaluate((radio) =>
        [...radio.closest('label')!.querySelectorAll('.car-stat')].map((row) => {
          const visual = row.querySelector('.car-stat-reading')!;
          const number = visual.lastElementChild!;
          return {
            number: number.textContent,
            visible: number.checkVisibility(),
            inside: number.getBoundingClientRect().right <= row.getBoundingClientRect().right,
            hidden: visual.getAttribute('aria-hidden'),
            spoken: row.querySelector('.sr-only')?.textContent,
          };
        }));
      assert.deepEqual(rows, ratings.map((rating) => ({
        number: `${rating}/3`, visible: true, inside: true, hidden: 'true', spoken: `${rating} of 3`,
      })), `${car} ratings`);
    }

    assert.equal(new URL(page.url()).pathname, chapter);
    assert.equal(await page.locator('canvas, #app').count(), 0, 'The specimen should not mount the game');
    assert.deepEqual(await storage(), before, 'The specimen changed saved state');
  }));
