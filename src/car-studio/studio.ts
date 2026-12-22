import * as THREE from 'three';
import '../dev-docs/tray.js';
import { createCarModel } from '../mode2/carModel.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from '../mode2/cars.js';
import { CAR_PAINTS } from '../mode2/carPaint.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow, createGraphicStyle } from '../render/graphicStyle.js';

const briefs: Record<CarId, { status: string; intent: string }> = {
  sports: {
    status: 'Weekend rally coupé',
    intent: 'A light three-door coupé inspired by the Toyota AE86. A weekend gravel build with raised pop-ups, flared arches and mudflaps. Two simple brackets lift the wing clear of the glass hatch.',
  },
  truck: {
    status: 'Mountain race pickup',
    intent: 'An extended-cab race pickup with four round lamps on the load bar. The steel guard frames the stepped headlights. Matching red outlines wrap around the bed corners.',
  },
  family: {
    status: 'German saloon',
    intent: 'A discreet sports saloon in the spirit of the E30 325i and E28 M5. Alpina Blue or Green, with champagne-gold pinstripes, a deep chin spoiler and twenty-spoke alloys.',
  },
  rally: {
    status: 'Group B hatchback',
    intent: 'A privately built gravel car with the Delta S4’s vented rear quarters and the Integrale’s paired round headlights. Four low driving lamps and slotted ivory wheels finish the build.',
  },
  jeep: {
    status: 'Short-wheelbase 4×4',
    intent: 'An early G-Class-inspired three-door. A raised, tapered bonnet sits between amber fender lights. Tall all-terrain tyres, open arches and a tubular lamp guard give it a trail stance.',
  },
};

const views = {
  front: { label: 'Front ¾', yaw: 130, elevation: 11 },
  rear: { label: 'Rear ¾', yaw: 36, elevation: 13 },
  side: { label: 'Side', yaw: 90, elevation: 4 },
  // From the +Z tail, positive yaw puts the -Z nose on screen right, as in Northern Dusk.
  reference: { label: 'Reference', yaw: 57, elevation: 25 },
} as const;
type View = keyof typeof views | 'orbit';
type PaintIndex = 0 | 1;

const canvas = document.querySelector('canvas')!;
const viewLabel = document.querySelector('#view-label')!;
const studyStatus = document.querySelector('#study-status')!;
const carName = document.querySelector('#car-name')!;
const carIntent = document.querySelector('#car-intent')!;
const picker = document.querySelector('.model-picker')!;
const carButtons = CAR_IDS.map((id, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'plate';
  button.dataset.car = id;
  const number = document.createElement('span');
  number.setAttribute('aria-hidden', 'true');
  number.textContent = String(index + 1).padStart(2, '0');
  button.append(number, ' ', CAR_ARCHETYPES[id].name);
  picker.append(button);
  return button;
});
const viewButtons = document.querySelectorAll<HTMLButtonElement>('[data-view]');
const paintButtons = document.querySelectorAll<HTMLButtonElement>('[data-paint]');
const reference = document.querySelector<HTMLAnchorElement>('.reference a')!;
// Use the image URL rewritten by Vite, including the build's asset hash and base path.
reference.href = reference.querySelector('img')!.src;

