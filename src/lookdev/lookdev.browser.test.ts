import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';

const live = 'Live · 16 specimens · Draft preset';
let importShimId: string;

beforeAll(async () => {
  // Vitest wraps imports on its Vite server, but standalone iframe documents have no mock runner.
  const session = cdp();
  await session.send('Page.enable');
  const { identifier } = await session.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      globalThis.__vitest_browser_runner__ ??= { wrapDynamicImport: (load, specifier) => load(specifier) };
      const identities = {
        hardware: 'ANGLE (Apple, Apple M2, Metal)',
        software: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)',
      };
      const identity = identities[window.name];
      if (identity) {
        const gl = WebGL2RenderingContext.prototype;
        const { getExtension, getParameter } = gl;
        const renderer = 0x9246;
        gl.getExtension = function (name) {
          if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: renderer };
          return getExtension.call(this, name);
        };
        gl.getParameter = function (parameter) {
          if (parameter === renderer) return identity;
          return getParameter.call(this, parameter);
        };
      }
    `,
  });
  importShimId = identifier;
});

afterAll(async () => {
  const session = cdp();
  if (importShimId) await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: importShimId });
  await session.send('Page.disable');
});

function openLookDev(identity?: 'hardware' | 'software') {
  const iframe = document.createElement('iframe');
  iframe.title = 'Look-Dev smoke test';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  if (identity) iframe.name = identity;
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

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  const { data } = canvas.getContext('2d')!.getImageData(
    Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1);
  return { red: data[0]!, green: data[1]!, blue: data[2]! };
}

// Sample bare ground just past the side-view bumper, across the cast shadow's edge.
const heroShadowColumn = 0.985;
const heroShadowStart = 0.58;
const heroShadowEnd = 0.67;

function heroShadowContrast(hero: HTMLCanvasElement) {
  return pixel(hero, heroShadowColumn, heroShadowEnd).green - pixel(hero, heroShadowColumn, heroShadowStart).green;
}

function assertHeroFillAndShadow(hero: HTMLCanvasElement) {
  // Porcelain white Sports Car panels, away from the glass, trim and ink.
  for (const [x, y] of [[0.19, 0.60], [0.77, 0.55]] as const) {
    const { red, green, blue } = pixel(hero, x, y);
    expect(Math.min(red, green, blue)).toBeGreaterThan(165);
    expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(35);
  }
  const contrast = heroShadowContrast(hero);
  expect(contrast).toBeGreaterThan(20);
  // Most of the shadow-to-lit jump must happen within three CSS pixels.
  const step = 3 / hero.getBoundingClientRect().height;
  let steepest = 0;
  for (let y = Math.floor(hero.height * heroShadowStart); y < hero.height * heroShadowEnd; y++) {
    const v = y / hero.height;
    steepest = Math.max(steepest, pixel(hero, heroShadowColumn, v + step).green - pixel(hero, heroShadowColumn, v).green);
  }
  expect(steepest).toBeGreaterThan(contrast * 0.8);
}

function sampleColors(canvas: HTMLCanvasElement): number {
  const sample = document.createElement('canvas');
  sample.width = 32;
  sample.height = 18;
  const context = sample.getContext('2d')!;
  context.drawImage(canvas, 0, 0, sample.width, sample.height);
  const { data } = context.getImageData(0, 0, sample.width, sample.height);
  const colors = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    colors.add(((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4));
  }
  return colors.size;
}

it('loads the dev page, paints each specimen on scroll and tunes a resettable draft', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const canvases = [...doc.querySelectorAll<HTMLCanvasElement>('.tile-frame canvas')];
    expect(canvases).toHaveLength(16);
    const single = doc.querySelector<HTMLCanvasElement>('#single-road canvas')!;
    const roadCamera = doc.querySelector<HTMLSelectElement>('#single-road-camera')!;
    single.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(single)).toBeGreaterThan(5);
    const edges = doc.querySelector<HTMLSelectElement>('#road-edges')!;
    const originalRoad = single.toDataURL();
    for (const [value, name] of [['1', 'Overhead'], ['2', 'Curb height'], ['0', 'Three-quarter']] as const) {
      const before = single.toDataURL();
      setInput(roadCamera, value, 'change');
      expect(single.getAttribute('aria-label')).toContain(`City Kit Roads · Straight, ${name}`);
      await expect.poll(() => single.toDataURL() !== before).toBe(true);
      if (name === 'Overhead') {
        // Sample the raised pavement and a lane away from the centre stripe.
        const stone = pixel(single, 1 / 6, 0.1);
        const grass = pixel(single, 0.5, 0.1);
        expect(grass.green).toBeGreaterThan(grass.blue);
        expect(grass.green).toBeLessThan(stone.green - 50);
        expect(pixel(single, 1 / 6, 0.9)).toEqual(stone);
        expect(pixel(single, 0.5, 0.9)).toEqual(grass);
        expect(pixel(single, 5 / 6, 0.1)).toEqual(stone);
        expect(pixel(single, 5 / 6, 0.9)).toEqual(grass);
        const asphalt = pixel(single, 0.5, 0.35);
        expect(pixel(single, 1 / 6, 0.35)).toEqual(asphalt);
        expect(pixel(single, 5 / 6, 0.35)).toEqual(asphalt);
        // Allow a faint sunset tint while keeping stone below 10% HSV saturation.
        // The original peach cast was 33% saturated.
        const darkest = Math.min(stone.red, stone.green, stone.blue);
        const brightest = Math.max(stone.red, stone.green, stone.blue);
        expect(darkest).toBeGreaterThan(185);
        expect(darkest).toBeGreaterThan(0.9 * brightest);
        expect(asphalt.blue).toBeGreaterThan(asphalt.red + 8);
      }
    }
    expect(single.toDataURL() === originalRoad).toBe(true);
    setInput(edges, '2', 'change');
    await expect.poll(() => single.toDataURL() !== originalRoad).toBe(true);
    expect(single.getAttribute('aria-label')).toBe('City Kit Roads · Straight, Three-quarter, Pavement + grass');
    setInput(edges, 'all', 'change');
    await expect.poll(() => single.toDataURL() === originalRoad).toBe(true);
    for (const canvas of canvases) {
      canvas.scrollIntoView({ block: 'center' });
      await expect.poll(() => sampleColors(canvas), { timeout: 3_000 }).toBeGreaterThan(5);
      expect(canvas.width).toBe(Math.round(canvas.getBoundingClientRect().width * iframe.contentWindow!.devicePixelRatio));
    }

    // Compare the same preset throughout the camera cycle, before any slider edits.
    const bend = doc.querySelector<HTMLElement>('[data-specimen="terrain-bend"]')!;
    const bendCanvas = bend.querySelector('canvas')!;
    const cameraPicker = bend.querySelector<HTMLSelectElement>('#terrain-bend-camera')!;
    const reference = bend.querySelector<HTMLImageElement>('figure img')!;
    expect([...cameraPicker.options].map(option => option.text)).toEqual([
      'Low chase', 'Elevated chase', 'Builder height',
    ]);
    bendCanvas.scrollIntoView({ block: 'center' });
    await expect.poll(() => reference.complete && reference.naturalWidth > 0).toBe(true);
    expect(bendCanvas.getAttribute('aria-label')).toBe('Cutbank Bend, Low chase');
    const lowFrame = bendCanvas.toDataURL();
    for (const [value, name] of [['1', 'Elevated chase'], ['2', 'Builder height'], ['0', 'Low chase']] as const) {
      const before = bendCanvas.toDataURL();
      setInput(cameraPicker, value, 'change');
      expect(bendCanvas.getAttribute('aria-label')).toBe(`Cutbank Bend, ${name}`);
      await expect.poll(() => bendCanvas.toDataURL() !== before, { timeout: 5_000 }).toBe(true);
    }
    expect(bendCanvas.toDataURL() === lowFrame).toBe(true);

    const hero = doc.querySelector<HTMLCanvasElement>('[data-specimen="hero-car"] canvas')!;
    assertHeroFillAndShadow(hero);
    hero.scrollIntoView({ block: 'center' });
    const sun = doc.querySelector<HTMLInputElement>('#preset-sunElevation')!;
    const reset = doc.querySelector<HTMLButtonElement>('#reset-preset')!;
    // Raising the sun shortens the cast shadow: the same ground point becomes lit.
    setInput(sun, '80');
    await expect.poll(() => Math.abs(heroShadowContrast(hero))).toBeLessThan(3);
    reset.click();
    await expect.poll(() => heroShadowContrast(hero)).toBeGreaterThan(20);
    const heroBefore = hero.toDataURL();
    const presetJson = doc.querySelector<HTMLTextAreaElement>('#preset-json')!;
    const original = presetJson.value;
    const slider = doc.querySelector<HTMLInputElement>('#preset-heroWidth')!;
    setInput(slider, '4.9');
    expect(JSON.parse(presetJson.value).heroWidth).toBe(4.9);
    await expect.poll(() => hero.toDataURL(), { timeout: 3_000 }).not.toBe(heroBefore);
    expect(presetJson.readOnly).toBe(true);
    reset.click();
    expect(presetJson.value).toBe(original);

    const notes = doc.querySelector<HTMLTextAreaElement>('#asset-notes')!.value;
    expect(notes).toContain('official Kenney Road Block Kit 2.0: APPROVED');
    expect(notes).toContain('Broadleaf (tree.glb), pine (tree-pine.glb), gray rock cluster (rocks-grey.glb)');
    expect(notes).toContain('CC0 1.0');
    expect(notes).toContain('APPROVED — Gate 0 asset disposition');

    const toggles = doc.querySelectorAll<HTMLInputElement>('.speed-toggle input');
    expect(toggles).toHaveLength(1);
    expect(doc.querySelectorAll('.speed-lines[data-active]')).toHaveLength(0);
    toggles[0]!.click();
    expect(doc.querySelector('[data-specimen="low-chase"] .speed-lines[data-active]')).not.toBeNull();
  } finally {
    iframe.remove();
  }
}, 35_000);

it('keeps both Kenney turns continuous across the three edge treatments', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    for (const [id, span] of [['road-bend', 1], ['road-curve', 2]] as const) {
      const canvas = doc.querySelector<HTMLCanvasElement>(`#${id} canvas`)!;
      canvas.scrollIntoView({ block: 'center' });
      setInput(doc.querySelector<HTMLSelectElement>(`#${id}-camera`)!, '1', 'change');
      // At the apex, inspect the middle of each pavement and the adjacent lane.
      const sample = (pane: number, offset: number) => {
        const radius = span - 0.5 + offset;
        const delta = (radius * Math.SQRT1_2 - span / 2) / (1.12 * span);
        return pixel(canvas, (pane + 0.5) / 3 + delta * canvas.height / canvas.width, 0.5 - delta);
      };
      await expect.poll(() => sample(0, 0.45).red).toBeGreaterThan(185);
      for (const side of [-1, 1]) {
        const stone = sample(0, side * 0.45);
        const grass = sample(1, side * 0.45);
        expect(stone.red).toBeGreaterThan(185);
        expect(grass.green).toBeGreaterThan(grass.blue);
        expect(sample(2, side * 0.45)).toEqual(side < 0 ? grass : stone);
        for (const pane of [0, 1, 2]) {
          const lane = sample(pane, side * 0.2);
          expect(lane.blue).toBeGreaterThan(lane.red + 8);
        }
      }
    }
  } finally {
    iframe.remove();
  }
}, 25_000);

