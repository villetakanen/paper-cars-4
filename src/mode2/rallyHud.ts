import { metres } from '../city/scale.js';
import { formatRaceTime } from './timeTrial.js';

export const CONTROLS = [
  { keys: ['KeyW', 'KeyS', 'KeyA', 'KeyD'], brakeKeys: ['ShiftLeft', 'Space'], hint: 'WASD · Left Shift or Space to drift', driveCaps: ['W', 'A', 'S', 'D'], driftCaps: ['L Shift', 'Space'] },
  { keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], brakeKeys: ['ShiftRight', 'Enter'], hint: 'Arrow keys · Right Shift or Enter to drift', driveCaps: ['↑', '←', '↓', '→'], driftCaps: ['R Shift', 'Enter'] },
] as const;

const MAX_PIPS = 12;

export interface MarkerHudConfig {
  readonly beamOpacity: number;
  readonly beamWidth: string;
  readonly jadeColor: string;
  readonly labelFontSize: string;
  readonly finishLabelFontSize: string;
  readonly distanceFontSize: string;
  readonly distanceVisible: boolean;
}

/** Shared production defaults used directly by both the game and Studio. */
export const DEFAULT_MARKER_HUD_CONFIG: MarkerHudConfig = {
  beamOpacity: 0.68,
  beamWidth: 'clamp(5px, 0.8vmin, 8px)',
  jadeColor: 'var(--ui-brand)',
  labelFontSize: 'clamp(1.75rem, 4.2vmin, 2.75rem)',
  finishLabelFontSize: 'clamp(1.25rem, 3vmin, 1.9rem)',
  distanceFontSize: 'clamp(0.72rem, 1.5vmin, 0.92rem)',
  distanceVisible: true,
};

/** Merges partial overrides onto DEFAULT_MARKER_HUD_CONFIG and preserves exact colour values. */
export function resolveMarkerHudConfig(config?: Partial<MarkerHudConfig> | null): MarkerHudConfig {
  const beamOpacity = config?.beamOpacity !== undefined && Number.isFinite(config.beamOpacity)
    ? Math.min(1, Math.max(0, config.beamOpacity))
    : DEFAULT_MARKER_HUD_CONFIG.beamOpacity;
  return {
    beamOpacity,
    beamWidth: config?.beamWidth ?? DEFAULT_MARKER_HUD_CONFIG.beamWidth,
    jadeColor: config?.jadeColor ?? DEFAULT_MARKER_HUD_CONFIG.jadeColor,
    labelFontSize: config?.labelFontSize ?? DEFAULT_MARKER_HUD_CONFIG.labelFontSize,
    finishLabelFontSize: config?.finishLabelFontSize ?? DEFAULT_MARKER_HUD_CONFIG.finishLabelFontSize,
    distanceFontSize: config?.distanceFontSize ?? DEFAULT_MARKER_HUD_CONFIG.distanceFontSize,
    distanceVisible: config?.distanceVisible ?? DEFAULT_MARKER_HUD_CONFIG.distanceVisible,
  };
}

/** Extracts a representative pixel number from a px, rem, or clamp() CSS length expression. */
export function parseMarkerCssPx(value: string): string {
  const px = value.match(/^(-?\d*\.?\d+)px$/);
  if (px) return String(Math.round(Number(px[1])));
  const rem = value.match(/^(-?\d*\.?\d+)rem$/);
  if (rem) return String(Math.round(Number(rem[1]) * 16));
  const clamp = value.match(/^clamp\(\s*(-?\d*\.?\d+)(px|rem)\s*,[^,]+,\s*(-?\d*\.?\d+)(px|rem)\s*\)$/);
  if (clamp) {
    const min = Number(clamp[1]) * (clamp[2] === 'rem' ? 16 : 1);
    const max = Number(clamp[3]) * (clamp[4] === 'rem' ? 16 : 1);
    return String(Math.round((min + max) / 2));
  }
  return '';
}

/** Always writes the merged marker HUD configuration onto the panel from DEFAULT_MARKER_HUD_CONFIG. */
export function applyMarkerHudConfig(panel: HTMLElement, config?: Partial<MarkerHudConfig> | null): void {
  const resolved = resolveMarkerHudConfig(config);
  const { style } = panel;
  style.setProperty('--marker-beam-opacity', String(resolved.beamOpacity));
  style.setProperty('--marker-beam-width', resolved.beamWidth);
  style.setProperty('--marker-color', resolved.jadeColor);
  style.setProperty('--marker-label-size', resolved.labelFontSize);
  style.setProperty('--marker-finish-label-size', resolved.finishLabelFontSize);
  style.setProperty('--marker-distance-size', resolved.distanceFontSize);
  if (!resolved.distanceVisible) panel.dataset.markerDistance = 'hidden';
  else delete panel.dataset.markerDistance;
}

