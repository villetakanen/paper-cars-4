import { loadPiece } from './loadPiece.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  GRID_CELL_SIZE,
  generateBuildingDescriptor,
  getRoadBlockPiece,
  listCityMarkers,
  type CityDefinition,
  type RoadBlockPieceId,
} from '../city/index.js';
import { createHeightProfile } from '../city/profile.js';
import { shouldEnableWebGlAntialias } from '../render/autumnScenery.js';
import { createCityTerrain } from '../render/cityTerrain.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle, getPieceGraphicRole } from '../render/graphicStyle.js';
import { createMarkingsGroup } from '../render/markings.js';
import { createPaintedScenery, disposePaintedScenery, stylePaintedScenery } from '../render/paintedScenery.js';
import { loadWoodlandTemplates, type WoodlandTemplates } from '../render/paintedWoodland.js';
import { createProceduralBuilding, styleProceduralBuilding } from '../render/proceduralBuilding.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { resolveAssetUrl } from './assets.js';
import { createMarkerRoadQuery, createRaceMarker3D, isStartUnderBridge } from './markers3d.js';
import { placeCityPiece, prepareLoadedPieceModel } from './pieceRendering.js';

const MAX_MODEL_LOADS = 3;
const MAX_CITY_IMAGES = 24;

type Layout = Omit<CityDefinition, 'name'>;

function snapshot(city: CityDefinition): Layout {
  return {
    id: city.id,
    cellSize: city.cellSize,
    blocks: city.blocks.map((block) => ({ ...block })),
    markers: city.markers,
    terrain: city.terrain,
    scenery: city.scenery,
    scenerySeed: city.scenerySeed,
    markings: city.markings,
  };
}

function disposedError(): DOMException {
  return new DOMException('The shell preview was disposed.', 'AbortError');
}

