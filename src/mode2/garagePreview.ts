import * as THREE from 'three';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow, createCarGlowRig, createGraphicStyle, defaultGraphicPreset } from '../render/graphicStyle.js';
import { createCarModel } from './carModel.js';
import { CAR_PAINTS } from './carPaint.js';
import type { CarId } from './cars.js';
import { dressGarageScenery, GARAGE_LANE_Z, GARAGE_ROAD_Y, loadGarageScenery } from './garageScenery.js';

type Card = { media: HTMLElement; canvas: HTMLCanvasElement; id: CarId; player: 0 | 1 };

function garageCamera(width: number, height: number, solo: boolean, player: Card['player']) {
  const aspect = width / height;
  const verticalFov = THREE.MathUtils.degToRad(35);
  const camera = new THREE.PerspectiveCamera(35, aspect, 0.015, 60);
  // Hold a near street-level portrait angle with a little bonnet visible.
  // Fit the silhouette to a smaller share of the frame on short stacked panes.
  const wide = solo && aspect > 1.15;
  const stacked = !solo && window.matchMedia('(orientation: portrait) and (max-width: 720px)').matches;
  const short = height < 460;
  const carWidth = wide ? 0.67 : solo ? 1.0 : 0.93;
  const visibleWidth = Math.min(carWidth * aspect, short ? (stacked ? 0.77 : 0.70) : 1.05);
  const distance = 0.29 / (2 * Math.tan(verticalFov / 2) * visibleWidth);
  const target = new THREE.Vector3(0, GARAGE_ROAD_Y + 0.05, GARAGE_LANE_Z);
  camera.position.copy(target).addScaledVector(new THREE.Vector3(-0.50, 0.10, 0.87).normalize(), distance);
  camera.lookAt(target);
  // Shift toward the open area beside the stats on short landscape panes and
  // below the taller header in the first stacked pane.
  const shiftX = wide ? -0.085 : stacked ? -0.05 : short ? -0.16 : 0;
  const shiftY = stacked && short ? (player === 0 ? -0.095 : 0.05) : short ? 0.025 : -0.025;
  camera.setViewOffset(width, height, width * shiftX, height * shiftY, width, height);
  return camera;
}

function fitGarageCamera(camera: THREE.PerspectiveCamera, model: THREE.Object3D, media: HTMLElement) {
  const panel = media.parentElement?.querySelector('.mode2__garage-panel');
  const selector = media.parentElement?.querySelector('.mode2__garage-selector');
  if (!panel || !selector) return;
  const pane = media.getBoundingClientRect();
  const stats = panel.getBoundingClientRect();
  const controls = selector.getBoundingClientRect();
  const horizontalCenter = pane.width / 2;
  const verticalCenter = pane.height / 2;
  const padding = 8;

  // Measure the actual silhouette. A projected world-space box includes large
  // empty areas around the bonnet and exaggerates the roof height.
  const silhouette = new THREE.Box2();
  const projection = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const pixel = new THREE.Vector2();
  camera.updateMatrixWorld();
  model.updateWorldMatrix(true, true);
  model.traverseVisible((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const positions = object.geometry.getAttribute('position');
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(object.matrixWorld);
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index).applyMatrix4(projection);
      silhouette.expandByPoint(pixel.set((1 + point.x) * horizontalCenter, (1 - point.y) * verticalCenter));
    }
  });
  if (silhouette.isEmpty()) return;

  const size = silhouette.getSize(new THREE.Vector2());
  const center = silhouette.getCenter(new THREE.Vector2());
  const right = pane.width - padding;
  const bottom = controls.top - pane.top - padding;
  const spaces = [
    { left: padding, top: stats.bottom - pane.top + padding },
    { left: stats.right - pane.left + padding, top: stats.top - pane.top },
  ];
  let bestZoom = 0;
  let bestMove = Infinity;
  for (const { left, top } of spaces) {
    const zoom = Math.min(1, (right - left) / size.x, (bottom - top) / size.y);
    if (zoom <= 0) continue;
    const x = THREE.MathUtils.clamp(center.x, left + size.x * zoom / 2, right - size.x * zoom / 2);
    const y = THREE.MathUtils.clamp(center.y, top + size.y * zoom / 2, bottom - size.y * zoom / 2);
    const move = Math.hypot(x - center.x, y - center.y);
    if (zoom < bestZoom || (zoom === bestZoom && move >= bestMove)) continue;
    bestZoom = zoom;
    bestMove = move;
    pixel.set(x, y);
  }
  if (!bestZoom || (bestZoom === 1 && bestMove === 0)) return;

  const offsetX = camera.view?.offsetX ?? 0;
  const offsetY = camera.view?.offsetY ?? 0;
  camera.zoom = bestZoom;
  camera.setViewOffset(
    pane.width,
    pane.height,
    horizontalCenter + (center.x - horizontalCenter + offsetX) * bestZoom - pixel.x,
    verticalCenter + (center.y - verticalCenter + offsetY) * bestZoom - pixel.y,
    pane.width,
    pane.height,
  );
}

