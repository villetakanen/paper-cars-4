import { mountApp, type AppController } from '../../../src/app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  createStarterCity,
  type CityDefinition,
  type PlacedRoadBlock,
} from '../../../src/city/index.js';
import type {
  Mode2InspectState,
  Mode2InspectTarget,
  Mode2InspectView,
} from '../../../src/mode2/mountMode2.js';
import {
  DEFAULT_MARKER_HUD_CONFIG,
  resolveMarkerHudConfig,
  type MarkerHudConfig,
} from '../../../src/mode2/rallyHud.js';

export type CourseFixture = 'open' | 'stacked';
export type WorkbenchMode = 'inspect' | 'drive' | 'split-screen' | 'build';

function parseFixture(value: string | null | undefined): CourseFixture {
  return value === 'stacked' ? 'stacked' : 'open';
}

function parseMode(value: string | null | undefined): WorkbenchMode {
  if (value === 'build' || value === 'drive' || value === 'split-screen') return value;
  return 'inspect';
}

function createOpenRoadFixture(): CityDefinition {
  const westStraight: PlacedRoadBlock[] = [1, 0, -1, -2, -3, -4, -5, -6, -7].map((z) => ({
    x: 0,
    z,
    pieceId: 'road-straight',
    rotation: 90,
  }));
  const eastReturn: PlacedRoadBlock[] = [-7, -6, -5, -4, -3, -2, -1, 0, 1].map((z) => ({
    x: 4,
    z,
    pieceId: 'road-straight',
    rotation: 90,
  }));
  const northLink: PlacedRoadBlock[] = [1, 2, 3].map((x) => ({
    x,
    z: -8,
    pieceId: 'road-straight',
    rotation: 0,
  }));
  const southLink: PlacedRoadBlock[] = [1, 2, 3].map((x) => ({
    x,
    z: 2,
    pieceId: 'road-straight',
    rotation: 0,
  }));

  return {
    id: 'marker-open-road',
    name: 'Open road',
    cellSize: 1,
    blocks: [
      ...westStraight,
      { x: 0, z: -8, pieceId: 'road-bend', rotation: 270 },
      ...northLink,
      { x: 4, z: -8, pieceId: 'road-bend', rotation: 0 },
      ...eastReturn,
      { x: 4, z: 2, pieceId: 'road-bend', rotation: 90 },
      ...southLink,
      { x: 0, z: 2, pieceId: 'road-bend', rotation: 180 },
      // Side landmark beside the return leg so occlusion can be checked without hiding CP1 on launch.
      { x: 2, z: -3, pieceId: 'building-shopfront', rotation: 0 },
    ],
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 0, z: -6 }],
      repairSlots: [{ x: 0, z: 1 }],
    },
  };
}

function createStackedBridgeFixture(): CityDefinition {
  const starter = createStarterCity();
  return {
    ...starter,
    name: 'Paper Harbor · Stacked bridge',
    markers: {
      ...starter.markers,
      routeCheckpoints: [
        ...starter.markers.routeCheckpoints.slice(0, 2),
        { x: -9, z: 0, elevation: 7 },
        { x: -9, z: 0, elevation: 3 },
      ],
    },
  };
}

interface ActiveMount {
  app?: AppController;
  disposed: boolean;
  readyEmitted: boolean;
  mode: WorkbenchMode;
  modeSeq: number;
  modeChain: Promise<void>;
  pendingSwitchId?: number;
  fixture: CourseFixture;
  hudConfig: MarkerHudConfig;
}

interface CourseFrameSession {
  teardown(): void;
}

let activeSession: CourseFrameSession | undefined;

function patchStudioLink(app: AppController): void {
  // The production menu can return to Studio; navigate the outer page rather
  // than recursively opening Studio inside this frame.
  const studioLink = app.element.querySelector<HTMLAnchorElement>('a[href="/studio/"]');
  if (studioLink) studioLink.target = '_top';
}

function focusRaceField(app: AppController): void {
  const field = app.element.querySelector<HTMLElement>('.mode2__field');
  if (field) {
    window.focus();
    field.focus({ preventScroll: true });
  }
}