it('shows Market Corner from both streets and keeps a paved path to the shops', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const canvas = doc.querySelector<HTMLCanvasElement>('#market-corner canvas')!;
    const camera = doc.querySelector<HTMLSelectElement>('#market-corner-camera')!;
    canvas.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(canvas)).toBeGreaterThan(5);
    const builder = canvas.toDataURL();
    for (const [value, name] of [['1', 'Driver'], ['2', 'Frontage'], ['3', 'Side street'], ['4', 'Overhead']] as const) {
      const before = canvas.toDataURL();
      setInput(camera, value, 'change');
      expect(canvas.getAttribute('aria-label')).toContain(name);
      await expect.poll(() => canvas.toDataURL() !== before).toBe(true);
    }
    // The building shadow crosses this join at z = -1. Compare like-lit
    // parts of the kerb and plaza on either side of the shadow boundary.
    const paving = (x: number, z: number) => pixel(canvas,
      0.5 + (x + 1) * canvas.height / (4.05 * canvas.width), 0.5 + (z + 1) / 4.05);
    for (const z of [-0.7, -1.2]) {
      const kerb = paving(-0.44, z);
      for (const x of [-0.48, -0.52, -0.54]) expect(paving(x, z)).toEqual(kerb);
    }
    expect(paving(-0.44, -1.2).red).toBeGreaterThan(170);
    expect(paving(-0.44, -0.7).red).toBeLessThan(120);
    setInput(camera, '0', 'change');
    await expect.poll(() => canvas.toDataURL() === builder).toBe(true);
  } finally {
    iframe.remove();
  }
});

