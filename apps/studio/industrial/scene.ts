import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getRoadBlockPiece, type GridBounds, type PlacedRoadBlock } from '../../../src/city/index.js';
import { createHeightProfile } from '../../../src/city/profile.js';
import { createFollowCameraState, getFollowCameraPose, stepFollowCamera } from '../../../src/mode2/camera.js';
import { createKenneyEdgeMaterial, shouldEnableWebGlAntialias } from '../../../src/render/autumnScenery.js';
import { createCityTerrain } from '../../../src/render/cityTerrain.js';
import { disposeObject3DResources } from '../../../src/render/dispose.js';
import { industrialWorkshop, industrialWorkshopCity } from '../../../src/render/fixtures/industrialWorkshop.js';
import { computeGridSceneBounds, createGraphicStyle, defaultGraphicPreset } from '../../../src/render/graphicStyle.js';
import { createPaintedScenery, disposePaintedScenery, stylePaintedScenery } from '../../../src/render/paintedScenery.js';
import { builderAtmosphere, chaseAtmosphere, createPostProcessing } from '../../../src/render/postProcessing.js';
import { extractRoadSurface } from '../../../src/render/roadSurface.js';
import { applyTabletopCameraFrame, computeTabletopCameraFrame, resolveAssetUrl } from '../../../src/stage/assets.js';
import { loadPiece } from '../../../src/stage/loadPiece.js';
import { placeCityPiece, prepareLoadedPieceModel } from '../../../src/stage/pieceRendering.js';

export interface IndustrialSettings {
  seed: number;
  faceEast: boolean;
  footprint: boolean;
  chase: boolean;
}

const workshop = industrialWorkshop();
const { x, y, z, width, depth } = workshop;
const { cellSize } = industrialWorkshopCity;
const pivot = new THREE.Vector3(x, 0, z);
const up = new THREE.Vector3(0, 1, 0);
const bounds: GridBounds = { minX: x - 1, maxX: x + 1, minZ: z - 1, maxZ: z + 1, width: 3, depth: 3 };
const piece = getRoadBlockPiece('road-straight')!;
const blocks: PlacedRoadBlock[] = Array.from({ length: 7 }, (_, index) => ({
  x: x + index - 3, z: z + 1, pieceId: piece.id, rotation: 0,
}));
const corners = { northwest: 0, northeast: 0, southwest: 0, southeast: 0 };
const roadside = {
  ...industrialWorkshopCity,
  blocks,
  terrain: Array.from({ length: 3 }, (_, index) => ({
    x: x + index - 1, z, corners, paint: 'pavement' as const,
  })),
};

function createFootprint(): THREE.Group {
  const overlay = new THREE.Group();
  overlay.position.set(x, y + .002, z);
  const thickness = .017;
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  for (const [w, d, offsetX, offsetZ] of [
    [width + thickness * 2, thickness, 0, -depth / 2 - thickness / 2],
    [width + thickness * 2, thickness, 0, depth / 2 + thickness / 2],
    [thickness, depth, -width / 2 - thickness / 2, 0],
    [thickness, depth, width / 2 + thickness / 2, 0],
  ] as const) {
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(offsetX, 0, offsetZ);
    overlay.add(edge);
  }
  const arrow = new THREE.Shape()
    .moveTo(-.07, 0).lineTo(.07, 0).lineTo(0, -.065).closePath();
  const frontage = new THREE.Mesh(new THREE.ShapeGeometry(arrow), material);
  frontage.rotation.x = -Math.PI / 2;
  frontage.position.z = depth / 2 + thickness;
  overlay.add(frontage);
  return overlay;
}

