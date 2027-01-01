import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import type { BestStorage } from './timeTrial.js';

export type CarChoices = readonly [CarId] | readonly [CarId, CarId];

export type ControlScheme = 'tilt' | 'touch' | 'keyboard';
export const CONTROL_SCHEME_KEY = 'paper-cars-4.time-trial-controls';

export function automaticControlScheme(): 'keyboard' | 'touch' {
  return window.matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
}

const CONTROL_SCHEMES = [
  { value: 'tilt', label: 'Tilt' },
  { value: 'touch', label: 'Touch' },
  { value: 'keyboard', label: 'Keyboard' },
] as const;

function preferredScheme(storage: () => BestStorage): ControlScheme {
  try {
    const saved = storage().getItem(CONTROL_SCHEME_KEY);
    if (saved === 'tilt' || saved === 'touch' || saved === 'keyboard') return saved;
  } catch { /* A storage error does not prevent car selection. */ }
  return window.matchMedia('(pointer: coarse)').matches ? 'tilt' : 'keyboard';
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
    const levels = [...new Set(CAR_IDS.map(value))].sort((a, b) => a - b);
    const score = 1 + levels.indexOf(value(id));
    const row = document.createElement('span');
    row.className = 'mode2__garage-stat';
    const title = document.createElement('span');
    title.textContent = label;
    const segments = document.createElement('span');
    segments.className = 'mode2__garage-segments';
    segments.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < levels.length; index++) {
      const segment = document.createElement('span');
      if (index < score) segment.className = 'mode2__garage-segment--filled';
      segments.append(segment);
    }
    const reading = document.createElement('span');
    reading.textContent = `${score}/${levels.length}`;
    row.append(title, segments, reading);
    stats.append(row, ' ');
  }
  return stats;
}

let nextGarageId = 0;

export function createGarage(
  initial: CarChoices,
  hints: readonly string[],
  { bestLabel, storage, freeDrive = false }: { bestLabel?: string; storage?: BestStorage; freeDrive?: boolean } = {},
) {
  const garageId = nextGarageId++;
  const solo = initial.length === 1;
  const getStorage = () => storage ?? window.localStorage;
  const chooseScheme = solo && !freeDrive;
  let scheme: ControlScheme = chooseScheme ? preferredScheme(getStorage) : freeDrive ? automaticControlScheme() : 'keyboard';
  const garage = document.createElement('section');
  garage.className = 'mode2__garage';
  garage.classList.toggle('mode2__garage--solo', solo);
  const bay = document.createElement('div');
  bay.className = 'mode2__bay';
  const intro = document.createElement('div');
  intro.className = 'mode2__garage-intro';
  const heading = document.createElement('h2');
  heading.textContent = 'Choose your car';
  heading.tabIndex = -1;
  intro.append(heading);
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
    const media = document.createElement('div');
    media.className = 'mode2__garage-media';
    const canvas = document.createElement('canvas');
    canvas.className = 'mode2__garage-preview';
    canvas.setAttribute('aria-hidden', 'true');
    media.append(canvas);
    const preview = { media, canvas, id: defaultCar, player: player as 0 | 1 };
    previews.push(preview);

    const panel = document.createElement('div');
    panel.className = 'mode2__garage-panel';
    const title = document.createElement('h3');
    title.className = 'mode2__garage-player mode2__garage-plate';
    title.id = `${playerId}-title`;
    title.textContent = freeDrive ? 'Cars' : `Player ${player + 1}`;
    title.hidden = freeDrive;
    const hint = document.createElement('p');
    hint.className = 'mode2__garage-hint';
    hint.id = `${playerId}-hint`;
    hint.textContent = scheme === 'keyboard' ? hints[player]! : mobileHint(scheme);
    panel.append(title);
    const selector = document.createElement('div');
    selector.className = 'mode2__garage-selector';
    const choices = document.createElement('div');
    choices.className = 'mode2__garage-options';
    selector.append(hint, choices);
    group.append(media, panel, selector);
    let activeDetails: HTMLElement | undefined;
    for (const id of CAR_IDS) {
      const archetype = CAR_ARCHETYPES[id];
      const label = document.createElement('label');
      label.className = 'mode2__garage-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = playerId;
      input.value = id;
      input.checked = id === defaultCar;
      const name = document.createElement('span');
      name.className = 'mode2__garage-car mode2__garage-plate';
      name.textContent = archetype.name;
      const details = document.createElement('div');
      details.className = 'mode2__garage-details';
      details.hidden = !input.checked;
      if (input.checked) activeDetails = details;
      const selectedName = document.createElement('strong');
      selectedName.className = 'mode2__garage-selected-name';
      selectedName.textContent = archetype.name;
      const description = document.createElement('p');
      description.className = 'mode2__garage-description';
      description.id = `${playerId}-${id}-description`;
      description.textContent = archetype.description;
      const stats = telemetry(id, `${playerId}-${id}-stats`);
      input.setAttribute('aria-describedby', `${description.id} ${stats.id}`);
      details.append(selectedName, description, stats);
      panel.append(details);
      input.addEventListener('change', () => {
        if (!input.checked || details === activeDetails) return;
        if (activeDetails) activeDetails.hidden = true;
        details.hidden = false;
        activeDetails = details;
        selected[player] = id;
        preview.id = id;
        media.dispatchEvent(new Event('car-change'));
      });
      label.append(input, name);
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
  start.textContent = freeDrive ? 'Start Free Drive' : 'Start Stage';
  footer.append(start);
  bay.append(footer);
  if (chooseScheme) {
    const hint = bay.querySelector<HTMLParagraphElement>('.mode2__garage-hint')!;
    const controls = document.createElement('fieldset');
    controls.className = 'mode2__scheme';
    const legend = document.createElement('legend');
    legend.textContent = 'Controls';
    const options = document.createElement('div');
    options.className = 'mode2__scheme-options';
    controls.append(legend, options);
    for (const { value, label } of CONTROL_SCHEMES) {
      const option = document.createElement('label');
      option.className = 'mode2__garage-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `mode2-${garageId}-scheme`;
      input.value = value;
      input.checked = value === scheme;
      input.addEventListener('click', () => {
        scheme = value;
        hint.textContent = value === 'keyboard' ? hints[0]! : mobileHint(value);
        try {
          getStorage().setItem(CONTROL_SCHEME_KEY, value);
        } catch { /* The selected controls still work even when storage is disabled. */ }
      });
      const plate = document.createElement('span');
      plate.textContent = label;
      option.append(input, plate);
      options.append(option);
    }
    bay.append(controls);
  }
  garage.append(bay);
  return {
    garage, heading, start, previews,
    scheme: () => scheme,
    updateBest(label: string) { if (best) best.textContent = label; },
    choices: (): CarChoices => selected[1] === undefined ? [selected[0]!] : [selected[0]!, selected[1]],
  };
}

function mobileHint(scheme: 'tilt' | 'touch'): string {
  return scheme === 'tilt' ? 'Tilt to steer · Hold Gas and Brake to drift'
    : 'Tap the arrows to steer · Hold Gas and Brake to drift';
}
