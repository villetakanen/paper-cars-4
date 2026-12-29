import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getGridBounds, getRoadBlockPiece, type CityDefinition, type GridBounds, type SceneryObject } from '../../../src/city/index.js';
import { createHeightProfile } from '../../../src/city/profile.js';
import { createFollowCameraState, getFollowCameraPose, stepFollowCamera } from '../../../src/mode2/camera.js';
import { createKenneyEdgeMaterial, shouldEnableWebGlAntialias } from '../../../src/render/autumnScenery.js';
import { createBridgeStructure } from '../../../src/render/bridgeStructure.js';
import { createCityTerrain } from '../../../src/render/cityTerrain.js';
import { disposeObject3DResources } from '../../../src/render/dispose.js';
import { computeGridSceneBounds, createGraphicStyle, defaultGraphicPreset } from '../../../src/render/graphicStyle.js';
import { createPaintedScenery, disposePaintedScenery, stylePaintedScenery } from '../../../src/render/paintedScenery.js';
import { builderAtmosphere, chaseAtmosphere, createPostProcessing } from '../../../src/render/postProcessing.js';
import { extractRoadSurface } from '../../../src/render/roadSurface.js';
import { applyTabletopCameraFrame, computeTabletopCameraFrame, resolveAssetUrl } from '../../../src/stage/assets.js';
import { loadPiece } from '../../../src/stage/loadPiece.js';
import { placeCityPiece, prepareLoadedPieceModel } from '../../../src/stage/pieceRendering.js';

export interface DistrictSettings {
  city: CityDefinition;
  objects: readonly SceneryObject[];
  chase: boolean;
  footprint: boolean;
}

const roadPiece = getRoadBlockPiece('road-straight')!;
const up = new THREE.Vector3(0, 1, 0);

function createFootprints(objects: readonly SceneryObject[]) {
  const positions: number[] = [];
  for (const { kind, x, y, z, width, depth, yaw } of objects) {
    if (kind !== 'workshop' && kind !== 'warehouse') continue;
    const elevation = y + .009;
    const halfWidth = width / 2 + .012;
    const halfDepth = depth / 2 + .012;
    const west = x - halfWidth, east = x + halfWidth;
    const north = z - halfDepth, south = z + halfDepth;
    positions.push(
      west, elevation, north, east, elevation, north,
      east, elevation, north, east, elevation, south,
      east, elevation, south, west, elevation, south,
      west, elevation, south, west, elevation, north,
    );
    if (kind !== 'workshop') continue;
    const sideways = Math.abs(Math.sin(yaw)) > Math.abs(Math.cos(yaw));
    const front = (sideways ? halfWidth : halfDepth) + .025;
    const arrow = ([[-.055, front], [0, front + .075], [.055, front]] as const).map(([u, v]) =>
      new THREE.Vector3(u, elevation, v).applyAxisAngle(up, yaw).add(new THREE.Vector3(x, 0, z)));
    for (const point of [arrow[0]!, arrow[1]!, arrow[1]!, arrow[2]!]) positions.push(point.x, point.y, point.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xffffff, toneMapped: false }));
  outline.name = 'industrial-footprints';
  return outline;
}

