import { formatRaceTime } from './timeTrial.js';

export const CONTROLS = [
  { keys: ['KeyW', 'KeyS', 'KeyA', 'KeyD'], brakeKeys: ['ShiftLeft', 'Space'], hint: 'WASD · Left Shift or Space to drift', driveCaps: ['W', 'A', 'S', 'D'], driftCaps: ['L Shift', 'Space'] },
  { keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], brakeKeys: ['ShiftRight', 'Enter'], hint: 'Arrow keys · Right Shift or Enter to drift', driveCaps: ['↑', '←', '↓', '→'], driftCaps: ['R Shift', 'Enter'] },
] as const;

const MAX_PIPS = 12;

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function controlsGuide(player: 0 | 1): HTMLElement {
  const { hint, driveCaps, driftCaps } = CONTROLS[player];
  const guide = element('div', 'mode2__controls');
  const group = (label: string, keys: readonly string[], alternatives = false) => {
    const row = element('p', 'mode2__key-group', `${label} `);
    row.setAttribute('aria-hidden', 'true');
    keys.forEach((key, index) => {
      if (index && alternatives) row.append(' / ');
      row.append(element('kbd', '', key));
    });
    return row;
  };
  guide.append(element('span', 'mode2__sr-only', hint), group('Drive', driveCaps), group('Drift', driftCaps, true));
  return guide;
}

export function createRallyHud(player: 0 | 1, total: number, bestSeconds?: number | null) {
  const solo = bestSeconds !== undefined;
  const panel = element('section', 'mode2__panel');
  panel.dataset.player = String(player + 1);
  panel.setAttribute('aria-label', `Player ${player + 1} view`);
  const top = element('div', 'mode2__hud-top');
  const times = element('div', 'mode2__times');
  const clock = element('p', 'mode2__clock mode2__rally-plate');
  const clockLabel = element('span', 'mode2__clock-label', 'Time:');
  const clockValue = element('strong', 'mode2__clock-value', '0:00.00');
  clock.append(clockLabel, ' ', clockValue);
  const best = element('p', 'mode2__best mode2__rally-plate');
  const bestValue = element('span', '', bestSeconds != null ? formatRaceTime(bestSeconds) : '—');
  best.append(element('span', 'mode2__sr-only', 'Local '), 'Best: ', bestValue);
  times.append(clock, best);
  const badge = element('h2', 'mode2__player mode2__rally-plate', `P${player + 1}`);

  const target = element('div', 'mode2__target');
  const counter = element('p', 'mode2__counter');
  const cp = element('span', 'mode2__counter-label', 'CP');
  cp.setAttribute('aria-hidden', 'true');
  const count = element('strong', 'mode2__count');
  counter.append(element('span', 'mode2__sr-only', 'Checkpoints cleared: '), cp, ' ', count);
  const pips = element('span', 'mode2__pips');
  pips.setAttribute('aria-hidden', 'true');
  const segments = Array.from({ length: Math.min(total, MAX_PIPS) }, () => element('span', 'mode2__pip'));
  pips.append(...segments);
  const progress = element('div', 'mode2__progress mode2__rally-plate');
  progress.append(counter, pips);

  const objective = element('div', 'mode2__objective mode2__rally-plate');
  const arrow = element('span', 'mode2__direction');
  arrow.setAttribute('aria-hidden', 'true');
  const next = element('p', 'mode2__next');
  objective.append(arrow, next);
  target.append(progress, objective);
  top.append(solo ? times : badge, target);
  panel.append(top, controlsGuide(player));

  let lastCleared = -1;
  function updateProgress(cleared: number): void {
    if (cleared === lastCleared) return;
    lastCleared = cleared;
    count.textContent = `${cleared} / ${total}`;
    // One segment per checkpoint on short routes; long routes show completed fractions.
    const lit = Math.floor(cleared * segments.length / total);
    segments.forEach((segment, i) => segment.classList.toggle('mode2__pip--lit', i < lit));
    next.textContent = cleared < total ? `Next: checkpoint ${cleared + 1} of ${total}` : 'Next: Start / Finish';
  }
  updateProgress(0);

  function updateTime(seconds: number): void {
    const text = formatRaceTime(seconds);
    if (clockValue.textContent !== text) clockValue.textContent = text;
  }
  function updateBest(bestTime?: number | null): void {
    bestValue.textContent = bestTime != null ? formatRaceTime(bestTime) : '—';
  }

  return {
    panel,
    updateProgress,
    aim(turn: number) { arrow.style.transform = `rotate(${turn}rad)`; },
    updateTime,
    reset(bestTime?: number | null) {
      updateProgress(0);
      objective.hidden = false;
      if (solo) {
        clockLabel.textContent = 'Time:';
        updateTime(0);
        updateBest(bestTime);
      }
    },
    finish(bestTime?: number | null) {
      objective.hidden = true;
      if (solo) {
        clockLabel.textContent = 'Final time:';
        updateBest(bestTime);
      }
    },
  };
}
