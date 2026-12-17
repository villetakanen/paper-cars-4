import * as THREE from 'three';
import { ROAD_SURFACE_Y, type CityDefinition } from '../city/index.js';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  createCarContactShadow,
  createCarGlowRig,
  createGraphicStyle,
  type GraphicStyle,
} from '../render/graphicStyle.js';
import { CAR_COLORS, createCarModel, drawWithNextCheckpointAccent, loadRaceBlocks, populateRaceScenery, type RaceScenery } from './scene.js';
import {
  createFollowCameraState,
  getFollowCameraPose,
  stepFollowCamera,
  type FollowCameraPose,
  type FollowCameraState,
} from './camera.js';
import {
  MAX_FRAME_SECONDS,
  createRaceState,
  prepareRaceCourse,
  stepRace,
  type DriveInput,
  type PlayerIndex,
  type RaceState,
} from './race.js';
import { createGarage, type CarChoices } from './garage.js';
import { createLocalBest, formatRaceTime, type BestStorage } from './timeTrial.js';
import './mode2.css';

export interface Mode2Options {
  readonly onLeave: () => void;
  readonly assetBaseUrl?: string;
  readonly mode?: 'time-trial' | 'split-screen';
  readonly storage?: BestStorage;
}

type PlayerViews<T> = readonly [T, T?];

export interface Mode2Handle {
  readonly ready: Promise<boolean>;
  getRaceState(): RaceState;
  getCameraStates(): PlayerViews<FollowCameraState>;
  getCameraPoses(): PlayerViews<FollowCameraPose>;
  dispose(): void;
}

const CONTROLS = [
  { keys: ['KeyW', 'KeyS', 'KeyA', 'KeyD'], brakeKeys: ['ShiftLeft', 'Space'], hint: 'WASD · Left Shift or Space to drift' },
  { keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], brakeKeys: ['ShiftRight', 'Enter'], hint: 'Arrow keys · Right Shift or Enter to drift' },
] as const;

function guardRepeatedActivation(event: KeyboardEvent): void {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
}

