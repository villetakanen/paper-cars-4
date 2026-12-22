import { marketCameras } from './marketCorner.js';
import { mountainCameras } from './mountainRoad.js';
import * as THREE from 'three';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle, defaultGraphicPreset, legacyLookDevPreset, type GraphicPreset } from '../render/graphicStyle.js';
import {
  createPostProcessing, northernDuskPostProcessingPreset, type PostProcessingPreset,
} from '../render/postProcessing.js';
import bendReference from '../../docs/design-notes/references/rock-cut-cel-study.png?url';
import { streetCameras } from './connectedStreet.js';
import { bendCameraLabels, terrainBendId } from './terrainBend.js';
import { buildSpecimens, type LookDevSpecimen, type LookDevView } from './specimens.js';

type DraftPreset = GraphicPreset & PostProcessingPreset;
type PresetKey = keyof DraftPreset;
type NumericKey = { [K in PresetKey]: DraftPreset[K] extends number ? K : never }[PresetKey];
const defaultDraftPreset: DraftPreset = { ...defaultGraphicPreset, ...northernDuskPostProcessingPreset };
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
  { key: 'bloomThreshold', label: 'Bloom threshold', range: [0, 3, 0.01] },
  { key: 'bloomStrength', label: 'Bloom strength', range: [0, 1, 0.02] },
  { key: 'bloomRadius', label: 'Bloom radius (px)', range: [0, 24, 0.5] },
  { key: 'fadeStart', label: 'Atmospheric fade start (×)', range: [0.25, 2.5, 0.01] },
  { key: 'fadeStrength', label: 'Atmospheric fade strength (×)', range: [0, 2, 0.02] },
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
Kenney City Kit Roads 2.0 (01A–01F) — under review
Market Corner (01G) — procedural architecture study
Kenney Road Block Kit (tiles 02, 04): APPROVED (ground role)
Foliage (06), Nature Kit autumn trees and boulder: APPROVED (trees foliage, boulder prop)
Foliage (06), official Kenney Road Block Kit 2.0: APPROVED for evergreen contrast
  Broadleaf (tree.glb), pine (tree-pine.glb), gray rock cluster (rocks-grey.glb)
  CC0 1.0; unchanged GLBs from the official Kenney download, using the existing Road Block Kit colormap
  https://kenney.nl/assets/road-block-kit · provenance and license: src/lookdev/assets/README.md
