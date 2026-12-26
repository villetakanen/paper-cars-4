import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createGarage } from '../../src/mode2/garage.js';
import { createRaceResults } from '../../src/mode2/raceResults.js';
import { createRallyHud } from '../../src/mode2/rallyHud.js';
import { createBuilderNavButton } from './builderNav.js';
import '../../src/styles.css';
import '../../src/mode2/mode2.css';

test('Builder controls use the live palette for keyboard and pointer states', { tags: ['design-colours'] }, async () => {
  const panel = document.createElement('div');
  panel.className = 'builder-navigation';
  panel.style.setProperty('--builder-right', '0px');
  panel.style.setProperty('--builder-left', '0px');
  panel.style.setProperty('--builder-top', '0px');
  panel.style.setProperty('--builder-bottom', '0px');

  const close = createBuilderNavButton('Close preview', 'close', 'preview-close');
  const cities = createBuilderNavButton('Saved cities', 'cities', 'preview-cities', true);
  const race = createBuilderNavButton('Race', 'race', 'preview-race', true);
  panel.append(close, cities, race);
  document.body.append(panel);

  try {
    const values = getComputedStyle(panel);
    expect([
      values.getPropertyValue('--light-jade'),
      values.getPropertyValue('--orange-yellow'),
      values.getPropertyValue('--iron-ore'),
      values.getPropertyValue('--ceramic-white'),
    ]).toEqual(['#00d69b', '#fcba03', '#2f3132', '#eff2f1']);
    expect(getComputedStyle(race, '::before').backgroundImage).toContain('rgb(0, 214, 155)');
    expect(getComputedStyle(close).color).toBe('rgb(239, 242, 241)');

    close.focus();
    await expect.element(page.getByTestId('preview-close')).toHaveFocus();
    expect(getComputedStyle(close).color).toBe('rgb(252, 186, 3)');
    expect(getComputedStyle(close, '::after').borderBlockEndWidth).toBe('3px');

    await userEvent.keyboard('{Tab}');
    await expect.element(page.getByTestId('preview-cities')).toHaveFocus();
    expect(getComputedStyle(cities, '::before').backgroundColor).toBe('rgb(252, 186, 3)');

    await userEvent.keyboard('{Tab}');
    await expect.element(page.getByTestId('preview-race')).toHaveFocus();
    const racePlate = getComputedStyle(race, '::before');
    expect(racePlate.backgroundImage).toContain('rgb(0, 214, 155)');
    expect(racePlate.borderInlineStartColor).toBe('rgb(252, 186, 3)');

    panel.style.setProperty('--ui-cta', '#6c70c1');
    expect(racePlate.backgroundImage).toContain('rgb(108, 112, 193)');

    await page.getByTestId('preview-close').hover();
    expect(getComputedStyle(close).color).toBe('rgb(252, 186, 3)');
  } finally {
    panel.remove();
  }
});

