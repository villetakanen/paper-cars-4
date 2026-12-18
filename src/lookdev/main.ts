import * as THREE from 'three';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle, defaultGraphicPreset, legacyLookDevPreset, type GraphicPreset } from '../render/graphicStyle.js';
import { buildSpecimens, type LookDevSpecimen, type LookDevView } from './specimens.js';

type PresetKey = keyof GraphicPreset & string;
type NumericKey = { [K in PresetKey]: GraphicPreset[K] extends number ? K : never }[PresetKey];
type Control =
  | { key: NumericKey; label: string; range: [min: number, max: number, step: number] }
  | { key: 'shadowTint' | 'skyHorizon' | 'skyZenith'; label: string; color: true }
  | { key: 'toneMapping'; label: string };

const controls: Control[] = [
  { key: 'heroWidth', label: 'Hero ink (px)', range: [0, 5, 0.1] },
  { key: 'structureWidth', label: 'Structure ink (px)', range: [0, 5, 0.1] },
  { key: 'propWidth', label: 'Prop ink (px)', range: [0, 5, 0.1] },
  { key: 'creaseOpacity', label: 'Crease opacity', range: [0, 1, 0.01] },
  { key: 'rimStrength', label: 'Hero rim pop', range: [0, 1, 0.02] },
  { key: 'specStrength', label: 'Cel gloss / spec', range: [0, 1, 0.02] },
  { key: 'sunsetBlend', label: 'Dusk / sunset alpha', range: [0, 1, 0.02] },
  { key: 'horizonRidgeStrength', label: 'Horizon ridges (08–09)', range: [0, 1, 0.02] },
  { key: 'bloomStrength', label: 'Anime glow / bloom', range: [0, 1, 0.02] },
  { key: 'lowBand', label: 'Low cel band', range: [0, 1, 0.01] },
  { key: 'highBand', label: 'High cel band', range: [0, 1, 0.01] },
  { key: 'shadowTint', label: 'Shadow tint', color: true },
  { key: 'sunElevation', label: 'Sun elevation (°)', range: [10, 80, 1] },
  { key: 'skyHorizon', label: 'Sky horizon', color: true },
  { key: 'skyZenith', label: 'Sky zenith', color: true },
  { key: 'shadowBias', label: 'Shadow bias', range: [-0.005, 0.005, 0.0001] },
  { key: 'shadowNormalBias', label: 'Shadow normal bias', range: [0, 0.2, 0.001] },
  { key: 'toneMapping', label: 'Tone mapping' },
];

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing Look-Dev element #${id}`);
  return node as T;
}

function wireCopy(button: HTMLButtonElement, source: HTMLTextAreaElement, status: HTMLElement, signal: AbortSignal) {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(source.value);
      if (!signal.aborted) status.textContent = 'Draft copied.';
    } catch {
      if (signal.aborted) return;
      source.focus();
      source.select();
      status.textContent = 'Clipboard unavailable. The text is selected for manual copy.';
    }
  }, { signal });
}

// Gate 0 approved disposition record; see assets/README.md for the vendored GLBs and license.
const assetRoster = `APPROVED — Gate 0 asset disposition
Kenney Road Block Kit (tiles 01–02, 04): APPROVED (ground role)
Foliage (06), Nature Kit autumn trees and boulder: APPROVED (trees foliage, boulder prop)
Foliage (06), official Kenney Road Block Kit 2.0: APPROVED for evergreen contrast
  Broadleaf (tree.glb), pine (tree-pine.glb), gray rock cluster (rocks-grey.glb)
  CC0 1.0; unchanged GLBs from the official Kenney download, using the existing Road Block Kit colormap
  https://kenney.nl/assets/road-block-kit · provenance and license: src/lookdev/assets/README.md
Racing Kit barriers: APPROVED (prop role)
Racing Kit pylons: APPROVED (prop role)
Racing Kit gantry: APPROVED (structure role)
Racing Kit grandstand: APPROVED (structure role)`;

