import * as THREE from 'three';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { createCarModel } from './carModel.js';
import { CAR_PAINTS } from './carPaint.js';
import type { CarId } from './cars.js';

type Card = { media: HTMLElement; canvas: HTMLCanvasElement; id: CarId; player: 0 | 1 };

/** One offscreen renderer owns all the stills for a single Garage visit. */
export function mountGaragePreviews(cards: readonly Card[]): () => void {
  let renderer: THREE.WebGLRenderer | undefined;
  let style: ReturnType<typeof createGraphicStyle> | undefined;
  let observer: ResizeObserver | undefined;
  let frame = 0;
  let disposed = false;
  const scene = new THREE.Scene();
  const models: { root: THREE.Group; size: THREE.Vector3 }[] = [];
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener('resize', schedule);
    disposeObject3DResources([scene]);
    scene.clear();
    style?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = undefined;
    style = undefined;
    observer = undefined;
    models.length = 0;
  };
  function unavailable(error: unknown) {
    for (const { media } of cards) media.dataset.previewState = 'unavailable';
    cleanup();
    console.warn('Garage previews unavailable', error);
  }
  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }
  function draw() {
    frame = 0;
    if (disposed || !renderer || !style) return;
    try {
      cards.forEach(({ media, canvas }, index) => {
        const width = media.clientWidth;
        const height = media.clientHeight;
        if (!width || !height) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        renderer!.setPixelRatio(dpr);
        renderer!.setSize(width, height, false);
        style!.setViewportSize(width, height);
        const camera = new THREE.PerspectiveCamera(36, width / height, 0.01, 64);
        const { root, size: { x, y, z } } = models[index]!;
        const broadside = Math.hypot(x, z);
        const distance = Math.max(broadside * 1.06, broadside * 1.85 / camera.aspect, y * 2.45);
        const target = new THREE.Vector3(0, y * 0.33, 0);
        camera.position.setFromSphericalCoords(distance, THREE.MathUtils.degToRad(79), THREE.MathUtils.degToRad(130)).add(target);
        camera.lookAt(target);
        root.visible = true;
        renderer!.render(scene, camera);
        root.visible = false;
        canvas.width = renderer!.domElement.width;
        canvas.height = renderer!.domElement.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Garage preview 2D context unavailable');
        context.drawImage(renderer!.domElement, 0, 0);
        media.dataset.previewState = 'ready';
      });
    } catch (error) {
      unavailable(error);
    }
  }
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    style = createGraphicStyle();
    style.configureRenderer(renderer);
    style.setupScene(scene, 2);
    scene.background = null;
    scene.fog = null;
    renderer.setClearColor(0x000000, 0);
    for (const name of ['graphic-ground', 'graphic-sky']) {
      const object = scene.getObjectByName(name);
      if (object) object.visible = false;
    }
    for (const { id, player } of cards) {
      const model = createCarModel(CAR_PAINTS[id][player].color, id);
      // Attach immediately so partial initialization is cleaned up too.
      scene.add(model);
      const legacyInk = model.getObjectsByProperty('name', 'ink-creases');
      disposeObject3DResources(legacyInk);
      for (const line of legacyInk) line.removeFromParent();
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      model.position.set(-center.x, -bounds.min.y, -center.z);
      style.style(model, 'hero');
      model.visible = false;
      models.push({ root: model, size: bounds.getSize(new THREE.Vector3()) });
    }
    observer = new ResizeObserver(schedule);
    for (const { media } of cards) {
      media.dataset.previewState = 'pending';
      observer.observe(media);
    }
    window.addEventListener('resize', schedule);
    schedule();
  } catch (error) {
    unavailable(error);
  }
  return cleanup;
}