function initialCameras(race: RaceState): PlayerViews<FollowCameraState> {
  const first = createFollowCameraState(race.cars[0]);
  return race.cars[1] ? [first, createFollowCameraState(race.cars[1])] : [first];
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountMode2(root: HTMLElement, city: CityDefinition, options: Mode2Options): Mode2Handle {
  // Validate and take ownership of an independent course before touching the caller's view.
  const course = prepareRaceCourse(city);
  const solo = options.mode === 'time-trial';
  const players: readonly PlayerIndex[] = solo ? [0] : [0, 1];
  const defaults: CarChoices = solo ? ['family'] : ['sports', 'family'];
  const keyCodes = new Set<string>(players.flatMap((player) => [...CONTROLS[player].keys, ...CONTROLS[player].brakeKeys]));
  const best = solo ? createLocalBest(course.city.id, options.storage) : undefined;
  const bestText = () => `Local best: ${best?.seconds != null ? formatRaceTime(best.seconds) : '—'}`;
  const garage = createGarage(defaults, players.map((player) => CONTROLS[player].hint), solo ? bestText() : undefined);
  let race = createRaceState(course, defaults);
  let cameraStates = initialCameras(race);
  const view = element('main', 'mode2');
  view.dataset.mode2State = 'garage';
  const header = element('header', 'mode2__header');
  const title = element('div', 'mode2__title');
  title.append(
    element('p', 'mode2__eyebrow', `Paper Cars 4 · ${solo ? 'Time Trial' : 'Split-screen race'}`),
    element('h1', 'mode2__city', course.city.name),
  );
  const leave = element('button', 'mode2__leave', 'Leave race');
  leave.type = 'button';
  header.append(title, leave);

  const field = element('div', `mode2__field${solo ? ' mode2__field--solo' : ''}`);
  field.tabIndex = 0;
  field.setAttribute('aria-label', 'Race controls');
  field.setAttribute('role', 'group');
  const canvas = element('canvas', 'mode2__canvas');
  canvas.setAttribute('aria-label', solo ? 'Follow view of the tabletop race' : 'Two split-screen views of the tabletop race');
  const panels = element('div', 'mode2__panels');
  const clock = element('p', 'mode2__clock', 'Time: 0:00.00');
  const record = element('p', 'mode2__best', bestText());
  const progress = players.map((player) => {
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
    if (solo) hud.append(clock, record);
    panel.append(hud);
    panels.append(panel);
    return { nextLabel, arrow };
  });
  const message = element('p', 'mode2__message', 'Setting up the tabletop…');
  message.setAttribute('role', 'status');
  field.append(canvas, panels, message);
  view.append(header, garage.garage);
  root.replaceChildren(view);
  garage.heading.focus({ preventScroll: true });

  const scene = new THREE.Scene();
  const cars: THREE.Group[] = [];
  const cameras: THREE.PerspectiveCamera[] = [];
  const pressed = new Set<string>();
  let renderer: THREE.WebGLRenderer | undefined;
  let graphicStyle: GraphicStyle | undefined;
  let scenery: RaceScenery | undefined;
  let raf = 0;
  let lastTime = 0;
  let disposed = false;
  let settleReady: (value: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => { settleReady = resolve; });

  const clearInput = () => { pressed.clear(); };
  function onKeyDown(event: KeyboardEvent): void {
    if (!keyCodes.has(event.code) || event.ctrlKey || event.metaKey || event.altKey || view.dataset.mode2State !== 'playing') return;
    // Never steal native keyboard activation from Leave race or another focused control.
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea, a[href], [contenteditable]')) return;
    event.preventDefault();
    // A repeat may be from a key held before the race became interactive.
    if (!event.repeat) pressed.add(event.code);
  }
  function onKeyUp(event: KeyboardEvent): void {
    pressed.delete(event.code);
  }
  function readInput(player: 0 | 1): DriveInput {
    const [forward, back, left, right] = CONTROLS[player].keys;
    return {
      accelerate: pressed.has(forward), brake: pressed.has(back),
      left: pressed.has(left), right: pressed.has(right),
      handbrake: CONTROLS[player].brakeKeys.some((key) => pressed.has(key)),
    };
  }

  let lastSize = '';
  const targetInView = new THREE.Vector3();
  const carInView = new THREE.Vector3();
  function render(): void {
    const drawRenderer = renderer;
    if (!drawRenderer || !scenery) return;
    const width = Math.max(2, field.clientWidth);
    const height = Math.max(2, field.clientHeight);
    const stacked = !solo && width < 720;
    const split = Math.floor((stacked ? height : width) / 2);
    if (lastSize !== `${width},${height}`) {
      drawRenderer.setSize(width, height, false);
      lastSize = `${width},${height}`;
    }
    field.classList.toggle('mode2__field--stacked', stacked);
    drawRenderer.setScissorTest(true);
    for (const player of players) {
      const car = race.cars[player]!;
      const model = cars[player]!;
      model.position.set(car.x, ROAD_SURFACE_Y, car.z);
      model.rotation.y = -car.heading;
    }
    for (const player of players) {
      const left = !solo && !stacked && player === 1 ? split : 0;
      const bottom = stacked && player === 0 ? height - split : 0;
      const w = solo || stacked ? width : player === 0 ? split : width - split;
      const h = !stacked ? height : player === 0 ? split : height - split;
      const camera = cameras[player]!;
      const car = race.cars[player]!;
      const pose = getFollowCameraPose(cameraStates[player]!, car);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld();
      drawRenderer.setViewport(left, bottom, w, h);
      drawRenderer.setScissor(left, bottom, w, h);
      graphicStyle?.setViewportSize(w, h);
      drawWithNextCheckpointAccent(scenery, car.checkpointsCleared, () => drawRenderer.render(scene, camera));
      const next = car.checkpointsCleared + 1;
      const nextText = solo && race.finishSeconds !== null ? `Checkpoints: ${course.checkpoints.length} / ${course.checkpoints.length}`
        : next <= course.checkpoints.length ? `Next: checkpoint ${next} of ${course.checkpoints.length}` : 'Next: Start / Finish';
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
    if (solo) {
      const timeText = race.finishSeconds === null ? `Time: ${formatRaceTime(race.elapsedSeconds)}`
        : `Final time: ${formatRaceTime(race.finishSeconds)}`;
      if (clock.textContent !== timeText) clock.textContent = timeText;
    }
  }

  function tick(): void {
    if (disposed) return;
    // Start the wall clock as soon as controls are enabled, including idle/background time.
    const time = performance.now();
    const elapsed = (time - lastTime) / 1000;
    lastTime = time;
    if (elapsed > 0) {
      race = stepRace(course, race, players.map(readInput), elapsed);
      const cameraElapsed = Math.min(elapsed, MAX_FRAME_SECONDS);
      const first = stepFollowCamera(cameraStates[0], race.cars[0], cameraElapsed);
      cameraStates = race.cars[1] && cameraStates[1]
        ? [first, stepFollowCamera(cameraStates[1], race.cars[1], cameraElapsed)] : [first];
    }
    const finished = solo ? race.finishSeconds !== null : race.winner !== null;
    if (finished) {
      view.dataset.mode2State = 'finished';
      if (solo && race.finishSeconds !== null) {
        const newRecord = best?.complete(race.finishSeconds);
        record.textContent = bestText();
        message.textContent = `Time Trial complete · ${formatRaceTime(race.finishSeconds)}${newRecord ? ' · New local best' : ''}`;
        progress[0]!.arrow.hidden = true;
      } else if (race.winner !== null) {
        message.textContent = `Player ${race.winner + 1} wins`;
      }
      clearInput();
    }
    render();
    if (!finished) raf = requestAnimationFrame(tick);
  }

  const resize = new ResizeObserver(() => render());
  function releaseRendering(): void {
    cancelAnimationFrame(raf);
    resize.disconnect();
    disposeObject3DResources([scene]);
    graphicStyle?.dispose();
    graphicStyle = undefined;
    scene.clear();
    scenery = undefined;
    renderer?.dispose();
    renderer = undefined;
    canvas.width = 1;
    canvas.height = 1;
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    settleReady(false);
    releaseRendering();
    clearInput();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', clearInput);
    document.removeEventListener('visibilitychange', clearInput);
    view.remove();
  }
  leave.addEventListener('click', () => {
    dispose();
    options.onLeave();
  }, { once: true });

  leave.addEventListener('keydown', guardRepeatedActivation);
  garage.start.addEventListener('keydown', guardRepeatedActivation);
  garage.start.addEventListener('click', () => { void startRace(); }, { once: true });

  async function startRace(): Promise<void> {
    if (disposed) return;
    const choices = garage.choices();
    view.dataset.mode2State = 'loading';
    garage.garage.replaceWith(field);
    field.focus({ preventScroll: true });
    try {
      race = createRaceState(course, choices);
      cameraStates = initialCameras(race);
      graphicStyle = createGraphicStyle();
      for (const player of players) {
        const car = createCarModel(CAR_COLORS[player], choices[player]!);
        const legacyInk = car.getObjectsByProperty('name', 'ink-creases');
        disposeObject3DResources(legacyInk);
        for (const line of legacyInk) line.removeFromParent();
        const bounds = new THREE.Box3().setFromObject(car);
        graphicStyle.style(car, 'hero');
        car.add(createCarContactShadow(bounds));
        car.add(createCarGlowRig(bounds));
        cars.push(car);
        scene.add(car);
        cameras.push(new THREE.PerspectiveCamera(40, 1, 0.1, 80));
      }
      renderer = new THREE.WebGLRenderer({ canvas, antialias: shouldEnableWebGlAntialias() });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      graphicStyle.configureRenderer(renderer);
      scenery = populateRaceScenery(scene, course, graphicStyle);
      await loadRaceBlocks(scene, course, options.assetBaseUrl ?? import.meta.env.BASE_URL, () => disposed, graphicStyle);
      if (disposed) return;
      render();
      resize.observe(field);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearInput);
      document.addEventListener('visibilitychange', clearInput);
      message.textContent = '';
      view.dataset.mode2State = 'playing';
      lastTime = performance.now();
      raf = requestAnimationFrame(tick);
      settleReady(true);
    } catch (error) {
      if (disposed) return;
      releaseRendering();
      view.dataset.mode2State = 'error';
      message.setAttribute('role', 'alert');
      message.textContent = error instanceof Error ? error.message : 'Could not render the race.';
      settleReady(false);
    }
  }

  return {
    ready,
    getRaceState: () => race,
    getCameraStates: () => [...cameraStates],
    getCameraPoses: () => {
      const first = getFollowCameraPose(cameraStates[0], race.cars[0]);
      return race.cars[1] && cameraStates[1] ? [first, getFollowCameraPose(cameraStates[1], race.cars[1])] : [first];
    },
    dispose,
  };
}