function createPreviewScene(layout: Layout, assetBaseUrl: string, view: 'backdrop' | 'city' | 'piece') {
  const thumbnail = view !== 'backdrop';
  const scene = new THREE.Scene();
  const content = new THREE.Group();
  scene.add(content);
  const style = createGraphicStyle();
  const bounds = new THREE.Box3();
  const roots = new Set<THREE.Object3D>([scene]);
  const templates = new Map<RoadBlockPieceId, THREE.Object3D>();
  const unusedLegacyInk = new THREE.LineBasicMaterial();
  const points: THREE.Vector3[] = [];
  let paintedScenery: THREE.Group | undefined;
  let woodlandTemplates: WoodlandTemplates | undefined;
  let disposed = false;

  async function load(): Promise<void> {
    const ids = [...new Set(layout.blocks.map(({ pieceId }) => pieceId))];
    let next = 0;
    let failed = false;
    // Don't abort the shared Three.js FileLoader fetch: it coalesces same-URL
    // loads, which can include a concurrent Stage mount. Release late results instead.
    async function worker(): Promise<void> {
      while (!disposed && !failed && next < ids.length) {
        const id = ids[next++]!;
        try {
          const piece = getRoadBlockPiece(id);
          if (!piece) throw new Error(`Unknown preview piece: ${id}`);
          if (piece.generatedBuildingStyle) continue;
          const url = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
          const failedUrls: string[] = [];
          const manager = new THREE.LoadingManager();
          manager.onError = (failedUrl) => failedUrls.push(failedUrl);
          const loader = new GLTFLoader(manager);
          loader.register((parser) => {
            // Short-lived previews must not close decoded bitmaps that another
            // concurrent kit load may still use. HTML images need no explicit close.
            parser.textureLoader = new THREE.TextureLoader(manager);
            return { name: 'shell-preview-textures' };
          });
          const gltf = await loadPiece(loader, id, url, assetBaseUrl);
          const modelRoots = gltf.scenes?.length ? gltf.scenes : [gltf.scene];
          if (disposed || failed) {
            disposeObject3DResources(modelRoots);
            return;
          }
          for (const root of modelRoots) roots.add(root);
          if (failedUrls.length > 0) throw new Error(`Failed to load preview assets: ${failedUrls.join(', ')}`);
          prepareLoadedPieceModel(gltf.scene, piece, {
            resolvedModelUrl: url,
            assetBaseUrl,
            roadEdgeMaterial: unusedLegacyInk,
            foliageEdgeMaterial: unusedLegacyInk,
            skipLegacyEdges: true,
          });
          extractRoadSurface(gltf.scene, piece);
          // Keep the unstyled roots for disposal of original geometry, materials and
          // textures, even when the shared style replaces some of those resources.
          const template = gltf.scene.clone(true);
          roots.add(template);
          style.style(template, getPieceGraphicRole(piece));
          templates.set(id, template);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }

    const results = await Promise.allSettled(Array.from({ length: Math.min(ids.length, MAX_MODEL_LOADS) }, worker));
    if (disposed) throw disposedError();
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    if (layout.scenery?.some(cell => cell.use === 'woodland')) {
      const loaded = await loadWoodlandTemplates(assetBaseUrl, style, () => disposed);
      if (disposed) {
        loaded.dispose();
        throw disposedError();
      }
      woodlandTemplates = loaded;
    }

    const profile = createHeightProfile(layout);
    const ground = createCityTerrain(layout, profile, style.groundMaterial, style.pavementMaterial);
    const terrain: THREE.Object3D[] = [ground];
    for (const block of layout.blocks) {
      const piece = getRoadBlockPiece(block.pieceId)!;
      let object: THREE.Object3D;
      if (piece.generatedBuildingStyle) {
        object = createProceduralBuilding(generateBuildingDescriptor(layout.id, block, piece.generatedBuildingStyle));
        content.add(object);
        styleProceduralBuilding(object, style);
      } else {
        object = templates.get(block.pieceId)!.clone(true);
        content.add(object);
      }
      placeCityPiece(object, block, layout.cellSize, profile);
      if (piece.drivable) terrain.push(object);
    }
    content.add(ground);
    if (layout.markings?.length) {
      content.add(createMarkingsGroup(layout, profile, style));
    }
    if (layout.scenery?.length) {
      paintedScenery = createPaintedScenery({ ...layout, name: layout.id }, undefined, woodlandTemplates);
      stylePaintedScenery(paintedScenery, style);
      content.add(paintedScenery);
    }
    const markers = listCityMarkers(layout.markers);
    if (markers.length) {
      content.updateMatrixWorld(true);
      const roadAt = createMarkerRoadQuery(layout.blocks);
      for (const marker of markers) {
        const road = roadAt(marker);
        const entry = createRaceMarker3D(marker, road, layout.cellSize,
          isStartUnderBridge(marker, road, layout.cellSize, layout.blocks));
        content.add(entry.object);
        entry.seatStructures(terrain);
      }
    }

    // Frame rendered geometry rather than grid anchors: some models extend into
    // other cells or well above the road surface.
    bounds.setFromObject(content);
    if (!thumbnail) {
      // Fit the separate silhouettes so empty corners of the city don't shrink the view.
      const box = new THREE.Box3();
      for (const child of content.children) {
        if (child === ground) continue;
        box.setFromObject(child);
        if (box.isEmpty()) continue;
        for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) {
          points.push(new THREE.Vector3(x, box.min.y, z), new THREE.Vector3(x, box.max.y, z));
        }
      }
    }
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 0, 1));
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(2, bounds.getBoundingSphere(new THREE.Sphere()).radius * 1.15);
    style.setupScene(scene, radius);
    style.syncSceneBounds(scene, center, radius);
    // The tableau is static; only the backdrop camera moves.
    for (const child of scene.children) {
      if (!(child instanceof THREE.DirectionalLight)) continue;
      if (thumbnail) child.shadow.mapSize.setScalar(512);
      child.shadow.autoUpdate = false;
    }
  }

  return {
    load, style,
    draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, width: number, height: number,
      drift = 0) {
      const clearDepth = points.length
        ? frameStarter(camera, points, bounds, width, height, drift)
        : frameCamera(camera, bounds, width / height, 0.64, view === 'piece' ? 0.86 : 0.92, view === 'piece' ? 0.82 : 0.95);
      if (scene.fog instanceof THREE.Fog) {
        // Fit the shared meadow haze behind the layout so catalogue colours and
        // saved edits stay recognizable, even when a narrow host backs the camera away.
        scene.fog.near = Math.max(6, clearDepth);
        scene.fog.far = Math.max(32, scene.fog.near * 2.2);
      }
      style.setViewportSize(width, height);
      renderer.render(scene, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (paintedScenery) {
        paintedScenery.removeFromParent();
        disposePaintedScenery(paintedScenery);
      }
      woodlandTemplates?.dispose();
      disposeObject3DResources(roots);
      style.dispose();
      unusedLegacyInk.dispose();
      content.clear();
      scene.clear();
      roots.clear();
      templates.clear();
    },
  };
}

