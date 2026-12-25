import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createBuilderNavButton } from './builderNav.js';
import '../styles.css';

test('Builder controls use the live palette for keyboard and pointer states', { tags: ['design-colours'] }, async () => {
  const panel = document.createElement('div');
  panel.className = 'builder-navigation';
  panel.style.setProperty('--builder-right', '0px');
  panel.style.setProperty('--builder-left', '0px');
  panel.style.setProperty('--builder-top', '0px');
  panel.style.setProperty('--builder-bottom', '0px');

  const close = createBuilderNavButton('Close preview', 'close', 'preview-close');
  const cities = createBuilderNavButton('Saved cities', 'cities', 'preview-cities', true);
  const race = createBuilderNavButton('Race', 'race', 'preview-race', true);
  panel.append(close, cities, race);
  document.body.append(panel);

  try {
    const values = getComputedStyle(panel);
    expect([
      values.getPropertyValue('--ui-brand'),
      values.getPropertyValue('--ui-action'),
      values.getPropertyValue('--ui-black'),
      values.getPropertyValue('--ui-white'),
    ]).toEqual(['#00d69b', '#fcba03', '#2f3132', '#eff2f1']);
    expect(getComputedStyle(close).color).toBe('rgb(239, 242, 241)');

    close.focus();
    await expect.element(page.getByTestId('preview-close')).toHaveFocus();
    expect(getComputedStyle(close).color).toBe('rgb(252, 186, 3)');
    expect(getComputedStyle(close, '::after').borderBlockEndWidth).toBe('3px');

    await userEvent.keyboard('{Tab}');
    await expect.element(page.getByTestId('preview-cities')).toHaveFocus();
    expect(getComputedStyle(cities, '::before').backgroundColor).toBe('rgb(252, 186, 3)');

    await userEvent.keyboard('{Tab}');
    await expect.element(page.getByTestId('preview-race')).toHaveFocus();
    const racePlate = getComputedStyle(race, '::before');
    expect(racePlate.backgroundImage).toContain('rgb(0, 214, 155)');
    expect(racePlate.borderInlineStartColor).toBe('rgb(252, 186, 3)');

    panel.style.setProperty('--ui-brand', '#6c70c1');
    expect(racePlate.backgroundImage).toContain('rgb(108, 112, 193)');

    await page.getByTestId('preview-close').hover();
    expect(getComputedStyle(close).color).toBe('rgb(252, 186, 3)');
  } finally {
    panel.remove();
  }
});