it('links the park loop to paved junctions and a marked crossing in the street study', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const canvas = doc.querySelector<HTMLCanvasElement>('#connected-street canvas')!;
    const camera = doc.querySelector<HTMLSelectElement>('#connected-street-camera')!;
    canvas.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(canvas)).toBeGreaterThan(5);
    const overview = canvas.toDataURL();
    setInput(camera, '1', 'change');
    await expect.poll(() => canvas.toDataURL() !== overview).toBe(true);
    // The overhead frame spans 6.6 tiles vertically, with the origin at its centre.
    const at = (x: number, z: number) => pixel(canvas,
      0.5 + x * canvas.height / (6.6 * canvas.width), 0.5 + z / 6.6);
    for (const z of [-2, 2]) {
      // Trace a lane from the grass loop across both junctions.
      for (let x = -3.4; x < 3.5; x += 0.05) {
        const lane = at(x, z + 0.15);
        expect(lane.blue).toBeGreaterThan(lane.red);
      }
      const grass = at(-3, z + 0.45);
      expect(grass.green).toBeGreaterThan(grass.blue);
      const stone = at(0, z + 0.45);
      expect(stone.red).toBeGreaterThan(185);
      expect(at(-1.65, z + 0.45).red).toBeCloseTo(stone.red, -1);
    }
    expect(at(1, 0).red).toBeGreaterThan(at(1, 0.1).red + 15);
    for (const value of ['2', '3', '4', '0']) {
      const before = canvas.toDataURL();
      setInput(camera, value, 'change');
      await expect.poll(() => canvas.toDataURL() !== before).toBe(true);
    }
    expect(canvas.toDataURL() === overview).toBe(true);
  } finally {
    iframe.remove();
  }
}, 25_000);

