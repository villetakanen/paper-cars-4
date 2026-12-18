export type BestStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function formatRaceTime(seconds: number): string {
  const centiseconds = Math.floor(seconds * 100);
  const minutes = Math.floor(centiseconds / 6000);
  const wholeSeconds = String(Math.floor(centiseconds / 100) % 60).padStart(2, '0');
  const fraction = String(centiseconds % 100).padStart(2, '0');
  return `${minutes}:${wholeSeconds}.${fraction}`;
}

function isRaceTime(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= Number.MAX_SAFE_INTEGER / 100;
}

export function createLocalBest(cityId: string, storage?: BestStorage) {
  const key = `paper-cars-4.time-trial-best:${cityId}`;
  const getStorage = () => storage ?? window.localStorage;
  let best: number | null = null;

  function refresh(): void {
    try {
      const saved = getStorage().getItem(key);
      if (saved === null) return;
      const value: unknown = JSON.parse(saved);
      if (isRaceTime(value) && (best === null || value < best)) {
        best = value;
      }
    } catch { /* Corrupt data or disabled storage must not block a run. */ }
  }
  refresh();
  return {
    get seconds() { return best; },
    complete(seconds: number): boolean {
      if (!isRaceTime(seconds)) return false;
      refresh(); // Do not overwrite a faster time saved since this run started.
      if (best !== null && seconds >= best) return false;
      best = seconds;
      try {
        getStorage().setItem(key, JSON.stringify(seconds));
      } catch { /* The completed result still works for this visit. */ }
      return true;
    },
  };
}
