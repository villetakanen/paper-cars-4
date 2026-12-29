// @module-tag design-lookdev

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { withStudioPage } from './studioPage.ts';

const chapter = '/studio/art-direction/look-dev/';
const marker = 'LOOKDEV_TEST_INVALID_CEL_SHADER';

test('Look-Dev replaces Live with a diagnostic when a newly compiled specimen shader fails', { timeout: 90_000 }, () =>
  withStudioPage({ width: 1280, height: 800 }, async ({ page, open }) => {
    await open(chapter);
    const status = page.locator('#lookdev-status');
    await status.filter({ hasText: /^Live · |^Run pnpm dev / }).waitFor({ timeout: 45_000 });
    // The specimens run on the dev server. A built Studio shows the page with a note instead.
    if ((await status.textContent())?.startsWith('Run pnpm dev ')) {
      assert.equal(await page.locator('#lookdev-tiles canvas').count(), 0);
      return;
    }

    const lastGoodFrame = await page.evaluate((marker) => {
      const gl = WebGL2RenderingContext.prototype;
      const shaderSource = gl.shaderSource;
      // Leave the sky and shadow pass intact; break only Look-Dev's geometry fill.
      gl.shaderSource = function (shader, source) {
        shaderSource.call(this, shader, source.includes('uniform vec2 uCelBands;') ? `${source}\n#error ${marker}\n` : source);
      };
      const diagnostics: string[] = [];
      console.error = (...details: unknown[]) => {
        diagnostics.push(details[1] instanceof Error ? details[1].message : String(details[1]));
      };
      Object.assign(window, { lookDevDiagnostics: diagnostics });

      const road = document.querySelector<HTMLCanvasElement>('[data-specimen="single-road"] canvas')!;
      const frame = road.toDataURL();
      // Changing tone mapping compiles another fill program after the page was already Live.
      const toneMapping = document.querySelector<HTMLSelectElement>('#preset-toneMapping')!;
      toneMapping.value = 'neutral';
      toneMapping.dispatchEvent(new Event('change', { bubbles: true }));
      return frame;
    }, marker);

    await status.filter({
      hasText: 'Look-Dev shader failed. See the browser console for details. Reload to try again.',
    }).waitFor();
    const failed = await page.evaluate(() => ({
      flagged: document.querySelector('#lookdev-status')!.hasAttribute('data-error'),
      benchDisabled: document.querySelector<HTMLFieldSetElement>('#preset-controls')!.disabled,
      busy: document.querySelector('#lookdev-tiles')!.getAttribute('aria-busy'),
      frame: document.querySelector<HTMLCanvasElement>('[data-specimen="single-road"] canvas')!.toDataURL(),
      diagnostics: (window as unknown as { lookDevDiagnostics: string[] }).lookDevDiagnostics,
    }));
    assert.equal(failed.flagged, true);
    assert.equal(failed.benchDisabled, true);
    assert.equal(failed.busy, 'false');
    assert.equal(failed.frame, lastGoodFrame, 'The last good frame should stay on screen');
    assert.equal(failed.diagnostics.length, 1);
    assert.match(failed.diagnostics[0]!, /failed to link/);
    assert(failed.diagnostics[0]!.includes(marker));
  }));
