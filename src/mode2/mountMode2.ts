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
import { DEFAULT_CAR, type CarId } from './cars.js';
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
  stepDriving,
  type DrivingCourse,
  type RaceCourse,
  type DriveInput,
  type PlayerIndex,
  type RaceState,
} from './race.js';
import { automaticControlScheme, createGarage, type CarChoices, type ControlScheme } from './garage.js';
import { mountGaragePreviews } from './garagePreview.js';
import { createMobileControls } from './mobileControls.js';
import {
  applyMarkerHudConfig,
  CONTROLS,
  createRallyHud,
  element,
  resolveMarkerHudConfig,
  type MarkerHudConfig,
  type MarkerProjection,
} from './rallyHud.js';
import { createRaceResults } from './raceResults.js';
import { createTilt } from './tilt.js';
import { createLocalBest, formatRaceTime, type BestStorage } from './timeTrial.js';
import { createTyreEffects } from './tyreEffects.js';
import { createRaceAudio } from '../audio/raceAudio.js';
import './mode2.css';

export type Mode2InspectView = 'chase' | 'near' | 'far' | 'side' | 'occluded';

export interface Mode2InspectTarget {
  readonly type: 'start-finish' | 'route-checkpoint' | 'repair-slot';
  /** 1-based index for route checkpoints or repair slots. */
  readonly index?: number;
}

export interface Mode2InspectTargetInfo extends Mode2InspectTarget {
  readonly label: string;
  readonly elevation?: number;
}

export interface Mode2InspectState {
  readonly active: boolean;
  readonly target: Mode2InspectTarget;
  readonly view: Mode2InspectView;
  readonly cueActive: boolean;
  readonly occluded: boolean;
  readonly availableTargets: readonly Mode2InspectTargetInfo[];
}

export interface Mode2InspectUpdate {
  readonly active?: boolean;
  readonly target?: Mode2InspectTarget;
  readonly view?: Mode2InspectView;
  readonly cueActive?: boolean;
}

export interface Mode2Options {
  readonly onLeave: () => void;
  readonly assetBaseUrl?: string;
  readonly mode?: 'time-trial' | 'split-screen';
  readonly storage?: BestStorage;
  readonly skipGarage?: boolean;
  readonly inspect?: boolean;
  readonly hudConfig?: Partial<MarkerHudConfig>;
}

type PlayerViews<T> = readonly [T, T?];

export interface Mode2Handle {
  /** Resolves at prestart (or false on cancellation/failure); renewed when Garage reopens. */
  readonly ready: Promise<boolean>;
  getRaceState(): RaceState;
  getCameraStates(): PlayerViews<FollowCameraState>;
  getCameraPoses(): PlayerViews<FollowCameraPose>;
  setHudConfig?(config: Partial<MarkerHudConfig> | null): void;
  getHudConfig?(): MarkerHudConfig;
  setInspect?(next: Mode2InspectUpdate): Mode2InspectState | null;
  getInspectState?(): Mode2InspectState | null;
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
  return mountDrivingSession(root, options, { course: prepareRaceCourse(city) });
}

