import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { type CityDefinition } from '../city/index.js';
import { mountMode2 } from './mountMode2.js';

const city: CityDefinition = {
  id: 'saved-race',
  name: 'Saved Race',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => ({ x: 8, z, pieceId: 'pavement-road', rotation: 0 })),
  markers: {
    startFinish: { x: 8, z: 0 },
    routeCheckpoints: [{ x: 8, z: -1 }, { x: 8, z: -2 }],
    repairSlots: [{ x: 8, z: 1 }],
  },
};

function keyboard(type: 'keydown' | 'keyup', ...codes: string[]): void {
  for (const code of codes) window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }));
}

test('drives both split-screen cars on the supplied city, finishes, and leaves', { timeout: 15_000 }, async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let left = false;
  const mode = mountMode2(root, city, { onLeave: () => { left = true; } });
  try {
    expect(await mode.ready).toBe(true);
    await expect.element(page.getByRole('heading', { name: city.name })).toBeVisible();
    await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
    await expect.element(page.getByRole('region', { name: 'Player 2 view' })).toBeVisible();
    expect(mode.getRaceState().cars.map(({ x, z }) => [Math.round(x), z])).toEqual([[8, 0], [8, 0]]);

    keyboard('keydown', 'KeyW', 'ArrowUp');
    await expect.poll(() => mode.getRaceState().cars.map((car) => car.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 2]);
    keyboard('keyup', 'KeyW', 'ArrowUp');
    keyboard('keydown', 'KeyS');
    await expect.element(page.getByRole('status'), { timeout: 5000 }).toHaveTextContent('Player 1 wins');
    expect(mode.getRaceState().winner).toBe(0);

    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(left).toBe(true);
    expect(root.children).toHaveLength(0);
  } finally {
    mode.dispose();
    root.remove();
  }
});

test('an unready course leaves the caller in place', () => {
  const root = document.createElement('div');
  root.textContent = 'Previous view';
  const incomplete = { ...city, markers: { ...city.markers, routeCheckpoints: [] } };
  expect(() => mountMode2(root, incomplete, { onLeave: () => {} })).toThrow(/route checkpoint/);
  expect(root.textContent).toBe('Previous view');
});
