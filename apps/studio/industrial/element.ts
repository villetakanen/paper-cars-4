import type { IndustrialSettings } from './scene.js';

export class IndustrialStudyElement extends HTMLElement {
  #disconnect?: () => void;

  connectedCallback() {
    const launch = this.querySelector<HTMLButtonElement>('[data-launch]')!;
    const controls = this.querySelector<HTMLFieldSetElement>('fieldset')!;
    const form = this.querySelector<HTMLFormElement>('form')!;
    const viewport = this.querySelector<HTMLElement>('[data-viewport]')!;
    const status = this.querySelector<HTMLElement>('[role="status"]')!;
    const lifecycle = new AbortController();
    let run: AbortController | undefined;
    let draw: ReturnType<typeof resizeDraw> | undefined;

    function setIdle() {
      launch.hidden = false;
      launch.disabled = false;
      controls.disabled = true;
      viewport.setAttribute('aria-busy', 'false');
      viewport.querySelector('canvas')?.remove();
    }

    function stop() {
      run?.abort();
      run = undefined;
      draw = undefined;
      setIdle();
    }

    function settings(): IndustrialSettings {
      const values = new FormData(form);
      return {
        seed: Number(values.get('seed')),
        faceEast: values.get('rotation') === 'east',
        chase: values.get('view') === 'chase',
        footprint: values.has('footprint'),
      };
    }

    function fail() {
      stop();
      status.textContent = 'The live view could not run. You can try again or follow the written comparison.';
      launch.textContent = 'Try live view again';
    }

    function resizeDraw(render: (next: IndustrialSettings) => void) {
      return () => {
        try {
          render(settings());
          return true;
        } catch {
          fail();
          return false;
        }
      };
    }

    function describeView() {
      const { seed, faceEast, chase, footprint } = settings();
      status.textContent = `Seed ${seed} · ${faceEast ? 'East frontage (90°)' : 'South frontage (0°)'} · ${chase ? 'Chase' : 'Builder'} · Footprint ${footprint ? 'shown' : 'hidden'}`;
    }

    async function start() {
      if (run) return;
      const active = new AbortController();
      run = active;
      const { signal } = active;
      launch.disabled = true;
      controls.disabled = true;
      viewport.setAttribute('aria-busy', 'true');
      status.textContent = 'Loading live workshop…';
      try {
        const { mountIndustrialScene } = await import('./scene.js');
        if (signal.aborted) return;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Rendered workshop and street');
        canvas.addEventListener('webglcontextlost', fail, { signal });
        viewport.append(canvas);
        const render = await mountIndustrialScene(canvas, signal);
        if (signal.aborted) return;
        controls.disabled = false;
        draw = resizeDraw(render);
        if (!draw()) return;
        viewport.setAttribute('aria-busy', 'false');
        if (document.activeElement === launch) form.querySelector('select')?.focus();
        launch.hidden = true;
        describeView();
        const observer = new ResizeObserver(() => { if (!signal.aborted) draw?.(); });
        observer.observe(viewport);
        signal.addEventListener('abort', () => observer.disconnect(), { once: true });
      } catch {
        if (!signal.aborted) fail();
      } finally {
        if (!signal.aborted) launch.disabled = false;
      }
    }

    function updateView() {
      if (draw?.()) describeView();
    }

    setIdle();
    const { signal } = lifecycle;
    launch.addEventListener('click', start, { signal });
    form.addEventListener('change', updateView, { signal });
    form.addEventListener('reset', () => {
      // The form restores its defaults after dispatching the reset event.
      setTimeout(() => { if (!signal.aborted) updateView(); }, 0);
    }, { signal });
    form.addEventListener('submit', event => event.preventDefault(), { signal });
    window.addEventListener('pagehide', () => {
      stop();
      launch.textContent = 'Load live workshop';
      status.textContent = 'Load the workshop to compare its frontage and footprint.';
    }, { signal });
    this.#disconnect = () => {
      stop();
      lifecycle.abort();
    };
  }

  disconnectedCallback() {
    this.#disconnect?.();
    this.#disconnect = undefined;
  }
}
