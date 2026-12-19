import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { CityDefinition } from '../city/index.js';
import { DEFAULT_TUNING, type RaceTuning } from './handling.js';
import { mountMode2 } from './mountMode2.js';

const city: CityDefinition = {
  id: 'test-tuning',
  name: 'Test tuning',
  cellSize: 1,
  blocks: [-3, -2, -1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'pavement-road', rotation: 0 })),
  markers: {
    startFinish: { x: 0, z: 0 },
    routeCheckpoints: [{ x: 0, z: -3 }],
    repairSlots: [{ x: 0, z: 1 }],
  },
};

test('applies development tuning live, returns pointer focus to driving, and exports the active values', {
  timeout: 20_000,
}, async () => {
  const url = window.location.href;
  history.replaceState(null, '', '?tune');
  const root = document.createElement('div');
  document.body.append(root);
  const mode = mountMode2(root, city, { onLeave: () => {} });
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  try {
    const panel = page.getByRole('complementary', { name: 'Race tuning' });
    await expect.element(panel).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await mode.ready).toBe(true);
    const toggle = panel.getByRole('button', { name: 'Race tuning', exact: true });
    const copy = panel.getByRole('button', { name: 'Copy JSON' });
    await expect.element(copy).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true');

    const coast = panel.getByRole('slider', { name: 'Coast drag' });
    (coast.element() as HTMLInputElement).focus();
    await userEvent.keyboard('{Home}');
    await expect.element(coast).toHaveValue('0.1');
    await panel.getByRole('button', { name: 'Family Car' }).click();
    await expect.element(coast).toHaveValue(String(DEFAULT_TUNING.cars.family.coast));

    const drag = panel.getByRole('slider', { name: 'Drag', exact: true });
    const box = drag.element().getBoundingClientRect();
    await drag.click({ position: { x: box.width - 1, y: box.height / 2 } });
    await expect.element(drag).toHaveValue('2.5');
    await expect.element(page.getByRole('group', { name: 'Race controls' })).toHaveFocus();
    await expect.poll(() => mode.getRaceState().cars[0].surfaceDrag, { timeout: 5000 }).toBeGreaterThan(1.5);
    await userEvent.keyboard('[ArrowUp>]');
    await expect.poll(() => mode.getRaceState().cars[1]!.speed).toBeGreaterThan(0.1);
    await userEvent.keyboard('[/ArrowUp]');

    await copy.click();
    await expect.element(panel.getByRole('status')).toHaveTextContent('Copied');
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
    mode.dispose();
    root.remove();
    history.replaceState(null, '', url);
  }
});