export function mountDrivingSession(root: HTMLElement, options: Mode2Options,
  session: { course: RaceCourse } | { course: DrivingCourse; spawn: (car: CarId) => RaceState }): Mode2Handle {
  const { course } = session;
  const free = 'spawn' in session;
  const circuit = free ? undefined : session.course;
  const solo = free || options.mode === 'time-trial';
  const modeName = free ? 'Free Drive' : solo ? 'Time Trial' : 'Split-screen race';
  // The caller replaces this view marker after mounting Mode 2. Capture the origin once;
  // onLeave still owns reopening the correct screen and restoring its focus.
  const exitLabel = root.dataset.view === 'city-builder' ? 'Builder' : 'Menu';
  // Comparison override only; keep the responsive default when unspecified.
  const search = new URLSearchParams(window.location.search);
  const splitOverride = search.get('split');
  const enableTuning = !free && import.meta.env.DEV && search.has('tune');
  const players: readonly PlayerIndex[] = solo ? [0] : [0, 1];
  const defaults: CarChoices = solo ? [free && options.skipGarage ? 'rally' : DEFAULT_CAR] : [DEFAULT_CAR, DEFAULT_CAR];
  const keyCodes = new Set<string>(players.flatMap((player) => [...CONTROLS[player].keys, ...CONTROLS[player].brakeKeys]));
  const throttleCodes = new Set<string>(players.map((player) => CONTROLS[player].keys[0]));
  const best = solo && !free ? createLocalBest(course.city.id, options.storage) : undefined;
  const bestText = () => `Local best: ${best?.seconds != null ? formatRaceTime(best.seconds) : '—'}`;
  const garage = free && options.skipGarage ? undefined : createGarage(defaults, players.map((player) => CONTROLS[player].hint), {
    bestLabel: best ? bestText() : undefined,
    storage: options.storage,
    freeDrive: free,
  });
  let hudConfig: MarkerHudConfig = resolveMarkerHudConfig(options.hudConfig);
  let choices = defaults;
  const initialState = () => free ? session.spawn(choices[0]) : createRaceState(session.course, choices);
  let race = initialState();
  let cameraStates = initialCameras(race);
  const view = element('main', 'mode2');
  view.dataset.mode2State = options.skipGarage ? 'loading' : 'garage';
  if (options.skipGarage || options.inspect) view.dataset.cityName = course.city.name;
  const header = element('header', 'mode2__header');
  const title = element('div', 'mode2__title');
  title.append(
    element('p', 'mode2__eyebrow', `Paper Cars · ${modeName}`),
    element('h1', 'mode2__city', course.city.name),
  );
  const leave = element('button', 'mode2__leave mode2__garage-plate', free ? 'Cancel' : 'Leave race');
  leave.type = 'button';
  // Music plays from the Garage on; engines join at the countdown.
  const audio = createRaceAudio(options.storage);
  // Leave stays first in tab order; the header shows Sound before it.
  header.append(title, leave, audio.button);

  const field = element('div', `mode2__field${solo ? ' mode2__field--solo' : ''}`);
  field.tabIndex = 0;
  field.setAttribute('aria-label', free ? 'Driving controls' : 'Race controls');
  field.setAttribute('role', 'group');
  let canvas: HTMLCanvasElement | undefined;
  const panels = element('div', 'mode2__panels');
  const huds = players.map((player) => {
    const hud = createRallyHud(player, circuit?.checkpoints.length ?? 0, best?.seconds, free);
    applyMarkerHudConfig(hud.panel, hudConfig);
    return hud;
  });
  panels.append(...huds.map(({ panel }) => panel));
  const message = element('p', 'mode2__message', 'Setting up the tabletop…');
  message.setAttribute('role', 'status');
  const cue = element('p', 'mode2__start-cue mode2__rally-plate');
  cue.setAttribute('role', 'status');
  field.append(panels, message);
  if (!free) field.append(cue);
  if (options.skipGarage || !garage) {
    view.append(field);
  } else {
    view.append(header, garage.garage);
  }
  root.replaceChildren(view);
  if (!options.skipGarage) garage?.heading.focus({ preventScroll: true });
  let disposePreviews: (() => void) | undefined = options.skipGarage || !garage
    ? undefined
    : mountGaragePreviews(garage.previews);
  function releasePreviews(): void {
    disposePreviews?.();
    disposePreviews = undefined;
  }

  let scene: THREE.Scene | undefined;
  const cars: THREE.Group[] = [];
  const carShadows: THREE.Object3D[] = [];
  const cameras: THREE.PerspectiveCamera[] = [];
  const paneEffects: ReturnType<typeof createPostProcessing>[] = [];
  const pressed = new Set<string>();
  let renderer: THREE.WebGLRenderer | undefined;
  let graphicStyle: GraphicStyle | undefined;
  let scenery: RaceScenery | undefined;
  let tyreEffects: ReturnType<typeof createTyreEffects> | undefined;
  let buildings: readonly RaceBuildingOccluder[] = [];
  let buildingsLoaded = false;
  let repairObjects: THREE.Object3D[] = [];
  let inspectActive = false;
  let inspectTarget: Mode2InspectTarget = { type: 'route-checkpoint', index: 1 };
  let inspectView: Mode2InspectView = 'chase';
  let inspectCueActive = true;
  let inspectOccluded = false;
  let inspectTargets: Mode2InspectTargetInfo[] = [];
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
      if (!free && throttleCodes.has(event.code) && !event.repeat) pressed.add(event.code);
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

  function projectMarkerToHud(
    anchor: { x: number; y: number; z: number },
    measureFrom: { x: number; y: number; z: number },
    camera: THREE.PerspectiveCamera,
    paneWidth: number,
    paneHeight: number,
    label: string,
    isFinish: boolean,
  ): MarkerProjection | null {
    viewPoint.set(anchor.x, anchor.y, anchor.z).applyMatrix4(camera.matrixWorldInverse);
    const inFront = viewPoint.z < -camera.near;
    viewPoint.applyMatrix4(camera.projectionMatrix);
    if (!inFront || viewPoint.z > 1) return null;
    return {
      x: (viewPoint.x * 0.5 + 0.5) * paneWidth,
      y: (-viewPoint.y * 0.5 + 0.5) * paneHeight,
      paneWidth,
      paneHeight,
      label,
      distance: Math.round(metres(Math.hypot(
        anchor.x - measureFrom.x,
        anchor.y - measureFrom.y,
        anchor.z - measureFrom.z,
      ))),
      isFinish,
    };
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

  function sameInspectTarget(a: Mode2InspectTarget, b: Mode2InspectTarget): boolean {
    return a.type === b.type && (a.index ?? 0) === (b.index ?? 0);
  }

  function resolveInspectObject(target: Mode2InspectTarget): {
    object: THREE.Object3D;
    anchor: { x: number; y: number; z: number };
    label: string;
    isFinish: boolean;
  } | null {
    const drawScenery = scenery;
    if (!drawScenery) return null;
    if (target.type === 'start-finish' && drawScenery.startFinish) {
      return {
        object: drawScenery.startFinish.object,
        anchor: drawScenery.startFinish.deckAnchor,
        label: 'FINISH',
        isFinish: true,
      };
    }
    if (target.type === 'route-checkpoint') {
      const index = target.index ?? 1;
      const entry = drawScenery.checkpoints.get(index);
      if (entry) {
        return {
          object: entry.object,
          anchor: entry.deckAnchor,
          label: String(index).padStart(2, '0'),
          isFinish: false,
        };
      }
    }
    if (target.type === 'repair-slot') {
      const index = (target.index ?? 1) - 1;
      const object = repairObjects[index];
      if (object) {
        return {
          object,
          anchor: { x: object.position.x, y: object.position.y, z: object.position.z },
          label: 'REPAIR',
          isFinish: false,
        };
      }
    }
    return null;
  }

  function buildInspectTargets(): Mode2InspectTargetInfo[] {
    const list: Mode2InspectTargetInfo[] = [];
    if (scenery?.startFinish) {
      const elevation = scenery.startFinish.marker.elevation;
      list.push({ type: 'start-finish', label: 'Start / Finish', ...(elevation !== undefined ? { elevation } : {}) });
    }
    const checkpoints = [...(scenery?.checkpoints.entries() ?? [])].sort(([a], [b]) => a - b);
    const cellCounts = new Map<string, number>();
    for (const [, entry] of checkpoints) {
      const key = `${entry.marker.x},${entry.marker.z}`;
      cellCounts.set(key, (cellCounts.get(key) ?? 0) + 1);
    }
    for (const [order, entry] of checkpoints) {
      const key = `${entry.marker.x},${entry.marker.z}`;
      const stacked = (cellCounts.get(key) ?? 0) > 1;
      const elevation = entry.marker.elevation ?? entry.object.userData?.elevation;
      const suffix = stacked && typeof elevation === 'number' ? ` · e${elevation}` : '';
      list.push({
        type: 'route-checkpoint',
        index: order,
        label: `CP ${String(order).padStart(2, '0')}${suffix}`,
        ...(typeof elevation === 'number' ? { elevation } : {}),
      });
    }
    repairObjects.forEach((object, idx) => {
      const elevation = object.userData?.elevation;
      list.push({
        type: 'repair-slot',
        index: idx + 1,
        label: repairObjects.length > 1 ? `Repair ${idx + 1}` : 'Repair',
        ...(typeof elevation === 'number' ? { elevation } : {}),
      });
    });
    return list;
  }

  function chooseDefaultInspectTarget(targets: readonly Mode2InspectTargetInfo[]): Mode2InspectTarget {
    const checkpoints = [...(scenery?.checkpoints.entries() ?? [])].sort(([a], [b]) => a - b);
    const seenCells = new Map<string, number>();
    for (const [order, entry] of checkpoints) {
      const key = `${entry.marker.x},${entry.marker.z}`;
      if (seenCells.has(key)) {
        const firstOrder = seenCells.get(key)!;
        const firstElev = Number(scenery?.checkpoints.get(firstOrder)?.marker.elevation ?? 0);
        const curElev = Number(entry.marker.elevation ?? 0);
        return { type: 'route-checkpoint', index: curElev >= firstElev ? order : firstOrder };
      }
      seenCells.set(key, order);
    }
    const first = targets.find((t) => t.type === 'route-checkpoint') ?? targets[0];
    return first ? { type: first.type, ...(first.index !== undefined ? { index: first.index } : {}) }
      : { type: 'start-finish' };
  }

  function isOpaqueMeshHit(hit: THREE.Intersection): boolean {
    if (!(hit.object instanceof THREE.Mesh)) return false;
    const materials: THREE.Material | THREE.Material[] = hit.object.material;
    const mat = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] : materials;
    return !!mat?.visible && mat.depthWrite && mat.depthTest && mat.colorWrite;
  }

  function computeOccludedPose(
    anchor: { x: number; y: number; z: number },
    isFinish: boolean,
  ): FollowCameraPose | null {
    if (!buildings.length) return null;
    const aimY = anchor.y + (isFinish ? 0.18 : 0.08);
    const targetVec = new THREE.Vector3(anchor.x, aimY, anchor.z);
    const boxCenter = new THREE.Vector3();
    const boxSize = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const dir = new THREE.Vector3();
    const hits: THREE.Intersection[] = [];
    let bestPose: FollowCameraPose | null = null;
    let bestScore = Infinity;

    for (const occluder of buildings) {
      occluder.bounds.getCenter(boxCenter);
      occluder.bounds.getSize(boxSize);
      const dx = boxCenter.x - anchor.x;
      const dz = boxCenter.z - anchor.z;
      const bDist = Math.hypot(dx, dz);
      if (bDist < 0.35 || bDist > 9 || boxSize.y < 0.2) continue;
      const ux = dx / bDist;
      const uz = dz / bDist;
      const halfSpan = 0.5 * (Math.abs(ux) * boxSize.x + Math.abs(uz) * boxSize.z);
      const eyeHeights = [
        Math.max(anchor.y + 0.14, Math.min(occluder.bounds.max.y - 0.06, boxCenter.y)),
        Math.max(anchor.y + 0.18, occluder.bounds.min.y + 0.22),
      ];
      for (const extra of [0.85, 1.35, 1.95]) {
        const camDist = bDist + halfSpan + extra;
        const cx = anchor.x + ux * camDist;
        const cz = anchor.z + uz * camDist;
        for (const cy of eyeHeights) {
          const camPos = new THREE.Vector3(cx, cy, cz);
          const distToTarget = camPos.distanceTo(targetVec);
          if (distToTarget < 0.6) continue;
          dir.subVectors(targetVec, camPos).normalize();
          raycaster.set(camPos, dir);
          raycaster.near = 0.05;
          raycaster.far = distToTarget - 0.05;
          hits.length = 0;
          raycaster.intersectObjects([...occluder.surfaces], false, hits);
          if (!hits.some((hit) => hit.distance < raycaster.far && isOpaqueMeshHit(hit))) continue;
          const score = Math.abs(bDist - 3.2) + extra * 0.4;
          if (score < bestScore) {
            bestScore = score;
            bestPose = {
              position: { x: cx, y: cy, z: cz },
              target: { x: anchor.x, y: aimY, z: anchor.z },
              fov: CAMERA_CLOSE_FOV,
            };
          }
        }
      }
    }
    return bestPose;
  }

  function getInspectPose(target: Mode2InspectTarget, mode: Mode2InspectView): {
    pose: FollowCameraPose;
    occluded: boolean;
    carPose: { x: number; y: number; z: number; yaw: number } | null;
    measureFrom: { x: number; y: number; z: number };
  } | null {
    const resolved = resolveInspectObject(target);
    if (!resolved) return null;
    const { anchor, object, isFinish } = resolved;
    const baseYaw = object.rotation.y;
    let fx = Math.sin(baseYaw);
    let fz = -Math.cos(baseYaw);
    const refPoint = target.type === 'start-finish' ? circuit?.checkpoints[0] : circuit?.start;
    if (refPoint) {
      const refX = refPoint.x * course.city.cellSize;
      const refZ = refPoint.z * course.city.cellSize;
      const dirX = target.type === 'start-finish' ? refX - anchor.x : anchor.x - refX;
      const dirZ = target.type === 'start-finish' ? refZ - anchor.z : anchor.z - refZ;
      if (dirX * fx + dirZ * fz < 0) {
        fx = -fx;
        fz = -fz;
      }
    }
    const rx = -fz;
    const rz = fx;
    const approachYaw = Math.atan2(fx, -fz);
    const aimY = anchor.y + (isFinish ? 0.18 : 0.08);
    // Measure from the target's Chase car origin in every Inspect view, even when the car is hidden.
    const carX = anchor.x - fx * 0.72;
    const carZ = anchor.z - fz * 0.72;
    const carY = course.heightProfile.offset(carX, carZ, anchor.y);
    const measureFrom = { x: carX, y: carY, z: carZ };
    if (mode === 'occluded') {
      const occludedPose = computeOccludedPose(anchor, isFinish);
      if (occludedPose) return { pose: occludedPose, occluded: true, carPose: null, measureFrom };
    }
    if (mode === 'near') {
      return {
        pose: {
          position: { x: anchor.x - fx * 0.85, y: anchor.y + (isFinish ? 0.34 : 0.24), z: anchor.z - fz * 0.85 },
          target: { x: anchor.x, y: aimY, z: anchor.z },
          fov: 45,
        },
        occluded: false,
        carPose: null,
        measureFrom,
      };
    }
    if (mode === 'far' || mode === 'occluded') {
      return {
        pose: {
          position: { x: anchor.x - fx * 3.1, y: anchor.y + 0.62, z: anchor.z - fz * 3.1 },
          target: { x: anchor.x, y: aimY, z: anchor.z },
          fov: CAMERA_CLOSE_FOV,
        },
        occluded: false,
        carPose: null,
        measureFrom,
      };
    }
    if (mode === 'side') {
      return {
        pose: {
          position: {
            x: anchor.x + rx * 1.45 - fx * 0.32,
            y: anchor.y + (isFinish ? 0.38 : 0.28),
            z: anchor.z + rz * 1.45 - fz * 0.32,
          },
          target: { x: anchor.x, y: aimY, z: anchor.z },
          fov: 46,
        },
        occluded: false,
        carPose: null,
        measureFrom,
      };
    }
    return {
      pose: {
        position: { x: anchor.x - fx * 1.42, y: Math.max(anchor.y, carY) + 0.266, z: anchor.z - fz * 1.42 },
        target: { x: anchor.x, y: aimY, z: anchor.z },
        fov: CAMERA_CLOSE_FOV,
      },
      occluded: false,
      carPose: { x: carX, y: carY, z: carZ, yaw: approachYaw },
      measureFrom,
    };
  }

  function snapshotInspectState(): Mode2InspectState | null {
    if (!solo || !scenery || !renderer || !buildingsLoaded) return null;
    return {
      active: inspectActive,
      target: { ...inspectTarget },
      view: inspectView,
      cueActive: inspectTarget.type !== 'repair-slot' && inspectCueActive,
      occluded: inspectOccluded,
      availableTargets: inspectTargets.map((item) => ({ ...item })),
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
    if (inspectActive && solo) {
      const camera = cameras[0]!;
      const resolved = resolveInspectObject(inspectTarget);
      const framed = getInspectPose(inspectTarget, inspectView);
      const hud = huds[0]!;
      if (resolved && framed) {
        inspectOccluded = framed.occluded;
        view.dataset.inspectView = inspectView;
        view.dataset.inspectOccluded = String(framed.occluded);
        view.dataset.inspectTarget = inspectTarget.type === 'start-finish'
          ? 'start-finish'
          : `${inspectTarget.type}-${inspectTarget.index ?? 1}`;
        const carModel = cars[0]!;
        const shadow = carShadows[0];
        if (framed.carPose) {
          carModel.visible = true;
          if (shadow) shadow.visible = true;
          groundCars[0]!({
            ...race.cars[0],
            x: framed.carPose.x,
            y: framed.carPose.y,
            z: framed.carPose.z,
            heading: framed.carPose.yaw,
            grounded: true,
            pitch: 0,
            roll: 0,
            compression: 0,
          });
        } else {
          carModel.visible = false;
          if (shadow) shadow.visible = false;
        }
        const aspect = bufferWidth / bufferHeight;
        if (camera.aspect !== aspect || camera.fov !== framed.pose.fov) {
          camera.aspect = aspect;
          camera.fov = framed.pose.fov;
          camera.updateProjectionMatrix();
        }
        camera.position.set(framed.pose.position.x, framed.pose.position.y, framed.pose.position.z);
        camera.lookAt(framed.pose.target.x, framed.pose.target.y, framed.pose.target.z);
        camera.updateMatrixWorld();
        const targetDepth = -viewPoint
          .set(resolved.anchor.x, resolved.anchor.y, resolved.anchor.z)
          .applyMatrix4(camera.matrixWorldInverse).z;
        const atmosphere = chaseAtmosphere(Math.max(0.5, targetDepth), defaultGraphicPreset.skyHorizon, course.city.cellSize);
        paneBounds.set(0, 0, bufferWidth, bufferHeight).addScalar(0.25).divideScalar(dpr);
        drawRenderer.setViewport(paneBounds);
        drawRenderer.setScissor(paneBounds);
        graphicStyle?.setViewportSize(bufferWidth / dpr, bufferHeight / dpr);
        drawWithRaceBuildingCutaways(buildings, camera, carModel, () => {
          paneEffects[0]!.render(drawScene, camera, atmosphere);
        });
        if (inspectCueActive && inspectTarget.type !== 'repair-slot') {
          hud.updateMarker(projectMarkerToHud(
            resolved.anchor,
            framed.measureFrom,
            camera,
            bufferWidth / dpr,
            bufferHeight / dpr,
            resolved.label,
            resolved.isFinish,
          ));
        } else {
          hud.updateMarker(null);
        }
      }
      return;
    }
    for (const player of players) {
      const car = race.cars[player]!;
      cars[player]!.visible = true;
      const shadow = carShadows[player];
      if (shadow) shadow.visible = true;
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
      hud.updateSpeed(car.velocityX, car.velocityZ);
      if (!circuit) continue;
      hud.updateProgress(car.checkpointsCleared);
      // Use a horizontal bearing, independent of pitch, projection, and scene occlusion.
      if (view.dataset.mode2State !== 'finished') {
        const nextCheckpoint = circuit.checkpoints[car.checkpointsCleared];
        const target = nextCheckpoint ?? circuit.start;
        const dx = target.x * course.city.cellSize - car.x;
        const dz = target.z * course.city.cellSize - car.z;
        hud.aim(shortestAngleDelta(cameraState.yaw, Math.atan2(dx, -dz)));
        const targetEntry = nextCheckpoint
          ? drawScenery.checkpoints.get(car.checkpointsCleared + 1)
          : drawScenery.startFinish;
        const anchorX = targetEntry?.deckAnchor.x ?? target.x * course.city.cellSize;
        const anchorZ = targetEntry?.deckAnchor.z ?? target.z * course.city.cellSize;
        const anchorY = targetEntry?.deckAnchor.y ?? course.heightProfile.offset(anchorX, anchorZ);
        hud.updateMarker(projectMarkerToHud(
          { x: anchorX, y: anchorY, z: anchorZ },
          car,
          camera,
          w / dpr,
          h / dpr,
          nextCheckpoint ? String(car.checkpointsCleared + 1).padStart(2, '0') : 'FINISH',
          !nextCheckpoint,
        ));
      } else {
        hud.updateMarker(null);
      }
    }
    if (solo && !free) huds[0]!.updateTime(race.finishSeconds ?? race.elapsedSeconds);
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
        total: circuit?.checkpoints.length ?? 0 }, leave);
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
      race = circuit
        ? stepRace(circuit, previousRace, inputs, elapsed, tuningPanel?.tuning)
        : stepDriving(course, previousRace, inputs, elapsed);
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
    if (!free) updateCue();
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
    buildingsLoaded = false;
    repairObjects = [];
    inspectTargets = [];
    cars.length = 0;
    carShadows.length = 0;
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
    if (disposed) return;
    dispose();
    options.onLeave();
  }, { once: true });

  view.addEventListener('keydown', guardRepeatedActivation, { capture: true });
  garage?.start.addEventListener('click', () => { void startRace(); });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', clearInput);

  function showRaceLeave(): void {
    leave.classList.remove('mode2__garage-plate', 'mode2__results-action');
    leave.classList.add('mode2__race-leave', 'mode2__rally-plate');
    leave.textContent = free ? 'Leave Free Drive' : 'Leave race';
    field.append(leave, audio.button);
  }

  function beginDriving(): void {
    view.dataset.mode2State = free ? 'playing' : 'prestart';
    if (tuningPanel) tuningPanel.panel.hidden = false;
    message.hidden = true;
    for (const hud of huds) hud.reset(best?.seconds);
    // Redraw after hud.reset so the grid marker stays visible throughout countdown before ready resolves.
    render();
    audio.startEngines(players.map((player) => choices[player]!));
    if (!free) updateCue();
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
            beginDriving();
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
    if (!disposed && options.skipGarage && view.dataset.mode2State === 'staging') settleReady(true);
  }

  function beginRace(fallback: boolean): void {
    if (fallback) {
      tilt?.dispose();
      tilt = undefined;
      scheme = 'touch';
    }
    if (free && scheme === 'touch') {
      mobile = createMobileControls('touch', () => {});
      field.append(mobile.element);
      beginDriving();
    } else if (scheme === 'keyboard') beginDriving();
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
    race = initialState();
    cameraStates = initialCameras(race);
    for (const car of cars) resetCarMotion(car);
    tyreEffects?.reset();
    showRaceLeave();
    results?.overlay.remove();
    results = undefined;
    field.tabIndex = 0;
    field.focus({ preventScroll: true });
    if (scheme === 'keyboard') {
      beginDriving();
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
    if (!garage || disposed || view.dataset.mode2State !== 'finished') return;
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
    choices = garage?.choices() ?? defaults;
    scheme = !solo
      ? 'keyboard'
      : free || options.skipGarage
        ? automaticControlScheme()
        : garage?.scheme() ?? 'keyboard';
    releasePreviews();
    view.dataset.mode2State = 'loading';
    view.setAttribute('aria-label', `${course.city.name} · ${modeName}`);
    showRaceLeave();
    canvas = element('canvas', 'mode2__canvas');
    canvas.setAttribute('aria-label', free ? 'Free Drive chase view' : solo ? 'Follow view of the tabletop race' : 'Two split-screen views of the tabletop race');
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
      race = initialState();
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
        carShadows.push(shadow);
        launchScene.add(car, shadow);
        cameras.push(new THREE.PerspectiveCamera(CAMERA_CLOSE_FOV, 1, 0.1, 80));
      }
      renderer = new THREE.WebGLRenderer({ canvas, antialias: shouldEnableWebGlAntialias() });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      graphicStyle.configureRenderer(renderer);
      for (const _ of players) paneEffects.push(createPostProcessing(renderer));
      scenery = populateRaceScenery(launchScene, course, graphicStyle);
      repairObjects = launchScene.children.filter(
        (child) => child.userData?.kind === 'race-marker' && child.userData?.markerType === 'repair-slot',
      );
      inspectTargets = buildInspectTargets();
      inspectTarget = chooseDefaultInspectTarget(inspectTargets);
      tyreEffects = createTyreEffects(launchScene, cars, course.sampleGround, course.heightProfile.offset);
      const isAbandoned = () => disposed || scene !== launchScene;
      const loadedBuildings = await loadRaceBlocks(launchScene, course,
        options.assetBaseUrl ?? import.meta.env.BASE_URL, isAbandoned, graphicStyle);
      if (isAbandoned()) return;
      buildings = loadedBuildings;
      buildingsLoaded = true;
      if (!free && options.inspect && solo) {
        inspectActive = true;
        inspectView = 'chase';
        inspectCueActive = true;
        view.dataset.mode2State = 'inspect';
        view.setAttribute('aria-label', `${course.city.name} · Marker inspection`);
        message.hidden = true;
        render();
        resize.observe(field);
        settleReady(true);
        return;
      }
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

  async function startFromSkipGarage(): Promise<void> {
    if (disposed) return;
    // Defer by a microtask so callers receive the handle before setup settles.
    await Promise.resolve();
    if (disposed) return;
    view.dataset.mode2State = 'garage';
    await startRace();
  }
  if (options.skipGarage) void startFromSkipGarage();

  function setHudConfig(next: Partial<MarkerHudConfig> | null): void {
    hudConfig = next
      ? resolveMarkerHudConfig({
          beamOpacity: next.beamOpacity ?? hudConfig.beamOpacity,
          beamWidth: next.beamWidth ?? hudConfig.beamWidth,
          jadeColor: next.jadeColor ?? hudConfig.jadeColor,
          labelFontSize: next.labelFontSize ?? hudConfig.labelFontSize,
          finishLabelFontSize: next.finishLabelFontSize ?? hudConfig.finishLabelFontSize,
          distanceFontSize: next.distanceFontSize ?? hudConfig.distanceFontSize,
          distanceVisible: next.distanceVisible ?? hudConfig.distanceVisible,
        })
      : resolveMarkerHudConfig(null);
    for (const hud of huds) applyMarkerHudConfig(hud.panel, hudConfig);
    if (!disposed && renderer && (inspectActive || view.dataset.mode2State === 'prestart' || view.dataset.mode2State === 'staging')) render();
  }

  function setInspect(next: Mode2InspectUpdate): Mode2InspectState | null {
    if (free || disposed || !solo || !scenery || !renderer || !buildingsLoaded) return null;
    if (next.target && inspectTargets.some((item) => sameInspectTarget(item, next.target!))) {
      inspectTarget = { ...next.target };
    }
    if (next.view) inspectView = next.view;
    if (next.cueActive !== undefined) inspectCueActive = next.cueActive;
    if (next.active === false && inspectActive) {
      inspectActive = false;
      inspectOccluded = false;
      delete view.dataset.inspectView;
      delete view.dataset.inspectOccluded;
      delete view.dataset.inspectTarget;
      cancelAnimationFrame(raf);
      releaseControls();
      clearInput();
      race = initialState();
      cameraStates = initialCameras(race);
      for (const car of cars) resetCarMotion(car);
      tyreEffects?.reset();
      showRaceLeave();
      field.tabIndex = 0;
      field.focus({ preventScroll: true });
      view.setAttribute('aria-label', `${course.city.name} · Time Trial`);
      beginRace(false);
      return snapshotInspectState();
    }
    if (next.active === true && !inspectActive) {
      cancelAnimationFrame(raf);
      audio.stopEngines();
      releaseControls();
      clearInput();
      results?.overlay.remove();
      results = undefined;
      inspectActive = true;
      view.dataset.mode2State = 'inspect';
      view.setAttribute('aria-label', `${course.city.name} · Marker inspection`);
      message.hidden = true;
    }
    if (inspectActive) render();
    return snapshotInspectState();
  }

  return {
    get ready() { return ready; },
    getRaceState: () => race,
    getCameraStates: () => [...cameraStates],
    getCameraPoses: () => {
      if (inspectActive) {
        const framed = getInspectPose(inspectTarget, inspectView);
        if (framed) return [framed.pose];
      }
      const first = getViewPose(0);
      return race.cars[1] ? [first, getViewPose(1)] : [first];
    },
    setHudConfig,
    getHudConfig: () => ({ ...hudConfig }),
    setInspect,
    getInspectState: () => snapshotInspectState(),
    dispose,
  };
}
