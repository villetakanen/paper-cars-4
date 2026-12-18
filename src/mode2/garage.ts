import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';

export type CarChoices = readonly [CarId] | readonly [CarId, CarId];

const SILHOUETTES: Record<CarId, { body: string; glass: string }> = {
  sports: { body: 'M6 38 12 30 33 27 47 16 70 17 89 28 107 33 114 40 112 46 7 46Z', glass: 'M39 27 49 19 68 20 82 28Z' },
  family: { body: 'M7 36 14 28 29 26 41 13 73 13 91 28 107 31 114 38 112 46 7 46Z', glass: 'M35 26 43 16 71 16 84 27Z' },
  jeep: { body: 'M7 32 12 25 31 24 33 9 77 9 91 24 108 25 113 31 112 44 7 44Z', glass: 'M37 24 38 13 75 13 85 24Z' },
};

function silhouette(id: CarId): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 56');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('mode2__silhouette');
  const path = (d: string, fill: string, stroke = 'none') => {
    const part = document.createElementNS(ns, 'path');
    part.setAttribute('d', d);
    part.setAttribute('fill', fill);
    part.setAttribute('stroke', stroke);
    part.setAttribute('stroke-linejoin', 'round');
    svg.append(part);
  };
  path('M7 51H113', 'none', '#8494aa');
  path(SILHOUETTES[id].body, 'currentColor', '#101621');
  path('M9 39 112 35 112 44 9 44Z', '#0a101a36');
  path(SILHOUETTES[id].glass, '#182533', '#101621');
  path('M60 17 61 27 M14 33 29 32 M101 32 109 34', 'none', '#fff4dc');
  for (const x of [27, 94]) {
    const wheel = document.createElementNS(ns, 'circle');
    wheel.setAttribute('cx', String(x));
    wheel.setAttribute('cy', '43');
    wheel.setAttribute('r', id === 'jeep' ? '9' : '7');
    wheel.setAttribute('fill', '#131a25');
    wheel.setAttribute('stroke', '#b2bdca');
    svg.append(wheel);
  }
  return svg;
}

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
      media.append(silhouette(id));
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
    garage, heading, start,
    updateBest(label: string) { if (best) best.textContent = label; },
    choices: (): CarChoices => selected[1] === undefined ? [selected[0]!] : [selected[0]!, selected[1]],
  };
}