export async function mountIndustrialScene(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const antialias = shouldEnableWebGlAntialias();
  const context = canvas.getContext('webgl2', { antialias, alpha: false });
  if (!context) throw new Error('WebGL 2 is unavailable.');
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias, alpha: false });
  const post = createPostProcessing(renderer);
  const camera = new THREE.PerspectiveCamera();
  const overlay = createFootprint();
  const { center, radius } = computeGridSceneBounds(bounds, cellSize);
  let loadedRoad: THREE.Object3D[] = [];

  type RenderedWorkshop = { placement: ReturnType<typeof industrialWorkshop>; group: THREE.Group };

  function createView(builder: boolean) {
    const scene = new THREE.Scene();
    const style = createGraphicStyle();
    const approach = new THREE.Group();
    const pavement = new THREE.Group();
    style.setupScene(scene, radius, builder);
    style.syncSceneBounds(scene, center, radius);
    approach.position.copy(pivot);
    pavement.position.copy(pivot).negate();
    approach.add(pavement);
    scene.add(approach);
    return { scene, style, approach, pavement, builder, workshop: undefined as RenderedWorkshop | undefined };
  }

  // Separate styles keep the race shadow coverage uniform out of the Builder view.
  const builderView = createView(true);
  const chaseView = createView(false);
  const views = [builderView, chaseView];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  builderView.style.configureRenderer(renderer);
  renderer.shadowMap.autoUpdate = false;

  function dispose() {
    for (const { workshop, scene } of views) {
      if (workshop) disposePaintedScenery(workshop.group);
      scene.clear();
    }
    disposeObject3DResources([overlay, ...views.map(view => view.approach), ...loadedRoad], new Set(
      views.flatMap(({ style }) => [style.groundMaterial, style.pavementMaterial]),
    ));
    for (const { style } of views) style.dispose();
    post.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  signal.addEventListener('abort', dispose, { once: true });

  try {
    const base = import.meta.env.BASE_URL;
    const url = resolveAssetUrl(piece.modelUrl, base);
    const { scene: road, scenes } = await loadPiece(new GLTFLoader(), piece.id, url, base);
    if (signal.aborted) {
      disposeObject3DResources(scenes);
      signal.throwIfAborted();
    }
    loadedRoad = scenes;
    const edgeMaterial = createKenneyEdgeMaterial('road');
    try {
      prepareLoadedPieceModel(road, piece, {
        resolvedModelUrl: url, assetBaseUrl: base, roadEdgeMaterial: edgeMaterial,
        foliageEdgeMaterial: edgeMaterial, enforceExternalTexture: false, skipLegacyEdges: true,
      });
    } finally {
      edgeMaterial.dispose();
    }
    extractRoadSurface(road, piece);
    const profile = createHeightProfile(roadside);
    for (const { style, pavement, builder } of views) {
      // Seat the fixture's elevated foundation above the level street.
      const pad = new THREE.Mesh(new THREE.BoxGeometry(2.65, y, .86), style.pavementMaterial);
      pad.position.set(x, y / 2, z);
      pad.receiveShadow = true;
      pavement.add(pad, createCityTerrain(roadside, profile, style.groundMaterial, style.pavementMaterial, builder));
      for (const block of blocks) {
        const model = road.clone(true);
        placeCityPiece(model, block, cellSize, profile);
        pavement.add(model);
        style.style(model, 'ground');
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      signal.removeEventListener('abort', dispose);
      dispose();
    }
    throw error;
  }

  const aim = new THREE.Vector3();
  const pixelDepth = new THREE.Vector3();

  return function render(settings: IndustrialSettings) {
    const { seed, faceEast, footprint, chase } = settings;
    const view = chase ? chaseView : builderView;
    const { scene, style, approach, pavement, workshop } = view;
    const placement = industrialWorkshop(seed, faceEast);
    if (!workshop || workshop.placement.variant !== seed || workshop.placement.yaw !== placement.yaw) {
      if (workshop) {
        disposePaintedScenery(workshop.group);
        workshop.group.removeFromParent();
      }
      const group = createPaintedScenery(industrialWorkshopCity, [placement]);
      stylePaintedScenery(group, style);
      scene.add(group);
      view.workshop = { placement, group };
      approach.rotation.y = placement.yaw;
      if (chase) {
        approach.updateMatrixWorld(true);
        const streetBounds = [...pavement.children, ...group.children].map(object => new THREE.Box3().setFromObject(object));
        style.fitStreetShadows(scene, streetBounds);
      }
      renderer.shadowMap.needsUpdate = true;
    }
    if (overlay.parent !== scene) scene.add(overlay);
    overlay.rotation.y = placement.yaw;
    overlay.visible = footprint;
    const viewport = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (!viewport.width || !viewport.height) return;
    renderer.setSize(viewport.width, viewport.height, false);
    style.setViewportSize(viewport.width, viewport.height);
    if (chase) {
      const car = new THREE.Vector3(1.65, 0, .9).applyAxisAngle(up, placement.yaw).add(pivot);
      const heading = -Math.PI / 2 - placement.yaw;
      const speed = 2.8;
      const state = stepFollowCamera(createFollowCameraState({ heading }), {
        heading, speed, velocityX: Math.sin(heading) * speed, velocityZ: -Math.cos(heading) * speed,
      }, 2);
      const pose = getFollowCameraPose(state, car);
      camera.aspect = viewport.width / viewport.height;
      camera.fov = pose.fov;
      camera.near = .1;
      camera.far = 80;
      camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
      aim.copy(car);
    } else {
      const frame = computeTabletopCameraFrame(bounds, cellSize, viewport.width, viewport.height);
      applyTabletopCameraFrame(camera, frame, viewport);
      aim.set(x, .12, z + .08);
      // A closer southeast orbit reveals both faces without changing the Builder lens.
      camera.position.sub(aim).applyAxisAngle(up, .68).multiplyScalar(.64).add(aim);
      camera.lookAt(aim);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const focusDepth = -pixelDepth.copy(aim).applyMatrix4(camera.matrixWorldInverse).z;
    const atmosphere = (chase ? chaseAtmosphere : builderAtmosphere)(focusDepth, defaultGraphicPreset.skyHorizon, cellSize);
    post.render(scene, camera, atmosphere);
  };
}