function frameStarter(camera: THREE.PerspectiveCamera, points: THREE.Vector3[], bounds: THREE.Box3,
  width: number, height: number, drift: number): number {
  // Look across town toward the exposed face of the western cut. A long lens
  // keeps the distant cliff at nearly the same scale as the foreground streets.
  const yaw = 1.83 + drift * 0.065;
  const elevation = 0.58;
  const center = bounds.getCenter(new THREE.Vector3());
  const back = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 - elevation, yaw);
  const right = new THREE.Vector3(back.z, 0, -back.x).normalize();
  const up = back.clone().cross(right);
  const mobile = width <= 640 || width < height;
  camera.aspect = width / height;
  camera.fov = 12;
  camera.near = 0.5;
  const menu = mobile ? 0 : THREE.MathUtils.clamp(0.06 + 380 / width, 0.36, 0.6);
  const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const sx = slope * camera.aspect * (1 - menu - 0.06);
  const sy = slope * (mobile ? 0.43 : 0.84);
  let left = -Infinity, rightEdge = -Infinity, top = -Infinity, bottom = -Infinity;
  // Each projected edge constrains the camera distance. Balance opposite
  // edges around the free area above or beside the menu.
  const delta = new THREE.Vector3();
  for (const point of points) {
    delta.subVectors(point, center);
    const depth = delta.dot(back);
    const x = delta.dot(right) / sx, y = delta.dot(up) / sy;
    left = Math.max(left, depth - x);
    rightEdge = Math.max(rightEdge, depth + x);
    top = Math.max(top, depth + y);
    bottom = Math.max(bottom, depth - y);
  }
  const distance = Math.max(2, (left + rightEdge) / 2, (top + bottom) / 2);
  center.addScaledVector(right, (rightEdge - left) * sx / 2).addScaledVector(up, (top - bottom) * sy / 2);
  camera.position.copy(center).addScaledVector(back, distance);
  camera.lookAt(center);
  camera.far = Math.max(64, distance * 5);
  camera.setViewOffset(width, height, -width * menu / 2, mobile ? height * 0.08 : 0, width, height);
  return distance * 2;
}

function frameCamera(camera: THREE.PerspectiveCamera, bounds: THREE.Box3, aspect: number,
  yaw: number, elevation: number, fill: number): number {
  const center = bounds.getCenter(new THREE.Vector3());
  const back = new THREE.Vector3(Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation), Math.cos(yaw) * Math.cos(elevation));
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const corner = new THREE.Vector3();
  const slopeY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * fill;
  let distance = 0;
  let depth = 0;
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        corner.set(x, y, z).sub(center);
        const alongBack = corner.dot(back);
        depth = Math.max(depth, -alongBack);
        distance = Math.max(distance, alongBack + Math.max(
          Math.abs(corner.dot(up)) / slopeY, Math.abs(corner.dot(right)) / (slopeY * aspect),
        ));
      }
    }
  }
  camera.aspect = aspect;
  camera.far = Math.max(64, distance * 5);
  camera.position.copy(center).addScaledVector(back, distance + 0.06);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return distance + depth + 0.06;
}

