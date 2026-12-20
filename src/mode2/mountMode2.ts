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
import {
  CAR_COLORS,
  createCarModel,
  drawWithNextCheckpointAccent,
  drawWithRaceBuildingCutaways,
  loadRaceBlocks,
  populateRaceScenery,
  type RaceBuildingOccluder,
  type RaceScenery,
} from './scene.js';
import {
  CAMERA_CLOSE_FOV,
  createFollowCameraState,
  getFollowCameraPose,
  shortestAngleDelta,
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
  // Comparison override only; keep the responsive default when unspecified.
  const splitOverride = new URLSearchParams(window.location.search).get('split');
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
    element('p', 'mode2__eyebrow', `Paper Cars · ${solo ? 'Time Trial' : 'Split-screen race'}`),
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
    const objective = element('div', 'mode2__objective');
    const nextLabel = element('p', 'mode2__next', 'Next: checkpoint 1');
    const arrow = element('span', 'mode2__direction');
    arrow.setAttribute('aria-hidden', 'true');
    if (!solo) objective.append(element('h2', 'mode2__player', `P${player + 1}`));
    objective.append(arrow, nextLabel);
    hud.append(objective);
    if (solo) {
      const times = element('div', 'mode2__times');
      times.append(clock, record);
      hud.append(times);
    }
    hud.append(element('p', 'mode2__controls', CONTROLS[player].hint));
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
  let buildings: readonly RaceBuildingOccluder[] = [];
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
  const bufferSize = new THREE.Vector2();
  const paneBounds = new THREE.Vector4();
  function render(): void {
    const drawRenderer = renderer;
    const drawScenery = scenery;
    if (!drawRenderer || !drawScenery) return;
    const width = Math.max(2, field.clientWidth);
    const height = Math.max(2, field.clientHeight);
    const stacked = !solo && (splitOverride === 'stacked' || (splitOverride !== 'side-by-side' && width < 720));
    const split = Math.floor((stacked ? height : width) / 2);
    const size = `${width},${height}`;
    if (lastSize !== size) {
      drawRenderer.setSize(width, height, false);
      field.classList.toggle('mode2__field--stacked', stacked);
      panels.style.setProperty('--mode2-first-pane', `${split}px`);
      lastSize = size;
    }
    const dpr = drawRenderer.getPixelRatio();
    const { x: bufferWidth, y: bufferHeight } = drawRenderer.getDrawingBufferSize(bufferSize);
    // Round one shared boundary in framebuffer pixels, not each pane independently.
    const splitX = Math.round(split * bufferWidth / width);
    const splitY = Math.round(split * bufferHeight / height);
    drawRenderer.setScissorTest(true);
    for (const player of players) {
      const car = race.cars[player]!;
      const model = cars[player]!;
      model.position.set(car.x, ROAD_SURFACE_Y, car.z);
      model.rotation.y = -car.heading;
    }
    for (const player of players) {
      const left = !solo && !stacked && player === 1 ? splitX : 0;
      const bottom = stacked && player === 0 ? bufferHeight - splitY : 0;
      const w = solo || stacked ? bufferWidth : player === 0 ? splitX : bufferWidth - splitX;
      const h = !stacked ? bufferHeight : player === 0 ? splitY : bufferHeight - splitY;
      const camera = cameras[player]!;
      const car = race.cars[player]!;
      const cameraState = cameraStates[player]!;
      const pose = getFollowCameraPose(cameraState, car);
      const aspect = w / h;
      if (camera.aspect !== aspect || camera.fov !== pose.fov) {
        camera.aspect = aspect;
        camera.fov = pose.fov;
        camera.updateProjectionMatrix();
      }
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld();
      // Three.js rounds after scaling the setters by DPR, but floors on render-target
      // restore. Encode inside the shared [pixel, pixel + 0.5) range to avoid undershoot.
      paneBounds.set(left, bottom, w, h).addScalar(0.25).divideScalar(dpr);
      drawRenderer.setViewport(paneBounds);
      drawRenderer.setScissor(paneBounds);
      // Outline widths are in logical pixels (like Stage and Lookdev), not framebuffer pixels.
      graphicStyle?.setViewportSize(w / dpr, h / dpr);
      drawWithRaceBuildingCutaways(buildings, camera, cars[player]!, () => {
        drawWithNextCheckpointAccent(drawScenery, car.checkpointsCleared, () => drawRenderer.render(scene, camera));
      });
      const next = car.checkpointsCleared + 1;
      const nextText = solo && race.finishSeconds !== null ? `Checkpoints: ${course.checkpoints.length} / ${course.checkpoints.length}`
        : next <= course.checkpoints.length ? `Next: checkpoint ${next} of ${course.checkpoints.length}` : 'Next: Start / Finish';
      const { nextLabel, arrow } = progress[player]!;
      if (nextLabel.textContent !== nextText) nextLabel.textContent = nextText;
      // Use a horizontal bearing, independent of pitch, projection, and scene occlusion.
      if (!arrow.hidden) {
        const target = course.checkpoints[car.checkpointsCleared] ?? course.start;
        const dx = target.x * course.city.cellSize - car.x;
        const dz = target.z * course.city.cellSize - car.z;
        const turn = shortestAngleDelta(cameraState.yaw, Math.atan2(dx, -dz));
        arrow.style.transform = `rotate(${turn}rad)`;
      }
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
      } else if (race.winner !== null) {
        message.textContent = `Player ${race.winner + 1} wins`;
      }
      for (const { arrow } of progress) arrow.hidden = true;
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
    buildings = [];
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
        car.add(createCarGlowRig(bounds, choices[player] === 'rally' ? 0.068 : undefined));
        cars.push(car);
        scene.add(car);
        cameras.push(new THREE.PerspectiveCamera(CAMERA_CLOSE_FOV, 1, 0.1, 80));
      }
      renderer = new THREE.WebGLRenderer({ canvas, antialias: shouldEnableWebGlAntialias() });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      graphicStyle.configureRenderer(renderer);
      scenery = populateRaceScenery(scene, course, graphicStyle);
      buildings = await loadRaceBlocks(scene, course, options.assetBaseUrl ?? import.meta.env.BASE_URL, () => disposed, graphicStyle);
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
