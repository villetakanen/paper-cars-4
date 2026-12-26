import type { ArchLabelAnchor } from './scene.js';
import {
  defaultState,
  isLightingId,
  isStudyView,
  lightingById,
  studyViews,
  type MarkerStudyState,
} from './state.js';

export class MarkerArchStudyElement extends HTMLElement {
  #disconnect?: () => void;

  connectedCallback() {
    const viewport = this.querySelector<HTMLElement>('[data-viewport]')!;
    const archLabel = this.querySelector<HTMLElement>('[data-arch-label]')!;
    const placeholder = this.querySelector<HTMLElement>('[data-placeholder]')!;
    const message = this.querySelector<HTMLElement>('[data-preview-message]')!;
    const retry = this.querySelector<HTMLButtonElement>('[data-launch]')!;
    const lightingButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-lighting]')];
    const viewButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-view]')];
    const tagView = this.querySelector<HTMLElement>('[data-tag-view]')!;
    const tagLighting = this.querySelector<HTMLElement>('[data-tag-lighting]')!;
    const description = this.querySelector<HTMLElement>('[data-lighting-description]')!;
    const status = this.querySelector<HTMLElement>('[data-status]')!;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const element = this;

    // Local-only state: never modifies saved cities, source files or the URL.
    let current: MarkerStudyState = { ...defaultState };
    let run: AbortController | undefined;
    let draw: Awaited<ReturnType<typeof import('./scene.js').mountMarkerArchScene>> | undefined;
    let visible = false;

    function hideArchLabel() {
      archLabel.hidden = true;
      archLabel.style.removeProperty('left');
      archLabel.style.removeProperty('top');
    }

    function positionArchLabel(anchor: ArchLabelAnchor | null) {
      if (!anchor || current.view !== 'builder') {
        hideArchLabel();
        return;
      }

      archLabel.hidden = false;
      const width = archLabel.offsetWidth;
      const height = archLabel.offsetHeight;
      const gap = anchor.viewportWidth < 480 ? 8 : 10;
      const skewOverhang = Math.ceil(height * 0.22);
      const edgePad = 8 + skewOverhang;

      let left = anchor.x + gap;
      let top = anchor.y - gap - height;

      const maxLeft = Math.max(edgePad, anchor.viewportWidth - edgePad - width);
      const clampedLeft = Math.min(Math.max(edgePad, left), maxLeft);
      if (clampedLeft < anchor.x) {
        top = Math.min(top, anchor.archTopY - gap - height);
      }
      left = clampedLeft;

      const maxTop = Math.max(8, anchor.viewportHeight - 8 - height);
      top = Math.min(Math.max(8, top), maxTop);

      archLabel.style.left = `${left.toFixed(1)}px`;
      archLabel.style.top = `${top.toFixed(1)}px`;
    }

    function stop(phase: 'idle' | 'error' = 'idle') {
      run?.abort();
      run = undefined;
      draw = undefined;
      hideArchLabel();
      viewport.querySelector('canvas')?.remove();
      viewport.setAttribute('aria-busy', 'false');
      placeholder.hidden = false;
      retry.hidden = phase !== 'error';
      message.textContent = phase === 'error'
        ? 'The live view could not run in this browser. Both lighting choices are described below.'
        : 'Loading live lighting comparison…';
      element.dataset.state = phase;
    }

    function paint() {
      if (!draw) {
        hideArchLabel();
        return;
      }
      try {
        const anchor = draw(current);
        positionArchLabel(anchor);
        placeholder.hidden = true;
        viewport.setAttribute('aria-busy', 'false');
        element.dataset.state = 'ready';
      } catch {
        stop('error');
      }
    }

    function updateUi() {
      const option = lightingById[current.lighting];
      const viewLabel = studyViews.find(({ id }) => id === current.view)?.label ?? 'Builder';
      for (const button of lightingButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.lighting === current.lighting));
      }
      for (const button of viewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.view === current.view));
      }
      tagView.textContent = viewLabel;
      tagLighting.textContent = option.label;
      description.textContent = option.summary;
      status.textContent = `Showing ${option.label} in ${viewLabel} view.`;
      paint();
    }

    async function start() {
      if (run) return;
      const active = new AbortController();
      run = active;
      hideArchLabel();
      retry.hidden = true;
      message.textContent = 'Loading live lighting comparison…';
      viewport.setAttribute('aria-busy', 'true');
      element.dataset.state = 'loading';

      try {
        const { mountMarkerArchScene } = await import('./scene.js');
        if (active.signal.aborted) return;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Start / Finish arch lighting comparison in Builder and Chase views');
        canvas.addEventListener('webglcontextlost', () => stop('error'), { signal: active.signal });
        viewport.prepend(canvas);
        const render = await mountMarkerArchScene(canvas, active.signal);
        if (active.signal.aborted) return;
        draw = render;
        updateUi();
        if (active.signal.aborted) return;
        const resize = new ResizeObserver(paint);
        resize.observe(viewport);
        active.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
      } catch {
        if (!active.signal.aborted) stop('error');
      }
    }

    for (const button of lightingButtons) {
      button.addEventListener('click', () => {
        const id = button.dataset.lighting;
        if (!isLightingId(id) || id === current.lighting) return;
        current = { ...current, lighting: id };
        updateUi();
      }, { signal });
    }

    for (const button of viewButtons) {
      button.addEventListener('click', () => {
        const view = button.dataset.view;
        if (!isStudyView(view) || view === current.view) return;
        current = { ...current, view };
        updateUi();
      }, { signal });
    }

    retry.addEventListener('click', () => {
      void start();
    }, { signal });

    updateUi();

    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible && element.dataset.state === 'idle') void start();
    });
    intersection.observe(viewport);

    window.addEventListener('pagehide', () => stop(), { signal });
    window.addEventListener('pageshow', (event) => {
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