function releaseRenderer(renderer: THREE.WebGLRenderer): void {
  renderer.dispose();
  if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
}

/** Decorative only. A WebGL or asset failure leaves the host's fallback visible. */
export function mountStarterBackdrop(
  host: HTMLElement, city: CityDefinition, assetBaseUrl = import.meta.env.BASE_URL,
): { dispose(): void } {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: shouldEnableWebGlAntialias() });
  } catch {
    return { dispose() {} };
  }
  const preview = createPreviewScene(snapshot(city), assetBaseUrl, 'backdrop');
  const canvas = renderer.domElement;
  canvas.className = 'shell-backdrop-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', pointerEvents: 'none' });
  const camera = new THREE.PerspectiveCamera(36, 1, 0.02);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const resize = new ResizeObserver(() => draw());
  let disposed = false;
  let ready = false;
  let frame = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let currentWidth = 0;
  let currentHeight = 0;
  let currentRatio = 0;

  function draw(): void {
    if (!ready || disposed || renderer.getContext().isContextLost()) return;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    if (width !== currentWidth || height !== currentHeight || ratio !== currentRatio) {
      renderer.setDrawingBufferSize(width, height, ratio);
      currentWidth = width;
      currentHeight = height;
      currentRatio = ratio;
    }
    const drift = motion.matches ? 0 : Math.sin(elapsed / 4700);
    preview.draw(renderer, camera, width, height, drift);
  }
  function tick(time: number): void {
    frame = 0;
    if (disposed || motion.matches) return;
    if (lastFrame) elapsed += Math.min(time - lastFrame, 50);
    lastFrame = time;
    draw();
    frame = requestAnimationFrame(tick);
  }
  function syncMotion(): void {
    cancelAnimationFrame(frame);
    frame = lastFrame = 0;
    draw();
    if (!motion.matches) frame = requestAnimationFrame(tick);
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    motion.removeEventListener('change', syncMotion);
    canvas.removeEventListener('webglcontextlost', dispose);
    canvas.remove();
    preview.dispose();
    releaseRenderer(renderer);
  }

  canvas.addEventListener('webglcontextlost', dispose);
  void preview.load().then(() => {
    if (disposed) return;
    preview.style.configureRenderer(renderer);
    ready = true;
    host.append(canvas);
    resize.observe(host);
    motion.addEventListener('change', syncMotion);
    syncMotion();
  }).catch(dispose);
  return { dispose };
}

interface ThumbnailInterest {
  readonly isCurrent: () => boolean;
  readonly isVisible?: () => boolean;
}

interface ThumbnailJob {
  readonly layout: Layout;
  readonly key: string;
  readonly isPiece: boolean;
  readonly interests: ThumbnailInterest[];
  readonly resolve: (url: string | undefined) => void;
  readonly reject: (error: unknown) => void;
}