function frameDistrict(
  camera: THREE.PerspectiveCamera,
  bounds: GridBounds,
  cellSize: number,
  viewport: { width: number; height: number },
  chase: boolean,
): number {
  const centerX = (bounds.minX + bounds.maxX) * .5 * cellSize;
  const centerZ = (bounds.minZ + bounds.maxZ) * .5 * cellSize;
  const focus = new THREE.Vector3(centerX, .12, centerZ);
  if (chase) {
    // Look along the street from the outer verge to keep the near frontage in view.
    // The same ground-level viewpoint also shows the space beneath the bridge.
    const car = { x: centerX + 2.25 * cellSize, z: (bounds.maxZ + 1.15) * cellSize };
    const heading = -Math.PI * .23;
    const speed = 2.8;
    const state = stepFollowCamera(createFollowCameraState({ heading }), {
      heading, speed, velocityX: Math.sin(heading) * speed, velocityZ: -Math.cos(heading) * speed,
    }, 2);
    const { position, target, fov } = getFollowCameraPose(state, car);
    camera.clearViewOffset();
    camera.aspect = viewport.width / viewport.height;
    camera.fov = fov;
    camera.near = .08;
    camera.far = 80;
    camera.position.set(position.x, position.y, position.z);
    camera.lookAt(target.x, target.y, target.z);
    focus.set(car.x, target.y, car.z);
  } else {
    const frame = computeTabletopCameraFrame(bounds, cellSize, viewport.width, viewport.height);
    applyTabletopCameraFrame(camera, frame, viewport);
    focus.set(frame.target.x, frame.target.y, frame.target.z);
    // The compact scenes need less room around the edges than an editable tabletop.
    if (bounds.width <= 5) camera.position.lerp(focus, .15);
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return -focus.applyMatrix4(camera.matrixWorldInverse).z;
}

export async function mountDistrict(canvas: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const antialias = shouldEnableWebGlAntialias();
  const context = canvas.getContext('webgl2', { antialias, alpha: false });
  if (!context) throw new Error('WebGL 2 is unavailable.');
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias, alpha: false });
  const post = createPostProcessing(renderer);
  const camera = new THREE.PerspectiveCamera();
  let sources: THREE.Object3D[] = [];

  function createView(builder: boolean) {
    const scene = new THREE.Scene();
    const style = createGraphicStyle();
    style.setupScene(scene, 4, builder);
    const roads = new THREE.Group();
    scene.add(roads);
    return {
      builder, scene, style, roads,
      template: undefined as THREE.Object3D | undefined,
      clearDistrict: () => {},
      renderDistrict: undefined as {
        city: CityDefinition;
        objects: readonly SceneryObject[];
        bounds: GridBounds;
        outline: THREE.LineSegments;
      } | undefined,
    };
  }

  const builderView = createView(true);
  const chaseView = createView(false);
  const views = [builderView, chaseView];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  builderView.style.configureRenderer(renderer);
  renderer.shadowMap.autoUpdate = false;

  function dispose() {
    for (const view of views) {
      view.clearDistrict();
      view.scene.clear();
    }
    disposeObject3DResources([...sources, ...views.flatMap(view => view.template ? [view.template] : [])]);
    for (const { style } of views) style.dispose();
    post.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  signal.addEventListener('abort', dispose, { once: true });
  try {
    const base = import.meta.env.BASE_URL;
    const url = resolveAssetUrl(roadPiece.modelUrl, base);
    const { scene: road, scenes } = await loadPiece(new GLTFLoader(), roadPiece.id, url, base);
    if (signal.aborted) {
      disposeObject3DResources(scenes);
      signal.throwIfAborted();
    }
    sources = scenes;
    const edgeMaterial = createKenneyEdgeMaterial('road');
    try {
      prepareLoadedPieceModel(road, roadPiece, {
        resolvedModelUrl: url, assetBaseUrl: base, roadEdgeMaterial: edgeMaterial, foliageEdgeMaterial: edgeMaterial,
        enforceExternalTexture: false, skipLegacyEdges: true,
      });
    } finally {
      edgeMaterial.dispose();
    }
    extractRoadSurface(road, roadPiece);
    for (const view of views) {
      view.template = road.clone(true);
      view.style.style(view.template, 'ground');
    }
  } catch (error) {
    if (!signal.aborted) {
      signal.removeEventListener('abort', dispose);
      dispose();
    }
    throw error;
  }

  function buildDistrict(view: typeof builderView, city: CityDefinition, objects: readonly SceneryObject[]) {
    view.clearDistrict();
    const { scene, style, roads, builder } = view;
    // Reserve room for both streets in every fixture so they can be compared from the same view.
    const bounds = getGridBounds([{ x: -1, z: 1 }, ...city.blocks, ...(city.scenery ?? []), ...(city.terrain ?? [])])!;
    const { center, radius } = computeGridSceneBounds(bounds, city.cellSize);
    const profile = createHeightProfile(city);
    const terrain = createCityTerrain(city, profile, style.groundMaterial, style.pavementMaterial, builder);
    const bridge = createBridgeStructure(city, profile, style);
    const scenery = createPaintedScenery(city, objects);
    stylePaintedScenery(scenery, style);
    const outline = createFootprints(objects);
    for (const block of city.blocks) {
      const model = view.template!.clone(true);
      placeCityPiece(model, block, city.cellSize, profile);
      roads.add(model);
    }
    scene.add(terrain, bridge, scenery, outline);
    style.syncSceneBounds(scene, center, radius);
    if (!builder) {
      const shadowBounds = [terrain, ...bridge.children, ...roads.children, ...scenery.children].map(object =>
        new THREE.Box3().setFromObject(object));
      style.fitStreetShadows(scene, shadowBounds);
    }
    renderer.shadowMap.needsUpdate = true;

    view.renderDistrict = { city, objects, bounds, outline };
    view.clearDistrict = () => {
      scene.remove(terrain, bridge, scenery, outline);
      roads.clear();
      disposePaintedScenery(scenery);
      disposeObject3DResources([terrain, bridge, outline], new Set([style.groundMaterial, style.pavementMaterial]));
    };
  }

  return function draw({ city, objects, chase, footprint }: DistrictSettings): void {
    if (signal.aborted) return;
    const viewport = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (!viewport.width || !viewport.height) return;
    const view = chase ? chaseView : builderView;
    if (view.renderDistrict?.city !== city || view.renderDistrict.objects !== objects) buildDistrict(view, city, objects);
    const { bounds, outline } = view.renderDistrict!;
    outline.visible = footprint;
    renderer.setSize(viewport.width, viewport.height, false);
    view.style.setViewportSize(viewport.width, viewport.height);
    const focusDepth = frameDistrict(camera, bounds, city.cellSize, viewport, chase);
    const atmosphere = (chase ? chaseAtmosphere : builderAtmosphere)(focusDepth, defaultGraphicPreset.skyHorizon, city.cellSize);
    post.render(view.scene, camera, atmosphere);
  };
}
