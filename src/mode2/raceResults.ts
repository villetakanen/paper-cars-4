import type { PlayerIndex } from './race.js';
import { element } from './rallyHud.js';
import { formatRaceTime } from './timeTrial.js';

type Result = { readonly seconds: number } & (
  | { readonly bestSeconds: number | null; readonly newBest: boolean }
  | { readonly winner: PlayerIndex; readonly cleared: readonly [number, number]; readonly total: number }
);

export function createRaceResults(result: Result, leave: HTMLButtonElement) {
  const overlay = element('div', 'mode2__results-overlay');
  const card = element('section', 'mode2__results');
  const split = 'winner' in result;
  const title = split ? `Player ${result.winner + 1} wins` : 'Time Trial complete';
  card.setAttribute('aria-label', 'Race results');
  const heading = element('h2', 'mode2__results-title mode2__rally-plate', title);
  heading.tabIndex = -1;
  const metrics = element('dl', 'mode2__results-metrics');
  const metric = (label: string, value: string, name: string) => {
    const group = element('div', `mode2__result-metric mode2__result-${name}`);
    group.append(element('dt', '', label), element('dd', '', value));
    metrics.append(group);
    return group;
  };
  metric(split ? 'Winning time' : 'Final time', formatRaceTime(result.seconds), 'time');
  if (split) {
    card.dataset.winner = String(result.winner + 1);
    result.cleared.forEach((cleared, player) => {
      const progress = metric(`Player ${player + 1} checkpoints`, `${cleared} / ${result.total}`, 'progress');
      progress.dataset.player = String(player + 1);
    });
  } else {
    card.dataset.newBest = String(result.newBest);
    const best = metric('Best', result.bestSeconds === null ? '—' : formatRaceTime(result.bestSeconds), 'best');
    if (result.newBest) best.append(element('dd', 'mode2__result-record', 'New personal best'));
  }
  const actions = element('div', 'mode2__results-actions');
  const action = (label: string) => {
    const button = element('button', 'mode2__results-action mode2__rally-plate', label);
    button.type = 'button';
    return button;
  };
  const rematch = action('Rematch');
  rematch.classList.add('mode2__results-action--primary');
  const garage = action('Garage');
  actions.append(rematch, garage, leave);
  card.append(heading, metrics, actions);
  overlay.append(card);
  return { overlay, heading, rematch, garage };
}