it('tunes slate shadows and the chase horizon while bypassing post-processing on software WebGL', async () => {
  const iframe = openLookDev('software');
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const tint = doc.querySelector<HTMLInputElement>('#preset-shadowTint')!;
    const ridges = doc.querySelector<HTMLInputElement>('#preset-horizonRidgeStrength')!;
    const reset = doc.querySelector<HTMLButtonElement>('#reset-preset')!;
    expect(tint.value).toBe('#505a76');
    const chase = doc.querySelector<HTMLCanvasElement>('[data-specimen="low-chase"] canvas')!;
    for (const id of ['builder-overview', 'low-chase']) {
      const canvas = doc.querySelector<HTMLCanvasElement>(`[data-specimen="${id}"] canvas`)!;
      canvas.scrollIntoView({ block: 'center' });
      await expect.poll(() => sampleColors(canvas), { timeout: 5_000 }).toBeGreaterThan(5);
      reset.click();
      // Same bench, different scenes: wait for a cast-shadow response in each rendered image.
      const before = canvas.toDataURL();
      setInput(tint, '#ae4266');
      await expect.poll(() => canvas.toDataURL(), { timeout: 5_000 }).not.toBe(before);
      reset.click();
      await expect.poll(() => canvas.toDataURL(), { timeout: 5_000 }).toBe(before);
    }
    const layeredSky = chase.toDataURL();
    const presetJson = doc.querySelector<HTMLTextAreaElement>('#preset-json')!;
    const win = iframe.contentWindow!;
    for (const [key, boundary] of [['bloomStrength', 'min'], ['fadeStart', 'min'], ['fadeStrength', 'max']] as const) {
      const input = doc.querySelector<HTMLInputElement>(`#preset-${key}`)!;
      const before = input.value;
      setInput(input, input[boundary]);
      expect(input.value).not.toBe(before);
      expect(JSON.parse(presetJson.value)[key]).toBe(Number(input.value));
      await new Promise<void>(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
      expect(chase.toDataURL(), key).toBe(layeredSky);
    }
    setInput(ridges, '0');
    await expect.poll(() => chase.toDataURL(), { timeout: 5_000 }).not.toBe(layeredSky);
    setInput(ridges, '1');
    await expect.poll(() => chase.toDataURL(), { timeout: 5_000 }).toBe(layeredSky);
    expect(pageStatus(iframe)?.hasAttribute('data-error')).toBe(false);
  } finally {
    iframe.remove();
  }
}, 35_000);