Racing Kit barriers: APPROVED (prop role)
Racing Kit pylons: APPROVED (prop role)
Racing Kit gantry: APPROVED (structure role)
Racing Kit grandstand: APPROVED (structure role)`;

function makeBench(signal: AbortSignal, onChange: (preset: DraftPreset) => void) {
  const fieldset = element<HTMLFieldSetElement>('preset-controls');
  const reset = element<HTMLButtonElement>('reset-preset');
  const copy = element<HTMLButtonElement>('copy-preset');
  const json = element<HTMLTextAreaElement>('preset-json');
  const copyStatus = element('copy-status');
  const preset = { ...defaultDraftPreset };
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
    Object.assign(preset, defaultDraftPreset);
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
  cameraIndex?: number;
  variantIndex?: number;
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

function createTile(specimen: LookDevSpecimen, index: number, signal: AbortSignal, refresh: () => void): Tile {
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
  // Keep the existing art references (in particular Tile 05) numbered as before.
  number.textContent = ['01A', '01B', '01C', '01D', '01E', '01F', '01G'][index] ?? String(index - 5).padStart(2, '0');
  heading.append(number, specimen.title);
  const description = document.createElement('p');
  description.textContent = specimen.description;
  caption.append(heading, description);
  if (specimen.id === 'low-chase') addSpeedLines(frame, caption, signal);
  article.append(frame, caption);
  const ortho = specimen.views.map(({ camera }) => camera instanceof THREE.OrthographicCamera
    ? { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom }
    : undefined);
  const tile: Tile = { specimen, frame, canvas, copy, revision: -1, ortho };
  const road = Boolean(specimen.variants);
  const streetViews = specimen.id === 'market-corner' ? marketCameras
    : specimen.id === 'connected-street' ? streetCameras : ['mountain-road', 'pass-furniture'].includes(specimen.id) ? mountainCameras : undefined;
  if (streetViews || road || specimen.id === terrainBendId) {
    const labels = streetViews ?? (road ? ['Three-quarter', 'Overhead', 'Curb height'] : bendCameraLabels);
    tile.cameraIndex = 0;
    const label = document.createElement('label');
    label.htmlFor = `${specimen.id}-camera`;
    label.textContent = 'Camera';
    const select = document.createElement('select');
    select.id = label.htmlFor;
    for (const [i, name] of labels.entries()) select.add(new Option(name, String(i)));
    function describeView() {
      const edges = specimen.variants?.map(v => v.name);
      const detail = edges && (tile.variantIndex === undefined ? edges.join(', ') : edges[tile.variantIndex]);
      canvas.setAttribute('aria-label', [specimen.title, labels[tile.cameraIndex!], detail].filter(Boolean).join(', '));
    }
    describeView();
    select.addEventListener('change', () => {
      tile.cameraIndex = select.selectedIndex;
      tile.revision = -1;
      describeView();
      refresh();
    }, { signal });
    if (road || streetViews) {
      article.id = specimen.id;
      article.classList.add('road-study');
      article.setAttribute('aria-label', specimen.title);
      const controls = document.createElement('div');
      controls.className = 'road-camera';
      caption.prepend(controls);
      if (streetViews) {
        controls.append(label, select);
        return tile;
      }
      const edges = document.createElement('select');
      edges.setAttribute('aria-label', 'Road edges');
      edges.id = specimen.id === 'single-road' ? 'road-edges' : `${specimen.id}-edges`;
      edges.add(new Option('Compare all', 'all'));
      const names = document.createElement('div');
      names.className = 'road-labels';
      for (const [i, variant] of specimen.variants!.entries()) {
        edges.add(new Option(variant.name, String(i)));
        const name = document.createElement('span');
        name.textContent = variant.name;
        names.append(name);
      }
      frame.after(names);
      function showEdges() {
        const compare = edges.value === 'all';
        tile.variantIndex = compare ? undefined : Number(edges.value);
        article.toggleAttribute('data-compare', compare);
        names.hidden = !compare;
        tile.revision = -1;
        describeView();
        refresh();
      }
      edges.addEventListener('change', showEdges, { signal });
      showEdges();
      controls.append(edges, label, select);
      return tile;
    }
    const comparison = document.createElement('div');
    comparison.className = 'bend-comparison';
    const live = document.createElement('figure');
    const liveCaption = document.createElement('figcaption');
    liveCaption.append(label, select);
    live.append(frame, liveCaption);
    const reference = document.createElement('figure');
    const link = document.createElement('a');
    link.href = bendReference;
    const image = new Image();
    image.src = bendReference;
    image.alt = 'Rock-cut cel study of a white rally car approaching a left bend between a guardrail and a fractured rock wall';
    image.width = 1672;
    image.height = 941;
    image.loading = 'lazy';
    link.append(image);
    const credit = document.createElement('figcaption');
    credit.textContent = 'Rock-cut concept study';
    reference.append(link, credit);
    comparison.append(live, reference);
    article.replaceChildren(caption, comparison);
  }
  return tile;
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
  const liveStatus = 'Live · 16 specimens · Draft preset';
  // Keep the approved reference (Tile 05) and other specimens on their existing baseline.
  const referenceStyle = createGraphicStyle({ legacyLookDev: true });
  const duskStyle = createGraphicStyle();
  const visible = new Set<Element>();
  let tiles: Tile[] = [];
  let resourceRoots: THREE.Object3D[] = [];
  let renderer: THREE.WebGLRenderer | undefined;
  let post: ReturnType<typeof createPostProcessing> | undefined;
  let frame = 0;
  let revision = 0;
  let preset = { ...defaultDraftPreset };
  let appliedPreset: DraftPreset | undefined;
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
      post = createPostProcessing(renderer);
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
        post?.dispose();
        post = renderer ? createPostProcessing(renderer) : undefined;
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
      if (specimens.length !== 16 || specimens.some(specimen => !specimen.views.length)) {
        throw new Error('Expected sixteen specimens with at least one view each');
      }
      tiles = specimens.map((specimen, i) => createTile(specimen, i, signal, schedule));
      board.replaceChildren(...tiles.map(tile => tile.frame.closest('article')!));
      if (['#single-road', '#road-bend', '#road-curve', '#connected-street', '#mountain-road', '#pass-furniture', '#market-corner'].includes(location.hash)) {
        document.getElementById(location.hash.slice(1))?.scrollIntoView();
      }
      board.setAttribute('aria-busy', 'false');
      setBenchReady(true);
      if (!contextLost) report('16 specimens loaded · Scroll to inspect the live previews');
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
        return width >= (tile.cameraIndex === undefined ? tile.specimen.views.length : 1) && height > 0 && (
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
      if (status.textContent !== liveStatus) report(liveStatus);
    } catch (error) {
      if (renderer.getContext().isContextLost()) return; // Let the context-loss handlers recover.
      fail(error instanceof LookDevShaderError
        ? 'Look-Dev shader failed. See the browser console for details.'
        : 'Could not render the Look-Dev specimens.', error);
    }
  }

  function drawTile(gpu: THREE.WebGLRenderer, tile: Tile, width: number, height: number, dpr: number) {
    const { canvas, copy, specimen, ortho } = tile;
    const variants = specimen.variants;
    const views = tile.cameraIndex === undefined ? specimen.views
      : Array<LookDevView>(tile.variantIndex === undefined ? variants?.length ?? 1 : 1)
        .fill(specimen.views[tile.cameraIndex]!);
    const weights = viewWeights(views);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let x = 0;
    let consumed = 0;
    gpu.shadowMap.needsUpdate = true;
    views.forEach(({ camera, atmosphere }, i) => {
      if (variants) {
        variants.forEach((root, index) => { root.visible = index === (tile.variantIndex ?? i); });
        gpu.shadowMap.needsUpdate = true;
      }
      consumed += weights[i]!;
      const end = Math.min(width - (weights.length - i - 1), Math.max(x + 1, Math.round(width * consumed / total)));
      const pane = end - x;
      resizeCamera(camera, pane / height, ortho[tile.cameraIndex ?? i]);
      gpu.setViewport(x, 0, pane, height);
      gpu.setScissor(x, 0, pane, height);
      // The buffer is device pixels, but the tunable ink widths are CSS pixels.
      specimen.style.setViewportSize(pane / dpr, height / dpr);
      if (post) post.render(specimen.scene, camera, atmosphere(preset.skyHorizon), preset, dpr);
      else gpu.render(specimen.scene, camera);
      x = end;
    });
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    // Copy synchronously before the browser discards the WebGL drawing buffer.
    copy.drawImage(gpu.domElement, 0, gpu.domElement.height - height, width, height, 0, 0, width, height);
    tile.revision = revision;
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
    post?.dispose();
    post = undefined;
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = undefined;
    tiles = [];
    board.replaceChildren();
    element('preset-controls').querySelectorAll('.control').forEach(row => row.remove());
  }
}

start();
