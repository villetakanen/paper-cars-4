import { makeDistrict, type FixtureId } from '../../../src/city/fixtures/industrial.js';
import { generateScenery } from '../../../src/city/scenery.js';
import { defaults, fixtures, readState, stateUrl, type DistrictState } from './state.js';

export class DistrictStudyElement extends HTMLElement {
  #disconnect?: () => void;

  connectedCallback() {
    const form = this.querySelector('form')!;
    const viewport = this.querySelector<HTMLElement>('[data-viewport]')!;
    const placeholder = this.querySelector<HTMLElement>('[data-placeholder]')!;
    const message = this.querySelector<HTMLElement>('[data-preview-message]')!;
    const retry = this.querySelector<HTMLButtonElement>('[data-launch]')!;
    const fixtureButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-fixture]')];
    const cameraButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-camera]')];
    const seed = this.querySelector<HTMLInputElement>('[name=seed]')!;
    const footprint = this.querySelector<HTMLInputElement>('[name=footprint]')!;
    const reset = this.querySelector<HTMLButtonElement>('[data-reset]')!;
    const pin = this.querySelector<HTMLButtonElement>('[data-pin]')!;
    const compare = this.querySelector<HTMLButtonElement>('[data-compare]')!;
    const baselineStatus = this.querySelector<HTMLElement>('[data-baseline]')!;
    const observe = this.querySelector<HTMLElement>('[data-observe]')!;
    const sceneRole = this.querySelector<HTMLElement>('[data-scene-role]')!;
    const sceneLabel = this.querySelector<HTMLElement>('[data-scene-label]')!;
    const workshops = this.querySelector<HTMLElement>('[data-count=workshop]')!;
    const warehouses = this.querySelector<HTMLElement>('[data-count=warehouse]')!;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const element = this;

    let current = readState(new URL(window.location.href));
    let baseline: FixtureId | undefined;
    let comparing = false;
    let run: AbortController | undefined;
    let draw: Awaited<ReturnType<typeof import('./district.js').mountDistrict>> | undefined;
    let activeDistrict: ReturnType<typeof districtFor> | undefined;
    let visible = false;

    function syncLocation() {
      const url = new URL(window.location.href);
      current = readState(url);
      baseline = fixtures.find(fixture => fixture.id === url.searchParams.get('baseline'))?.id;
      comparing = Boolean(baseline) && url.searchParams.get('compare') === '1';
    }

    function syncUrl() {
      const url = stateUrl(new URL(window.location.href), current);
      if (baseline) url.searchParams.set('baseline', baseline);
      else url.searchParams.delete('baseline');
      if (comparing) url.searchParams.set('compare', '1');
      else url.searchParams.delete('compare');
      window.history.replaceState(window.history.state, '', url);
    }

    function districtFor(fixture: FixtureId, sceneSeed: number) {
      const city = makeDistrict(fixture, sceneSeed);
      return { fixture, seed: sceneSeed, city, objects: generateScenery(city) };
    }

    function stop(phase: 'idle' | 'error' = 'idle') {
      run?.abort();
      run = undefined;
      draw = undefined;
      viewport.querySelector('canvas')?.remove();
      viewport.setAttribute('aria-busy', 'false');
      placeholder.hidden = false;
      retry.hidden = phase !== 'error';
      message.textContent = phase === 'error'
        ? 'The live district could not run. The fixture notes below describe what to look for.'
        : 'Loading live district…';
      element.dataset.state = phase;
    }

    function paint() {
      if (!draw || !activeDistrict) return;
      try {
        draw({
          city: activeDistrict.city,
          objects: activeDistrict.objects,
          chase: current.view === 'chase',
          footprint: current.footprint,
        });
        placeholder.hidden = true;
        viewport.setAttribute('aria-busy', 'false');
        element.dataset.state = 'ready';
      } catch {
        stop('error');
      }
    }

    function updateView() {
      for (const button of fixtureButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.fixture === current.fixture));
      }
      for (const button of cameraButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.camera === current.view));
      }
      seed.value = String(current.seed);
      footprint.checked = current.footprint;
      compare.disabled = !baseline;
      compare.textContent = comparing ? 'Show current' : 'Show baseline';
      compare.setAttribute('aria-pressed', String(comparing));
      element.toggleAttribute('data-comparing', comparing);

      const pinned = fixtures.find(({ id }) => id === baseline);
      baselineStatus.textContent = pinned
        ? `Baseline: ${pinned.label} · Seed, camera mode and footprints are shared.`
        : 'Pin a layout, then switch districts to compare at the same seed and camera mode.';

      const fixtureId = comparing && baseline ? baseline : current.fixture;
      const fixture = fixtures.find(({ id }) => id === fixtureId)!;
      sceneRole.textContent = comparing ? 'Baseline' : 'Current';
      sceneLabel.textContent = fixture.label;
      observe.textContent = fixture.observe;

      if (activeDistrict?.fixture !== fixtureId || activeDistrict.seed !== current.seed) {
        activeDistrict = districtFor(fixtureId, current.seed);
        workshops.textContent = String(activeDistrict.objects.filter(({ kind }) => kind === 'workshop').length);
        warehouses.textContent = String(activeDistrict.objects.filter(({ kind }) => kind === 'warehouse').length);
      }
      paint();
    }

    async function start() {
      if (run) return;
      const active = new AbortController();
      run = active;
      retry.hidden = true;
      message.textContent = 'Loading live district…';
      viewport.setAttribute('aria-busy', 'true');
      element.dataset.state = 'loading';

      try {
        const { mountDistrict } = await import('./district.js');
        if (active.signal.aborted) return;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Rendered industrial district');
        canvas.addEventListener('webglcontextlost', () => stop('error'), { signal: active.signal });
        viewport.prepend(canvas);
        const render = await mountDistrict(canvas, active.signal);
        if (active.signal.aborted) return;
        draw = render;
        paint();
        if (active.signal.aborted) return;
        const resize = new ResizeObserver(paint);
        resize.observe(viewport);
        active.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
      } catch {
        if (!active.signal.aborted) stop('error');
      }
    }

    function change(next: DistrictState) {
      current = next;
      syncUrl();
      updateView();
    }

    function changeSeed() {
      const input = seed.valueAsNumber;
      const next = Number.isSafeInteger(input) ? input : current.seed;
      if (next !== current.seed) change({ ...current, seed: next });
      else seed.value = String(current.seed);
    }

    for (const button of fixtureButtons) {
      button.addEventListener('click', () => {
        comparing = false;
        change({ ...current, fixture: button.dataset.fixture as FixtureId });
      }, { signal });
    }
    for (const button of cameraButtons) {
      button.addEventListener('click', () => {
        change({ ...current, view: button.dataset.camera === 'chase' ? 'chase' : 'builder' });
      }, { signal });
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      changeSeed();
    }, { signal });
    seed.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        changeSeed();
      }
    }, { signal });
    seed.addEventListener('change', changeSeed, { signal });
    seed.addEventListener('blur', changeSeed, { signal });
    footprint.addEventListener('change', () => change({ ...current, footprint: footprint.checked }), { signal });
    reset.addEventListener('click', () => {
      baseline = undefined;
      comparing = false;
      change({ ...defaults });
    }, { signal });
    pin.addEventListener('click', () => {
      baseline = current.fixture;
      comparing = false;
      change(current);
    }, { signal });
    compare.addEventListener('click', () => {
      if (!baseline) return;
      comparing = !comparing;
      change(current);
    }, { signal });
    retry.addEventListener('click', start, { signal });

    syncLocation();
    updateView();
    const intersection = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      if (visible && element.dataset.state === 'idle') void start();
    });
    intersection.observe(viewport);
    window.addEventListener('popstate', () => {
      syncLocation();
      updateView();
    }, { signal });
    window.addEventListener('pagehide', () => stop(), { signal });
    window.addEventListener('pageshow', event => {
      if (event.persisted && visible) void start();
    }, { signal });

    this.#disconnect = () => {
      intersection.disconnect();
      stop();
      lifecycle.abort();
    };
  }

  disconnectedCallback() {
    this.#disconnect?.();
    this.#disconnect = undefined;
  }
}