function createPreview(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 64);
  const style = createGraphicStyle();
  style.configureRenderer(renderer);
  style.setupScene(scene, 2);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

  // Keep the game sky and light rig; put the specimen on neutral, asphalt-like slate.
  scene.getObjectByName('graphic-ground')!.visible = false;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x435d80, roughness: 1 }),
  );
  style.style(floor, 'ground');
  scene.add(floor);
  style.fitStreetShadows(scene, [new THREE.Box3(
    new THREE.Vector3(-0.45, 0, -0.45), new THREE.Vector3(0.45, 0.3, 0.45),
  )]);

  // Reuse factory variants without restyling or rebuilding on each switch.
  const models = new Map<string, { root: THREE.Group; size: THREE.Vector3 }>();
  let current: ReturnType<typeof getModel> | undefined;
  let yaw: number = views.front.yaw;
  let elevation: number = views.front.elevation;
  let frame = 0;
  let viewportWidth = 0;
  let viewportHeight = 0;

  function getModel(car: CarId, paint: PaintIndex) {
    const key = `${car}:${paint}`;
    const existing = models.get(key);
    if (existing) return existing;
    const model = createCarModel(CAR_PAINTS[car][paint].color, car);
    // As in the race scene, use the shared graphic ink instead of layering it over legacy ink.
    const legacyInk = model.getObjectsByProperty('name', 'ink-creases');
    disposeObject3DResources(legacyInk);
    for (const line of legacyInk) line.removeFromParent();
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -bounds.min.y, -center.z);
    style.style(model, 'hero');
    const root = new THREE.Group();
    root.add(model, createCarContactShadow(bounds));
    scene.add(root);
    const result = { root, size: bounds.getSize(new THREE.Vector3()) };
    models.set(key, result);
    return result;
  }

  function scheduleRender() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!current) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      if (width !== viewportWidth || height !== viewportHeight) {
        viewportWidth = width;
        viewportHeight = height;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        style.setViewportSize(width, height);
      }
      const { x, y, z } = current.size;
      const broadside = Math.hypot(x, z);
      const distance = Math.max(broadside * 1.06, broadside * 1.85 / camera.aspect, y * 2.45);
      const target = new THREE.Vector3(0, y * 0.33, 0);
      const rad = THREE.MathUtils.degToRad;
      camera.position.setFromSphericalCoords(distance, rad(90 - elevation), rad(yaw)).add(target);
      camera.lookAt(target);
      renderer.render(scene, camera);
    });
  }

  const resize = new ResizeObserver(scheduleRender);
  resize.observe(canvas);
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    resize.disconnect();
    cancelAnimationFrame(frame);
    disposeObject3DResources([scene]);
    style.dispose();
    renderer.dispose();
  });

  return {
    show(car: CarId, paint: PaintIndex) {
      if (current) current.root.visible = false;
      current = getModel(car, paint);
      current.root.visible = true;
      scheduleRender();
    },
    preset(view: keyof typeof views) {
      ({ yaw, elevation } = views[view]);
      scheduleRender();
    },
    orbit(dx: number, dy: number) {
      yaw -= dx;
      elevation = THREE.MathUtils.clamp(elevation + dy, 3, 72);
      scheduleRender();
    },
  };
}

// Keep the editorial content and selector usable even on devices without WebGL.
function mountPreview() {
  try {
    // A single, on-demand specimen can afford MSAA even in software-rendered captures.
    return createPreview(new THREE.WebGLRenderer({ canvas, antialias: true }));
  } catch (error) {
    document.querySelector<HTMLElement>('.viewport-error')!.hidden = false;
    console.error('Car Studio preview could not start', error);
    return undefined;
  }
}

const preview = mountPreview();
let car: CarId = 'sports';
let paint: PaintIndex = 0;
let view: View = 'front';

function showCar() {
  const { name } = CAR_ARCHETYPES[car];
  carName.textContent = name;
  canvas.setAttribute('aria-label', `Live ${name} model — ${CAR_PAINTS[car][paint].name}`);
  studyStatus.textContent = `${String(CAR_IDS.indexOf(car) + 1).padStart(2, '0')} / ${briefs[car].status}`;
  carIntent.textContent = briefs[car].intent;
  for (const button of carButtons) button.setAttribute('aria-pressed', String(button.dataset.car === car));
  for (const button of paintButtons) {
    const index = Number(button.dataset.paint) as PaintIndex;
    const { name, color } = CAR_PAINTS[car][index];
    button.querySelector('.paint-name')!.textContent = name;
    button.style.setProperty('--swatch', `#${color.toString(16).padStart(6, '0')}`);
    button.setAttribute('aria-pressed', String(index === paint));
  }
  preview?.show(car, paint);
}

for (const button of carButtons) button.addEventListener('click', () => {
  const next = button.dataset.car as CarId;
  if (next === car) return;
  car = next;
  paint = 0;
  showCar();
});
for (const button of paintButtons) button.addEventListener('click', () => {
  paint = Number(button.dataset.paint) as PaintIndex;
  showCar();
});
for (const button of viewButtons) button.addEventListener('click', () => {
  view = button.dataset.view as View;
  for (const control of viewButtons) control.setAttribute('aria-pressed', String(control === button));
  canvas.toggleAttribute('data-orbit', view === 'orbit');
  viewLabel.textContent = view === 'orbit' ? 'Orbit' : views[view].label;
  if (view !== 'orbit') preview?.preset(view);
});

let drag: { id: number; x: number; y: number } | undefined;
canvas.addEventListener('pointerdown', (event) => {
  if (view !== 'orbit' || event.button !== 0 || drag) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointermove', (event) => {
  if (view !== 'orbit' || drag?.id !== event.pointerId) return;
  preview?.orbit((event.clientX - drag.x) * .45, (event.clientY - drag.y) * .35);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (drag?.id === event.pointerId) drag = undefined;
});
canvas.addEventListener('keydown', (event) => {
  if (view !== 'orbit') return;
  switch (event.key) {
    case 'ArrowLeft': preview?.orbit(-8, 0); break;
    case 'ArrowRight': preview?.orbit(8, 0); break;
    case 'ArrowUp': preview?.orbit(0, 5); break;
    case 'ArrowDown': preview?.orbit(0, -5); break;
    default: return;
  }
  event.preventDefault();
});

showCar();