/** Runs in a separate document so production styles and keyboard input stay inside the bench. */
export async function mountCourseFrame(): Promise<void> {
  activeSession?.teardown();
  const root = document.querySelector<HTMLElement>('#marker-course-root');
  if (!root) return;

  const lifecycle = new AbortController();
  let activeMount: ActiveMount | undefined;
  let disconnectObserver: MutationObserver | undefined;

  const disposeMount = () => {
    const mount = activeMount;
    if (!mount) {
      root.replaceChildren();
      return;
    }
    activeMount = undefined;
    mount.disposed = true;
    try {
      mount.app?.dispose();
    } finally {
      root.replaceChildren();
    }
  };

  const postToParent = (payload: Record<string, unknown>) => {
    if (window.parent !== window) {
      window.parent.postMessage(payload, location.origin);
    }
  };

  const isCurrent = (mount: ActiveMount) =>
    !lifecycle.signal.aborted && !mount.disposed && activeMount === mount && root.isConnected;

  const emitState = (
    mount: ActiveMount,
    type: 'marker-course-ready' | 'marker-course-state',
    notice?: string,
    switchId?: number,
  ) => {
    if (switchId !== undefined && mount.pendingSwitchId === switchId) {
      mount.pendingSwitchId = undefined;
    }
    if (type === 'marker-course-ready') mount.readyEmitted = true;
    const mode2 = mount.app?.getMode2?.() ?? null;
    const inspect: Mode2InspectState | null = mount.mode === 'inspect'
      ? mode2?.getInspectState?.() ?? null
      : null;
    postToParent({
      type,
      mode: mount.mode,
      fixture: mount.fixture,
      inspect,
      hudConfig: { ...mount.hudConfig },
      hudDefaults: { ...DEFAULT_MARKER_HUD_CONFIG },
      ...(notice ? { notice } : {}),
      ...(switchId !== undefined ? { switchId } : {}),
    });
  };

  const switchMode = (
    mount: ActiveMount,
    requested: WorkbenchMode,
    options: { initial?: boolean; switchId?: number } = {},
  ): Promise<void> => {
    const app = mount.app;
    if (!app || !isCurrent(mount)) return Promise.resolve();
    const seq = ++mount.modeSeq;
    const stale = () => !isCurrent(mount) || mount.modeSeq !== seq;
    const switchId = options.switchId;
    if (switchId !== undefined) mount.pendingSwitchId = switchId;
    const run = async (): Promise<void> => {
      if (stale()) return;
      const isInitial = Boolean(options.initial) || !mount.readyEmitted;
      const readyOrState = (): 'marker-course-ready' | 'marker-course-state' =>
        (mount.readyEmitted ? 'marker-course-state' : 'marker-course-ready');
      try {
        if (requested === 'build') {
          const stage = app.openCityBuilder();
          patchStudioLink(app);
          await stage.waitForReady();
          if (stale()) return;
          mount.mode = 'build';
          emitState(mount, readyOrState(), undefined, switchId);
          return;
        }

        if (requested === 'drive') {
          const currentMode2 = app.getMode2?.();
          const currentInspect = currentMode2?.getInspectState?.();
          if (currentMode2 && currentInspect?.active) {
            currentMode2.setHudConfig?.(mount.hudConfig);
            const nextInspect = currentMode2.setInspect?.({ active: false });
            if (nextInspect && !nextInspect.active) {
              mount.mode = 'drive';
              focusRaceField(app);
              emitState(mount, readyOrState(), undefined, switchId);
              return;
            }
          }
        }

        if (requested === 'inspect') {
          const currentMode2 = app.getMode2?.();
          const currentInspect = currentMode2?.getInspectState?.();
          if (currentMode2 && currentInspect) {
            currentMode2.setHudConfig?.(mount.hudConfig);
            const nextInspect = currentInspect.active
              ? currentInspect
              : currentMode2.setInspect?.({ active: true });
            if (nextInspect?.active) {
              mount.mode = 'inspect';
              emitState(mount, readyOrState(), undefined, switchId);
              return;
            }
          }
        }

        if (!app.openRace) throw new Error('Production race launcher is unavailable.');
        const handle = await app.openRace({
          mode: requested === 'split-screen' ? 'split-screen' : 'time-trial',
          skipGarage: true,
          inspect: requested === 'inspect',
          hudConfig: mount.hudConfig,
          onLeave: () => {
            if (!isCurrent(mount)) return;
            mount.mode = 'build';
            patchStudioLink(app);
            const stage = app.getStage();
            if (stage) {
              void stage.waitForReady().then(() => {
                if (isCurrent(mount)) emitState(mount, readyOrState());
              }, () => {});
            } else {
              emitState(mount, readyOrState());
            }
          },
        });
        if (stale()) return;
        if (!handle) throw new Error('Race view did not open.');
        const ready = await handle.ready;
        if (stale()) return;
        if (!ready) throw new Error('Could not open the production marker scene.');
        handle.setHudConfig?.(mount.hudConfig);
        mount.mode = requested;
        if (requested === 'drive' || requested === 'split-screen') focusRaceField(app);
        emitState(mount, readyOrState(), undefined, switchId);
      } catch (error) {
        if (stale()) return;
        const message = error instanceof Error ? error.message : 'unknown error';
        if (isInitial) {
          disposeMount();
          if (!root.isConnected) {
            session.teardown();
            return;
          }
          root.textContent = `Course workbench could not open: ${message}`;
          postToParent({ type: 'marker-course-error', message });
        } else {
          emitState(mount, 'marker-course-state', message, switchId);
        }
      }
    };
    const next = mount.modeChain.then(run, run);
    mount.modeChain = next;
    return next;
  };

  const applyInspect = (
    mount: ActiveMount,
    update: { target?: Mode2InspectTarget; view?: Mode2InspectView; cueActive?: boolean },
  ): void => {
    const mode2 = mount.app?.getMode2?.();
    if (!mode2 || mount.mode !== 'inspect') return;
    mode2.setInspect?.({ active: true, ...update });
    emitState(mount, 'marker-course-state');
  };

  const applyHud = (mount: ActiveMount, config: Partial<MarkerHudConfig> | null): void => {
    mount.hudConfig = resolveMarkerHudConfig(config);
    mount.app?.getMode2?.()?.setHudConfig?.(mount.hudConfig);
  };

  const mount = async (): Promise<void> => {
    if (lifecycle.signal.aborted || !root.isConnected || activeMount) return;
    const params = new URLSearchParams(location.search);
    const fixture = parseFixture(params.get('fixture'));
    const initialMode = parseMode(params.get('mode'));
    const current: ActiveMount = {
      disposed: false,
      readyEmitted: false,
      mode: initialMode,
      modeSeq: 0,
      modeChain: Promise.resolve(),
      fixture,
      hudConfig: resolveMarkerHudConfig(null),
    };
    activeMount = current;
    try {
      const city = fixture === 'stacked' ? createStackedBridgeFixture() : createOpenRoadFixture();
      const memory = new Map<string, string>([[CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
      })]]);
      const storage = {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => { memory.set(key, value); },
      };
      const app = mountApp(root, {
        storage,
        onBuilderRace: (mode) => {
          void switchMode(current, mode === 'split-screen' ? 'split-screen' : 'drive', {
            ...(current.pendingSwitchId !== undefined ? { switchId: current.pendingSwitchId } : {}),
          });
        },
      });
      current.app = app;
      if (!isCurrent(current)) {
        if (activeMount === current) disposeMount();
        else app.dispose();
        if (!root.isConnected) session.teardown();
        return;
      }
      await switchMode(current, initialMode, { initial: true });
    } catch (error) {
      if (lifecycle.signal.aborted || current.disposed || activeMount !== current) return;
      disposeMount();
      if (!root.isConnected) {
        session.teardown();
        return;
      }
      const message = error instanceof Error ? error.message : 'unknown error';
      root.textContent = `Course workbench could not open: ${message}`;
      postToParent({ type: 'marker-course-error', message });
    }
  };

  const session: CourseFrameSession = {
    teardown() {
      lifecycle.abort();
      disconnectObserver?.disconnect();
      disconnectObserver = undefined;
      if (activeSession === session) activeSession = undefined;
      disposeMount();
    },
  };
  activeSession = session;

  // Keep observing after startup so detaching the root (or any ancestor) without
  // pagehide or marker-course-dispose tears down the active scene, renderer, and listeners.
  disconnectObserver = new MutationObserver(() => {
    if (!root.isConnected) session.teardown();
  });
  disconnectObserver.observe(root.getRootNode(), { childList: true, subtree: true });

  window.addEventListener('message', (event) => {
    const current = activeMount;
    if (
      lifecycle.signal.aborted ||
      !current ||
      !isCurrent(current) ||
      event.origin !== location.origin ||
      (window.parent !== window && event.source !== window.parent)
    ) return;
    const data = event.data as {
      type?: string;
      mode?: WorkbenchMode;
      switchId?: number;
      target?: Mode2InspectTarget;
      view?: Mode2InspectView;
      cueActive?: boolean;
      config?: Partial<MarkerHudConfig> | null;
    } | null;
    if (!data?.type) return;
    if (data.type === 'marker-course-set-mode' && data.mode) {
      void switchMode(current, parseMode(data.mode), {
        ...(typeof data.switchId === 'number' ? { switchId: data.switchId } : {}),
      });
    } else if (data.type === 'marker-course-set-inspect') {
      applyInspect(current, {
        ...(data.target ? { target: data.target } : {}),
        ...(data.view ? { view: data.view } : {}),
        ...(data.cueActive !== undefined ? { cueActive: data.cueActive } : {}),
      });
    } else if (data.type === 'marker-course-set-hud') {
      applyHud(current, data.config ?? null);
    } else if (data.type === 'marker-course-focus-race') {
      if (current.app && (current.mode === 'drive' || current.mode === 'split-screen')) {
        focusRaceField(current.app);
      }
    }
  }, { signal: lifecycle.signal });

  window.addEventListener('marker-course-dispose', session.teardown, { signal: lifecycle.signal });
  window.addEventListener('pagehide', disposeMount, { signal: lifecycle.signal });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || activeMount) return;
    void mount();
  }, { signal: lifecycle.signal });

  await mount();
}
