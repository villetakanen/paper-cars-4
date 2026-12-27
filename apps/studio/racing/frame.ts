import { mountApp, type AppController } from '../../../src/app.js';
import {
  CITY_LIBRARY_FORMAT_VERSION,
  CITY_LIBRARY_STORAGE_KEY,
  createStarterCity,
  type CityDefinition,
  type PlacedRoadBlock,
} from '../../../src/city/index.js';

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
}

interface CourseFrameSession {
  teardown(): void;
}

let activeSession: CourseFrameSession | undefined;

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

  const postToParent = (type: 'marker-course-ready' | 'marker-course-error') => {
    if (window.parent !== window) {
      window.parent.postMessage({ type }, location.origin);
    }
  };

  const isCurrent = (mount: ActiveMount) =>
    !lifecycle.signal.aborted && !mount.disposed && activeMount === mount && root.isConnected;

  const mount = async (): Promise<void> => {
    if (lifecycle.signal.aborted || !root.isConnected || activeMount) return;
    const current: ActiveMount = { disposed: false };
    activeMount = current;
    try {
      const fixture = new URLSearchParams(location.search).get('fixture') === 'stacked' ? 'stacked' : 'open';
      const city = fixture === 'stacked' ? createStackedBridgeFixture() : createOpenRoadFixture();
      const memory = new Map<string, string>([[CITY_LIBRARY_STORAGE_KEY, JSON.stringify({
        version: CITY_LIBRARY_FORMAT_VERSION, cities: [city],
      })]]);
      const storage = {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => { memory.set(key, value); },
      };
      const app = mountApp(root, { storage });
      current.app = app;
      if (!isCurrent(current)) {
        if (activeMount === current) disposeMount();
        else app.dispose();
        if (!root.isConnected) session.teardown();
        return;
      }
      // The production menu can return to Studio; navigate the outer page rather
      // than recursively opening Studio inside this frame.
      const studioLink = app.element.querySelector<HTMLAnchorElement>('a[href="/studio/"]');
      if (studioLink) studioLink.target = '_top';
      const stage = app.openCityBuilder();
      if (app.getActiveCity()?.name !== city.name) throw new Error('The requested fixture did not load.');
      await stage.waitForReady();
      if (!isCurrent(current)) {
        if (activeMount === current) disposeMount();
        if (!root.isConnected) session.teardown();
        return;
      }
      postToParent('marker-course-ready');
    } catch (error) {
      if (lifecycle.signal.aborted || current.disposed || activeMount !== current) return;
      disposeMount();
      if (!root.isConnected) {
        session.teardown();
        return;
      }
      root.textContent = `Course editor could not open: ${error instanceof Error ? error.message : 'unknown error'}`;
      postToParent('marker-course-error');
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
  // pagehide or marker-course-dispose tears down the Builder, renderer, and listeners.
  disconnectObserver = new MutationObserver(() => {
    if (!root.isConnected) session.teardown();
  });
  disconnectObserver.observe(root.getRootNode(), { childList: true, subtree: true });

  window.addEventListener('marker-course-dispose', session.teardown, { signal: lifecycle.signal });
  window.addEventListener('pagehide', disposeMount, { signal: lifecycle.signal });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || activeMount) return;
    void mount();
  }, { signal: lifecycle.signal });

  await mount();
}
