import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';

export type CarChoices = readonly [CarId] | readonly [CarId, CarId];

// Rank existing handling traits within this lineup; lower handbrake grip means looser drift.
const handling = {
  Speed: (id: CarId) => CAR_ARCHETYPES[id].topSpeed,
  Drift: (id: CarId) => -CAR_ARCHETYPES[id].driftGrip,
  Grip: (id: CarId) => CAR_ARCHETYPES[id].corneringGrip,
};

function telemetry(id: CarId, descriptionId: string): HTMLSpanElement {
  const stats = document.createElement('span');
  stats.className = 'mode2__garage-stats';
  stats.id = descriptionId;
  for (const [label, value] of Object.entries(handling)) {
    const score = 1 + CAR_IDS.filter((other) => value(other) < value(id)).length;
    const row = document.createElement('span');
    row.className = 'mode2__garage-stat';
    const title = document.createElement('span');
    title.textContent = label;
    const segments = document.createElement('span');
    segments.className = 'mode2__garage-segments';
    segments.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < CAR_IDS.length; index++) {
      const segment = document.createElement('span');
      if (index < score) segment.className = 'mode2__garage-segment--filled';
      segments.append(segment);
    }
    const reading = document.createElement('span');
    reading.textContent = `${score}/${CAR_IDS.length}`;
    row.append(title, segments, reading);
    stats.append(row, ' ');
  }
  return stats;
}

let nextGarageId = 0;

export function createGarage(initial: CarChoices, hints: readonly string[], bestLabel?: string) {
  const garageId = nextGarageId++;
  const garage = document.createElement('section');
  garage.className = 'mode2__garage';
  const bay = document.createElement('div');
  bay.className = 'mode2__bay';
  const intro = document.createElement('div');
  intro.className = 'mode2__garage-intro';
  const heading = document.createElement('h2');
  heading.textContent = 'Choose your car';
  heading.tabIndex = -1;
  const caption = document.createElement('p');
  caption.textContent = initial.length === 1
    ? 'Pick a paper car, then race the clock.' : 'Pick a paper car for each player. Both can drive the same model.';
  intro.append(heading, caption);
  bay.append(intro);
  const selected: CarId[] = [...initial];
  const previews: { media: HTMLElement; canvas: HTMLCanvasElement; id: CarId; player: 0 | 1 }[] = [];

  initial.forEach((defaultCar, player) => {
    const playerId = `mode2-${garageId}-player-${player + 1}`;
    const group = document.createElement('div');
    group.className = 'mode2__garage-group';
    group.dataset.player = String(player + 1);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', `${playerId}-title`);
    group.setAttribute('aria-describedby', `${playerId}-hint`);
    const header = document.createElement('div');
    header.className = 'mode2__garage-group-header';
    const title = document.createElement('h3');
    title.className = 'mode2__garage-player mode2__garage-plate';
    title.id = `${playerId}-title`;
    title.textContent = `Player ${player + 1}`;
    const hint = document.createElement('p');
    hint.className = 'mode2__garage-hint';
    hint.id = `${playerId}-hint`;
    hint.textContent = hints[player]!;
    header.append(title, hint);
    const choices = document.createElement('div');
    choices.className = 'mode2__garage-options';
    group.append(header, choices);
    for (const [index, id] of CAR_IDS.entries()) {
      const archetype = CAR_ARCHETYPES[id];
      const label = document.createElement('label');
      label.className = 'mode2__garage-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = playerId;
      input.value = id;
      input.checked = id === defaultCar;
      input.addEventListener('change', () => { if (input.checked) selected[player] = id; });
      const card = document.createElement('span');
      card.className = 'mode2__garage-card';
      const cardHeader = document.createElement('span');
      cardHeader.className = 'mode2__garage-card-header';
      const number = document.createElement('span');
      number.className = 'mode2__garage-index';
      number.textContent = String(index + 1).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');
      const name = document.createElement('strong');
      name.id = `${playerId}-${id}-name`;
      name.textContent = archetype.name;
      input.setAttribute('aria-labelledby', name.id);
      const cue = document.createElement('span');
      cue.className = 'mode2__garage-selected';
      cue.textContent = '✓ Selected';
      cue.setAttribute('aria-hidden', 'true');
      cardHeader.append(number, name, cue);
      const media = document.createElement('span');
      media.className = 'mode2__garage-media';
      const canvas = document.createElement('canvas');
      canvas.className = 'mode2__garage-preview';
      canvas.setAttribute('aria-hidden', 'true');
      media.append(canvas);
      previews.push({ media, canvas, id, player: player as 0 | 1 });
      const description = document.createElement('span');
      description.className = 'mode2__garage-description';
      description.id = `${playerId}-${id}-description`;
      description.textContent = archetype.description;
      const stats = telemetry(id, `${playerId}-${id}-stats`);
      input.setAttribute('aria-describedby', `${description.id} ${stats.id}`);
      card.append(cardHeader, media, description, stats);
      label.append(input, card);
      choices.append(label);
    }
    bay.append(group);
  });

  const footer = document.createElement('div');
  footer.className = 'mode2__garage-footer';
  let best: HTMLParagraphElement | undefined;
  if (bestLabel !== undefined) {
    best = document.createElement('p');
    best.textContent = bestLabel;
    footer.append(best);
  }
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'mode2__start mode2__garage-plate';
  start.textContent = 'Start Stage';
  footer.append(start);
  bay.append(footer);
  garage.append(bay);
  return {
    garage, heading, start, previews,
    updateBest(label: string) { if (best) best.textContent = label; },
    choices: (): CarChoices => selected[1] === undefined ? [selected[0]!] : [selected[0]!, selected[1]],
  };
}