/** One detached WebGL surface per service; one active scene and at most three model loads. */
export function createShellThumbnailRenderer(assetBaseUrl = import.meta.env.BASE_URL): {
  piece(pieceId: RoadBlockPieceId, isVisible: () => boolean): Promise<string | undefined>;
  city(city: CityDefinition, isCurrent: () => boolean, isVisible: () => boolean): Promise<string | undefined>;
  dispose(): void;
} {
  const pieces = new Map<string, string>();
  const cities = new Map<string, string>();
  const pending = new Map<string, { promise: Promise<string | undefined>; interests: ThumbnailInterest[] }>();
  const queue: ThumbnailJob[] = [];
  let renderer: THREE.WebGLRenderer | undefined;
  let active: { job: ThumbnailJob; preview?: ReturnType<typeof createPreviewScene> } | undefined;
  let disposed = false;

  async function run(job: ThumbnailJob): Promise<void> {
    const current: NonNullable<typeof active> = { job };
    active = current;
    try {
      if (renderer?.getContext().isContextLost()) {
        releaseRenderer(renderer);
        renderer = undefined;
      }
      renderer ??= new THREE.WebGLRenderer({ antialias: shouldEnableWebGlAntialias() });
      const preview = current.preview = createPreviewScene(job.layout, assetBaseUrl, job.isPiece ? 'piece' : 'city');
      await preview.load();
      if (disposed) return;
      const [width, height] = job.isPiece ? [176, 132] : [256, 160];
      preview.style.configureRenderer(renderer);
      renderer.setSize(width, height, false);
      const camera = new THREE.PerspectiveCamera(36, 1, 0.02);
      preview.draw(renderer, camera, width, height);
      if (renderer.getContext().isContextLost()) throw new Error('Shell thumbnail WebGL context lost.');
      // Encode in the same turn as render; no preserveDrawingBuffer needed.
      const url = renderer.domElement.toDataURL();
      const cache = job.isPiece ? pieces : cities;
      cache.set(job.key, url);
      if (!job.isPiece && cities.size > MAX_CITY_IMAGES) cities.delete(cities.keys().next().value!);
      job.resolve(url);
    } catch (error) {
      job.reject(error);
    } finally {
      current.preview?.dispose();
      pending.delete(job.key);
      active = undefined;
      // Give the shell a turn between images, including all-procedural previews.
      if (!disposed && queue.length) schedule();
    }
  }

  let consecutiveVisibleCities = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule(): void {
    if (active || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      // Drop stale sheet revisions and pieces that scrolled or filtered out before dispatch.
      for (let i = queue.length - 1; i >= 0; i--) {
        const job = queue[i]!;
        if (job.interests.some(({ isCurrent }) => isCurrent())) continue;
        queue.splice(i, 1);
        pending.delete(job.key);
        job.resolve(undefined);
      }
      if (!queue.length) return;
      const city = queue.findIndex((job) => !job.isPiece &&
        job.interests.some(({ isCurrent, isVisible }) => isCurrent() && isVisible?.()));
      const piece = queue.findIndex((job) => job.isPiece);
      // Favor on-screen cities, but give a waiting on-screen tray card every third turn.
      const pickCity = city !== -1 && (piece === -1 || consecutiveVisibleCities < 2);
      consecutiveVisibleCities = pickCity && piece !== -1 ? consecutiveVisibleCities + 1 : 0;
      const [job] = queue.splice(pickCity ? city : Math.max(0, piece), 1);
      void run(job!);
    }, 0);
  }

  function request(layout: Layout, key: string, isPiece: boolean, interest: ThumbnailInterest): Promise<string | undefined> {
    if (disposed) return Promise.reject(disposedError());
    const cache = isPiece ? pieces : cities;
    const cached = cache.get(key);
    if (cached !== undefined) {
      cache.delete(key);
      cache.set(key, cached);
      return Promise.resolve(cached);
    }
    const inFlight = pending.get(key);
    if (inFlight) {
      inFlight.interests.push(interest);
      return inFlight.promise;
    }
    const interests = [interest];
    const promise = new Promise<string | undefined>((resolve, reject) => queue.push({ layout, key, isPiece, interests, resolve, reject }));
    pending.set(key, { promise, interests });
    schedule();
    return promise;
  }

  return {
    piece(pieceId, isVisible) {
      return request({
        id: 'shell-piece-preview', cellSize: GRID_CELL_SIZE,
        blocks: [{ pieceId, x: 0, z: 0, rotation: 0 }],
        markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
      }, `piece:${pieceId}`, true, { isCurrent: isVisible });
    },
    city(city, isCurrent, isVisible) {
      const layout = snapshot(city);
      // Key by everything that affects the render, not name or save ID alone.
      // A late older snapshot cannot replace the image for a newer layout.
      return request(layout, `city:${JSON.stringify(layout)}`, false, { isCurrent, isVisible });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      const reason = disposedError();
      for (const job of queue.splice(0)) job.reject(reason);
      active?.job.reject(reason);
      active?.preview?.dispose();
      pending.clear();
      pieces.clear();
      cities.clear();
      if (renderer) releaseRenderer(renderer);
      renderer = undefined;
    },
  };
}
