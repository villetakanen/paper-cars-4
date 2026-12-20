import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';

export type CarChoices = readonly [CarId] | readonly [CarId, CarId];

const SILHOUETTES: Record<CarId, { body: string; glass: string }> = {
  sports: { body: 'M6 38 12 30 33 27 47 16 70 17 89 28 107 33 114 40 112 46 7 46Z', glass: 'M39 27 49 19 68 20 82 28Z' },
  family: { body: 'M7 36 14 28 29 26 41 13 73 13 91 28 107 31 114 38 112 46 7 46Z', glass: 'M35 26 43 16 71 16 84 27Z' },
  rally: { body: 'M6 39 8 28 31 25 46 12 74 12 98 25 112 25 113 40 7 40Z', glass: 'M38 25 48 15 72 15 89 25Z' },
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
  if (id === 'rally') {
    path('M8 29 32 26 46 13 74 13 97 26 111 26 112 39 8 39Z', '#fff8e9');
    path('M8 29 31 26 44 39 8 39Z M65 26 80 18 98 26 108 39 78 39Z', 'currentColor');
    path('M99 25 96 19 114 19 112 23 105 23 105 25Z M11 28V22H19V27Z', '#fff8e9', '#101621');
  } else path('M9 39 112 35 112 44 9 44Z', '#0a101a36');
  path(SILHOUETTES[id].glass, '#182533', '#101621');
  path('M60 17 61 27 M14 33 29 32 M101 32 109 34', 'none', '#fff4dc');
  for (const x of [27, 94]) {
    const wheel = document.createElementNS(ns, 'circle');
    wheel.setAttribute('cx', String(x));
    wheel.setAttribute('cy', '43');
    wheel.setAttribute('r', id === 'jeep' || id === 'rally' ? '9' : '7');
    wheel.setAttribute('fill', '#131a25');
    wheel.setAttribute('stroke', '#b2bdca');
    svg.append(wheel);
    if (id === 'rally') {
      const rim = wheel.cloneNode() as SVGCircleElement;
      rim.setAttribute('r', '5');
      rim.setAttribute('fill', '#fff8e9');
      svg.append(rim);
    }
  }
  return svg;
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
    const group = document.createElement('fieldset');
    group.className = 'mode2__garage-group';
    group.dataset.player = String(player + 1);
    const legend = document.createElement('legend');
    legend.textContent = `Player ${player + 1}`;
    const hint = document.createElement('p');
    hint.className = 'mode2__garage-hint';
    hint.textContent = hints[player]!;
    const choices = document.createElement('div');
    choices.className = 'mode2__garage-options';
    group.append(legend, hint, choices);
    for (const id of CAR_IDS) {
      const archetype = CAR_ARCHETYPES[id];
      const label = document.createElement('label');
      label.className = 'mode2__garage-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `mode2-${garageId}-player-${player + 1}`;
      input.value = id;
      input.checked = id === defaultCar;
      input.setAttribute('aria-label', archetype.name);
      input.addEventListener('change', () => { if (input.checked) selected[player] = id; });
      const card = document.createElement('span');
      card.className = 'mode2__garage-card';
      const name = document.createElement('strong');
      name.textContent = archetype.name;
      const description = document.createElement('span');
      description.textContent = archetype.description;
      description.id = `mode2-${garageId}-${player}-${id}`;
      input.setAttribute('aria-describedby', description.id);
      card.append(silhouette(id), name, description);
      label.append(input, card);
      choices.append(label);
    }
    bay.append(group);
  });

  const footer = document.createElement('div');
  footer.className = 'mode2__garage-footer';
  if (bestLabel !== undefined) {
    const best = document.createElement('p');
    best.textContent = bestLabel;
    footer.append(best);
  }
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'mode2__start';
  start.textContent = 'Start race';
  footer.append(start);
  bay.append(footer);
  garage.append(bay);
  return { garage, heading, start, choices: (): CarChoices => selected[1] === undefined
    ? [selected[0]!] : [selected[0]!, selected[1]] };
}