it('redraws the chase specimen when each post-processing slider changes', async () => {
  const iframe = openLookDev('hardware');
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const gl = doc.createElement('canvas').getContext('webgl2')!;
    const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info')!;
    expect(gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL)).toBe('ANGLE (Apple, Apple M2, Metal)');
    expect(gl.getExtension('EXT_color_buffer_float')).not.toBeNull();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const chase = doc.querySelector<HTMLCanvasElement>('[data-specimen="low-chase"] canvas')!;
    chase.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(chase), { timeout: 5_000 }).toBeGreaterThan(5);
    const baseline = chase.toDataURL();
    const reset = doc.querySelector<HTMLButtonElement>('#reset-preset')!;
    const presetJson = doc.querySelector<HTMLTextAreaElement>('#preset-json')!;
    const original = presetJson.value;
    for (const [key, boundary] of [
      ['bloomThreshold', 'max'],
      ['bloomStrength', 'min'],
      ['bloomRadius', 'max'],
      ['fadeStart', 'max'],
      ['fadeStrength', 'min'],
    ] as const) {
      const input = doc.querySelector<HTMLInputElement>(`#preset-${key}`)!;
      setInput(input, input[boundary]);
      expect(JSON.parse(presetJson.value)[key]).toBe(Number(input.value));
      await expect.poll(() => chase.toDataURL(), { timeout: 4_000, message: key }).not.toBe(baseline);
      reset.click();
      expect(presetJson.value).toBe(original);
      await expect.poll(() => chase.toDataURL(), { timeout: 4_000, message: key }).toBe(baseline);
    }
    expect(pageStatus(iframe)?.hasAttribute('data-error')).toBe(false);
  } finally {
    iframe.remove();
  }
}, 35_000);

it('replaces Live with a diagnostic when a newly compiled specimen shader fails', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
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

it('changes the actual car fill when a cel band crosses the side panel light angle', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const hero = doc.querySelector<HTMLCanvasElement>('[data-specimen="hero-car"] canvas')!;
    hero.scrollIntoView({ block: 'center' });
    const panelBlue = () => pixel(hero, 0.76, 0.52).blue;
    await expect.poll(panelBlue).toBeGreaterThan(100);
    const lit = panelBlue();
    // Moving the high band from 0.57 to 0.95 should demote it to the mid band.
    setInput(doc.querySelector<HTMLInputElement>('#preset-highBand')!, '0.95');
    await expect.poll(panelBlue).toBeLessThan(lit - 12);
  } finally {
    iframe.remove();
  }
}, 18_000);