/** Each pane is a still rendered from the shared stage, refreshed on selection and resize. */
export function mountGaragePreviews(cards: readonly Card[]): () => void {
  const scene = new THREE.Scene();
  const sources = new THREE.Group();
  const style = createGraphicStyle();
  const models = new Map<string, { car: THREE.Group; model: THREE.Group }>();
  let renderer: THREE.WebGLRenderer | undefined;
  let observer: ResizeObserver | undefined;
  let frame = 0;
  let disposed = false;
  let loaded = false;

  function cleanup() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener('resize', schedule);
    for (const { media } of cards) media.removeEventListener('car-change', selectionChanged);
    disposeObject3DResources([scene, sources]);
    scene.clear();
    sources.clear();
    style.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
  function unavailable(error: unknown) {
    for (const { media } of cards) media.dataset.previewState = 'unavailable';
    cleanup();
    console.warn('Garage previews unavailable', error);
  }
  function selectionChanged(event: Event) {
    (event.currentTarget as HTMLElement).dataset.previewState = 'pending';
    schedule();
  }
  function schedule() {
    if (!disposed && loaded && !frame) frame = requestAnimationFrame(draw);
  }
  function selectedModel({ id, player }: Card) {
    const key = `${id}:${player}`;
    const cached = models.get(key);
    if (cached) return cached;
    const model = createCarModel(CAR_PAINTS[id][player].color, id);
    const legacyInk = model.getObjectsByProperty('name', 'ink-creases');
    disposeObject3DResources(legacyInk);
    for (const line of legacyInk) line.removeFromParent();
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -bounds.min.y, -center.z);
    const car = new THREE.Group();
    car.position.set(0, GARAGE_ROAD_Y, GARAGE_LANE_Z);
    car.rotation.y = THREE.MathUtils.degToRad(105);
    car.add(model);
    car.visible = false;
    scene.add(car);
    style.style(model, 'hero');
    car.add(createCarContactShadow(bounds), createCarGlowRig(bounds, { tailHalos: false }));
    const preview = { car, model };
    models.set(key, preview);
    return preview;
  }
  function draw() {
    frame = 0;
    if (disposed || !renderer) return;
    try {
      for (const card of cards) {
        const { media, canvas } = card;
        const width = media.clientWidth;
        const height = media.clientHeight;
        if (!width || !height) continue;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Garage preview 2D context unavailable');
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(width, height, false);
        style.setViewportSize(width, height);
        const { car, model } = selectedModel(card);
        const solo = cards.length === 1;
        const camera = garageCamera(width, height, solo, card.player);
        car.visible = true;
        fitGarageCamera(camera, model, media);
        renderer.render(scene, camera);
        car.visible = false;
        canvas.width = renderer.domElement.width;
        canvas.height = renderer.domElement.height;
        context.drawImage(renderer.domElement, 0, 0);
        media.dataset.previewState = 'ready';
      }
    } catch (error) {
      unavailable(error);
    }
  }
  async function prepare() {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
      // The stage faces the low sun, which stands behind the scenery to the left of the car.
      style.setPreset({ ...defaultGraphicPreset, sunAzimuth: 164 });
      style.configureRenderer(renderer);
      style.setupScene(scene, 2.4);
      style.fitStreetShadows(scene, [new THREE.Box3(
        new THREE.Vector3(-0.85, GARAGE_ROAD_Y, -0.56),
        new THREE.Vector3(0.85, 0.24, 0.49),
      )]);
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = 1.3;
        scene.fog.far = 7.5;
      }
      observer = new ResizeObserver(schedule);
      for (const { media } of cards) {
        media.dataset.previewState = 'pending';
        media.addEventListener('car-change', selectionChanged);
        observer.observe(media);
        const overlays = media.parentElement?.querySelectorAll('.mode2__garage-panel, .mode2__garage-selector');
        for (const overlay of overlays ?? []) observer.observe(overlay);
      }
      window.addEventListener('resize', schedule);
      const assets = await loadGarageScenery(sources);
      if (disposed) return;
      dressGarageScenery(scene, style, assets);
      loaded = true;
      schedule();
    } catch (error) {
      if (!disposed) unavailable(error);
    } finally {
      // A quick exit can precede the GLB and texture requests completing.
      if (disposed) {
        disposeObject3DResources([sources]);
        sources.clear();
      }
    }
  }
  void prepare();
  return cleanup;
}