function makeBench(signal: AbortSignal, onChange: (preset: GraphicPreset) => void) {
  const fieldset = element<HTMLFieldSetElement>('preset-controls');
  const reset = element<HTMLButtonElement>('reset-preset');
  const copy = element<HTMLButtonElement>('copy-preset');
  const json = element<HTMLTextAreaElement>('preset-json');
  const copyStatus = element('copy-status');
  const preset = { ...defaultGraphicPreset };
  const syncFields: Array<() => void> = [];
  const publish = () => {
    syncFields.forEach(sync => sync());
    json.value = JSON.stringify(preset, null, 2);
    copyStatus.textContent = '';
    onChange({ ...preset });
  };

  for (const control of controls) {
    const row = document.createElement('div');
    row.className = 'control';
    const label = document.createElement('label');
    label.htmlFor = `preset-${control.key}`;
    label.textContent = control.label;
    row.append(label);

    if ('range' in control) {
      const { key } = control;
      const input = document.createElement('input');
      const output = document.createElement('output');
      output.setAttribute('for', label.htmlFor);
      // Do not announce every drag update; the native slider already exposes its value.
      output.setAttribute('aria-hidden', 'true');
      input.id = label.htmlFor;
      input.type = 'range';
      const [min, max, step] = control.range;
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      syncFields.push(() => {
        if (key === 'lowBand') input.max = (preset.highBand - step).toFixed(2);
        if (key === 'highBand') input.min = (preset.lowBand + step).toFixed(2);
        input.value = String(preset[key]);
        output.value = input.value;
      });
      input.addEventListener('input', () => {
        preset[key] = input.valueAsNumber;
        publish();
      }, { signal });
      row.append(input, output);
    } else if ('color' in control) {
      const { key } = control;
      const input = document.createElement('input');
      input.id = label.htmlFor;
      input.type = 'color';
      syncFields.push(() => { input.value = preset[key]; });
      input.addEventListener('input', () => {
        preset[key] = input.value;
        publish();
      }, { signal });
      row.append(input);
    } else {
      const select = document.createElement('select');
      select.id = label.htmlFor;
      select.add(new Option('Neutral', 'neutral'));
      select.add(new Option('None', 'none'));
      syncFields.push(() => { select.value = preset.toneMapping; });
      select.addEventListener('change', () => {
        preset.toneMapping = select.value === 'none' ? 'none' : 'neutral';
        publish();
      }, { signal });
      row.append(select);
    }
    fieldset.append(row);
  }
  reset.addEventListener('click', () => {
    Object.assign(preset, defaultGraphicPreset);
    publish();
  }, { signal });
  wireCopy(copy, json, copyStatus, signal);
  const notes = element<HTMLTextAreaElement>('asset-notes');
  notes.defaultValue = assetRoster;
  wireCopy(element('copy-notes'), notes, element('notes-status'), signal);
  publish();
  return (ready: boolean) => { fieldset.disabled = reset.disabled = copy.disabled = !ready; };
}

interface Tile {
  specimen: LookDevSpecimen;
  frame: HTMLDivElement;
  canvas: HTMLCanvasElement;
  copy: CanvasRenderingContext2D;
  revision: number;
  ortho: Array<OrthoBounds | undefined>;
}

type OrthoBounds = Pick<THREE.OrthographicCamera, 'left' | 'right' | 'top' | 'bottom'>;

