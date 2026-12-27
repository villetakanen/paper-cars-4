// @module-tag design-lighting

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

test('the Light chapter reads the game’s frame against the Northern Dusk target', { timeout: 90_000 }, () =>
  withStudioPage({ width: 1280, height: 800 }, async ({ page, open }) => {
    await open('/studio/art-direction/light/');
    await page.getByRole('heading', { name: 'Light', level: 1 }).waitFor();
    const study = page.locator('light-target');
    await study.getByRole('img', { name: /^Northern Dusk reference/ }).waitFor();
    await page.locator('light-target[data-state]').waitFor({ timeout: 45_000 });

    const readings = await study.locator('tr[data-reading]').evaluateAll((rows) =>
      rows.map((row) => ({ text: (row as HTMLElement).innerText.replace(/\s+/g, ' '), pass: row.getAttribute('data-pass') })));
    assert.equal(readings.length, 11);
    assert.deepEqual(readings.filter(({ pass }) => pass !== 'true').map(({ text }) => text), []);
    assert.match(await study.getByRole('status').innerText(), /^Light target met · 11 of 11 readings$/);
  }));
