import { expect, test, vi } from 'vitest';
import { createLocalBest, formatRaceTime } from './timeTrial.js';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
  };
}

test('loads and improves bests independently by city, without replacing them with slower runs', () => {
  const storage = memoryStorage();
  const first = createLocalBest('city-a', storage);
  expect(first.seconds).toBeNull();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(first.complete(40)).toBe(true);
  const second = createLocalBest('city-a', storage);
  expect(second.seconds).toBe(40);
  expect(second.complete(42)).toBe(false);
  expect(second.complete(40)).toBe(false);
  expect(second.complete(38)).toBe(true);
  expect(first.complete(39)).toBe(false); // The other run already recorded 38.
  expect(storage.setItem).toHaveBeenCalledTimes(2);
  expect(createLocalBest('city-a', storage).seconds).toBe(38);
  expect(createLocalBest('city-b', storage).seconds).toBeNull();
});

test.each(['invalid', '"31"', 'null', '0', '-1', '1e308', '{}'])('ignores corrupt best %s', (value) => {
  const storage = memoryStorage();
  storage.getItem.mockReturnValueOnce(value);
  const best = createLocalBest('city', storage);
  expect(best.seconds).toBeNull();
  expect(best.complete(36)).toBe(true);
  expect(createLocalBest('city', storage).seconds).toBe(36);
});

test('can show the completed best even when storage is forbidden', () => {
  const fail = () => { throw new Error('Storage disabled'); };
  const best = createLocalBest('city', { getItem: fail, setItem: fail });
  expect(best.seconds).toBeNull();
  expect(best.complete(30)).toBe(true);
  expect(best.complete(40)).toBe(false);
  expect(best.seconds).toBe(30);
});

test('formats elapsed and final display as minutes, seconds and centiseconds', () => {
  expect(formatRaceTime(0)).toBe('0:00.00');
  expect(formatRaceTime(59.999)).toBe('0:59.99');
  expect(formatRaceTime(60.125)).toBe('1:00.12');
});
