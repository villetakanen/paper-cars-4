import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { IndustrialStudyElement } from '../../apps/studio/industrial/element.js';
import { industrialWorkshop, industrialWorkshopCity } from './fixtures/industrialWorkshop.js';
import { createPaintedScenery } from './paintedScenery.js';

vi.mock('./paintedScenery.js', { spy: true });

customElements.define('industrial-test-study', IndustrialStudyElement);

function openStudy() {
  const study = document.createElement('industrial-test-study');
  study.innerHTML = `
    <div data-viewport style="width:720px;height:400px">
      <button type="button" data-launch>Load live workshop</button>
    </div>
    <form>
      <fieldset disabled>
        <select name="seed"><option>12</option><option selected>42</option><option>87</option></select>
        <select name="rotation"><option>south</option><option>east</option></select>
        <select name="view"><option>builder</option><option>chase</option></select>
        <input type="checkbox" name="footprint" />
        <button type="reset">Reset</button>
      </fieldset>
    </form>
    <p role="status"></p>`;
  document.body.append(study);
  return {
    root: study,
    launch: study.querySelector<HTMLButtonElement>('[data-launch]')!,
    status: study.querySelector('[role="status"]')!,
    fieldset: study.querySelector('fieldset')!,
    canvas: () => study.querySelector('canvas'),
    set(name: string, value: string) {
      const select = study.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    footprint: study.querySelector<HTMLInputElement>('[name="footprint"]')!,
  };
}

const initial = 'Seed 42 · South frontage (0°) · Builder · Footprint hidden';

afterEach(() => {
  document.querySelectorAll('industrial-test-study').forEach(study => study.remove());
  vi.restoreAllMocks();
});

it('loads the production workshop on demand, compares settings and releases WebGL on removal',
  { tags: ['design-industrial'], timeout: 15_000 }, async () => {
    const draw = vi.spyOn(WebGL2RenderingContext.prototype, 'drawElements');
    const study = openStudy();
    expect(study.canvas()).toBeNull();
    expect(study.fieldset.disabled).toBe(true);
    study.launch.click();
    await expect.poll(() => study.status.textContent, { timeout: 12_000 }).toBe(initial);
    expect(draw).toHaveBeenCalled();
    expect(study.fieldset.disabled).toBe(false);
    const canvas = study.canvas()!;
    const context = canvas.getContext('webgl2')!;

    const before = draw.mock.calls.length;
    study.set('seed', '12');
    expect(study.status.textContent).toContain('Seed 12');
    study.set('seed', '87');
    expect(createPaintedScenery).toHaveBeenLastCalledWith(industrialWorkshopCity, [industrialWorkshop(87)]);
    vi.mocked(createPaintedScenery).mockClear();
    study.set('rotation', 'east');
    expect(createPaintedScenery).toHaveBeenCalledExactlyOnceWith(industrialWorkshopCity, [industrialWorkshop(87, true)]);
    study.set('view', 'chase');
    study.footprint.click();
    expect(study.status.textContent).toBe('Seed 87 · East frontage (90°) · Chase · Footprint shown');
    expect(draw.mock.calls.length).toBeGreaterThan(before);
    expect(study.canvas()).toBe(canvas);
    const beforeReset = draw.mock.calls.length;
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect.poll(() => study.status.textContent).toBe(initial);
    expect(draw.mock.calls.length).toBeGreaterThan(beforeReset);

    study.root.remove();
    expect(study.canvas()).toBeNull();
    expect(context.isContextLost()).toBe(true);
    document.body.append(study.root);
    study.launch.click();
    await expect.poll(() => study.status.textContent, { timeout: 12_000 }).toBe(initial);
    expect(study.canvas()).not.toBe(canvas);
  });

it('leaves a readable fallback when WebGL is unavailable and cancels a removed pending study',
  { tags: ['design-industrial'] }, async () => {
    const contexts = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const pending = openStudy();
    pending.launch.click();
    pending.root.remove();
    const study = openStudy();
    study.launch.click();
    await expect.poll(() => study.status.textContent).toContain('follow the written comparison');
    expect(contexts).toHaveBeenCalledExactlyOnceWith('webgl2', { antialias: expect.any(Boolean), alpha: false });
    expect(pending.canvas()).toBeNull();
    expect(study.canvas()).toBeNull();
    expect(study.fieldset.disabled).toBe(true);
    expect(study.launch.disabled).toBe(false);
  });
