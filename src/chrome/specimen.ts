import '../dev-docs/tray';

// Deliberately local fixtures: no game imports, storage, timers, or race input bindings.
const slants = [4, 8, 11] as const;
const backings = [
  { id: 'flat', name: 'Flat fill', note: 'Solid Midnight Indigo' },
  { id: 'frost', name: 'Frosted dusk', note: '68% ink · 12 px blur · 125% saturation' },
  { id: 'hard-light', name: 'Subtle hard-light', note: 'A faint amber pass on the ink backing' },
] as const;

type Backing = typeof backings[number]['id'];

function comparison(id: string, label: string, detail: string, angle: typeof slants[number], backing: Backing) {
  return `<figure>
    <div class="street plate-scene" data-backing="${backing}" style="--lean: -${angle}deg">
      <button type="button" class="plate sample-action" aria-pressed="false" aria-describedby="${id}"><span>Stage ready</span></button>
      <fieldset class="category-strip">
        <legend class="sr-only">${label} category tabs</legend>
        ${['Road', 'Gravel'].map((name, i) => `<label class="choice">
          <input type="radio" name="${id}" ${i === 0 ? 'checked' : ''} />
          <span class="plate"><span>${name}</span></span>
        </label>`).join('')}
      </fieldset>
    </div>
    <figcaption id="${id}"><strong>${label}</strong><span>${detail}</span></figcaption>
  </figure>`;
}

document.querySelector('#slant-samples')!.innerHTML = slants.map(angle =>
  comparison(`lean-${angle}`, `${angle}°`, 'Flat fill', angle, 'flat'),
).join('');
document.querySelector('#backing-samples')!.innerHTML = backings.map(({ id, name, note }) =>
  comparison(`backing-${id}`, name, note, 8, id),
).join('');
for (const sample of document.querySelectorAll<HTMLButtonElement>('.sample-action')) {
  sample.addEventListener('click', () => sample.setAttribute('aria-pressed', String(sample.getAttribute('aria-pressed') !== 'true')));
}

const cars = [
  { name: 'Sports Car', profile: 'M8 32 19 25 36 23 54 12 77 13 95 25 113 28 118 36 114 42H10Z', glass: 'M43 23 56 15H75L86 23Z', stats: { Speed: 3, Drift: 3, Grip: 1 } },
  { name: 'Family Car', profile: 'M8 29 24 24 37 10H76L91 23 110 24 117 32V42H8Z', glass: 'M31 24 41 13H74L86 24Z', stats: { Speed: 2, Drift: 2, Grip: 2 } },
  { name: 'Jeep', profile: 'M9 24 17 20 24 6H78L85 21H110L117 28V40H9Z', glass: 'M21 21 27 9H75L81 21Z', stats: { Speed: 1, Drift: 1, Grip: 3 } },
];

const segments = (total: number, lit: number) => `<span class="segments" aria-hidden="true">${
  Array.from({ length: total }, (_, i) => i < lit ? '<i class="lit"></i>' : '<i></i>').join('')
}</span>`;

const handlingMax = 3;

document.querySelector('#car-samples')!.innerHTML = cars.map(({ name, profile, glass, stats }, i) => `<label class="choice">
  <input type="radio" name="demo-car" value="${name}" aria-label="${name}" ${i === 0 ? 'checked' : ''} />
  <span class="car-card">
    <span class="car-title plate"><span><b class="meta">0${i + 1}</b> ${name}</span></span>
    <svg class="car-media" viewBox="0 0 126 57" aria-hidden="true" focusable="false">
      <path d="${profile}" fill="currentColor" />
      <path d="${glass}" fill="#182238" />
      <path d="M12 34H114" stroke="#111522" opacity=".55" />
      <g fill="#111522"><circle cx="29" cy="41" r="9"/><circle cx="97" cy="41" r="9"/></g>
      <g fill="#aab4ca"><circle cx="29" cy="41" r="4"/><circle cx="97" cy="41" r="4"/></g>
    </svg>
    ${Object.entries(stats).map(([stat, value]) => `<span class="car-stat meta">${stat}<span class="car-stat-reading" aria-hidden="true">${segments(handlingMax, value)}<span>${value}/${handlingMax}</span></span><span class="sr-only">${value} of ${handlingMax}</span></span>`).join('')}
  </span>
</label>`).join('');

const stageStatus = document.querySelector('#stage-status')!;
document.querySelector('#stage-sample')!.addEventListener('click', () => {
  const car = document.querySelector<HTMLInputElement>('input[name="demo-car"]:checked')!;
  stageStatus.textContent = `${car.value} · Demo only. No race started.`;
});
document.querySelector('#car-samples')!.addEventListener('change', () => { stageStatus.textContent = ''; });

const keycaps = (keys: string[]) => keys.map(key => `<kbd>${key}</kbd>`).join(' ');

function hud(player: 1 | 2, elapsed: string, cleared: number, bearing: number, solo = false) {
  const direction = bearing > 0 ? 'right' : 'left';
  const keys = player === 1 ? ['W', 'A', 'S', 'D'] : ['↑', '←', '↓', '→'];
  return `<div class="street race-frame" role="group" aria-label="${solo ? 'Time Trial HUD' : `Player ${player} HUD`}" data-player="${player}">
    <div class="hud-top">
      <div class="hud-clock">
        <span class="plate clock"><span><small>${solo ? 'Elapsed' : `P${player} / Elapsed`}</small><strong>${elapsed}</strong></span></span>
        ${solo ? '<span class="plate best"><span>Best 00:37.96</span></span>' : ''}
      </div>
      <div class="hud-target">
        <span class="plate"><span><span class="sr-only">Checkpoints cleared: </span><span>CP 0${cleared}/04</span>${segments(4, cleared)}</span></span>
        <span class="plate bearing"><span><svg viewBox="0 0 20 20" aria-hidden="true" style="--bearing: ${bearing}deg"><path d="m3 13 7-7 7 7" fill="none" stroke="currentColor" stroke-width="3"/></svg>CP 0${cleared + 1} · ${Math.abs(bearing)}° ${direction}</span></span>
      </div>
    </div>
    <p class="key-guide"><span>Drive ${keycaps(keys)}</span><span>Handbrake ${keycaps([player === 1 ? 'L Shift' : 'R Shift'])}</span></p>
  </div>`;
}

document.querySelector('#solo-sample')!.innerHTML = hud(1, '00:38.42', 2, 28, true);
document.querySelector('#split-samples')!.innerHTML = hud(1, '00:24.08', 2, -34) + hud(2, '00:24.08', 1, 51);
