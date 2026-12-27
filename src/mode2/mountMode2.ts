import * as THREE from 'three';
import type { CityDefinition } from '../city/index.js';
import { metres } from '../city/scale.js';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  createCarContactShadow,
  createCarGlowRig,
  createGraphicStyle,
  defaultGraphicPreset,
  type GraphicStyle,
} from '../render/graphicStyle.js';
import { chaseAtmosphere, createPostProcessing } from '../render/postProcessing.js';
import { DEFAULT_CAR } from './cars.js';
import { CAR_PAINTS } from './carPaint.js';
import { resetCarMotion, updateCarMotion } from './carMotion.js';
import { createCarGrounding } from './carGrounding.js';
import {
  createCarModel,
  drawWithRaceBuildingCutaways,
  loadRaceBlocks,
  populateRaceScenery,
  type RaceBuildingOccluder,
  type RaceScenery,
} from './scene.js';
import {
  CAMERA_CLOSE_FOV,
  createFollowCameraState,
  getRaceCameraPose,
  shortestAngleDelta,
  stepFollowCamera,
  type FollowCameraPose,
  type FollowCameraState,
} from './camera.js';
import {
  MAX_FRAME_SECONDS,
  createRaceState,
  getRaceStartCue,
  prepareRaceCourse,
  stepRace,
  type DriveInput,
  type PlayerIndex,
  type RaceState,
} from './race.js';
import { createGarage, type CarChoices, type ControlScheme } from './garage.js';
import { mountGaragePreviews } from './garagePreview.js';
import { createMobileControls } from './mobileControls.js';
import { CONTROLS, createRallyHud, element } from './rallyHud.js';
import { createRaceResults } from './raceResults.js';
import { createTilt } from './tilt.js';
import { createLocalBest, formatRaceTime, type BestStorage } from './timeTrial.js';
import { createTyreEffects } from './tyreEffects.js';
import { createRaceAudio } from '../audio/raceAudio.js';
import './mode2.css';

export interface Mode2Options {
  readonly onLeave: () => void;
  readonly assetBaseUrl?: string;
  readonly mode?: 'time-trial' | 'split-screen';
  readonly storage?: BestStorage;
}

type PlayerViews<T> = readonly [T, T?];

export interface Mode2Handle {
  /** Resolves at prestart (or false on cancellation/failure); renewed when Garage reopens. */
  readonly ready: Promise<boolean>;
  getRaceState(): RaceState;
  getCameraStates(): PlayerViews<FollowCameraState>;
  getCameraPoses(): PlayerViews<FollowCameraPose>;
  dispose(): void;
}

function guardRepeatedActivation(event: KeyboardEvent): void {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')
    && event.target instanceof Element && event.target.closest('button')) event.preventDefault();
}

function initialCameras(race: RaceState): PlayerViews<FollowCameraState> {
  const first = createFollowCameraState(race.cars[0]);
  return race.cars[1] ? [first, createFollowCameraState(race.cars[1])] : [first];
}

