// @module-tag design-lookdev

import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cdp } from 'vitest/browser';

let importShimId: string;

beforeAll(async () => {
  // Vitest wraps imports on its Vite server, but standalone iframe documents have no mock runner.
  const session = cdp();
  await session.send('Page.enable');
  const { identifier } = await session.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      globalThis.__vitest_browser_runner__ ??= { wrapDynamicImport: (load, specifier) => load(specifier) };
    `,
  });
  importShimId = identifier;
});

afterAll(async () => {
  const session = cdp();
  if (importShimId) await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: importShimId });
  await session.send('Page.disable');
});

function openLookDev() {
  const iframe = document.createElement('iframe');
  iframe.title = 'Look-Dev smoke test';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  iframe.src = '/lookdev.html';
  document.body.append(iframe);
  return iframe;
}

function pageStatus(iframe: HTMLIFrameElement) {
  return iframe.contentDocument?.querySelector('#lookdev-status');
}

function setInput(input: HTMLInputElement | HTMLSelectElement, value: string, event = 'input') {
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
}

it('replaces Live with a diagnostic when a newly compiled specimen shader fails', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toMatch(/^Live · /);
    const doc = iframe.contentDocument!;
    const win = iframe.contentWindow as Window & typeof globalThis;
    const gl = win.WebGL2RenderingContext.prototype;
    const shaderSource = gl.shaderSource;
    const marker = 'LOOKDEV_TEST_INVALID_CEL_SHADER';
    const sourceSpy = vi.spyOn(gl, 'shaderSource').mockImplementation(function (this: WebGL2RenderingContext, shader, source) {
      // Leave the sky and shadow pass intact; break only Look-Dev's geometry fill.
      shaderSource.call(this, shader, source.includes('uniform vec2 uCelBands;') ? `${source}\n#error ${marker}\n` : source);
    });
    const diagnostic = vi.spyOn(win.console, 'error').mockImplementation(() => {});
    try {
      const road = doc.querySelector<HTMLCanvasElement>('[data-specimen="single-road"] canvas')!;
      const lastGoodFrame = road.toDataURL();
      // Changing tone mapping compiles another fill program after the page was already Live.
      setInput(doc.querySelector<HTMLSelectElement>('#preset-toneMapping')!, 'neutral', 'change');
      await expect.poll(() => pageStatus(iframe)?.textContent).toBe(
        'Look-Dev shader failed. See the browser console for details. Reload to try again.');
      expect(pageStatus(iframe)?.hasAttribute('data-error')).toBe(true);
      expect(doc.querySelector<HTMLFieldSetElement>('#preset-controls')!.disabled).toBe(true);
      expect(doc.querySelector('#lookdev-tiles')?.getAttribute('aria-busy')).toBe('false');
      expect(road.toDataURL()).toBe(lastGoodFrame);
      expect(diagnostic).toHaveBeenCalledTimes(1);
      const error = diagnostic.mock.calls[0]?.[1] as Error;
      expect(error.message).toMatch(/failed to link/);
      expect(error.message).toContain(marker);
    } finally {
      sourceSpy.mockRestore();
      diagnostic.mockRestore();
    }
  } finally {
    iframe.remove();
  }
}, 18_000);
