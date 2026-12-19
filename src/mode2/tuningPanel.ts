import { CAR_ARCHETYPES, CAR_IDS } from './cars.js';
import { DEFAULT_TUNING, type RaceTuning } from './handling.js';
import { element } from './rallyHud.js';
import './tuningPanel.css';

type SliderSpec<Key extends string> = readonly [key: Key, label: string, min: number, max: number, step?: number];

const CAR_SLIDERS = [
  ['coast', 'Coast drag', 0.1, 2],
  ['braking', 'Braking', 3, 12, 0.1],
  ['liftRotation', 'Lift rotation', 0, 0.6],
  ['slideOnset', 'Slide onset', 0.05, 0.45],
  ['recovery', 'Recovery', 0.05, 0.6, 0.005],
] as const satisfies readonly SliderSpec<keyof RaceTuning['cars']['sports']>[];

const SURFACE_SLIDERS = [
  ['grip', 'Grip', 0.2, 1.4],
  ['drag', 'Drag', 0, 2.5],
] as const satisfies readonly SliderSpec<keyof RaceTuning['surfaces']['road']>[];

function button(label: string): HTMLButtonElement {
  const control = element('button', 'mode2-tune__button', label);
  control.type = 'button';
  return control;
}

function tuningGroup<K extends string, Key extends string>(
  label: string,
  entries: readonly (readonly [K, string])[],
  values: Record<K, Record<Key, number>>,
  specs: readonly SliderSpec<Key>[],
  initial: K,
  onChange: () => void,
): HTMLElement {
  const group = element('fieldset', 'mode2-tune__group');
  const choices = element('div', 'mode2-tune__choices');
  let active = initial;
  const sliders = specs.map(([key, name, min, max, step = 0.01]) => {
    const row = element('label', 'mode2-tune__slider');
    const readout = element('span', 'mode2-tune__value');
    readout.setAttribute('aria-hidden', 'true');
    const input = element('input', '');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    const refresh = () => {
      input.value = String(values[active][key]);
      readout.textContent = input.valueAsNumber.toFixed(step === 0.005 ? 3 : 2);
    };
    input.addEventListener('input', () => {
      values[active][key] = input.valueAsNumber;
      refresh();
      onChange();
    });
    row.append(element('span', '', name), input, readout);
    return { row, refresh };
  });
  const selectors = entries.map(([id, name]) => {
    const choice = button(name);
    choice.setAttribute('aria-pressed', String(id === active));
    choice.addEventListener('click', () => {
      active = id;
      for (const selector of selectors) selector.setAttribute('aria-pressed', String(selector === choice));
      for (const slider of sliders) slider.refresh();
    });
    return choice;
  });
  for (const slider of sliders) slider.refresh();
  choices.append(...selectors);
  group.append(element('legend', '', label), choices, ...sliders.map(({ row }) => row));
  return group;
}

export function createTuningPanel(focusRace: () => void, initialCar: keyof RaceTuning['cars']) {
  const tuning = structuredClone(DEFAULT_TUNING);
  const panel = element('aside', 'mode2-tune');
  panel.setAttribute('aria-label', 'Race tuning');
  const toggle = button('Race tuning');
  toggle.classList.add('mode2-tune__toggle');
  toggle.setAttribute('aria-expanded', 'false');
  const body = element('div', 'mode2-tune__body');
  body.hidden = true;
  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.setAttribute('aria-expanded', String(!body.hidden));
  });

  const copy = button('Copy JSON');
  const status = element('span', 'mode2-tune__status');
  status.setAttribute('role', 'status');
  const clearStatus = () => { status.textContent = ''; };
  const footer = element('div', 'mode2-tune__footer');
  footer.append(copy, status);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(tuning, null, 2));
      status.textContent = 'Copied';
    } catch {
      status.textContent = 'Copy failed';
    }
  });

  body.append(
    tuningGroup('Car', CAR_IDS.map((id) => [id, CAR_ARCHETYPES[id].name]), tuning.cars, CAR_SLIDERS, initialCar, clearStatus),
    tuningGroup('Surface', [['road', 'Asphalt'], ['pavement', 'Pavement'], ['grass', 'Grass'], ['sand', 'Sand'], ['dirt', 'Dirt']],
      tuning.surfaces, SURFACE_SLIDERS, 'road', clearStatus),
    footer,
  );
  panel.append(toggle, body);
  // Return pointer users to the race after activation. Keyboard users can keep
  // focus on each control and use its native keys.
  panel.addEventListener('click', (event) => {
    if (event.detail > 0) focusRace();
  });
  panel.addEventListener('pointerup', (event) => {
    if (event.target instanceof HTMLInputElement) focusRace();
  });
  return { panel, tuning };
}