function addSpeedLines(frame: HTMLElement, caption: HTMLElement, signal: AbortSignal) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.classList.add('speed-lines');
  svg.setAttribute('viewBox', '0 0 160 90');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  // Tapered anime radial speed streaks around the viewport edges.
  const streaks = [
    'M0 4 L40 24 L0 12 Z',
    'M0 24 L26 33 L0 29 Z',
    'M0 58 L28 53 L0 64 Z',
    'M0 78 L42 63 L8 90 L0 90 Z',
    'M34 90 L52 72 L42 90 Z',
    'M160 4 L120 24 L160 12 Z',
    'M160 27 L134 35 L160 32 Z',
    'M160 56 L132 52 L160 63 Z',
    'M160 76 L118 63 L152 90 L160 90 Z',
    'M126 90 L108 72 L118 90 Z',
  ];
  const strokes = document.createElementNS(ns, 'path');
  strokes.setAttribute('d', streaks.join(' '));
  strokes.setAttribute('fill', '#fffaf0');
  strokes.setAttribute('fill-opacity', '0.68');
  svg.append(strokes);
  frame.append(svg);
  const label = document.createElement('label');
  label.className = 'speed-toggle';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.addEventListener('change', () => svg.toggleAttribute('data-active', checkbox.checked), { signal });
  label.append(checkbox, 'Speed lines (high-speed preview)');
  caption.append(label);
}