it('shares the dev-docs tray and follows its links in both directions', async () => {
  const session = cdp();
  const iframe = document.createElement('iframe');
  iframe.title = 'Dev docs navigation';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';

  try {
    // Keep the Typography stylesheet from waiting on third-party font servers in CI.
    await session.send('Network.enable');
    await session.send('Network.setBlockedURLs', {
      urlPatterns: ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*']
        .map(urlPattern => ({ urlPattern, block: true })),
    });
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    iframe.src = '/typography.html';
    document.body.append(iframe);

    const tray = page.frameLocator(page.elementLocator(iframe)).getByRole('navigation', { name: 'Dev docs' });
    const typography = tray.getByRole('link', { name: 'Typography', exact: true });
    const lookDev = tray.getByRole('link', { name: 'Look-Dev', exact: true });
    const chrome = tray.getByRole('link', { name: 'Chrome', exact: true });
    const cars = tray.getByRole('link', { name: 'Cars', exact: true });
    async function expectTray(path: string, current: typeof typography) {
      await expect.poll(() => iframe.contentWindow?.location.pathname).toBe(path);
      await expect.element(tray.getByRole('link')).toHaveLength(4);
      await expect.element(current).toHaveAttribute('aria-current', 'page');
      for (const other of [typography, lookDev, chrome, cars].filter(link => link !== current)) {
        await expect.element(other).not.toHaveAttribute('aria-current');
      }
    }

    await expectTray('/typography.html', typography);
    await expect.element(typography).toHaveStyle({ textDecorationLine: 'underline' });
    await expect.element(lookDev).toHaveStyle({ textDecorationLine: 'none' });
    await chrome.click();
    await expectTray('/chrome.html', chrome);
    await cars.click();
    await expectTray('/cars.html', cars);
    await lookDev.click();
    await expectTray('/lookdev.html', lookDev);
    await chrome.click();
    await expectTray('/chrome.html', chrome);
    await typography.click();
    await expectTray('/typography.html', typography);
  } finally {
    iframe.remove();
    await session.send('Emulation.setEmulatedMedia', { features: [] });
    await session.send('Network.setBlockedURLs', { urlPatterns: [] });
    await session.send('Network.disable');
  }
}, 30_000);

it('keeps both mountain approaches connected to the bend across camera changes', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const canvas = doc.querySelector<HTMLCanvasElement>('#mountain-road canvas')!;
    const camera = doc.querySelector<HTMLSelectElement>('#mountain-road-camera')!;
    canvas.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(canvas)).toBeGreaterThan(5);
    const valley = canvas.toDataURL();
    for (const value of ['1', '2', '3', '4', '0']) {
      const before = canvas.toDataURL();
      setInput(camera, value, 'change');
      await expect.poll(() => canvas.toDataURL() !== before).toBe(true);
      if (value !== '1') continue;
      // Overhead spans ten tiles. Follow one lane across all four seams.
      const lane = (x: number, z: number) => pixel(canvas,
        0.5 + (x + 1.5) * canvas.height / (10 * canvas.width), 0.5 + (z - 1.5) / 10);
      for (let t = 0.95; t <= 5.3; t += 0.05) {
        for (const color of [lane(-t, -0.35), lane(0.35, t)]) {
          expect(color.blue).toBeGreaterThan(color.red);
        }
      }
    }
    expect(canvas.toDataURL() === valley).toBe(true);
  } finally {
    iframe.remove();
  }
}, 25_000);

it('shows the yellow bend markers on the outer bank in both directions', async () => {
  const iframe = openLookDev();
  try {
    await expect.poll(() => pageStatus(iframe)?.textContent, { timeout: 12_000 }).toBe(live);
    const doc = iframe.contentDocument!;
    const canvas = doc.querySelector<HTMLCanvasElement>('#pass-furniture canvas')!;
    const camera = doc.querySelector<HTMLSelectElement>('#pass-furniture-camera')!;
    canvas.scrollIntoView({ block: 'center' });
    await expect.poll(() => sampleColors(canvas)).toBeGreaterThan(5);
    for (const value of ['3', '5']) {
      const before = canvas.toDataURL();
      setInput(camera, value, 'change');
      await expect.poll(() => canvas.toDataURL() !== before).toBe(true);
      const width = Math.floor(canvas.width / 2);
      const { data } = canvas.getContext('2d')!.getImageData(value === '3' ? 0 : width,
        canvas.height * 0.4, width, canvas.height * 0.15);
      let yellow = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 220 && data[i + 1]! > 145 && data[i + 2]! < 90) yellow++;
      }
      expect(yellow).toBeGreaterThan(20);
    }
  } finally {
    iframe.remove();
  }
}, 25_000);
