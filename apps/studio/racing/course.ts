import type {
  Mode2InspectState,
  Mode2InspectTarget,
  Mode2InspectView,
} from '../../../src/mode2/mountMode2.js';
import {
  DEFAULT_MARKER_HUD_CONFIG,
  parseMarkerCssPx,
  resolveMarkerHudConfig,
  type MarkerHudConfig,
} from '../../../src/mode2/rallyHud.js';

type CourseFixture = 'open' | 'stacked';
type WorkbenchMode = 'inspect' | 'drive' | 'split-screen' | 'build';

function parseFixture(value: string | null | undefined): CourseFixture {
  return value === 'stacked' ? 'stacked' : 'open';
}

function sameTarget(a: Mode2InspectTarget, b: Mode2InspectTarget): boolean {
  return a.type === b.type && (a.index ?? 0) === (b.index ?? 0);
}

function formatFinishSize(labelPx: number): string {
  return `${Math.max(10, Math.round((labelPx * 1.9) / 2.75))}px`;
}

function parseColorToHex(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  const shortHex = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (shortHex) return `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`;
  const rgb = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgb) {
    const toHex = (value: string) => Math.max(0, Math.min(255, Number(value))).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1]!)}${toHex(rgb[2]!)}${toHex(rgb[3]!)}`;
  }
  return null;
}

function resolveColorInputHex(color: string, scope: HTMLElement): string | null {
  const seen = new Set<string>();
  let current = color.trim();
  const styles = getComputedStyle(scope);
  while (current) {
    const direct = parseColorToHex(current);
    if (direct) return direct;
    const varMatch = current.match(/^var\(\s*(--[^,\s)]+)(?:\s*,\s*([^)]+))?\s*\)$/);
    if (!varMatch) break;
    const prop = varMatch[1]!;
    if (seen.has(prop)) {
      current = varMatch[2]?.trim() ?? '';
      continue;
    }
    seen.add(prop);
    const next = styles.getPropertyValue(prop).trim();
    current = next || (varMatch[2]?.trim() ?? '');
  }
  const probe = document.createElement('span');
  probe.hidden = true;
  probe.style.color = color;
  scope.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return parseColorToHex(computed);
}

function isDefaultConfig(config: MarkerHudConfig): boolean {
  return config.beamOpacity === DEFAULT_MARKER_HUD_CONFIG.beamOpacity
    && config.beamWidth === DEFAULT_MARKER_HUD_CONFIG.beamWidth
    && config.jadeColor === DEFAULT_MARKER_HUD_CONFIG.jadeColor
    && config.labelFontSize === DEFAULT_MARKER_HUD_CONFIG.labelFontSize
    && config.finishLabelFontSize === DEFAULT_MARKER_HUD_CONFIG.finishLabelFontSize
    && config.distanceFontSize === DEFAULT_MARKER_HUD_CONFIG.distanceFontSize
    && config.distanceVisible === DEFAULT_MARKER_HUD_CONFIG.distanceVisible;
}

/** Owns the isolated production marker workbench iframe, inspect controls, and session-only HUD tuning. */
export class MarkerCourseElement extends HTMLElement {
  #events?: AbortController;

  connectedCallback(): void {
    this.disconnectedCallback();
    const events = new AbortController();
    this.#events = events;

    const host = this.querySelector<HTMLElement>('[data-course-host]')!;
    const status = this.querySelector<HTMLElement>('[data-course-status]')!;
    const resetCourse = this.querySelector<HTMLButtonElement>('[data-course-reset]')!;
    const fixtureLinks = [...this.querySelectorAll<HTMLAnchorElement>('[data-fixture-link]')];
    const modeButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-workbench-mode]')];
    const inspectSection = this.querySelector<HTMLElement>('[data-inspect-section]')!;
    const tuningSection = this.querySelector<HTMLElement>('[data-tuning-section]')!;
    const targetGroup = this.querySelector<HTMLElement>('[data-marker-targets]')!;
    const viewButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-inspect-view]')];
    const stateButtons = [...this.querySelectorAll<HTMLButtonElement>('[data-cue-state]')];
    const occlusionNote = this.querySelector<HTMLElement>('[data-occlusion-note]')!;

    const opacityInput = this.querySelector<HTMLInputElement>('[data-tune="beamOpacity"]')!;
    const opacityOut = this.querySelector<HTMLElement>('[data-tune-value="beamOpacity"]')!;
    const widthInput = this.querySelector<HTMLInputElement>('[data-tune="beamWidth"]')!;
    const widthOut = this.querySelector<HTMLElement>('[data-tune-value="beamWidth"]')!;
    const colorInput = this.querySelector<HTMLInputElement>('[data-tune="jadeColor"]')!;
    const colorOut = this.querySelector<HTMLElement>('[data-tune-value="jadeColor"]')!;
    const labelInput = this.querySelector<HTMLInputElement>('[data-tune="labelFontSize"]')!;
    const labelOut = this.querySelector<HTMLElement>('[data-tune-value="labelFontSize"]')!;
    const distanceSizeInput = this.querySelector<HTMLInputElement>('[data-tune="distanceFontSize"]')!;
    const distanceSizeOut = this.querySelector<HTMLElement>('[data-tune-value="distanceFontSize"]')!;
    const distanceVisibleInput = this.querySelector<HTMLInputElement>('[data-tune="distanceVisible"]')!;
    const resetDefaultsButton = this.querySelector<HTMLButtonElement>('[data-tune-reset]')!;
    const copyConfigButton = this.querySelector<HTMLButtonElement>('[data-tune-copy]')!;
    const fallbackWrap = this.querySelector<HTMLElement>('[data-config-fallback-wrap]')!;
    const fallbackArea = this.querySelector<HTMLTextAreaElement>('[data-config-fallback]')!;

    let frame: HTMLIFrameElement | undefined;
    let targetEvents: AbortController | undefined;
    let selectedFixture: CourseFixture = parseFixture(new URLSearchParams(location.search).get('fixture'));
    let currentMode: WorkbenchMode = 'inspect';
    let currentInspect: Mode2InspectState | null = null;
    let hudConfig: MarkerHudConfig = resolveMarkerHudConfig(null);
    let modeSwitchSeq = 0;
    let activeModeSwitch: number | null = null;
    let activePointerRange = false;
    let colorChangedByPointer = false;

    const isDrivingMode = () => currentMode === 'drive' || currentMode === 'split-screen';

    const postToFrame = (payload: Record<string, unknown>) => {
      const active = frame;
      if (active?.isConnected && active.contentWindow) {
        active.contentWindow.postMessage(payload, location.origin);
      }
    };

    const focusRaceFrame = () => {
      const active = frame;
      if (!active?.isConnected || !isDrivingMode()) return;
      active.focus({ preventScroll: true });
      postToFrame({ type: 'marker-course-focus-race' });
    };

    const setStatus = (text: string) => {
      status.textContent = text;
    };

    const syncFixtureLinks = () => {
      this.dataset.courseFixture = selectedFixture;
      for (const link of fixtureLinks) {
        const isCurrent = link.dataset.fixtureLink === selectedFixture;
        if (isCurrent) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      }
    };

    const syncModeButtons = () => {
      const ready = this.dataset.courseState === 'ready';
      this.dataset.courseMode = currentMode;
      for (const button of modeButtons) {
        button.disabled = !ready || activeModeSwitch !== null;
        button.setAttribute('aria-pressed', String(button.dataset.workbenchMode === currentMode));
      }
      inspectSection.hidden = currentMode !== 'inspect';
    };

    const syncInspectUi = (inspect: Mode2InspectState | null) => {
      currentInspect = inspect;
      if (!inspect) {
        targetEvents?.abort();
        targetEvents = undefined;
        targetGroup.replaceChildren();
        occlusionNote.hidden = true;
        return;
      }
      const existingButtons = [...targetGroup.querySelectorAll<HTMLButtonElement>('button.marker-workbench__chip')];
      const matchesExisting = existingButtons.length === inspect.availableTargets.length
        && inspect.availableTargets.every((item, idx) => {
          const btn = existingButtons[idx]!;
          return btn.dataset.markerType === item.type
            && (btn.dataset.markerIndex ?? '') === (item.index !== undefined ? String(item.index) : '')
            && btn.textContent === item.label;
        });

      if (matchesExisting) {
        inspect.availableTargets.forEach((item, idx) => {
          existingButtons[idx]!.setAttribute('aria-pressed', String(sameTarget(item, inspect.target)));
        });
      } else {
        targetEvents?.abort();
        targetEvents = new AbortController();
        const active = document.activeElement instanceof HTMLButtonElement && targetGroup.contains(document.activeElement)
          ? `${document.activeElement.dataset.markerType ?? ''}:${document.activeElement.dataset.markerIndex ?? ''}`
          : null;
        let restoreFocus: HTMLButtonElement | undefined;
        targetGroup.replaceChildren(...inspect.availableTargets.map((item) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'marker-workbench__chip';
          button.dataset.markerType = item.type;
          if (item.index !== undefined) button.dataset.markerIndex = String(item.index);
          button.textContent = item.label;
          button.setAttribute('aria-pressed', String(sameTarget(item, inspect.target)));
          const key = `${item.type}:${item.index !== undefined ? String(item.index) : ''}`;
          if (active !== null && key === active) restoreFocus = button;
          button.addEventListener('click', () => {
            postToFrame({
              type: 'marker-course-set-inspect',
              target: { type: item.type, ...(item.index !== undefined ? { index: item.index } : {}) },
            });
          }, { signal: targetEvents!.signal });
          return button;
        }));
        restoreFocus?.focus({ preventScroll: true });
      }

      for (const button of viewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.inspectView === inspect.view));
      }
      const isRepair = inspect.target.type === 'repair-slot';
      for (const button of stateButtons) {
        const wantsActive = button.dataset.cueState === 'active';
        button.disabled = isRepair && wantsActive;
        button.setAttribute('aria-pressed', String(isRepair ? !wantsActive : wantsActive === inspect.cueActive));
      }
      occlusionNote.hidden = inspect.view !== 'occluded';
      occlusionNote.dataset.occluded = String(inspect.occluded);
      occlusionNote.textContent = inspect.occluded
        ? 'Building occluding marker'
        : 'No building occluder';
    };

    const syncTuningUi = () => {
      opacityInput.value = String(hudConfig.beamOpacity);
      opacityOut.textContent = hudConfig.beamOpacity.toFixed(2);
      const widthPx = parseMarkerCssPx(hudConfig.beamWidth);
      if (widthPx) widthInput.value = widthPx;
      widthOut.textContent = hudConfig.beamWidth.endsWith('px') ? hudConfig.beamWidth : 'auto';
      const colorHex = resolveColorInputHex(hudConfig.jadeColor, this);
      if (colorHex) colorInput.value = colorHex;
      colorOut.textContent = hudConfig.jadeColor;
      const labelPx = parseMarkerCssPx(hudConfig.labelFontSize);
      if (labelPx) labelInput.value = labelPx;
      labelOut.textContent = hudConfig.labelFontSize.endsWith('px') ? hudConfig.labelFontSize : 'auto';
      const distancePx = parseMarkerCssPx(hudConfig.distanceFontSize);
      if (distancePx) distanceSizeInput.value = distancePx;
      distanceSizeOut.textContent = hudConfig.distanceFontSize.endsWith('px') ? hudConfig.distanceFontSize : 'auto';
      distanceVisibleInput.checked = hudConfig.distanceVisible;
    };

    const pushHudConfig = () => {
      fallbackWrap.hidden = true;
      postToFrame({ type: 'marker-course-set-hud', config: { ...hudConfig } });
      syncTuningUi();
    };

    const dispose = () => {
      targetEvents?.abort();
      targetEvents = undefined;
      const current = frame;
      frame = undefined;
      if (current) {
        try {
          current.contentWindow?.dispatchEvent(new Event('marker-course-dispose'));
        } finally {
          current.remove();
        }
      }
      host.replaceChildren();
    };

    const syncFixtureUrl = (selected: CourseFixture, push: boolean) => {
      const url = new URL(location.href);
      url.searchParams.set('fixture', selected);
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (nextUrl !== `${location.pathname}${location.search}${location.hash}`) {
        if (push) history.pushState(history.state, '', nextUrl);
        else history.replaceState(history.state, '', nextUrl);
      }
    };

    const loadFixture = (mode: WorkbenchMode = currentMode) => {
      dispose();
      if (events.signal.aborted || !this.isConnected) return;
      activeModeSwitch = null;
      currentMode = mode;
      this.dataset.courseState = 'loading';
      syncFixtureLinks();
      syncModeButtons();
      syncInspectUi(null);
      const next = document.createElement('iframe');
      next.title = 'Production marker workbench';
      next.dataset.courseFrame = '';
      const modeQuery = mode === 'inspect' ? '' : `&mode=${mode}`;
      next.src = `${import.meta.env.BASE_URL}studio/_marker-course/?fixture=${selectedFixture}${modeQuery}`;
      frame = next;
      setStatus('Loading marker workbench…');
      host.append(next);
    };

    resetCourse.addEventListener('click', () => {
      loadFixture('inspect');
    }, { signal: events.signal });

    for (const link of fixtureLinks) {
      link.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const nextFixture = parseFixture(link.dataset.fixtureLink);
        selectedFixture = nextFixture;
        syncFixtureUrl(nextFixture, true);
        loadFixture('inspect');
      }, { signal: events.signal });
    }

    for (const button of modeButtons) {
      button.addEventListener('click', () => {
        if (this.dataset.courseState !== 'ready' || activeModeSwitch !== null) return;
        const nextMode = button.dataset.workbenchMode as WorkbenchMode | undefined;
        if (!nextMode) return;
        const switchId = ++modeSwitchSeq;
        activeModeSwitch = switchId;
        syncModeButtons();
        setStatus(nextMode === 'build' ? 'Opening Builder…' : `Switching to ${button.textContent ?? nextMode}…`);
        postToFrame({ type: 'marker-course-set-mode', mode: nextMode, switchId });
      }, { signal: events.signal });
    }

    for (const button of viewButtons) {
      button.addEventListener('click', () => {
        const nextView = button.dataset.inspectView as Mode2InspectView | undefined;
        if (!nextView) return;
        postToFrame({ type: 'marker-course-set-inspect', view: nextView });
      }, { signal: events.signal });
    }

    for (const button of stateButtons) {
      button.addEventListener('click', () => {
        const cueActive = button.dataset.cueState === 'active';
        postToFrame({ type: 'marker-course-set-inspect', cueActive });
      }, { signal: events.signal });
    }

    opacityInput.addEventListener('input', () => {
      hudConfig = { ...hudConfig, beamOpacity: Number(opacityInput.value) };
      pushHudConfig();
    }, { signal: events.signal });

    widthInput.addEventListener('input', () => {
      hudConfig = { ...hudConfig, beamWidth: `${Math.round(Number(widthInput.value))}px` };
      pushHudConfig();
    }, { signal: events.signal });

    colorInput.addEventListener('input', () => {
      hudConfig = { ...hudConfig, jadeColor: colorInput.value.toLowerCase() };
      pushHudConfig();
    }, { signal: events.signal });

    labelInput.addEventListener('input', () => {
      const px = Math.round(Number(labelInput.value));
      hudConfig = {
        ...hudConfig,
        labelFontSize: `${px}px`,
        finishLabelFontSize: formatFinishSize(px),
      };
      pushHudConfig();
    }, { signal: events.signal });

    distanceSizeInput.addEventListener('input', () => {
      hudConfig = { ...hudConfig, distanceFontSize: `${Math.round(Number(distanceSizeInput.value))}px` };
      pushHudConfig();
    }, { signal: events.signal });

    distanceVisibleInput.addEventListener('change', () => {
      hudConfig = { ...hudConfig, distanceVisible: distanceVisibleInput.checked };
      pushHudConfig();
    }, { signal: events.signal });

    // Return pointer users to driving after tuning while keeping keyboard navigation unrestricted.
    tuningSection.addEventListener('pointerdown', (event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
        activePointerRange = true;
      } else if (event.target === colorInput) {
        colorChangedByPointer = true;
      }
    }, { signal: events.signal });

    window.addEventListener('pointerup', () => {
      if (!activePointerRange) return;
      activePointerRange = false;
      focusRaceFrame();
    }, { signal: events.signal });

    window.addEventListener('pointercancel', () => {
      activePointerRange = false;
      colorChangedByPointer = false;
    }, { signal: events.signal });

    tuningSection.addEventListener('keydown', (event) => {
      if (event.target === colorInput) colorChangedByPointer = false;
      if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && isDrivingMode()) {
        event.preventDefault();
        focusRaceFrame();
      }
    }, { signal: events.signal });

    distanceVisibleInput.addEventListener('click', (event) => {
      if (event.detail > 0) focusRaceFrame();
    }, { signal: events.signal });

    colorInput.addEventListener('change', () => {
      if (!colorChangedByPointer) return;
      colorChangedByPointer = false;
      focusRaceFrame();
    }, { signal: events.signal });

    resetDefaultsButton.addEventListener('click', (event) => {
      hudConfig = resolveMarkerHudConfig(null);
      pushHudConfig();
      setStatus('Defaults restored');
      if (event.detail > 0) focusRaceFrame();
    }, { signal: events.signal });

    copyConfigButton.addEventListener('click', async () => {
      const json = JSON.stringify(hudConfig, null, 2);
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(json);
        if (events.signal.aborted || !this.isConnected) return;
        fallbackWrap.hidden = true;
        setStatus('Copied config');
      } catch {
        if (events.signal.aborted || !this.isConnected) return;
        fallbackArea.value = json;
        fallbackWrap.hidden = false;
        fallbackArea.focus();
        fallbackArea.select();
        setStatus('Select and copy config');
      }
    }, { signal: events.signal });

    window.addEventListener('popstate', () => {
      if (events.signal.aborted || !this.isConnected) return;
      const nextFixture = parseFixture(new URLSearchParams(location.search).get('fixture'));
      if (nextFixture === selectedFixture && frame?.isConnected) return;
      selectedFixture = nextFixture;
      loadFixture('inspect');
    }, { signal: events.signal });

    window.addEventListener('message', (event) => {
      const active = frame;
      if (
        events.signal.aborted ||
        !active?.isConnected ||
        event.origin !== location.origin ||
        event.source !== active.contentWindow
      ) return;
      const data = event.data as {
        type?: string;
        mode?: WorkbenchMode;
        inspect?: Mode2InspectState | null;
        notice?: string;
        switchId?: number;
      } | null;
      if (!data?.type) return;
      if (data.type === 'marker-course-ready') {
        activeModeSwitch = null;
        currentMode = data.mode ?? 'inspect';
        this.dataset.courseState = 'ready';
        syncModeButtons();
        syncInspectUi(data.inspect ?? null);
        if (!isDefaultConfig(hudConfig)) {
          postToFrame({ type: 'marker-course-set-hud', config: { ...hudConfig } });
        }
        setStatus(
          currentMode === 'inspect'
            ? 'Inspect ready'
            : currentMode === 'build'
              ? 'Builder ready · memory only'
              : currentMode === 'split-screen'
                ? 'Split-screen ready'
                : 'Drive ready',
        );
      } else if (data.type === 'marker-course-state') {
        if (
          activeModeSwitch !== null
          && (data.switchId === activeModeSwitch || (data.switchId === undefined && data.mode === 'build'))
        ) {
          activeModeSwitch = null;
        }
        const previousMode = currentMode;
        currentMode = data.mode ?? currentMode;
        syncModeButtons();
        syncInspectUi(data.inspect ?? (currentMode === 'inspect' ? currentInspect : null));
        if (previousMode !== currentMode && isDrivingMode()) {
          frame?.focus({ preventScroll: true });
        }
        if (data.notice) {
          setStatus(data.notice);
        } else {
          setStatus(
            currentMode === 'inspect'
              ? 'Inspect ready'
              : currentMode === 'build'
                ? 'Builder ready · memory only'
                : currentMode === 'split-screen'
                  ? 'Split-screen ready'
                  : 'Drive ready',
          );
        }
      } else if (data.type === 'marker-course-error') {
        activeModeSwitch = null;
        this.dataset.courseState = 'error';
        syncModeButtons();
        setStatus('Workbench could not open. Reset to try again.');
      }
    }, { signal: events.signal });

    window.addEventListener('pagehide', () => {
      dispose();
      if (!events.signal.aborted) {
        activeModeSwitch = null;
        this.dataset.courseState = 'paused';
        syncModeButtons();
        setStatus('Course editor paused.');
      }
    }, { signal: events.signal });

    window.addEventListener('pageshow', (event) => {
      if (!event.persisted || events.signal.aborted || !this.isConnected || frame?.isConnected) return;
      loadFixture(currentMode);
    }, { signal: events.signal });

    events.signal.addEventListener('abort', dispose, { once: true });

    syncTuningUi();
    syncFixtureLinks();
    loadFixture('inspect');
  }

  disconnectedCallback(): void {
    const events = this.#events;
    this.#events = undefined;
    events?.abort();
  }
}
