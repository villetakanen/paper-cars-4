// @module-tag gameplay-driving

import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DEFAULT_TUNING, type RaceTuning } from './handling.js';
import { createTuningPanel } from './tuningPanel.js';

test('changes and exports a tuning draft and returns pointer focus to the race field', async () => {
  const root = document.createElement('div');
  const field = document.createElement('button');
  field.textContent = 'Race field';
  const { panel, tuning } = createTuningPanel(() => field.focus(), 'sports');
  root.append(field, panel);
  document.body.append(root);
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  try {
    const controls = page.getByRole('complementary', { name: 'Race tuning' });
    const toggle = controls.getByRole('button', { name: 'Race tuning', exact: true });
    const copy = controls.getByRole('button', { name: 'Copy JSON' });
    await expect.element(copy).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true');

    const coast = controls.getByRole('slider', { name: 'Coast drag' });
    (coast.element() as HTMLInputElement).focus();
    await userEvent.keyboard('{Home}');
    await expect.element(coast).toHaveValue('0.1');
    await controls.getByRole('button', { name: 'Family Car' }).click();
    await expect.element(coast).toHaveValue(String(DEFAULT_TUNING.cars.family.coast));

    const drag = controls.getByRole('slider', { name: 'Drag', exact: true });
    const box = drag.element().getBoundingClientRect();
    await drag.click({ position: { x: box.width - 1, y: box.height / 2 } });
    await expect.element(drag).toHaveValue('2.5');
    await expect.element(page.getByRole('button', { name: 'Race field' })).toHaveFocus();
    expect(tuning.surfaces.road.drag).toBe(2.5);
    await copy.click();
    await expect.element(controls.getByRole('status')).toHaveTextContent('Copied');
    expect(clipboard).toHaveBeenCalledTimes(1);
    const exported: RaceTuning = JSON.parse(clipboard.mock.calls[0]![0]);
    expect(exported).toEqual({
      cars: { ...DEFAULT_TUNING.cars, sports: { ...DEFAULT_TUNING.cars.sports, coast: 0.1 } },
      surfaces: { ...DEFAULT_TUNING.surfaces, road: { ...DEFAULT_TUNING.surfaces.road, drag: 2.5 } },
    });
    expect(DEFAULT_TUNING.cars.sports.coast).toBe(1.65);
    expect(DEFAULT_TUNING.surfaces.road.drag).toBe(0);
    await toggle.click();
    await expect.element(copy).not.toBeInTheDocument();
  } finally {
    clipboard.mockRestore();
    root.remove();
  }
});
