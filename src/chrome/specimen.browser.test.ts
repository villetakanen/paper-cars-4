import { expect, it } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';

it('opens Chrome directly, operates independent specimens by keyboard, and leaves game state alone', async () => {
  const session = cdp();
  const iframe = document.createElement('iframe');
  iframe.title = 'Chrome specimen';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  const storage = () => [Object.entries(localStorage).sort(), Object.entries(sessionStorage).sort()];
  const before = storage();
  try {
    await session.send('Network.enable');
    await session.send('Network.setBlockedURLs', {
      urlPatterns: ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*']
        .map(urlPattern => ({ urlPattern, block: true })),
    });
    iframe.src = '/chrome.html';
    document.body.append(iframe);
    const specimen = page.frameLocator(page.elementLocator(iframe));
    await expect.element(specimen.getByRole('heading', { name: 'Rally Chrome', exact: true })).toBeVisible();
    await expect.element(specimen.getByRole('link', { name: 'Chrome', exact: true })).toHaveAttribute('aria-current', 'page');

    const samples = specimen.getByRole('button', { name: 'Stage ready' });
    await expect.element(samples).toHaveLength(6);
    const first = await samples.first().element() as HTMLButtonElement;
    first.focus();
    await userEvent.keyboard('{Space}');
    await expect.element(samples.first()).toHaveAttribute('aria-pressed', 'true');
    await expect.element(samples.nth(1)).toHaveAttribute('aria-pressed', 'false');
    await userEvent.keyboard('{Tab}{ArrowRight}');
    const categories = specimen.getByRole('group', { name: '4° category tabs' });
    const gravel = categories.getByRole('radio', { name: 'Gravel' });
    await expect.element(gravel).toBeChecked();
    const selected = await gravel.element();
    const style = iframe.contentWindow!.getComputedStyle(selected.nextElementSibling!);
    expect(style.outlineStyle).toBe('solid');
    expect(style.transform).toBe('none');

    const sports = await specimen.getByRole('radio', { name: 'Sports Car' }).element() as HTMLInputElement;
    sports.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect.element(specimen.getByRole('radio', { name: 'Jeep' })).toBeChecked();
    await userEvent.keyboard('{Tab}{Enter}');
    await expect.element(specimen.getByRole('status')).toHaveTextContent('Jeep · Demo only. No race started.');

    for (const [pane, telemetry] of [
      ['Time Trial HUD', ['00:38.42', 'CP 02/04', 'CP 03 · 28° right']],
      ['Player 1 HUD', ['00:24.08', 'CP 02/04', 'CP 03 · 34° left']],
      ['Player 2 HUD', ['00:24.08', 'CP 01/04', 'CP 02 · 51° right']],
    ] as const) {
      const hud = specimen.getByRole('group', { name: pane });
      for (const value of telemetry) await expect.element(hud.getByText(value, { exact: true })).toBeVisible();
    }
    const doc = iframe.contentDocument!;
    const view = iframe.contentWindow!;
    const backgrounds = [...doc.querySelectorAll('.street')].map(scene => view.getComputedStyle(scene).backgroundImage);
    expect(new Set(backgrounds).size).toBe(1);
    expect(backgrounds[0]).toContain('dusk-low-chase');
    const optical = doc.querySelector('[data-backing="hard-light"] button')!;
    expect(view.getComputedStyle(optical, '::after').mixBlendMode).toBe('hard-light');
    expect(view.getComputedStyle(optical.firstElementChild!).mixBlendMode).toBe('normal');

    iframe.style.width = '320px';
    expect(doc.documentElement.scrollWidth).toBe(doc.documentElement.clientWidth);
    for (const [car, ratings] of [
      ['Sports Car', [3, 3, 1]],
      ['Family Car', [2, 2, 2]],
      ['Jeep', [1, 1, 3]],
    ] as const) {
      const radio = await specimen.getByRole('radio', { name: car, exact: true }).element();
      const rows = [...radio.closest('label')!.querySelectorAll('.car-stat')];
      expect(rows).toHaveLength(ratings.length);
      rows.forEach((row, i) => {
        const visual = row.querySelector('.car-stat-reading')!;
        const number = visual.lastElementChild!;
        expect(number.textContent).toBe(`${ratings[i]}/3`);
        expect(number.checkVisibility()).toBe(true);
        expect(number.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right);
        expect(visual.getAttribute('aria-hidden')).toBe('true');
        expect(row.querySelector('.sr-only')?.textContent).toBe(`${ratings[i]} of 3`);
      });
    }
    expect(view.location.pathname).toBe('/chrome.html');
    expect(doc.querySelector('canvas, #app')).toBeNull();
    expect(storage()).toEqual(before);
  } finally {
    iframe.remove();
    await session.send('Network.setBlockedURLs', { urlPatterns: [] });
    await session.send('Network.disable');
  }
});

it('keeps dev-docs navigation out of the player launch menu served by index.html', async () => {
  const iframe = document.createElement('iframe');
  iframe.title = 'Paper Cars 4 game';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  iframe.src = '/index.html';
  document.body.append(iframe);
  try {
    const game = page.frameLocator(page.elementLocator(iframe));
    await expect.element(game.getByRole('button', { name: '1 Player', exact: true })).toBeVisible();
    expect(iframe.contentWindow!.location.pathname).toBe('/index.html');
    await expect.element(game.getByRole('navigation', { name: 'Dev docs' })).not.toBeInTheDocument();
    const doc = iframe.contentDocument!;
    expect(doc.querySelector('[data-dev-docs-tray]')).toBeNull();
    expect([...doc.links].some(link => /\/(chrome|cars)\.html$/.test(link.pathname))).toBe(false);
  } finally {
    iframe.remove();
  }
});
