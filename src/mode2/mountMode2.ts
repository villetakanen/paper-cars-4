import * as THREE from 'three';
import { ROAD_SURFACE_Y, type CityDefinition } from '../city/index.js';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { CAR_COLORS, createCarModel, loadRaceBlocks, populateRaceScenery } from './scene.js';
import {
  createFollowCameraState,
  getFollowCameraPose,
  stepFollowCamera,
  type FollowCameraPose,
  type FollowCameraState,
} from './camera.js';
import {
  MAX_FRAME_SECONDS,
  PLAYERS,
  createRaceState,
  prepareRaceCourse,
  stepRace,
  type DriveInput,
  type RaceState,
} from './race.js';
import './mode2.css';

export interface Mode2Options {
  readonly onLeave: () => void;
  readonly assetBaseUrl?: string;
}

export interface Mode2Handle {
  readonly ready: Promise<boolean>;
  getRaceState(): RaceState;
  getCameraStates(): readonly [FollowCameraState, FollowCameraState];
  getCameraPoses(): readonly [FollowCameraPose, FollowCameraPose];
  dispose(): void;
}

const CONTROLS = [
  { keys: ['KeyW', 'KeyS', 'KeyA', 'KeyD'], hint: 'WASD' },
  { keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], hint: 'Arrow keys' },
] as const;
const KEY_CODES = new Set<string>(CONTROLS.flatMap(({ keys }) => keys));

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountMode2(root: HTMLElement, city: CityDefinition, options: Mode2Options): Mode2Handle {
  // Validate and take ownership of an independent course before touching the caller's view.
  const course = prepareRaceCourse(city);
  let race = createRaceState(course);
  let cameraStates: readonly [FollowCameraState, FollowCameraState] = [
    createFollowCameraState(race.cars[0]),
    createFollowCameraState(race.cars[1]),
  ];
  const view = element('main', 'mode2');
  view.dataset.mode2State = 'loading';
  const header = element('header', 'mode2__header');
  const title = element('div', 'mode2__title');
  title.append(
    element('p', 'mode2__eyebrow', 'Paper Cars 4 · Split-screen race'),
    element('h1', 'mode2__city', course.city.name),
  );
  const leave = element('button', 'mode2__leave', 'Leave race');
  leave.type = 'button';
  header.append(title, leave);

  const field = element('div', 'mode2__field');
  const canvas = element('canvas', 'mode2__canvas');
  canvas.setAttribute('aria-label', 'Two split-screen views of the tabletop race');
  const panels = element('div', 'mode2__panels');
  const progress = PLAYERS.map((player) => {
    const panel = element('section', 'mode2__panel');
    panel.dataset.player = String(player + 1);
    panel.setAttribute('aria-label', `Player ${player + 1} view`);
    const hud = element('div', 'mode2__hud');
    hud.append(element('h2', 'mode2__player', `P${player + 1} · ${CONTROLS[player].hint}`));
    const objective = element('p', 'mode2__objective');
    const nextLabel = element('span', 'mode2__next', 'Next: checkpoint 1');
    const arrow = element('span', 'mode2__direction', '↑');
    arrow.setAttribute('aria-hidden', 'true');
    objective.append(nextLabel, arrow);
    hud.append(objective);
    panel.append(hud);
    panels.append(panel);
    return { nextLabel, arrow };
  });
  const message = element('p', 'mode2__message', 'Setting up the tabletop…');
  message.setAttribute('role', 'status');
  field.append(canvas, panels, message);
  view.append(header, field);
  root.replaceChildren(view);

  const scene = new THREE.Scene();
  const cars = CAR_COLORS.map(createCarModel);
  const cameras = PLAYERS.map(() => new THREE.PerspectiveCamera(40, 1, 0.1, 80));
  scene.add(...cars);
  const pressed = new Set<string>();
  let renderer: THREE.WebGLRenderer | undefined;
  let raf = 0;
  let lastTime: number | undefined;
  let disposed = false;
  let abandoned = false;

  const onBlur = () => { pressed.clear(); };
  function onKeyDown(event: KeyboardEvent): void {
    if (!KEY_CODES.has(event.code) || event.ctrlKey || event.metaKey || event.altKey || view.dataset.mode2State !== 'playing') return;
    event.preventDefault();
    pressed.add(event.code);
  }
  function onKeyUp(event: KeyboardEvent): void {
    pressed.delete(event.code);
  }
  function readInput(player: 0 | 1): DriveInput {
    const [forward, back, left, right] = CONTROLS[player].keys;
    return {
      accelerate: pressed.has(forward), brake: pressed.has(back),
      left: pressed.has(left), right: pressed.has(right),
    };
  }

  let lastSize = '';
  const targetInView = new THREE.Vector3();
  const carInView = new THREE.Vector3();
  function render(): void {
    if (!renderer) return;
    const width = Math.max(2, field.clientWidth);
    const height = Math.max(2, field.clientHeight);
    const stacked = width < 720;
    const split = Math.floor((stacked ? height : width) / 2);
    if (lastSize !== `${width},${height}`) {
      renderer.setSize(width, height, false);
      lastSize = `${width},${height}`;
    }
    field.classList.toggle('mode2__field--stacked', stacked);
    renderer.setScissorTest(true);
    for (const player of PLAYERS) {
      const car = race.cars[player];
      const model = cars[player]!;
      model.position.set(car.x, ROAD_SURFACE_Y, car.z);
      model.rotation.y = -car.heading;
    }
    for (const player of PLAYERS) {
      const left = !stacked && player === 1 ? split : 0;
      const bottom = stacked && player === 0 ? height - split : 0;
      const w = stacked ? width : player === 0 ? split : width - split;
      const h = !stacked ? height : player === 0 ? split : height - split;
      const camera = cameras[player]!;
      const car = race.cars[player];
      const pose = getFollowCameraPose(cameraStates[player], car);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld();
      renderer.setViewport(left, bottom, w, h);
      renderer.setScissor(left, bottom, w, h);
      renderer.render(scene, camera);
      const next = car.checkpointsCleared + 1;
      const nextText = next <= course.checkpoints.length
        ? `Next: checkpoint ${next} of ${course.checkpoints.length}` : 'Next: Start / Finish';
      const { nextLabel, arrow } = progress[player]!;
      if (nextLabel.textContent !== nextText) nextLabel.textContent = nextText;
      // Point from the player's car toward the next gate in screen space, even when off-camera.
      const target = course.checkpoints[car.checkpointsCleared] ?? course.start;
      targetInView.set(target.x * course.city.cellSize, ROAD_SURFACE_Y, target.z * course.city.cellSize)
        .applyMatrix4(camera.matrixWorldInverse);
      carInView.set(car.x, ROAD_SURFACE_Y, car.z)
        .applyMatrix4(camera.matrixWorldInverse);
      arrow.style.transform = `rotate(${Math.atan2(targetInView.x - carInView.x, targetInView.y - carInView.y)}rad)`;
    }
  }

  function tick(time: number): void {
    if (disposed || abandoned) return;
    if (lastTime !== undefined) {
      const elapsed = Math.min((time - lastTime) / 1000, MAX_FRAME_SECONDS);
      if (elapsed > 0) {
        race = stepRace(course, race, [readInput(0), readInput(1)], elapsed);
        cameraStates = [
          stepFollowCamera(cameraStates[0], race.cars[0], elapsed),
          stepFollowCamera(cameraStates[1], race.cars[1], elapsed),
        ];
      }
    }
    lastTime = time;
    render();
    if (race.winner === null) {
      raf = requestAnimationFrame(tick);
    } else {
      view.dataset.mode2State = 'finished';
      message.textContent = `Player ${race.winner + 1} wins`;
      message.hidden = false;
      pressed.clear();
    }
  }

  const resize = new ResizeObserver(() => render());
  function releaseRendering(): void {
    cancelAnimationFrame(raf);
    resize.disconnect();
    disposeObject3DResources([scene]);
    scene.clear();
    renderer?.dispose();
    renderer = undefined;
    canvas.width = 1;
    canvas.height = 1;
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (!abandoned) releaseRendering();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    view.remove();
  }
  leave.addEventListener('click', () => {
    dispose();
    options.onLeave();
  }, { once: true });

  const ready = (async () => {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: shouldEnableWebGlAntialias() });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      populateRaceScenery(scene, course);
      await loadRaceBlocks(scene, course, options.assetBaseUrl ?? import.meta.env.BASE_URL, () => disposed || abandoned);
      if (disposed) return false;
      render();
      resize.observe(field);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      message.hidden = true;
      view.dataset.mode2State = 'playing';
      raf = requestAnimationFrame(tick);
      return true;
    } catch (error) {
      if (disposed) return false;
      abandoned = true;
      releaseRendering();
      view.dataset.mode2State = 'error';
      message.setAttribute('role', 'alert');
      message.textContent = error instanceof Error ? error.message : 'Could not render the race.';
      return false;
    }
  })();

  return {
    ready,
    getRaceState: () => race,
    getCameraStates: () => [cameraStates[0], cameraStates[1]],
    getCameraPoses: () => [
      getFollowCameraPose(cameraStates[0], race.cars[0]),
      getFollowCameraPose(cameraStates[1], race.cars[1]),
    ],
    dispose,
  };
}