export interface MarkerProjection {
  readonly x: number;
  readonly y: number;
  readonly paneWidth: number;
  readonly paneHeight: number;
  readonly label: string;
  readonly distance: number;
  readonly isFinish: boolean;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function controlsGuide(player: 0 | 1): HTMLElement {
  const { hint, driveCaps, driftCaps } = CONTROLS[player];
  const guide = element('div', 'mode2__controls');
  const group = (label: string, keys: readonly string[], alternatives = false) => {
    const row = element('p', 'mode2__key-group', `${label} `);
    row.setAttribute('aria-hidden', 'true');
    keys.forEach((key, index) => {
      if (index && alternatives) row.append(' / ');
      row.append(element('kbd', '', key));
    });
    return row;
  };
  guide.append(element('span', 'mode2__sr-only', hint), group('Drive', driveCaps), group('Drift', driftCaps, true));
  return guide;
}

export function createRallyHud(player: 0 | 1, total: number, bestSeconds?: number | null, freeDrive = false) {
  const solo = bestSeconds !== undefined;
  const panel = element('section', 'mode2__panel');
  panel.dataset.player = String(player + 1);
  panel.setAttribute('aria-label', `Player ${player + 1} view`);
  applyMarkerHudConfig(panel, DEFAULT_MARKER_HUD_CONFIG);
  const top = element('div', 'mode2__hud-top');
  const times = element('div', 'mode2__times');
  const clock = element('p', 'mode2__clock mode2__rally-plate');
  const clockLabel = element('span', 'mode2__clock-label', 'Time:');
  const clockValue = element('strong', 'mode2__clock-value', '0:00.00');
  clock.append(clockLabel, ' ', clockValue);
  const best = element('p', 'mode2__best mode2__rally-plate');
  const bestValue = element('span', '', bestSeconds != null ? formatRaceTime(bestSeconds) : '—');
  best.append(element('span', 'mode2__sr-only', 'Local '), 'Best: ', bestValue);
  times.append(clock, best);
  const badge = element('h2', 'mode2__player mode2__rally-plate', `P${player + 1}`);
  const speed = element('p', 'mode2__speed mode2__rally-plate');
  const speedValue = element('strong', 'mode2__speed-value', '0');
  const speedUnit = element('span', 'mode2__speed-unit', 'km/h');
  speed.append(element('span', 'mode2__sr-only', 'Speed: '), speedValue, ' ', speedUnit);
  const lead = element('div', 'mode2__hud-lead');
  if (!freeDrive) lead.append(solo ? times : badge);
  lead.append(speed);

  const target = element('div', 'mode2__target');
  const counter = element('p', 'mode2__counter');
  const cp = element('span', 'mode2__counter-label', 'CP');
  cp.setAttribute('aria-hidden', 'true');
  const count = element('strong', 'mode2__count');
  counter.append(element('span', 'mode2__sr-only', 'Checkpoints cleared: '), cp, ' ', count);
  const pips = element('span', 'mode2__pips');
  pips.setAttribute('aria-hidden', 'true');
  const segments = Array.from({ length: Math.min(total, MAX_PIPS) }, () => element('span', 'mode2__pip'));
  pips.append(...segments);
  const progress = element('div', 'mode2__progress mode2__rally-plate');
  progress.append(counter, pips);

  const objective = element('div', 'mode2__objective mode2__rally-plate');
  const arrow = element('span', 'mode2__direction');
  arrow.setAttribute('aria-hidden', 'true');
  const next = element('p', 'mode2__next');
  objective.append(arrow, next);
  target.append(progress, objective);
  const markerBeam = element('span', 'mode2__marker-beam');
  markerBeam.setAttribute('aria-hidden', 'true');
  markerBeam.hidden = true;
  const markerLabel = element('div', 'mode2__marker-label');
  markerLabel.setAttribute('aria-hidden', 'true');
  markerLabel.hidden = true;
  const markerNumber = element('span', 'mode2__marker-number');
  const markerDistance = element('span', 'mode2__marker-distance');
  markerLabel.append(markerNumber, markerDistance);

  top.append(lead);
  if (!freeDrive) {
    top.append(target);
    panel.append(markerBeam, markerLabel);
  }
  panel.append(top, controlsGuide(player));

  let lastCleared = -1;
  let lastSpeed = -1;
  let lastMarkerLabel = '';
  let lastMarkerDistance = '';
  function updateProgress(cleared: number): void {
    if (cleared === lastCleared) return;
    lastCleared = cleared;
    count.textContent = `${cleared} / ${total}`;
    // One segment per checkpoint on short routes; long routes show completed fractions.
    const lit = Math.floor(cleared * segments.length / total);
    segments.forEach((segment, i) => segment.classList.toggle('mode2__pip--lit', i < lit));
    next.textContent = cleared < total ? `Next: checkpoint ${cleared + 1} of ${total}` : 'Next: Start / Finish';
  }
  updateProgress(0);

  function hideMarker(): void {
    if (!markerBeam.hidden) markerBeam.hidden = true;
    if (!markerLabel.hidden) markerLabel.hidden = true;
  }

  function updateMarker(projection: MarkerProjection | null): void {
    if (!projection || !Number.isFinite(projection.x) || !Number.isFinite(projection.y)
      || projection.paneWidth <= 0 || projection.paneHeight <= 0) {
      hideMarker();
      return;
    }
    const preferredBeam = Math.min(projection.paneHeight * 0.46, 360);
    const beamHeight = Math.max(24, Math.min(preferredBeam, Math.max(24, projection.y - 68)));
    const beamWidthRaw = panel.style.getPropertyValue('--marker-beam-width');
    const beamWidthPx = beamWidthRaw.endsWith('px') ? Number.parseFloat(beamWidthRaw) : 0;
    const edgeMarginX = Number.isFinite(beamWidthPx) ? Math.max(48, beamWidthPx * 0.5) : 48;
    if (projection.x < -edgeMarginX || projection.x > projection.paneWidth + edgeMarginX
      || projection.y < -12 || projection.y > projection.paneHeight + beamHeight + 12) {
      hideMarker();
      return;
    }
    const kind = projection.isFinish ? 'start-finish' : 'checkpoint';
    if (markerBeam.dataset.target !== kind) markerBeam.dataset.target = kind;
    if (markerLabel.dataset.target !== kind) markerLabel.dataset.target = kind;
    if (lastMarkerLabel !== projection.label) {
      lastMarkerLabel = projection.label;
      markerNumber.textContent = projection.label;
    }
    const distanceText = `${projection.distance} m`;
    if (lastMarkerDistance !== distanceText) {
      lastMarkerDistance = distanceText;
      markerDistance.textContent = distanceText;
    }
    const left = `${projection.x.toFixed(1)}px`;
    markerBeam.style.left = left;
    markerBeam.style.top = `${(projection.y - beamHeight).toFixed(1)}px`;
    markerBeam.style.height = `${beamHeight.toFixed(1)}px`;
    markerLabel.style.left = left;
    markerLabel.style.top = `${(projection.y - beamHeight - 6).toFixed(1)}px`;
    markerBeam.hidden = false;
    markerLabel.hidden = false;
  }

  function updateSpeed(velocityX: number, velocityZ: number): void {
    const kmh = Math.round(metres(Math.hypot(velocityX, velocityZ)) * 3.6);
    if (kmh === lastSpeed) return;
    lastSpeed = kmh;
    speedValue.textContent = String(kmh);
  }
  updateSpeed(0, 0);

  function updateTime(seconds: number): void {
    const text = formatRaceTime(seconds);
    if (clockValue.textContent !== text) clockValue.textContent = text;
  }
  function updateBest(bestTime?: number | null): void {
    bestValue.textContent = bestTime != null ? formatRaceTime(bestTime) : '—';
  }

  return {
    panel,
    updateProgress,
    updateSpeed,
    updateMarker,
    aim(turn: number) { arrow.style.transform = `rotate(${turn}rad)`; },
    updateTime,
    reset(bestTime?: number | null) {
      updateProgress(0);
      updateSpeed(0, 0);
      hideMarker();
      objective.hidden = false;
      if (solo) {
        clockLabel.textContent = 'Time:';
        updateTime(0);
        updateBest(bestTime);
      }
    },
    finish(bestTime?: number | null) {
      hideMarker();
      objective.hidden = true;
      if (solo) {
        clockLabel.textContent = 'Final time:';
        updateBest(bestTime);
      }
    },
  };
}