export function mountMode2(root: HTMLElement, city: CityDefinition, options: Mode2Options): Mode2Handle {
  // Validate and take ownership of an independent course before touching the caller's view.
  const course = prepareRaceCourse(city);
  const solo = options.mode === 'time-trial';
  // The caller replaces this view marker after mounting Mode 2. Capture the origin once;
  // onLeave still owns reopening the correct screen and restoring its focus.
  const exitLabel = root.dataset.view === 'city-builder' ? 'Builder' : 'Menu';
  // Comparison override only; keep the responsive default when unspecified.
  const search = new URLSearchParams(window.location.search);
  const splitOverride = search.get('split');
  const enableTuning = import.meta.env.DEV && search.has('tune');
  const players: readonly PlayerIndex[] = solo ? [0] : [0, 1];
  const defaults: CarChoices = solo ? [DEFAULT_CAR] : [DEFAULT_CAR, DEFAULT_CAR];
  const keyCodes = new Set<string>(players.flatMap((player) => [...CONTROLS[player].keys, ...CONTROLS[player].brakeKeys]));
  const throttleCodes = new Set<string>(players.map((player) => CONTROLS[player].keys[0]));
  const best = solo ? createLocalBest(course.city.id, options.storage) : undefined;
  const bestText = () => `Local best: ${best?.seconds != null ? formatRaceTime(best.seconds) : '—'}`;
  const garage = createGarage(defaults, players.map((player) => CONTROLS[player].hint), solo ? bestText() : undefined, options.storage);
  let choices = defaults;
  let race = createRaceState(course, choices);
  let cameraStates = initialCameras(race);
  const view = element('main', 'mode2');
  view.dataset.mode2State = 'garage';
  const header = element('header', 'mode2__header');
  const title = element('div', 'mode2__title');
  title.append(
    element('p', 'mode2__eyebrow', `Paper Cars · ${solo ? 'Time Trial' : 'Split-screen race'}`),
    element('h1', 'mode2__city', course.city.name),
  );
  const leave = element('button', 'mode2__leave mode2__garage-plate', 'Leave race');
  leave.type = 'button';
  // Music plays from the Garage on; engines join at the countdown.
  const audio = createRaceAudio(options.storage);
  // Leave stays first in tab order; the header shows Sound before it.
  header.append(title, leave, audio.button);

  const field = element('div', `mode2__field${solo ? ' mode2__field--solo' : ''}`);
  field.tabIndex = 0;
  field.setAttribute('aria-label', 'Race controls');
  field.setAttribute('role', 'group');
  let canvas: HTMLCanvasElement | undefined;
  const panels = element('div', 'mode2__panels');
  const huds = players.map((player) => createRallyHud(player, course.checkpoints.length, best?.seconds));
  panels.append(...huds.map(({ panel }) => panel));
  const message = element('p', 'mode2__message', 'Setting up the tabletop…');
  message.setAttribute('role', 'status');
  const cue = element('p', 'mode2__start-cue mode2__rally-plate');
  cue.setAttribute('role', 'status');
  field.append(panels, message, cue);
  view.append(header, garage.garage);
  root.replaceChildren(view);
  garage.heading.focus({ preventScroll: true });
  let disposePreviews: (() => void) | undefined = mountGaragePreviews(garage.previews);
  function releasePreviews(): void {
    disposePreviews?.();
    disposePreviews = undefined;
  }

  let scene: THREE.Scene | undefined;
  const cars: THREE.Group[] = [];
  const cameras: THREE.PerspectiveCamera[] = [];
  const paneEffects: ReturnType<typeof createPostProcessing>[] = [];
  const pressed = new Set<string>();
  let renderer: THREE.WebGLRenderer | undefined;
  let graphicStyle: GraphicStyle | undefined;
  let scenery: RaceScenery | undefined;
  let tyreEffects: ReturnType<typeof createTyreEffects> | undefined;
  let buildings: readonly RaceBuildingOccluder[] = [];
  let raf = 0;
  let lastTime = 0;
  let disposed = false;
  let scheme: ControlScheme = 'keyboard';
  let tilt: ReturnType<typeof createTilt> | undefined;
  let mobile: ReturnType<typeof createMobileControls> | undefined;
  let results: ReturnType<typeof createRaceResults> | undefined;
  let tuningPanel: ReturnType<typeof import('./tuningPanel.js').createTuningPanel> | undefined;
  let settleReady: (value: boolean) => void = () => {};
  const nextReady = () => new Promise<boolean>((resolve) => { settleReady = resolve; });
  let ready = nextReady();

  const clearInput = () => {
    pressed.clear();
    mobile?.clear();
  };
  function onKeyDown(event: KeyboardEvent): void {
    const phase = view.dataset.mode2State;
    if (mobile || !keyCodes.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (phase === 'garage' || phase === 'finished') {
      // Remember throttle across screen changes without interfering with native UI keys.
      if (throttleCodes.has(event.code) && !event.repeat) pressed.add(event.code);
      return;
    }
    if (phase !== 'loading' && phase !== 'prestart' && phase !== 'playing') return;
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
    if (mobile) {
      const input = mobile.read();
      return tilt ? { ...input, steer: tilt.read() } : input;
    }
    const [forward, back, left, right] = CONTROLS[player].keys;
    return {
      accelerate: pressed.has(forward), brake: pressed.has(back),
      left: pressed.has(left), right: pressed.has(right),
      handbrake: CONTROLS[player].brakeKeys.some((key) => pressed.has(key)),
    };
  }

  const groundCars: ReturnType<typeof createCarGrounding>[] = [];
  let lastSize = '';
  const bufferSize = new THREE.Vector2();
  const paneBounds = new THREE.Vector4();
  const viewPoint = new THREE.Vector3();
  function isTiltPreview(): boolean {
    return Boolean(tilt) && view.dataset.mode2State === 'prestart' && race.prestartRemainingSeconds > 0;
  }

  function getViewPose(player: PlayerIndex): FollowCameraPose {
    const car = race.cars[player]!;
    const pose = getRaceCameraPose(cameraStates[player]!, car,
      course.heightProfile.terrainOffset, course.heightProfile.offset);
    if (!isTiltPreview()) return pose;
    const { heading, x, y, z } = car;
    const forwardX = Math.sin(heading);
    const forwardZ = -Math.cos(heading);
    return {
      position: { x: x + forwardX * 0.35 - forwardZ * 0.55, y: y + 0.22, z: z + forwardZ * 0.35 + forwardX * 0.55 },
      target: { x, y: y + 0.20, z },
      fov: pose.fov,
    };
  }

  function render(resizeOnly = false): void {
    const drawRenderer = renderer;
    const drawScenery = scenery;
    const drawScene = scene;
    if (!drawRenderer || !drawScenery || !drawScene) return;
    const width = Math.max(2, field.clientWidth);
    const height = Math.max(2, field.clientHeight);
    const stacked = !solo && (splitOverride === 'stacked' || (splitOverride !== 'side-by-side' && width < 720));
    const split = Math.floor((stacked ? height : width) / 2);
    const size = `${width},${height}`;
    if (resizeOnly && lastSize === size) return;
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
    if (tilt && isTiltPreview()) {
      const car = race.cars[0];
      updateCarMotion(cars[0]!, car, { ...car, steeringLevel: tilt.read() }, 0);
    }
    for (const player of players) {
      const car = race.cars[player]!;
      groundCars[player]!(car);
    }
    for (const player of players) {
      const left = !solo && !stacked && player === 1 ? splitX : 0;
      const bottom = stacked && player === 0 ? bufferHeight - splitY : 0;
      const w = solo || stacked ? bufferWidth : player === 0 ? splitX : bufferWidth - splitX;
      const h = !stacked ? bufferHeight : player === 0 ? splitY : bufferHeight - splitY;
      const camera = cameras[player]!;
      const car = race.cars[player]!;
      const cameraState = cameraStates[player]!;
      const pose = getViewPose(player);
      const aspect = w / h;
      if (camera.aspect !== aspect || camera.fov !== pose.fov) {
        camera.aspect = aspect;
        camera.fov = pose.fov;
        camera.updateProjectionMatrix();
      }
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      camera.updateMatrixWorld();
      const carDepth = -viewPoint.set(car.x, car.y, car.z).applyMatrix4(camera.matrixWorldInverse).z;
      const atmosphere = chaseAtmosphere(carDepth, defaultGraphicPreset.skyHorizon, course.city.cellSize);
      // Three.js rounds after scaling the setters by DPR, but floors on render-target
      // restore. Encode inside the shared [pixel, pixel + 0.5) range to avoid undershoot.
      paneBounds.set(left, bottom, w, h).addScalar(0.25).divideScalar(dpr);
      drawRenderer.setViewport(paneBounds);
      drawRenderer.setScissor(paneBounds);
      // Outline widths are in logical pixels (like Stage and Lookdev), not framebuffer pixels.
      graphicStyle?.setViewportSize(w / dpr, h / dpr);
      drawWithRaceBuildingCutaways(buildings, camera, cars[player]!, () => {
        paneEffects[player]!.render(drawScene, camera, atmosphere);
      });
      const hud = huds[player]!;
      hud.updateProgress(car.checkpointsCleared);
      // Use a horizontal bearing, independent of pitch, projection, and scene occlusion.
      if (view.dataset.mode2State !== 'finished') {
        const nextCheckpoint = course.checkpoints[car.checkpointsCleared];
        const target = nextCheckpoint ?? course.start;
        const dx = target.x * course.city.cellSize - car.x;
        const dz = target.z * course.city.cellSize - car.z;
        hud.aim(shortestAngleDelta(cameraState.yaw, Math.atan2(dx, -dz)));
        const targetEntry = nextCheckpoint
          ? drawScenery.checkpoints.get(car.checkpointsCleared + 1)
          : drawScenery.startFinish;
        const anchorX = targetEntry?.deckAnchor.x ?? target.x * course.city.cellSize;
        const anchorZ = targetEntry?.deckAnchor.z ?? target.z * course.city.cellSize;
        const anchorY = targetEntry?.deckAnchor.y ?? course.heightProfile.offset(anchorX, anchorZ);
        const distance = Math.round(metres(Math.hypot(anchorX - car.x, anchorY - car.y, anchorZ - car.z)));
        viewPoint.set(anchorX, anchorY, anchorZ).applyMatrix4(camera.matrixWorldInverse);
        const inFront = viewPoint.z < -camera.near;
        viewPoint.applyMatrix4(camera.projectionMatrix);
        const paneWidth = w / dpr;
        const paneHeight = h / dpr;
        hud.updateMarker(inFront && viewPoint.z <= 1 ? {
          x: (viewPoint.x * 0.5 + 0.5) * paneWidth,
          y: (-viewPoint.y * 0.5 + 0.5) * paneHeight,
          paneWidth,
          paneHeight,
          label: nextCheckpoint ? String(car.checkpointsCleared + 1).padStart(2, '0') : 'FINISH',
          distance,
          isFinish: !nextCheckpoint,
        } : null);
      } else {
        hud.updateMarker(null);
      }
    }
    if (solo) huds[0]!.updateTime(race.finishSeconds ?? race.elapsedSeconds);
  }

  function updateCue(): void {
    const current = getRaceStartCue(race);
    const text = current === null ? '' : String(current);
    if (cue.textContent !== text) {
      cue.textContent = text;
      cue.classList.toggle('mode2__start-cue--go', current === 'GO!');
    }
  }

  function finishRace(seconds: number): void {
    view.dataset.mode2State = 'finished';
    audio.stopEngines();
    releaseControls();
    field.tabIndex = -1;
    if (tuningPanel) tuningPanel.panel.hidden = true;
    for (const code of pressed) if (!throttleCodes.has(code)) pressed.delete(code);
    leave.classList.remove('mode2__race-leave');
    leave.classList.add('mode2__results-action');
    leave.textContent = exitLabel;
    const newBest = best?.complete(seconds) ?? false;
    for (const hud of huds) hud.finish(best?.seconds);
    results = createRaceResults(race.winner === null
      ? { seconds, bestSeconds: best?.seconds ?? null, newBest }
      : { seconds, winner: race.winner, cleared: [race.cars[0].checkpointsCleared, race.cars[1]!.checkpointsCleared],
        total: course.checkpoints.length }, leave);
    results.rematch.addEventListener('click', rematch, { once: true });
    results.garage.addEventListener('click', returnToGarage, { once: true });
    field.append(results.overlay);
    results.heading.focus({ preventScroll: true });
  }

  function tick(): void {
    if (disposed) return;
    // Pass the full frame interval through; the domain splits countdown and active time.
    const time = performance.now();
    const elapsed = (time - lastTime) / 1000;
    lastTime = time;
    if (elapsed > 0) {
      const previousRace = race;
      const activeElapsed = elapsed - previousRace.prestartRemainingSeconds;
      const cameraElapsed = Math.min(activeElapsed, MAX_FRAME_SECONDS);
      const inputs = players.map(readInput);
      race = stepRace(course, previousRace, inputs, elapsed, tuningPanel?.tuning);
      audio.updateEngines(race.cars, inputs.map((input) => input.accelerate), race.prestartRemainingSeconds > 0);
      if (tilt && previousRace.prestartRemainingSeconds > 0 && race.prestartRemainingSeconds === 0) {
        const gridCar = previousRace.cars[0];
        updateCarMotion(cars[0]!, gridCar, gridCar, 0);
      }
      if (cameraElapsed > 0) {
        // The finishing tick clears the remainder, so recover its unused time from the race clock.
        const unusedElapsed = race.finishSeconds === null
          ? race.stepRemainderSeconds
          : previousRace.elapsedSeconds + activeElapsed - race.finishSeconds;
        const simulatedElapsed = race.cars === previousRace.cars
          ? 0
          : cameraElapsed + previousRace.stepRemainderSeconds - unusedElapsed;
        if (simulatedElapsed > 0) {
          for (const player of players) {
            updateCarMotion(cars[player]!, previousRace.cars[player]!, race.cars[player]!, simulatedElapsed);
          }
        }
        tyreEffects?.step(previousRace.cars, race.cars, cameraElapsed, simulatedElapsed);
        const first = stepFollowCamera(cameraStates[0], race.cars[0], cameraElapsed);
        cameraStates = race.cars[1] && cameraStates[1]
          ? [first, stepFollowCamera(cameraStates[1], race.cars[1], cameraElapsed)] : [first];
      }
    }
    updateCue();
    if (race.finishSeconds !== null) {
      finishRace(race.finishSeconds);
    } else {
      if (race.prestartRemainingSeconds === 0 && view.dataset.mode2State === 'prestart') view.dataset.mode2State = 'playing';
      raf = requestAnimationFrame(tick);
    }
    // The setup draw and resize observer keep a stationary grid framed.
    if (race.prestartRemainingSeconds === 0 || isTiltPreview()) render();
  }

  const resize = new ResizeObserver(() => render(true));
  function releaseControls(): void {
    mobile?.dispose();
    mobile = undefined;
    tilt?.dispose();
    tilt = undefined;
  }

  function releaseRendering(): void {
    cancelAnimationFrame(raf);
    audio.stopEngines();
    resize.disconnect();
    tyreEffects?.dispose();
    tyreEffects = undefined;
    if (scene) {
      disposeObject3DResources([scene]);
      scene.clear();
      scene = undefined;
    }
    graphicStyle?.dispose();
    graphicStyle = undefined;
    scenery = undefined;
    buildings = [];
    cars.length = 0;
    groundCars.length = 0;
    cameras.length = 0;
    for (const effects of paneEffects) effects.dispose();
    paneEffects.length = 0;
    lastSize = '';
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = undefined;
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    settleReady(false);
    releasePreviews();
    releaseRendering();
    releaseControls();
    clearInput();
    audio.dispose();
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

  view.addEventListener('keydown', guardRepeatedActivation, { capture: true });
  garage.start.addEventListener('click', () => { void startRace(); });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', clearInput);

  function showRaceLeave(): void {
    leave.classList.remove('mode2__garage-plate', 'mode2__results-action');
    leave.classList.add('mode2__race-leave', 'mode2__rally-plate');
    leave.textContent = 'Leave race';
    field.append(leave, audio.button);
  }

  function beginCountdown(): void {
    view.dataset.mode2State = 'prestart';
    if (tuningPanel) tuningPanel.panel.hidden = false;
    message.hidden = true;
    for (const hud of huds) hud.reset(best?.seconds);
    // Redraw after hud.reset so the grid marker stays visible throughout countdown before ready resolves.
    render();
    audio.startEngines(players.map((player) => choices[player]!));
    updateCue();
    lastTime = performance.now();
    raf = requestAnimationFrame(tick);
    settleReady(true);
  }

  function startMotion(): Promise<boolean> | undefined {
    if (scheme !== 'tilt') return;
    tilt = createTilt();
    return tilt.start().catch(() => false);
  }

  function stageMobile(controlScheme: Exclude<ControlScheme, 'keyboard'>, fallback: boolean): void {
    const controls = createMobileControls(controlScheme, () => tilt?.recenter());
    mobile = controls;
    const buttons = controls.element.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    field.append(controls.element);
    view.dataset.mode2State = 'staging';
    message.hidden = true;
    for (const hud of huds) hud.reset(best?.seconds);
    const landscape = window.matchMedia('(orientation: landscape)');
    const preparation = fallback ? 'Motion input unavailable. Using Touch.' : tilt ? 'Hold your device comfortably.' : '';
    const preparationMs = fallback ? 1500 : tilt ? 1000 : 0;
    let preparationStart: number | undefined;

    function stageFrame(now: number): void {
      if (disposed) return;
      if (!landscape.matches || document.hidden) {
        preparationStart = undefined;
        controls.status('Rotate your device to landscape.');
      } else {
        preparationStart ??= now;
        if (now - preparationStart >= preparationMs) {
          tilt?.recenter();
          controls.status('');
          for (const button of buttons) button.disabled = false;
          try {
            beginCountdown();
          } catch (error) {
            failSetup(error);
          }
          return;
        }
        controls.status(preparation);
      }
      raf = requestAnimationFrame(stageFrame);
    }

    stageFrame(performance.now());
  }

  function beginRace(fallback: boolean): void {
    if (fallback) {
      tilt?.dispose();
      tilt = undefined;
      scheme = 'touch';
    }
    if (scheme === 'keyboard') beginCountdown();
    else stageMobile(scheme, fallback);
  }

  function failSetup(error: unknown): void {
    releaseControls();
    releaseRendering();
    view.dataset.mode2State = 'error';
    message.hidden = false;
    message.setAttribute('role', 'alert');
    message.textContent = error instanceof Error ? error.message : 'Could not render the race.';
    settleReady(false);
  }

  async function rematch(): Promise<void> {
    if (disposed || view.dataset.mode2State !== 'finished') return;
    view.dataset.mode2State = 'loading';
    // The existing street, renderer and car models already represent these exact choices.
    race = createRaceState(course, choices);
    cameraStates = initialCameras(race);
    for (const car of cars) resetCarMotion(car);
    tyreEffects?.reset();
    showRaceLeave();
    results?.overlay.remove();
    results = undefined;
    field.tabIndex = 0;
    field.focus({ preventScroll: true });
    if (scheme === 'keyboard') {
      beginCountdown();
      return;
    }
    try {
      const motionReady = startMotion();
      message.textContent = 'Setting up the tabletop…';
      message.hidden = false;
      render();
      const fallback = motionReady !== undefined && !(await motionReady);
      if (!disposed) beginRace(fallback);
    } catch (error) {
      if (!disposed) failSetup(error);
    }
  }

  function returnToGarage(): void {
    if (disposed || view.dataset.mode2State !== 'finished') return;
    releaseControls();
    releaseRendering();
    canvas?.remove();
    canvas = undefined;
    results?.overlay.remove();
    results = undefined;
    ready = nextReady();
    view.dataset.mode2State = 'garage';
    view.removeAttribute('aria-label');
    leave.classList.remove('mode2__results-action', 'mode2__rally-plate');
    leave.classList.add('mode2__garage-plate');
    leave.textContent = 'Leave race';
    header.append(leave, audio.button);
    if (solo) garage.updateBest(bestText());
    // Reattach the same Garage (including caller-provided shell branding and selections).
    view.replaceChildren(header, garage.garage);
    disposePreviews = mountGaragePreviews(garage.previews);
    garage.heading.focus({ preventScroll: true });
  }

  async function startRace(): Promise<void> {
    if (disposed || view.dataset.mode2State !== 'garage') return;
    choices = garage.choices();
    scheme = solo ? garage.scheme() : 'keyboard';
    releasePreviews();
    view.dataset.mode2State = 'loading';
    view.setAttribute('aria-label', `${course.city.name} · ${solo ? 'Time Trial' : 'Split-screen race'}`);
    showRaceLeave();
    canvas = element('canvas', 'mode2__canvas');
    canvas.setAttribute('aria-label', solo ? 'Follow view of the tabletop race' : 'Two split-screen views of the tabletop race');
    field.prepend(canvas);
    message.hidden = false;
    message.textContent = 'Setting up the tabletop…';
    view.replaceChildren(field);
    field.tabIndex = 0;
    field.focus({ preventScroll: true });
    try {
      // Call the permission API in the click's call stack, before any setup awaits.
      const motionReady = startMotion();
      if (enableTuning && !tuningPanel) {
        const { createTuningPanel } = await import('./tuningPanel.js');
        if (disposed) return;
        tuningPanel = createTuningPanel(() => field.focus({ preventScroll: true }), choices[0]);
        tuningPanel.panel.hidden = true;
        field.append(tuningPanel.panel);
      }
      race = createRaceState(course, choices);
      cameraStates = initialCameras(race);
      // Scene-keyed style and marker caches belong to this Garage launch only.
      const launchScene = new THREE.Scene();
      scene = launchScene;
      graphicStyle = createGraphicStyle();
      for (const player of players) {
        const id = choices[player]!;
        const car = createCarModel(CAR_PAINTS[id][player].color, id);
        resetCarMotion(car);
        const legacyInk = car.getObjectsByProperty('name', 'ink-creases');
        disposeObject3DResources(legacyInk);
        for (const line of legacyInk) line.removeFromParent();
        const bounds = new THREE.Box3().setFromObject(car);
        graphicStyle.style(car, 'hero');
        const shadow = createCarContactShadow(bounds);
        shadow.frustumCulled = false; // Its vertices follow the ground underneath the current car position.
        groundCars.push(createCarGrounding(car, shadow, course.heightProfile.offset));
        car.add(createCarGlowRig(bounds, { tailHalos: false }));
        cars.push(car);
        launchScene.add(car, shadow);
        cameras.push(new THREE.PerspectiveCamera(CAMERA_CLOSE_FOV, 1, 0.1, 80));
      }
      renderer = new THREE.WebGLRenderer({ canvas, antialias: shouldEnableWebGlAntialias() });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      graphicStyle.configureRenderer(renderer);
      for (const _ of players) paneEffects.push(createPostProcessing(renderer));
      scenery = populateRaceScenery(launchScene, course, graphicStyle);
      tyreEffects = createTyreEffects(launchScene, cars, course.sampleGround, course.heightProfile.offset);
      const isAbandoned = () => disposed || scene !== launchScene;
      const loadedBuildings = await loadRaceBlocks(launchScene, course,
        options.assetBaseUrl ?? import.meta.env.BASE_URL, isAbandoned, graphicStyle);
      if (isAbandoned()) return;
      buildings = loadedBuildings;
      render();
      resize.observe(field);
      const fallback = motionReady !== undefined && !(await motionReady);
      if (isAbandoned()) return;
      // Submit the first street frame during setup, before starting the cue clock.
      // Shader work for that draw must not spend any of the first displayed second.
      raf = requestAnimationFrame(() => {
        if (isAbandoned()) return;
        try {
          beginRace(fallback);
        } catch (error) {
          failSetup(error);
        }
      });
    } catch (error) {
      if (disposed) return;
      failSetup(error);
    }
  }

  return {
    get ready() { return ready; },
    getRaceState: () => race,
    getCameraStates: () => [...cameraStates],
    getCameraPoses: () => {
      const first = getViewPose(0);
      return race.cars[1] ? [first, getViewPose(1)] : [first];
    },
    dispose,
  };
}
