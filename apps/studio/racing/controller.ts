import type { ArchLabelAnchor, CheckpointStrokeAnchor } from './scene.js';
import {
  approachDistanceOptions,
  checkpointActivationOptions,
  checkpointBlendModeOptions,
  defaultState,
  isApproachDistance,
  isCheckpointActivation,
  isCheckpointBlendMode,
  isLightingId,
  isMarkerKind,
  isStudyView,
  lightingById,
  markerOptions,
  studyViews,
  type MarkerStudyState,
} from './state.js';

export class MarkerArchStudyElement extends HTMLElement {
  #disconnect?: () => void;

  connectedCallback() {
    const viewport = this.querySelector<HTMLElement>('[data-viewport]')!;
    const checkpointStroke = this.querySelector<HTMLElement>('[data-checkpoint-stroke]')!;
    const archLabel = this.querySelector<HTMLElement>('[data-arch-label]')!;
    const placeholder = this.querySelector<HTMLElement>('[data-placeholder]')!;
    const message = this.querySelector<HTMLElement>('[data-preview-message]')!;
    const retry = this.querySelector<HTMLButtonElement>('[data-launch]')!;
    const markerButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-marker]')];
    const lightingButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-lighting]')];
    const viewButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-view]')];
    const activationButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-activation]')];
    const distanceButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-distance]')];
    const blendButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-blend]')];
    const checkpointControls = this.querySelector<HTMLElement>('[data-checkpoint-controls]')!;
    const distanceControls = this.querySelector<HTMLElement>('[data-distance-controls]')!;
    const blendControls = this.querySelector<HTMLElement>('[data-blend-controls]')!;
    const tagMarker = this.querySelector<HTMLElement>('[data-tag-marker]')!;
    const tagView = this.querySelector<HTMLElement>('[data-tag-view]')!;
    const tagBlend = this.querySelector<HTMLElement>('[data-tag-blend]')!;
    const tagBlendLabel = this.querySelector<HTMLElement>('[data-tag-blend-label]')!;
    const tagLighting = this.querySelector<HTMLElement>('[data-tag-lighting]')!;
    const description = this.querySelector<HTMLElement>('[data-lighting-description]')!;
    const status = this.querySelector<HTMLElement>('[data-status]')!;
    const statusMeasures = [...this.querySelectorAll<HTMLElement>('[data-status-measure]')];
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    const element = this;

    // Local-only state: never modifies saved cities, source files or the URL.
    let current: MarkerStudyState = { ...defaultState };
    let run: AbortController | undefined;
    let draw: Awaited<ReturnType<typeof import('./scene.js').mountMarkerArchScene>> | undefined;
    let canvasEl: HTMLCanvasElement | undefined;
    let visible = false;

    function hideArchLabel() {
      archLabel.hidden = true;
      archLabel.style.removeProperty('left');
      archLabel.style.removeProperty('top');
    }

    function hideCheckpointStroke() {
      checkpointStroke.hidden = true;
      checkpointStroke.style.removeProperty('left');
      checkpointStroke.style.removeProperty('top');
      checkpointStroke.style.removeProperty('width');
      checkpointStroke.style.removeProperty('height');
    }

    function positionCheckpointStroke(anchor: CheckpointStrokeAnchor | null) {
      const isActiveCheckpointChase =
        current.marker === 'checkpoint' &&
        current.view === 'chase' &&
        current.checkpointActivation === 'active';
      if (
        !isActiveCheckpointChase ||
        !anchor ||
        !Number.isFinite(anchor.x) ||
        !Number.isFinite(anchor.y) ||
        !Number.isFinite(anchor.width) ||
        !Number.isFinite(anchor.viewportWidth) ||
        !Number.isFinite(anchor.viewportHeight) ||
        anchor.width <= 0 ||
        anchor.viewportWidth <= 0 ||
        anchor.viewportHeight <= 0
      ) {
        hideCheckpointStroke();
        return;
      }

      const minWidth = Math.max(10, Math.min(16, anchor.viewportWidth * (16 / 1280)));
      const width = Math.min(anchor.viewportWidth, Math.max(minWidth, anchor.width));
      const height = anchor.viewportHeight * 0.4;
      const left = anchor.x - width * 0.5;
      const top = anchor.y - height;

      if (
        left + width < 0 ||
        left > anchor.viewportWidth ||
        anchor.y < 0 ||
        top > anchor.viewportHeight
      ) {
        hideCheckpointStroke();
        return;
      }

      checkpointStroke.style.width = `${width.toFixed(1)}px`;
      checkpointStroke.style.height = `${height.toFixed(1)}px`;
      checkpointStroke.style.left = `${left.toFixed(1)}px`;
      checkpointStroke.style.top = `${top.toFixed(1)}px`;
      checkpointStroke.hidden = false;
    }

    function positionArchLabel(anchor: ArchLabelAnchor | null) {
      if (!anchor || current.view !== 'builder') {
        hideArchLabel();
        return;
      }

      archLabel.textContent = current.marker === 'checkpoint' ? 'CP 01' : 'START / FINISH';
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
      canvasEl = undefined;
      hideArchLabel();
      hideCheckpointStroke();
      viewport.querySelector('canvas')?.remove();
      viewport.setAttribute('aria-busy', 'false');
      placeholder.hidden = false;
      retry.hidden = phase !== 'error';
      message.textContent = phase === 'error'
        ? 'The live view could not run in this browser. Both studies and lighting choices are described below.'
        : 'Loading live marker study…';
      element.dataset.state = phase;
    }

    function paint(): boolean {
      if (!draw) {
        hideArchLabel();
        hideCheckpointStroke();
        return false;
      }
      try {
        const anchors = draw(current);
        positionArchLabel(anchors.archLabel);
        positionCheckpointStroke(anchors.checkpointStroke);
        placeholder.hidden = true;
        viewport.setAttribute('aria-busy', 'false');
        element.dataset.state = 'ready';
        return true;
      } catch {
        stop('error');
        return false;
      }
    }

    function describeCurrent() {
      const markerLabel = markerOptions.find(({ id }) => id === current.marker)?.label ?? 'Start / Finish';
      const option = lightingById[current.lighting];
      const viewLabel = studyViews.find(({ id }) => id === current.view)?.label ?? 'Builder';
      const isCheckpointChase = current.marker === 'checkpoint' && current.view === 'chase';
      const isActiveCheckpointChase = isCheckpointChase && current.checkpointActivation === 'active';
      const activationLabel = checkpointActivationOptions.find(({ id }) => id === current.checkpointActivation)?.label ?? 'Active';
      const distanceLabel = approachDistanceOptions.find(({ id }) => id === current.approachDistance)?.label ?? 'Approach';
      const blendLabel = checkpointBlendModeOptions.find(({ id }) => id === current.checkpointBlendMode)?.label ?? 'Hard Light';

      const formatActiveStatus = (activeBlendLabel: string) =>
        `Showing ${markerLabel} (${activationLabel}, ${distanceLabel}, ${activeBlendLabel}) with ${option.label} in ${viewLabel} view.`;

      const detail = current.marker === 'checkpoint'
        ? isCheckpointChase
          ? `${activationLabel} · ${distanceLabel}`
          : 'Permanent paint · CP 01'
        : 'Arch';

      const statusText = isActiveCheckpointChase
        ? formatActiveStatus(blendLabel)
        : isCheckpointChase
          ? `Showing ${markerLabel} (${activationLabel}, ${distanceLabel}) with ${option.label} in ${viewLabel} view.`
          : `Showing ${markerLabel} with ${option.label} in ${viewLabel} view.`;

      const captionText = isCheckpointChase
        ? isActiveCheckpointChase
          ? `One flat translucent Action Yellow (#fcba03, 48% base opacity fading smoothly upward to zero) HUD overlay sits over all scenery including buildings, anchored to the projected tile centre above the permanent Light Jade and Ceramic White asphalt paint. Blend modes Normal, Hard Light and Screen share identical geometry, colour and opacity. ${option.summary}`
          : `Inactive checkpoint keeps only the permanent Light Jade corner brackets, slanted rally stripes and Ceramic White 01 asphalt paint with no HUD overlay. ${option.summary}`
        : option.summary;

      const ariaLabel = isActiveCheckpointChase
        ? `Checkpoint marker ${activationLabel} at ${distanceLabel} distance with ${blendLabel} blend mode under ${option.label} in Chase view`
        : isCheckpointChase
          ? `Checkpoint marker ${activationLabel} at ${distanceLabel} distance under ${option.label} in Chase view`
          : `${markerLabel} marker under ${option.label} in ${viewLabel} view`;

      return {
        markerLabel,
        option,
        viewLabel,
        blendLabel,
        isCheckpointChase,
        isActiveCheckpointChase,
        detail,
        statusText,
        formatActiveStatus,
        captionText,
        ariaLabel,
      };
    }

    function updateUi() {
      const info = describeCurrent();
      for (const button of markerButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.marker === current.marker));
      }
      for (const button of lightingButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.lighting === current.lighting));
      }
      for (const button of viewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.view === current.view));
      }
      for (const button of activationButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.activation === current.checkpointActivation));
      }
      for (const button of distanceButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.distance === current.approachDistance));
      }
      for (const button of blendButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.blend === current.checkpointBlendMode));
      }
      checkpointControls.hidden = !info.isCheckpointChase;
      distanceControls.hidden = !info.isCheckpointChase;
      blendControls.hidden = !info.isActiveCheckpointChase;
      checkpointStroke.dataset.blendMode = current.checkpointBlendMode;
      tagMarker.textContent = info.markerLabel;
      tagView.textContent = info.isCheckpointChase ? `${info.viewLabel} · ${info.detail}` : info.viewLabel;
      tagBlend.hidden = !info.isActiveCheckpointChase;
      tagBlendLabel.textContent = info.isActiveCheckpointChase ? info.blendLabel : '';
      tagLighting.textContent = info.option.label;
      description.textContent = info.captionText;
      status.textContent = info.statusText;
      for (const measure of statusMeasures) {
        measure.hidden = !info.isActiveCheckpointChase;
        if (info.isActiveCheckpointChase) {
          const measureOption = checkpointBlendModeOptions.find(({ id }) => id === measure.dataset.statusMeasure);
          measure.textContent = measureOption ? info.formatActiveStatus(measureOption.label) : '';
        } else {
          measure.textContent = '';
        }
      }
      canvasEl?.setAttribute('aria-label', info.ariaLabel);

      paint();
    }

    async function start() {
      if (run) return;
      const active = new AbortController();
      run = active;
      hideArchLabel();
      hideCheckpointStroke();
      retry.hidden = true;
      message.textContent = 'Loading live marker study…';
      viewport.setAttribute('aria-busy', 'true');
      element.dataset.state = 'loading';

      try {
        const { mountMarkerArchScene } = await import('./scene.js');
        if (active.signal.aborted) return;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', describeCurrent().ariaLabel);
        canvas.addEventListener('webglcontextlost', () => stop('error'), { signal: active.signal });
        viewport.prepend(canvas);
        canvasEl = canvas;
        const render = await mountMarkerArchScene(canvas, active.signal);
        if (active.signal.aborted) return;
        draw = render;
        updateUi();
        if (active.signal.aborted) return;
        const resize = new ResizeObserver(() => paint());
        resize.observe(viewport);
        active.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
      } catch {
        if (!active.signal.aborted) stop('error');
      }
    }

    for (const button of markerButtons) {
      button.addEventListener('click', () => {
        const marker = button.dataset.marker;
        if (!isMarkerKind(marker) || marker === current.marker) return;
        current = { ...current, marker };
        updateUi();
      }, { signal });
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

    for (const button of activationButtons) {
      button.addEventListener('click', () => {
        const activation = button.dataset.activation;
        if (!isCheckpointActivation(activation) || activation === current.checkpointActivation) return;
        current = { ...current, checkpointActivation: activation };
        updateUi();
      }, { signal });
    }

    for (const button of distanceButtons) {
      button.addEventListener('click', () => {
        const distance = button.dataset.distance;
        if (!isApproachDistance(distance) || distance === current.approachDistance) return;
        current = { ...current, approachDistance: distance };
        updateUi();
      }, { signal });
    }

    for (const button of blendButtons) {
      button.addEventListener('click', () => {
        const blend = button.dataset.blend;
        if (!isCheckpointBlendMode(blend) || blend === current.checkpointBlendMode) return;
        current = { ...current, checkpointBlendMode: blend };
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