test('Mode 2 keeps car identity colours independent of the call to action across Garage, HUD and results', { tags: ['design-colours'] }, async () => {
  const JADE = 'rgb(0, 214, 155)';
  const FLAMINGO = 'rgb(255, 140, 197)';
  const YELLOW = 'rgb(252, 186, 3)';
  const WHITE = 'rgb(239, 242, 241)';
  const ORE = 'rgb(47, 49, 50)';

  const root = document.createElement('main');
  root.className = 'mode2';
  root.dataset.mode2State = 'garage';
  const garage = createGarage(['sports', 'jeep'], ['WASD', 'Arrows']);
  const splitField = document.createElement('div');
  splitField.className = 'mode2__field';
  const splitPanels = document.createElement('div');
  splitPanels.className = 'mode2__panels';
  const hudP1 = createRallyHud(0, 2);
  const hudP2 = createRallyHud(1, 2);
  splitPanels.append(hudP1.panel, hudP2.panel);
  splitField.append(splitPanels);

  const soloField = document.createElement('div');
  soloField.className = 'mode2__field mode2__field--solo';
  const soloPanels = document.createElement('div');
  soloPanels.className = 'mode2__panels';
  const hudSolo = createRallyHud(0, 2, 12.5);
  soloPanels.append(hudSolo.panel);
  const brake = document.createElement('button');
  brake.type = 'button';
  brake.className = 'mode2__mobile-button mode2__mobile-button--brake';
  const goCue = document.createElement('p');
  goCue.className = 'mode2__start-cue mode2__rally-plate mode2__start-cue--go';
  goCue.textContent = 'GO!';
  soloField.append(soloPanels, brake, goCue);

  const leave1 = document.createElement('button');
  leave1.type = 'button';
  leave1.className = 'mode2__leave mode2__results-action mode2__rally-plate';
  leave1.textContent = 'Menu';
  const win1 = createRaceResults({ seconds: 10, winner: 0, cleared: [2, 1], total: 2 }, leave1);
  root.append(garage.garage, splitField, soloField, win1.overlay);
  document.body.append(root);

  try {
    const tokens = getComputedStyle(root);
    expect([
      tokens.getPropertyValue('--race-colour-2'),
      tokens.getPropertyValue('--race-colour-3'),
      tokens.getPropertyValue('--race-colour-4'),
      tokens.getPropertyValue('--race-colour-5'),
    ]).toEqual(['#5a2bff', '#ff006b', '#07cafd', '#ff8cc5']);
    // Colour 1 reuses the brand jade; the default assignment is Player 1 on 1, Player 2 on 5.
    const probe = document.createElement('i');
    root.append(probe);
    for (const [token, colour] of [
      ['--race-colour-1', JADE],
      ['--player-colour', JADE],
      ['--ui-cta', JADE],
      ['--ui-feedback', YELLOW],
    ] as const) {
      probe.style.color = `var(${token})`;
      expect(getComputedStyle(probe).color).toBe(colour);
    }
    probe.remove();

    const p1Label = garage.garage.querySelector<HTMLElement>('.mode2__garage-group[data-player="1"] .mode2__garage-player')!;
    const p2Label = garage.garage.querySelector<HTMLElement>('.mode2__garage-group[data-player="2"] .mode2__garage-player')!;
    const p1Car = garage.garage.querySelector<HTMLElement>('.mode2__garage-group[data-player="1"] input:checked + .mode2__garage-car')!;
    const p2Car = garage.garage.querySelector<HTMLElement>('.mode2__garage-group[data-player="2"] input:checked + .mode2__garage-car')!;
    const p1Badge = hudP1.panel.querySelector<HTMLElement>('.mode2__player')!;
    const p2Badge = hudP2.panel.querySelector<HTMLElement>('.mode2__player')!;
    const soloClock = hudSolo.panel.querySelector<HTMLElement>('.mode2__clock')!;
    const soloBest = hudSolo.panel.querySelector<HTMLElement>('.mode2__best')!;
    const win1Prog1 = win1.overlay.querySelector<HTMLElement>('.mode2__result-progress[data-player="1"]')!;
    const win1Prog2 = win1.overlay.querySelector<HTMLElement>('.mode2__result-progress[data-player="2"]')!;

    // Upright player labels with Iron Ore backing stay distinct from skewed primary buttons.
    for (const [el, colour, style] of [
      [p1Label, JADE, 'solid'],
      [p2Label, FLAMINGO, 'double'],
      [p1Badge, JADE, 'solid'],
      [p2Badge, FLAMINGO, 'double'],
      [win1.heading, JADE, 'solid'],
    ] as const) {
      const css = getComputedStyle(el);
      expect(css.backgroundColor).toBe(ORE);
      expect(css.color).toBe(WHITE);
      expect(css.borderInlineStartColor).toBe(colour);
      expect(css.borderInlineStartStyle).toBe(style);
      expect(getComputedStyle(el, '::before').display).toBe('none');
    }

    expect(getComputedStyle(p1Car, '::before').backgroundColor).toBe(WHITE);
    expect(getComputedStyle(p1Car).color).toBe(ORE);
    expect(getComputedStyle(p1Car, '::after').backgroundColor).toBe(JADE);
    expect(getComputedStyle(p2Car, '::after').borderBlockStartColor).toBe(FLAMINGO);
    expect(getComputedStyle(p2Car, '::after').borderBlockEndColor).toBe(FLAMINGO);

    expect(getComputedStyle(soloClock, '::after').backgroundColor).toBe(JADE);
    expect(getComputedStyle(soloBest).color).toBe('rgb(246, 185, 107)');
    expect(getComputedStyle(brake, '::after').backgroundColor).toBe('rgb(232, 69, 53)');
    expect(getComputedStyle(goCue, '::before').backgroundColor).toBe('rgb(76, 212, 176)');

    expect(getComputedStyle(win1Prog1).borderInlineStartColor).toBe(JADE);
    expect(getComputedStyle(win1Prog1).borderInlineStartStyle).toBe('solid');
    expect(getComputedStyle(win1Prog2).borderInlineStartColor).toBe(FLAMINGO);
    expect(getComputedStyle(win1Prog2).borderInlineStartStyle).toBe('double');

    for (const button of [garage.start, win1.rematch]) {
      expect(getComputedStyle(button, '::before').backgroundColor).toBe(JADE);
      expect(getComputedStyle(button).color).toBe(ORE);
    }

    garage.heading.focus();
    await userEvent.keyboard('{Tab}');
    expect(getComputedStyle(p1Car).outlineColor).toBe(YELLOW);
    await userEvent.keyboard('{Tab}');
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(garage.start);
    expect(getComputedStyle(garage.start).outlineColor).toBe(YELLOW);
    expect(getComputedStyle(garage.start, '::before').borderInlineStartColor).toBe(YELLOW);
    expect(getComputedStyle(garage.start, '::before').backgroundColor).toBe(JADE);

    win1.heading.focus();
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(win1.rematch);
    expect(getComputedStyle(win1.rematch).outlineColor).toBe(YELLOW);
    expect(getComputedStyle(win1.rematch, '::before').borderInlineStartColor).toBe(YELLOW);
    expect(getComputedStyle(win1.rematch, '::before').backgroundColor).toBe(JADE);

    // A player's colour changes independently of the call to action and the other player.
    root.style.setProperty('--player-colour', 'var(--race-colour-2)');
    for (const el of [p1Label, p1Badge, win1.heading, win1Prog1]) {
      expect(getComputedStyle(el).borderInlineStartColor).toBe('rgb(90, 43, 255)');
    }
    expect(getComputedStyle(p1Car, '::after').backgroundColor).toBe('rgb(90, 43, 255)');
    expect(getComputedStyle(soloClock, '::after').backgroundColor).toBe('rgb(90, 43, 255)');
    expect(getComputedStyle(garage.start, '::before').backgroundColor).toBe(JADE);
    expect(getComputedStyle(win1.rematch, '::before').backgroundColor).toBe(JADE);
    expect(getComputedStyle(p2Badge).borderInlineStartColor).toBe(FLAMINGO);

    root.style.removeProperty('--player-colour');
    root.style.setProperty('--ui-cta', '#ff006b');
    expect(getComputedStyle(garage.start, '::before').backgroundColor).toBe('rgb(255, 0, 107)');
    expect(getComputedStyle(win1.rematch, '::before').backgroundColor).toBe('rgb(255, 0, 107)');
    expect(getComputedStyle(p1Badge).borderInlineStartColor).toBe(JADE);

    root.style.removeProperty('--ui-cta');
    win1.overlay.remove();
    const leave2 = document.createElement('button');
    leave2.type = 'button';
    leave2.className = 'mode2__leave mode2__results-action mode2__rally-plate';
    leave2.textContent = 'Menu';
    const win2 = createRaceResults({ seconds: 11, winner: 1, cleared: [1, 2], total: 2 }, leave2);
    root.append(win2.overlay);
    const win2Prog1 = win2.overlay.querySelector<HTMLElement>('.mode2__result-progress[data-player="1"]')!;
    const win2Prog2 = win2.overlay.querySelector<HTMLElement>('.mode2__result-progress[data-player="2"]')!;
    expect(getComputedStyle(win2.heading).borderInlineStartColor).toBe(FLAMINGO);
    expect(getComputedStyle(win2.heading).borderInlineStartStyle).toBe('double');
    expect(getComputedStyle(win2Prog1).borderInlineStartColor).toBe(JADE);
    expect(getComputedStyle(win2Prog2).borderInlineStartColor).toBe(FLAMINGO);

    // The game reassigns a player by setting the property on that player's own elements.
    for (const el of [hudP2.panel, win2.heading, win2Prog2]) {
      el.style.setProperty('--player-colour', 'var(--race-colour-4)');
    }
    expect(getComputedStyle(p2Badge).borderInlineStartColor).toBe('rgb(7, 202, 253)');
    expect(getComputedStyle(win2.heading).borderInlineStartColor).toBe('rgb(7, 202, 253)');
    expect(getComputedStyle(win2Prog2).borderInlineStartColor).toBe('rgb(7, 202, 253)');
    expect(getComputedStyle(p1Badge).borderInlineStartColor).toBe(JADE);
  } finally {
    root.remove();
  }
});
