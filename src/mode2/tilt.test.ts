import { afterEach, expect, test, vi } from 'vitest';
import { createTilt } from './tilt.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function device(angle: number, requestPermission?: () => Promise<PermissionState>) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const screen = { orientation: { angle } };
  const target = Object.assign(new EventTarget(), { screen });
  const removeListener = vi.spyOn(target, 'removeEventListener');
  vi.stubGlobal('window', target);
  vi.stubGlobal('DeviceOrientationEvent', { requestPermission });
  function sample(beta: number | null, gamma: number | null): void {
    target.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma }));
  }
  return { sample, screen, removeListener };
}

test.each([{ angle: 90, sign: 1 }, { angle: 270, sign: -1 }])(
  'steers from a near-upright landscape grip at $angle degrees',
  async ({ angle, sign }) => {
    const { sample } = device(angle);
    const tilt = createTilt();
    const ready = tilt.start();
    sample(sign * 8, sign * 87);
    expect(await ready).toBe(true);
    expect(tilt.read()).toBe(0);
    tilt.recenter();

    sample(sign * 11, sign * 87);
    vi.advanceTimersByTime(600);
    expect(tilt.read()).toBe(0);

    sample(sign * 22, sign * 87);
    vi.advanceTimersByTime(35);
    expect(tilt.read()).toBeGreaterThan(0);
    expect(tilt.read()).toBeLessThan(10 / 21);
    vi.advanceTimersByTime(600);
    expect(tilt.read()).toBeCloseTo(10 / 21);

    sample(sign * -17, sign * 87);
    vi.advanceTimersByTime(1000);
    expect(tilt.read()).toBe(-1);
    sample(sign * 33, sign * 87);
    vi.advanceTimersByTime(1000);
    expect(tilt.read()).toBe(1);

    tilt.recenter();
    expect(tilt.read()).toBe(0);
    sample(sign * 23, sign * 87);
    vi.advanceTimersByTime(1000);
    expect(tilt.read()).toBeCloseTo(-6 / 21);
    tilt.dispose();
    expect(tilt.read()).toBe(0);
  },
);

test('recentering across a landscape rotation waits for a sample in that orientation', async () => {
  const { sample, screen } = device(0);
  const tilt = createTilt();
  const ready = tilt.start();
  sample(70, 0);
  expect(await ready).toBe(true);
  screen.orientation.angle = 90;
  tilt.recenter();
  sample(10, 70);
  expect(tilt.read()).toBe(0);
  sample(25, 70);
  vi.advanceTimersByTime(1000);
  expect(tilt.read()).toBeCloseTo(11 / 21);
  tilt.dispose();
});

test('invokes motion permission before yielding and falls back on denial', async () => {
  const request = vi.fn(async () => 'denied' as const);
  device(90, request);
  const tilt = createTilt();
  const ready = tilt.start();
  expect(request).toHaveBeenCalledOnce();
  expect(await ready).toBe(false);
  tilt.dispose();
});

test('ignores invalid samples and unregisters on setup timeout', async () => {
  const { sample, removeListener } = device(90);
  const tilt = createTilt();
  const ready = tilt.start();
  sample(null, 20);
  sample(20, Infinity);
  vi.advanceTimersByTime(2000);
  expect(await ready).toBe(false);
  expect(removeListener).toHaveBeenCalledWith('deviceorientation', expect.any(Function));
  tilt.dispose();
});

test('disposal settles pending setup even while permission is outstanding', async () => {
  let grantPermission!: (state: PermissionState) => void;
  const permission = new Promise<PermissionState>((resolve) => { grantPermission = resolve; });
  const { sample } = device(90, () => permission);
  const tilt = createTilt();
  const ready = tilt.start();
  tilt.dispose();
  expect(await ready).toBe(false);
  grantPermission('granted');
  await permission;
  sample(0, 0);
  expect(vi.getTimerCount()).toBe(0);
});