function createTile(specimen: LookDevSpecimen, index: number, chase: boolean, signal: AbortSignal): Tile {
  const article = document.createElement('article');
  article.className = 'tile';
  article.dataset.specimen = specimen.id;
  const frame = document.createElement('div');
  frame.className = 'tile-frame';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${specimen.title} rendered preview`);
  canvas.textContent = `${specimen.title} rendered preview`;
  const copy = canvas.getContext('2d', { alpha: false });
  if (!copy) throw new Error('Canvas 2D is not available');
  frame.append(canvas);
  const caption = document.createElement('div');
  caption.className = 'tile-copy';
  const heading = document.createElement('h3');
  const number = document.createElement('span');
  number.className = 'tile-number';
  number.textContent = String(index + 1).padStart(2, '0');
  heading.append(number, specimen.title);
  const description = document.createElement('p');
  description.textContent = specimen.description;
  caption.append(heading, description);
  if (chase) addSpeedLines(frame, caption, signal);
  article.append(frame, caption);
  const ortho = specimen.views.map(({ camera }) => camera instanceof THREE.OrthographicCamera
    ? { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom }
    : undefined);
  return { specimen, frame, canvas, copy, revision: -1, ortho };
}

function resizeCamera(camera: LookDevView['camera'], aspect: number, bounds?: OrthoBounds) {
  if (camera instanceof THREE.PerspectiveCamera) {
    camera.aspect = aspect;
  } else if (bounds) {
    // Fit the authored rectangle, widening or adding height without cropping it.
    const x = (bounds.right + bounds.left) / 2;
    const y = (bounds.top + bounds.bottom) / 2;
    const halfWidth = Math.max((bounds.right - bounds.left) / 2, (bounds.top - bounds.bottom) * aspect / 2);
    const halfHeight = halfWidth / aspect;
    camera.left = x - halfWidth;
    camera.right = x + halfWidth;
    camera.top = y + halfHeight;
    camera.bottom = y - halfHeight;
  }
  camera.updateProjectionMatrix();
}

function viewWeights(views: LookDevView[]) {
  const specified = views.map(({ fraction }) => fraction && Number.isFinite(fraction) && fraction > 0 ? fraction : 0);
  const missing = specified.filter(weight => weight === 0).length;
  const assigned = specified.reduce((sum, weight) => sum + weight, 0);
  const fallback = missing && assigned < 1 ? (1 - assigned) / missing : 1 / views.length;
  return specified.map(weight => weight || fallback);
}

class LookDevShaderError extends Error {}

function start() {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const status = element('lookdev-status');
  const board = element('lookdev-tiles');
  // Keep the approved reference (Tile 05) and other specimens on their existing baseline.
  const referenceStyle = createGraphicStyle({ legacyLookDev: true });
  const duskStyle = createGraphicStyle();
  const visible = new Set<Element>();
  let tiles: Tile[] = [];
  let resourceRoots: THREE.Object3D[] = [];
  let renderer: THREE.WebGLRenderer | undefined;
  let postBuffer: HTMLCanvasElement | undefined;
  let postContext: CanvasRenderingContext2D | undefined;
  let frame = 0;
  let revision = 0;
  let preset = { ...defaultGraphicPreset };
  let appliedPreset: GraphicPreset | undefined;
  let contextLost = false;
  let fatal = false;
  let building = false;
  let dprQuery: MediaQueryList | undefined;
  const setBenchReady = makeBench(signal, draft => {
    preset = draft;
    revision++;
    schedule();
  });

  const intersections = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    schedule();
  }, { rootMargin: '120px 0px' });
  const sizes = new ResizeObserver(schedule);
  window.addEventListener('resize', schedule, { signal });
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, { signal });
  import.meta.hot?.dispose(dispose);
  watchDpr();
  void load();

  function watchDpr() {
    if (dprQuery) revision++;
    dprQuery?.removeEventListener('change', watchDpr);
    dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener('change', watchDpr, { signal });
    schedule();
  }

  function report(message: string, error = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  }

  function fail(message: string, error: unknown) {
    fatal = true;
    board.setAttribute('aria-busy', 'false');
    setBenchReady(false);
    console.error(message, error);
    report(`${message} Reload to try again.`, true);
  }

  async function load() {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: shouldEnableWebGlAntialias() });
      renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
        // Abort this draw before a partial frame can be copied or marked Live.
        const logs = [
          `Program: ${gl.getProgramInfoLog(program)?.trim() || '(no log)'}`,
          `Vertex: ${gl.getShaderInfoLog(vertex)?.trim() || '(no log)'}`,
          `Fragment: ${gl.getShaderInfoLog(fragment)?.trim() || '(no log)'}`,
        ];
        throw new LookDevShaderError(`WebGL shader program failed to link.\n${logs.join('\n')}`);
      };
      renderer.domElement.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        contextLost = true;
        if (!fatal) report('WebGL context lost. Waiting for the browser to restore it…', true);
      }, { signal });
      renderer.domElement.addEventListener('webglcontextrestored', () => {
        contextLost = false;
        appliedPreset = undefined;
        revision++;
        if (!fatal) report('WebGL restored. Refreshing visible specimens…');
        schedule();
      }, { signal });
      applyPreset(renderer);
      building = true;
      const built = await buildSpecimens(referenceStyle, duskStyle);
      const { specimens } = built;
      resourceRoots = built.resourceRoots;
      if (signal.aborted) return;
      if (specimens.length !== 9 || specimens.some(specimen => !specimen.views.length)) {
        throw new Error('Expected nine specimens with at least one view each');
      }
      tiles = specimens.map((specimen, i) => createTile(specimen, i, i === specimens.length - 1, signal));
      board.replaceChildren(...tiles.map(tile => tile.frame.parentElement!));
      board.setAttribute('aria-busy', 'false');
      setBenchReady(true);
      if (!contextLost) report('9 specimens loaded · Scroll to inspect the live previews');
      for (const { frame: target } of tiles) {
        intersections.observe(target);
        sizes.observe(target);
      }
      schedule();
    } catch (error) {
      if (!signal.aborted) fail('Could not load the Look-Dev specimens.', error);
    } finally {
      building = false;
      // A pending builder still owns the style until its promise settles.
      if (signal.aborted) disposeScenes();
    }
  }

  function schedule() {
    if (!frame && !signal.aborted && !contextLost && !fatal && tiles.length) {
      frame = requestAnimationFrame(draw);
    }
  }

  function applyPreset(gpu: THREE.WebGLRenderer) {
    duskStyle.setPreset(preset);
    referenceStyle.setPreset({ ...preset, shadowTint: preset.shadowTint === defaultGraphicPreset.shadowTint
      ? legacyLookDevPreset.shadowTint : preset.shadowTint });
    duskStyle.configureRenderer(gpu);
    // Viewport and scissor coordinates below are already in device pixels.
    if (gpu.getPixelRatio() !== 1) gpu.setPixelRatio(1);
    appliedPreset = preset;
  }

  function draw() {
    frame = 0;
    if (!renderer || contextLost || fatal) return;
    try {
      const dpr = window.devicePixelRatio || 1;
      const dirty = tiles.filter(tile => visible.has(tile.frame)).flatMap(tile => {
        const rect = tile.frame.getBoundingClientRect();
        const width = Math.round(rect.width * dpr);
        const height = Math.round(rect.height * dpr);
        return width >= tile.specimen.views.length && height > 0 && (
          tile.revision !== revision || tile.canvas.width !== width || tile.canvas.height !== height
        ) ? [{ tile, width, height }] : [];
      });
      if (!dirty.length) return;
      if (appliedPreset !== preset) applyPreset(renderer);
      // One native-AA scratch buffer, one copy per tile. Keep it at the largest
      // size needed in this batch (grow only) and scissor each view in device pixels.
      const scratch = renderer.domElement;
      const width = Math.max(scratch.width, ...dirty.map(item => item.width));
      const height = Math.max(scratch.height, ...dirty.map(item => item.height));
      if (scratch.width !== width || scratch.height !== height) renderer.setSize(width, height, false);
      renderer.setScissorTest(true);
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = false;
      for (const item of dirty) drawTile(renderer, item.tile, item.width, item.height, dpr);
      if (status.textContent !== 'Live · 9 specimens · Draft preset') report('Live · 9 specimens · Draft preset');
    } catch (error) {
      if (renderer.getContext().isContextLost()) return; // Let the context-loss handlers recover.
      fail(error instanceof LookDevShaderError
        ? 'Look-Dev shader failed. See the browser console for details.'
        : 'Could not render the Look-Dev specimens.', error);
    }
  }

  function drawTile(gpu: THREE.WebGLRenderer, tile: Tile, width: number, height: number, dpr: number) {
    const { canvas, copy, specimen, ortho } = tile;
    const weights = viewWeights(specimen.views);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let x = 0;
    let consumed = 0;
    gpu.shadowMap.needsUpdate = true;
    specimen.views.forEach(({ camera }, i) => {
      consumed += weights[i]!;
      const end = Math.min(width - (weights.length - i - 1), Math.max(x + 1, Math.round(width * consumed / total)));
      const pane = end - x;
      resizeCamera(camera, pane / height, ortho[i]);
      gpu.setViewport(x, 0, pane, height);
      gpu.setScissor(x, 0, pane, height);
      // The buffer is device pixels, but the tunable ink widths are CSS pixels.
      specimen.style.setViewportSize(pane / dpr, height / dpr);
      gpu.render(specimen.scene, camera);
      x = end;
    });
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    // Copy synchronously before the browser discards the WebGL drawing buffer.
    copy.drawImage(gpu.domElement, 0, gpu.domElement.height - height, width, height, 0, 0, width, height);
    if (preset.bloomStrength > 0.005 && (specimen.id === 'street-canyon' || specimen.id === 'builder-overview' || specimen.id === 'low-chase')) {
      applyAnimePost(copy, canvas, specimen.id, width, height, preset.bloomStrength, preset.sunsetBlend);
    }
    tile.revision = revision;
  }

  /** Lightweight anime atmospheric bloom + miniature tilt-shift DoF + warm Builder border vignette. */
  function applyAnimePost(
    ctx: CanvasRenderingContext2D,
    source: HTMLCanvasElement,
    specimenId: string,
    width: number,
    height: number,
    bloomAlpha: number,
    duskAlpha: number,
  ) {
    if (!postBuffer) {
      postBuffer = document.createElement('canvas');
      postContext = postBuffer.getContext('2d') ?? undefined;
    }
    if (!postBuffer || !postContext) return;

    // 1. Soft golden-hour / northern-dusk anime bloom (screen-blended bright glow).
    const bw = Math.max(32, Math.round(width / 4));
    const bh = Math.max(18, Math.round(height / 4));
    if (postBuffer.width !== bw) postBuffer.width = bw;
    if (postBuffer.height !== bh) postBuffer.height = bh;
    postContext.save();
    postContext.clearRect(0, 0, bw, bh);
    postContext.filter = 'brightness(1.12) contrast(1.45) saturate(1.25) blur(5px)';
    postContext.drawImage(source, 0, 0, bw, bh);
    postContext.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(0.85, bloomAlpha * (specimenId === 'builder-overview' ? 0.72 : 0.92));
    ctx.drawImage(postBuffer, 0, 0, width, height);
    ctx.restore();

    // 2. Miniature tilt-shift Depth-of-Field + soft warm horizon border fade on Builder Overview.
    if (specimenId === 'builder-overview') {
      postContext.save();
      postContext.clearRect(0, 0, bw, bh);
      postContext.filter = 'blur(3.5px)';
      postContext.drawImage(source, 0, 0, bw, bh);
      postContext.restore();

      const dof = document.createElement('canvas');
      dof.width = bw;
      dof.height = bh;
      const dofCtx = dof.getContext('2d');
      if (dofCtx) {
        dofCtx.drawImage(postBuffer, 0, 0);
        dofCtx.globalCompositeOperation = 'destination-in';
        const maskGrad = dofCtx.createLinearGradient(0, 0, 0, bh);
        maskGrad.addColorStop(0, 'rgba(0,0,0,0.9)');
        maskGrad.addColorStop(0.26, 'rgba(0,0,0,0)');
        maskGrad.addColorStop(0.76, 'rgba(0,0,0,0)');
        maskGrad.addColorStop(1, 'rgba(0,0,0,0.8)');
        dofCtx.fillStyle = maskGrad;
        dofCtx.fillRect(0, 0, bw, bh);
        ctx.drawImage(dof, 0, 0, width, height);
      }

      // Soft radial dusk-mist border fade around the miniature city edges.
      const cx = width * 0.50;
      const cy = height * 0.52;
      const r = Math.round(252 - duskAlpha * 16);
      const g = Math.round(208 - duskAlpha * 46);
      const b = Math.round(166 - duskAlpha * 24);
      const radial = ctx.createRadialGradient(cx, cy, Math.min(width, height) * 0.34, cx, cy, Math.max(width, height) * 0.64);
      radial.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
      radial.addColorStop(0.68, `rgba(${r}, ${g}, ${b}, ${(0.14 + duskAlpha * 0.10).toFixed(2)})`);
      radial.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(0.56 + duskAlpha * 0.20).toFixed(2)})`);
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, width, height);
    }

    // 3. Atmospheric sunset sun-haze wrap on the Low Chase frame (scales with bloom + dusk alpha).
    if (specimenId === 'low-chase') {
      const sunGlow = ctx.createRadialGradient(width * 0.46, height * 0.38, width * 0.02, width * 0.46, height * 0.38, width * 0.48);
      const peak = Math.min(0.42, (0.18 + duskAlpha * 0.16) * (0.4 + bloomAlpha));
      const mid = peak * 0.42;
      sunGlow.addColorStop(0, `rgba(255, ${Math.round(230 - duskAlpha * 34)}, ${Math.round(186 - duskAlpha * 32)}, ${peak.toFixed(2)})`);
      sunGlow.addColorStop(0.45, `rgba(255, ${Math.round(192 - duskAlpha * 38)}, ${Math.round(146 - duskAlpha * 16)}, ${mid.toFixed(2)})`);
      sunGlow.addColorStop(1, 'rgba(255, 165, 138, 0)');
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = sunGlow;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  function disposeScenes() {
    disposeObject3DResources(resourceRoots);
    referenceStyle.dispose();
    duskStyle.dispose();
    resourceRoots = [];
  }

  function dispose() {
    if (signal.aborted) return;
    lifecycle.abort();
    cancelAnimationFrame(frame);
    intersections.disconnect();
    sizes.disconnect();
    visible.clear();
    if (!building) disposeScenes();
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = undefined;
    tiles = [];
    board.replaceChildren();
    element('preset-controls').querySelectorAll('.control').forEach(row => row.remove());
  }
}

start();
