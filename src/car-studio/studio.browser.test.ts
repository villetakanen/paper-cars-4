import { expect, it } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';

it('opens the Cars inspector directly and switches production studies, views, and all eight paints', async () => {
  const session = cdp();
  const iframe = document.createElement('iframe');
  iframe.title = 'Car Studio';
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  const storage = () => [Object.entries(localStorage).sort(), Object.entries(sessionStorage).sort()];
  const before = storage();
  try {
    await session.send('Network.enable');
    await session.send('Network.setBlockedURLs', {
      urlPatterns: ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*']
        .map(urlPattern => ({ urlPattern, block: true })),
    });
    iframe.src = '/cars.html';
    document.body.append(iframe);
    const studio = page.frameLocator(page.elementLocator(iframe));
    const button = (name: string) => studio.getByRole('button', { name, exact: true });
    await expect.element(studio.getByRole('heading', { name: 'Car Studio' })).toBeVisible();
    await expect.element(studio.getByRole('link', { name: 'Cars', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect.element(button('Sports Car')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(button('Front ¾')).toHaveAttribute('aria-pressed', 'true');
    const paints = studio.getByRole('group', { name: 'Body paint' });
    await expect.element(paints.getByRole('button')).toHaveLength(2);

    const doc = iframe.contentDocument!;
    const canvas = doc.querySelector('canvas')!;
    // The preview has configured Three and resized the actual WebGL drawing buffer.
    await expect.poll(() => canvas.width).toBeGreaterThan(300);
    expect(canvas.getContext('webgl2')?.isContextLost()).toBe(false);
    expect(doc.querySelector<HTMLElement>('.viewport-error')!.hidden).toBe(true);
    await expect.poll(() => doc.querySelector('img')?.naturalWidth).toBeGreaterThan(0);
    await expect.element(studio.getByRole('link', { name: 'Open the full Northern Dusk reference' }))
      .toHaveAttribute('href', doc.querySelector('img')!.src);

    await expect.element(studio.getByText('A light three-door coupé inspired by the Toyota AE86.', { exact: false })).toBeVisible();
    const referenceView = button('Reference');
    await expect.element(referenceView).toHaveAccessibleDescription(
      'Reference matches the Northern Dusk view from above and behind, with the nose pointing right.',
    );
    await expect.element(referenceView).toHaveAttribute('aria-pressed', 'false');
    (referenceView.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(referenceView).toHaveAttribute('aria-pressed', 'true');
    await expect.element(button('Front ¾')).toHaveAttribute('aria-pressed', 'false');
    expect(doc.querySelector('#view-label')?.textContent).toBe('Reference');
    expect(canvas.hasAttribute('data-orbit')).toBe(false);
    await button('Front ¾').click();
    await expect.element(referenceView).toHaveAttribute('aria-pressed', 'false');

    for (const [model, status, primary, secondary, primaryRgb, secondaryRgb] of [
      ['Sports Car', '01 / Weekend rally coupé', 'Porcelain white', 'Graphite black', '232, 229, 220', '41, 43, 48'],
      ['Family Car', '02 / German saloon', 'Alpina Blue', 'Alpina Green', '33, 73, 139', '20, 96, 75'],
      ['Rally Car', '04 / Raised rally coupé', 'Red and white', 'Blue and white', '232, 69, 53', '48, 103, 218'],
      ['Jeep', '03 / Short-wheelbase 4×4', 'Olive green', 'Ochre yellow', '117, 128, 75', '195, 151, 66'],
    ] as const) {
      if (model !== 'Sports Car') await button(model).click();
      await expect.element(studio.getByRole('heading', { name: model })).toBeVisible();
      await expect.element(studio.getByText(status)).toBeVisible();
      const primaryPaint = paints.getByRole('button', { name: primary, exact: true });
      const secondaryPaint = paints.getByRole('button', { name: secondary, exact: true });
      await expect.element(primaryPaint).toHaveAttribute('aria-pressed', 'true');
      await expect.element(secondaryPaint).toHaveAttribute('aria-pressed', 'false');
      expect(canvas).toHaveAttribute('aria-label', `Live ${model} model — ${primary}`);
      expect(getComputedStyle(primaryPaint.element().querySelector('.paint-chip')!).backgroundColor).toBe(`rgb(${primaryRgb})`);
      expect(getComputedStyle(secondaryPaint.element().querySelector('.paint-chip')!).backgroundColor).toBe(`rgb(${secondaryRgb})`);

      if (model === 'Sports Car') {
        (secondaryPaint.element() as HTMLButtonElement).focus();
        await userEvent.keyboard('{Enter}');
      } else {
        await secondaryPaint.click();
      }
      await expect.element(primaryPaint).toHaveAttribute('aria-pressed', 'false');
      await expect.element(secondaryPaint).toHaveAttribute('aria-pressed', 'true');
      expect(canvas).toHaveAttribute('aria-label', `Live ${model} model — ${secondary}`);
      await expect.element(button('Front ¾')).toHaveAttribute('aria-pressed', 'true');
    }
    await expect.element(button('Family Car')).toHaveAttribute('aria-pressed', 'false');
    await button('Rear ¾').click();
    await expect.element(button('Front ¾')).toHaveAttribute('aria-pressed', 'false');
    await button('Side').click();
    await expect.element(button('Rear ¾')).toHaveAttribute('aria-pressed', 'false');
    (await button('Orbit').element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(button('Orbit')).toHaveAttribute('aria-pressed', 'true');
    expect(canvas.hasAttribute('data-orbit')).toBe(true);
    canvas.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await button('Front ¾').click();
    expect(canvas.hasAttribute('data-orbit')).toBe(false);

    iframe.style.width = '320px';
    await expect.poll(() => doc.documentElement.clientWidth).toBe(320);
    expect(doc.documentElement.scrollWidth).toBe(320);
    await referenceView.click();
    await expect.element(referenceView).toHaveAttribute('aria-pressed', 'true');
    expect(doc.querySelector('#app')).toBeNull();
    expect(storage()).toEqual(before);
  } finally {
    iframe.remove();
    await session.send('Network.setBlockedURLs', { urlPatterns: [] });
    await session.send('Network.disable');
  }
});
